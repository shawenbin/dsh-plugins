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
  readonly summarySeq?: number
  readonly replacementSeq?: number
}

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
