export interface 提醒配置 {
  readonly growthTokens: number
  readonly pressureRatio: number
  readonly emergencyRatio: number
  /** 省略时使用 max(5000, round(windowTokens × 1%))；显式 0 表示不设下限。 */
  readonly minPressureBenefitTokens?: number
  readonly preserveRecentMessages: number
  readonly preserveRecentTokens: number
}

export const 默认提醒配置 = {
  growthTokens: 50_000,
  pressureRatio: 0.75,
  emergencyRatio: 0.95,
  preserveRecentMessages: 3,
  preserveRecentTokens: 5_000,
} as const satisfies 提醒配置

export type 压力档位 = 'none' | 'pressure' | 'emergency'
export type 提醒原因 = 'none' | 'growth' | 'pressure' | 'emergency'

export interface 提醒状态 {
  /** 增长低水位；任何提醒成功后重新锚定，避免每轮重复。 */
  readonly referenceTokens: number | null
  /** 已进入且已提醒的压力带，跌出 pressure 后才会解除。 */
  readonly pressureBand: 压力档位
}

export interface 提醒输入 {
  readonly tokenCount: number
  readonly windowTokens: number
  /** 当前各压缩路径中最大的可回收 token 数。 */
  readonly pendingTokens: number
  readonly state?: 提醒状态
  readonly config?: Partial<提醒配置>
  /** 百分比压力带使用完整声明窗口；省略时使用 windowTokens。 */
  readonly bandWindowTokens?: number
}

export interface 提醒决策 {
  readonly shouldInject: boolean
  readonly reason: 提醒原因
  readonly usage: number
  readonly growth: number
  readonly growthThreshold: number
  readonly minBenefit: number
  readonly state: 提醒状态
}

export function 创建提醒状态(当前token?: number): 提醒状态 {
  return {
    referenceTokens: 当前token ?? null,
    pressureBand: 'none',
  }
}

/** 成功压缩后调用：以压缩后的读数重新建立增长和压力基线。 */
export function 重置提醒状态(当前token?: number): 提醒状态 {
  return 创建提醒状态(当前token)
}

export function 计算最低压力收益(
  窗口token: number,
  覆盖值?: number,
): number {
  return 覆盖值 ?? Math.max(5_000, Math.round(窗口token * 0.01))
}

function 断言非负有限数(值: number, 名称: string): void {
  if (!Number.isFinite(值) || 值 < 0) {
    throw new RangeError(`${名称} 必须是非负有限数`)
  }
}

/**
 * 基于增长与压力的纯决策。压力优先于增长，emergency 优先于 pressure。
 * 同一压力带只提醒一次；增长从低水位计量，成功后重置，因此安静轮次
 * 不会重复注入。所有状态通过返回值迁移，不修改传入对象。
 */
export function 决定提醒(输入: 提醒输入): 提醒决策 {
  断言非负有限数(输入.tokenCount, 'tokenCount')
  断言非负有限数(输入.pendingTokens, 'pendingTokens')
  if (!Number.isFinite(输入.windowTokens) || 输入.windowTokens <= 0) {
    throw new RangeError('windowTokens 必须是正有限数')
  }

  const 压力窗口 = 输入.bandWindowTokens ?? 输入.windowTokens
  if (!Number.isFinite(压力窗口) || 压力窗口 <= 0) {
    throw new RangeError('bandWindowTokens 必须是正有限数')
  }

  const 配置: 提醒配置 = { ...默认提醒配置, ...输入.config }
  const 前状态 = 输入.state ?? 创建提醒状态()
  const 当前token = 输入.tokenCount
  const 上次基线 = 前状态.referenceTokens
  const 低水位基线 =
    上次基线 === null || 当前token < 上次基线 ? 当前token : 上次基线
  const 增长 = 上次基线 === null ? 0 : Math.max(0, 当前token - 上次基线)
  const 使用率 = 当前token / 压力窗口
  const 最低收益 = 计算最低压力收益(
    输入.windowTokens,
    配置.minPressureBenefitTokens,
  )
  const 当前档位: 压力档位 =
    使用率 >= 配置.emergencyRatio
      ? 'emergency'
      : 使用率 >= 配置.pressureRatio
        ? 'pressure'
        : 'none'
  const 收益足够 = 输入.pendingTokens > 0 && 输入.pendingTokens >= 最低收益

  let 原因: 提醒原因 = 'none'
  if (
    当前档位 === 'emergency' &&
    前状态.pressureBand !== 'emergency' &&
    收益足够
  ) {
    原因 = 'emergency'
  } else if (
    当前档位 !== 'none' &&
    前状态.pressureBand === 'none' &&
    收益足够
  ) {
    原因 = 'pressure'
  } else if (
    增长 >= 配置.growthTokens &&
    输入.pendingTokens > 0
  ) {
    原因 = 'growth'
  }

  const 已提醒 = 原因 !== 'none'
  let 下一档位 = 前状态.pressureBand
  if (当前档位 === 'none') {
    下一档位 = 'none'
  } else if (原因 === 'pressure' || 原因 === 'emergency') {
    下一档位 = 当前档位
  } else if (前状态.pressureBand !== 'pressure' && 前状态.pressureBand !== 'emergency') {
    // 尚未真正提醒过的压力带不落闩，收益稍后达标仍可提醒。
    下一档位 = 'none'
  }

  return {
    shouldInject: 已提醒,
    reason: 原因,
    usage: 使用率,
    growth: 增长,
    growthThreshold: 配置.growthTokens,
    minBenefit: 最低收益,
    state: {
      referenceTokens: 已提醒 ? 当前token : 低水位基线,
      pressureBand: 下一档位,
    },
  }
}

export interface 评估提醒参数 {
  readonly 当前token: number
  readonly 基线token: number | null
  readonly 窗口token: number
  readonly 可压缩token: number
  readonly 配置?: Partial<提醒配置>
}

export interface 评估提醒结果 {
  readonly 应提醒: boolean
  readonly 原因: 提醒原因
  readonly 新基线token: number
}

/**
 * 只依赖单个基线的宿主薄封装。同一读数不会连续触发压力提醒；读数下降
 * 或显式重置基线后重新武装，增长达到阈值时也可在压力带内再次提醒。
 */
export function 评估提醒(参数: 评估提醒参数): 评估提醒结果 {
  断言非负有限数(参数.当前token, '当前token')
  断言非负有限数(参数.可压缩token, '可压缩token')
  if (!Number.isFinite(参数.窗口token) || 参数.窗口token <= 0) {
    throw new RangeError('窗口token 必须是正有限数')
  }
  if (参数.基线token !== null) 断言非负有限数(参数.基线token, '基线token')

  const 配置: 提醒配置 = { ...默认提醒配置, ...参数.配置 }
  const 当前 = 参数.当前token
  const 原基线 = 参数.基线token
  const 低水位 = 原基线 === null ? 当前 : Math.min(原基线, 当前)
  const 增长 = 原基线 === null ? 0 : Math.max(0, 当前 - 原基线)
  const 使用率 = 当前 / 参数.窗口token
  const 最低收益 = 计算最低压力收益(
    参数.窗口token,
    配置.minPressureBenefitTokens,
  )
  const 压力收益足够 =
    参数.可压缩token > 0 && 参数.可压缩token >= 最低收益
  const 压力可提醒 =
    原基线 === null || 原基线 < 参数.窗口token * 配置.pressureRatio
  const 紧急可提醒 =
    原基线 === null || 原基线 < 参数.窗口token * 配置.emergencyRatio

  let 原因: 提醒原因 = 'none'
  if (
    使用率 >= 配置.emergencyRatio &&
    压力收益足够 &&
    紧急可提醒
  ) {
    原因 = 'emergency'
  } else if (
    使用率 >= 配置.pressureRatio &&
    压力收益足够 &&
    压力可提醒
  ) {
    原因 = 'pressure'
  } else if (增长 >= 配置.growthTokens && 参数.可压缩token > 0) {
    原因 = 'growth'
  }

  const 应提醒 = 原因 !== 'none'
  return {
    应提醒,
    原因,
    新基线token: 应提醒 ? 当前 : 低水位,
  }
}
