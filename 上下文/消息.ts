import type { Session, SessionSeq } from '@deepseek-ai/dsh-session'
import { deriveEventMessage } from '@deepseek-ai/dsh-session'

/**
 * 会话事件到消息内容的薄封装。原生折叠、范围推荐、保护区判定共用这一层，
 * 避免每个文件各自解析一遍事件（也保证三处对“文本/工具名/思考块”的口径一致）。
 */

export interface 内容块形状 {
  readonly type: string
  readonly text?: string
  readonly name?: string
  readonly toolName?: string
}

export function 消息内容(
  会话: Session,
  序号: SessionSeq,
): readonly 内容块形状[] | undefined {
  const 事件 = 会话.eventAt(序号)
  if (事件 === undefined) return undefined
  const 消息 = deriveEventMessage(事件)
  if (消息 === null || 消息 === undefined) return undefined
  return 消息.content as unknown as readonly 内容块形状[]
}

export function 消息文本(会话: Session, 序号: SessionSeq): string {
  const 内容 = 消息内容(会话, 序号)
  if (内容 === undefined) return ''
  return 内容
    .filter((块) => 块.type === 'text')
    .map((块) => 块.text ?? '')
    .join('\n')
}

/** 消息里出现的工具名（调用与结果都算）。 */
export function 工具名(会话: Session, 序号: SessionSeq): string[] {
  const 内容 = 消息内容(会话, 序号)
  if (内容 === undefined) return []
  const 名单: string[] = []
  for (const 块 of 内容) {
    if (块.type === 'tool-call' && 块.name !== undefined) 名单.push(块.name)
    if (块.type === 'tool-result' && 块.toolName !== undefined) 名单.push(块.toolName)
  }
  return 名单
}

/** 只有思考块、没有可见文本与工具调用的消息（上游 reasoning 消息的 DSH 形态）。 */
export function 仅思考(会话: Session, 序号: SessionSeq): boolean {
  const 内容 = 消息内容(会话, 序号)
  if (内容 === undefined || 内容.length === 0) return false
  const 有思考 = 内容.some((块) => 块.type === 'reasoning')
  const 有实体 = 内容.some(
    (块) => 块.type === 'text' || 块.type === 'tool-call',
  )
  return 有思考 && !有实体
}

/** 助手侧可见输出（文本或工具调用）。 */
export function 助手实体(会话: Session, 序号: SessionSeq): boolean {
  const 内容 = 消息内容(会话, 序号)
  if (内容 === undefined) return false
  return 内容.some((块) => 块.type === 'text' || 块.type === 'tool-call')
}

/** 是否是插件写入的摘要节点（不得再作为原始消息被折叠）。 */
export function 是否摘要节点(会话: Session, 序号: SessionSeq): boolean {
  return /^【上下文\s+b\d+\s+·\s+T[123]】/.test(消息文本(会话, 序号))
}
