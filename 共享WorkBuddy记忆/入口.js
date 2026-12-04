/**
 * WorkBuddy 共享记忆 —— Host 插件入口。
 *
 * 两个注入通道：
 * - 策略（静态规则）走 systemPrompt.section，文本稳定，保持 KV 缓存前缀；
 * - 内容（两个 XML 快照）走 systemPrompt.context，每次装配重新读文件，
 *   内容不变时 DSH 不追加新快照，变化时作为 sourced user-role 快照进入历史。
 */
import z from '@deepseek-ai/schemastery'
import { 项目记忆目录, 用户记忆目录 } from './路径.js'
import { 用户记忆注入块, 项目记忆注入块 } from './记忆文件.js'
import { 策略文本 } from './策略.js'
import { 创建工具 } from './工具.js'

export const name = 'workbuddy-memory'
export const inject = ['tools', 'systemPrompt', 'workingDirectory']

export const Config = z.object({
  enabled: z.boolean().default(true),
  dataFolderName: z.string().default(''),
  workbuddyRoot: z.string().default(''),
  userDir: z.string().default(''),
  userMemoryLimit: z.number().step(1).min(1).default(4000),
  projectMemoryLimit: z.number().step(1).min(1).default(10000),
  sessionWriteBudget: z.number().step(1).min(1).default(3000),
  distillAfterDays: z.number().step(1).min(1).default(30),
  injectPolicy: z.boolean().default(true),
  injectContent: z.boolean().default(true),
  projectRootMarkers: z.array(z.string()).default(['.git']),
})

const 默认配置 = {
  enabled: true,
  dataFolderName: '',
  workbuddyRoot: '',
  userDir: '',
  userMemoryLimit: 4000,
  projectMemoryLimit: 10000,
  sessionWriteBudget: 3000,
  distillAfterDays: 30,
  injectPolicy: true,
  injectContent: true,
  projectRootMarkers: ['.git'],
}

/** 组装本轮要注入的记忆快照；任何一层失败都只告警，不影响对话。 */
function 注入记忆内容(ctx, 配置, 上下文, 告警) {
  const 块 = []
  try {
    const 文本 = 用户记忆注入块(用户记忆目录(配置), 配置.userMemoryLimit, 告警)
    if (文本) 块.push(文本)
  } catch (错误) {
    告警(`用户级记忆注入失败：${错误?.message ?? 错误}`)
  }
  try {
    const agent = 上下文?.agent
    if (agent?.session !== undefined) {
      const cwd = ctx.workingDirectory.get(agent.session)
      const 文本 = 项目记忆注入块(项目记忆目录(cwd, 配置), 配置.projectMemoryLimit, 告警)
      if (文本) 块.push(文本)
    }
  } catch (错误) {
    告警(`项目记忆注入失败：${错误?.message ?? 错误}`)
  }
  return 块.join('\n\n')
}

export function apply(ctx, 用户配置 = {}) {
  const 配置 = { ...默认配置, ...用户配置 }
  if (!配置.enabled) return
  const 告警 = (文本) => ctx.logger.warn(`[WorkBuddy 记忆] ${文本}`)

  if (配置.injectPolicy) {
    ctx.systemPrompt.section({
      name: 'workbuddy-memory:policy',
      order: 8600,
      interpolate: false,
      text: () => 策略文本(配置),
    })
  }

  if (配置.injectContent) {
    ctx.systemPrompt.context({
      name: 'workbuddy-memory:content',
      order: 300,
      required: true,
      interpolate: false,
      text: (上下文) => 注入记忆内容(ctx, 配置, 上下文, 告警),
    })
  }

  for (const 工具 of 创建工具({ ctx, 配置 })) ctx.tools.register(工具)
}