/**
 * 持久操作表。DSH Domain 提供单写链与 durable read-modify-write，替代旧版
 * queue.json 的整文件覆盖。完成记录与 failed 终态保留用于 requestId 重试对账。
 * @module dsh-session-editor/operation-store
 */

const 阶段集合 = new Set([
  'prepared',
  'surface-committed',
  'prompt-accepted',
  'detached',
  'rewrite-started',
  'rewrite-durable',
  'done',
  // 源日志已删除且候选无法校验时的显式终态：不再参与调度与重试。
  'failed',
])

function 校验无损JSON(值, 路径 = 'operation') {
  if (值 === undefined || typeof 值 === 'function' || typeof 值 === 'symbol' || typeof 值 === 'bigint') {
    throw new TypeError(`${路径} 不是 lossless JSON`)
  }
  if (typeof 值 === 'number' && !Number.isFinite(值)) throw new TypeError(`${路径} 含非有限数字`)
  if (Array.isArray(值)) {
    值.forEach((项, 下标) => 校验无损JSON(项, `${路径}[${下标}]`))
    return
  }
  if (值 !== null && typeof 值 === 'object') {
    for (const [键, 项] of Object.entries(值)) 校验无损JSON(项, `${路径}.${键}`)
  }
}

function 是安全整数(值) {
  return Number.isSafeInteger(值) && 值 >= 0
}

/**
 * journal 记录的结构校验。只校验状态机实际消费的结构，不要求记录保留已经从
 * 完成记录中裁剪的字段：done 允许没有 target，failed 仍应保留证据。
 */
export function 校验操作(值) {
  校验无损JSON(值)
  if (值 === null || typeof 值 !== 'object' || Array.isArray(值)) {
    throw new TypeError('session-editor operation 必须是对象')
  }
  for (const 字段 of ['requestId', 'sessionId', 'kind', 'phase']) {
    if (typeof 值[字段] !== 'string' || 值[字段] === '') {
      throw new TypeError(`session-editor operation.${字段} 必须是非空字符串`)
    }
  }
  if (!['delete-round', 'edit-round', 'edit-from-round', 'delete-session', 'move-session'].includes(值.kind)) {
    throw new TypeError(`未知 session-editor operation.kind: ${值.kind}`)
  }
  if (!阶段集合.has(值.phase)) throw new TypeError(`未知 session-editor operation.phase: ${值.phase}`)
  if (!Number.isSafeInteger(值.createdAt) || !Number.isSafeInteger(值.updatedAt)) {
    throw new TypeError('session-editor operation 时间戳无效')
  }
  if (值.kind === 'move-session') {
    if (typeof 值.workspaceId !== 'string' || 值.workspaceId === '') {
      throw new TypeError('session-editor operation.workspaceId 必须是非空字符串')
    }
  }
  if (['edit-round', 'edit-from-round'].includes(值.kind) && 值.text !== undefined && typeof 值.text !== 'string') {
    throw new TypeError('session-editor operation.text 必须是字符串')
  }
  // 目标证据是轮次操作的定位与对账凭据；done 记录已把结果固化进 result，可裁剪。
  if (值.target !== undefined) {
    const 目标 = 值.target
    if (目标 === null || typeof 目标 !== 'object' || Array.isArray(目标)) {
      throw new TypeError('session-editor operation.target 必须是对象')
    }
    if (!是安全整数(目标.startSeq) || !是安全整数(目标.endSeq) || 目标.startSeq > 目标.endSeq) {
      throw new TypeError('session-editor operation.target 区间无效')
    }
    if (!是安全整数(目标.turn)) throw new TypeError('session-editor operation.target.turn 无效')
  } else if (['delete-round', 'edit-round', 'edit-from-round'].includes(值.kind) && 值.phase !== 'done') {
    throw new TypeError('session-editor 轮次操作缺少 target 证据')
  }
  if (值.rewrite !== undefined) {
    const 重写 = 值.rewrite
    if (重写 === null || typeof 重写 !== 'object' || Array.isArray(重写)) {
      throw new TypeError('session-editor operation.rewrite 必须是对象')
    }
    if (typeof 重写.groupId !== 'string' || 重写.groupId === '') {
      throw new TypeError('session-editor operation.rewrite.groupId 必须是非空字符串')
    }
    if (typeof 重写.sourcePath !== 'string' || 重写.sourcePath === '') {
      throw new TypeError('session-editor operation.rewrite.sourcePath 必须是非空字符串')
    }
    if (重写.resumePhase !== undefined && !阶段集合.has(重写.resumePhase)) {
      throw new TypeError(`未知 session-editor operation.rewrite.resumePhase: ${重写.resumePhase}`)
    }
  }
  if (值.result !== undefined && (值.result === null || typeof 值.result !== 'object' || Array.isArray(值.result))) {
    throw new TypeError('session-editor operation.result 必须是对象')
  }
  if (值.deferred !== undefined && typeof 值.deferred !== 'boolean') {
    throw new TypeError('session-editor operation.deferred 必须是布尔值')
  }
  for (const 字段 of ['lastError', 'titleError', 'messageId', 'replacementMessageId', 'titleChange', 'clientTimeZone']) {
    if (值[字段] !== undefined && typeof 值[字段] !== 'string') {
      throw new TypeError(`session-editor operation.${字段} 必须是字符串`)
    }
  }
  for (const 字段 of ['titleSeq', 'replacementSeq']) {
    if (值[字段] !== undefined && !是安全整数(值[字段])) {
      throw new TypeError(`session-editor operation.${字段} 必须是非负安全整数`)
    }
  }
  return 值
}

/**
 * @param 宿主 Host 上下文。
 * @returns 当前插件实例独占的操作表；调用者负责 close()。
 */
export async function 打开操作存储(宿主) {
  const 域 = await 宿主.storageDomain.open({
    name: 'session_editor',
    version: 2,
    layout: 'per-record',
    // 损坏记录必须阻止启动，不能静默丢成“没有待办”。
    tables: { operations: { valueSchema: { parse: 校验操作 } } },
  })
  const 数据表 = 域.table('operations')
  let 已关闭 = false
  return {
    get(请求标识) {
      return 数据表.get(请求标识)
    },
    list() {
      return [...数据表.entries()].map(([, 操作]) => 操作)
    },
    async put(操作) {
      if (已关闭) throw new Error('session-editor 操作表已关闭')
      校验操作(操作)
      await 数据表.put(操作.requestId, 操作)
      return 操作
    },
    async update(请求标识, 变换) {
      if (已关闭) throw new Error('session-editor 操作表已关闭')
      return 数据表.update(请求标识, (当前) => {
        const 更新 = 变换(当前)
        校验操作(更新)
        return 更新
      })
    },
    async close() {
      if (已关闭) return
      已关闭 = true
      await 域.close()
    },
  }
}
