import z from '@deepseek-ai/schemastery'
import type { 折叠配置 } from './原生折叠.ts'

/** 插件运行时使用的普通值视图；每次读取都会解析最新的 volatile 值。 */
export interface 插件配置 extends 折叠配置 {
  enabled: boolean
  nudgeGrowthTokens: number
  defaultContextWindow: number
  pressureRatio: number
  minPressureRatio: number
  emergencyRatio: number
  /** 0 表示按 max(5000, 窗口×1%) 自适应。 */
  minPressureBenefitTokens: number
  tier2GrowthMultiplier: number
  tiersEnabled: boolean
  tier2Trigger: number
  tier3Trigger: number
  minGrowthFloorTokens: number
  minGrowthRatio: number
  requireUsageSampleForPressure: boolean
  maxEstimateHoldRounds: number
  /** 块存活到第几轮转为 old（上游 promotionThreshold）。 */
  promotionThreshold: number
  /** 超窗告警线（上游 truncate.threshold）；DSH 原生模式下用于提示，不做内容重写。 */
  truncateThreshold: number
  /** 钉住事实的条数上限；0 表示不限制。 */
  maxPinnedFacts: number
}

export const 默认配置: Readonly<插件配置> = {
  enabled: true,
  nudgeGrowthTokens: 50000,
  defaultContextWindow: 200000,
  pressureRatio: 0.75,
  minPressureRatio: 0.45,
  emergencyRatio: 0.95,
  minPressureBenefitTokens: 0,
  tier2GrowthMultiplier: 1.5,
  tiersEnabled: true,
  tier2Trigger: 1000,
  tier3Trigger: 2000,
  minGrowthFloorTokens: 20000,
  minGrowthRatio: 0.45,
  requireUsageSampleForPressure: true,
  maxEstimateHoldRounds: 2,
  promotionThreshold: 5,
  truncateThreshold: 0.95,
  preserveRecentMessages: 3,
  preserveRecentTokens: 5000,
  protectedTools: [],
  protectedLatestTools: [],
  neverPreserveRecentTools: [],
  minCompressRange: 5000,
  maxSummaryChars: 20000,
  minSummaryCategories: 2,
  enforceSummaryChecklist: false,
  maxPinnedFacts: 20,
}

/**
 * 设置表单只投影 volatile 字段。enabled 仍由插件管理页的启停开关负责，
 * 避免热切换时遗留工具、提示词或事件监听器；其余 26 项均可安全热更新。
 */
export const Config = z.object({
  enabled: z.boolean().default(true),
  nudgeGrowthTokens: z.number().step(1).min(1000).default(50000).volatile(),
  defaultContextWindow: z.number().step(1).min(1000).default(200000).volatile(),
  pressureRatio: z.number().step(0.01).min(0.1).max(1).default(0.75).volatile(),
  minPressureRatio: z.number().step(0.01).min(0).max(1).default(0.45).volatile(),
  emergencyRatio: z.number().step(0.01).min(0.1).max(1).default(0.95).volatile(),
  minPressureBenefitTokens: z.number().step(1).min(0).default(0).volatile(),
  tier2GrowthMultiplier: z.number().step(0.1).min(1).default(1.5).volatile(),
  tiersEnabled: z.boolean().default(true).volatile(),
  tier2Trigger: z.number().step(1).min(1).default(1000).volatile(),
  tier3Trigger: z.number().step(1).min(2).default(2000).volatile(),
  minGrowthFloorTokens: z.number().step(1).min(0).default(20000).volatile(),
  minGrowthRatio: z.number().step(0.01).min(0).default(0.45).volatile(),
  requireUsageSampleForPressure: z.boolean().default(true).volatile(),
  maxEstimateHoldRounds: z.number().step(1).min(0).default(2).volatile(),
  promotionThreshold: z.number().step(1).min(1).default(5).volatile(),
  truncateThreshold: z.number().step(0.01).min(0.1).max(1).default(0.95).volatile(),
  preserveRecentMessages: z.number().step(1).min(0).default(3).volatile(),
  preserveRecentTokens: z.number().step(1).min(0).default(5000).volatile(),
  protectedTools: z.array(z.string()).default([]).volatile(),
  protectedLatestTools: z.array(z.string()).default([]).volatile(),
  neverPreserveRecentTools: z.array(z.string()).default([]).volatile(),
  minCompressRange: z.number().step(1).min(0).default(5000).volatile(),
  maxSummaryChars: z.number().step(1).min(50).default(20000).volatile(),
  minSummaryCategories: z.number().step(1).min(0).max(6).default(2).volatile(),
  /** 上游只校验长度；清单校验是本地增强，默认关闭以保持行为一致。 */
  enforceSummaryChecklist: z.boolean().default(false).volatile(),
  maxPinnedFacts: z.number().step(1).min(0).default(20).volatile(),
})

interface 配置引用<配置值> { get: () => 配置值 }

/** 同时接受测试中的普通值和 Loader 注入的 volatile 引用。 */
export type 插件配置输入 = {
  [键 in keyof 插件配置]?: 插件配置[键] | 配置引用<插件配置[键]>
}

function 解引用<配置值>(值: 配置值 | 配置引用<配置值> | undefined, 默认值: 配置值): 配置值 {
  if (值 !== null && typeof 值 === 'object' && 'get' in 值 && typeof 值.get === 'function') {
    return (值 as 配置引用<配置值>).get() ?? 默认值
  }
  return (值 ?? 默认值) as 配置值
}

/**
 * 创建普通属性访问外观，但不在 apply 时固化 volatile 值。
 * 每个提醒、范围判断和折叠操作都会看到最近一次已接受的设置。
 */
export function 创建配置视图(用户配置: 插件配置输入 = {}): 插件配置 {
  const 视图 = {} as 插件配置
  for (const 键 of Object.keys(默认配置) as (keyof 插件配置)[]) {
    Object.defineProperty(视图, 键, {
      enumerable: true,
      configurable: false,
      get: () => 解引用(用户配置[键], 默认配置[键]),
    })
  }
  return 视图
}
