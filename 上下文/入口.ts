import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-commands'
import type {} from '@deepseek-ai/dsh-compaction-basic'
import z from '@deepseek-ai/schemastery'
import { 创建会话投影, type 会话状态 } from './会话投影.ts'
import { 创建工具 } from './工具.ts'
import { 注册增长提醒 } from './提醒.ts'
import { 上下文提示词 } from './提示词.ts'
import { 生成状态报告 } from './状态.ts'
import type { 折叠配置 } from './原生折叠.ts'

export const name = 'context'
export const inject = ['tools', 'commands', 'agents', 'sessions', 'sessionProjections', 'tokenMeter', 'systemPrompt']

export interface 插件配置 extends 折叠配置 {
  enabled: boolean
  nudgeGrowthTokens: number
  defaultContextWindow: number
}

export const Config = z.object({
  enabled: z.boolean().default(true),
  nudgeGrowthTokens: z.number().step(1).min(1000).default(50000),
  defaultContextWindow: z.number().step(1).min(1000).default(200000),
  preserveRecentMessages: z.number().step(1).min(0).default(3),
  preserveRecentTokens: z.number().step(1).min(0).default(5000),
  maxSummaryChars: z.number().step(1).min(50).default(20000),
})

const 默认配置: 插件配置 = {
  enabled: true,
  nudgeGrowthTokens: 50000,
  defaultContextWindow: 200000,
  preserveRecentMessages: 3,
  preserveRecentTokens: 5000,
  maxSummaryChars: 20000,
}

export async function apply(宿主: Context, 用户配置: Partial<插件配置> = {}): Promise<void> {
  const 配置 = { ...默认配置, ...用户配置 }
  const 状态句柄 = await 宿主.sessionProjections.register(创建会话投影())

  const 环境 = {
    meter: 宿主.tokenMeter,
    状态句柄,
    配置,
    flush: async (会话: Parameters<Context['sessions']['flush']>[0]) => { await 宿主.sessions.flush(会话) },
  }
  const 读取状态 = (agent: Parameters<typeof 生成状态报告>[0]['agent']): 会话状态 => 状态句柄.stateOf(agent.session)

  if (配置.enabled) {
    for (const 工具 of 创建工具(环境)) 宿主.tools.register(工具)
    宿主.systemPrompt.section({ name: 'context:management', order: 8500, text: 上下文提示词, interpolate: false })
    注册增长提醒(宿主, 配置)
  }

  宿主.commands.register({
    name: 'context',
    description: '查看上下文用量、活动压缩块和可压缩范围',
    handler: async ({ agent }) => {
      if (!配置.enabled) return { kind: 'success', text: '上下文插件当前已禁用。' }
      return { kind: 'success', text: 生成状态报告({ agent, meter: 环境.meter, 状态: 读取状态(agent), 配置 }) }
    },
  })
}
