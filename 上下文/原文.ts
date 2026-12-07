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
  文本: string
  总字符数: number
  下一偏移: number | null
  恢复条数: number
}

export function 恢复原文(参数: {
  会话: Session
  状态: 会话状态
  块号: string
  全部?: boolean | undefined
  起点引用?: string | undefined
  终点引用?: string | undefined
  偏移?: number | undefined
  上限?: number | undefined
}): 恢复结果 {
  const 块 = 参数.状态.blocks.find(候选 => 候选.blockId === 参数.块号)
  if (块 === undefined) throw new Error(`找不到压缩块 ${参数.块号}`)
  const 块表 = 状态块表(参数.状态)
  const 叶子 = 参数.全部 === true
    ? 收集叶子序号(块, 块表)
    : 块.shadowedSeqs
  const 起 = 参数.起点引用 === undefined ? null : Number(/^m(\d+)$/.exec(参数.起点引用)?.[1])
  const 止 = 参数.终点引用 === undefined ? null : Number(/^m(\d+)$/.exec(参数.终点引用)?.[1])
  if ((参数.起点引用 !== undefined && 起 === null) || (参数.终点引用 !== undefined && 止 === null) || (起 !== null && Number.isNaN(起)) || (止 !== null && Number.isNaN(止))) {
    throw new Error('恢复范围必须使用 m 加数字的消息引用')
  }
  const 选中 = 叶子.filter(序号 => (起 === null || 序号 >= 起) && (止 === null || 序号 <= 止))
  if (选中.length === 0) throw new Error('指定范围内没有可恢复的原始消息')
  const 片段 = 选中.map(序号 => {
    const 子块号 = 参数.状态.byReplacementSeq[String(序号)]
    const 子块 = 子块号 === undefined ? undefined : 块表.get(子块号)
    return 参数.全部 !== true && 子块 !== undefined
      ? 块摘要(参数.会话, 子块)
      : 事件文本(参数.会话, 序号 as SessionSeq)
  }).filter(片段文本 => 片段文本.length > 0)
  const 全文 = 片段.join('\n\n')
  const 偏移 = Math.max(0, 参数.偏移 ?? 0)
  const 上限 = Math.min(20000, Math.max(1000, 参数.上限 ?? 12000))
  const 文本 = 全文.slice(偏移, 偏移 + 上限)
  const 下一偏移 = 偏移 + 文本.length < 全文.length ? 偏移 + 文本.length : null
  return { 文本, 总字符数: 全文.length, 下一偏移, 恢复条数: 片段.length }
}

export interface 检索命中 {
  块号: string
  层级: number
  预览: string
  原文命中: boolean
  起点引用: string | null
  终点引用: string | null
}

export function 检索历史(参数: {
  会话: Session
  状态: 会话状态
  检索词: string
  上限?: number | undefined
}): 检索命中[] {
  const 词组 = 参数.检索词.toLocaleLowerCase().split(/\s+/).filter(Boolean)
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
      块号: 块.blockId,
      层级: 块.tier,
      预览: `${起 > 0 ? '…' : ''}${预览来源.slice(起, 起 + 220)}${起 + 220 < 预览来源.length ? '…' : ''}`,
      原文命中,
      起点引用: 叶子.length > 0 ? `m${String(叶子[0]).padStart(5, '0')}` : null,
      终点引用: 叶子.length > 0 ? `m${String(叶子.at(-1)).padStart(5, '0')}` : null,
    })
    if (命中.length >= (参数.上限 ?? 5)) break
  }
  return 命中
}
