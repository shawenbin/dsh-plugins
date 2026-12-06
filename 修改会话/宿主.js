/**
 * 对话编辑 Host：自定义 Remote、持久操作状态机与安全的延迟物理维护。
 * @module dsh-session-editor
 */
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import {
  构造消息, 折叠表面, 解析目标轮次, 计划重写, 应用重写计划,
} from './会话日志.js'
import { 打开操作存储 } from './操作存储.js'
import { TYPERT } from './远程.js'
import { 轮次导航投影 } from './轮次导航.js'

export const name = 'session-editor'
export const inject = ['typert', 'storageDomain', 'sessionPersistence', 'sessionController', 'sessionProjections', 'workspaceRegistry', 'sessions', 'agents']

const 成功 = (value) => ({ ok: true, value })
const 失败 = (code, message, details) => ({
  ok: false,
  error: { code, message, ...(details === undefined ? {} : { details }) },
})
const 错误文本 = (错误) => String(错误?.message ?? 错误)
const 当前时间 = () => Date.now()

function 创建串行器() {
  const tails = new Map()
  return {
    run(key, operation) {
      const previous = tails.get(key) ?? Promise.resolve()
      const result = previous.then(operation, operation)
      const tail = result.then(() => undefined, () => undefined)
      tails.set(key, tail)
      return result.finally(() => { if (tails.get(key) === tail) tails.delete(key) })
    },
    async drain() { await Promise.all([...tails.values()]) },
  }
}

async function 读取日志(ctx, sessionId) {
  const handle = await ctx.sessionPersistence.open(sessionId, 'read')
  try {
    const result = await handle.read(0)
    return { header: handle.header, inheritedEventCount: handle.inheritedEventCount, events: [...result.events] }
  } finally {
    await handle.close()
  }
}

async function 读取事件(ctx, sessionId) {
  const live = ctx.sessions.get(sessionId)
  return live === undefined ? (await 读取日志(ctx, sessionId)).events : [...live.snapshotEvents()]
}

function 目标证据(轮次, events) {
  const 区间 = events.filter((event) => event.seq >= 轮次.startSeq && event.seq <= 轮次.endSeq)
  return {
    startSeq: 轮次.startSeq,
    endSeq: 轮次.endSeq,
    turn: 轮次.轮次,
    prompt: 轮次.promptText,
    ...(typeof 轮次.promptMessageId === 'string' ? { promptMessageId: 轮次.promptMessageId } : {}),
    ids: [...轮次.消息ID],
    times: [...轮次.事件时间],
    targetEventSeqs: 区间.map((event) => event.seq),
    targetMessageIds: [...轮次.消息ID],
    targetTimes: 区间.filter((event) => typeof event.time === 'number').map((event) => event.time),
  }
}

/** 改写提问后的标题状态：本次说明、是否已写入标题，以及写入的标题事件 seq。 */
function 标题结果(操作) {
  return {
    ...(操作.titleChange === undefined ? {} : { titleChange: 操作.titleChange }),
    ...(操作.titleSeq === undefined ? {} : { titleSeq: 操作.titleSeq }),
  }
}

function 轮次结果(操作) {
  const 目标 = 操作.target
  return {
    turn: 目标.turn,
    startSeq: 目标.startSeq,
    endSeq: 目标.endSeq,
    ...(typeof 操作.replacementSeq === 'number' ? { replacementSeq: 操作.replacementSeq } : {}),
    prompt: 目标.prompt,
    ...(typeof 目标.promptMessageId === 'string' ? { promptMessageId: 目标.promptMessageId } : {}),
    ids: [...目标.ids],
    times: [...目标.times],
  }
}

function 操作结果(操作, status) {
  const 结果 = {
    sessionId: 操作.sessionId, requestId: 操作.requestId, status, round: 轮次结果(操作), ...标题结果(操作),
  }
  if (操作.deferred === true) {
    结果.deferred = true
    结果.message = '原始轮次已从聊天记录隐藏；物理删除及压缩摘要清理将在会话关闭后完成。'
  }
  return 结果
}

async function 保存阶段(store, 操作, phase, 补丁 = {}) {
  // Domain 只接收 lossless JSON；undefined 表示删除字段，而不是把 undefined 写进去。
  const 清理补丁 = Object.fromEntries(Object.entries(补丁).filter(([, 值]) => 值 !== undefined))
  const 更新 = { ...操作, ...清理补丁, phase, updatedAt: 当前时间() }
  for (const 字段 of Object.keys(补丁)) if (补丁[字段] === undefined) delete 更新[字段]
  await store.put(更新)
  return 更新
}

function 截断标题(输入) {
  const 一行 = String(输入 ?? '').replace(/\s+/gu, ' ').trim()
  if (Buffer.byteLength(一行, 'utf8') <= 40) return 一行
  let 结果 = ''
  for (const 字符 of 一行) {
    if (Buffer.byteLength(结果 + 字符, 'utf8') > 40) break
    结果 += 字符
  }
  return 结果.trimEnd()
}

/**
 * 改写提问后校准标题。
 *
 * 返回 { change, seq, error }：change 为 'none'（无需处理）、'kept'（锚点仍存活，原样保留）、
 * 'regenerated'（已追加新标题，seq 为其事件序号）或 'failed'（写入被拒，error 说明原因）。
 *
 * 标题只在引用锚点被本次遮蔽时才处理，保证用户自定义标题（messageSeqs 为空）与
 * 后续轮次生成的标题都不被动。整轮改写视作"新的会话第一轮"：新标题以 `provider`
 * 来源写成未定稿，原生 session-title 随后会像新会话一样对它自动命名；不能写
 * `fallback`，那种标题会让原生自动生成永久跳过（只能停在截断文本或"未命名"）。
 */
function 重设标题(session, events, 遮蔽, 文本, replacement) {
  const 集合 = new Set(遮蔽)
  const 标题事件 = events.filter((event) => event.type === 'session/title').at(-1)
  const 锚点 = 标题事件?.data?.messageSeqs
  if (标题事件 !== undefined && !(Array.isArray(锚点) && 锚点.some((seq) => 集合.has(seq)))) return { change: 'kept' }
  const 标题 = 截断标题(文本)
  if (!标题) return { change: 'none' }
  const 新Seq = replacement.seq
  // replacement 刚由本函数追加完，是合法用户消息；不需要（也不该）在旧快照里再找它。
  try {
    const 事件 = session.append('session/title', {
      title: 标题, messageSeqs: [新Seq], source: { kind: 'session-editor' },
    })
    return { change: 'regenerated', seq: 事件.seq }
  } catch (错误) {
    // 标题只是展示层；失败不能牵连改写本身，但必须知道原因（见返回的 error）。
    return { change: 'failed', error: String(错误?.message || 错误) }
  }
}

function 验证请求(请求) {
  if (请求 === null || typeof 请求 !== 'object' || Array.isArray(请求)) throw new TypeError('请求必须是对象')
  if (typeof 请求.op !== 'string' || typeof 请求.sessionId !== 'string' || 请求.sessionId === '') {
    throw new TypeError('op 与 sessionId 必须是非空字符串')
  }
  if (请求.op !== 'round-info' && (typeof 请求.requestId !== 'string' || 请求.requestId.length < 8 || 请求.requestId.length > 200)) {
    throw new TypeError('修改操作需要 8..200 字符的 requestId')
  }
}

function 后端目录(stat, sessionId) {
  if (stat?.location === undefined) return undefined
  if (stat.location.kind !== 'jsonl') throw new Error(`不支持的后端位置类型：${stat.location.kind}`)
  const 目录 = path.dirname(path.resolve(stat.location.path))
  if (path.basename(目录) !== sessionId) throw new Error(`拒绝操作不匹配的 Session 目录：${目录}`)
  return 目录
}

async function 确认写所有权释放(ctx, sessionId) {
  const handle = await ctx.sessionPersistence.open(sessionId, 'write')
  await handle.close()
}

/**
 * 物理重写不保留任何备份：源目录一旦删除即不可恢复，失败时没有任何回滚路径。
 * 这是刻意的取舍——让重写链路的缺陷立刻暴露，而不是被回滚悄悄掩盖。
 * journal 用 sourceRemoved / verified 两个标记区分三种崩溃点，恢复时才能准确判断
 * "源目录完好可安全重试"与"源已删除、候选未校验、不可恢复"，而不是靠目录是否存在去猜。
 */
async function 执行重写(ctx, store, 操作列表, 原日志, 结果日志) {
  const sessionId = 操作列表[0].sessionId
  if (原日志.header?.isSeeded === true) throw new Error('fork 会话不支持物理重写')
  const stat = await ctx.sessionPersistence.stat(sessionId)
  const 源目录 = 后端目录(stat, sessionId)
  if (源目录 === undefined) throw new Error('Session 尚未物化，无法重写')
  await 确认写所有权释放(ctx, sessionId)
  const groupId = randomUUID()
  const rewrite = { groupId, sourcePath: stat.location.path }
  const 记账 = async (补丁) => {
    for (let 操作 of 操作列表) {
      操作 = await 保存阶段(store, 操作, 'rewrite-started', { rewrite: { ...操作.rewrite, ...补丁 } })
      操作列表[操作列表.findIndex((项) => 项.requestId === 操作.requestId)] = 操作
    }
  }
  for (const 操作 of [...操作列表]) {
    const resumePhase = 操作.phase
    const 更新 = await 保存阶段(store, 操作, 'rewrite-started', { rewrite: { ...rewrite, resumePhase } })
    操作列表[操作列表.findIndex((项) => 项.requestId === 更新.requestId)] = 更新
  }
  // journal 落盘后再检查一次，缩小探针与删除之间的竞态；跨进程绝对事务仍需上游 API。
  if (ctx.sessions.get(sessionId) !== undefined) throw new Error('Session 重新变为活动状态，取消重写')
  const 最新 = await ctx.sessionPersistence.stat(sessionId)
  if (最新?.revision !== stat.revision) throw new Error('Session 在重写准备期间发生变化，取消重写')
  try {
    // 破坏性步骤前先记账：恢复时靠它区分"源目录完好可重试"与"源已删除不可恢复"。
    await 记账({ sourceRemoved: true })
    await fs.rm(源目录, { recursive: true, force: true })
    const handle = await ctx.sessionPersistence.create(结果日志.header, { inheritedEventCount: 0 })
    try {
      // 移动会改变 cwd，候选目录不一定等于源目录；必须立即记录真实位置。
      const 候选快照 = await ctx.sessionPersistence.stat(sessionId)
      if (候选快照?.location !== undefined) await 记账({ candidatePath: 候选快照.location.path })
      if (结果日志.events.length > 0) await handle.append(结果日志.events)
      await handle.flush()
    } finally {
      await handle.close()
    }
    const 回读 = await 读取日志(ctx, sessionId)
    if (!isDeepStrictEqual(回读.events, 结果日志.events) || !isDeepStrictEqual(回读.header, 结果日志.header)) {
      throw new Error('重写后的 readback 与计划不一致；源日志已删除且无备份，本次失败不可恢复')
    }
    // readback 通过即候选可信：即便 durable 落盘前崩溃，恢复时也能按已完成处理而不必重写。
    await 记账({ verified: true })
  } catch (错误) {
    // 无备份可回滚：保留磁盘现状与 journal 证据，把错误写进操作记录后原样抛出。
    for (const 操作 of 操作列表) {
      if (操作.phase === 'rewrite-durable') continue
      await 保存阶段(store, 操作, 操作.phase, { lastError: 错误文本(错误) }).catch(() => {})
    }
    throw 错误
  }
  for (let 操作 of 操作列表) {
    操作 = await 保存阶段(store, 操作, 'rewrite-durable')
    操作列表[操作列表.findIndex((项) => 项.requestId === 操作.requestId)] = 操作
  }
}

async function 恢复重写(ctx, store, sessionId) {
  const groups = new Map()
  for (const 操作 of store.list()) {
    if (操作.sessionId !== sessionId || 操作.rewrite === undefined) continue
    const id = 操作.rewrite.groupId
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id).push(操作)
  }
  for (const 操作列表 of groups.values()) {
    const 已确认 = 操作列表.some((操作) => 操作.phase === 'rewrite-durable')
    const 已校验 = 操作列表.some((操作) => 操作.rewrite.verified === true)
    const 已删除源 = 操作列表.some((操作) => 操作.rewrite.sourceRemoved === true)
    if (!已确认 && 已删除源 && !已校验) {
      // 源日志已删除、候选未通过 readback、且没有备份可回滚。
      // 绝不猜删任何目录：保留磁盘现状与证据，把问题原样抛出。
      const { groupId, candidatePath } = 操作列表[0].rewrite
      throw new Error(`会话 ${sessionId} 的物理重写已不可恢复：源日志已删除且无备份，候选未通过校验（group ${groupId}，候选 ${candidatePath ?? '未记录'}）`)
    }
    // 其余三种情况都可以安全重置：源目录完好（未删除）、候选已校验、或整组已 durable。
    // 重置后由 replacement/header 证据判断完成或安全重试，不做任何磁盘删除。
    for (const 操作 of 操作列表) {
      await 保存阶段(store, 操作, 操作.rewrite.resumePhase, { rewrite: undefined })
    }
  }
}

async function 摘除登记(ctx, sessionId, 保留工作区) {
  for (const workspace of ctx.workspaceRegistry.list()) {
    if (workspace.id === 保留工作区) continue
    if ((workspace.sessionIds ?? []).includes(sessionId)) await workspace.detachSession(sessionId)
  }
}

async function 标记完成(store, 操作, 补丁 = {}) {
  const result = 操作.result !== undefined
    ? { ...操作.result, status: 'done' }
    : ['delete-round', 'edit-round'].includes(操作.kind)
      ? 操作结果(操作, 'done')
      : {
        sessionId: 操作.sessionId,
        requestId: 操作.requestId,
        status: 'done',
        message: 操作.kind === 'move-session' ? '会话已移动。' : '会话已删除。',
      }
  return 保存阶段(store, 操作, 'done', { ...补丁, result, rewrite: undefined, lastError: undefined })
}

async function 处理待办(ctx, store, sessionId) {
  let 操作列表 = store.list().filter((操作) => 操作.sessionId === sessionId && 操作.phase !== 'done')
  if (操作列表.length === 0) return

  const 删除会话 = 操作列表.find((操作) => 操作.kind === 'delete-session')
  if (删除会话 !== undefined) {
    await 摘除登记(ctx, sessionId)
    if (ctx.sessions.get(sessionId) === undefined) {
      const stat = await ctx.sessionPersistence.stat(sessionId)
      if (stat !== undefined) await 确认写所有权释放(ctx, sessionId)
      const 目录 = 后端目录(stat, sessionId)
      if (目录 !== undefined) await fs.rm(目录, { recursive: true, force: true })
      const 缓存 = path.join(process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh'), 'storages', 'session_projcache', 'sessions', `${sessionId}.json`)
      await fs.rm(缓存, { force: true }).catch(() => {})
      try { await ctx.workspaceRegistry.unarchiveSession(sessionId) } catch { /* 旧版本可能未归档 */ }
      for (const 操作 of 操作列表) await 标记完成(store, 操作)
    }
    return
  }

  // 恢复也可能 rename/rm 目录，与重写一样只能在冷会话上执行。
  if (ctx.sessions.get(sessionId) !== undefined) return
  await 恢复重写(ctx, store, sessionId)
  操作列表 = store.list().filter((操作) => 操作.sessionId === sessionId && 操作.phase !== 'done')

  const 轮次操作 = 操作列表.filter((操作) => ['delete-round', 'edit-round'].includes(操作.kind)
    && ['surface-committed', 'prompt-accepted'].includes(操作.phase))
  if (轮次操作.length > 0) {
    const 日志 = await 读取日志(ctx, sessionId)
    if (日志.header?.isSeeded === true) throw new Error('fork 会话仅支持表面替换，不能物理重写')
    const 任务 = 轮次操作.map((操作) => ({
      requestId: 操作.requestId,
      ...操作.target,
      replacementSeq: 操作.replacementSeq,
      commandIds: 操作.commandIds,
    }))
    const 计划 = 计划重写(日志, 任务)
    if (计划.blocked) {
      const 原因 = 计划.tasks.filter((任务) => 任务.blocked).map((任务) => `${任务.requestId}:${任务.reason}`).join(', ')
      throw new Error(`重写证据校验失败：${原因}`)
    }
    for (const 任务 of 计划.tasks.filter((任务) => 任务.completed)) {
      const 操作 = 轮次操作.find((项) => 项.requestId === 任务.requestId)
      await 标记完成(store, 操作)
    }
    const 待重写 = 轮次操作.filter((操作) => 计划.tasks.some((任务) => 任务.requestId === 操作.requestId && !任务.completed))
    if (待重写.length > 0) {
      const 结果日志 = 应用重写计划(日志, 计划)
      await 执行重写(ctx, store, 待重写, 日志, 结果日志)
      for (const 操作 of 待重写) await 标记完成(store, 操作)
    }
  }

  操作列表 = store.list().filter((操作) => 操作.sessionId === sessionId && 操作.phase !== 'done')
  // 多个移动按登记顺序全部 drain；后一个目标覆盖前一个，绝不滞留到下次启动。
  for (const 移动 of 操作列表.filter((操作) => 操作.kind === 'move-session')) {
    const workspace = ctx.workspaceRegistry.get(移动.workspaceId)
    if (workspace === undefined) throw new Error('目标工作区不存在')
    const 日志 = await 读取日志(ctx, sessionId)
    if (日志.header?.isSeeded === true) throw new Error('fork 会话不支持移动')
    if (日志.header?.cwd !== workspace.path) {
      const 计划 = 计划重写(日志, [])
      const 中间 = 应用重写计划(日志, 计划)
      await 执行重写(ctx, store, [移动], 日志, { ...中间, header: { ...日志.header, cwd: workspace.path } })
    }
    await 摘除登记(ctx, sessionId, workspace.id)
    await workspace.attachSession(sessionId)
    await 标记完成(store, 移动)
  }
}

async function 迁移旧队列(ctx, store) {
  const 家目录 = process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh')
  const 旧路径 = path.join(家目录, 'storages', 'session-editor', 'queue.json')
  let 文本
  try { 文本 = await fs.readFile(旧路径, 'utf8') } catch (错误) { if (错误?.code === 'ENOENT') return; throw 错误 }
  const 队列 = JSON.parse(文本)
  if (队列 === null || typeof 队列 !== 'object' || Array.isArray(队列)) throw new Error('旧 queue.json 格式无效')
  for (const [sessionId, 条目] of Object.entries(队列)) {
    if (条目.全部删除 === true) {
      const requestId = `legacy-delete-${sessionId}`
      if (store.get(requestId) === undefined) {
        const now = 当前时间()
        await store.put({ requestId, sessionId, kind: 'delete-session', phase: 'prepared', createdAt: now, updatedAt: now })
      }
      continue
    }
    if (typeof 条目.移入工作区 === 'string') {
      const requestId = `legacy-move-${sessionId}-${条目.移入工作区}`
      if (store.get(requestId) === undefined) {
        const now = 当前时间()
        await store.put({ requestId, sessionId, kind: 'move-session', phase: 'prepared', workspaceId: 条目.移入工作区, createdAt: now, updatedAt: now })
      }
    }
    if (!Array.isArray(条目.轮次) || 条目.轮次.length === 0) continue
    const 日志 = await 读取日志(ctx, sessionId)
    for (const turn of 条目.轮次) {
      const 轮次 = 解析目标轮次(日志.events, { turn })
      if (轮次 === undefined) continue
      const replacement = 日志.events.find((event) => event.type === 'user/message'
        && String(event.data?.id ?? '').startsWith('session-editor-') && event.surfaceOp !== 'append'
        && (event.sourceEventSeqs ?? []).some((seq) => seq >= 轮次.startSeq && seq <= 轮次.endSeq))
      // 旧 rewrite 若已完成，绝不能按新 turn 号再删一次。
      if (replacement === undefined) continue
      const requestId = `legacy-round-${sessionId}-${turn}-${replacement.seq}`
      if (store.get(requestId) !== undefined) continue
      const now = 当前时间()
      const target = 目标证据(轮次, 日志.events)
      const 操作 = {
        requestId, sessionId, kind: 'edit-round', phase: 'surface-committed',
        target, replacementSeq: replacement.seq, replacementMessageId: replacement.data.id,
        commandIds: Array.isArray(条目.命令ID) ? 条目.命令ID : [],
        createdAt: now, updatedAt: now,
      }
      操作.result = 操作结果(操作, 'surface-committed')
      await store.put(操作)
    }
  }
  await fs.rename(旧路径, `${旧路径}.migrated`)
}

export async function apply(ctx) {
  // 同 key 的原生 session-turn-outline 已由本 bundle patch 停用；若组合被其它
  // 高优先级层改回去，stateVersion 冲突会在这里明确失败，而不是静默失去删除同步。
  await ctx.sessionProjections.register(轮次导航投影)
  await ctx.typert.register(TYPERT)
  const store = await 打开操作存储(ctx)
  const 串行 = 创建串行器()
  const 计时器 = new Map()
  const 重试次数 = new Map()
  let active = true

  async function 记日志(行) {
    try {
      const 目录 = path.join(process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh'), 'storages', 'session-editor')
      await fs.mkdir(目录, { recursive: true })
      await fs.appendFile(path.join(目录, 'se.log'), `${new Date().toISOString()} ${行}\n`, 'utf8')
    } catch { ctx.logger?.warn?.('[session-editor] 无法写入诊断日志') }
  }

  function 调度(sessionId, delay = 0) {
    if (!active || 计时器.has(sessionId)) return
    const timer = setTimeout(() => {
      计时器.delete(sessionId)
      void 串行.run(sessionId, () => 处理待办(ctx, store, sessionId)).catch(async (错误) => {
        await 记日志(`清理失败 ${sessionId}：${错误文本(错误)}`)
        const 次数 = (重试次数.get(sessionId) ?? 0) + 1
        重试次数.set(sessionId, 次数)
        if (次数 <= 5) 调度(sessionId, 2000 * 2 ** (次数 - 1))
      })
    }, delay)
    timer.unref?.()
    计时器.set(sessionId, timer)
  }

  async function 读取或创建轮次操作(请求) {
    const 已有 = store.get(请求.requestId)
    if (已有 !== undefined) {
      const 冲突 = 已有.sessionId !== 请求.sessionId || 已有.kind !== 请求.op
        || 已有.messageId !== 请求.messageId
        || (已有.kind === 'edit-round' && 已有.text !== String(请求.text ?? ''))
      if (冲突) {
        const 错误 = new Error('requestId 已用于另一项操作或另一份载荷')
        错误.code = 'request-conflict'
        throw 错误
      }
      return 已有
    }
    const events = await 读取事件(ctx, 请求.sessionId)
    const 轮次 = 解析目标轮次(events, { messageId: 请求.messageId })
    if (轮次 === undefined) throw new Error('找不到这条消息所属的轮次')
    const stat = await ctx.sessionPersistence.stat(请求.sessionId)
    const now = 当前时间()
    const 操作 = {
      requestId: 请求.requestId,
      sessionId: 请求.sessionId,
      kind: 请求.op,
      phase: 'prepared',
      target: 目标证据(轮次, events),
      ...(stat?.revision === undefined ? {} : { sourceRevision: stat.revision }),
      replacementMessageId: `session-editor-${请求.requestId}`,
      messageId: 请求.messageId,
      ...(请求.op === 'edit-round' ? {
        text: String(请求.text ?? ''),
        ...(请求.clientTimeZone === undefined ? {} : { clientTimeZone: 请求.clientTimeZone }),
      } : {}),
      createdAt: now,
      updatedAt: now,
    }
    操作.result = 操作结果(操作, 'prepared')
    await store.put(操作)
    return 操作
  }

  async function 处理轮次(请求) {
    let 操作 = await 读取或创建轮次操作(请求)
    if (操作.phase === 'done') return 成功(操作.result)
    if (操作.kind === 'edit-round' && 操作.text.trim() === '') return 失败('empty-prompt', '新提问不能为空')
    if (['rewrite-started', 'rewrite-durable'].includes(操作.phase)) {
      if (ctx.sessions.get(请求.sessionId) === undefined) await 处理待办(ctx, store, 请求.sessionId)
      操作 = store.get(操作.requestId)
      if (操作.phase === 'done') return 成功(操作.result)
      if (['rewrite-started', 'rewrite-durable'].includes(操作.phase)) {
        return 失败('rewrite-pending', '物理重写恢复尚未完成，不能直接判定本次操作')
      }
    }
    const session = ctx.sessions.get(请求.sessionId)
    if (session === undefined) return 失败('session-not-live', '目标会话当前不在内存中，无法改写在位历史')
    const events = [...session.snapshotEvents()]
    let replacement = events.find((event) => event.type === 'user/message' && event.data?.id === 操作.replacementMessageId)
    let title = { change: 'none', seq: undefined }
    if (replacement === undefined && 操作.phase !== 'prepared') {
      // 延迟重写已成功但完成记录未更新；replacement 缺失是幂等完成证据。
      操作 = await 标记完成(store, 操作)
      return 成功(操作.result)
    }
    if (replacement === undefined) {
      const 节点 = 折叠表面(events)
      let 遮蔽 = 节点.filter((seq) => seq >= 操作.target.startSeq && seq <= 操作.target.endSeq)
      if (节点[0] === 遮蔽[0] && events.find((event) => event.seq === 遮蔽[0])?.type === 'system/message') 遮蔽 = 遮蔽.slice(1)
      // 已被 compaction 覆盖的轮次没有可替换的表面消息。追加删除标记用于
      // UI 与精确物理重写证据；相关压缩摘要在冷会话重写时一并失效。
      const 延迟物理 = 遮蔽.length === 0
      const 表面选项 = 延迟物理
        ? { surfaceOp: 'append' }
        : {
          surfaceOp: { op: 'replace', startSeq: 遮蔽[0], endSeq: 遮蔽.at(-1) },
          sourceEventSeqs: 遮蔽,
        }
      const 元数据 = {
        version: 1, startSeq: 操作.target.startSeq, endSeq: 操作.target.endSeq,
        ...(延迟物理 ? { deferred: true } : {}),
      }
      const 编辑可见 = 操作.kind === 'edit-round' && !延迟物理
      const 模板 = events.find((event) => event.type === 'user/message')
      const 消息 = 构造消息(模板?.data, 编辑可见 ? 操作.text : '', 操作.replacementMessageId)
      if (!编辑可见) 消息.content = []
      消息.source = {
        kind: 'user',
        sessionEditor: { ...元数据, ...(编辑可见 ? {} : { tombstone: true }) },
      }
      // 原生 replace 必须留下一个 replacement；空 user 不含删除提示，且不受
      // developer/system 的 open-step 回读约束。物理重写时再删除这个空节点本身。
      replacement = session.append('user/message', 消息, 表面选项)
      title = 编辑可见 ? 重设标题(session, events, 遮蔽, 操作.text, replacement) : { change: 'none' }
      if (title.error !== undefined) await 记日志(`标题未重新生成 ${操作.requestId}：${title.error}`)
      if (await ctx.sessions.flush(session) === false) throw new Error('没有持久化监听器确认本次删除标记')
      操作 = await 保存阶段(store, 操作, 'surface-committed', {
        replacementSeq: replacement.seq,
        ...(延迟物理 ? { deferred: true } : {}),
        titleChange: title.change,
        titleSeq: title.seq,
      })
    } else if (操作.phase === 'prepared') {
      // append/flush 与 phase 更新之间崩溃后的对账；append 标记表示 deferred 分支。
      操作 = await 保存阶段(store, 操作, 'surface-committed', {
        replacementSeq: replacement.seq,
        ...(replacement.surfaceOp === 'append' ? { deferred: true } : {}),
        // 崩溃点无法区分标题是否已写，按未确认记录，避免事后误报。
        titleChange: 'none',
      })
    }

    if (操作.kind === 'edit-round' && 操作.phase !== 'prompt-accepted') {
      try {
        await ctx.sessionController.prompt({
          requestId: `session-editor-prompt-${操作.requestId}`,
          sessionId: 操作.sessionId,
          mode: 'queue',
          content: [{ type: 'text', text: 操作.text }],
          ...(操作.clientTimeZone === undefined ? {} : { clientTimeZone: 操作.clientTimeZone }),
        }, new AbortController().signal)
        操作 = await 保存阶段(store, 操作, 'prompt-accepted')
      } catch (错误) {
        操作 = await 保存阶段(store, 操作, 'surface-committed', { lastError: 错误文本(错误) })
        调度(操作.sessionId)
        return 失败('prompt-failed', `旧轮已改写，但重新提问失败：${错误文本(错误)}。使用相同 requestId 重试只会补发提问。`, 操作结果(操作, 'prompt-failed'))
      }
    }
    const status = 操作.kind === 'edit-round' ? 'prompt-accepted' : 'surface-committed'
    操作 = await 保存阶段(store, 操作, 操作.phase, { result: 操作结果(操作, status) })
    调度(操作.sessionId)
    return 成功(操作.result)
  }

  async function 处理会话操作(请求) {
    let 操作 = store.get(请求.requestId)
    if (操作 !== undefined) {
      if (操作.sessionId !== 请求.sessionId || 操作.kind !== 请求.op
        || (操作.kind === 'move-session' && 操作.workspaceId !== String(请求.workspaceId ?? ''))) {
        return 失败('request-conflict', 'requestId 已用于另一项操作或另一份载荷')
      }
      if (操作.phase === 'done') return 成功(操作.result)
    } else {
      const now = 当前时间()
      操作 = {
        requestId: 请求.requestId, sessionId: 请求.sessionId, kind: 请求.op, phase: 'prepared',
        ...(请求.op === 'move-session' ? { workspaceId: String(请求.workspaceId ?? '') } : {}),
        createdAt: now, updatedAt: now,
      }
      await store.put(操作)
    }
    if (操作.kind === 'move-session') {
      const workspace = ctx.workspaceRegistry.get(操作.workspaceId)
      if (workspace === undefined) return 失败('workspace-not-found', '目标工作区不存在')
    } else {
      // archive 先停活动并阻止后续 step；detach 让普通侧栏立即消失。物理删除仍等 writer 释放。
      try { await ctx.workspaceRegistry.archiveSession(操作.sessionId, { stopActivity: true }) }
      catch (错误) { await 记日志(`归档停止失败 ${操作.sessionId}：${错误文本(错误)}`) }
      await 摘除登记(ctx, 操作.sessionId)
      操作 = await 保存阶段(store, 操作, 'detached')
    }
    if (ctx.sessions.get(操作.sessionId) === undefined) await 处理待办(ctx, store, 操作.sessionId)
    else 调度(操作.sessionId)
    操作 = store.get(操作.requestId)
    if (操作.phase === 'done') return 成功(操作.result ?? { status: 'done', message: '操作已完成。' })
    const message = 操作.kind === 'move-session'
      ? '移动已登记；该会话写句柄释放后完成迁移。'
      : '会话已从工作区移除；写句柄释放后将物理删除日志。'
    操作 = await 保存阶段(store, 操作, 操作.phase, { result: { status: 'queued', message } })
    return 成功(操作.result)
  }

  const 服务 = {
    execute: async (请求) => {
      try {
        验证请求(请求)
        return await 串行.run(请求.sessionId, async () => {
          if (!active) return 失败('disposed', '插件正在卸载')
          switch (请求.op) {
            case 'round-info': {
              const events = await 读取事件(ctx, 请求.sessionId)
              const 轮次 = 解析目标轮次(events, { messageId: 请求.messageId })
              if (轮次 === undefined) return 失败('round-not-found', '找不到这条消息所属的轮次')
              return 成功({ round: 轮次结果({ target: 目标证据(轮次, events) }) })
            }
            case 'delete-round':
            case 'edit-round':
              return await 处理轮次(请求)
            case 'delete-session':
            case 'move-session':
              return await 处理会话操作(请求)
            default:
              return 失败('unknown-operation', `未知操作 "${请求.op}"`)
          }
        })
      } catch (错误) {
        await 记日志(`操作失败 ${请求?.op ?? '(未知)'}：${错误文本(错误)}`)
        return 失败(typeof 错误?.code === 'string' ? 错误.code : 'operation-failed', 错误文本(错误))
      }
    },
  }
  // Gateway 在 prepareInvocation 中强校验 binding.service 必须就是原服务对象。
  服务.typertRemote = Object.freeze({ service: 服务, serviceKey: 'sessionEditor', namespace: 'sessionEditor' })
  ctx.provide('sessionEditor', 服务)

  ctx.on('session/disposed', (session) => { 调度(session.id) })
  ctx.effect(() => async () => {
    active = false
    for (const timer of 计时器.values()) clearTimeout(timer)
    计时器.clear()
    await 串行.drain()
    await store.close()
  })

  await 迁移旧队列(ctx, store)
  const sessionIds = new Set(store.list().filter((操作) => 操作.phase !== 'done').map((操作) => 操作.sessionId))
  for (const sessionId of sessionIds) 调度(sessionId)
}
