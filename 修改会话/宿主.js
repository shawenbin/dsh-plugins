/**
 * 「对话编辑」插件的 Host 半。
 *
 * 两件事，各自一条实现：
 *
 * - 删除某一轮：用一条 `user/message` 替换记录（`surfaceOp: replace`，与压缩功能同一机制）
 *   把该轮从模型可见表面上遮蔽，立即生效且落盘。原始记录随后在该会话不再处于
 *   Host 活动状态时从会话日志里物理删除（活动会话持有写句柄，不能在其下方重写日志）。
 * - 删除整个会话：删除会话目录，同样推迟到「不再活动」的时刻。
 *
 * 重写路径不碰任何 zstd 字节：用 `sessionPersistence.create()` 重建日志，再把存活事件
 * 作为一批连续重编号后追加，因此磁盘格式始终是持久化层自己写出的格式。
 * @module dsh-session-editor
 */
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

export const name = 'session-editor'
export const inject = ['commands', 'sessionPersistence', 'workspaceRegistry', 'sessions']

/** 占据模型可见表面上某个节点的事件类型。 */
const 表面事件类型 = new Set([
  'system/message',
  'developer/message',
  'user/message',
  'assistant/message',
  'tool/result',
])

/** 代替被删除那一轮、给模型看的文案。 */
const 已删除文案 = '（这一轮对话已被用户删除，不要再引用它。）'

const 家目录 = process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh')
const 会话根目录 = path.join(家目录, 'sessions')
const 状态目录 = path.join(家目录, 'storages', 'session-editor')
const 队列路径 = path.join(状态目录, 'queue.json')

/** 正在重写的会话，避免两次触发交叉执行。 */
const 正在处理 = new Set()

/** 落盘的待办队列，形如 `{ [会话ID]: { 轮次: number[], 命令ID: string[], 全部删除?: true, 移入工作区?: string } }`。 */
let 队列

async function 载入队列() {
  if (队列 !== undefined) return 队列
  try {
    const 文本 = await fs.readFile(队列路径, 'utf8')
    const 解析结果 = JSON.parse(文本)
    队列 = 解析结果 !== null && typeof 解析结果 === 'object' ? 解析结果 : {}
  } catch {
    队列 = {}
  }
  return 队列
}

async function 保存队列() {
  await fs.mkdir(状态目录, { recursive: true })
  await fs.writeFile(队列路径, JSON.stringify(队列 ?? {}, null, 2), 'utf8')
}

async function 登记任务(会话ID, 补丁) {
  await 载入队列()
  const 条目 = 队列[会话ID] ?? { 轮次: [], 命令ID: [] }
  if (补丁.全部删除 === true) 条目.全部删除 = true
  if (补丁.移入工作区 !== undefined) 条目.移入工作区 = 补丁.移入工作区
  if (补丁.轮次 !== undefined && !条目.轮次.includes(补丁.轮次)) 条目.轮次.push(补丁.轮次)
  if (补丁.命令ID !== undefined) 条目.命令ID.push(补丁.命令ID)
  队列[会话ID] = 条目
  await 保存队列()
}

async function 注销任务(会话ID) {
  await 载入队列()
  if (队列[会话ID] === undefined) return
  delete 队列[会话ID]
  await 保存队列()
}

/** 不重新推导 projectKey，直接找出某个会话的存储目录。 */
async function 查找会话目录(会话ID) {
  let 项目列表
  try {
    项目列表 = await fs.readdir(会话根目录)
  } catch {
    return undefined
  }
  for (const 项目 of 项目列表) {
    const 候选 = path.join(会话根目录, 项目, 会话ID)
    try {
      const 信息 = await fs.stat(候选)
      if (信息.isDirectory()) return 候选
    } catch {
      // 不在这个 projectKey 下。
    }
  }
  return undefined
}

/**
 * 立刻删除会话的磁盘痕迹：目录（含 zstd 日志）与投影缓存。
 * Windows 的写租约是命名内核信号量而非文件句柄，因此目录可以直接删除，
 * 不必等会话从内存中退出。
 * @returns 'deleted' | 'absent' | 'failed'
 */
async function 删除磁盘痕迹(ctx, 会话ID) {
  const 目录 = await 查找会话目录(会话ID)
  const 缓存 = path.join(家目录, 'storages', 'session_projcache', 'sessions', `${会话ID}.json`)
  if (目录 === undefined) {
    try {
      await fs.rm(缓存, { force: true })
    } catch {
      // 缓存不存在或不可删，不影响会话目录状态。
    }
    return 'absent'
  }
  try {
    await fs.rm(目录, { recursive: true, force: true })
  } catch (错误) {
    await 记日志(ctx, `删除目录失败 ${会话ID}：${错误?.message ?? 错误}`)
    return 'failed'
  }
  try {
    await fs.rm(缓存, { force: true })
  } catch {
    // 缓存删除失败不阻塞会话删除。
  }
  return 'deleted'
}

/** 通过持久化层读取磁盘日志（不碰 zstd 字节）。 */
async function 读取日志(ctx, 会话ID) {
  const 句柄 = await ctx.sessionPersistence.open(会话ID, 'read')
  try {
    const 结果 = await 句柄.read(0)
    return {
      header: 句柄.header,
      inheritedEventCount: 句柄.inheritedEventCount,
      events: [...结果.events],
    }
  } finally {
    await 句柄.close()
  }
}

/** 把表面历史折叠成模型看到的节点序列。 */
function 折叠表面(事件列表) {
  const 节点 = []
  for (const 事件 of 事件列表) {
    if (!表面事件类型.has(事件.type)) continue
    const 操作 = 事件.surfaceOp ?? 'append'
    if (操作 === 'append') {
      节点.push(事件.seq)
      continue
    }
    const 起 = 节点.indexOf(操作.startSeq)
    const 止 = 节点.indexOf(操作.endSeq)
    if (起 === -1 || 止 === -1) {
      节点.push(事件.seq)
      continue
    }
    节点.splice(起, 止 - 起 + 1, 事件.seq)
  }
  return 节点
}

/**
 * 把某一轮解析成它在日志里的 seq 区间：从开启它的用户消息，到该轮的 `turn/end`。
 * @param 事件列表 - 按 seq 排好的磁盘事件。
 * @param 轮次 - 客户端显示的第几轮。
 * @returns 区间与原始提问文本；该轮不存在时返回 undefined。
 */
function 定位轮次(事件列表, 轮次) {
  const 开始下标 = 事件列表.findIndex((事件) => 事件.type === 'turn/start' && 事件.data?.turn === 轮次)
  if (开始下标 < 0) return undefined
  let 结束下标 = -1
  for (let 下标 = 事件列表.length - 1; 下标 > 开始下标; 下标 -= 1) {
    if (事件列表[下标].type === 'turn/end' && 事件列表[下标].data?.turn === 轮次) {
      结束下标 = 下标
      break
    }
  }
  let 提问下标 = -1
  const 搜索止 = 结束下标 === -1 ? 事件列表.length - 1 : 结束下标
  // 当前格式里用户消息落在 turn/start **之后**（step/start 之后），先向轮内找。
  for (let 下标 = 开始下标; 下标 <= 搜索止; 下标 += 1) {
    const 事件 = 事件列表[下标]
    if (事件.type === 'user/message' && (事件.surfaceOp ?? 'append') === 'append') {
      提问下标 = 下标
      break
    }
  }
  // 兼容旧格式：用户消息在 turn/start 之前。
  if (提问下标 === -1) {
    for (let 下标 = 开始下标 - 1; 下标 >= 0; 下标 -= 1) {
      const 事件 = 事件列表[下标]
      if (事件.type === 'turn/end') break
      if (事件.type === 'user/message' && (事件.surfaceOp ?? 'append') === 'append') {
        提问下标 = 下标
        break
      }
    }
  }
  // 区间始终从 turn/start（或更早的旧格式提问）开始，保证过程/工具事件也落在删除区间内。
  const 起 = 提问下标 === -1 ? 开始下标 : Math.min(开始下标, 提问下标)
  const 止 = 结束下标 === -1 ? 事件列表.length - 1 : 结束下标
  const 提问事件 = 提问下标 === -1 ? undefined : 事件列表[提问下标]
  return {
    轮次,
    startSeq: 事件列表[起].seq,
    endSeq: 事件列表[止].seq,
    promptText: 取出文本(提问事件?.data),
  }
}

/**
 * 用户消息的 seq 定位到它所属的轮次。界面上的按钮挂在用户消息上，
 * 因此只带 seq；区间起点取这条用户消息本身，避免漏删它。
 * @param 事件列表 - 按 seq 排好的磁盘事件。
 * @param 序号 - 用户消息事件的 seq。
 * @returns 轮次、区间与提问文本；找不到所属轮次时返回 undefined。
 */
function 按序号取轮次(事件列表, 序号) {
  const 命中下标 = 事件列表.findIndex((事件) => 事件.seq === 序号)
  if (命中下标 < 0) return undefined
  let 开始下标 = -1
  for (let 下标 = 命中下标; 下标 >= 0; 下标 -= 1) {
    if (事件列表[下标].type === 'turn/start') {
      开始下标 = 下标
      break
    }
  }
  if (开始下标 < 0) 开始下标 = 事件列表.findIndex((事件) => 事件.type === 'turn/start')
  if (开始下标 < 0) return undefined
  const 这一轮 = 定位轮次(事件列表, 事件列表[开始下标].data?.turn)
  if (这一轮 === undefined) return undefined
  return {
    ...这一轮,
    startSeq: Math.min(这一轮.startSeq, 序号),
    promptText: 取出文本(事件列表[命中下标].data),
  }
}

/**
 * 助手消息的消息标识定位到它所属的轮次。图标行挂在回答上，只带 messageId。
 * @param 事件列表 - 按 seq 排好的磁盘事件。
 * @param 消息标识 - 助手消息的 id。
 * @returns 轮次、区间与提问文本；找不到时返回 undefined。
 */
function 按消息取轮次(事件列表, 消息标识) {
  const 命中 = 事件列表.find((事件) => 事件.data?.message?.id === 消息标识)
  if (命中 === undefined) return undefined
  const 轮次 = 命中.data?.turn
  if (typeof 轮次 !== 'number') return undefined
  return 定位轮次(事件列表, 轮次)
}

/** 从落盘的消息载荷里取出纯文本。 */
function 取出文本(数据) {
  const 消息 = 数据?.message ?? 数据
  const 内容 = 消息?.content
  if (!Array.isArray(内容)) return ''
  return 内容
    .filter((块) => 块?.type === 'text' && typeof 块.text === 'string')
    .map((块) => 块.text)
    .join('\n')
}

/** 按日志里消息的形状构造一条用户消息载荷。 */
function 构造消息(模板, 文本, 标识) {
  const 内容 = [{ type: 'text', text: 文本 }]
  if (模板 !== undefined && 模板 !== null && typeof 模板 === 'object' && 模板.message !== undefined) {
    return { ...模板, message: { ...模板.message, id: 标识, content: 内容 } }
  }
  const 基底 = 模板 !== null && typeof 模板 === 'object' ? 模板 : {}
  return { ...基底, id: 标识, role: 'user', content: 内容 }
}

/** 按消息标识解析这一轮的区间；也返回该轮内的全部消息标识与事件时间戳。 */
function 解析目标轮次(事件列表, 目标) {
  const 这一轮 = 目标.messageId !== undefined
    ? 按消息取轮次(事件列表, 目标.messageId)
    : (目标.seq === undefined ? 定位轮次(事件列表, 目标.turn) : 按序号取轮次(事件列表, 目标.seq))
  if (这一轮 === undefined) return undefined
  // 收集该轮里所有消息标识与事件时间戳：客户端据此把这一轮的全部聊天节点
  // （问题、回答、工具调用/结果、过程状态、完成用时等）一起隐藏。
  const 消息ID = []
  const 事件时间 = []
  for (const 事件 of 事件列表) {
    if (事件.seq < 这一轮.startSeq || 事件.seq > 这一轮.endSeq) continue
    if (typeof 事件.time === 'number') 事件时间.push(事件.time)
    const 用户标识 = 事件.type === 'user/message' ? 事件.data?.id : undefined
    if (typeof 用户标识 === 'string') 消息ID.push(用户标识)
    const 助手标识 = 事件.type === 'assistant/message' ? 事件.data?.message?.id : undefined
    if (typeof 助手标识 === 'string') 消息ID.push(助手标识)
  }
  return { ...这一轮, 消息ID, 事件时间 }
}

/** 只读取某一轮的原文（编辑面板预填用），不产生任何记录。 */
async function 读取轮次信息(ctx, 会话ID, 目标) {
  const { events } = await 读取日志(ctx, 会话ID)
  if (目标.messageId === undefined && 目标.seq === undefined && 目标.turn === undefined) {
    throw new Error('缺少轮次标识')
  }
  const 这一轮 = 解析目标轮次(events, 目标)
  if (这一轮 === undefined) throw new Error('找不到这条消息所属的轮次')
  return { turn: 这一轮.轮次, prompt: 这一轮.promptText, ids: 这一轮.消息ID, times: 这一轮.事件时间 }
}

/**
 * 在模型表面上整轮遮蔽（删除或改写共用），并登记它的物理清除。
 * 替换事件只覆盖表面节点；同一轮的工具调用、步骤与完成状态由返回的
 * 时间戳交给客户端隐藏，并在会话释放时随删除区间一起从磁盘清除。
 */
async function 替换轮次(ctx, 会话, 会话ID, 目标, 文本, 命令ID) {
  const { events } = await 读取日志(ctx, 会话ID)
  const 这一轮 = 解析目标轮次(events, 目标)
  if (这一轮 === undefined) throw new Error(`找不到这条消息所属的轮次`)
  const 节点 = 折叠表面(events)
  const 被遮蔽 = 节点.filter((seq) => seq >= 这一轮.startSeq && seq <= 这一轮.endSeq)
  if (被遮蔽.length === 0) throw new Error(`第 ${这一轮.轮次} 轮在当前可见上下文中没有可替换的消息`)
  const 模板 = events.find((事件) => 事件.type === 'user/message')
  会话.append('user/message', 构造消息(模板?.data, 文本, `session-editor-${randomUUID()}`), {
    surfaceOp: { op: 'replace', startSeq: 被遮蔽[0], endSeq: 被遮蔽[被遮蔽.length - 1] },
    sourceEventSeqs: 被遮蔽,
  })
  try {
    if (typeof ctx.sessions?.flush === 'function') await ctx.sessions.flush(会话)
  } catch {
    // 屏障不可用时，交由常规 drain 检查点落盘。
  }
  await 登记任务(会话ID, { 轮次: 这一轮.轮次, 命令ID })
  // 这一轮的提问事件就是区间起点（旧格式里可能早于 turn/start）。
  const 提问事件 = events.find((事件) => 事件.seq === 这一轮.startSeq)
  return {
    turn: 这一轮.轮次,
    messageId: typeof 提问事件?.data?.id === 'string' ? 提问事件.data.id : undefined,
    startSeq: 这一轮.startSeq,
    endSeq: 这一轮.endSeq,
    promptText: 这一轮.promptText,
    被删消息ID: 这一轮.消息ID,
    被删事件时间: 这一轮.事件时间,
  }
}

/** 某个存活事件是否指向被删掉的 seq。 */
function 引用了被删事件(事件, 被删集合) {
  if (Array.isArray(事件.sourceEventSeqs) && 事件.sourceEventSeqs.some((seq) => 被删集合.has(seq))) return true
  const 操作 = 事件.surfaceOp
  if (操作 !== undefined && 操作 !== 'append' && (被删集合.has(操作.startSeq) || 被删集合.has(操作.endSeq))) return true
  const 数据 = 事件.data
  if (数据 === null || typeof 数据 !== 'object') return false
  if (typeof 数据.sourceEventSeq === 'number' && 被删集合.has(数据.sourceEventSeq)) return true
  if (Array.isArray(数据.messageSeqs) && 数据.messageSeqs.some((seq) => 被删集合.has(seq))) return true
  if (Array.isArray(数据.shadowedSeqs) && 数据.shadowedSeqs.some((seq) => 被删集合.has(seq))) return true
  if (数据.shadowedRange !== undefined) {
    if (被删集合.has(数据.shadowedRange.start) || 被删集合.has(数据.shadowedRange.end)) return true
  }
  return false
}

/** 某个存活事件的数据里是否还带着已被删除的消息标识。 */
function 含被删消息(事件, 被删消息) {
  if (被删消息.size === 0) return false
  const 文本 = JSON.stringify(事件.data ?? {})
  for (const 标识 of 被删消息) {
    if (文本.includes(标识)) return true
  }
  return false
}

/** 把一个事件改写成压缩后的序号空间。 */
function 重编号(事件, 映射) {
  const 结果 = { ...事件, seq: 映射.get(事件.seq) }
  const 操作 = 事件.surfaceOp
  if (操作 !== undefined && 操作 !== 'append') {
    结果.surfaceOp = { op: 'replace', startSeq: 映射.get(操作.startSeq), endSeq: 映射.get(操作.endSeq) }
  }
  if (Array.isArray(事件.sourceEventSeqs)) {
    结果.sourceEventSeqs = 事件.sourceEventSeqs.map((seq) => 映射.get(seq))
  }
  if (事件.data !== null && typeof 事件.data === 'object') {
    if (Array.isArray(事件.data.shadowedSeqs)) {
      结果.data = { ...事件.data, shadowedSeqs: 事件.data.shadowedSeqs.map((seq) => 映射.get(seq)) }
    }
    if (事件.data.shadowedRange !== undefined) {
      const 区间 = 事件.data.shadowedRange
      结果.data = { ...(结果.data ?? 事件.data), shadowedRange: { start: 映射.get(区间.start), end: 映射.get(区间.end) } }
    }
    if (事件.data.sourceEventSeq !== undefined) {
      结果.data = { ...(结果.data ?? 事件.data), sourceEventSeq: 映射.get(事件.data.sourceEventSeq) }
    }
  }
  return 结果
}

/**
 * 把事件里的轮次号改为删除后连续的新编号。
 * @param 事件 - 存活事件。
 * @param 映射轮次 - 轮次号变换；未提供时原样返回。
 */
function 调整轮次(事件, 映射轮次) {
  if (映射轮次 === undefined) return 事件
  const 数据 = 事件.data
  if (数据 === null || typeof 数据 !== 'object' || typeof 数据.turn !== 'number') return 事件
  const 新轮次 = 映射轮次(数据.turn)
  if (新轮次 === 数据.turn) return 事件
  return { ...事件, data: { ...数据, turn: 新轮次 } }
}

/**
 * 从一份磁盘日志里删掉已登记的轮次，并通过持久化层重建这份日志。
 * @param 会话ID - 要重写的会话。
 * @param 持久化 - `ctx.sessionPersistence`。
 * @param 日志 - 读到的完整日志。
 * @param 被删集合 - 要丢弃的 seq 集合。
 * @param 映射轮次 - 删除后重排轮次号；省略表示不重排。
 * @returns 重写后剩下的事件条数。
 */
async function 重写日志(会话ID, 持久化, 日志, 被删集合, 映射轮次) {
  const 存活 = 日志.events
    .filter((事件) => !被删集合.has(事件.seq))
    .map((事件) => 调整轮次(事件, 映射轮次))
  const 映射 = new Map()
  存活.forEach((事件, 下标) => 映射.set(事件.seq, 下标))
  const 批次 = 存活.map((事件) => 重编号(事件, 映射))
  const 目录 = await 查找会话目录(会话ID)
  const 备份 = 目录 === undefined ? undefined : `${目录}.session-editor-backup`
  if (目录 !== undefined) {
    await fs.rm(备份, { recursive: true, force: true })
    await fs.rename(目录, 备份)
  }
  try {
    const 句柄 = await 持久化.create(日志.header, { inheritedEventCount: 0 })
    try {
      if (批次.length > 0) await 句柄.append(批次)
      await 句柄.flush()
    } finally {
      await 句柄.close()
    }
  } catch (错误) {
    if (备份 !== undefined) {
      await fs.rm(目录, { recursive: true, force: true })
      await fs.rename(备份, 目录)
    }
    throw 错误
  }
  if (备份 !== undefined) await fs.rm(备份, { recursive: true, force: true })
  return 批次.length
}

/**
 * 把一个会话登记到目标工作区：先改会话头里的 cwd（工作区成员资格由它校验），
 * 再从原工作区摘除、挂到目标工作区。会话事件本身一条都不动。
 * @param ctx - Host 上下文。
 * @param 会话ID - 要移动的会话。
 * @param 工作区ID - 目标工作区。
 */
async function 移动会话到工作区(ctx, 会话ID, 工作区ID) {
  const 注册表 = ctx.workspaceRegistry
  if (注册表 === undefined) throw new Error('当前部署没有工作区注册表')
  const 目标工作区 = 注册表.get(工作区ID)
  if (目标工作区 === undefined) throw new Error('目标工作区不存在')
  const 新路径 = 目标工作区.path
  if (typeof 新路径 !== 'string' || 新路径 === '') throw new Error('目标工作区没有可用目录')
  let 原工作区
  for (const 工作区 of 注册表.list()) {
    if ((工作区.sessionIds ?? []).includes(会话ID)) {
      原工作区 = 工作区
      break
    }
  }
  const 日志 = await 读取日志(ctx, 会话ID)
  if (日志.header?.isSeeded === true) throw new Error('fork 出来的会话暂不支持移动')
  if (日志.header?.cwd !== 新路径) {
    const 新头 = { ...日志.header, cwd: 新路径 }
    await 重写日志(会话ID, ctx.sessionPersistence, { ...日志, header: 新头 }, new Set())
  }
  if (原工作区 !== undefined && 原工作区.id !== 工作区ID) await 原工作区.detachSession(会话ID)
  await 目标工作区.attachSession(会话ID)
}

/** 把一个会话从它所属的工作区账本里摘除，让它立刻从侧栏消失。 */
async function 摘除登记(ctx, 会话ID) {
  for (const 工作区 of ctx.workspaceRegistry.list()) {
    if ((工作区.sessionIds ?? []).includes(会话ID)) {
      await 工作区.detachSession(会话ID)
      await 记日志(ctx, `已从工作区 ${工作区.id} 摘除 ${会话ID}`)
    }
  }
}

/** 会话安全可写的时刻，执行该会话排队中的全部操作。 */
async function 执行清理(ctx, 会话ID) {
  if (正在处理.has(会话ID)) return
  正在处理.add(会话ID)
  try {
    await 载入队列()
    const 条目 = 队列[会话ID]
    if (条目 === undefined) return
    if (条目.全部删除 === true) {
      // 侧栏列表来自工作区账本，所以先摘除登记：这一步不依赖会话是否还活着。
      await 摘除登记(ctx, 会话ID)
      // 磁盘删除不再等待会话从内存退出：Windows 的写租约是命名内核信号量，
      // 不是文件句柄，目录可以直接删除；删不掉的残留继续留在队列里重试。
      const 结果 = await 删除磁盘痕迹(ctx, 会话ID)
      await 记日志(ctx, `删除会话 ${会话ID}：磁盘痕迹=${结果}`)
      if (结果 === 'failed') return
      await 注销任务(会话ID)
      await 记日志(ctx, `删除完成 ${会话ID}`)
      return
    }
    if (ctx.sessions.get(会话ID) !== undefined) {
      await 记日志(ctx, `跳过 ${会话ID}：会话仍在内存中`)
      return
    }
    if (typeof ctx.sessionPersistence?.create !== 'function') return
    if (条目.移入工作区 !== undefined) {
      await 移动会话到工作区(ctx, 会话ID, 条目.移入工作区)
      await 注销任务(会话ID)
      return
    }
    const 日志 = await 读取日志(ctx, 会话ID)
    if (日志.header?.isSeeded === true) throw new Error('fork 出来的会话日志不做重写')
    const 被删集合 = new Set()
    const 被删轮次 = new Set()
    for (const 轮次 of 条目.轮次 ?? []) {
      const 这一轮 = 定位轮次(日志.events, 轮次)
      if (这一轮 === undefined) continue
      被删轮次.add(这一轮.轮次)
      for (const 事件 of 日志.events) {
        if (事件.seq >= 这一轮.startSeq && 事件.seq <= 这一轮.endSeq) 被删集合.add(事件.seq)
      }
    }
    for (const 事件 of 日志.events) {
      if (事件.type !== 'command/run' && 事件.type !== 'command/done') continue
      if ((条目.命令ID ?? []).includes(事件.data?.commandId)) 被删集合.add(事件.seq)
    }
    // 被删轮次里出现过的消息标识（UUID）。inbox 插入事件按标识引用这些消息，
    // 不按 seq，所以必须再按标识收敛一次，否则“删除”会残留待发消息。
    const 被删消息 = new Set()
    for (const 事件 of 日志.events) {
      if (!被删集合.has(事件.seq)) continue
      const 标识 = 事件.data?.message?.id ?? 事件.data?.id
      if (typeof 标识 === 'string') 被删消息.add(标识)
    }
    for (const 轮次 of 条目.轮次 ?? []) {
      const 这一轮 = 定位轮次(日志.events, 轮次)
      if (这一轮 === undefined) continue
      for (const 事件 of 日志.events) {
        if (事件.seq < 这一轮.startSeq || 事件.seq > 这一轮.endSeq) continue
        const 标识 = 事件.data?.message?.id ?? 事件.data?.id
        if (typeof 标识 === 'string') 被删消息.add(标识)
      }
    }
    // 固定点收敛：任何仍存活、却引用了被删区间或提及被删消息的事件（例如本插件
    // 自己写入的替换记录、inbox 插入记录）也必须一起删，否则重建后的日志会留下
    // 悬空引用或幽灵待发消息。
    let 还有引用 = true
    while (还有引用) {
      还有引用 = false
      for (const 事件 of 日志.events) {
        if (被删集合.has(事件.seq)) continue
        if (引用了被删事件(事件, 被删集合) || 含被删消息(事件, 被删消息)) {
          被删集合.add(事件.seq)
          还有引用 = true
        }
      }
    }
    if (被删集合.size === 0) {
      await 注销任务(会话ID)
      return
    }
    const 有引用 = 日志.events.some((事件) => !被删集合.has(事件.seq) && 引用了被删事件(事件, 被删集合))
    if (有引用) throw new Error('仍有存活记录引用被删区间')
    const 映射轮次 = 被删轮次.size === 0
      ? undefined
      : (轮次) => 轮次 - [...被删轮次].filter((删) => 删 < 轮次).length
    await 重写日志(会话ID, ctx.sessionPersistence, 日志, 被删集合, 映射轮次)
    await 注销任务(会话ID)
  } catch (错误) {
    void 记日志(ctx, `清理失败 ${会话ID}：${错误?.message ?? 错误}`)
    ctx.logger?.warn?.(`[session-editor] 会话 "${会话ID}" 的延迟清理失败：${错误?.message ?? 错误}`)
  } finally {
    正在处理.delete(会话ID)
  }
}

/** 触发一次清理，并保证任何异常都不会变成未处理的 rejection（那会让 Host 崩溃）。 */
function 安全清理(ctx, 会话ID) {
  void 执行清理(ctx, 会话ID).catch((错误) => {
    ctx.logger?.warn?.(`[session-editor] 清理异常：${错误?.message ?? 错误}`)
  })
}

/** 把一次命令调用的结果追加到诊断日志，便于排查界面到宿主的通道问题。 */
async function 记日志(ctx, 行) {
  try {
    await fs.mkdir(状态目录, { recursive: true })
    await fs.appendFile(path.join(状态目录, 'se.log'), `${new Date().toISOString()} ${行}\n`, 'utf8')
  } catch {
    ctx.logger?.warn?.('[session-editor] 无法写入诊断日志')
  }
}

function 解析载荷(rawInput) {  const 文本 = String(rawInput ?? '').trim()
  if (文本 === '') return undefined
  try {
    return JSON.parse(decodeURIComponent(文本))
  } catch {
    return undefined
  }
}

/** 注册传输命令与延迟清理的生命周期。 */
export function apply(ctx) {
  // 每 10 秒扫一次队列：会话一旦从内存释放，排队中的删除/改写就能尽快落到磁盘。
  const 扫描间隔毫秒 = 10000
  void (async () => {
    try {
      await fs.mkdir(状态目录, { recursive: true })
      await fs.writeFile(
        path.join(状态目录, 'boot.json'),
        JSON.stringify({ activatedAt: new Date().toISOString(), pid: process.pid, version: '0.1.0' }),
        'utf8',
      )
    } catch {
      // 状态目录只读时，仅失去存活标记。
    }
  })()

  ctx.commands.register({
    name: 'se',
    description: '「对话编辑」界面按钮的内部传输命令。',
    recordInput: false,
    handler: async (调用) => {
      const 载荷 = 解析载荷(调用.rawInput)
      void 记日志(ctx, `收到 op=${载荷?.op ?? '(空)'} 会话=${调用.agent.session.id}`)
      if (载荷 === undefined || typeof 载荷?.op !== 'string') {
        void 记日志(ctx, '解析载荷失败')
        return { kind: 'error', text: 'session-editor: 无法解析的请求' }
      }
      const 本会话ID = 调用.agent.session.id
      try {
        switch (载荷.op) {
          case 'delete-round':
          case 'edit-round': {
            const 目标会话ID = String(载荷.sessionId ?? 本会话ID)
            const 目标会话 = 目标会话ID === 本会话ID ? 调用.agent.session : ctx.sessions.get(目标会话ID)
            if (目标会话 === undefined) {
              return { kind: 'error', text: 'session-editor: 目标会话当前不在内存中，无法改写' }
            }
            const 文本 = 载荷.op === 'edit-round' ? String(载荷.text ?? '') : 已删除文案
            const 这一轮 = await 替换轮次(
              ctx, 目标会话, 目标会话ID,
              { turn: 载荷.turn, seq: 载荷.seq, messageId: 载荷.messageId }, 文本, 调用.commandId,
            )
            return {
              kind: 'success',
              text: JSON.stringify({
                turn: 这一轮.turn,
                ids: 这一轮.被删消息ID,
                times: 这一轮.被删事件时间,
                prompt: 这一轮.promptText,
                messageId: 这一轮.messageId,
                sessionId: 目标会话ID,
              }),
            }
          }
          case 'delete-session': {
            const 会话ID = String(载荷.sessionId)
            // 先摘除登记并通知客户端：侧栏与会话列表立刻消失，不进入“未分组”。
            await 摘除登记(ctx, 会话ID)
            try {
              if (typeof ctx.emit === 'function') ctx.emit('api-session/removed', 会话ID)
            } catch {
              // 事件桥不可用时，客户端的本地摘除仍会执行。
            }
            // 排队作为失败回退；随后立刻尝试真的删磁盘，不等会话关闭。
            await 登记任务(会话ID, { 全部删除: true, 命令ID: 调用.commandId })
            await 执行清理(ctx, 会话ID)
            const 目录 = await 查找会话目录(会话ID)
            return {
              kind: 'success',
              text: 目录 === undefined
                ? '会话已删除。'
                : '会话已从界面移除；磁盘目录暂时被占用，稍后自动重试。',
            }
          }
          case 'deleted-times': {
            if (载荷.sessionId !== 本会话ID) return { kind: 'error', text: 'session-editor: 会话不匹配' }
            // 补齐历史删除：旧版只记了消息标识，没有时间戳；从替换事件反推
            // 被遮蔽区间的全部事件时间，客户端据此把遗留的工具/过程行也隐藏。
            const { events } = await 读取日志(ctx, 本会话ID)
            const 时间集合 = new Set()
            // 被遮蔽区间里助手回答的消息 id → 该轮提问原文，供界面预填编辑面板。
            const 原文补齐 = []
            for (const 事件 of events) {
              if (事件.type !== 'user/message') continue
              if (!事件.surfaceOp || 事件.surfaceOp.op !== 'replace') continue
              if (!String(事件.data?.id ?? '').startsWith('session-editor-')) continue
              const 起 = 事件.surfaceOp.startSeq
              const 止 = 事件.surfaceOp.endSeq
              let 提问原文
              let 助手标识
              for (const 候选 of events) {
                if (候选.seq < 起 || 候选.seq > 止) continue
                if (typeof 候选.time === 'number') 时间集合.add(候选.time)
                if (提问原文 === undefined && 候选.type === 'user/message') 提问原文 = 取出文本(候选.data)
                if (助手标识 === undefined && 候选.type === 'assistant/message'
                  && typeof 候选.data?.message?.id === 'string') {
                  助手标识 = 候选.data.message.id
                }
              }
              if (助手标识 !== undefined && 提问原文) 原文补齐.push({ id: 助手标识, prompt: 提问原文 })
            }
            return { kind: 'success', text: JSON.stringify({ times: [...时间集合], prompts: 原文补齐 }) }
          }
          case 'list-workspaces': {
            const 注册表 = ctx.workspaceRegistry
            const 列表 = 注册表 === undefined
              ? []
              : 注册表.list().map((工作区) => ({
                id: String(工作区.id),
                title: 工作区.title,
                path: 工作区.path,
                sessionIds: [...(工作区.sessionIds ?? [])].map((标识) => String(标识)),
              }))
            return { kind: 'success', text: JSON.stringify(列表) }
          }
          case 'move-session': {
            await 登记任务(String(载荷.sessionId), { 移入工作区: String(载荷.workspaceId), 命令ID: 调用.commandId })
            安全清理(ctx, String(载荷.sessionId))
            return { kind: 'success', text: '已登记移动；该会话不再处于打开状态后即完成迁移。' }
          }
          case 'settle': {
            安全清理(ctx, String(载荷.sessionId))
            return { kind: 'success', text: 'ok' }
          }
          default:
            return { kind: 'error', text: `session-editor: 未知操作 "${载荷.op}"` }
        }
      } catch (错误) {
        void 记日志(ctx, `失败 op=${载荷?.op} 原因=${错误?.message ?? 错误}`)
        return { kind: 'error', text: `session-editor: ${错误?.message ?? 错误}` }
      }
    },
  })

  ctx.on('session/disposed', (会话) => {
    // 通知发出时存储条目可能仍可见，稍后再看一次。
    setTimeout(() => {
      安全清理(ctx, 会话.id)
    }, 800)
  })

  const 扫一遍 = async () => {
    try {
      await 载入队列()
      const 待办 = Object.keys(队列)
      if (待办.length > 0) await 记日志(ctx, `扫描队列：${待办.join(',')}`)
      for (const 会话ID of 待办) await 执行清理(ctx, 会话ID)
    } catch (错误) {
      ctx.logger?.warn?.(`[session-editor] 队列扫描失败：${错误?.message ?? 错误}`)
    }
  }

  ctx.effect(() => {
    const 计时器 = setInterval(() => {
      void 扫一遍()
    }, 扫描间隔毫秒)
    return () => clearInterval(计时器)
  })

  // Host 重启会把排队的工作留在磁盘上；此刻会话还没被加载，是最干净的窗口。
  void 扫一遍()
  setTimeout(() => {
    void 扫一遍()
  }, 2000)
}
