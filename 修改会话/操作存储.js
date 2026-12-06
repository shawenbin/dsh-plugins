/**
 * 持久操作表。DSH Domain 提供单写链与 durable read-modify-write，替代旧版
 * queue.json 的整文件覆盖。完成记录保留用于 requestId 重试对账。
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

function 校验操作(值) {
  校验无损JSON(值)
  if (值 === null || typeof 值 !== 'object' || Array.isArray(值)) {
    throw new TypeError('session-editor operation 必须是对象')
  }
  for (const 字段 of ['requestId', 'sessionId', 'kind', 'phase']) {
    if (typeof 值[字段] !== 'string' || 值[字段] === '') {
      throw new TypeError(`session-editor operation.${字段} 必须是非空字符串`)
    }
  }
  if (!['delete-round', 'edit-round', 'delete-session', 'move-session'].includes(值.kind)) {
    throw new TypeError(`未知 session-editor operation.kind: ${值.kind}`)
  }
  if (!阶段集合.has(值.phase)) throw new TypeError(`未知 session-editor operation.phase: ${值.phase}`)
  if (!Number.isSafeInteger(值.createdAt) || !Number.isSafeInteger(值.updatedAt)) {
    throw new TypeError('session-editor operation 时间戳无效')
  }
  return 值
}

/**
 * @param ctx Host 上下文。
 * @returns 当前插件实例独占的操作表；调用者负责 close()。
 */
export async function 打开操作存储(ctx) {
  const domain = await ctx.storageDomain.open({
    name: 'session_editor',
    version: 2,
    layout: 'per-record',
    // 损坏记录必须阻止启动，不能静默丢成“没有待办”。
    tables: { operations: { valueSchema: { parse: 校验操作 } } },
  })
  const table = domain.table('operations')
  let 已关闭 = false
  return {
    get(requestId) {
      return table.get(requestId)
    },
    list() {
      return [...table.entries()].map(([, 操作]) => 操作)
    },
    async put(操作) {
      if (已关闭) throw new Error('session-editor 操作表已关闭')
      校验操作(操作)
      await table.put(操作.requestId, 操作)
      return 操作
    },
    async update(requestId, 变换) {
      if (已关闭) throw new Error('session-editor 操作表已关闭')
      return table.update(requestId, (当前) => {
        const 更新 = 变换(当前)
        校验操作(更新)
        return 更新
      })
    },
    async close() {
      if (已关闭) return
      已关闭 = true
      await domain.close()
    },
  }
}
