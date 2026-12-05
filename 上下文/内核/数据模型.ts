/** 分层压缩只允许三级，第三级继续合并时仍保持第三级。 */
export type 压缩层级 = 1 | 2 | 3

/**
 * 从 DSH compaction 结果派生的纯数据块。
 *
 * `summarySeq` 对应 log-only 的 compaction/summary 事件，
 * `replacementSeq` 对应摘要进入表面的替换节点。较高层块的
 * `shadowedSeqs` 可能引用后者的序号，因而不全是原始叶子。
 */
export interface 压缩块 {
  readonly compactionId: string
  readonly blockId: string
  readonly tier: 压缩层级
  readonly shadowedSeqs: readonly number[]
  readonly directBlockIds: readonly string[]
  readonly active: boolean
  readonly summary: string
  readonly summarySeq?: number | undefined
  readonly replacementSeq?: number | undefined
  /** 存活轮数：每次成功折叠对活动块 +1（上游 advanceSurvival）。 */
  readonly survivedCount?: number | undefined
  /** 达到 promotionThreshold 后转为 old（上游 generation）。 */
  readonly generation?: 'young' | 'old' | undefined
  /** 已退休块不计入待压缩质量，也不再作为蒸馏目标（上游 #5765）。 */
  readonly retired?: boolean | undefined
}

/** 一条候选可压缩范围的摘要，供纯决策层使用。 */
export interface 候选范围摘要 {
  readonly startRef: string
  readonly endRef: string
  readonly tokens: number
  /** 原始字符数；缺省时按 tokens×4 估算（上游 pendingByTier 同款兜底）。 */
  readonly chars?: number | undefined
}

/** 单个层级的待压缩质量与目标。 */
export interface 分层待压缩 {
  readonly tokens: number
  /** T1：消息范围目标。 */
  readonly ranges?: readonly 候选范围摘要[]
  /** T2/T3：块蒸馏目标。 */
  readonly blocks?: readonly string[]
}

/** T1/T2/T3 的待压缩分层。 */
export type 待压缩分层 = Readonly<Record<压缩层级, 分层待压缩>>

/** 登记一次成功压缩所需的最小输入。 */
export interface 新压缩块 {
  readonly compactionId: string
  readonly blockId: string
  readonly shadowedSeqs: readonly number[]
  readonly directBlockIds?: readonly string[]
  readonly summary: string
  readonly summarySeq?: number
  readonly replacementSeq?: number
}

/** 内核只保存块图，不保存消息引用、宿主对象或存储句柄。 */
export interface 压缩状态 {
  readonly blocks: readonly 压缩块[]
}

/** 一次不可变状态迁移及其新块。 */
export interface 应用压缩结果 {
  readonly state: 压缩状态
  readonly block: 压缩块
}
