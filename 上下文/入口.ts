import type { Context, Fiber } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-commands'
import type {} from '@deepseek-ai/dsh-compaction-basic'
import { 创建会话投影, 应用提升阈值, type 会话状态 } from './会话投影.ts'
import { 创建工具 } from './工具.ts'
import { 注册增长提醒 } from './提醒.ts'
import { 创建钉住表 } from './钉住.ts'
import { 上下文提示词 } from './提示词.ts'
import { 生成状态报告 } from './状态.ts'
import { Config, 创建配置视图, type 插件配置输入 } from './配置.ts'

export { Config, 默认配置, 创建配置视图 } from './配置.ts'
export type { 插件配置, 插件配置输入 } from './配置.ts'

export const name = 'context'
export const inject = ['tools', 'commands', 'agents', 'sessions', 'sessionProjections', 'tokenMeter', 'systemPrompt']

interface 设置展示策略 {
  configure: (presentation: { auto: false }, owner: Fiber) => () => void
}

export async function apply(宿主: Context, 用户配置: 插件配置输入 = {}): Promise<void> {
  const 配置 = 创建配置视图(用户配置)

  // 本插件已有手写设置页；禁止未来版本的通用表单再生成一份重复页面。
  宿主.inject(['settings'], (child) => {
    const settings = child.get('settings') as 设置展示策略
    child.effect(() => settings.configure({ auto: false }, 宿主.fiber), 'context: custom settings page')
  })

  // 投影自身只折叠日志，保持纯函数与回放确定性；提升阈值在外层按当前配置派生。
  const 内部状态句柄 = await 宿主.sessionProjections.register(创建会话投影())
  const 状态句柄 = {
    stateOf: (会话: Parameters<typeof 内部状态句柄.stateOf>[0]): 会话状态 =>
      应用提升阈值(内部状态句柄.stateOf(会话), 配置.promotionThreshold),
  }
  const 钉住 = 创建钉住表(() => 配置.maxPinnedFacts)

  const 环境 = {
    meter: 宿主.tokenMeter,
    状态句柄,
    钉住,
    配置,
    flush: async (会话: Parameters<Context['sessions']['flush']>[0]) => { await 宿主.sessions.flush(会话) },
  }
  const 读取状态 = (agent: Parameters<typeof 生成状态报告>[0]['agent']): 会话状态 => 状态句柄.stateOf(agent.session)

  if (配置.enabled) {
    for (const 工具 of 创建工具(环境)) 宿主.tools.register(工具)
    宿主.systemPrompt.section({ name: 'context:management', order: 8500, text: 上下文提示词, interpolate: false })
    注册增长提醒(宿主, 配置, 状态句柄, 钉住)
  }

  宿主.commands.register({
    name: 'context',
    description: '查看上下文用量、活动压缩块和可压缩范围',
    handler: async ({ agent }) => {
      if (!配置.enabled) return { kind: 'success', text: '上下文插件当前已禁用。' }
      return {
        kind: 'success',
        text: 生成状态报告({
          agent,
          meter: 环境.meter,
          状态: 读取状态(agent),
          配置,
          钉住事实: 钉住.读取(agent.session.id),
        }),
      }
    },
  })
}
