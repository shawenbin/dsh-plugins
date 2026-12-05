import type { 压缩块, 候选范围摘要, 待压缩分层 } from './数据模型.ts'

/**
 * 分层待压缩质量，对齐上游 `pendingByTier`（compress.ts:2261-2297）：
 *
 * - T1 = 通过最小原文长度门槛的候选范围 token 之和（避免把 apply 侧会整段
 *   拒绝的碎片算成可回收）；
 * - T2 = 所有活动且未退休的 T1 块摘要 token 之和；
 * - T3 = 所有活动且未退休的 T2 块摘要 token 之和。
 *
 * 退休块（`retired`）不计入质量，也不作为蒸馏目标（上游 #5765）。
 */
export function 计算待压缩分层(参数: {
  块们: readonly 压缩块[]
  范围们: readonly 候选范围摘要[]
  计token: (文本: string) => number
  最小原文长度: number
}): 待压缩分层 {
  const { 块们, 范围们, 计token, 最小原文长度 } = 参数
  const 有效范围 =
    最小原文长度 > 0
      ? 范围们.filter(
          (范围) => (范围.chars ?? 范围.tokens * 4) >= 最小原文长度,
        )
      : 范围们

  const 活动 = 块们.filter((块) => 块.active && 块.retired !== true)
  const T1块 = 活动.filter((块) => 块.tier === 1)
  const T2块 = 活动.filter((块) => 块.tier === 2)

  const 汇总 = (清单: readonly 压缩块[]): number =>
    清单.reduce((合计, 块) => 合计 + 计token(块.summary), 0)

  return {
    1: {
      tokens: 有效范围.reduce((合计, 范围) => 合计 + 范围.tokens, 0),
      ranges: 有效范围,
    },
    2: {
      tokens: 汇总(T1块),
      blocks: T1块.map((块) => 块.blockId),
    },
    3: {
      tokens: 汇总(T2块),
      blocks: T2块.map((块) => 块.blockId),
    },
  }
}

/** 把一组块按给定层级的摘要 token 汇总，供诊断与测试复用。 */
export function 汇总块摘要token(
  块们: readonly 压缩块[],
  层: 1 | 2 | 3,
  计token: (文本: string) => number,
): number {
  return 块们
    .filter((块) => 块.active && 块.retired !== true && 块.tier === 层)
    .reduce((合计, 块) => 合计 + 计token(块.summary), 0)
}
