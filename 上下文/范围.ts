import type { Session, SessionSeq } from '@deepseek-ai/dsh-session'
import type { TokenMeter } from '@deepseek-ai/dsh-token-meter'
import { toolPairingBalancedAfter, toolPairingBalancedBefore } from '@deepseek-ai/dsh-compaction'
import { 保护起点, 受保护节点集, type 保护配置 } from './保护.ts'
import { 助手实体, 仅思考, 消息文本, 是否摘要节点 } from './消息.ts'
import type { 压缩块 } from './内核/索引.ts'

export interface 可压缩范围 {
  startRef: string
  endRef: string
  tokens: number
  count: number
  /** 原始字符数：T1 用它过 minCompressRange 门槛。 */
  chars: number
  /** 折叠后产生的块层级：消息范围为 T1，块蒸馏为 T2/T3。 */
  tier: 1 | 2 | 3
  /**
   * 区间内含有摘要 checkpoint 时，节点按“位置”排列而 seq 不再单调，
   * 引用对可能出现 start > end 的数字顺序。折叠按位置解析，仍然正确。
   */
  crossesBlock: boolean
  /** 块蒸馏范围包含的源块号。 */
  blockIds?: readonly string[]
}

export interface 范围配置 extends 保护配置 {
  nudgeGrowthTokens: number
  /** 最小原文长度；低于它的消息范围不推荐（上游 minCompressRange 5000）。 */
  minCompressRange: number
}

function 引用(序号: SessionSeq): string {
  return `m${String(序号).padStart(5, '0')}`
}

/**
 * 计算可压缩范围，对齐上游 `recommend` 的可移植部分：
 *
 * - 先剔除受保护工具节点、已被活动块覆盖的节点、摘要节点（上游
 *   `isSyntheticOrPruned`）——否则推荐出来的区间可能整段折叠为空；
 * - 消息范围按 `nudgeGrowthTokens` 累积，用工具配对平衡点收边；
 * - 边界落在思考块上时按 reasoning-pair 规则外扩，避免思考与回复被拆开；
 * - 块蒸馏范围按 surface 相邻分组，T1 块 → T2，T2 块 → T3。
 */
export function 计算可压缩范围(
  会话: Session,
  meter: TokenMeter,
  配置: 范围配置,
  块们: readonly 压缩块[] = [],
): 可压缩范围[] {
  const 测量 = meter.measure(会话)
  const 节点 = 测量.nodes
  const 保护 = 保护起点(会话, 配置)
  const 受保护 = 受保护节点集(会话, 配置)

  const 已覆盖 = new Set<number>()
  const 摘要序号 = new Set<number>()
  for (const 块 of 块们) {
    for (const 序号 of 块.shadowedSeqs) 已覆盖.add(序号)
    if (块.replacementSeq !== undefined) 摘要序号.add(块.replacementSeq)
    if (块.summarySeq !== undefined) 摘要序号.add(块.summarySeq)
  }

  const 可折 = (索引: number): boolean => {
    if (索引 < 0 || 索引 >= 保护) return false
    const 序号 = 节点[索引]?.seq
    if (序号 === undefined) return false
    if (受保护.has(序号) || 已覆盖.has(序号) || 摘要序号.has(序号)) return false
    return !是否摘要节点(会话, 序号)
  }

  // ── 消息范围 ────────────────────────────────────────────────────────────
  const 结果: 可压缩范围[] = []
  let 起点 =
    节点[0] !== undefined &&
    会话.eventAt(节点[0].seq)?.type === 'system/message'
      ? 1
      : 0
  while (起点 < 保护) {
    while (起点 < 保护 && !可折(起点)) 起点++
    if (起点 >= 保护) break
    while (
      起点 < 保护 &&
      !toolPairingBalancedBefore(会话, 节点[起点]!.seq)
    ) {
      起点++
    }
    if (起点 >= 保护) break

    let tokens = 0
    let 终点 = 起点
    for (; 终点 < 保护; 终点++) {
      if (!可折(终点)) break
      tokens += 节点[终点]!.tokens
      if (
        tokens >= 配置.nudgeGrowthTokens &&
        toolPairingBalancedAfter(会话, 节点[终点]!.seq)
      ) {
        终点++
        break
      }
    }
    let 有效终点 = 终点 - 1
    while (
      有效终点 >= 起点 &&
      (有效终点 >= 保护 ||
        !可折(有效终点) ||
        !toolPairingBalancedAfter(会话, 节点[有效终点]!.seq))
    ) {
      有效终点--
    }
    if (有效终点 < 起点) break

    const 调整 = 调整思考配对(会话, 节点, 起点, 有效终点, 保护, 可折)
    起点 = 调整.起
    有效终点 = 调整.止

    const 片段 = 节点.slice(起点, 有效终点 + 1)
    const chars = 片段.reduce(
      (合计, 节点项) => 合计 + 消息文本(会话, 节点项.seq).length,
      0,
    )
    if (chars >= 配置.minCompressRange) {
      结果.push({
        startRef: 引用(片段[0]!.seq),
        endRef: 引用(片段.at(-1)!.seq),
        tokens: 片段.reduce((和, 节点项) => 和 + 节点项.tokens, 0),
        count: 片段.length,
        chars,
        tier: 1,
        crossesBlock: 片段.some(
          (节点项, 索引) => 索引 > 0 && 节点项.seq < 片段[索引 - 1]!.seq,
        ),
      })
    }
    起点 = 有效终点 + 1
  }

  // ── 块蒸馏范围 ──────────────────────────────────────────────────────────
  const 位置 = new Map<number, number>()
  节点.forEach((节点项, 索引) => 位置.set(节点项.seq, 索引))
  for (const 源层 of [1, 2] as const) {
    const 目标 = 块们
      .filter(
        (块) =>
          块.active &&
          块.retired !== true &&
          块.tier === 源层 &&
          块.replacementSeq !== undefined &&
          位置.has(块.replacementSeq),
      )
      .map((块) => ({ 块, 索引: 位置.get(块.replacementSeq!)! }))
      .sort((甲, 乙) => 甲.索引 - 乙.索引)

    let 组: typeof 目标 = []
    const 收尾 = (): void => {
      if (组.length === 0) return
      const 首 = 组[0]!
      const 尾 = 组[组.length - 1]!
      const 片段 = 节点.slice(首.索引, 尾.索引 + 1)
      结果.push({
        startRef: 首.块.blockId,
        endRef: 尾.块.blockId,
        tokens: 片段.reduce((和, 节点项) => 和 + 节点项.tokens, 0),
        count: 片段.length,
        chars: 片段.reduce((和, 节点项) => 和 + 节点项.tokens * 4, 0),
        tier: (源层 + 1) as 2 | 3,
        crossesBlock: true,
        blockIds: 组.map((项) => 项.块.blockId),
      })
      组 = []
    }
    for (const 项 of 目标) {
      if (组.length > 0 && 项.索引 !== 组[组.length - 1]!.索引 + 1) 收尾()
      组.push(项)
    }
    收尾()
  }

  // 块表只用于存在性校验（保留参数语义，避免调用方传错块号）。
  return 结果.sort((甲, 乙) => 甲.tier - 乙.tier)
}

/** reasoning-pair：范围边界落在思考块时与相邻助手实体一起折叠。 */
function 调整思考配对(
  会话: Session,
  节点: readonly { seq: SessionSeq }[],
  起: number,
  止: number,
  保护: number,
 可折: (索引: number) => boolean,
): { 起: number; 止: number } {
  let 新起 = 起
  let 新止 = 止
  if (仅思考(会话, 节点[新止]!.seq)) {
    while (
      新止 + 1 < 保护 &&
      可折(新止 + 1) &&
      助手实体(会话, 节点[新止 + 1]!.seq)
    ) {
      新止++
    }
  }
  if (助手实体(会话, 节点[新起]!.seq)) {
    while (
      新起 - 1 >= 0 &&
      可折(新起 - 1) &&
      仅思考(会话, 节点[新起 - 1]!.seq)
    ) {
      新起--
    }
  }
  return { 起: 新起, 止: 新止 }
}
