/**
 * 模型侧工具：memory_read / memory_write。
 * 工具名遵循 DSH 命名契约使用英文；读写路径与 WorkBuddy 桌面应用保持一致（互操作所需）。
 */
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { defineTool } from '@deepseek-ai/dsh-tools'
import {
  项目记忆目录, 用户记忆目录, 项目根目录, 数据目录名, 配置根目录,
  今天日期, 是合法日期, 用户记忆文件名, 项目记忆文件名,
} from './路径.js'
import {
  读取本地文本, 日志清单, 读取记忆文本, 写入记忆文本,
  拼接追加, 规整替换, 原地替换,
} from './记忆文件.js'

/** 同一文件的写入在进程内串行，避免并行工具调用互相覆盖。 */
const 写入队列 = new Map()
function 串行写入(路径, 任务) {
  const 前序 = 写入队列.get(路径) ?? Promise.resolve()
  const 当前 = 前序.then(任务, 任务)
  写入队列.set(路径, 当前)
  const 清理 = () => { if (写入队列.get(路径) === 当前) 写入队列.delete(路径) }
  当前.then(清理, 清理)
  return 当前
}

function 文本输出(_参数, 值) {
  return [{ type: 'text', text: 值 }]
}

function 分页(文本, offset, limit) {
  const 起点 = Number.isInteger(offset) && offset > 0 ? offset : 0
  const 上限 = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 20000) : 12000
  const 片段 = 文本.slice(起点, 起点 + 上限)
  const 下一段 = 起点 + 片段.length < 文本.length ? 起点 + 片段.length : null
  return { 片段, 下一段, 起点 }
}

export function 创建工具(环境) {
  const { ctx, 配置 } = 环境

  async function 会话目录(exec) {
    if (exec.agent === undefined) throw new Error('记忆工具需要在活动的 DSH 会话中使用')
    /** 工作区根固定在会话头里；会话内 cd 到子目录时仍按原工作区读写。 */
    const 固定目录 = exec.agent.session?.header?.cwd
    if (typeof 固定目录 === 'string' && 固定目录.trim().length > 0) return 固定目录
    return ctx.workingDirectory.ensure(exec.agent, exec.signal)
  }

  function 文件系统() {
    const fs = ctx.get('fs')
    if (fs === undefined) throw new Error('当前部署没有可用的文件系统服务（ctx.fs），无法读写记忆文件')
    return fs
  }

  /** 会话当前的沙箱策略（含模式与工作区根）；与 dsh-tool-fs 不提权时的取值一致。 */
  function 沙箱策略(exec) {
    const 服务 = ctx.get('sandboxPolicy')
    return 服务?.resolve({ ...(exec.agent ? { session: exec.agent.session } : {}) })
  }

  /**
   * 用户级记忆位于会话工作区之外；workspace-write 下先为该会话登记一个
   * 可写根（已存在的用户级目录，否则配置根）。read-only 仍然拒绝，
   * danger-full-access 不需要这一步。
   */
  const 已授权用户目录 = new WeakSet()
  function 启用用户目录写入(exec) {
    const 服务 = ctx.get('sandboxPolicy')
    const session = exec.agent?.session
    if (服务 === undefined || session === undefined || 已授权用户目录.has(session)) return
    try {
      const 用户目录 = 用户记忆目录(配置)
      const 根 = existsSync(用户目录) ? 用户目录 : 配置根目录(配置)
      if (!existsSync(根)) return
      服务.registerWritableRoot(session, 根)
      已授权用户目录.add(session)
    } catch (错误) {
      ctx.logger.warn(`[WorkBuddy 记忆] 用户级目录可写根注册失败：${错误?.message ?? 错误}`)
    }
  }

  function 目标路径(target, cwd, date) {
    if (target === 'user') return join(用户记忆目录(配置), 用户记忆文件名)
    const 目录 = 项目记忆目录(cwd, 配置)
    if (target === 'project') return join(目录, 项目记忆文件名)
    return join(目录, `${date ?? 今天日期()}.md`)
  }

  function 长度说明(文本, 上限) {
    const 长度 = 文本.trim().length
    const 超限 = 长度 > 上限
    return { 长度, 超限, 描述: `${长度} / 注入上限 ${上限} UTF-16 字符${超限 ? '（已超限，注入时会被截断）' : ''}` }
  }

  const memoryRead = defineTool({
    name: 'memory_read',
    description: '读取与 WorkBuddy 共享的记忆文件。target=user 为跨项目用户记忆，project 为当前项目长期笔记，daily 为某一天的项目日志，recent 为最近若干天日志，status 报告两层路径、长度、注入上限与待蒸馏日志。daily/recent 不会自动注入提示词，需要历史背景时主动读取。',
    parameters: {
      target: { type: 'string', required: true, enum: ['user', 'project', 'daily', 'recent', 'status'], description: '读取对象：user 用户级 MEMORY.md；project 项目 MEMORY.md；daily 单日日志；recent 最近日志；status 状态报告' },
      date: { type: 'string', description: 'daily 用，YYYY-MM-DD，缺省为今天（本地时区）' },
      days: { type: 'number', description: 'recent 用，返回最近几篇日志，默认 3，最大 30' },
      offset: { type: 'number', description: 'user/project/daily 的字符偏移，从 0 开始，用于分页读取长文件' },
      limit: { type: 'number', description: '单次最多返回的字符数，默认 12000，最大 20000' },
    },
    output: { schema: { type: 'string' }, render: 文本输出 },
    async execute(args, exec) {
      const cwd = await 会话目录(exec)
      const target = args.target

      if (target === 'status') {
        const 用户目录 = 用户记忆目录(配置)
        const 用户路径 = join(用户目录, 用户记忆文件名)
        const 项目目录 = 项目记忆目录(cwd, 配置)
        const 项目路径 = join(项目目录, 项目记忆文件名)
        const 行 = ['WorkBuddy 共享记忆状态', '']
        行.push(`数据目录名：${数据目录名(配置)}`)
        行.push(`用户级目录：${用户目录}`)
        const 用户读取 = 读取本地文本(用户路径)
        if (用户读取.状态 === 'ok') {
          行.push(`  MEMORY.md：存在，${长度说明(用户读取.文本, 配置.userMemoryLimit).描述}`)
        } else if (用户读取.状态 === 'missing') {
          行.push('  MEMORY.md：不存在（不注入用户级记忆）')
        } else {
          行.push(`  MEMORY.md：读取失败（${用户读取.错误?.message ?? 用户读取.错误}）`)
        }
        const 根 = 项目根目录(cwd, 配置.projectRootMarkers)
        行.push(`工作区目录：${cwd}`)
        行.push(`项目根：${根}`)
        行.push(`项目记忆目录：${项目目录}`)
        const 项目读取 = 读取本地文本(项目路径)
        if (项目读取.状态 === 'ok') {
          行.push(`  MEMORY.md：存在，${长度说明(项目读取.文本, 配置.projectMemoryLimit).描述}`)
        } else if (项目读取.状态 === 'missing') {
          行.push('  MEMORY.md：不存在（不注入项目记忆）')
        } else {
          行.push(`  MEMORY.md：读取失败（${项目读取.错误?.message ?? 项目读取.错误}）`)
        }
        const 今日 = 今天日期()
        const 日志 = 日志清单(项目目录)
        行.push(`今日日期：${今日}；今日日志：${日志.some(项 => 项.日期 === 今日) ? '已存在' : '不存在'}`)
        if (日志.length === 0) {
          行.push('每日日志：暂无')
        } else {
          行.push(`每日日志（共 ${日志.length} 篇，新到旧）：`)
          for (const 项 of 日志) 行.push(`  ${项.日期}：${项.长度} UTF-16 字符`)
          const 截止 = new Date()
          截止.setDate(截止.getDate() - 配置.distillAfterDays)
          const 待蒸馏 = 日志.filter(项 => new Date(`${项.日期}T00:00:00`) < 截止)
          行.push(待蒸馏.length > 0
            ? `待蒸馏（早于 ${配置.distillAfterDays} 天前）：${待蒸馏.map(项 => 项.日期).join('、')}；请按主题并入项目 MEMORY.md 后删除旧文件`
            : `没有超过 ${配置.distillAfterDays} 天的待蒸馏日志`)
        }
        return 行.join('\n')
      }

      if (target === 'recent') {
        const 目录 = 项目记忆目录(cwd, 配置)
        const 日志 = 日志清单(目录)
        if (日志.length === 0) return `项目记忆目录 ${目录} 下还没有每日日志。`
        const 篇数 = Number.isInteger(args.days) && args.days > 0 ? Math.min(args.days, 30) : 3
        const 选取 = 日志.slice(0, 篇数)
        const 正文 = 选取.map(项 => `## ${项.日期}（${项.长度} UTF-16 字符）\n路径：${项.路径}\n\n${项.文本.trim() || '（空文件）'}`).join('\n\n')
        const { 片段, 下一段 } = 分页(正文, args.offset, args.limit)
        const 提示 = 下一段 === null ? '' : `\n\n[输出已截断；用 offset=${下一段} 继续读取]`
        return `项目记忆目录：${目录}\n最近 ${选取.length} 篇日志（新到旧，共 ${日志.length} 篇）：\n\n${片段}${提示}`
      }

      const date = args.date ?? 今天日期()
      if (target === 'daily' && !是合法日期(date)) throw new Error('date 必须是 YYYY-MM-DD 格式')
      const 路径 = 目标路径(target, cwd, date)
      const 读取 = 读取本地文本(路径)
      if (读取.状态 === 'missing') return `文件不存在：${路径}\n（尚未记录${target === 'user' ? '用户级' : target === 'project' ? '项目' : '该日'}记忆；可用 memory_write 创建。）`
      if (读取.状态 === 'error') throw new Error(`读取失败：${读取.错误?.message ?? 读取.错误}`)
      const 头部 = [`路径：${路径}`]
      if (target === 'user') 头部.push(`长度：${长度说明(读取.文本, 配置.userMemoryLimit).描述}`)
      if (target === 'project') 头部.push(`长度：${长度说明(读取.文本, 配置.projectMemoryLimit).描述}`)
      if (target === 'daily') 头部.push(`长度：${读取.文本.trim().length} UTF-16 字符（日志不自动注入，只追加）`)
      const { 片段, 下一段, 起点 } = 分页(读取.文本, args.offset, args.limit)
      if (起点 > 0) 头部.push(`分页：从字符 ${起点} 开始`)
      const 提示 = 下一段 === null ? '' : `\n\n[文件未读完；用 offset=${下一段} 继续读取]`
      return `${头部.join('\n')}\n\n${片段}${提示}`
    },
  })

  const memoryWrite = defineTool({
    name: 'memory_write',
    description: '写入与 WorkBuddy 共享的记忆文件，另一边（WorkBuddy 或 DSH）下一轮即可读到。target=user 写跨项目用户 MEMORY.md，project 写当前项目 MEMORY.md，daily 写项目每日日志（只允许 append）。mode=append 追加到末尾，replace 覆盖全文（先 trim 再补尾部换行）；replace 时提供 old_string/new_string 可原地编辑唯一片段。写入不会自动删减内容，但超过注入上限的记忆在注入时会被截断。',
    parameters: {
      target: { type: 'string', required: true, enum: ['user', 'project', 'daily'], description: '写入对象：user 用户级 MEMORY.md；project 项目 MEMORY.md；daily 每日日志（仅 append）' },
      mode: { type: 'string', required: true, enum: ['append', 'replace'], description: 'append 追加到文件末尾；replace 覆盖全文，或配合 old_string 做原地编辑' },
      content: { type: 'string', required: true, description: 'append/replace 时写入的 Markdown 文本；原地编辑时作为 new_string 的缺省（也可用 new_string 显式给出）' },
      date: { type: 'string', description: 'daily 用，YYYY-MM-DD，缺省为今天（本地时区）' },
      old_string: { type: 'string', description: '仅 target=user/project 且 mode=replace：要在现有文件中替换的唯一文本片段' },
      new_string: { type: 'string', description: '配合 old_string 的替换文本；缺省使用 content' },
    },
    output: { schema: { type: 'string' }, render: 文本输出 },
    async execute(args, exec) {
      const cwd = await 会话目录(exec)
      const { target, mode } = args
      if (target === 'daily' && mode !== 'append') {
        throw new Error('每日日志为 append-only：请使用 mode=append，不要覆盖历史日志')
      }
      if (target === 'daily' && args.old_string !== undefined) {
        throw new Error('每日日志不支持 old_string 原地编辑；请用 mode=append 追加新记录')
      }
      if (args.old_string !== undefined && mode !== 'replace') {
        throw new Error('old_string 仅适用于 mode=replace 的原地编辑')
      }
      const date = args.date ?? 今天日期()
      if (target === 'daily' && !是合法日期(date)) throw new Error('date 必须是 YYYY-MM-DD 格式')
      const 路径 = 目标路径(target, cwd, date)
      const fs = 文件系统()

      return 串行写入(路径, async () => {
        const 现有 = await 读取记忆文本(fs, 路径, exec.signal)
        let 新文本
        let 操作
        if (args.old_string !== undefined) {
          if (!现有.存在) throw new Error(`文件不存在：${路径}，无法原地编辑；请先用 mode=replace 创建`)
          新文本 = 原地替换(现有.文本, args.old_string, args.new_string ?? args.content)
          操作 = '原地编辑'
        } else if (mode === 'append') {
          新文本 = 拼接追加(现有.文本, args.content)
          操作 = 现有.存在 ? '追加' : '新建并写入'
        } else {
          新文本 = 规整替换(args.content)
          操作 = 现有.存在 ? '覆盖' : '新建'
        }
        if (target === 'user') 启用用户目录写入(exec)
        await 写入记忆文本(fs, 路径, 新文本, exec.signal, 沙箱策略(exec))
        const 行 = [`已${操作}：${路径}`, `文件长度：${新文本.trim().length} UTF-16 字符`]
        const 上限 = target === 'user' ? 配置.userMemoryLimit : target === 'project' ? 配置.projectMemoryLimit : null
        if (上限 !== null && 新文本.trim().length > 上限) {
          行.push(`注意：已超过注入上限 ${上限}，注入提示词时会被截断；请尽快合并去重、精简该文件。`)
        }
        if (target === 'daily') 行.push('日志已保存为 append-only；如需长期沉淀，请把要点提炼到项目 MEMORY.md。')
        return 行.join('\n')
      })
    },
  })

  return [memoryRead, memoryWrite]
}
