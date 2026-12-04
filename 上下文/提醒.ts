import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { 评估提醒 } from './内核/索引.ts'
import { 计算可压缩范围 } from './范围.ts'
import type { 折叠配置 } from './原生折叠.ts'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    context: { kind: 'context'; form: 'notice'; summary: string }
  }
}

interface 提醒运行状态 {
  基线: number | null
}

export function 注册增长提醒(宿主: Context, 配置: 折叠配置 & { nudgeGrowthTokens: number; defaultContextWindow: number }): void {
  const 会话状态 = new WeakMap<Session, 提醒运行状态>()
  宿主.on('agent/pre-step', async ({ agent }, next) => {
    const 决策 = await next()
    try {
      const 测量 = 宿主.tokenMeter.measure(agent.session)
      const 范围 = 计算可压缩范围(agent.session, 宿主.tokenMeter, 配置)
      const 待压缩 = 范围.reduce((最大, 项) => Math.max(最大, 项.tokens), 0)
      const 状态 = 会话状态.get(agent.session) ?? { 基线: null }
      const 窗口 = 宿主.tokenMeter.contextPressure(agent.session).contextWindow ?? 配置.defaultContextWindow
      const 提醒 = 评估提醒({
        当前token: 测量.totalTokens,
        基线token: 状态.基线,
        窗口token: 窗口,
        可压缩token: 待压缩,
        配置: { growthTokens: 配置.nudgeGrowthTokens },
      })
      状态.基线 = 提醒.新基线token
      会话状态.set(agent.session, 状态)
      if (提醒.应提醒 && 范围.length > 0) {
        const 摘要 = `上下文建议压缩较早历史（${提醒.原因}）`
        const 文本 = [
          `【上下文管理提醒】当前约 ${测量.totalTokens} tokens。请检查较早且已消费的内容，必要时调用 context_compress；不要压缩当前仍在使用或无法重建的关键内容。`,
          '候选范围：',
          ...范围.slice(0, 8).map(项 => `- ${项.startRef}–${项.endRef} · ${项.count} 个节点 · 约 ${项.tokens} tokens`),
        ].join('\n')
        agent.inject(createUserMessage({
          content: [{ type: 'text', text: 文本 }],
          source: { kind: 'context', form: 'notice', summary: 摘要 },
        }))
      }
    } catch (错误) {
      宿主.logger.warn(`上下文增长提醒失败：${错误 instanceof Error ? 错误.message : String(错误)}`)
    }
    return 决策
  })
}
