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
  已删除文案, 构造消息, 计算遮蔽表面, 解析目标轮次, 计划重写, 应用重写计划,
  移动重写日志,
} from './会话日志.js'
import { 打开操作存储 } from './操作存储.js'
import { TYPERT } from './远程.js'
import { 轮次导航投影 } from './轮次导航.js'

export const name = 'session-editor'
export const inject = ['typert', 'storageDomain', 'sessionPersistence', 'sessionController', 'sessionProjections', 'sessionProjectionCache', 'workspaceRegistry', 'sessions', 'agents', 'sessionData']

const 成功 = (值) => ({ ok: true, value: 值 })
const 失败 = (代码, 消息, 详情) => ({
  ok: false,
  error: { code: 代码, message: 消息, ...(详情 === undefined ? {} : { details: 详情 }) },
})
const 错误文本 = (错误) => String(错误?.message ?? 错误)
const 当前时间 = () => Date.now()

/**
 * 诊断文本日志（se.log）只记录需要人工排查的异常，不记录成功路径或可预期的
 * 业务拒绝。写入按文件串行、超过 256 KiB 轮转为 se.log.1，避免同一失败在重试
 * 链中反复膨胀；调用方负责任何去重（调度层的重试链只保留首条与最终放弃）。
 */
const 诊断上限 = 256 * 1024
const 诊断状态 = new Map()
// 这些是用户操作触发的可预期拒绝，走 result/lastError 结构化返回，不写文本日志。
const 业务拒绝码 = new Set([
  'turn-active', 'session-not-live', 'request-conflict', 'round-not-found',
  'empty-prompt', 'prompt-failed', 'rewrite-pending', 'rewrite-unrecoverable',
  'workspace-not-found', 'unknown-operation', 'disposed',
])
const 错误指纹 = (错误) => `${typeof 错误?.code === 'string' ? 错误.code : ''}|${String(错误?.message ?? 错误).slice(0, 200)}`

function 诊断目录() {
  return path.join(process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh'), 'storages', 'session-editor')
}

function 日志上下文(值 = {}) {
  const 项 = ['op', 'requestId', 'sessionId', 'phase', 'groupId', 'code']
    .filter((键) => typeof 值[键] === 'string' && 值[键] !== '')
    .map((键) => `${键}=${值[键]}`)
  return 项.length === 0 ? '' : ` [${项.join(' ')}]`
}

async function 初始化诊断日志(宿主) {
  const 路径 = path.join(诊断目录(), 'se.log')
  const 状态 = { 大小: 0, 尾: Promise.resolve() }
  诊断状态.set(路径, 状态)
  try {
    await fs.mkdir(诊断目录(), { recursive: true })
    try { 状态.大小 = (await fs.stat(路径)).size } catch { 状态.大小 = 0 }
    if (状态.大小 > 诊断上限) {
      await fs.rm(`${路径}.1`, { force: true })
      await fs.rename(路径, `${路径}.1`)
      状态.大小 = 0
    }
  } catch {
    // 诊断日志不可写不能阻止插件工作；后续写入继续 fail-soft。
    宿主.logger?.warn?.('[session-editor] 无法初始化诊断日志')
  }
}

function 记诊断(宿主, 行, 上下文 = {}) {
  const 路径 = path.join(诊断目录(), 'se.log')
  const 状态 = 诊断状态.get(路径) ?? { 大小: 0, 尾: Promise.resolve() }
  诊断状态.set(路径, 状态)
  const 文本 = `${new Date().toISOString()} ${String(行).replace(/\r?\n/gu, '\\n')}${日志上下文(上下文)}\n`
  状态.尾 = 状态.尾.then(async () => {
    await fs.mkdir(诊断目录(), { recursive: true })
    const 字节 = Buffer.byteLength(文本)
    if (状态.大小 > 0 && 状态.大小 + 字节 > 诊断上限) {
      await fs.rm(`${路径}.1`, { force: true })
      await fs.rename(路径, `${路径}.1`)
      状态.大小 = 0
    }
    await fs.appendFile(路径, 文本, 'utf8')
    状态.大小 += 字节
  }).catch(() => { 宿主.logger?.warn?.('[session-editor] 无法写入诊断日志') })
  return 状态.尾
}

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

function 目标证据(轮次, 事件列表, 截断后缀 = false) {
  // 新 edit-from-round 在创建时冻结整个旧后缀；旧 edit-round 永远只表示单轮，
  // 避免插件升级把尚未收尾的历史操作突然扩大成破坏性截断。
  const endSeq = 截断后缀 ? 事件列表.at(-1)?.seq : 轮次.endSeq
  if (!Number.isSafeInteger(endSeq) || endSeq < 轮次.startSeq) throw new Error('无法确定编辑后缀的日志末尾')
  const 区间 = 事件列表.filter((事件) => 事件.seq >= 轮次.startSeq && 事件.seq <= endSeq)
  return {
    startSeq: 轮次.startSeq,
    endSeq,
    turn: 轮次.轮次,
    prompt: 轮次.promptText,
    ...(typeof 轮次.promptMessageId === 'string' ? { promptMessageId: 轮次.promptMessageId } : {}),
    ...(Array.isArray(轮次.replacementSeqs) && 轮次.replacementSeqs.length > 0
      ? { replacementSeqs: [...轮次.replacementSeqs] }
      : {}),
    // 消息指纹与时间指纹是跨重启对账凭据；同一区间的 seq 列表由连续日志保证，
    // 不再重复存 ids/times/targetEventSeqs 三份。
    targetMessageIds: 区间.flatMap((事件) => {
      if (事件.type === 'user/message' && typeof 事件.data?.id === 'string') return [事件.data.id]
      if (事件.type === 'assistant/message' && typeof 事件.data?.message?.id === 'string') return [事件.data.message.id]
      return []
    }),
    targetTimes: 区间.filter((事件) => typeof 事件.time === 'number').map((事件) => 事件.time),
  }
}

/** 改写提问后的标题状态：本次说明、是否已写入标题，以及写入的标题事件 seq。 */
function 标题结果(操作) {
  return {
    ...(操作.titleChange === undefined ? {} : { titleChange: 操作.titleChange }),
    ...(操作.titleSeq === undefined ? {} : { titleSeq: 操作.titleSeq }),
    ...(操作.titleError === undefined ? {} : { titleError: 操作.titleError }),
  }
}

function 轮次结果(操作) {
  const 目标 = 操作.target
  // round 只服务界面定位与编辑预填；消息/时间指纹只用于 journal 对账，不进响应。
  return {
    turn: 目标.turn,
    startSeq: 目标.startSeq,
    endSeq: 目标.endSeq,
    ...(typeof 操作.replacementSeq === 'number' ? { replacementSeq: 操作.replacementSeq } : {}),
    prompt: 目标.prompt,
    ...(typeof 目标.promptMessageId === 'string' ? { promptMessageId: 目标.promptMessageId } : {}),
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

/** 已完成操作的固化结果。删除/编辑保留轮次结果用于同 requestId 幂等重放。 */
function 完成结果(操作) {
  if (['delete-round', 'edit-round', 'edit-from-round'].includes(操作.kind)) return 操作结果(操作, 'done')
  return {
    sessionId: 操作.sessionId,
    requestId: 操作.requestId,
    status: 'done',
    message: 操作.kind === 'move-session' ? '会话已移动。' : '会话已删除。',
  }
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
 * 标题只在引用锚点被本次操作影响时才处理，保证用户自定义标题（messageSeqs 为空）与
 * 后续轮次生成的标题都不被动。整轮改写视作"新的会话第一轮"：新标题使用原生
 * 接受的 `provider` 来源记录新提问。不能写 `fallback`（会让原生自动生成永久跳过），
 * 也不能发明 `session-editor` source.kind（原生读取标题时只接受 fallback/provider/user）。
 *
 * `受影响` 是本次操作会删除/替换的原始序号集合，包含整个轮次区间而不只是当前
 * 可见表面；压缩轮次没有表面 replacement 时也必须能刷新标题。
 */
function 重设标题(会话, 事件列表, 受影响, 文本, 替换事件) {
  const 集合 = new Set(受影响)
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
  // DSH 0.3.0-rc.5 起（0.4.0-rc.2 已复核），离线会话只能经 sessionData 打开成 SessionData 后再准备成
  // 未进入 sessions 的 Session。构造 restore 会话会补一条 session/end-seed，
  // 必须先 flush 落盘，使缓存行记录的 seq 与真实日志末尾一致；prepared 未进入
  // sessions，write 不会再 flush 或发布 Session，只替换派生缓存。
  const 数据 = await 宿主.sessionData.open(会话标识, { mode: 'write' })
  try {
    const 预备 = 宿主.sessions.prepare(数据, { mode: 'restore' })
    await 数据.flush()
    await 宿主.sessionProjectionCache.write(预备)
  } finally {
    await 数据.close()
  }
}

/**
 * 物理重写不保留任何备份：源目录一旦删除即不可恢复，失败时没有任何回滚路径。
 * 这是刻意的取舍——让重写链路的缺陷立刻暴露，而不是被回滚悄悄掩盖。
 * journal 用 sourceRevision / verified / cacheRefreshed 区分崩溃点：
 * rm 前（stat 仍匹配 sourcePath + revision）可安全重试，readback 后只补缓存与收尾；
 * 源已删且候选未校验则整组进入 failed 终态，绝不在下次启动重复试探。
 */
async function 执行重写(宿主, 存储, 操作列表, 原日志, 结果日志) {
  const 会话标识 = 操作列表[0].sessionId
  if (原日志.header?.isSeeded === true) throw new Error('fork 会话不支持物理重写')
  const 文件状态 = await 宿主.sessionPersistence.stat(会话标识)
  const 源目录 = 后端目录(文件状态, 会话标识)
  if (源目录 === undefined) throw new Error('Session 尚未物化，无法重写')
  await 确认写所有权释放(宿主, 会话标识)
  const 分组标识 = randomUUID()
  const 重写记录 = {
    groupId: 分组标识,
    sourcePath: 文件状态.location.path,
    ...(文件状态.revision === undefined ? {} : { sourceRevision: 文件状态.revision }),
  }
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
    // 不再写 sourceRemoved 布尔位：恢复判定直接比较 sourcePath 与 revision。
    // rm 前日志仍是源、revision 相同，可安全重试；rm 后 sourcePath 消失或 revision 变化，
    // 由 stat 唯一判定。少一个可歧义的状态位，就少一种误判。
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

/**
 * 恢复未完成的重写组。返回 undefined 表示可以继续按消息证据收尾；
 * 返回 { 消息, 操作 } 表示源日志已不可读，整组已标记为 failed 终态。
 */
async function 恢复重写(宿主, 存储, 会话标识) {
  const 分组 = new Map()
  for (const 操作 of 存储.list()) {
    // failed/done 是终态，不能再被恢复逻辑重新打开。
    if (操作.sessionId !== 会话标识 || 操作.rewrite === undefined) continue
    if (操作.phase === 'done' || 操作.phase === 'failed') continue
    const 分组标识 = 操作.rewrite.groupId
    if (!分组.has(分组标识)) 分组.set(分组标识, [])
    分组.get(分组标识).push(操作)
  }
  let 不可恢复
  for (const 操作列表 of 分组.values()) {
    const 已确认 = 操作列表.some((操作) => 操作.phase === 'rewrite-durable')
    const 已校验 = 操作列表.some((操作) => 操作.rewrite.verified === true)
    const 证据 = 操作列表[0].rewrite
    if (!已确认 && !已校验) {
      // 只有 sourcePath + revision 仍精确匹配才能认定崩溃发生在 rm 之前并安全重试。
      // rm 开始后源消失或 revision 变化，候选又未经 readback，已经没有任何安全恢复路径。
      const 当前状态 = await 宿主.sessionPersistence.stat(会话标识)
      // 旧 journal 可能没有 sourceRevision：只要源 path 仍在，按未开始删除处理，
      // 重写入口会重新 stat 并写入新 revision。新记录则必须 revision 精确匹配。
      const 源未变化 = 当前状态?.location?.path === 证据.sourcePath
        && (证据.sourceRevision === undefined || 当前状态?.revision === 证据.sourceRevision)
      if (!源未变化) {
        const { groupId: 证据分组, candidatePath: 候选路径 } = 证据
        const 消息 = `会话 ${会话标识} 的物理重写已不可恢复：源日志已删除且无备份，候选未通过校验（group ${证据分组}，候选 ${候选路径 ?? '未记录'}）`
        for (let 下标 = 0; 下标 < 操作列表.length; 下标 += 1) {
          const 历史 = typeof 操作列表[下标].lastError === 'string' && 操作列表[下标].lastError !== ''
            ? `\n原始失败：${操作列表[下标].lastError}`
            : ''
          操作列表[下标] = await 保存阶段(存储, 操作列表[下标], 'failed', {
            lastError: `${消息}${历史}`,
            result: {
              sessionId: 操作列表[下标].sessionId,
              requestId: 操作列表[下标].requestId,
              status: 'failed',
              code: 'rewrite-unrecoverable',
              message: 消息,
            },
          })
        }
        不可恢复 ??= { 消息, 操作: 操作列表[0] }
        continue
      }
    }
    if (已确认 || 已校验) {
      if (!操作列表.every((操作) => 操作.rewrite.cacheRefreshed === true)) {
        // 缓存刷新失败或 crash 不损害已校验日志；用当前完整日志重建后再继续收尾。
        await 刷新投影缓存(宿主, await 读取日志(宿主, 会话标识))
        for (let 下标 = 0; 下标 < 操作列表.length; 下标 += 1) {
          const 操作 = 操作列表[下标]
          操作列表[下标] = await 保存阶段(存储, 操作, 操作.phase, {
            rewrite: { ...操作.rewrite, cacheRefreshed: true },
          })
        }
      }
      // 候选已 readback 校验或整组 durable：磁盘日志就是重写结果，只差把操作记为完成。
      // 不能退回 resumePhase 再交给计划重写判定：重写后的日志若继续增长到旧 replacementSeq，
      // 会被误判成“尚未重写”，旧 target 证据与新内容不符后任务永久 blocked。
      for (let 下标 = 0; 下标 < 操作列表.length; 下标 += 1) {
        操作列表[下标] = await 标记完成(存储, 操作列表[下标])
      }
      continue
    }
    // 源目录未变（rm 前崩溃）才可安全重置；由消息证据决定下一步重试。
    for (const 操作 of 操作列表) {
      await 保存阶段(存储, 操作, 操作.rewrite.resumePhase ?? 'surface-committed', { rewrite: undefined })
    }
  }
  return 不可恢复
}

async function 摘除登记(宿主, 会话标识, 保留工作区) {
  for (const 工作区 of 宿主.workspaceRegistry.list()) {
    if (工作区.id === 保留工作区) continue
    // rc.5 的 sessionIds getter 会按当前 cwd 过滤候选，查不到指向旧工作区的残留登记；
    // detachSession 对未登记会话是无写入的 no-op，因此直接调用而不是先用 getter 判断。
    await 工作区.detachSession(会话标识)
  }
}

/**
 * 完成记录只保留幂等重放与 requestId 冲突判定所需的最小字段：
 * result 固化响应，messageId/text/workspaceId 用于拒绝同一 requestId 的异载荷。
 * target、rewrite、中间 result 等可重算或已消费字段全部裁剪，避免 journal 无界膨胀。
 */
async function 标记完成(存储, 操作, 补丁 = {}) {
  const 完成 = {
    requestId: 操作.requestId,
    sessionId: 操作.sessionId,
    kind: 操作.kind,
    phase: 'done',
    createdAt: 操作.createdAt,
    updatedAt: 当前时间(),
    ...(操作.kind === 'move-session' ? { workspaceId: 操作.workspaceId } : {}),
    // 旧迁移记录可能没有 messageId/text；undefined 不是 lossless JSON，缺字段时直接省略。
    ...(['delete-round', 'edit-round', 'edit-from-round'].includes(操作.kind) && typeof 操作.messageId === 'string'
      ? { messageId: 操作.messageId }
      : {}),
    ...(['edit-round', 'edit-from-round'].includes(操作.kind) && typeof 操作.text === 'string'
      ? { text: 操作.text }
      : {}),
    result: 完成结果(操作),
    ...补丁,
  }
  await 存储.put(完成)
  return 完成
}

function 精简完成结果(结果) {
  if (结果 === null || typeof 结果 !== 'object' || Array.isArray(结果)) return 结果
  if (结果.round === null || typeof 结果.round !== 'object' || Array.isArray(结果.round)) return 结果
  const { ids: _标识, times: _时间, ...轮次 } = 结果.round
  return { ...结果, round: 轮次 }
}

/**
 * 一次性裁剪历史 done 记录：0.3.7 及更早把完整 target、消息/时间指纹和
 * 中间 result 永久留在 journal，数万项数组会随每次读取放大。这里只保留
 * 幂等重放与 requestId 冲突判定所需字段；失败不阻止插件启动。
 */
async function 裁剪历史完成记录(存储) {
  for (const 操作 of 存储.list()) {
    if (操作.phase !== 'done') continue
    const 结果 = 操作.result === undefined ? 完成结果(操作) : 精简完成结果(操作.result)
    const 需要裁剪 = 操作.target !== undefined || 操作.rewrite !== undefined
      || 操作.sourceRevision !== undefined || 操作.replacementMessageId !== undefined
      || 操作.replacementSeq !== undefined || 操作.clientTimeZone !== undefined
      || 操作.lastError !== undefined || 结果 !== 操作.result
    if (!需要裁剪) continue
    const 完成 = {
      requestId: 操作.requestId,
      sessionId: 操作.sessionId,
      kind: 操作.kind,
      phase: 'done',
      createdAt: 操作.createdAt,
      updatedAt: 操作.updatedAt,
      ...(操作.kind === 'move-session' ? { workspaceId: 操作.workspaceId } : {}),
      ...(['delete-round', 'edit-round', 'edit-from-round'].includes(操作.kind) && typeof 操作.messageId === 'string'
        ? { messageId: 操作.messageId }
        : {}),
      ...(['edit-round', 'edit-from-round'].includes(操作.kind) && typeof 操作.text === 'string'
        ? { text: 操作.text }
        : {}),
      result: 结果,
    }
    await 存储.put(完成)
  }
}

/** 把 fork（种子）会话上无法执行的物理重写类操作记为终态，避免每次启动重复失败。 */
async function 终止为失败(存储, 操作列表, 代码, 消息) {
  for (const 操作 of 操作列表) {
    await 保存阶段(存储, 操作, 'failed', {
      lastError: 消息,
      result: { sessionId: 操作.sessionId, requestId: 操作.requestId, status: 'failed', code: 代码, message: 消息 },
    })
  }
}

async function 处理待办(宿主, 存储, 会话标识) {
  const 未完成 = (操作) => 操作.sessionId === 会话标识 && 操作.phase !== 'done' && 操作.phase !== 'failed'
  const 全部未完成 = 存储.list().filter((操作) => 操作.sessionId === 会话标识 && 操作.phase !== 'done')
  const 删除会话 = 全部未完成.find((操作) => 操作.kind === 'delete-session')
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
      // 整会话删除是用户明确终态，覆盖同 Session 的 failed 记录。
      for (const 操作 of 全部未完成) await 标记完成(存储, 操作)
    }
    return
  }
  let 操作列表 = 存储.list().filter(未完成)
  if (操作列表.length === 0) return

  // 恢复也可能 rename/rm 目录，与重写一样只能在冷会话上执行。
  if (宿主.sessions.get(会话标识) !== undefined) return
  const 不可恢复 = await 恢复重写(宿主, 存储, 会话标识)
  if (不可恢复 !== undefined) {
    await 记诊断(宿主, `重写不可恢复 ${会话标识}：${不可恢复.消息}`, {
      op: 不可恢复.操作.kind,
      requestId: 不可恢复.操作.requestId,
      sessionId: 会话标识,
      phase: 'rewrite-started',
      groupId: 不可恢复.操作.rewrite?.groupId,
    })
    return
  }
  操作列表 = 存储.list().filter(未完成)

  let 日志
  const 预备轮次 = 操作列表.filter((操作) => ['delete-round', 'edit-round', 'edit-from-round'].includes(操作.kind) && 操作.phase === 'prepared')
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
    操作列表 = 存储.list().filter(未完成)
  }

  // 等待补发的编辑不在本次重写组内；其它操作若先重编号，会让它的 target/replacementSeq 失效。
  // 整 Session 暂停物理重写和移动，直到该 prompt 被接受。整会话删除已在上方独立处理，不受此限制。
  // 0.3.7 及更早迁移的旧队列记录是没有 text 的 edit-round，本质是删除轮次；
  // 转成 delete-round 收尾，避免永久暂停同 Session。
  const 旧迁移轮次 = 操作列表.filter((操作) => 操作.kind === 'edit-round'
    && (操作.text === undefined || 操作.text === '') && 操作.phase === 'surface-committed')
  if (旧迁移轮次.length > 0) {
    for (const 操作 of 旧迁移轮次) await 保存阶段(存储, 操作, 'surface-committed', { kind: 'delete-round' })
    操作列表 = 存储.list().filter(未完成)
  }
  if (操作列表.some((操作) => ['edit-round', 'edit-from-round'].includes(操作.kind) && 操作.phase === 'surface-committed')) return

  // 编辑只有 prompt 已接受才允许冷收尾；prompt 失败时保留 replacement 与待重试状态，绝不伪装 done。
  const 轮次操作 = 操作列表.filter((操作) => (操作.kind === 'delete-round' && 操作.phase === 'surface-committed')
    || (['delete-round', 'edit-round', 'edit-from-round'].includes(操作.kind) && 操作.phase === 'prompt-accepted'))
  if (轮次操作.length > 0) {
    日志 ??= await 读取日志(宿主, 会话标识)
    if (日志.header?.isSeeded === true) {
      // fork（种子）会话只支持表面替换；物理重写做不到的删除/编辑在此转为终态，
      // 不能每次启动都抛错并让同会话其它待办永远停在队列里。
      const 消息 = 'fork 会话仅支持表面替换，不能物理重写'
      await 记诊断(宿主, `fork 会话跳过物理重写 ${会话标识}：${轮次操作.length} 项轮次操作转为终态`, {
        op: 轮次操作[0].kind,
        requestId: 轮次操作[0].requestId,
        sessionId: 会话标识,
        phase: 轮次操作[0].phase,
      })
      await 终止为失败(存储, 轮次操作, 'rewrite-unsupported-seeded', 消息)
    } else {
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
  }

  操作列表 = 存储.list().filter(未完成)
  // 多个移动按登记顺序全部 drain；后一个目标覆盖前一个，绝不滞留到下次启动。
  for (const 移动 of 操作列表.filter((操作) => 操作.kind === 'move-session')) {
    const 工作区 = 宿主.workspaceRegistry.get(移动.workspaceId)
    if (工作区 === undefined) throw new Error('目标工作区不存在')
    const 日志 = await 读取日志(宿主, 会话标识)
    // DSH 0.4 起工作区不再保存 path，默认环境的主目录才是新会话起始目录。
    const 目标目录 = 宿主.workspaceRegistry.environments.mainDirectory(工作区.defaultEnvironmentId)
    const 移动结果 = 移动重写日志(日志, 目标目录, 工作区.defaultEnvironmentId)
    if (日志.header?.isSeeded === true && (移动结果.需改目录 || 移动结果.需换环境)) {
      await 终止为失败(存储, [移动], 'move-unsupported-seeded', 'fork 会话不支持跨工作区移动')
      continue
    }
    if (移动结果.需改目录 || 移动结果.需换环境) {
      await 执行重写(宿主, 存储, [移动], 日志, 移动结果.日志)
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
        requestId: 请求标识, sessionId: 会话标识, kind: 'delete-round', phase: 'surface-committed',
        target: 目标, replacementSeq: 替换事件.seq, replacementMessageId: 替换事件.data.id,
        commandIds: Array.isArray(条目.命令ID) ? 条目.命令ID : [],
        createdAt: 此刻, updatedAt: 此刻,
      }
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
  const 重试状态 = new Map()
  let 启用 = true

  await 初始化诊断日志(宿主)
  try { await 裁剪历史完成记录(存储) } catch (错误) {
    await 记诊断(宿主, `裁剪历史完成记录失败：${错误文本(错误)}`)
  }

  function 调度(会话标识, 延迟 = 0) {
    if (!启用 || 计时器.has(会话标识)) return
    const 计时句柄 = setTimeout(() => {
      计时器.delete(会话标识)
      void 串行.run(会话标识, () => 处理待办(宿主, 存储, 会话标识)).then(() => {
        重试状态.delete(会话标识)
      }).catch(async (错误) => {
        // 同一失败在一条重试链里只写首条和最终放弃；中间重试不重复膨胀日志。
        const 指纹 = 错误指纹(错误)
        const 之前 = 重试状态.get(会话标识)
        const 新一轮 = 之前 === undefined || 之前.指纹 !== 指纹
        const 次数 = 新一轮 ? 1 : 之前.次数 + 1
        const 待办 = 存储.list().find((项) => 项.sessionId === 会话标识 && 项.phase !== 'done' && 项.phase !== 'failed')
        const 上下文 = {
          sessionId: 会话标识,
          ...(待办 === undefined ? {} : {
            op: 待办.kind,
            requestId: 待办.requestId,
            phase: 待办.phase,
            ...(待办.rewrite?.groupId === undefined ? {} : { groupId: 待办.rewrite.groupId }),
          }),
        }
        if (新一轮) {
          await 记诊断(宿主, `待办处理失败 ${会话标识}：${错误文本(错误)}`, 上下文)
          重试状态.set(会话标识, { 次数, 指纹 })
        } else {
          之前.次数 = 次数
        }
        if (次数 <= 5) {
          调度(会话标识, 2000 * 2 ** (次数 - 1))
        } else {
          await 记诊断(宿主, `待办处理放弃 ${会话标识}：连续 ${次数} 次失败，最后一次：${错误文本(错误)}`, 上下文)
          重试状态.delete(会话标识)
        }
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
        || (['edit-round', 'edit-from-round'].includes(已有.kind) && 已有.text !== String(请求.text ?? ''))
      if (冲突) {
        const 错误 = new Error('requestId 已用于另一项操作或另一份载荷')
        错误.code = 'request-conflict'
        throw 错误
      }
      return 已有
    }
    const 事件列表 = await 读取事件(宿主, 请求.sessionId)
    const 轮次 = 解析目标轮次(事件列表, { messageId: 请求.messageId })
    if (轮次 === undefined) {
      const 错误 = new Error('找不到这条消息所属的轮次')
      错误.code = 'round-not-found'
      throw 错误
    }
    验证轮次已结束(轮次)
    const 此刻 = 当前时间()
    const 操作 = {
      requestId: 请求.requestId,
      sessionId: 请求.sessionId,
      kind: 请求.op,
      phase: 'prepared',
      target: 目标证据(轮次, 事件列表, 请求.op === 'edit-from-round'),
      replacementMessageId: `session-editor-${请求.requestId}`,
      messageId: 请求.messageId,
      ...(['edit-round', 'edit-from-round'].includes(请求.op) ? {
        text: String(请求.text ?? ''),
        ...(请求.clientTimeZone === undefined ? {} : { clientTimeZone: 请求.clientTimeZone }),
      } : {}),
      createdAt: 此刻,
      updatedAt: 此刻,
    }
    await 存储.put(操作)
    return 操作
  }

  async function 处理轮次(请求) {
    let 操作 = await 读取或创建轮次操作(请求)
    if (操作.phase === 'done') return 成功(操作.result)
    if (操作.phase === 'failed') {
      return 失败(操作.result?.code ?? 'rewrite-unrecoverable', 操作.result?.message ?? 操作.lastError ?? '物理重写已不可恢复', 操作.result)
    }
    if (['edit-round', 'edit-from-round'].includes(操作.kind) && String(操作.text ?? '').trim() === '') return 失败('empty-prompt', '新提问不能为空')
    if (操作.kind === 'edit-from-round' && 操作.phase === 'prepared') {
      const 代理 = 宿主.agents.get(操作.sessionId)
      // 截断必须同时取消后续待执行输入；目标轮已结束不代表更晚的轮次也已停止。
      if (代理?.status === 'running') {
        const 错误 = new Error('目标轮之后仍有正在执行的工作；请先停止生成，再从历史轮次重新提问')
        错误.code = 'turn-active'
        throw 错误
      }
      if (typeof 代理?.inbox?.clear !== 'function') throw new Error('当前 Agent 尚不支持清理后续输入队列')
    }
    if (['rewrite-started', 'rewrite-durable'].includes(操作.phase)) {
      if (宿主.sessions.get(请求.sessionId) === undefined) await 处理待办(宿主, 存储, 请求.sessionId)
      操作 = 存储.get(操作.requestId)
      if (操作.phase === 'done') return 成功(操作.result)
      if (操作.phase === 'failed') {
        return 失败(操作.result?.code ?? 'rewrite-unrecoverable', 操作.result?.message ?? 操作.lastError ?? '物理重写已不可恢复', 操作.result)
      }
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
    // 旧版迁移记录没有 text，replacement 消失说明旧重写已完成，直接收尾而不是发空提问。
    const 仅补发 = 替换事件 === undefined && ['edit-round', 'edit-from-round'].includes(操作.kind)
      && 操作.phase === 'surface-committed' && typeof 操作.text === 'string' && 操作.text !== ''
    if (替换事件 === undefined && 操作.phase !== 'prepared' && !仅补发) {
      操作 = await 标记完成(存储, 操作)
      return 成功(操作.result)
    }
    if (替换事件 === undefined && !仅补发) {
      // 遮蔽必须按表面索引区间取连续节点：更早轮次的 replacement 会排在前面却
      // 带着更大的 seq，按数值过滤会选错边界并把无关节点卷进 replace 区间。
      const 遮蔽 = 计算遮蔽表面(事件列表, 操作.target)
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
      }
      const 编辑可见 = 操作.kind === 'edit-round' && !延迟物理
      const 模板 = 事件列表.find((事件) => 事件.type === 'user/message')
      const 消息 = 构造消息(模板?.data, 编辑可见 ? 操作.text : 已删除文案, 操作.replacementMessageId)
      消息.source = {
        kind: 'user',
        sessionEditor: { ...元数据, ...(编辑可见 ? {} : { tombstone: true }) },
      }
      // 原生 replace 必须留下一个 replacement。删除墓碑使用非空说明：空 user 会原样进入
      // pi-ai 等请求投影，部分接口因此拒绝请求；界面仍隐藏墓碑，冷物理重写再删除节点本身。
      // 新截断编辑只由随后的原生 prompt 提供可见文本，不能在原位置再复制一份。
      // 在写入隐藏标记的同一 flush 前持久取消旧 next-step/next-turn 队列。
      if (操作.kind === 'edit-from-round') 宿主.agents.get(操作.sessionId).inbox.clear()
      替换事件 = 会话.append('user/message', 消息, 表面选项)
      // 轮次区间与已有 replacement 链都属于本次改写影响面；压缩轮次即使没有
      // 可见表面，也要用编辑文本刷新标题，而不是保留旧标题或回落成未命名。
      const 受影响 = new Set(遮蔽)
      for (let 序号 = 操作.target.startSeq; 序号 <= 操作.target.endSeq; 序号 += 1) 受影响.add(序号)
      for (const 序号 of 操作.target.replacementSeqs ?? []) 受影响.add(序号)
      if (typeof 操作.replacementSeq === 'number') 受影响.add(操作.replacementSeq)
      标题 = ['edit-round', 'edit-from-round'].includes(操作.kind)
        ? 重设标题(会话, 事件列表, 受影响, 操作.text, 替换事件)
        : { change: 'none' }
      if (标题.error !== undefined) {
        await 记诊断(宿主, `标题未重新生成 ${操作.requestId}：${标题.error}`, {
          op: 操作.kind, requestId: 操作.requestId, sessionId: 操作.sessionId, phase: 'surface-committed',
        })
      }
      if (await 宿主.sessions.flush(会话) === false) throw new Error('没有持久化监听器确认本次删除标记')
      操作 = await 保存阶段(存储, 操作, 'surface-committed', {
        replacementSeq: 替换事件.seq,
        ...(延迟物理 ? { deferred: true } : {}),
        titleChange: 标题.change,
        titleSeq: 标题.seq,
        titleError: 标题.error,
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

    if (['edit-round', 'edit-from-round'].includes(操作.kind) && 操作.phase !== 'prompt-accepted') {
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
    // 中间阶段只把结果交给本次响应；done 才固化 result 供跨重启幂等重放。
    const 状态文本 = ['edit-round', 'edit-from-round'].includes(操作.kind) ? 'prompt-accepted' : 'surface-committed'
    调度(操作.sessionId)
    return 成功(操作结果(操作, 状态文本))
  }

  async function 处理会话操作(请求) {
    let 操作 = 存储.get(请求.requestId)
    if (操作 !== undefined) {
      if (操作.sessionId !== 请求.sessionId || 操作.kind !== 请求.op
        || (操作.kind === 'move-session' && 操作.workspaceId !== String(请求.workspaceId ?? ''))) {
        return 失败('request-conflict', 'requestId 已用于另一项操作或另一份载荷')
      }
      if (操作.phase === 'done') return 成功(操作.result)
      // 整会话删除是用户明确终态，可以覆盖 failed；移动则已无源日志可迁移。
      if (操作.phase === 'failed' && 操作.kind === 'move-session') {
        return 失败(操作.result?.code ?? 'rewrite-unrecoverable', 操作.result?.message ?? 操作.lastError ?? '物理重写已不可恢复', 操作.result)
      }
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
      catch (错误) {
        await 记诊断(宿主, `归档停止失败 ${操作.sessionId}：${错误文本(错误)}`, {
          op: 操作.kind, requestId: 操作.requestId, sessionId: 操作.sessionId, phase: 操作.phase,
        })
      }
      await 摘除登记(宿主, 操作.sessionId)
      操作 = await 保存阶段(存储, 操作, 'detached')
    }
    if (宿主.sessions.get(操作.sessionId) === undefined) await 处理待办(宿主, 存储, 操作.sessionId)
    else 调度(操作.sessionId)
    操作 = 存储.get(操作.requestId)
    if (操作.phase === 'done') return 成功(操作.result ?? { status: 'done', message: '操作已完成。' })
    if (操作.phase === 'failed') {
      return 失败(操作.result?.code ?? 'rewrite-unrecoverable', 操作.result?.message ?? 操作.lastError ?? '物理重写已不可恢复', 操作.result)
    }
    // queued 只是本次响应，不写回 journal；阶段仍以 detached/prepared 为准。
    const 消息 = 操作.kind === 'move-session'
      ? '移动已登记；该会话写句柄释放后完成迁移。'
      : '会话已从工作区移除；写句柄释放后将物理删除日志。'
    return 成功({ status: 'queued', message: 消息 })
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
            case 'edit-from-round':
              return await 处理轮次(请求)
            case 'delete-session':
            case 'move-session':
              return await 处理会话操作(请求)
            default:
              return 失败('unknown-operation', `未知操作 "${请求.op}"`)
          }
        })
      } catch (错误) {
        // 业务拒绝不写文本日志；真正的内部/环境故障才需要人工排查。
        if (!业务拒绝码.has(错误?.code)) {
          await 记诊断(宿主, `操作失败 ${请求?.op ?? '(未知)'}：${错误文本(错误)}`, {
            op: typeof 请求?.op === 'string' ? 请求.op : undefined,
            requestId: typeof 请求?.requestId === 'string' ? 请求.requestId : undefined,
            sessionId: typeof 请求?.sessionId === 'string' ? 请求.sessionId : undefined,
            code: typeof 错误?.code === 'string' ? 错误.code : undefined,
          })
        }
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
  const 会话标识集 = new Set(存储.list()
    .filter((操作) => 操作.phase !== 'done' && 操作.phase !== 'failed')
    .map((操作) => 操作.sessionId))
  for (const 会话标识 of 会话标识集) 调度(会话标识)
}
