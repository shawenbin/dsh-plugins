import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Session } from '@deepseek-ai/dsh-session'
import type { TokenMeter } from '@deepseek-ai/dsh-token-meter'
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import { 提交原生折叠, type 折叠配置 } from './原生折叠.ts'
import { 恢复原文, 检索历史 } from './原文.ts'
import { 生成状态报告 } from './状态.ts'
import type { 钉住表 } from './钉住.ts'
import type { 会话状态, 状态读取器 } from './会话投影.ts'

export interface 工具环境 {
  计量器: TokenMeter
  状态句柄: 状态读取器
  配置: 折叠配置 & { nudgeGrowthTokens: number; maxPinnedFacts: number }
  钉住: 钉住表
  刷新: (会话: Session) => Promise<void>
}

function 取代理(代理: Agent | undefined): Agent {
  if (代理 === undefined) throw new Error('上下文工具只能在活动 DSH Agent 会话中使用')
  return 代理
}

function 文本输出(_参数: unknown, 值: string) {
  return [{ type: 'text' as const, text: 值 }]
}

export function 创建工具(环境: 工具环境): ToolDefinition[] {
  const 读取状态 = (代理: Agent): 会话状态 => 环境.状态句柄.stateOf(代理.session)
  return [
    defineTool({
      name: 'context_compress',
      description: '将一段较早对话折叠成详细摘要。范围用 m 消息引用（如 m00012）或 b 块引用（如 b00003），来自 context_status。摘要是后续唯一的记忆，必须逐字保留：带行号的完整路径、关键签名与取值、错误原文、决策及理由、用户约束、Open objectives 一行（带消息号）；禁止只写「见 bXXXX」。删除重复过程时保留结论与一行失败教训。',
      parameters: {
        startRef: { type: 'string', required: true, description: '范围开始引用：m00012 或 b00003' },
        endRef: { type: 'string', required: true, description: '范围结束引用：m00120 或 b00005' },
        summary: { type: 'string', required: true, description: '可独立支撑后续工作的详细摘要：路径（带行号）、决策与理由、错误、未完成事项，至少 50 个字符' },
        topic: { type: 'string', description: '简短主题' },
      },
      output: { schema: { type: 'string' }, render: 文本输出 },
      async execute(参数, 执行) {
        const 代理 = 取代理(执行.agent)
        const 结果 = await 提交原生折叠({
          代理,
          计量器: 环境.计量器,
          状态: 读取状态(代理),
          起点引用: 参数.startRef,
          终点引用: 参数.endRef,
          摘要原文: 参数.summary,
          主题: 参数.topic,
          配置: 环境.配置,
          刷新: () => 环境.刷新(代理.session),
          取消信号: 执行.signal,
        })
        if (结果.空操作) {
          return `范围 ${参数.startRef}–${参数.endRef} 未折叠任何内容：其中每个节点都已被活动块覆盖、属于摘要节点，或落在受保护内容上。不要重发同一范围；要合并或改写块，请直接用块号引用（如 b00003–b00005），需要精确细节时用 context_decompress。`
        }
        return `已创建 ${结果.块号}（T${结果.层级}），折叠 ${参数.startRef}–${参数.endRef} 共 ${结果.覆盖节点数} 个节点，约 ${结果.已压缩令牌} tokens。后续可用此块号检索，或按此引用范围恢复原文。`
      },
    }),
    defineTool({
      name: 'context_decompress',
      description: '按块号读取已折叠的原始内容，不撤销摘要，也不改写历史。大内容使用 offset 分页，避免恢复过多上下文。',
      parameters: {
        blockId: { type: 'string', required: true, description: 'context_compress 或 context_search 返回的块号' },
        full: { type: 'boolean', description: 'true 恢复所有叶子原文；默认仅恢复一层' },
        startRef: { type: 'string', description: '可选，只恢复此引用之后的内容' },
        endRef: { type: 'string', description: '可选，只恢复此引用之前的内容' },
        offset: { type: 'number', description: '字符偏移，从 0 开始' },
        limit: { type: 'number', description: '本次最多返回的字符数，默认 12000，最大 20000' },
      },
      output: { schema: { type: 'string' }, render: 文本输出 },
      async execute(参数, 执行) {
        const 代理 = 取代理(执行.agent)
        const 结果 = 恢复原文({
          会话: 代理.session,
          状态: 读取状态(代理),
          块号: 参数.blockId,
          全部: 参数.full,
          起点引用: 参数.startRef,
          终点引用: 参数.endRef,
          偏移: 参数.offset,
          上限: 参数.limit,
        })
        const 分页 = 结果.下一偏移 === null ? '' : `\n\n仍有内容未返回；使用 offset=${结果.下一偏移} 继续读取。`
        return `【${参数.blockId} 原文 · ${结果.恢复条数} 条 · 共 ${结果.总字符数} 字符】\n\n${结果.文本}${分页}`
      },
    }),
    defineTool({
      name: 'context_search',
      description: '在压缩摘要及其保留的原始历史中做关键词检索，返回块号和相关片段；需要全文时再用 context_decompress。',
      parameters: {
        query: { type: 'string', required: true, description: '一个或多个关键词，空白分隔，全部命中才返回' },
        limit: { type: 'number', description: '最多返回几个块，默认 5' },
      },
      output: { schema: { type: 'string' }, render: 文本输出 },
      async execute(参数, 执行) {
        const 代理 = 取代理(执行.agent)
        const 命中 = 检索历史({ 会话: 代理.session, 状态: 读取状态(代理), 检索词: 参数.query, 上限: 参数.limit })
        if (命中.length === 0) return `未找到与“${参数.query}”匹配的压缩块。`
        return 命中.map(项 => `${项.块号} · T${项.层级}${项.原文命中 ? ' · 原文命中' : ' · 摘要命中'}${项.起点引用 === null ? '' : ` · ${项.起点引用}–${项.终点引用}`}\n${项.预览}`).join('\n\n')
      },
    }),
    defineTool({
      name: 'context_status',
      description: '查看当前上下文用量、活动压缩块和可压缩范围。选择压缩范围前先调用此工具获取最新引用。',
      parameters: {},
      output: { schema: { type: 'string' }, render: 文本输出 },
      async execute(_参数, 执行) {
        const 代理 = 取代理(执行.agent)
        return 生成状态报告({
          代理,
          计量器: 环境.计量器,
          状态: 读取状态(代理),
          配置: 环境.配置,
          钉住事实: 环境.钉住.读取(代理.session.id),
        })
      },
    }),
    defineTool({
      name: 'context_pin',
      description: '钉住不参与折叠的长期事实：用户目标与硬约束、已确认的文件路径、已排除的假设。这些条目不会进入摘要，每次 context_status 与压缩提醒都会原样带出，因此不受摘要质量影响。单条不超过 240 字符。',
      parameters: {
        add: { type: 'array', items: { type: 'string' }, description: '要钉住的条目；重复的条目会被更新到末尾' },
        remove: { type: 'array', items: { type: 'string' }, description: '要取消钉住的条目（按文本精确匹配）' },
      },
      output: { schema: { type: 'string' }, render: 文本输出 },
      async execute(参数, 执行) {
        const 代理 = 取代理(执行.agent)
        const 会话标识 = 代理.session.id
        if (参数.remove !== undefined && 参数.remove.length > 0) 环境.钉住.移除(会话标识, 参数.remove)
        if (参数.add !== undefined && 参数.add.length > 0) 环境.钉住.添加(会话标识, 参数.add)
        const 条目 = 环境.钉住.读取(会话标识)
        const 清单 = 条目.length === 0 ? '（暂无钉住事实）' : 条目.map(值 => `- ${值}`).join('\n')
        return `已钉住 ${条目.length} 条（上限 ${环境.配置.maxPinnedFacts}）：\n${清单}`
      },
    }),
  ]
}
