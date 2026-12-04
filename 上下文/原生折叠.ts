import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Session, SessionSeq } from '@deepseek-ai/dsh-session'
import { deriveEventMessage } from '@deepseek-ai/dsh-session'
import type { TokenMeter } from '@deepseek-ai/dsh-token-meter'
import { compactSurfaceRegion } from '@deepseek-ai/dsh-compaction-basic/src/region.ts'
import { 校验摘要, 推导层级 } from './内核/索引.ts'
import type { 会话状态 } from './会话投影.ts'
import { 状态块表 } from './会话投影.ts'

export interface 折叠配置 {
  preserveRecentMessages: number
  preserveRecentTokens: number
  maxSummaryChars: number
}

export interface 折叠结果 {
  blockId: string
  tier: 1 | 2 | 3
  compressedTokens: number
  shadowedCount: number
}

function 解析引用(引用: string, 名称: string): SessionSeq {
  const 匹配 = /^m(\d+)$/.exec(引用.trim())
  if (匹配 === null) throw new Error(`${名称}必须是 m 加数字的消息引用，例如 m00012`)
  return Number(匹配[1]) as SessionSeq
}

function 消息文本(会话: Session, 序号: SessionSeq): string {
  const 事件 = 会话.eventAt(序号)
  if (事件 === undefined) return ''
  const 消息 = deriveEventMessage(事件)
  return 消息?.content.filter(块 => 块.type === 'text').map(块 => 块.text).join('\n') ?? ''
}

export function 保护起点(会话: Session, 配置: 折叠配置): number {
  const 节点 = 会话.surface.nodes
  let 起点 = Math.max(0, 节点.length - 配置.preserveRecentMessages)
  let 累计 = 0
  for (let 索引 = 节点.length - 1; 索引 >= 0; 索引--) {
    const 事件 = 会话.eventAt(节点[索引]!)
    累计 += 消息文本(会话, 节点[索引]!).length
    if (事件?.type === 'user/message') 起点 = Math.min(起点, 索引)
    if (累计 >= 配置.preserveRecentTokens * 4) {
      起点 = Math.min(起点, 索引)
      break
    }
  }
  const 首事件 = 节点.length > 0 ? 会话.eventAt(节点[0]!) : undefined
  return Math.max(首事件?.type === 'system/message' ? 1 : 0, 起点)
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
  校验摘要(参数.summary, 配置.maxSummaryChars)
  const start = 解析引用(参数.startRef, 'startRef')
  const end = 解析引用(参数.endRef, 'endRef')
  const 节点 = 会话.surface.nodes
  const 起索引 = 节点.indexOf(start)
  const 止索引 = 节点.indexOf(end)
  if (起索引 < 0 || 止索引 < 0) throw new Error('压缩范围中的消息引用已不存在于当前可见历史，请先调用 context_status 获取最新范围')
  if (止索引 < 起索引) throw new Error('压缩范围的结束位置不能早于开始位置')
  if (止索引 >= 保护起点(会话, 配置)) throw new Error('压缩范围触及最近消息保护区，请选择更早的历史')
  const 原文字符 = 节点.slice(起索引, 止索引 + 1).reduce((总数, 序号) => 总数 + 消息文本(会话, 序号).length, 0)
  if (原文字符 < 5000) throw new Error(`压缩范围只有 ${原文字符} 个字符，低于 5000；请合并相邻范围或保留原文`)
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
        summary: [{ type: 'text', text: `${摘要头}\n\n${参数.summary.trim()}` }],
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
  }
}
