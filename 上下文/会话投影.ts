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

/** 发给 Web 客户端的单块摘要：Dock 弹窗按它展示压缩效果，不含摘要全文。 */
export interface 上下文块视图 {
  blockId: string
  tier: 层级
  source: 'context' | 'native'
  active: boolean
  compressedTokens: number
  /** 覆盖的日志节点数（shadowedSeqs.length）。 */
  nodes: number
  /** 被本次折叠并入的父块；非空表示该块是更高层蒸馏。 */
  parents: string[]
  preview: string
}

export interface 上下文视图 {
  activeBlocks: number
  totalBlocks: number
  compressedTokens: number
  lastBlockId: string | null
  lastError: string | null
  /** 本插件执行过的压缩次数（source === 'context' 的块，含已并入高层的块）。 */
  pluginCompressions: number
  /** DSH 原生 compaction 次数，与插件共用块谱系但不计入插件成绩。 */
  nativeCompressions: number
  /** 本插件累计折叠的原文字数（token）。 */
  pluginTokens: number
  /** 本插件各层级分别执行过多少次压缩。 */
  tiers: { t1: number; t2: number; t3: number }
  /** 全部块的显示摘要，按发生顺序排列。 */
  blocks: 上下文块视图[]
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
  const 块列表 = 状态.blocks.map((块) => {
    const 代际 = (块.survivedCount ?? 0) >= 提升阈值 ? 'old' as const : 'young' as const
    if (块.generation === 代际) return 块
    变化 = true
    return { ...块, generation: 代际 }
  })
  return 变化 ? { ...状态, blocks: 块列表 } : 状态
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
  pluginCompressions: z.number().int().nonnegative(),
  nativeCompressions: z.number().int().nonnegative(),
  pluginTokens: z.number().int().nonnegative(),
  tiers: z.object({
    t1: z.number().int().nonnegative(),
    t2: z.number().int().nonnegative(),
    t3: z.number().int().nonnegative(),
  }),
  blocks: z.array(z.object({
    blockId: z.string(),
    tier: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    source: z.union([z.literal('context'), z.literal('native')]),
    active: z.boolean(),
    compressedTokens: z.number().int().nonnegative(),
    nodes: z.number().int().nonnegative(),
    parents: z.array(z.string()),
    preview: z.string(),
  })),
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

function 标识摘要(摘要: readonly ContentBlock[]): { 块号: string; 层级: 层级; 来源: 'context' | 'native'; 预览: string; 全文: string } {
  const 全文 = 文本(摘要)
  const 匹配 = /^【上下文\s+(b\d+)\s+·\s+T([123])】/.exec(全文)
  return {
    块号: 匹配?.[1] ?? '',
    层级: 匹配 === null ? 1 : Number(匹配[2]) as 层级,
    来源: 匹配 === null ? 'native' : 'context',
    预览: 全文.slice(0, 240),
    全文,
  }
}

function 生成视图(状态: Omit<会话状态, 'view'>): 上下文视图 {
  const 插件块 = 状态.blocks.filter(块 => 块.source === 'context')
  return {
    activeBlocks: 状态.blocks.filter(块 => 块.active).length,
    totalBlocks: 状态.blocks.length,
    compressedTokens: 状态.compressedTokens,
    lastBlockId: 状态.lastBlockId,
    lastError: 状态.lastError,
    pluginCompressions: 插件块.length,
    nativeCompressions: 状态.blocks.length - 插件块.length,
    pluginTokens: 插件块.reduce((合计, 块) => 合计 + 块.compressedTokens, 0),
    tiers: {
      t1: 插件块.filter(块 => 块.tier === 1).length,
      t2: 插件块.filter(块 => 块.tier === 2).length,
      t3: 插件块.filter(块 => 块.tier === 3).length,
    },
    blocks: 状态.blocks.map(块 => ({
      blockId: 块.blockId,
      tier: 块.tier,
      source: 块.source,
      active: 块.active,
      compressedTokens: 块.compressedTokens,
      nodes: 块.shadowedSeqs.length,
      parents: [...块.directBlockIds],
      // 摘要预览只需支撑弹窗一行；标题前缀（【上下文 bNNNNN · TN】）在界面单独展示。
      preview: 块.summaryPreview.replace(/^【上下文[^\n]*】\n?/, '').slice(0, 160),
    })),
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
  const 推算层级 = Math.min(3, 1 + Math.max(0, ...父层级)) as 层级
  const 候选块号 = 标识.来源 === 'context' && 标识.块号.length > 0
    ? 标识.块号
    : `native-${数据.compactionId.slice(0, 12)}`
  const 块号 = 状态.blocks.some(块 => 块.blockId === 候选块号)
    ? `${候选块号}-${事件.seq}`
    : 候选块号
  const 新块: 压缩块 = {
    blockId: 块号,
    compactionId: 数据.compactionId,
    summarySeq: 事件.seq,
    tier: 标识.来源 === 'context' ? 标识.层级 : 推算层级,
    shadowedSeqs: [...数据.shadowedSeqs],
    directBlockIds: 直接父块,
    active: true,
    source: 标识.来源,
    summaryPreview: 标识.预览,
    summary: 标识.全文,
    compressedTokens: 数据.shadowedTokenCount,
    survivedCount: 0,
    generation: 'young',
  }
  const 父块集合 = new Set(直接父块)
  // 存活推进（上游 advanceSurvival）：本次折叠发生前仍活动的块 +1，达到阈值转 old。
  const 块列表 = 状态.blocks.map(块 => {
    if (!块.active) return 块
    const 存活 = (块.survivedCount ?? 0) + 1
    const 提升 = { ...块, survivedCount: 存活, generation: 存活 >= 提升阈值 ? 'old' as const : 块.generation ?? 'young' }
    return 父块集合.has(块.blockId) ? { ...提升, active: false } : 提升
  })
  块列表.push(新块)
  const 最大编号 = 标识.来源 === 'context' && 标识.块号.length > 0
    ? Number(标识.块号.slice(1)) + 1
    : 状态.nextBlockNumber
  const 下一状态 = {
    ...状态,
    blocks: 块列表,
    nextBlockNumber: Math.max(状态.nextBlockNumber, 最大编号),
    compressedTokens: 状态.compressedTokens + 数据.shadowedTokenCount,
    lastBlockId: 块号,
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
    const 块列表 = 状态.blocks.map(候选 => 候选.compactionId === 来源.compactionId
      ? { ...候选, replacementSeq: 事件.seq }
      : 候选)
    const 下一状态 = {
      ...状态,
      blocks: 块列表,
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
    // 视图新增插件统计与块明细后旧缓存行的 view 不再匹配；升版本让缓存按日志重建。
    stateVersion: 3,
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
