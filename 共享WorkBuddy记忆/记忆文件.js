/**
 * 记忆文件的读取、注入模板与写入语义。
 *
 * 注入标记、截断算法、空文件处理按 WorkBuddy 5.11.3 的可观察行为实现：
 * - 读取后 trim；文件不存在或内容为空时不注入任何标签
 * - 用户级上限 4,000、项目级上限 10,000，均按 UTF-16 码元计数
 * - 注入是同步的（DSH 的 system prompt section 同步求值），因此读取用 node:fs；
 *   工具写入走 ctx.fs，沿用宿主的原子写与沙箱策略。
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { 用户记忆文件名, 项目记忆文件名, 是合法日期 } from './路径.js'

/**
 * 按 UTF-16 码元截断，切口落在高位代理时回退一个码元，避免切开代理对。
 * 与 WorkBuddy 的 UTF-16 截断语义一致；JS 的 length 本身就是 UTF-16 码元数。
 */
export function 截断Utf16(文本, 上限) {
  if (上限 <= 0) return ''
  if (文本.length <= 上限) return 文本
  let 终点 = 上限
  const 码元 = 文本.charCodeAt(终点 - 1)
  if (码元 >= 0xd800 && 码元 <= 0xdbff) --终点
  return 终点 <= 0 ? '' : 文本.slice(0, 终点)
}

/** 同步读取本地文本，区分不存在、读取失败两种情形。 */
export function 读取本地文本(路径) {
  try {
    return { 状态: 'ok', 文本: readFileSync(路径, 'utf8') }
  } catch (错误) {
    if (错误?.code === 'ENOENT' || 错误?.code === 'ENOTDIR') return { 状态: 'missing', 文本: '' }
    return { 状态: 'error', 文本: '', 错误 }
  }
}

/** 用户级记忆注入块：&lt;user_memory&gt; 包裹，超上限附截断提示。 */
export function 用户记忆注入块(目录, 上限, 告警 = () => {}) {
  const 路径 = join(目录, 用户记忆文件名)
  const 读取 = 读取本地文本(路径)
  if (读取.状态 === 'error') {
    告警(`读取用户级 MEMORY.md 失败（${路径}）：${读取.错误?.message ?? 读取.错误}`)
    return ''
  }
  if (读取.状态 !== 'ok') return ''
  const 体 = 读取.文本.trim()
  if (体.length === 0) return ''
  const 正文 = 体.length <= 上限 ? 体 : `${截断Utf16(体, 上限)}\n... (user memory truncated)`
  return `<user_memory>
The following is your long-term user-level memory, persisted across all projects and sessions.
Use it to understand user preferences, habits, and cross-project conventions.

${正文}
</user_memory>`
}

/** 项目记忆注入块：&lt;working_memory_content&gt; 包裹，超上限附 WorkBuddy 的清理指令。 */
export function 项目记忆注入块(目录, 上限, 告警 = () => {}) {
  const 路径 = join(目录, 项目记忆文件名)
  const 读取 = 读取本地文本(路径)
  if (读取.状态 === 'error') {
    告警(`读取项目 MEMORY.md 失败（${路径}）：${读取.错误?.message ?? 读取.错误}`)
    return ''
  }
  if (读取.状态 !== 'ok') return ''
  const 体 = 读取.文本.trim()
  if (体.length === 0) return ''
  if (体.length <= 上限) {
    return `<working_memory_content>
The following is the existing working memory for this project. Use it as context.

${体}
</working_memory_content>`
  }
  const 清理指令 = `**ACTION REQUIRED**: Your MEMORY.md has exceeded the size limit and was truncated during injection.
Before proceeding with the user's task, you MUST first clean up MEMORY.md:
1. Read the full \`${目录}/MEMORY.md\`
2. Consolidate and deduplicate: merge related entries, remove outdated or redundant information, keep only what's still relevant
3. Rewrite it in place to be concise and well-organized
4. Then proceed with the user's request`
  return `<working_memory_content>
The following is the existing working memory for this project. Use it as context.

${截断Utf16(体, 上限)}
... (memory truncated — MEMORY.md is too large)

${清理指令}
</working_memory_content>`
}

/** 项目记忆目录下的每日日志清单，按日期降序。 */
export function 日志清单(目录) {
  try {
    const 结果 = []
    for (const 项 of readdirSync(目录, { withFileTypes: true })) {
      if (!项.isFile()) continue
      const 日期 = 项.name.replace(/\.md$/i, '')
      if (!是合法日期(日期) || 项.name !== `${日期}.md`) continue
      const 读取 = 读取本地文本(join(目录, 项.name))
      if (读取.状态 !== 'ok') continue
      结果.push({ 日期, 路径: join(目录, 项.name), 文本: 读取.文本, 长度: 读取.文本.trim().length })
    }
    return 结果.sort((甲, 乙) => 乙.日期.localeCompare(甲.日期))
  } catch {
    return []
  }
}

/** 通过 ctx.fs 读取记忆文件，不存在时返回空文本。 */
export async function 读取记忆文本(文件系统, 路径, 中止信号) {
  const 目标 = await 文件系统.resolve(路径, { signal: 中止信号 })
  const 信息 = await 文件系统.stat(目标, 中止信号)
  if (信息 === undefined) return { 存在: false, 文本: '' }
  const 文本 = await 文件系统.readText(目标, 中止信号)
  return { 存在: true, 文本 }
}

/**
 * 通过 ctx.fs 原子写入（后端自动创建父目录）。
 * 必须传入会话当前的沙箱策略：受限后端的默认模式是 workspace-write，
 * 省略策略会绕过会话的 danger-full-access 设定而被默认模式拒绝。
 */
export async function 写入记忆文本(文件系统, 路径, 文本, 中止信号, 沙箱策略) {
  const 目标 = await 文件系统.resolve(路径, { signal: 中止信号 })
  await 文件系统.writeText(目标, 文本, undefined, 中止信号, 沙箱策略)
}

/** 追加语义：保留已有内容，追加块去尾空白，块之间保证换行，文件以换行结尾。 */
export function 拼接追加(现有, 内容) {
  const 块 = String(内容 ?? '').replace(/\s+$/u, '')
  if (块.trim().length === 0) throw new Error('追加内容为空')
  if (现有.trim().length === 0) return `${块}\n`
  return `${现有.endsWith('\n') ? 现有 : `${现有}\n`}${块}\n`
}

/** 覆盖语义与 WorkBuddy 设置页一致：先 trim，非空则补一个尾部换行。 */
export function 规整替换(内容) {
  const 体 = String(内容 ?? '').trim()
  return 体.length === 0 ? '' : `${体}\n`
}

/** 原地编辑：旧文本必须唯一出现，与 WorkBuddy 模型使用 Edit 工具的习惯一致。 */
export function 原地替换(现有, 旧文本, 新文本) {
  if (typeof 旧文本 !== 'string' || 旧文本.length === 0) throw new Error('old_string 不能为空')
  const 首次 = 现有.indexOf(旧文本)
  if (首次 < 0) throw new Error('未找到 old_string 指定的文本；请先读取文件确认现有内容')
  if (现有.indexOf(旧文本, 首次 + 旧文本.length) >= 0) {
    throw new Error('old_string 在文件中出现多次，请提供更长的唯一片段')
  }
  return 现有.slice(0, 首次) + String(新文本 ?? '') + 现有.slice(首次 + 旧文本.length)
}
