/**
 * 会话日志的纯函数核心：不读写文件、不依赖 Host Context，也不决定何时可以重写。
 *
 * 删除任务使用操作时捕获的精确证据，而不是延迟执行时重新按 turn 定位：
 * { startSeq, endSeq, turn, replacementSeq?, commandIds?: string[],
 *   targetMessageIds?, targetTimes?, targetEventSeqs? }。
 * 新 journal 只写 targetMessageIds/targetTimes；targetEventSeqs 由连续 seq 区间
 * 保证，仅保留对 0.3.7 及更早记录的兼容校验。
 *
 * replacementSeq 是崩溃幂等键。任务只能在对应 replacement 已持久化后登记；因此之后
 * 找不到 replacementSeq 表示它已被上一轮物理重写清除，任务状态为 completed:true。
 * 此时绝不重新解释 startSeq/endSeq/turn，避免把重编号后的下一轮误删。若 replacement
 * 仍在，则原始区间与调用方提供的指纹必须仍匹配，否则任务被 blocked，应用计划会拒绝。
 */

export const 已删除文案 = '（这一轮对话已被用户删除，不要再引用它。）'

const 表面事件类型 = new Set([
  'system/message',
  'developer/message',
  'user/message',
  'assistant/message',
  'tool/result',
])

/**
 * 本模块能证明其引用字段与迁移规则的原生事件。其它原生扩展可以继续显式加入；
 * 未知第三方事件和 ignorable 记录在会存活到重写结果中的时候一律拒绝，绝不猜测。
 * 名单与 DSH 0.4.0-rc.2 的 `KNOWN_SESSION_EVENT_TYPES` 对齐，另保留旧日志中出现过的
 * `feedback/message-put`、`feedback/message-delete`。0.4 新增的 `environment/change`
 * 只携带环境 id，不含会话 seq 引用。
 */
const 已知可迁移事件类型 = new Set([
  'turn/start', 'turn/end', 'step/start', 'step/end',
  'user/message', 'developer/message', 'system/message',
  'assistant/message', 'assistant/attempt', 'tool/call', 'tool/result',
  'tool/ptc-dispatch', 'tool/ptc-dispatch-start',
  'request/header', 'request/context', 'session/end-seed',
  'session/title', 'session/title-llm-request',
  'agent/inbox/spliced', 'model/selection', 'agent-preset/selected',
  'command/run', 'command/done', 'llm/retry', 'llm/retry-started',
  'permission/preset', 'sandbox/mode', 'approval/policy', 'approval/asked', 'approval/decided',
  'job/registered', 'job/settled', 'todo/write', 'workspace/changes',
  'workspace-root/change', 'working-directory/change', 'environment/change',
  'compaction/start', 'compaction/summary', 'compaction/end', 'compaction/prune',
  'image/offload', 'feedback/message-put', 'feedback/message-delete', 'feedback/record',
  'goal/change', 'plan/mode', 'schedule/change', 'hook/invoked', 'hook/result',
  'session-log-deepseek/delivery-accepted', 'web/deepseek-search-llm-request',
  'subagent/catalog', 'subagent/descriptor', 'subagent/model-selection-policy',
  'team/mode', 'team/member', 'team/task', 'team/message/queued', 'team/message/delivered',
  'tool-workflow/run-start', 'tool-workflow/run-end', 'tool-workflow/agent-start', 'tool-workflow/agent-end',
  'deliverables/presented', 'action-cards/decision',
])

/**
 * 可能在所属轮次 `turn/end` 之后才落盘、且不参与模型可见表面的记录型事件。
 * 删除该轮时必须随轮次一并删除，否则它们会带着已删除的 turn 号留在日志里。
 */
const 可随已删轮次删除的事件类型 = new Set([
  'workspace/changes', 'deliverables/presented', 'hook/invoked', 'hook/result',
])

/** 从落盘的消息载荷里取出纯文本。 */
export function 取出文本(数据) {
  const 消息 = 数据?.message ?? 数据
  const 内容 = 消息?.content
  if (!Array.isArray(内容)) return ''
  return 内容
    .filter((块) => 块?.type === 'text' && typeof 块.text === 'string')
    .map((块) => 块.text)
    .join('\n')
}

/** 标题只能锚定到原生标题服务认可的人类文本提问。 */
function 可作为标题锚点(事件) {
  return 事件?.type === 'user/message'
    && 事件.data?.source?.kind === 'user'
    && 取出文本(事件.data) !== ''
}

/** 按日志里消息的形状构造一条用户消息载荷。 */
export function 构造消息(模板, 文本, 标识) {
  const 内容 = [{ type: 'text', text: 文本 }]
  if (模板 !== undefined && 模板 !== null && typeof 模板 === 'object' && 模板.message !== undefined) {
    return { ...模板, message: { ...模板.message, id: 标识, content: 内容 } }
  }
  const 基底 = 模板 !== null && typeof 模板 === 'object' ? 模板 : {}
  return { ...基底, id: 标识, role: 'user', content: 内容 }
}

/** 把表面历史折叠成模型看到的节点序列。 */
export function 折叠表面(事件列表) {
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
 * 计算一次删除/编辑必须遮蔽的表面节点。
 *
 * 表面节点顺序不按 seq 单调：早先轮次的 replacement 会占据靠前的索引，却拥有比
 * 目标区间更大的 seq（例如 seq 6866 的删除节点停在索引 2）。因此绝不能拿数值区间
 * 去过滤节点再取首尾，否则会选中更早轮次的 replacement，并把原生 replace 的索引
 * 区间一路拉宽，让无关节点被静默卷入而 sourceEventSeqs 缺项 → 原生校验拒绝
 * `surface replace: sourceEventSeqs must include every shadowed surface node`。
 *
 * 归属按节点自身来源判定：append 节点看自己的 seq 是否落在轮次区间；replacement
 * 节点看它替换的原始区间是否与轮次区间相交。随后按首末命中节点的索引取连续区间，
 * 满足原生「replace 必须覆盖索引区间内全部表面节点」的约束。
 */
export function 计算遮蔽表面(事件列表, 目标) {
  const 节点 = 折叠表面(事件列表)
  const 按序号 = new Map(事件列表.map((事件) => [事件.seq, 事件]))
  // 全局系统提示始终占索引 0，每轮都会被 system/message 替换链重写一次，因此它自己
  // 的 seq 常常落在某一轮的区间内。轮次删除绝不能遮蔽它，否则会删掉受保护的系统头
  // （原生只允许 system/message 单节点改写），也会让窗口从 index 0 一路拉开。
  const 受保护头 = 节点[0] !== undefined && 按序号.get(节点[0])?.type === 'system/message' ? 节点[0] : undefined
  const 命中 = 节点.filter((序号) => {
    if (序号 === 受保护头) return false
    const 事件 = 按序号.get(序号)
    if (事件 === undefined) return false
    const 操作 = 事件.surfaceOp ?? 'append'
    if (操作 === 'append') return 序号 >= 目标.startSeq && 序号 <= 目标.endSeq
    return 操作.startSeq <= 目标.endSeq && 操作.endSeq >= 目标.startSeq
  })
  if (命中.length === 0) return []
  const 起 = 节点.indexOf(命中[0])
  const 止 = 节点.indexOf(命中.at(-1))
  if (止 < 起) return []
  return 节点.slice(起, 止 + 1)
}

/**
 * 追踪原生 V4 的受保护系统头及其单节点 replace 链。
 * 首轮物理删除不能把这条全局系统提示当作普通轮次内容一起删掉。
 */
function 受保护系统头链(事件列表) {
  const 表面 = []
  let 当前头
  let 首事件
  let 最新事件
  for (const 事件 of 事件列表) {
    if (!表面事件类型.has(事件.type)) continue
    const 操作 = 事件.surfaceOp ?? 'append'
    if (操作 === 'append') {
      if (事件.type === 'system/message' && 表面.length === 0) {
        当前头 = 事件.seq
        首事件 = 事件
        最新事件 = 事件
      }
      表面.push(事件.seq)
      continue
    }
    const 起 = 表面.indexOf(操作.startSeq)
    const 止 = 表面.indexOf(操作.endSeq)
    // 让原生读取器继续负责对损坏输入报错；这里不猜测无效区间。
    if (起 < 0 || 止 < 起) {
      表面.push(事件.seq)
      continue
    }
    const 移除 = 表面.slice(起, 止 + 1)
    if (当前头 !== undefined && 移除.includes(当前头)) {
      if (事件.type === 'system/message' && 移除.length === 1) {
        当前头 = 事件.seq
        最新事件 = 事件
      } else {
        当前头 = undefined
        首事件 = undefined
        最新事件 = undefined
      }
    }
    表面.splice(起, 移除.length, 事件.seq)
  }
  return 首事件 === undefined ? undefined : { 首事件, 最新事件 }
}

/** 把某一轮解析成从 turn/start（或旧格式提问）到 turn/end 的精确区间。 */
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
  for (let 下标 = 开始下标; 下标 <= 搜索止; 下标 += 1) {
    const 事件 = 事件列表[下标]
    if (事件.type === 'user/message' && (事件.surfaceOp ?? 'append') === 'append') {
      提问下标 = 下标
      break
    }
  }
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
  const 起 = 提问下标 === -1 ? 开始下标 : Math.min(开始下标, 提问下标)
  const 止 = 结束下标 === -1 ? 事件列表.length - 1 : 结束下标
  const 提问事件 = 提问下标 === -1 ? undefined : 事件列表[提问下标]
  const 提问消息标识 = 提问事件?.data?.id
  return {
    轮次,
    startSeq: 事件列表[起].seq,
    endSeq: 事件列表[止].seq,
    进行中: 结束下标 === -1,
    promptText: 取出文本(提问事件?.data),
    ...(typeof 提问消息标识 === 'string' ? { promptMessageId: 提问消息标识 } : {}),
  }
}

function 自有替换区间(事件) {
  if (事件?.type !== 'user/message' || !String(事件.data?.id ?? '').startsWith('session-editor-')) return undefined
  const 区间 = 事件.data?.source?.sessionEditor
  if (区间?.version !== 1 || !是安全整数(区间.startSeq) || !是安全整数(区间.endSeq) || 区间.startSeq > 区间.endSeq) {
    return undefined
  }
  return { startSeq: 区间.startSeq, endSeq: 区间.endSeq }
}

/** 自有 replacement 追加在日志尾部，不能按它前面的 turn/start 重新猜所属轮次。 */
function 按自有替换取轮次(事件列表, 命中) {
  const 区间 = 自有替换区间(命中)
  if (区间 === undefined) return undefined
  const 原始区间 = 事件列表.filter((事件) => 事件.seq >= 区间.startSeq && 事件.seq <= 区间.endSeq)
  const 轮次 = 原始区间.find((事件) => 事件.type === 'turn/start')?.data?.turn
  if (typeof 轮次 !== 'number') return undefined
  const 原轮次 = 定位轮次(事件列表, 轮次)
  if (原轮次 === undefined) return undefined
  const 替换序号列表 = 事件列表.filter((事件) => {
    const 候选 = 自有替换区间(事件)
    return 候选?.startSeq === 区间.startSeq && 候选?.endSeq === 区间.endSeq
  }).map((事件) => 事件.seq)
  const 提问消息标识 = 命中.data?.id
  return {
    ...原轮次,
    ...区间,
    promptText: 取出文本(命中.data),
    ...(typeof 提问消息标识 === 'string' ? { promptMessageId: 提问消息标识 } : {}),
    replacementSeqs: 替换序号列表,
  }
}

/** 以用户消息 seq 找到所属轮次。 */
function 按序号取轮次(事件列表, 序号) {
  const 命中下标 = 事件列表.findIndex((事件) => 事件.seq === 序号)
  if (命中下标 < 0) return undefined
  const 命中 = 事件列表[命中下标]
  if (String(命中.data?.id ?? '').startsWith('session-editor-')) return 按自有替换取轮次(事件列表, 命中)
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
  const 提问消息标识 = 命中.data?.id
  return {
    ...这一轮,
    startSeq: Math.min(这一轮.startSeq, 序号),
    promptText: 取出文本(命中.data),
    ...(typeof 提问消息标识 === 'string'
      ? { promptMessageId: 提问消息标识 }
      : { promptMessageId: 这一轮.promptMessageId }),
  }
}

/** 以消息 ID 找到所属轮次。 */
function 按消息取轮次(事件列表, 消息标识) {
  // 用户消息操作 Slot 直接提供 data.id；助手等消息则位于 data.message.id。
  const 用户命中 = 事件列表.find((事件) => 事件.type === 'user/message' && 事件.data?.id === 消息标识)
  if (用户命中 !== undefined) return 按序号取轮次(事件列表, 用户命中.seq)
  const 命中 = 事件列表.find((事件) => 事件.data?.message?.id === 消息标识)
  if (命中 === undefined) return undefined
  const 轮次 = 命中.data?.turn
  if (typeof 轮次 !== 'number') return undefined
  return 定位轮次(事件列表, 轮次)
}

/**
 * 解析删除/编辑目标。返回 轮次,startSeq,endSeq,promptText,消息ID,事件时间，
 * 并在能定位原始提问时返回 promptMessageId。目标只认 messageId/seq/turn。
 */
export function 解析目标轮次(事件列表, 目标) {
  if (目标 === null || typeof 目标 !== 'object') return undefined
  const 这一轮 = 目标.messageId !== undefined
    ? 按消息取轮次(事件列表, 目标.messageId)
    : (目标.seq === undefined ? 定位轮次(事件列表, 目标.turn) : 按序号取轮次(事件列表, 目标.seq))
  if (这一轮 === undefined) return undefined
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

function 是安全整数(值) {
  return Number.isSafeInteger(值) && 值 >= 0
}

function 排序副本(值) {
  return [...值].sort((左, 右) => typeof 左 === 'number' && typeof 右 === 'number'
    ? 左 - 右
    : String(左).localeCompare(String(右)))
}

function 数组相同(左, 右) {
  if (!Array.isArray(左) || !Array.isArray(右) || 左.length !== 右.length) return false
  const 排序左 = 排序副本(左)
  const 排序右 = 排序副本(右)
  return 排序左.every((值, 下标) => Object.is(值, 排序右[下标]))
}

/** 与解析目标轮次保持一致：用户及助手消息 ID 用作原始轮次指纹。 */
function 轮次消息指纹(事件区间) {
  const 结果 = []
  for (const 事件 of 事件区间) {
    if (事件.type === 'user/message' && typeof 事件.data?.id === 'string') 结果.push(事件.data.id)
    if (事件.type === 'assistant/message' && typeof 事件.data?.message?.id === 'string') {
      结果.push(事件.data.message.id)
    }
  }
  return 结果
}

/** 返回 undefined 表示证据匹配，否则返回稳定的 blocked 原因。 */
function 校验目标证据(任务, 按序号, 事件列表) {
  if (!是安全整数(任务.startSeq) || !是安全整数(任务.endSeq) || 任务.startSeq > 任务.endSeq) {
    return 'invalid-target-range'
  }
  if (!是安全整数(任务.turn)) return 'invalid-target-turn'
  const 区间 = 事件列表.filter((事件) => 事件.seq >= 任务.startSeq && 事件.seq <= 任务.endSeq)
  const 预期条数 = 任务.endSeq - 任务.startSeq + 1
  if (区间.length !== 预期条数 || 按序号.get(任务.startSeq) === undefined || 按序号.get(任务.endSeq) === undefined) {
    return 'target-range-missing'
  }
  if (!区间.some((事件) => 事件.type === 'turn/start' && 事件.data?.turn === 任务.turn)) {
    return 'target-turn-mismatch'
  }
  const 实际序号 = 区间.map((事件) => 事件.seq)
  if (任务.targetEventSeqs !== undefined && !数组相同(任务.targetEventSeqs, 实际序号)) {
    return 'target-events-mismatch'
  }
  if (任务.targetMessageIds !== undefined && !数组相同(任务.targetMessageIds, 轮次消息指纹(区间))) {
    return 'target-messages-mismatch'
  }
  if (任务.targetTimes !== undefined) {
    const 实际时间 = 区间.filter((事件) => typeof 事件.time === 'number').map((事件) => 事件.time)
    if (!数组相同(任务.targetTimes, 实际时间)) return 'target-times-mismatch'
  }
  return undefined
}

/** 收集事件自己拥有的消息 ID；这些 ID 不能通过正文全文搜索获得。 */
function 自有消息标识(事件) {
  const 结果 = []
  if (事件.type === 'user/message' && typeof 事件.data?.id === 'string') 结果.push(事件.data.id)
  if (表面事件类型.has(事件.type) && typeof 事件.data?.message?.id === 'string') {
    结果.push(事件.data.message.id)
  }
  if (事件.type === 'agent/inbox/spliced' && Array.isArray(事件.data?.inserted)) {
    for (const 消息 of 事件.data.inserted) {
      if (typeof 消息?.id === 'string') 结果.push(消息.id)
    }
  }
  return 结果
}

function 有序号引用(值, 被删集合) {
  return typeof 值 === 'number' && 被删集合.has(值)
}

function 数组含被删序号(值, 被删集合, 字段, 事件) {
  if (值 === undefined) return false
  if (!Array.isArray(值)) throw new TypeError(`事件 ${事件.seq} 的 ${字段} 必须是数组`)
  return 值.some((序号) => 有序号引用(序号, 被删集合))
}

/** 仅检查已核实的 seq 引用字段。 */
function 引用了被删序号(事件, 被删集合) {
  if (数组含被删序号(事件.sourceEventSeqs, 被删集合, 'sourceEventSeqs', 事件)) return true
  const 操作 = 事件.surfaceOp
  if (操作 !== undefined && 操作 !== 'append') {
    if (有序号引用(操作.startSeq, 被删集合) || 有序号引用(操作.endSeq, 被删集合)) return true
  }
  const 数据 = 事件.data
  if (数据 === null || typeof 数据 !== 'object') return false
  if (有序号引用(数据.sourceEventSeq, 被删集合)) return true
  if (有序号引用(数据.headerSeq, 被删集合)) return true
  if (数组含被删序号(数据.messageSeqs, 被删集合, 'data.messageSeqs', 事件)) return true
  if (数组含被删序号(数据.shadowedSeqs, 被删集合, 'data.shadowedSeqs', 事件)) return true
  if (数据.shadowedRange !== undefined
    && (有序号引用(数据.shadowedRange.start, 被删集合) || 有序号引用(数据.shadowedRange.end, 被删集合))) {
    return true
  }
  if (事件.type === 'image/offload') {
    if (!Array.isArray(数据.targets)) throw new TypeError(`事件 ${事件.seq} 的 data.targets 必须是数组`)
    // 每个目标消息独立：只删掉了部分目标时保留事件，由重编号阶段裁剪目标；
    // 所有目标都被删除时，这个事件也不再有任何作用，随引用一起删除。
    return 数据.targets.length > 0 && 数据.targets.every((目标) => 有序号引用(目标?.seq, 被删集合))
  }
  return false
}

/** 仅检查明确的消息引用结构，绝不扫描正文或任意 JSON 字符串。 */
function 引用了被删消息(事件, 被删消息) {
  if (被删消息.size === 0) return false
  if (事件.type === 'agent/inbox/spliced' && Array.isArray(事件.data?.inserted)) {
    return 事件.data.inserted.some((消息) => typeof 消息?.id === 'string' && 被删消息.has(消息.id))
  }
  if (事件.type === 'feedback/message-put') {
    return typeof 事件.data?.item?.messageId === 'string' && 被删消息.has(事件.data.item.messageId)
  }
  if (事件.type === 'feedback/message-delete') {
    return typeof 事件.data?.messageId === 'string' && 被删消息.has(事件.data.messageId)
  }
  return false
}

function 验证连续日志(事件列表) {
  if (!Array.isArray(事件列表)) throw new TypeError('日志 events 必须是数组')
  事件列表.forEach((事件, 下标) => {
    if (事件?.seq !== 下标) throw new Error(`日志必须从 seq 0 连续编号，索引 ${下标} 实际为 ${String(事件?.seq)}`)
  })
}

/**
 * 生成纯数据重写计划。
 * 返回 { completed, blocked, tasks, deleteSeqs, deletedTurns, sourceEventCount, sourceLastSeq }。
 * tasks 保留原任务字段并增加 completed/blocked/reason；任一 blocked 时不得应用整个计划。
 */
export function 计划重写(日志, 删除任务) {
  const 事件列表 = 日志?.events
  验证连续日志(事件列表)
  if (!Array.isArray(删除任务)) throw new TypeError('删除任务必须是数组')
  const 按序号 = new Map(事件列表.map((事件) => [事件.seq, 事件]))
  const 被删集合 = new Set()
  const 被删轮次 = new Set()
  const 命令ID = new Set()
  const 任务状态 = []

  for (const 任务 of 删除任务) {
    if (任务 === null || typeof 任务 !== 'object') throw new TypeError('删除任务项必须是对象')
    if (任务.replacementSeq !== undefined && !按序号.has(任务.replacementSeq)) {
      // 只有“replacement 曾持久化”的任务才允许进入这里；缺失即上次重写已经完成的证据。
      任务状态.push({ ...任务, completed: true })
      continue
    }
    const 原因 = 校验目标证据(任务, 按序号, 事件列表)
    if (原因 !== undefined) {
      任务状态.push({ ...任务, completed: false, blocked: true, reason: 原因 })
      continue
    }
    for (let 序号 = 任务.startSeq; 序号 <= 任务.endSeq; 序号 += 1) 被删集合.add(序号)
    if (任务.replacementSeq !== undefined) 被删集合.add(任务.replacementSeq)
    被删轮次.add(任务.turn)
    // edit-from-round 的 target 覆盖多个连续旧轮次；后续 turn 号也必须全部参与
    // 重编号，不能只登记被点击的第一轮而把后缀的 turn 号留在原位置。
    // 只认区间内的 turn/start：压缩产生的 replace 事件（如旧轮的 tool/result）
    // 会带着它们原本所属的旧 turn 号落在新轮的区间内，不能因此把早已结束的
    // 旧轮也登记为被删轮次。
    for (const 事件 of 事件列表) {
      if (事件.type === 'turn/start'
        && 事件.seq >= 任务.startSeq && 事件.seq <= 任务.endSeq
        && typeof 事件.data?.turn === 'number') {
        被删轮次.add(事件.data.turn)
      }
    }
    for (const 标识 of 任务.commandIds ?? []) {
      if (typeof 标识 !== 'string' || 标识 === '') throw new TypeError('commandIds 必须只含非空字符串')
      命令ID.add(标识)
    }
    任务状态.push({ ...任务, completed: false })
  }

  for (const 事件 of 事件列表) {
    if ((事件.type === 'command/run' || 事件.type === 'command/done') && 命令ID.has(事件.data?.commandId)) {
      被删集合.add(事件.seq)
    }
  }

  const 被删消息 = new Set()
  for (const 事件 of 事件列表) {
    if (!被删集合.has(事件.seq)) continue
    for (const 标识 of 自有消息标识(事件)) 被删消息.add(标识)
  }

  // seq 引用、消息引用和压缩事务的配对约束会互相产生新删除项，必须计算到固定点。
  let 还有变化 = true
  while (还有变化) {
    还有变化 = false
    for (const 事件 of 事件列表) {
      if (被删集合.has(事件.seq)) continue
      // `workspace/changes` 等记录型事件在 turn/end 之后才落盘，序号位于该轮
      // 起止区间之外却仍标注着该轮；它们属于被删除的轮次，必须一并删除。
      const 随轮次删除 = 可随已删轮次删除的事件类型.has(事件.type)
        && typeof 事件.data?.turn === 'number'
        && 被删轮次.has(事件.data.turn)
      if (!随轮次删除 && !引用了被删序号(事件, 被删集合) && !引用了被删消息(事件, 被删消息)) continue
      被删集合.add(事件.seq)
      for (const 标识 of 自有消息标识(事件)) 被删消息.add(标识)
      还有变化 = true
    }

    // DSH 0.3 的 compaction/start → summary → end 是按 compactionId + sourceCommandId
    // 配对的原子事务。summary 引用了被删席面（shadowedSeqs）时会被引用收敛删除，
    // 但 start/end 本身没有 seq 引用；只删中间事件会留下“成功但没有摘要”的坏日志。
    // 任一事务成员被删，整组一起删除；删除组再交给下一轮引用收敛清理 checkpoint。
    const 事务分组 = new Map()
    for (const 事件 of 事件列表) {
      if (!['compaction/start', 'compaction/summary', 'compaction/end'].includes(事件.type)) continue
      const 标识 = 事件.data?.compactionId
      if (typeof 标识 !== 'string' || 标识 === '') continue
      const 命令 = typeof 事件.data?.sourceCommandId === 'string' ? 事件.data.sourceCommandId : undefined
      const 键 = JSON.stringify([标识, 命令 ?? null])
      if (!事务分组.has(键)) 事务分组.set(键, [])
      事务分组.get(键).push(事件)
    }
    for (const 事务 of 事务分组.values()) {
      if (!事务.some((事件) => 被删集合.has(事件.seq))) continue
      for (const 事件 of 事务) {
        if (被删集合.has(事件.seq)) continue
        被删集合.add(事件.seq)
        for (const 标识 of 自有消息标识(事件)) 被删消息.add(标识)
        还有变化 = true
      }
    }
  }

  const 删除序号 = [...被删集合].sort((左, 右) => 左 - 右)
  if (删除序号.length > 0) {
    for (const 事件 of 事件列表) {
      if (被删集合.has(事件.seq)) continue
      if (事件.ignorable === true || !已知可迁移事件类型.has(事件.type)) {
        throw new Error(`无法安全重写：存活事件 seq ${事件.seq}、类型 ${事件.type} 未证明可迁移`)
      }
      if (typeof 事件.data?.turn === 'number' && 被删轮次.has(事件.data.turn)) {
        throw new Error(`无法安全重写：事件 seq ${事件.seq} 在目标区间外仍属于将删除的 turn ${事件.data.turn}`)
      }
    }
  }

  return {
    completed: 任务状态.every((任务) => 任务.completed === true),
    blocked: 任务状态.some((任务) => 任务.blocked === true),
    tasks: 任务状态,
    deleteSeqs: 删除序号,
    deletedTurns: [...被删轮次].sort((左, 右) => 左 - 右),
    sourceEventCount: 事件列表.length,
    sourceLastSeq: 事件列表.at(-1)?.seq ?? -1,
  }
}

function 映射序号(旧序号, 映射, 字段) {
  if (!是安全整数(旧序号)) throw new TypeError(`${字段} 含无效 seq：${String(旧序号)}`)
  const 新序号 = 映射.get(旧序号)
  if (新序号 === undefined) throw new Error(`无法重映射 ${字段} 的 seq ${旧序号}：映射缺失`)
  return 新序号
}

function 映射序号数组(旧值, 映射, 字段) {
  if (!Array.isArray(旧值)) throw new TypeError(`${字段} 必须是数组`)
  return 旧值.map((序号) => 映射序号(序号, 映射, 字段))
}

function 调整轮次(事件, 映射轮次) {
  const 数据 = 事件.data
  if (数据 === null || typeof 数据 !== 'object' || typeof 数据.turn !== 'number') return 事件
  return { ...事件, data: { ...数据, turn: 映射轮次(数据.turn) } }
}

/** 重编号单个事件；每个已知引用都必须命中映射，绝不写 undefined。 */
function 重编号事件(原事件, 映射, 映射轮次, 被删集合) {
  const 调整过轮次 = 调整轮次(原事件, 映射轮次)
  const 结果 = {
    ...调整过轮次,
    seq: 映射序号(原事件.seq, 映射, 'event.seq'),
    ...(调整过轮次.data !== undefined && typeof 调整过轮次.data === 'object' && 调整过轮次.data !== null
      ? { data: { ...调整过轮次.data } }
      : {}),
  }
  const 操作 = 原事件.surfaceOp
  if (操作 !== undefined && 操作 !== 'append') {
    if (操作.op !== 'replace') throw new Error(`事件 ${原事件.seq} 含未知 surfaceOp`)
    结果.surfaceOp = {
      op: 'replace',
      startSeq: 映射序号(操作.startSeq, 映射, `事件 ${原事件.seq}.surfaceOp.startSeq`),
      endSeq: 映射序号(操作.endSeq, 映射, `事件 ${原事件.seq}.surfaceOp.endSeq`),
    }
  }
  if (原事件.sourceEventSeqs !== undefined) {
    结果.sourceEventSeqs = 映射序号数组(原事件.sourceEventSeqs, 映射, `事件 ${原事件.seq}.sourceEventSeqs`)
  }
  const 原数据 = 原事件.data
  if (原数据 === null || typeof 原数据 !== 'object') return 结果
  const 数据 = 结果.data
  if (原数据.sourceEventSeq !== undefined) {
    数据.sourceEventSeq = 映射序号(原数据.sourceEventSeq, 映射, `事件 ${原事件.seq}.data.sourceEventSeq`)
  }
  if (原数据.headerSeq !== undefined) {
    数据.headerSeq = 映射序号(原数据.headerSeq, 映射, `事件 ${原事件.seq}.data.headerSeq`)
  }
  if (原数据.messageSeqs !== undefined) {
    数据.messageSeqs = 映射序号数组(原数据.messageSeqs, 映射, `事件 ${原事件.seq}.data.messageSeqs`)
  }
  if (原数据.shadowedSeqs !== undefined) {
    数据.shadowedSeqs = 映射序号数组(原数据.shadowedSeqs, 映射, `事件 ${原事件.seq}.data.shadowedSeqs`)
  }
  if (原数据.shadowedRange !== undefined) {
    数据.shadowedRange = {
      start: 映射序号(原数据.shadowedRange.start, 映射, `事件 ${原事件.seq}.data.shadowedRange.start`),
      end: 映射序号(原数据.shadowedRange.end, 映射, `事件 ${原事件.seq}.data.shadowedRange.end`),
    }
  }
  if (原事件.type === 'image/offload') {
    if (!Array.isArray(原数据.targets)) throw new TypeError(`事件 ${原事件.seq} 的 data.targets 必须是数组`)
    const 保留目标 = []
    for (const 目标 of 原数据.targets) {
      if (目标 === null || typeof 目标 !== 'object' || Array.isArray(目标) || !是安全整数(目标.seq)) {
        throw new TypeError(`事件 ${原事件.seq} 的 image/offload 目标含无效 seq`)
      }
      if (被删集合.has(目标.seq)) continue
      保留目标.push({
        ...目标,
        seq: 映射序号(目标.seq, 映射, `事件 ${原事件.seq}.data.targets[].seq`),
      })
    }
    if (保留目标.length === 0) throw new Error(`事件 ${原事件.seq} 的 image/offload 删除了全部目标却仍然存活`)
    数据.targets = 保留目标
  }
  return 结果
}

/**
 * 应用计划并返回新的日志对象（保留 header 等其它字段，替换 events）。不修改任何入参。
 * completed 计划只返回浅拷贝；blocked 计划、过期计划和任何缺失映射都 fail-closed。
 */
export function 应用重写计划(日志, 计划) {
  const 事件列表 = 日志?.events
  验证连续日志(事件列表)
  if (计划?.blocked === true) throw new Error('重写计划含 blocked 任务，拒绝应用')
  if (计划?.sourceEventCount !== undefined && 计划.sourceEventCount !== 事件列表.length) {
    throw new Error('日志在计划生成后已变化，拒绝应用过期计划')
  }
  const 当前末序号 = 事件列表.at(-1)?.seq ?? -1
  if (计划?.sourceLastSeq !== undefined && 计划.sourceLastSeq !== 当前末序号) {
    throw new Error('日志末尾在计划生成后已变化，拒绝应用过期计划')
  }
  if (计划?.completed === true) return { ...日志, events: [...事件列表] }
  if (!Array.isArray(计划?.deleteSeqs) || !Array.isArray(计划?.deletedTurns)) {
    throw new TypeError('重写计划缺少 deleteSeqs/deletedTurns')
  }

  const 被删集合 = new Set(计划.deleteSeqs)
  const 被删轮次 = new Set(计划.deletedTurns)
  // 标题是会话级展示状态，不是某一轮的附属内容。物理重写只保留最新标题：
  // 标题事件本身落在删除区间内也要先摘出来；锚点仍存活时保持原锚点，
  // 锚点被删时改挂到锚点之后仍存活的人类提问，完全没有存活提问时降级为
  // user 来源空锚点。这样避免侧栏回落成“未命名”。
  const 标题重挂 = new Map()
  const 最新标题 = 事件列表.filter((事件) => 事件.type === 'session/title').at(-1)
  if (最新标题 !== undefined) {
    // 最新标题即使被任务区间覆盖，也先移出删除集合，由下面统一校准锚点。
    被删集合.delete(最新标题.seq)
    const 原挂 = Array.isArray(最新标题.data?.messageSeqs)
      ? 最新标题.data.messageSeqs.filter((序号) => typeof 序号 === 'number')
      : []
    const 原来源 = 最新标题.data?.source
    // 原生 copySessionTitleSource 只接受 user/provider/fallback；未知 kind 会在下次加载时
    // assertNever。保留标题文本并降级为 user 空锚点，绝不写出必崩的日志。
    const 合法来源 = 原来源?.kind === 'user' || 原来源?.kind === 'provider' || 原来源?.kind === 'fallback'
    const 用户标题 = 原来源?.kind === 'user' || !合法来源 || 原挂.length === 0
    // 只接受删除集合之外、早于标题事件、且仍是合法人类提问的锚点。
    const 保留 = 用户标题
      ? []
      : 原挂.filter((序号) => 序号 < 最新标题.seq
        && !被删集合.has(序号) && 可作为标题锚点(事件列表[序号]))
    if (用户标题) {
      标题重挂.set(最新标题.seq, { 保留: [], 转用户标题: true })
    } else if (保留.length > 0) {
      标题重挂.set(最新标题.seq, { 保留, 转用户标题: false })
    } else {
      // 锚点全被删：优先挂到锚点之后的存活提问（编辑产生的新 prompt 总在
      // replacement 之后）；没有更晚的提问时退回第一个存活提问。
      const 锚点最大 = 原挂.length === 0 ? -1 : Math.max(...原挂)
      const 之后 = 事件列表.find((事件) => 事件.seq > 锚点最大
        && !被删集合.has(事件.seq) && 可作为标题锚点(事件))
      const 首个可挂 = 事件列表.find((事件) => !被删集合.has(事件.seq)
        && 可作为标题锚点(事件))
      const 目标 = 之后 ?? 首个可挂
      if (目标 === undefined) {
        // 原生 V4 只允许 user 来源的标题带空 messageSeqs；provider/fallback 带空锚点
        // 会让整份日志在下次加载时报 title messageSeqs must be empty exactly for a user title。
        // 这里没有任何人类提问可引用，把标题降级为用户自定义标题，保留展示文本。
        标题重挂.set(最新标题.seq, { 保留: [], 转用户标题: true })
      } else {
        标题重挂.set(最新标题.seq, {
          保留: [目标.seq], 转移目标: 目标.seq, 转用户标题: false,
        })
      }
    }
  }
  const 存活 = 事件列表.filter((事件) => !被删集合.has(事件.seq))
  // 原生 V4 还要求 messageSeqs 必须指向标题事件之前的消息。改挂到标题之后的新提问时，
  // 标题事件本身必须一起后移；否则会写出 seq 95 的标题引用 seq 100 的坏日志。
  const 最终顺序 = [...存活]
  for (const [序号, 挂] of 标题重挂) {
    if (挂.转移目标 === undefined) continue
    const 标题下标 = 最终顺序.findIndex((事件) => 事件.seq === 序号)
    const 目标下标 = 最终顺序.findIndex((事件) => 事件.seq === 挂.转移目标)
    if (标题下标 < 0 || 目标下标 < 0 || 目标下标 < 标题下标) continue
    const 标题事件 = 最终顺序[标题下标]
    最终顺序.splice(标题下标, 1)
    const 新目标下标 = 最终顺序.findIndex((事件) => 事件.seq === 挂.转移目标)
    // 目标在标题之后才会走到这里；更早的历史标题都排在目标之前，因此重挂后仍是最新标题。
    最终顺序.splice(新目标下标 + 1, 0, 标题事件)
  }

  // 原生 V4 要求：只要表面非空，第一条 system/message append 就是受保护头。
  // 引用收敛会把后续 system replace 链随首轮一起删除，因此这里显式保留最新内容，
  // 作为新的 append 插入首个存活 step；旧链事件仍全部删除，不留悬空 seq 引用。
  const 系统头链 = 受保护系统头链(事件列表)
  const 需要迁移系统头 = 系统头链 !== undefined && 被删集合.has(系统头链.首事件.seq)
  let 系统头插入下标
  if (需要迁移系统头) {
    const 首个表面 = 最终顺序.findIndex((事件) => 表面事件类型.has(事件.type))
    if (首个表面 >= 0) {
      const 步骤下标 = 最终顺序.findIndex((事件, 下标) => 下标 < 首个表面 && 事件.type === 'step/start')
      if (步骤下标 < 0) {
        throw new Error('无法安全重写：删除受保护系统头后，首个存活表面前没有可接收它的 step/start')
      }
      系统头插入下标 = 步骤下标 + 1
    }
  }

  // DSH 0.3 的 request/header 是跨步骤、跨轮次持续生效的状态快照，不只是它所在
  // 那一轮的附属信息。删除前一段历史会连同 provider 状态一起删掉，但后面的
  // llm/retry 仍引用该 provider；原生 V4 校验因此报“provider does not match the
  // open request/header”。这里跟踪被删区间最后一版请求头，并把它的真实快照以
  // resume 语义补在第一个后续存活 step 的开头。下一次存活 request/header 会
  // 正常覆盖状态；如果后续没有 step 或先遇到新 header，就不补插。
  const 补插请求头 = []
  let 原始生效头
  let 新日志生效头
  for (const 事件 of 事件列表) {
    if (事件.type === 'request/header') {
      原始生效头 = 事件
      if (!被删集合.has(事件.seq)) 新日志生效头 = 事件
      continue
    }
    if (被删集合.has(事件.seq)) continue
    if (事件.type !== 'step/start' || 原始生效头 === undefined || 新日志生效头 === 原始生效头) continue
    const 步骤下标 = 最终顺序.findIndex((候选) => 候选.seq === 事件.seq)
    if (步骤下标 < 0) throw new Error(`无法安全重写：找不到请求头恢复锚点 step/start seq ${事件.seq}`)
    补插请求头.push({ 插入前下标: 步骤下标 + 1, 来源头: 原始生效头, 步骤旧序号: 事件.seq })
    新日志生效头 = 原始生效头
  }

  // 所有合成事件（迁移的系统头、恢复状态的请求头）与存活事件统一布局。
  // 先按旧事件数组下标安排，再一次性生成新 seq 映射，确保引用始终指向新索引。
  const 合成插入 = []
  if (系统头插入下标 !== undefined) 合成插入.push({ 插入前下标: 系统头插入下标, 类型: '系统头' })
  for (const 请求头 of 补插请求头) 合成插入.push({ ...请求头, 类型: '请求头' })
  const 按插入位置 = new Map()
  for (const 插入 of 合成插入) {
    if (!Number.isSafeInteger(插入.插入前下标) || 插入.插入前下标 < 0 || 插入.插入前下标 > 最终顺序.length) {
      throw new Error('无法安全重写：合成事件插入位置越界')
    }
    if (!按插入位置.has(插入.插入前下标)) 按插入位置.set(插入.插入前下标, [])
    按插入位置.get(插入.插入前下标).push(插入)
  }
  const 映射 = new Map()
  const 布局 = []
  let 新序号 = 0
  for (let 下标 = 0; 下标 <= 最终顺序.length; 下标 += 1) {
    for (const 插入 of 按插入位置.get(下标) ?? []) {
      布局.push({ seq: 新序号, 合成: 插入 })
      新序号 += 1
    }
    if (下标 === 最终顺序.length) break
    const 事件 = 最终顺序[下标]
    映射.set(事件.seq, 新序号)
    布局.push({ seq: 新序号, 原事件: 事件 })
    新序号 += 1
  }
  const 映射轮次 = (轮次) => {
    if (被删轮次.has(轮次)) throw new Error(`存活事件仍引用已删除 turn ${轮次}`)
    return 轮次 - [...被删轮次].filter((删除) => 删除 < 轮次).length
  }
  const 结果事件列表 = 布局.map((项) => {
    if (项.合成?.类型 === '系统头') {
      // 系统头插入点由前面校验为本轮第一个存活 step/start 后一个位置；
      // 其 turn/step 直接沿用该旧事件，稍后由映射轮次重编号。
      const 插入位置 = 系统头插入下标 - 1
      const 前项 = 最终顺序[插入位置]
      const 新系统头 = {
        ...系统头链.最新事件,
        seq: 项.seq,
        surfaceOp: 'append',
        data: { ...系统头链.最新事件.data, turn: 映射轮次(前项.data.turn), step: 前项.data.step },
      }
      delete 新系统头.sourceEventSeqs
      return 新系统头
    }
    if (项.合成?.类型 === '请求头') {
      const 来源 = 项.合成.来源头
      const 步骤 = 事件列表.find((事件) => 事件.seq === 项.合成.步骤旧序号)
      if (步骤 === undefined) throw new Error('无法安全重写：请求头恢复缺少存活 step/start')
      const 数据 = { ...来源.data, reason: 'resume' }
      delete 数据.startsSeries
      if (typeof 数据.turn === 'number') 数据.turn = 映射轮次(步骤.data.turn)
      if (typeof 数据.step === 'number') 数据.step = 步骤.data.step
      return {
        type: 'request/header',
        seq: 项.seq,
        time: Math.max(typeof 步骤.time === 'number' ? 步骤.time : 0, typeof 来源.time === 'number' ? 来源.time : 0),
        data: 数据,
      }
    }
    const 事件 = 项.原事件
    const 重挂 = 事件.type === 'session/title' ? 标题重挂.get(事件.seq) : undefined
    if (重挂 === undefined) return 重编号事件(事件, 映射, 映射轮次, 被删集合)
    const 数据 = { ...事件.data, messageSeqs: 重挂.保留 }
    if (重挂.转用户标题 === true) 数据.source = { kind: 'user' }
    return 重编号事件({ ...事件, data: 数据 }, 映射, 映射轮次, 被删集合)
  })
  // 写盘前再验一次原生 V4 的标题锚点关系：标题只能引用更早的、source.kind === 'user'
  // 的人类提问；user 来源的标题必须恰为空锚点。失败即 fail-closed，绝不落盘坏日志。
  for (const 标题事件 of 结果事件列表) {
    if (标题事件.type !== 'session/title') continue
    const 引用 = 标题事件.data?.messageSeqs
    const 来源 = 标题事件.data?.source
    if (!Array.isArray(引用)) throw new Error(`标题事件 ${标题事件.seq} 缺少 messageSeqs 数组`)
    if ((引用.length === 0) !== (来源?.kind === 'user')) {
      throw new Error(`标题事件 ${标题事件.seq} 的 messageSeqs 必须恰在 user 来源时为空`)
    }
    const 已见 = new Set()
    for (const 序号 of 引用) {
      if (typeof 序号 !== 'number' || !Number.isSafeInteger(序号) || 序号 < 0 || 序号 >= 标题事件.seq) {
        throw new Error(`标题事件 ${标题事件.seq} 引用了不早于自身的 seq ${String(序号)}`)
      }
      const 来源事件 = 结果事件列表[序号]
      if (已见.has(序号) || 来源事件?.type !== 'user/message'
        || 来源事件.data?.source?.kind !== 'user') {
        throw new Error(`标题事件 ${标题事件.seq} 的 messageSeqs 必须引用唯一的人类提问 seq ${序号}`)
      }
      已见.add(序号)
    }
  }
  return { ...日志, events: 结果事件列表 }
}

/**
 * 计算跨工作区移动所需的日志改写：cwd 指向目标工作区默认环境主目录；
 * 已存在 environment/change 且与目标环境不同时，在末尾追加新的环境跟随事件。
 * 尚未记录过环境的会话不预写事件，由原生 session-environment 在下一轮开始时按新成员关系记录。
 * @param 日志 原会话日志
 * @param 目标目录 目标工作区默认环境的主目录
 * @param 目标环境标识 目标工作区默认环境 id
 * @param 时间 追加事件的写入时间
 * @returns {{ 日志: object, 需改目录: boolean, 需换环境: boolean }}
 */
export function 移动重写日志(日志, 目标目录, 目标环境标识, 时间 = Date.now()) {
  验证连续日志(日志?.events)
  if (typeof 目标目录 !== 'string' || 目标目录 === '') throw new TypeError('移动目标目录必须是非空字符串')
  if (typeof 目标环境标识 !== 'string' || 目标环境标识 === '') throw new TypeError('移动目标环境标识必须是非空字符串')
  const 事件列表 = 日志.events
  const 已跟随环境 = 事件列表.findLast((事件) => 事件.type === 'environment/change')?.data?.id
  const 需换环境 = typeof 已跟随环境 === 'string' && 已跟随环境 !== 目标环境标识
  const 需改目录 = 日志.header?.cwd !== 目标目录
  if (!需改目录 && !需换环境) return { 日志, 需改目录, 需换环境 }
  const 计划 = 计划重写(日志, [])
  const 中间 = 应用重写计划(日志, 计划)
  const 结果事件 = [...中间.events]
  if (需换环境) {
    结果事件.push({
      type: 'environment/change', seq: 结果事件.length, time: 时间,
      data: { id: 目标环境标识 },
    })
  }
  return {
    日志: {
      ...中间,
      header: 需改目录 ? { ...日志.header, cwd: 目标目录 } : 中间.header,
      events: 结果事件,
    },
    需改目录,
    需换环境,
  }
}
