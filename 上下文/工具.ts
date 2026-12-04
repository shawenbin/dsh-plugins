import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Session } from '@deepseek-ai/dsh-session'
import type { ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import type { TokenMeter } from '@deepseek-ai/dsh-token-meter'
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import { 提交原生折叠, type 折叠配置 } from './原生折叠.ts'
import { 恢复原文, 检索历史 } from './原文.ts'
import { 生成状态报告 } from './状态.ts'
import type { 会话状态 } from './会话投影.ts'

export interface 工具环境 {
  meter: TokenMeter
  状态句柄: ProjectionHandle<会话状态>
  配置: 折叠配置 & { nudgeGrowthTokens: number }
  flush: (会话: Session) => Promise<void>
}

function 会话(agent: Agent | undefined): Agent {
  if (agent === undefined) throw new Error('上下文工具只能在活动 DSH Agent 会话中使用')
  return agent
}

function 文本输出(_参数: unknown, 值: string) {
  return [{ type: 'text' as const, text: 值 }]
}

export function 创建工具(环境: 工具环境): ToolDefinition[] {
  const 读取状态 = (agent: Agent): 会话状态 => 环境.状态句柄.stateOf(agent.session)
  return [
    defineTool({
      name: 'context_compress',
      description: '将一段较早对话折叠成详细摘要。仅压缩已完成且不再需要逐字保留的内容；保留目标、未完成要求、关键决策、精确路径、错误和必要代码。范围使用 context_status 提供的消息引用。',
      parameters: {
        startRef: { type: 'string', required: true, description: '范围开始引用，例如 m00012' },
        endRef: { type: 'string', required: true, description: '范围结束引用，例如 m00120' },
        summary: { type: 'string', required: true, description: '可独立支撑后续工作的详细摘要，至少 50 个字符' },
        topic: { type: 'string', description: '简短主题' },
      },
      output: { schema: { type: 'string' }, render: 文本输出 },
      async execute(args, exec) {
        const agent = 会话(exec.agent)
        const 结果 = await 提交原生折叠({
          agent,
          meter: 环境.meter,
          状态: 读取状态(agent),
          startRef: args.startRef,
          endRef: args.endRef,
          summary: args.summary,
          topic: args.topic,
          配置: 环境.配置,
          flush: () => 环境.flush(agent.session),
          signal: exec.signal,
        })
        return `已创建 ${结果.blockId}（T${结果.tier}），折叠 ${args.startRef}–${args.endRef} 共 ${结果.shadowedCount} 个节点，约 ${结果.compressedTokens} tokens。后续可用此块号检索，或按此引用范围恢复原文。`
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
      async execute(args, exec) {
        const agent = 会话(exec.agent)
        const 结果 = 恢复原文({
          会话: agent.session,
          状态: 读取状态(agent),
          blockId: args.blockId,
          full: args.full,
          startRef: args.startRef,
          endRef: args.endRef,
          offset: args.offset,
          limit: args.limit,
        })
        const 分页 = 结果.nextOffset === null ? '' : `\n\n仍有内容未返回；使用 offset=${结果.nextOffset} 继续读取。`
        return `【${args.blockId} 原文 · ${结果.restoredCount} 条 · 共 ${结果.totalChars} 字符】\n\n${结果.text}${分页}`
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
      async execute(args, exec) {
        const agent = 会话(exec.agent)
        const 命中 = 检索历史({ 会话: agent.session, 状态: 读取状态(agent), query: args.query, limit: args.limit })
        if (命中.length === 0) return `未找到与“${args.query}”匹配的压缩块。`
        return 命中.map(项 => `${项.blockId} · T${项.tier}${项.original ? ' · 原文命中' : ' · 摘要命中'}${项.startRef === null ? '' : ` · ${项.startRef}–${项.endRef}`}\n${项.preview}`).join('\n\n')
      },
    }),
    defineTool({
      name: 'context_status',
      description: '查看当前上下文用量、活动压缩块和可压缩范围。选择压缩范围前先调用此工具获取最新引用。',
      parameters: {},
      output: { schema: { type: 'string' }, render: 文本输出 },
      async execute(_args, exec) {
        const agent = 会话(exec.agent)
        return 生成状态报告({ agent, meter: 环境.meter, 状态: 读取状态(agent), 配置: 环境.配置 })
      },
    }),
  ]
}
