import type { Context } from '@deepseek-ai/cordis'
import type { Session, SessionEvent, SessionSeq } from '@deepseek-ai/dsh-session'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import {
  决定提醒,
  创建提醒状态,
  计算最低压力收益,
  计算待压缩分层,
  记录压缩成功,
  type 提醒状态,
  type 候选范围摘要,
} from './内核/索引.ts'
import { 计算可压缩范围 } from './范围.ts'
import type { 折叠配置 } from './原生折叠.ts'
import type { 会话状态, 状态读取器 } from './会话投影.ts'
import type { 钉住表 } from './钉住.ts'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    context: {
      kind: 'context'
      form: 'notice'
      summary: string
      /** 提醒状态快照：会话回放时从这里恢复，代替上游的磁盘 state 文件。 */
      nudge?: 提醒状态
    }
  }
}

export interface 提醒插件配置 extends 折叠配置 {
  nudgeGrowthTokens: number
  defaultContextWindow: number
  pressureRatio: number
  minPressureRatio: number
  emergencyRatio: number
  minPressureBenefitTokens: number
  tier2GrowthMultiplier: number
  tiersEnabled: boolean
  tier2Trigger: number
  tier3Trigger: number
  minGrowthFloorTokens: number
  minGrowthRatio: number
  requireUsageSampleForPressure: boolean
  maxEstimateHoldRounds: number
  /** 超窗告警线（上游 truncate.threshold 0.95）。 */
  truncateThreshold: number
}

const 档位名: Record<number, string> = { 1: 'T1', 2: 'T2 蒸馏', 3: 'T3 凝练' }

/** 与上游 estimateTextTokens 同款：字符数 / 4 向上取整。 */
function 估算token(文本: string): number {
  return Math.ceil(文本.length / 4)
}

/**
 * 从会话事件恢复提醒状态：
 * 1. 最近一条上下文提醒消息携带的状态快照（`source.nudge`）；
 * 2. 快照之后的成功折叠按上游 `applyCompression` 的规则复位基线，
 *    并按收割率更新 T1 通道停滞标记。
 *
 * 这样提醒状态随会话日志持久化，进程重启或会话恢复后不会重复提醒。
 */
export function 恢复提醒状态(会话: Session): 提醒状态 {
  let 快照: 提醒状态 = 创建提醒状态()
  let 快照序号 = -1
  for (let 序号 = 会话.seq - 1; 序号 >= 0; 序号--) {
    const 事件 = 会话.eventAt(序号 as SessionSeq) as SessionEvent | undefined
    if (事件?.type !== 'user/message') continue
    const 来源 = (事件.data as { source?: { kind?: string; nudge?: 提醒状态 } }).source
    if (来源?.kind === 'context' && 来源.nudge !== undefined) {
      快照 = 来源.nudge
      快照序号 = 序号
      break
    }
  }
  if (快照序号 < 0) return 快照

  let 收割 = 0
  let 产生蒸馏块 = false
  for (let 序号 = 快照序号 + 1; 序号 < 会话.seq; 序号++) {
    const 事件 = 会话.eventAt(序号 as SessionSeq) as SessionEvent | undefined
    if (事件?.type !== 'compaction/summary') continue
    const 数据 = 事件.data as {
      shadowedTokenCount?: number
      summary?: readonly { type: string; text?: string }[]
    }
    收割 += 数据.shadowedTokenCount ?? 0
    const 文本 = (数据.summary ?? [])
      .filter((块) => 块.type === 'text')
      .map((块) => 块.text ?? '')
      .join('\n')
    if (/【上下文\s+b\d+\s+·\s+T[23]】/.test(文本)) 产生蒸馏块 = true
  }
  return 收割 > 0 || 产生蒸馏块
    ? 记录压缩成功(快照, 收割, 产生蒸馏块)
    : 快照
}

/** 提醒正文：只放“现在该做什么”，完整清单常驻系统提示。 */
function 渲染提醒(参数: {
  原因: string
  层: 1 | 2 | 3 | null
  当前token: number
  窗口token: number
  使用率: number
  可压缩token: number
  范围: ReadonlyArray<{ startRef: string; endRef: string; tokens: number; tier: number; blockIds?: readonly string[] }>
  活动块: ReadonlyArray<{ blockId: string; tier: number; tokens: number }>
  钉住事实: readonly string[]
}): string {
  const 头 =
    参数.层 === 3
      ? '【上下文管理提醒 · T3 凝练】把已有的 T2 块再合并成长期事实。'
      : 参数.层 === 2
        ? '【上下文管理提醒 · T2 蒸馏】把多个 T1 块合并成一份蒸馏摘要。'
        : 参数.层 === 1
          ? '【上下文管理提醒 · T1 折叠】折叠较早且已消费的原始历史。'
          : '【上下文管理提醒】'
  const 行 = [
    头,
    `当前约 ${参数.当前token.toLocaleString()} tokens（窗口 ${参数.窗口token.toLocaleString()}，占用 ${(参数.使用率 * 100).toFixed(0)}%，可回收约 ${参数.可压缩token.toLocaleString()}）。`,
    `依据：${参数.原因}`,
    '候选范围：',
    ...参数.范围
      .slice(0, 8)
      .map(
        (项) =>
          `- ${项.startRef}–${项.endRef} · T${项.tier}${项.blockIds === undefined ? '' : ` · ${项.blockIds.length} 个源块`} · 约 ${项.tokens.toLocaleString()} tokens`,
      ),
  ]
  if (参数.活动块.length > 0) {
    行.push(
      `活动块：${参数.活动块
        .slice(-6)
        .map((块) => `${块.blockId}(T${块.tier}·${块.tokens.toLocaleString()}tok)`)
        .join('、')}`,
    )
  }
  if (参数.钉住事实.length > 0) {
    行.push('钉住事实（不参与折叠，写摘要时照抄）：', ...参数.钉住事实.slice(0, 8).map((条目) => `- ${条目}`))
  }
  行.push(
    '一次 context_compress 只折叠一个范围。摘要按清单写，不要把结论写成「见 bXXXX」：',
    '- KEEP：带行号的完整路径、决策与理由、错误原文、用户约束、Open objectives 一行（带消息号）',
    '- DROP：重复读取、冗长日志、已消费探索；死胡同只留一行教训',
  )
  return 行.join('\n')
}

export function 注册增长提醒(
  宿主: Context,
  配置: 提醒插件配置,
  状态句柄: 状态读取器,
  钉住: 钉住表,
): void {
  // 进程内缓存：避免每轮都从头扫描事件；跨进程恢复走 恢复提醒状态。
  const 缓存 = new WeakMap<Session, { 序号: number; 状态: 提醒状态 }>()
  宿主.on('agent/pre-step', async ({ agent }, next) => {
    const 决策 = await next()
    try {
      const 会话 = agent.session
      const 测量 = 宿主.tokenMeter.measure(会话)
      const 状态 = 状态句柄.stateOf(会话)
      const 范围 = 计算可压缩范围(会话, 宿主.tokenMeter, 配置, 状态.blocks)
      const 消息范围: 候选范围摘要[] = 范围
        .filter((项) => 项.tier === 1)
        .map((项) => ({
          startRef: 项.startRef,
          endRef: 项.endRef,
          tokens: 项.tokens,
          chars: 项.chars,
        }))
      const 分层 = 计算待压缩分层({
        块们: 状态.blocks,
        范围们: 消息范围,
        计token: 估算token,
        最小原文长度: 配置.minCompressRange,
      })
      const 压力 = 宿主.tokenMeter.contextPressure(会话)
      const 窗口 = 压力.contextWindow ?? 配置.defaultContextWindow
      const 缓存项 = 缓存.get(会话)
      const 前状态 =
        缓存项 !== undefined && 缓存项.序号 === 会话.seq
          ? 缓存项.状态
          : 恢复提醒状态(会话)

      const 提醒配置: {
        growthTokens: number
        pressureRatio: number
        minPressureRatio: number
        emergencyRatio: number
        minPressureBenefitTokens?: number
        tier2GrowthMultiplier: number
        tiers: { enabled: boolean; tier2Trigger: number; tier3Trigger: number }
        minGrowthFloorTokens: number
        minGrowthRatio: number
        requireUsageSampleForPressure: boolean
        maxEstimateHoldRounds: number
        minCompressRange: number
        preserveRecentMessages: number
        preserveRecentTokens: number
      } = {
        growthTokens: 配置.nudgeGrowthTokens,
        pressureRatio: 配置.pressureRatio,
        minPressureRatio: 配置.minPressureRatio,
        emergencyRatio: 配置.emergencyRatio,
        tier2GrowthMultiplier: 配置.tier2GrowthMultiplier,
        tiers: {
          enabled: 配置.tiersEnabled,
          tier2Trigger: 配置.tier2Trigger,
          tier3Trigger: 配置.tier3Trigger,
        },
        minGrowthFloorTokens: 配置.minGrowthFloorTokens,
        minGrowthRatio: 配置.minGrowthRatio,
        requireUsageSampleForPressure: 配置.requireUsageSampleForPressure,
        maxEstimateHoldRounds: 配置.maxEstimateHoldRounds,
        minCompressRange: 配置.minCompressRange,
        preserveRecentMessages: 配置.preserveRecentMessages,
        preserveRecentTokens: 配置.preserveRecentTokens,
      }
      if (配置.minPressureBenefitTokens > 0) 提醒配置.minPressureBenefitTokens = 配置.minPressureBenefitTokens

      const 提醒 = 决定提醒({
        tokenCount: 测量.totalTokens,
        tokenCountSource: 压力.pressureTokens === undefined ? 'estimate' : 'usage',
        windowTokens: 窗口,
        ...(压力.contextWindow === undefined ? {} : { bandWindowTokens: 压力.contextWindow }),
        分层,
        state: 前状态,
        config: 提醒配置,
      })
      缓存.set(会话, { 序号: 会话.seq, 状态: 提醒.state })
      if (!提醒.shouldInject) {
        // 超窗安全阀（上游 truncate.threshold 的 DSH 原生映射）：
        // 内容级截断属于代理模式能力，原生模式下由宿主溢出恢复处理；这里
        // 只保证「已越线且无可折叠内容」不被静默吞掉。
        const 总量 =
          提醒.breakdown.pendingT1 +
         提醒.breakdown.pendingT2 +
          提醒.breakdown.pendingT3
        if (提醒.usage >= 配置.truncateThreshold && 总量 === 0) {
          agent.inject(createUserMessage({
            content: [{
              type: 'text',
              text: `【上下文已越超窗线 ${Math.round(配置.truncateThreshold * 100)}%】当前约 ${测量.totalTokens.toLocaleString()} tokens，但没有任何可折叠内容（T1/T2/T3 均为 0）。本插件不做内容截断（那是代理模式能力），请立即收束当前子任务；宿主会在请求溢出时执行原生压缩/截断。`,
            }],
            source: {
              kind: 'context',
              form: 'notice',
              summary: '上下文已越超窗线且无可折叠内容',
            },
          }))
        }
        return 决策
      }

      const 活动块 = 状态.blocks
        .filter((块) => 块.active)
        .map((块) => ({
          blockId: 块.blockId,
          tier: 块.tier,
          tokens: 块.compressedTokens,
        }))
      const 目标范围 =
        提醒.tier === null || 提醒.tier === 1
          ? 范围.filter((项) => 项.tier === 1)
          : 范围.filter((项) => 项.tier === 提醒.tier)
      const 目标可回收 =
        提醒.tier === 3
          ? 提醒.breakdown.pendingT3
          : 提醒.tier === 2
            ? 提醒.breakdown.pendingT2
            : 提醒.breakdown.pendingT1
      const 文本 = 渲染提醒({
        原因: 提醒.reason,
        层: 提醒.tier,
        当前token: 测量.totalTokens,
        窗口token: 窗口,
        使用率: 提醒.usage,
        可压缩token: 目标可回收,
        范围: 目标范围,
        活动块,
        钉住事实: 钉住.读取(会话.id),
      })
      agent.inject(createUserMessage({
        content: [{ type: 'text', text: 文本 }],
        source: {
          kind: 'context',
          form: 'notice',
          summary: `上下文建议${档位名[提醒.tier ?? 1]}（最低收益 ${计算最低压力收益(
            窗口,
            配置.minPressureBenefitTokens > 0
              ? 配置.minPressureBenefitTokens
              : undefined,
          )}）`,
          nudge: 提醒.state,
        },
      }))
    } catch (错误) {
      宿主.logger.warn(`上下文增长提醒失败：${错误 instanceof Error ? 错误.message : String(错误)}`)
    }
    return 决策
  })
}
