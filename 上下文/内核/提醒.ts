import type { 待压缩分层, 压缩层级 } from './数据模型.ts'

/**
 * 提醒决策内核：逐分支对齐上游 `kernel/src/compress.ts` 的 `decideNudge`
 * （commit master，`decideNudge` 起于第 2274 行）与 `nudge-text` 的语义。
 *
 * 本文件只做纯决策，不接触宿主对象：
 * - 分层待压缩由调用方用 `计算待压缩分层` 预先算好；
 * - 提醒状态的迁移（低水位压低、注入后落闩、压缩成功后复位）都在此完成，
 *   调用方只需保存返回值。
 */

export interface 提醒配置 {
  /** 增长步（上游决定的是自适应值 resolveAdaptiveGrowth，默认 50000）。 */
  readonly growthTokens: number
  readonly growthRatio: number
  readonly growthFloorTokens: number
  readonly growthCapTokens: number
  readonly minGrowthFloorTokens: number
  readonly minGrowthRatio: number
  readonly pressureRatio: number
  readonly minPressureRatio: number
  readonly emergencyRatio: number
  /** 省略时使用 max(5000, round(windowTokens × 1%))；显式 0 表示不设下限。 */
  readonly minPressureBenefitTokens?: number
  readonly tier2GrowthMultiplier: number
  readonly requireUsageSampleForPressure: boolean
  readonly maxEstimateHoldRounds: number
  readonly tiers: {
    readonly enabled: boolean
    readonly tier2Trigger: number
    readonly tier3Trigger: number
  }
  readonly tierGrowthTokens?: Partial<Record<压缩层级, number>>
  /** 最小原文长度：低于它的 T1 范围不计入待压缩，避免推荐被整段拒绝的区间。 */
  readonly minCompressRange: number
  readonly preserveRecentMessages: number
  readonly preserveRecentTokens: number
}

export const 默认提醒配置 = {
  growthTokens: 50_000,
  growthRatio: 0.05,
  growthFloorTokens: 50_000,
  growthCapTokens: 50_000,
  minGrowthFloorTokens: 20_000,
  minGrowthRatio: 0.45,
  pressureRatio: 0.75,
  minPressureRatio: 0.45,
  emergencyRatio: 0.95,
  tier2GrowthMultiplier: 1.5,
  requireUsageSampleForPressure: true,
  maxEstimateHoldRounds: 2,
  tiers: { enabled: true, tier2Trigger: 1000, tier3Trigger: 2000 },
  minCompressRange: 5_000,
  preserveRecentMessages: 3,
  preserveRecentTokens: 5_000,
} as const satisfies 提醒配置

export type 压力档位 = 'none' | 'pressure' | 'emergency'

export interface 提醒状态 {
  /** 每条消息提醒的基线；0 表示尚未建立（上游 lastPerMessageNudgeTokens）。 */
  readonly lastPerMessageNudgeTokens: number
  /** >0 表示仍有未消费的提醒（上游 lastNudgeShownTokens）。 */
  readonly lastNudgeShownTokens: number
  /** 每个层级各自的节流基线（上游 lastShownByTier）。 */
  readonly lastShownByTier: Readonly<Record<number, number>>
  /** 连续“仅估算读数”的轮数（上游 estimateHoldStreak）。 */
  readonly estimateHoldStreak?: number
  /** 用户中断累计的欠账（上游 absorbedDebt；DSH 无 absorb 事件时恒为 0）。 */
  readonly absorbedDebt: number
  readonly absorbCount: number
  /** T1 通道被证明不排空（上游 t1HarvestStall）。 */
  readonly t1HarvestStall?: boolean
  /** 上一次 T1 提醒提供的可回收质量，用于计量收割率（上游 lastT1FirePending）。 */
  readonly lastT1FirePending?: number
}

export interface 提醒输入 {
  readonly tokenCount: number
  /** 读数来源；DSH 用上下文压力投影是否有真实样本判定。 */
  readonly tokenCountSource?: 'usage' | 'estimate'
  readonly windowTokens: number
  /** 百分比压力带使用完整声明窗口；省略时使用 windowTokens。 */
  readonly bandWindowTokens?: number
  readonly 分层?: 待压缩分层
  /** 兼容入口：只给单个最大可回收量时按 T1 处理。 */
  readonly pendingTokens?: number
  readonly state?: 提醒状态
  readonly config?: Partial<提醒配置>
}

export interface 提醒决策 {
  readonly shouldInject: boolean
  readonly tier: 压缩层级 | null
  readonly reason: string
  readonly usage: number
  readonly state: 提醒状态
  readonly targetBlocks: readonly string[]
  readonly breakdown: {
    readonly usage: number
    readonly growth: number
    readonly growthReference: number
    readonly effectiveThreshold: number
    readonly nudgeGrowthTokens: number
    readonly growthFloor: number
    readonly minBenefit: number
    readonly pendingT1: number
    readonly pendingT2: number
    readonly pendingT3: number
  }
}

const 空分层: 待压缩分层 = {
  1: { tokens: 0 },
  2: { tokens: 0 },
  3: { tokens: 0 },
}

const 空状态: 提醒状态 = {
  lastPerMessageNudgeTokens: 0,
  lastNudgeShownTokens: 0,
  lastShownByTier: {},
  absorbedDebt: 0,
  absorbCount: 0,
}

export function 创建提醒状态(): 提醒状态 {
  return 空状态
}

/** 成功压缩后调用：基线归零，下一轮在新读数上重新建立。 */
export function 重置提醒状态(): 提醒状态 {
  return 空状态
}

export function 计算最低压力收益(
  窗口token: number,
  覆盖值?: number,
): number {
  return 覆盖值 ?? Math.max(5_000, Math.round(窗口token * 0.01))
}

/** 上游 resolveAdaptiveGrowth：min(cap, max(floor, round(limit × ratio)))。 */
export function 计算自适应增长(
  窗口token: number,
  配置: Pick<提醒配置, 'growthRatio' | 'growthFloorTokens' | 'growthCapTokens'>,
): number {
  if (!Number.isFinite(窗口token) || 窗口token <= 0) return 配置.growthFloorTokens
  return Math.min(
    配置.growthCapTokens,
    Math.max(配置.growthFloorTokens, Math.round(窗口token * 配置.growthRatio)),
  )
}

function 断言非负有限数(值: number, 名称: string): void {
  if (!Number.isFinite(值) || 值 < 0) {
    throw new RangeError(`${名称} 必须是非负有限数`)
  }
}

/**
 * 上游戳记节点（compress.ts:1562-1617）：所有基线都是低水位——只随观测值
 * 下降，不随之上抬。这样增长永远从最近的低谷计量。
 */
function 压低基线(状态: 提醒状态, 当前token: number): 提醒状态 {
  const 基线 =
    状态.lastPerMessageNudgeTokens === 0 ||
    当前token < 状态.lastPerMessageNudgeTokens
      ? 当前token
      : 状态.lastPerMessageNudgeTokens
  const 已提醒 =
    状态.lastNudgeShownTokens > 0 && 当前token < 状态.lastNudgeShownTokens
      ? 当前token
      : 状态.lastNudgeShownTokens
  let 分层基线 = 状态.lastShownByTier
  const 需压低 = Object.values(分层基线).some((值) => 值 > 当前token)
  if (需压低) {
    const 更新: Record<number, number> = {}
    for (const [层, 值] of Object.entries(分层基线)) {
      更新[Number(层)] = Math.min(值, 当前token)
    }
    分层基线 = 更新
  }
  return {
    ...状态,
    lastPerMessageNudgeTokens: 基线,
    lastNudgeShownTokens: 已提醒,
    lastShownByTier: 分层基线,
  }
}

/** 注入成功后落闩：共享基线压制本轮低优先层级，分层基线压制同层重发。 */
export function 记录提醒已注入(
  状态: 提醒状态,
  当前token: number,
  层: 压缩层级,
  待压缩T1: number,
): 提醒状态 {
  return {
    ...状态,
    lastNudgeShownTokens: 当前token,
    lastShownByTier: { ...状态.lastShownByTier, [层]: 当前token },
    ...(层 === 1
      ? { lastT1FirePending: 待压缩T1 }
      : 状态.lastT1FirePending === undefined
        ? {}
        : { lastT1FirePending: 状态.lastT1FirePending }),
  }
}

/**
 * 成功压缩后的状态迁移（compress.ts:985-1016）：基线、分层节流、欠账全部
 * 归零；同时按收割率更新 T1 通道停滞标记。
 */
export function 记录压缩成功(
  状态: 提醒状态,
  收割token: number,
  产生蒸馏块: boolean,
): 提醒状态 {
  let 停滞 = 状态.t1HarvestStall
  if (产生蒸馏块) {
    停滞 = false
  } else if (
    状态.lastT1FirePending !== undefined &&
    状态.lastT1FirePending > 0
  ) {
    停滞 = 收割token < 0.5 * 状态.lastT1FirePending
  }
  return {
    lastPerMessageNudgeTokens: 0,
    lastNudgeShownTokens: 0,
    lastShownByTier: {},
    absorbedDebt: 0,
    absorbCount: 0,
    ...(状态.estimateHoldStreak === undefined
      ? {}
      : { estimateHoldStreak: 状态.estimateHoldStreak }),
    ...(停滞 === undefined ? {} : { t1HarvestStall: 停滞 }),
  }
}

/**
 * 单个 T1 范围是否值得提供给模型：原文长度必须达到最小压缩范围，
 * 否则 apply 侧会整段拒绝（上游 pendingByTier 的 chars 门槛）。
 */
function 有效T1(分层: 待压缩分层, 最小范围: number): number {
  const 范围们 = 分层[1].ranges
  if (范围们 === undefined || 最小范围 <= 0) return 分层[1].tokens
  return 范围们
    .filter((范围) => (范围.chars ?? 范围.tokens * 4) >= 最小范围)
    .reduce((合计, 范围) => 合计 + 范围.tokens, 0)
}

export function 决定提醒(输入: 提醒输入): 提醒决策 {
  断言非负有限数(输入.tokenCount, 'tokenCount')
  if (!Number.isFinite(输入.windowTokens) || 输入.windowTokens <= 0) {
    throw new RangeError('windowTokens 必须是正有限数')
  }
  const 压力窗口 = 输入.bandWindowTokens ?? 输入.windowTokens
  if (!Number.isFinite(压力窗口) || 压力窗口 <= 0) {
    throw new RangeError('bandWindowTokens 必须是正有限数')
  }

  const 配置: 提醒配置 = {
    ...默认提醒配置,
    ...输入.config,
    tiers: { ...默认提醒配置.tiers, ...输入.config?.tiers },
  }
  // 决策用“进入本轮前”的状态；低水位戳记只影响写回的下一状态（上游戳记
  // 节点在 decideNudge 之前运行，但 decideNudge 读的是未戳记的 state）。
  const 前状态原始 = 输入.state ?? 创建提醒状态()
  const 前状态 = 前状态原始

  const 当前token = 输入.tokenCount
  const 使用率 = 当前token / 压力窗口
  const 增长步 = 配置.growthTokens
  const 最低收益 = 计算最低压力收益(
    输入.windowTokens,
    配置.minPressureBenefitTokens,
  )

  const 分层: 待压缩分层 =
    输入.分层 ??
    (输入.pendingTokens === undefined
      ? 空分层
      : {
          1: { tokens: 输入.pendingTokens },
          2: { tokens: 0 },
          3: { tokens: 0 },
        })

  const 超限 = 使用率 >= 配置.pressureRatio
  const 紧急 = 使用率 >= 配置.emergencyRatio
  const 压力 = 超限 || 紧急

  // 幻影压力守卫：只有本地估算读数时推迟压力注入，但有轮数上限兜底。
  const 连续估算 =
    输入.tokenCountSource === 'estimate'
      ? (前状态.estimateHoldStreak ?? 0) + 1
      : 0
  const 估算上限 = Math.max(
    0,
    Math.floor(配置.maxEstimateHoldRounds ?? 2),
  )
  const 压力因估算推迟 =
    压力 &&
    输入.tokenCountSource === 'estimate' &&
    配置.requireUsageSampleForPressure !== false &&
    连续估算 <= 估算上限

  const 基线 = 前状态.lastPerMessageNudgeTokens
  const 有未消费提醒 = 前状态.lastNudgeShownTokens > 0
  const 增长基准 =
    前状态.lastNudgeShownTokens > 0
      ? 前状态.lastNudgeShownTokens
      : 基线 > 0
        ? 基线
        : 当前token
  const 增长下限 = Math.max(
    配置.minGrowthFloorTokens,
    配置.minGrowthRatio * 增长步,
  )
  const 增长 = 当前token - 增长基准

  const T1有效 = 有效T1(分层, 配置.minCompressRange)
  const T2 = 分层[2].tokens
  const T3 = 分层[3].tokens
  const 最大待压缩 = Math.max(0, T1有效, T2, T3)
  const T2块数 = 分层[2].blocks?.length ?? 0
  const T3块数 = 分层[3].blocks?.length ?? 0

  const 二层阈值 = Math.round(
    增长步 * (配置.tier2GrowthMultiplier ?? 1.5),
  )
  const 层阈值: Record<压缩层级, number> = {
    1: 配置.tierGrowthTokens?.[1] ?? 增长步,
    2: 配置.tierGrowthTokens?.[2] ?? 二层阈值,
    3: 配置.tierGrowthTokens?.[3] ?? 二层阈值,
  }

  const T1通道停滞 = 配置.tiers.enabled && 前状态.t1HarvestStall === true
  // 升级带 [pressureRatio − 0.05, pressureRatio)：压力线以下、只差一点，
  // 此时应指名蒸馏目标，而不是让模型反复做小额 T1 折叠。
  const 升级带可判 =
    !压力 &&
    配置.tiers.enabled &&
    使用率 >= 配置.pressureRatio - 0.05 &&
    使用率 < 配置.pressureRatio

  const 首见质量可达 =
    前状态.lastNudgeShownTokens === 0 &&
    基线 === 0 &&
    使用率 >= 配置.minPressureRatio &&
    最大待压缩 >= 增长步

  const 欠账 = 前状态.absorbedDebt
  const 中断次数 = 前状态.absorbCount
  const 反复中断 = 中断次数 >= 2
  const 可付欠账 = 反复中断 ? 欠账 : 0
  const 积压排空 =
    反复中断 &&
    欠账 > 0 &&
    前状态.lastNudgeShownTokens === 0 &&
    最大待压缩 >= 2 * 层阈值[1] &&
    使用率 >= 配置.minPressureRatio

  const 增长就绪 =
    首见质量可达 ||
    积压排空 ||
    增长 + 可付欠账 >= 增长下限

  const 二层计数就绪 = T2块数 >= 配置.tiers.tier2Trigger
  const 三层计数就绪 = T3块数 >= 配置.tiers.tier3Trigger

  let 目标层: 压缩层级 | null = null
  let 原因 = ''
  let 停滞升级 = false
  let 升级带触发 = false

  if (压力) {
    const 候选: 压缩层级[] = []
    if (!(T1通道停滞 && Math.max(T2, T3) >= 最低收益)) 候选.push(1)
    if (配置.tiers.enabled) 候选.push(2, 3)
    let 最优: 压缩层级 | null = null
    let 最优质量 = 0
    for (const 层 of 候选) {
      const 质量 = 分层[层].tokens
      if (质量 > 最优质量) {
        最优质量 = 质量
        最优 = 层
      }
    }
    if (最优 !== null && 最优质量 >= 最低收益 && !压力因估算推迟) {
      目标层 = 最优
      停滞升级 = T1通道停滞 && 最优 !== 1
      const 标签 = 紧急 ? '紧急' : '超限'
      原因 =
        最优 === 1
          ? `${标签} T1：最大有效可回收 ${最优质量}，占用 ${Math.round(使用率 * 100)}%`
          : `${标签} T${最优} 蒸馏：最大可回收 ${最优质量}（T1 有效 ${T1有效}，T2 ${T2}，T3 ${T3}），占用 ${Math.round(使用率 * 100)}%`
    }
  } else if (增长就绪) {
    // T1 通道被证明不排空时，质量达标的蒸馏层可越过 T1 的支配条件先行。
    if (T1通道停滞 && T3 >= 层阈值[3] && T3 > T2) {
      const 上次 = 前状态.lastShownByTier[3] ?? 0
      if (上次 === 0 || 当前token - 上次 >= 增长下限) {
        目标层 = 3
        停滞升级 = true
        原因 = `T3 凝练就绪：${T3块数} 个 T2 块（${T3} tokens）≥ ${层阈值[3]} 且 > T2 ${T2}，占用 ${Math.round(使用率 * 100)}%`
      }
    }
    if (目标层 === null && T1通道停滞 && T2 >= 层阈值[2]) {
      const 上次 = 前状态.lastShownByTier[2] ?? 0
      if (上次 === 0 || 当前token - 上次 >= 增长下限) {
        目标层 = 2
        停滞升级 = true
        原因 = `T2 蒸馏就绪：${T2块数} 个 T1 块（${T2} tokens）≥ ${层阈值[2]}，占用 ${Math.round(使用率 * 100)}%`
      }
    }
    if (目标层 === null && T1有效 >= 层阈值[1]) {
      目标层 = 1
      原因 = `T1 有效 ${T1有效} ≥ ${层阈值[1]}，增长 ${增长}，占用 ${Math.round(使用率 * 100)}%`
    } else if (
      目标层 === null &&
      配置.tiers.enabled &&
      (二层计数就绪 || (T2 >= 层阈值[2] && T2 > T1有效))
    ) {
      const 上次 = 前状态.lastShownByTier[2] ?? 0
      if (上次 === 0 || 当前token - 上次 >= 增长下限) {
        目标层 = 2
        原因 = 二层计数就绪
          ? `T2 蒸馏就绪：${T2块数} 个 T1 块 ≥ tier2Trigger ${配置.tiers.tier2Trigger}（${T2} tokens），占用 ${Math.round(使用率 * 100)}%`
          : `T2 蒸馏就绪：${T2块数} 个 T1 块（${T2} tokens）≥ ${层阈值[2]} 且 > T1 有效 ${T1有效}，占用 ${Math.round(使用率 * 100)}%`
      }
    } else if (
      目标层 === null &&
      配置.tiers.enabled &&
      (三层计数就绪 || (T3 >= 层阈值[3] && T3 > T2 && T3 > T1有效))
    ) {
      const 上次 = 前状态.lastShownByTier[3] ?? 0
      if (上次 === 0 || 当前token - 上次 >= 增长下限) {
        目标层 = 3
        原因 = 三层计数就绪
          ? `T3 凝练就绪：${T3块数} 个 T2 块 ≥ tier3Trigger ${配置.tiers.tier3Trigger}（${T3} tokens），占用 ${Math.round(使用率 * 100)}%`
          : `T3 凝练就绪：${T3块数} 个 T2 块（${T3} tokens）≥ ${层阈值[3]} 且 > T2 ${T2}、> T1 有效 ${T1有效}，占用 ${Math.round(使用率 * 100)}%`
      }
    }
  }

  if (目标层 === null && 升级带可判) {
    const 半阈值 = Math.round(层阈值[1] * 0.5)
    const T2可达 = T2 >= 半阈值
    const T3可达 = T3 >= 半阈值
    if (T2可达 || T3可达) {
      const 最优: 压缩层级 = T3可达 && T3 >= T2 ? 3 : 2
      目标层 = 最优
      升级带触发 = true
      原因 =
        最优 === 3
          ? `升级带 T3 凝练：占用 ${Math.round(使用率 * 100)}% 处于升级带（≥ ${Math.round((配置.pressureRatio - 0.05) * 100)}%），${T3块数} 个 T2 块（${T3} tokens）≥ T1 阈值的一半 ${半阈值}（T1 有效 ${T1有效}，T2 ${T2}）`
          : `升级带 T2 蒸馏：占用 ${Math.round(使用率 * 100)}% 处于升级带（≥ ${Math.round((配置.pressureRatio - 0.05) * 100)}%），${T2块数} 个 T1 块（${T2} tokens）≥ T1 阈值的一半 ${半阈值}（T1 有效 ${T1有效}，T3 ${T3}）`
    }
  }

  const 应注入 = 目标层 !== null
  if (应注入 && 首见质量可达) 原因 += ' [首见质量]'
  if (应注入 && 停滞升级) 原因 += ' [T1 收割停滞]'
  if (应注入 && 升级带触发) 原因 += ' [升级带]'

  if (!应注入) {
    if (压力 && 压力因估算推迟) {
      const 标签 = 紧急 ? '紧急' : '超限'
      原因 = `${标签}：占用 ${Math.round(使用率 * 100)}% 但读数为估算级（本轮无真实计费样本，最大可回收 ${最大待压缩}）；压力注入推迟（估算轮 ${连续估算} / ${估算上限}），等待真实读数或兜底轮次到期`
    } else if (压力) {
      const 标签 = 紧急 ? '紧急' : '超限'
      原因 =
        最大待压缩 === 0
          ? `${标签}：占用 ${Math.round(使用率 * 100)}% 但没有任何层有有效可回收内容（T1 有效 ${T1有效}，T2 ${T2}，T3 ${T3}）；不提供低于最小压缩范围的候选`
          : `${标签}：占用 ${Math.round(使用率 * 100)}% 但最大可回收 ${最大待压缩} < 最低收益 ${最低收益}（T1 有效 ${T1有效}，T2 ${T2}，T3 ${T3}）；低于收益下限的重写几乎回收不到内容`
    } else {
      const 可达: string[] = []
      for (const 层 of [1, 2, 3] as const) {
        if (配置.tiers.enabled || 层 === 1) {
          if (分层[层].tokens >= 层阈值[层]) 可达.push(`T${层} ${分层[层].tokens}`)
        }
      }
      const 阻塞: string[] = []
      for (const 层 of [1, 2, 3] as const) {
        const 上次 = 前状态.lastShownByTier[层] ?? 0
        if (上次 > 0 && 当前token - 上次 < 增长下限) 阻塞.push(`T${层}（节流）`)
      }
      const 最小阈值 = Math.min(层阈值[1], 层阈值[2], 层阈值[3])
      const 分段: string[] = []
      if (最大待压缩 < 最小阈值) 分段.push(`最大可回收 ${最大待压缩} < 阈值 ${最小阈值}`)
      if (增长 < 增长下限) {
        分段.push(
          欠账 > 0 && !反复中断
            ? `增长 ${增长} + 欠账 ${欠账} 暂不计入（仅一次中断）< 下限 ${增长下限}`
            : 可付欠账 > 0
              ? `增长 ${增长} + 欠账 ${欠账}（${中断次数} 次中断）< 下限 ${增长下限}`
              : `增长 ${增长} < 下限 ${增长下限}`,
        )
      }
      if (升级带可判) {
        分段.push(
          `处于升级带但 T2 ${T2} / T3 ${T3} < T1 阈值的一半 ${Math.round(层阈值[1] * 0.5)}，没有可指名的蒸馏目标`,
        )
      }
      if (分段.length === 0) 分段.push(`最大可回收 ${最大待压缩}，增长 ${增长}`)
      原因 = `${分段.join('；')}${可达.length > 0 ? `，可达：${可达.join('、')}` : ''}${阻塞.length > 0 ? `，阻塞：${阻塞.join('、')}` : ''}`
    }
  }

  const 迁移后状态 = 压低基线(前状态原始, 当前token)
  const 注入后状态: 提醒状态 = 应注入
    ? 记录提醒已注入(迁移后状态, 当前token, 目标层 as 压缩层级, T1有效)
    : 迁移后状态
  const 末状态: 提醒状态 = {
    ...注入后状态,
    ...(连续估算 > 0 ? { estimateHoldStreak: 连续估算 } : {}),
  }

  return {
    shouldInject: 应注入,
    tier: 目标层,
    reason: 原因,
    usage: 使用率,
    state: 末状态,
    targetBlocks: 目标层 === null ? [] : (分层[目标层].blocks ?? []),
    breakdown: {
      usage: 使用率,
      growth: 增长,
      growthReference: 增长基准,
      effectiveThreshold: 有未消费提醒 ? Math.floor(增长步 / 2) : 增长步,
      nudgeGrowthTokens: 增长步,
      growthFloor: 增长下限,
      minBenefit: 最低收益,
      pendingT1: T1有效,
      pendingT2: T2,
      pendingT3: T3,
    },
  }
}
