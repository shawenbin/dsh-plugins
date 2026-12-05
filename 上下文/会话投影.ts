import { z } from 'zod'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import type { SessionProjectionSummaryExcluded } from '@deepseek-ai/dsh-session-projection/types'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'

export type 层级 = 1 | 2 | 3

export interface 压缩块 {
  blockId: string
  compactionId: string
  summarySeq: number
  tier: 层级
  shadowedSeqs: number[]
  directBlockIds: string[]
  active: boolean
  source: 'context' | 'native'
  replacementSeq?: number | undefined
  summaryPreview: string
  /** 摘要全文：分层待压缩与蒸馏质量按它计 token（上游 countTokens(block.summary)）。 */
  summary: string
  compressedTokens: number
  survivedCount?: number | undefined
  generation?: 'young' | 'old' | undefined
  retired?: boolean | undefined
}

export interface 上下文视图 {
  activeBlocks: number
  totalBlocks: number
  compressedTokens: number
  lastBlockId: string | null
  lastError: string | null
}

export interface 会话状态 {
  blocks: 压缩块[]
  byReplacementSeq: Record<string, string>
  nextBlockNumber: number
  compressedTokens: number
  lastBlockId: string | null
  lastError: string | null
  view: 上下文视图
}

/** 运行时只需读取投影；提升阈值在最外层派生，不参与日志折叠。 */
export interface 状态读取器 {
  stateOf: (会话: Session) => 会话状态
}

/** 按当前设置解释存活轮数；不改写投影状态，未变化时保留原引用。 */
export function 应用提升阈值(状态: 会话状态, 提升阈值: number): 会话状态 {
  let 变化 = false
  const blocks = 状态.blocks.map((块) => {
    const generation = (块.survivedCount ?? 0) >= 提升阈值 ? 'old' as const : 'young' as const
    if (块.generation === generation) return 块
    变化 = true
    return { ...块, generation }
  })
  return 变化 ? { ...状态, blocks } : 状态
}

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    context: SessionProjectionSummaryExcluded<上下文视图>
  }
}

const 视图结构 = z.object({
  activeBlocks: z.number().int().nonnegative(),
  totalBlocks: z.number().int().nonnegative(),
  compressedTokens: z.number().int().nonnegative(),
  lastBlockId: z.string().nullable(),
  lastError: z.string().nullable(),
})

const 块结构 = z.object({
  blockId: z.string(),
  compactionId: z.string(),
  summarySeq: z.number().int().nonnegative(),
  tier: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  shadowedSeqs: z.array(z.number().int().nonnegative()),
  directBlockIds: z.array(z.string()),
  active: z.boolean(),
  source: z.union([z.literal('context'), z.literal('native')]),
  replacementSeq: z.number().int().nonnegative().optional(),
  summaryPreview: z.string(),
  summary: z.string(),
  compressedTokens: z.number().int().nonnegative(),
  survivedCount: z.number().int().nonnegative().optional(),
  generation: z.union([z.literal('young'), z.literal('old')]).optional(),
  retired: z.boolean().optional(),
})

const 状态结构 = z.object({
  blocks: z.array(块结构),
  byReplacementSeq: z.record(z.string(), z.string()),
  nextBlockNumber: z.number().int().positive(),
  compressedTokens: z.number().int().nonnegative(),
  lastBlockId: z.string().nullable(),
  lastError: z.string().nullable(),
  view: 视图结构,
})

function 文本(内容: readonly ContentBlock[]): string {
  return 内容.filter(块 => 块.type === 'text').map(块 => 块.text).join('\n')
}

function 标识摘要(摘要: readonly ContentBlock[]): { blockId: string; tier: 层级; source: 'context' | 'native'; preview: string; 全文: string } {
  const 全文 = 文本(摘要)
  const 匹配 = /^【上下文\s+(b\d+)\s+·\s+T([123])】/.exec(全文)
  return {
    blockId: 匹配?.[1] ?? '',
    tier: 匹配 === null ? 1 : Number(匹配[2]) as 层级,
    source: 匹配 === null ? 'native' : 'context',
    preview: 全文.slice(0, 240),
    全文,
  }
}

function 生成视图(状态: Omit<会话状态, 'view'>): 上下文视图 {
  return {
    activeBlocks: 状态.blocks.filter(块 => 块.active).length,
    totalBlocks: 状态.blocks.length,
    compressedTokens: 状态.compressedTokens,
    lastBlockId: 状态.lastBlockId,
    lastError: 状态.lastError,
  }
}

function 初始状态(): 会话状态 {
  const 基础: Omit<会话状态, 'view'> = {
    blocks: [],
    byReplacementSeq: {},
    nextBlockNumber: 1,
    compressedTokens: 0,
    lastBlockId: null,
    lastError: null,
  }
  return { ...基础, view: 生成视图(基础) }
}

function 应用摘要(状态: 会话状态, 事件: Extract<SessionEvent, { type: 'compaction/summary' }>, 提升阈值: number): 会话状态 {
  const 数据 = 事件.data
  const 标识 = 标识摘要(数据.summary)
  const 直接父块 = [...new Set(数据.shadowedSeqs.map(序号 => 状态.byReplacementSeq[String(序号)]).filter((值): 值 is string => 值 !== undefined))]
  const 父层级 = 直接父块.map(块号 => 状态.blocks.find(块 => 块.blockId === 块号)?.tier ?? 1)
  const 推导层级 = Math.min(3, 1 + Math.max(0, ...父层级)) as 层级
  const 候选块号 = 标识.source === 'context' && 标识.blockId.length > 0
    ? 标识.blockId
    : `native-${数据.compactionId.slice(0, 12)}`
  const blockId = 状态.blocks.some(块 => 块.blockId === 候选块号)
    ? `${候选块号}-${事件.seq}`
    : 候选块号
  const 新块: 压缩块 = {
    blockId,
    compactionId: 数据.compactionId,
    summarySeq: 事件.seq,
    tier: 标识.source === 'context' ? 标识.tier : 推导层级,
    shadowedSeqs: [...数据.shadowedSeqs],
    directBlockIds: 直接父块,
    active: true,
    source: 标识.source,
    summaryPreview: 标识.preview,
    summary: 标识.全文,
    compressedTokens: 数据.shadowedTokenCount,
    survivedCount: 0,
    generation: 'young',
  }
  const 父块集合 = new Set(直接父块)
  // 存活推进（上游 advanceSurvival）：本次折叠发生前仍活动的块 +1，达到阈值转 old。
  const blocks = 状态.blocks.map(块 => {
    if (!块.active) return 块
    const 存活 = (块.survivedCount ?? 0) + 1
    const 提升 = { ...块, survivedCount: 存活, generation: 存活 >= 提升阈值 ? 'old' as const : 块.generation ?? 'young' }
    return 父块集合.has(块.blockId) ? { ...提升, active: false } : 提升
  })
  blocks.push(新块)
  const 最大编号 = 标识.source === 'context' && 标识.blockId.length > 0
    ? Number(标识.blockId.slice(1)) + 1
    : 状态.nextBlockNumber
  const 下一状态 = {
    ...状态,
    blocks,
    nextBlockNumber: Math.max(状态.nextBlockNumber, 最大编号),
    compressedTokens: 状态.compressedTokens + 数据.shadowedTokenCount,
    lastBlockId: blockId,
    lastError: null,
  }
  return { ...下一状态, view: 生成视图(下一状态) }
}

function 应用事件(状态: 会话状态, 事件: SessionEvent, 提升阈值: number): 会话状态 {
  if (事件.type === 'compaction/summary') return 应用摘要(状态, 事件, 提升阈值)
  if (事件.type === 'compaction/end' && 事件.data.error !== undefined) {
    const 下一状态 = { ...状态, lastError: 事件.data.error }
    return { ...下一状态, view: 生成视图(下一状态) }
  }
  const 操作 = 事件.type === 'user/message' ? 事件.surfaceOp : undefined
  if (事件.type === 'user/message' && typeof 操作 === 'object' && 操作.op === 'replace') {
    const 来源 = 事件.data.source
    if (来源.kind !== 'compact-checkpoint') return 状态
    const 块 = 状态.blocks.find(候选 => 候选.compactionId === 来源.compactionId)
    if (块 === undefined || 块.replacementSeq === 事件.seq) return 状态
    const blocks = 状态.blocks.map(候选 => 候选.compactionId === 来源.compactionId
      ? { ...候选, replacementSeq: 事件.seq }
      : 候选)
    const 下一状态 = {
      ...状态,
      blocks,
      byReplacementSeq: { ...状态.byReplacementSeq, [String(事件.seq)]: 块.blockId },
    }
    return { ...下一状态, view: 生成视图(下一状态) }
  }
  return 状态
}

export function 创建会话投影(选项: { 提升阈值?: number } = {}) {
  const 提升阈值 = 选项.提升阈值 ?? 5
  return {
    key: 'context',
    stateSchema: 状态结构,
    stateVersion: 2,
    init: 初始状态,
    apply: (状态: 会话状态, 事件: SessionEvent) => 应用事件(状态, 事件, 提升阈值),
    wire: {
      viewSchema: 视图结构,
      view: 状态 => 状态.view,
      summary: false,
    },
  } satisfies ProjectionDefinition<'context', 会话状态>
}

export function 状态块表(状态: 会话状态): ReadonlyMap<string, 压缩块> {
  return new Map(状态.blocks.map(块 => [块.blockId, 块]))
}
