import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Session, SessionSeq } from '@deepseek-ai/dsh-session'
import type { TokenMeter } from '@deepseek-ai/dsh-token-meter'
import { compactSurfaceRegion } from '@deepseek-ai/dsh-compaction-basic/src/region.ts'
import { 断言摘要合格, 断言摘要有效, 推导层级 } from './内核/索引.ts'
import type { 会话状态 } from './会话投影.ts'
import { 状态块表 } from './会话投影.ts'
import { 保护起点, 受保护节点集, type 保护配置 } from './保护.ts'
import { 消息文本 } from './消息.ts'

export interface 折叠配置 extends 保护配置 {
  maxSummaryChars: number
  /** 摘要至少要覆盖几个信息类别（路径/决策/错误/未完成/引用/精确值）。 */
  minSummaryCategories: number
  /** 关闭后只校验长度，退回上游行为（上游只做长度三态校验）。 */
  enforceSummaryChecklist: boolean
  /** 最小原文长度；低于它的区间整段拒绝（上游 minCompressRange 5000）。 */
  minCompressRange: number
}

export interface 折叠结果 {
  blockId: string
  tier: 1 | 2 | 3
  compressedTokens: number
  shadowedCount: number
  /** 区间内没有任何可折叠内容：幂等 NO-OP，不写摘要、不报错。 */
  noop: boolean
}

function 解析引用(引用: string, 名称: string, 状态: 会话状态): SessionSeq {
  const 匹配 = /^m(\d+)$/.exec(引用.trim())
  if (匹配 !== null) return Number(匹配[1]) as SessionSeq
  const 块匹配 = /^b(\d+)$/.exec(引用.trim())
  if (块匹配 === null) throw new Error(`${名称}必须是 m 加数字的消息引用（如 m00012），或 b 加数字的块引用（如 b00003）`)
  const 块号 = `b${String(Number(块匹配[1])).padStart(5, '0')}`
  const 块 = 状态.blocks.find(候选 => 候选.blockId === 块号)
  if (块 === undefined) throw new Error(`块引用 ${块号} 不存在，请先调用 context_status 查看活动块`)
  const 表面序号 = 块.replacementSeq ?? 块.summarySeq
  if (表面序号 === undefined) throw new Error(`块引用 ${块号} 还没有进入可见历史，不能作为范围边界`)
  return 表面序号 as SessionSeq
}

function 当前路由(会话: Session, agent: Agent): { provider: string; model: string } {
  const 请求配置 = 会话.requestHeader()?.config
  const provider = 请求配置?.provider || agent.options.provider || ''
  const model = 请求配置?.model || agent.options.model || ''
  if (provider.length === 0 || model.length === 0) throw new Error('无法确定当前模型路由，请先完成一次模型请求')
  return { provider, model }
}

export async function 提交原生折叠(参数: {
  agent: Agent
  meter: TokenMeter
  状态: 会话状态
  startRef: string
  endRef: string
  summary: string
  topic?: string | undefined
  配置: 折叠配置
  flush: () => Promise<void>
  signal?: AbortSignal | undefined
}): Promise<折叠结果> {
  const { agent, meter, 状态, 配置 } = 参数
  const 会话 = agent.session
  // 先做便宜的长度校验与范围校验，再校验摘要信息清单，保证报错顺序稳定。
  断言摘要有效(参数.summary, { maxLength: 配置.maxSummaryChars })
  const start = 解析引用(参数.startRef, 'startRef', 状态)
  const end = 解析引用(参数.endRef, 'endRef', 状态)
  const 节点 = 会话.surface.nodes
  const 起索引 = 节点.indexOf(start)
  const 止索引 = 节点.indexOf(end)
  if (起索引 < 0 || 止索引 < 0) throw new Error('压缩范围中的消息引用已不存在于当前可见历史，请先调用 context_status 获取最新范围')
  if (止索引 < 起索引) throw new Error('压缩范围的结束位置不能早于开始位置')
  if (止索引 >= 保护起点(会话, 配置)) throw new Error('压缩范围触及最近消息保护区，请选择更早的历史')

  // 幂等 NO-OP（上游 compress.ts:1971-1980）：整段都已被活动块覆盖、或落在
  // 受保护工具上时，折叠不会产生任何内容——不报错、不写摘要，只提示模型
  // 不要重发。注意：摘要节点本身是可折叠对象（b 引用就是 T2/T3 蒸馏），
  // 因此这里不把摘要节点算作不可折。
  const 覆盖 = new Set<number>()
  for (const 块 of 状态.blocks) for (const 序号 of 块.shadowedSeqs) 覆盖.add(序号)
  const 受保护 = 受保护节点集(会话, 配置)
  let 可折节点 = 0
  for (let 索引 = 起索引; 索引 <= 止索引; 索引++) {
    const 序号 = 节点[索引]!
    if (覆盖.has(序号)) continue
    if (受保护.has(序号)) continue
    可折节点++
  }
  if (可折节点 === 0) {
    return { blockId: '', tier: 1, compressedTokens: 0, shadowedCount: 0, noop: true }
  }

  const 原文字符 = 节点.slice(起索引, 止索引 + 1).reduce((总数, 序号) => 总数 + 消息文本(会话, 序号).length, 0)
  if (原文字符 < 配置.minCompressRange) {
    throw new Error(`压缩范围只有 ${原文字符} 个字符，低于 ${配置.minCompressRange}；请合并相邻范围（见 context_status 的候选范围），或保留原文`)
  }
  const 摘要 = 断言摘要合格(参数.summary, {
    maxLength: 配置.maxSummaryChars,
    最少类别: 配置.minSummaryCategories,
    强制清单: 配置.enforceSummaryChecklist,
  })
  const 父块 = 状态块表(状态)
  const 直接父块号 = [...new Set(节点.slice(起索引, 止索引 + 1).map(序号 => 状态.byReplacementSeq[String(序号)]).filter((值): 值 is string => 值 !== undefined))]
  const tier = 推导层级(直接父块号.map(块号 => 父块.get(块号)).filter((块): 块 is NonNullable<typeof 块> => 块 !== undefined))
  const blockId = `b${String(状态.nextBlockNumber).padStart(5, '0')}`
  const 路由 = 当前路由(会话, agent)
  const 标题 = 参数.topic?.trim()
  const 摘要头 = `【上下文 ${blockId} · T${tier}】${标题 ? `\n主题：${标题}` : ''}`
  let 结果: Awaited<ReturnType<typeof compactSurfaceRegion>>
  try {
    结果 = await compactSurfaceRegion({
      meter,
      summarize: async () => ({
        summary: [{ type: 'text', text: `${摘要头}\n\n${摘要}` }],
        ...路由,
      }),
      recover: () => false,
    }, 会话, start, end, agent, {
      owner: 'current-turn',
      stability: 'selected-span',
      flush: 参数.flush,
    }, 参数.signal)
  } catch (错误) {
    for (let 序号 = 会话.seq - 1; 序号 >= 0; 序号--) {
      const 事件 = 会话.eventAt(序号 as SessionSeq)
      if (事件?.type !== 'compaction/summary') continue
      const 已写摘要 = 事件.data.summary.some(块 => 块.type === 'text' && 块.text.includes(摘要头))
      if (已写摘要) {
        throw new Error(`折叠 ${blockId} 的摘要事件已经写入；后续提交或持久化失败。请先用 context_status 检查状态，不要直接重试。原因：${错误 instanceof Error ? 错误.message : String(错误)}`, { cause: 错误 })
      }
    }
    throw 错误
  }
  return {
    blockId,
    tier,
    compressedTokens: 结果.shadowedTokenCount,
    shadowedCount: 结果.shadowedSeqs.length,
    noop: false,
  }
}
