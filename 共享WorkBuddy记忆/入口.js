/**
 * WorkBuddy 共享记忆 —— Host 插件入口。
 *
 * 注入位置与触发时机对齐 WorkBuddy：策略和两层记忆都进入 system prompt，
 * 每次系统提示词装配时重新读取文件。WorkBuddy 把项目级记忆放在
 * <会话工作区>/.workbuddy/memory（分组目录即工作区目录）；DSH 工作区
 * 会话也按同一个目录读写，不再向上寻找 .git。
 */
import z from '@deepseek-ai/schemastery'
import { 项目根目录, 项目记忆目录由根, 用户记忆目录 } from './路径.js'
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
  projectRootMarkers: z.array(z.string()).default([]),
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
  projectRootMarkers: [],
}

/** 解析当前会话的项目根；无活动 agent（如标题生成）时不注入项目级内容。 */
function 当前项目根(ctx, 配置, 上下文) {
  const agent = 上下文?.agent
  const session = agent?.session
  if (session === undefined) return undefined
  try {
    const 固定目录 = session.header?.cwd?.trim()
    const 工作目录 = 固定目录 || ctx.workingDirectory.get(session)
    return 项目根目录(工作目录, 配置.projectRootMarkers)
  } catch {
    return undefined
  }
}

/** 组装本轮要注入的记忆快照；任何一层失败都只告警，不影响对话。 */
function 注入记忆内容(配置, 项目根, 告警) {
  const 块 = []
  try {
    const 文本 = 用户记忆注入块(用户记忆目录(配置), 配置.userMemoryLimit, 告警)
    if (文本) 块.push(文本)
  } catch (错误) {
    告警(`用户级记忆注入失败：${错误?.message ?? 错误}`)
  }
  if (项目根 !== undefined) {
    try {
      const 文本 = 项目记忆注入块(项目记忆目录由根(项目根, 配置), 配置.projectMemoryLimit, 告警)
      if (文本) 块.push(文本)
    } catch (错误) {
      告警(`项目记忆注入失败：${错误?.message ?? 错误}`)
    }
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
      text: (上下文) => 策略文本(配置, 当前项目根(ctx, 配置, 上下文)),
    })
  }

  if (配置.injectContent) {
    ctx.systemPrompt.section({
      name: 'workbuddy-memory:content',
      order: 8601,
      interpolate: false,
      text: (上下文) => {
        const 项目根 = 当前项目根(ctx, 配置, 上下文)
        if (项目根 === undefined) return ''
        return 注入记忆内容(配置, 项目根, 告警)
      },
    })
  }

  for (const 工具 of 创建工具({ ctx, 配置 })) ctx.tools.register(工具)
}