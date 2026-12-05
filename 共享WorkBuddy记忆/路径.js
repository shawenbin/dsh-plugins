/**
 * WorkBuddy 记忆路径解析。
 *
 * 按 WorkBuddy 5.11.3 的实际目录布局实现：
 * - 数据目录名：WORKBUDDY_DATA_FOLDER_NAME 或 '.workbuddy'
 * - 配置根目录：WORKBUDDY_CONFIG_DIR 或 ~/<数据目录名>
 * - 用户级目录：user-<uid>-<enterpriseId|personal>，未登录时回退到配置根
 * - 项目级目录：<项目根>/<数据目录名>/memory
 */
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { existsSync, readdirSync, statSync } from 'node:fs'

export const 默认数据目录名 = '.workbuddy'

/** WorkBuddy 的数据目录名（项目级记忆与配置根共用此约定）。 */
export function 数据目录名(配置) {
  return 配置.dataFolderName?.trim()
    || process.env.WORKBUDDY_DATA_FOLDER_NAME?.trim()
    || 默认数据目录名
}

/** WorkBuddy 的配置根目录，用户级记忆存放在这里。 */
export function 配置根目录(配置) {
  return 配置.workbuddyRoot?.trim()
    || process.env.WORKBUDDY_CONFIG_DIR?.trim()
    || join(homedir(), 数据目录名(配置))
}

/**
 * 解析用户级记忆目录。
 * 优先使用显式配置；否则在配置根下挑选账号目录：含有 MEMORY.md 的优先，
 * 多个候选取最近修改者；没有任何账号目录时回退到配置根本身（未登录形态）。
 */
export function 用户记忆目录(配置) {
  const 指定 = 配置.userDir?.trim()
  if (指定) return 指定
  const 根 = 配置根目录(配置)
  try {
    const 账号目录 = []
    for (const 项 of readdirSync(根, { withFileTypes: true })) {
      if (!项.isDirectory() || !项.name.startsWith('user-')) continue
      const 目录 = join(根, 项.name)
      let 时间 = -1
      try { 时间 = statSync(join(目录, 'MEMORY.md')).mtimeMs } catch { /* 没有记忆文件也算候选 */ }
      账号目录.push({ 目录, 时间 })
    }
    if (账号目录.length > 0) {
      账号目录.sort((甲, 乙) => 乙.时间 - 甲.时间)
      return 账号目录[0].目录
    }
  } catch { /* 配置根不可读时按未登录处理 */ }
  return 根
}

/** 从会话工作目录向上寻找项目根；标记列表为空时直接以会话目录为项目根（WorkBuddy 分组语义）。 */
export function 项目根目录(工作目录, 标记列表) {
  const 起点 = resolve(工作目录)
  const 标记 = (标记列表 ?? []).filter((项) => typeof 项 === 'string' && 项.length > 0)
  if (标记.length === 0) return 起点
  let 当前 = 起点
  while (true) {
    for (const 标记项 of 标记) {
      try { if (existsSync(join(当前, 标记项))) return 当前 } catch { /* 忽略不可读目录 */ }
    }
    const 父级 = dirname(当前)
    if (父级 === 当前) return 起点
    当前 = 父级
  }
}

/** 项目级记忆目录：<项目根>/<数据目录名>/memory。 */
export function 项目记忆目录由根(根, 配置) {
  return join(根, 数据目录名(配置), 'memory')
}

export function 项目记忆目录(工作目录, 配置) {
  const 根 = 项目根目录(工作目录, 配置.projectRootMarkers)
  return 项目记忆目录由根(根, 配置)
}

/** 本地时区的 YYYY-MM-DD，与每日日志文件名一致。 */
export function 今天日期(此刻 = new Date()) {
  const 年 = 此刻.getFullYear()
  const 月 = String(此刻.getMonth() + 1).padStart(2, '0')
  const 日 = String(此刻.getDate()).padStart(2, '0')
  return `${年}-${月}-${日}`
}

export function 是合法日期(文本) {
  return typeof 文本 === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(文本)
}

export const 用户记忆文件名 = 'MEMORY.md'
export const 项目记忆文件名 = 'MEMORY.md'
