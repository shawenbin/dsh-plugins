import type { Session, SessionSeq } from '@deepseek-ai/dsh-session'
import { deriveEventMessage } from '@deepseek-ai/dsh-session'
import { 收集叶子序号 } from './内核/索引.ts'
import { 状态块表, type 压缩块, type 会话状态 } from './会话投影.ts'

function 事件文本(会话: Session, 序号: SessionSeq): string {
  const 事件 = 会话.eventAt(序号)
  if (事件 === undefined) return ''
  const 消息 = deriveEventMessage(事件)
  if (消息 === null) return ''
  return `[${消息.role}]\n${消息.content.filter(块 => 块.type === 'text').map(块 => 块.text).join('\n')}`
}

function 块摘要(会话: Session, 块: 压缩块): string {
  const 事件 = 会话.eventAt(块.summarySeq as SessionSeq)
  if (事件?.type !== 'compaction/summary') return 块.summaryPreview
  return 事件.data.summary.filter(项 => 项.type === 'text').map(项 => 项.text).join('\n')
}

export interface 恢复结果 {
  text: string
  totalChars: number
  nextOffset: number | null
  restoredCount: number
}

export function 恢复原文(参数: {
  会话: Session
  状态: 会话状态
  blockId: string
  full?: boolean | undefined
  startRef?: string | undefined
  endRef?: string | undefined
  offset?: number | undefined
  limit?: number | undefined
}): 恢复结果 {
  const 块 = 参数.状态.blocks.find(候选 => 候选.blockId === 参数.blockId)
  if (块 === undefined) throw new Error(`找不到压缩块 ${参数.blockId}`)
  const 块表 = 状态块表(参数.状态)
  const 叶子 = 参数.full === true
    ? 收集叶子序号(块, 块表)
    : 块.shadowedSeqs
  const 起 = 参数.startRef === undefined ? null : Number(/^m(\d+)$/.exec(参数.startRef)?.[1])
  const 止 = 参数.endRef === undefined ? null : Number(/^m(\d+)$/.exec(参数.endRef)?.[1])
  if ((参数.startRef !== undefined && 起 === null) || (参数.endRef !== undefined && 止 === null) || (起 !== null && Number.isNaN(起)) || (止 !== null && Number.isNaN(止))) {
    throw new Error('恢复范围必须使用 m 加数字的消息引用')
  }
  const 选中 = 叶子.filter(序号 => (起 === null || 序号 >= 起) && (止 === null || 序号 <= 止))
  if (选中.length === 0) throw new Error('指定范围内没有可恢复的原始消息')
  const 片段 = 选中.map(序号 => {
    const 子块号 = 参数.状态.byReplacementSeq[String(序号)]
    const 子块 = 子块号 === undefined ? undefined : 块表.get(子块号)
    return 参数.full !== true && 子块 !== undefined
      ? 块摘要(参数.会话, 子块)
      : 事件文本(参数.会话, 序号 as SessionSeq)
  }).filter(文本 => 文本.length > 0)
  const 全文 = 片段.join('\n\n')
  const offset = Math.max(0, 参数.offset ?? 0)
  const limit = Math.min(20000, Math.max(1000, 参数.limit ?? 12000))
  const text = 全文.slice(offset, offset + limit)
  const nextOffset = offset + text.length < 全文.length ? offset + text.length : null
  return { text, totalChars: 全文.length, nextOffset, restoredCount: 片段.length }
}

export interface 检索命中 {
  blockId: string
  tier: number
  preview: string
  original: boolean
  startRef: string | null
  endRef: string | null
}

export function 检索历史(参数: {
  会话: Session
  状态: 会话状态
  query: string
  limit?: number | undefined
}): 检索命中[] {
  const 词组 = 参数.query.toLocaleLowerCase().split(/\s+/).filter(Boolean)
  if (词组.length === 0) throw new Error('检索词不能为空')
  const 块表 = 状态块表(参数.状态)
  const 命中: 检索命中[] = []
  for (const 块 of 参数.状态.blocks) {
    const 摘要 = 块摘要(参数.会话, 块)
    const 小写摘要 = 摘要.toLocaleLowerCase()
    const 摘要命中 = 词组.every(词 => 小写摘要.includes(词))
    let 原文命中 = false
    let 预览来源 = 摘要
    if (!摘要命中) {
      const 原文 = 收集叶子序号(块, 块表).map(序号 => 事件文本(参数.会话, 序号 as SessionSeq)).join('\n\n')
      原文命中 = 词组.every(词 => 原文.toLocaleLowerCase().includes(词))
      if (原文命中) 预览来源 = 原文
    }
    if (!摘要命中 && !原文命中) continue
    const 位置 = 词组.map(词 => 预览来源.toLocaleLowerCase().indexOf(词)).find(索引 => 索引 >= 0) ?? 0
    const 起 = Math.max(0, 位置 - 80)
    const 叶子 = 收集叶子序号(块, 块表)
    命中.push({
      blockId: 块.blockId,
      tier: 块.tier,
      preview: `${起 > 0 ? '…' : ''}${预览来源.slice(起, 起 + 220)}${起 + 220 < 预览来源.length ? '…' : ''}`,
      original: 原文命中,
      startRef: 叶子.length > 0 ? `m${String(叶子[0]).padStart(5, '0')}` : null,
      endRef: 叶子.length > 0 ? `m${String(叶子.at(-1)).padStart(5, '0')}` : null,
    })
    if (命中.length >= (参数.limit ?? 5)) break
  }
  return 命中
}
