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
export const inject = ['typert', 'storageDomain', 'sessionPersistence', 'sessionController', 'sessionProjections', 'sessionProjectionCache', 'workspaceRegistry', 'sessions', 'agents']

const 成功 = (值) => ({ ok: true, value: 值 })
const 失败 = (代码, 消息, 详情) => ({
  ok: false,
  error: { code: 代码, message: 消息, ...(详情 === undefined ? {} : { details: 详情 }) },
})
const 错误文本 = (错误) => String(错误?.message ?? 错误)
const 当前时间 = () => Date.now()

function 创建串行器() {
  const 队列尾 = new Map()
  return {
    run(键, 操作) {
      const 前序 = 队列尾.get(键) ?? Promise.resolve()
      const 结果 = 前序.then(操作, 操作)
      const 队尾 = 结果.then(() => undefined, () => undefined)
      队列尾.set(键, 队尾)
      return 结果.finally(() => { if (队列尾.get(键) === 队尾) 队列尾.delete(键) })
    },
    async drain() { await Promise.all([...队列尾.values()]) },
  }
}

async function 读取日志(宿主, 会话标识) {
  const 句柄 = await 宿主.sessionPersistence.open(会话标识, 'read')
  try {
    const 结果 = await 句柄.read(0)
    return {
      header: 句柄.header,
      inheritedEventCount: 句柄.inheritedEventCount,
      eventState: 结果.eventState,
      events: [...结果.events],
    }
  } finally {
    await 句柄.close()
  }
}

async function 读取事件(宿主, 会话标识) {
  const 活动会话 = 宿主.sessions.get(会话标识)
  return 活动会话 === undefined ? (await 读取日志(宿主, 会话标识)).events : [...活动会话.snapshotEvents()]
}

function 目标证据(轮次, 事件列表) {
  const 区间 = 事件列表.filter((事件) => 事件.seq >= 轮次.startSeq && 事件.seq <= 轮次.endSeq)
  return {
    startSeq: 轮次.startSeq,
    endSeq: 轮次.endSeq,
    turn: 轮次.轮次,
    prompt: 轮次.promptText,
    ...(typeof 轮次.promptMessageId === 'string' ? { promptMessageId: 轮次.promptMessageId } : {}),
    ...(Array.isArray(轮次.replacementSeqs) && 轮次.replacementSeqs.length > 0
      ? { replacementSeqs: [...轮次.replacementSeqs] }
      : {}),
    ids: [...轮次.消息ID],
    times: [...轮次.事件时间],
    targetEventSeqs: 区间.map((事件) => 事件.seq),
    targetMessageIds: [...轮次.消息ID],
    targetTimes: 区间.filter((事件) => typeof 事件.time === 'number').map((事件) => 事件.time),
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

function 操作结果(操作, 状态文本) {
  const 结果 = {
    sessionId: 操作.sessionId, requestId: 操作.requestId, status: 状态文本, round: 轮次结果(操作), ...标题结果(操作),
  }
  if (操作.deferred === true) {
    结果.deferred = true
    结果.message = '原始轮次已从聊天记录隐藏；物理删除及压缩摘要清理将在会话关闭后完成。'
  }
  return 结果
}

async function 保存阶段(存储, 操作, 阶段, 补丁 = {}) {
  // Domain 只接收 lossless JSON；undefined 表示删除字段，而不是把 undefined 写进去。
  const 清理补丁 = Object.fromEntries(Object.entries(补丁).filter(([, 值]) => 值 !== undefined))
  const 更新 = { ...操作, ...清理补丁, phase: 阶段, updatedAt: 当前时间() }
  for (const 字段 of Object.keys(补丁)) if (补丁[字段] === undefined) delete 更新[字段]
  await 存储.put(更新)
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
 * 后续轮次生成的标题都不被动。整轮改写视作"新的会话第一轮"：新标题使用原生
 * 接受的 `provider` 来源记录新提问。不能写 `fallback`（会让原生自动生成永久跳过），
 * 也不能发明 `session-editor` source.kind（原生读取标题时只接受 fallback/provider/user）。
 */
function 重设标题(会话, 事件列表, 遮蔽, 文本, 替换事件) {
  const 集合 = new Set(遮蔽)
  const 标题事件 = 事件列表.filter((事件) => 事件.type === 'session/title').at(-1)
  const 锚点 = 标题事件?.data?.messageSeqs
  if (标题事件 !== undefined && !(Array.isArray(锚点) && 锚点.some((序号) => 集合.has(序号)))) return { change: 'kept' }
  const 标题 = 截断标题(文本)
  if (!标题) return { change: 'none' }
  const 新Seq = 替换事件.seq
  // replacement 刚由本函数追加完，是合法用户消息；不需要（也不该）在旧快照里再找它。
  try {
    const 事件 = 会话.append('session/title', {
      title: 标题, messageSeqs: [新Seq], source: { kind: 'provider', provider: 'session-editor' },
    })
    return { change: 'regenerated', seq: 事件.seq }
  } catch (错误) {
    // 标题只是展示层；失败不能牵连改写本身，但必须知道原因（见返回的 error）。
    return { change: 'failed', error: String(错误?.message || 错误) }
  }
}

function 验证轮次已结束(轮次) {
  if (轮次?.进行中 !== true) return
  const 错误 = new Error('当前轮次尚未结束；请先停止生成，再编辑或删除这一轮')
  错误.code = 'turn-active'
  throw 错误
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

function 后端目录(文件状态, 会话标识) {
  if (文件状态?.location === undefined) return undefined
  if (文件状态.location.kind !== 'jsonl') throw new Error(`不支持的后端位置类型：${文件状态.location.kind}`)
  const 目录 = path.dirname(path.resolve(文件状态.location.path))
  if (path.basename(目录) !== 会话标识) throw new Error(`拒绝操作不匹配的 Session 目录：${目录}`)
  return 目录
}

async function 确认写所有权释放(宿主, 会话标识) {
  const 句柄 = await 宿主.sessionPersistence.open(会话标识, 'write')
  await 句柄.close()
}

/** 用重写后的完整日志重建派生缓存，避免侧栏继续消费重写前的标题与统计。 */
async function 刷新投影缓存(宿主, 日志) {
  const 会话标识 = 日志.header.id
  if (宿主.sessions.get(会话标识) !== undefined) throw new Error('活动会话不能重建离线投影缓存')
  const 预备 = 宿主.sessions.prepare(会话标识, {
    seed: 日志.events,
    meta: 日志.header,
    inheritedEventCount: 日志.inheritedEventCount,
    eventState: 日志.eventState ?? 'detached',
  })
  // prepared 未进入 sessions，write 不会再次 flush 或发布 Session；它只替换派生缓存。
  await 宿主.sessionProjectionCache.write(预备)
}

/**
 * 物理重写不保留任何备份：源目录一旦删除即不可恢复，失败时没有任何回滚路径。
 * 这是刻意的取舍——让重写链路的缺陷立刻暴露，而不是被回滚悄悄掩盖。
 * journal 用 sourceRevision / sourceRemoved / verified / cacheRefreshed 区分崩溃点：
 * rm 前可安全重试，readback 后只补缓存与收尾；源已删且候选未校验则不可恢复。
 */
async function 执行重写(宿主, 存储, 操作列表, 原日志, 结果日志) {
  const 会话标识 = 操作列表[0].sessionId
  if (原日志.header?.isSeeded === true) throw new Error('fork 会话不支持物理重写')
  const 文件状态 = await 宿主.sessionPersistence.stat(会话标识)
  const 源目录 = 后端目录(文件状态, 会话标识)
  if (源目录 === undefined) throw new Error('Session 尚未物化，无法重写')
  await 确认写所有权释放(宿主, 会话标识)
  const 分组标识 = randomUUID()
  const 重写记录 = { groupId: 分组标识, sourcePath: 文件状态.location.path, sourceRevision: 文件状态.revision }
  const 记账 = async (补丁) => {
    for (let 操作 of 操作列表) {
      操作 = await 保存阶段(存储, 操作, 'rewrite-started', { rewrite: { ...操作.rewrite, ...补丁 } })
      操作列表[操作列表.findIndex((项) => 项.requestId === 操作.requestId)] = 操作
    }
  }
  for (const 操作 of [...操作列表]) {
    const 恢复阶段 = 操作.phase
    const 更新 = await 保存阶段(存储, 操作, 'rewrite-started', { rewrite: { ...重写记录, resumePhase: 恢复阶段 } })
    操作列表[操作列表.findIndex((项) => 项.requestId === 更新.requestId)] = 更新
  }
  // journal 落盘后再检查一次，缩小探针与删除之间的竞态；跨进程绝对事务仍需上游 API。
  if (宿主.sessions.get(会话标识) !== undefined) throw new Error('Session 重新变为活动状态，取消重写')
  const 最新状态 = await 宿主.sessionPersistence.stat(会话标识)
  if (最新状态?.revision !== 文件状态.revision) throw new Error('Session 在重写准备期间发生变化，取消重写')
  try {
    // 破坏性步骤前先记账：恢复时还要用 sourceRevision 证明源未变，不能把本标记当作 rm 已完成。
    await 记账({ sourceRemoved: true })
    await fs.rm(源目录, { recursive: true, force: true })
    const 句柄 = await 宿主.sessionPersistence.create(结果日志.header, { inheritedEventCount: 0 })
    try {
      // 移动会改变 cwd，候选目录不一定等于源目录；必须立即记录真实位置。
      const 候选快照 = await 宿主.sessionPersistence.stat(会话标识)
      if (候选快照?.location !== undefined) await 记账({ candidatePath: 候选快照.location.path })
      if (结果日志.events.length > 0) await 句柄.append(结果日志.events)
      await 句柄.flush()
    } finally {
      await 句柄.close()
    }
    const 回读 = await 读取日志(宿主, 会话标识)
    if (!isDeepStrictEqual(回读.events, 结果日志.events) || !isDeepStrictEqual(回读.header, 结果日志.header)) {
      throw new Error('重写后的 readback 与计划不一致；源日志已删除且无备份，本次失败不可恢复')
    }
    // readback 通过即候选可信：即便缓存或 durable 落盘前崩溃，恢复时也不必重写。
    await 记账({ verified: true })
    await 刷新投影缓存(宿主, 回读)
    await 记账({ cacheRefreshed: true })
  } catch (错误) {
    // 无备份可回滚：保留磁盘现状与 journal 证据，把错误写进操作记录后原样抛出。
    for (const 操作 of 操作列表) {
      if (操作.phase === 'rewrite-durable') continue
      await 保存阶段(存储, 操作, 操作.phase, { lastError: 错误文本(错误) }).catch(() => {})
    }
    throw 错误
  }
  for (let 操作 of 操作列表) {
    操作 = await 保存阶段(存储, 操作, 'rewrite-durable')
    操作列表[操作列表.findIndex((项) => 项.requestId === 操作.requestId)] = 操作
  }
}

async function 恢复重写(宿主, 存储, 会话标识) {
  const 分组 = new Map()
  for (const 操作 of 存储.list()) {
    if (操作.sessionId !== 会话标识 || 操作.rewrite === undefined) continue
    const 分组标识 = 操作.rewrite.groupId
    if (!分组.has(分组标识)) 分组.set(分组标识, [])
    分组.get(分组标识).push(操作)
  }
  for (const 操作列表 of 分组.values()) {
    const 已确认 = 操作列表.some((操作) => 操作.phase === 'rewrite-durable')
    const 已校验 = 操作列表.some((操作) => 操作.rewrite.verified === true)
    const 删除已开始 = 操作列表.some((操作) => 操作.rewrite.sourceRemoved === true)
    const 证据 = 操作列表[0].rewrite
    if (!已确认 && 删除已开始 && !已校验) {
      // sourceRemoved 在 rm 之前落盘，本身只是“删除已开始”，不是源已消失的证明。
      // 只有 sourcePath + revision 仍精确匹配才能认定崩溃发生在 rm 之前并安全重试。
      const 当前状态 = await 宿主.sessionPersistence.stat(会话标识)
      const 源未变化 = 当前状态?.location?.path === 证据.sourcePath
        && 证据.sourceRevision !== undefined && 当前状态?.revision === 证据.sourceRevision
      if (!源未变化) {
        const { groupId: 证据分组, candidatePath: 候选路径 } = 证据
        throw new Error(`会话 ${会话标识} 的物理重写已不可恢复：源日志已删除且无备份，候选未通过校验（group ${证据分组}，候选 ${候选路径 ?? '未记录'}）`)
      }
    }
    if ((已确认 || 已校验) && !操作列表.every((操作) => 操作.rewrite.cacheRefreshed === true)) {
      // 缓存刷新失败或 crash 不损害已校验日志；用当前完整日志重建后再继续收尾。
      await 刷新投影缓存(宿主, await 读取日志(宿主, 会话标识))
      for (let 下标 = 0; 下标 < 操作列表.length; 下标 += 1) {
        const 操作 = 操作列表[下标]
        操作列表[下标] = await 保存阶段(存储, 操作, 操作.phase, {
          rewrite: { ...操作.rewrite, cacheRefreshed: true },
        })
      }
    }
    // 源目录未变、候选已校验或整组 durable 都可安全重置；由消息证据决定下一步。
    for (const 操作 of 操作列表) {
      await 保存阶段(存储, 操作, 操作.rewrite.resumePhase, { rewrite: undefined })
    }
  }
}

async function 摘除登记(宿主, 会话标识, 保留工作区) {
  for (const 工作区 of 宿主.workspaceRegistry.list()) {
    if (工作区.id === 保留工作区) continue
    if ((工作区.sessionIds ?? []).includes(会话标识)) await 工作区.detachSession(会话标识)
  }
}

async function 标记完成(存储, 操作, 补丁 = {}) {
  const 结果 = 操作.result !== undefined
    ? { ...操作.result, status: 'done' }
    : ['delete-round', 'edit-round'].includes(操作.kind)
      ? 操作结果(操作, 'done')
      : {
        sessionId: 操作.sessionId,
        requestId: 操作.requestId,
        status: 'done',
        message: 操作.kind === 'move-session' ? '会话已移动。' : '会话已删除。',
      }
  return 保存阶段(存储, 操作, 'done', { ...补丁, result: 结果, rewrite: undefined, lastError: undefined })
}

async function 处理待办(宿主, 存储, 会话标识) {
  let 操作列表 = 存储.list().filter((操作) => 操作.sessionId === 会话标识 && 操作.phase !== 'done')
  if (操作列表.length === 0) return

  const 删除会话 = 操作列表.find((操作) => 操作.kind === 'delete-session')
  if (删除会话 !== undefined) {
    await 摘除登记(宿主, 会话标识)
    if (宿主.sessions.get(会话标识) === undefined) {
      const 文件状态 = await 宿主.sessionPersistence.stat(会话标识)
      if (文件状态 !== undefined) await 确认写所有权释放(宿主, 会话标识)
      const 目录 = 后端目录(文件状态, 会话标识)
      if (目录 !== undefined) await fs.rm(目录, { recursive: true, force: true })
      const 缓存 = path.join(process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh'), 'storages', 'session_projcache', 'sessions', `${会话标识}.json`)
      await fs.rm(缓存, { force: true }).catch(() => {})
      try { await 宿主.workspaceRegistry.unarchiveSession(会话标识) } catch { /* 旧版本可能未归档 */ }
      for (const 操作 of 操作列表) await 标记完成(存储, 操作)
    }
    return
  }

  // 恢复也可能 rename/rm 目录，与重写一样只能在冷会话上执行。
  if (宿主.sessions.get(会话标识) !== undefined) return
  await 恢复重写(宿主, 存储, 会话标识)
  操作列表 = 存储.list().filter((操作) => 操作.sessionId === 会话标识 && 操作.phase !== 'done')

  let 日志
  const 预备轮次 = 操作列表.filter((操作) => ['delete-round', 'edit-round'].includes(操作.kind) && 操作.phase === 'prepared')
  if (预备轮次.length > 0) {
    日志 = await 读取日志(宿主, 会话标识)
    for (const 预备 of 预备轮次) {
      const 替换事件 = 日志.events.find((事件) => 事件.type === 'user/message'
        && 事件.data?.id === 预备.replacementMessageId)
      // prepared 但没有 replacement 表示 append 前崩溃：不猜删，等待同 requestId 在活动会话重试。
      if (替换事件 === undefined) continue
      await 保存阶段(存储, 预备, 'surface-committed', {
        replacementSeq: 替换事件.seq,
        ...(替换事件.surfaceOp === 'append' ? { deferred: true } : {}),
        titleChange: 'none',
      })
    }
    操作列表 = 存储.list().filter((操作) => 操作.sessionId === 会话标识 && 操作.phase !== 'done')
  }

  // 等待补发的编辑不在本次重写组内；其它操作若先重编号，会让它的 target/replacementSeq 失效。
  // 整 Session 暂停物理重写和移动，直到该 prompt 被接受。整会话删除已在上方独立处理，不受此限制。
  if (操作列表.some((操作) => 操作.kind === 'edit-round' && 操作.phase === 'surface-committed')) return

  // 编辑只有 prompt 已接受才允许冷收尾；prompt 失败时保留 replacement 与待重试状态，绝不伪装 done。
  const 轮次操作 = 操作列表.filter((操作) => (操作.kind === 'delete-round' && 操作.phase === 'surface-committed')
    || (['delete-round', 'edit-round'].includes(操作.kind) && 操作.phase === 'prompt-accepted'))
  if (轮次操作.length > 0) {
    日志 ??= await 读取日志(宿主, 会话标识)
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
      await 标记完成(存储, 操作)
    }
    const 待重写 = 轮次操作.filter((操作) => 计划.tasks.some((任务) => 任务.requestId === 操作.requestId && !任务.completed))
    if (待重写.length > 0) {
      const 结果日志 = 应用重写计划(日志, 计划)
      await 执行重写(宿主, 存储, 待重写, 日志, 结果日志)
      for (const 操作 of 待重写) await 标记完成(存储, 操作)
    }
  }

  操作列表 = 存储.list().filter((操作) => 操作.sessionId === 会话标识 && 操作.phase !== 'done')
  // 多个移动按登记顺序全部 drain；后一个目标覆盖前一个，绝不滞留到下次启动。
  for (const 移动 of 操作列表.filter((操作) => 操作.kind === 'move-session')) {
    const 工作区 = 宿主.workspaceRegistry.get(移动.workspaceId)
    if (工作区 === undefined) throw new Error('目标工作区不存在')
    const 日志 = await 读取日志(宿主, 会话标识)
    if (日志.header?.isSeeded === true) throw new Error('fork 会话不支持移动')
    if (日志.header?.cwd !== 工作区.path) {
      const 计划 = 计划重写(日志, [])
      const 中间 = 应用重写计划(日志, 计划)
      await 执行重写(宿主, 存储, [移动], 日志, { ...中间, header: { ...日志.header, cwd: 工作区.path } })
    }
    await 摘除登记(宿主, 会话标识, 工作区.id)
    await 工作区.attachSession(会话标识)
    await 标记完成(存储, 移动)
  }
}

async function 迁移旧队列(宿主, 存储) {
  const 家目录 = process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh')
  const 旧路径 = path.join(家目录, 'storages', 'session-editor', 'queue.json')
  let 文本
  try { 文本 = await fs.readFile(旧路径, 'utf8') } catch (错误) { if (错误?.code === 'ENOENT') return; throw 错误 }
  const 队列 = JSON.parse(文本)
  if (队列 === null || typeof 队列 !== 'object' || Array.isArray(队列)) throw new Error('旧 queue.json 格式无效')
  for (const [会话标识, 条目] of Object.entries(队列)) {
    if (条目.全部删除 === true) {
      const 请求标识 = `legacy-delete-${会话标识}`
      if (存储.get(请求标识) === undefined) {
        const 此刻 = 当前时间()
        await 存储.put({ requestId: 请求标识, sessionId: 会话标识, kind: 'delete-session', phase: 'prepared', createdAt: 此刻, updatedAt: 此刻 })
      }
      continue
    }
    if (typeof 条目.移入工作区 === 'string') {
      const 请求标识 = `legacy-move-${会话标识}-${条目.移入工作区}`
      if (存储.get(请求标识) === undefined) {
        const 此刻 = 当前时间()
        await 存储.put({ requestId: 请求标识, sessionId: 会话标识, kind: 'move-session', phase: 'prepared', workspaceId: 条目.移入工作区, createdAt: 此刻, updatedAt: 此刻 })
      }
    }
    if (!Array.isArray(条目.轮次) || 条目.轮次.length === 0) continue
    const 日志 = await 读取日志(宿主, 会话标识)
    for (const 轮次号 of 条目.轮次) {
      const 轮次 = 解析目标轮次(日志.events, { turn: 轮次号 })
      if (轮次 === undefined) continue
      const 替换事件 = 日志.events.find((事件) => 事件.type === 'user/message'
        && String(事件.data?.id ?? '').startsWith('session-editor-') && 事件.surfaceOp !== 'append'
        && (事件.sourceEventSeqs ?? []).some((序号) => 序号 >= 轮次.startSeq && 序号 <= 轮次.endSeq))
      // 旧 rewrite 若已完成，绝不能按新 turn 号再删一次。
      if (替换事件 === undefined) continue
      const 请求标识 = `legacy-round-${会话标识}-${轮次号}-${替换事件.seq}`
      if (存储.get(请求标识) !== undefined) continue
      const 此刻 = 当前时间()
      const 目标 = 目标证据(轮次, 日志.events)
      const 操作 = {
        requestId: 请求标识, sessionId: 会话标识, kind: 'edit-round', phase: 'surface-committed',
        target: 目标, replacementSeq: 替换事件.seq, replacementMessageId: 替换事件.data.id,
        commandIds: Array.isArray(条目.命令ID) ? 条目.命令ID : [],
        createdAt: 此刻, updatedAt: 此刻,
      }
      操作.result = 操作结果(操作, 'surface-committed')
      await 存储.put(操作)
    }
  }
  await fs.rename(旧路径, `${旧路径}.migrated`)
}

export async function apply(宿主) {
  // 同 key 的原生 session-turn-outline 已由本 bundle patch 停用；若组合被其它
  // 高优先级层改回去，stateVersion 冲突会在这里明确失败，而不是静默失去删除同步。
  await 宿主.sessionProjections.register(轮次导航投影)
  await 宿主.typert.register(TYPERT)
  const 存储 = await 打开操作存储(宿主)
  const 串行 = 创建串行器()
  const 计时器 = new Map()
  const 重试次数 = new Map()
  let 启用 = true

  async function 记日志(行) {
    try {
      const 目录 = path.join(process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh'), 'storages', 'session-editor')
      await fs.mkdir(目录, { recursive: true })
      await fs.appendFile(path.join(目录, 'se.log'), `${new Date().toISOString()} ${行}\n`, 'utf8')
    } catch { 宿主.logger?.warn?.('[session-editor] 无法写入诊断日志') }
  }

  function 调度(会话标识, 延迟 = 0) {
    if (!启用 || 计时器.has(会话标识)) return
    const 计时句柄 = setTimeout(() => {
      计时器.delete(会话标识)
      void 串行.run(会话标识, () => 处理待办(宿主, 存储, 会话标识)).then(() => {
        重试次数.delete(会话标识)
      }).catch(async (错误) => {
        await 记日志(`清理失败 ${会话标识}：${错误文本(错误)}`)
        const 次数 = (重试次数.get(会话标识) ?? 0) + 1
        重试次数.set(会话标识, 次数)
        if (次数 <= 5) 调度(会话标识, 2000 * 2 ** (次数 - 1))
      })
    }, 延迟)
    计时句柄.unref?.()
    计时器.set(会话标识, 计时句柄)
  }

  async function 读取或创建轮次操作(请求) {
    const 已有 = 存储.get(请求.requestId)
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
    const 事件列表 = await 读取事件(宿主, 请求.sessionId)
    const 轮次 = 解析目标轮次(事件列表, { messageId: 请求.messageId })
    if (轮次 === undefined) throw new Error('找不到这条消息所属的轮次')
    验证轮次已结束(轮次)
    const 文件状态 = await 宿主.sessionPersistence.stat(请求.sessionId)
    const 此刻 = 当前时间()
    const 操作 = {
      requestId: 请求.requestId,
      sessionId: 请求.sessionId,
      kind: 请求.op,
      phase: 'prepared',
      target: 目标证据(轮次, 事件列表),
      ...(文件状态?.revision === undefined ? {} : { sourceRevision: 文件状态.revision }),
      replacementMessageId: `session-editor-${请求.requestId}`,
      messageId: 请求.messageId,
      ...(请求.op === 'edit-round' ? {
        text: String(请求.text ?? ''),
        ...(请求.clientTimeZone === undefined ? {} : { clientTimeZone: 请求.clientTimeZone }),
      } : {}),
      createdAt: 此刻,
      updatedAt: 此刻,
    }
    操作.result = 操作结果(操作, 'prepared')
    await 存储.put(操作)
    return 操作
  }

  async function 处理轮次(请求) {
    let 操作 = await 读取或创建轮次操作(请求)
    if (操作.phase === 'done') return 成功(操作.result)
    if (操作.kind === 'edit-round' && 操作.text.trim() === '') return 失败('empty-prompt', '新提问不能为空')
    if (['rewrite-started', 'rewrite-durable'].includes(操作.phase)) {
      if (宿主.sessions.get(请求.sessionId) === undefined) await 处理待办(宿主, 存储, 请求.sessionId)
      操作 = 存储.get(操作.requestId)
      if (操作.phase === 'done') return 成功(操作.result)
      if (['rewrite-started', 'rewrite-durable'].includes(操作.phase)) {
        return 失败('rewrite-pending', '物理重写恢复尚未完成，不能直接判定本次操作')
      }
    }
    const 会话 = 宿主.sessions.get(请求.sessionId)
    if (会话 === undefined) return 失败('session-not-live', '目标会话当前不在内存中，无法改写在位历史')
    const 事件列表 = [...会话.snapshotEvents()]
    let 替换事件 = 事件列表.find((事件) => 事件.type === 'user/message' && 事件.data?.id === 操作.replacementMessageId)
    let 标题 = { change: 'none', seq: undefined }
    // 编辑的 replacement 缺失只能证明旧轮已清理，不能证明 prompt 已接受；此时只允许补发。
    const 仅补发 = 替换事件 === undefined && 操作.kind === 'edit-round' && 操作.phase === 'surface-committed'
    if (替换事件 === undefined && 操作.phase !== 'prepared' && !仅补发) {
      操作 = await 标记完成(存储, 操作)
      return 成功(操作.result)
    }
    if (替换事件 === undefined && !仅补发) {
      const 节点 = 折叠表面(事件列表)
      const 替换链 = new Set(操作.target.replacementSeqs ?? [])
      let 遮蔽 = 节点.filter((序号) => (序号 >= 操作.target.startSeq && 序号 <= 操作.target.endSeq) || 替换链.has(序号))
      if (节点[0] === 遮蔽[0] && 事件列表.find((事件) => 事件.seq === 遮蔽[0])?.type === 'system/message') 遮蔽 = 遮蔽.slice(1)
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
      const 模板 = 事件列表.find((事件) => 事件.type === 'user/message')
      const 消息 = 构造消息(模板?.data, 编辑可见 ? 操作.text : '', 操作.replacementMessageId)
      if (!编辑可见) 消息.content = []
      消息.source = {
        kind: 'user',
        sessionEditor: { ...元数据, ...(编辑可见 ? {} : { tombstone: true }) },
      }
      // 原生 replace 必须留下一个 replacement；空 user 不含删除提示，且不受
      // developer/system 的 open-step 回读约束。物理重写时再删除这个空节点本身。
      替换事件 = 会话.append('user/message', 消息, 表面选项)
      标题 = 编辑可见 ? 重设标题(会话, 事件列表, 遮蔽, 操作.text, 替换事件) : { change: 'none' }
      if (标题.error !== undefined) await 记日志(`标题未重新生成 ${操作.requestId}：${标题.error}`)
      if (await 宿主.sessions.flush(会话) === false) throw new Error('没有持久化监听器确认本次删除标记')
      操作 = await 保存阶段(存储, 操作, 'surface-committed', {
        replacementSeq: 替换事件.seq,
        ...(延迟物理 ? { deferred: true } : {}),
        titleChange: 标题.change,
        titleSeq: 标题.seq,
      })
    } else if (操作.phase === 'prepared') {
      // append/flush 与 phase 更新之间崩溃后的对账；提升阶段前必须重新确认 durable。
      if (await 宿主.sessions.flush(会话) === false) throw new Error('没有持久化监听器确认本次删除标记')
      // append 标记表示 deferred 分支。
      操作 = await 保存阶段(存储, 操作, 'surface-committed', {
        replacementSeq: 替换事件.seq,
        ...(替换事件.surfaceOp === 'append' ? { deferred: true } : {}),
        // 崩溃点无法区分标题是否已写，按未确认记录，避免事后误报。
        titleChange: 'none',
      })
    }

    if (操作.kind === 'edit-round' && 操作.phase !== 'prompt-accepted') {
      try {
        await 宿主.sessionController.prompt({
          requestId: `session-editor-prompt-${操作.requestId}`,
          sessionId: 操作.sessionId,
          mode: 'queue',
          content: [{ type: 'text', text: 操作.text }],
          ...(操作.clientTimeZone === undefined ? {} : { clientTimeZone: 操作.clientTimeZone }),
        }, new AbortController().signal)
        操作 = await 保存阶段(存储, 操作, 'prompt-accepted')
      } catch (错误) {
        操作 = await 保存阶段(存储, 操作, 'surface-committed', { lastError: 错误文本(错误) })
        调度(操作.sessionId)
        return 失败('prompt-failed', `旧轮已改写，但重新提问失败：${错误文本(错误)}。使用相同 requestId 重试只会补发提问。`, 操作结果(操作, 'prompt-failed'))
      }
    }
    const 状态文本 = 操作.kind === 'edit-round' ? 'prompt-accepted' : 'surface-committed'
    操作 = await 保存阶段(存储, 操作, 操作.phase, { result: 操作结果(操作, 状态文本) })
    调度(操作.sessionId)
    return 成功(操作.result)
  }

  async function 处理会话操作(请求) {
    let 操作 = 存储.get(请求.requestId)
    if (操作 !== undefined) {
      if (操作.sessionId !== 请求.sessionId || 操作.kind !== 请求.op
        || (操作.kind === 'move-session' && 操作.workspaceId !== String(请求.workspaceId ?? ''))) {
        return 失败('request-conflict', 'requestId 已用于另一项操作或另一份载荷')
      }
      if (操作.phase === 'done') return 成功(操作.result)
    } else {
      const 此刻 = 当前时间()
      操作 = {
        requestId: 请求.requestId, sessionId: 请求.sessionId, kind: 请求.op, phase: 'prepared',
        ...(请求.op === 'move-session' ? { workspaceId: String(请求.workspaceId ?? '') } : {}),
        createdAt: 此刻, updatedAt: 此刻,
      }
      await 存储.put(操作)
    }
    if (操作.kind === 'move-session') {
      const 工作区 = 宿主.workspaceRegistry.get(操作.workspaceId)
      if (工作区 === undefined) return 失败('workspace-not-found', '目标工作区不存在')
    } else {
      // archive 先停活动并阻止后续 step；detach 让普通侧栏立即消失。物理删除仍等 writer 释放。
      try { await 宿主.workspaceRegistry.archiveSession(操作.sessionId, { stopActivity: true }) }
      catch (错误) { await 记日志(`归档停止失败 ${操作.sessionId}：${错误文本(错误)}`) }
      await 摘除登记(宿主, 操作.sessionId)
      操作 = await 保存阶段(存储, 操作, 'detached')
    }
    if (宿主.sessions.get(操作.sessionId) === undefined) await 处理待办(宿主, 存储, 操作.sessionId)
    else 调度(操作.sessionId)
    操作 = 存储.get(操作.requestId)
    if (操作.phase === 'done') return 成功(操作.result ?? { status: 'done', message: '操作已完成。' })
    const 消息 = 操作.kind === 'move-session'
      ? '移动已登记；该会话写句柄释放后完成迁移。'
      : '会话已从工作区移除；写句柄释放后将物理删除日志。'
    操作 = await 保存阶段(存储, 操作, 操作.phase, { result: { status: 'queued', message: 消息 } })
    return 成功(操作.result)
  }

  const 服务 = {
    execute: async (请求) => {
      try {
        验证请求(请求)
        return await 串行.run(请求.sessionId, async () => {
          if (!启用) return 失败('disposed', '插件正在卸载')
          switch (请求.op) {
            case 'round-info': {
              const 事件列表 = await 读取事件(宿主, 请求.sessionId)
              const 轮次 = 解析目标轮次(事件列表, { messageId: 请求.messageId })
              if (轮次 === undefined) return 失败('round-not-found', '找不到这条消息所属的轮次')
              验证轮次已结束(轮次)
              return 成功({ round: 轮次结果({ target: 目标证据(轮次, 事件列表) }) })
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
  宿主.provide('sessionEditor', 服务)

  宿主.on('session/disposed', (会话) => { 调度(会话.id) })
  宿主.effect(() => async () => {
    启用 = false
    for (const 计时句柄 of 计时器.values()) clearTimeout(计时句柄)
    计时器.clear()
    await 串行.drain()
    await 存储.close()
  })

  await 迁移旧队列(宿主, 存储)
  const 会话标识集 = new Set(存储.list().filter((操作) => 操作.phase !== 'done').map((操作) => 操作.sessionId))
  for (const 会话标识 of 会话标识集) 调度(会话标识)
}
