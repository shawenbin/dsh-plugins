import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, mkdir, writeFile, readFile, rm, stat, readdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { apply } from '../宿主.js'

const 表面类型 = new Set(['system/message', 'developer/message', 'user/message', 'assistant/message', 'tool/result'])

function 初始事件() {
  return [
    { type: 'turn/start', seq: 0, time: 1000, data: { turn: 1 } },
    { type: 'user/message', seq: 1, time: 1001, surfaceOp: 'append', data: { id: 'u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '第一轮' }] } },
    { type: 'assistant/message', seq: 2, time: 1002, surfaceOp: 'append', data: { turn: 1, step: 1, message: { id: 'a1', role: 'assistant', content: [{ type: 'text', text: '回答一' }] }, stream: [] } },
    { type: 'turn/end', seq: 3, time: 1003, data: { turn: 1, reason: { kind: 'completed' } } },
    { type: 'turn/start', seq: 4, time: 1004, data: { turn: 2 } },
    { type: 'user/message', seq: 5, time: 1005, surfaceOp: 'append', data: { id: 'u2', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '第二轮' }] } },
    { type: 'assistant/message', seq: 6, time: 1006, surfaceOp: 'append', data: { turn: 2, step: 1, message: { id: 'a2', role: 'assistant', content: [{ type: 'text', text: '回答二' }] }, stream: [] } },
    { type: 'turn/end', seq: 7, time: 1007, data: { turn: 2, reason: { kind: 'completed' } } },
  ]
}

async function 创建夹具(t, 选项 = {}) {
  const 家目录 = await mkdtemp(path.join(os.tmpdir(), 'session-editor-host-'))
  t.after(() => rm(家目录, { recursive: true, force: true }))
  process.env.DSH_HOME = 家目录
  const 会话标识 = 'session-test'
  let 目录 = path.join(家目录, 'sessions', 'project', 会话标识)
  const 原始目录 = 目录
  await mkdir(目录, { recursive: true })
  await writeFile(path.join(目录, 'session.v4.jsonl.zstd'), 'fake')
  let 事件列表 = 选项.事件列表?.() ?? 初始事件()
  let 头信息 = { version: 4, id: 会话标识, createdAt: 1, cwd: 'D:\\原工作区', isSeeded: false }
  const 记录表 = 选项.记录表 ?? new Map()
  const 数据表 = {
    get: (键) => 记录表.get(键),
    entries: () => 记录表.entries(),
    put: async (键, 值) => {
      assert.equal(JSON.stringify(值).includes('undefined'), false)
      记录表.set(键, 值)
      if (值.phase === 'rewrite-durable' && 选项.落盘失败一次) {
        选项.落盘失败一次 = false
        throw new Error('模拟 durable 阶段硬崩溃')
      }
    },
    update: async (键, 变换) => { const 值 = 变换(记录表.get(键)); 记录表.set(键, 值); return 值 },
  }
  const 清理器列表 = []
  const 监听器表 = new Map()
  const 提问列表 = []
  let flush次数 = 0
  const 投影注册 = []
  const 缓存写入 = []
  let 活动会话
  const 会话 = {
    id: 会话标识,
    snapshotEvents: () => [...事件列表],
    append(类型, 数据, 表面选项) {
      if (类型 === 'session/title' && !['fallback', 'provider', 'user'].includes(数据?.source?.kind)) {
        throw new Error(`SessionTitleSource 不接受 ${String(数据?.source?.kind)}`)
      }
      if (表面类型.has(类型) && 表面选项 === undefined) {
        throw new Error(`session event "${类型}" is surface-eligible and requires a surfaceOp marker`)
      }
      const 事件 = { type: 类型, seq: 事件列表.length, time: 2000 + 事件列表.length, data: 数据, ...(表面选项 ?? {}) }
      事件列表.push(事件)
      return 事件
    },
  }
  活动会话 = 会话
  const 工作区列表 = [
    {
      id: 'w1', path: 'D:\\原工作区', title: '原', sessionIds: [会话标识],
      detachSession: async (标识) => { 工作区列表[0].sessionIds = 工作区列表[0].sessionIds.filter((候选) => 候选 !== 标识) },
      attachSession: async (标识) => { if (!工作区列表[0].sessionIds.includes(标识)) 工作区列表[0].sessionIds.push(标识) },
    },
    {
      id: 'w2', path: 'D:\\新工作区', title: '新', sessionIds: [],
      detachSession: async (标识) => { 工作区列表[1].sessionIds = 工作区列表[1].sessionIds.filter((候选) => 候选 !== 标识) },
      attachSession: async (标识) => { if (!工作区列表[1].sessionIds.includes(标识)) 工作区列表[1].sessionIds.push(标识) },
    },
  ]
  const 持久层 = {
    open: async (_标识, 访问方式) => ({
      header: 头信息, inheritedEventCount: 0,
      read: async () => ({ eventState: 'detached', events: [...事件列表] }),
      append: async (批次) => { 事件列表.push(...批次) },
      flush: async () => {}, close: async () => {}, access: 访问方式,
    }),
    stat: async () => existsSync(目录) ? { header: 头信息, revision: 'r1', location: { kind: 'jsonl', path: path.join(目录, 'session.v4.jsonl.zstd') } } : undefined,
    create: async (新头) => {
      头信息 = 新头
      事件列表 = []
      if (选项.按cwd建目录) {
        const 项目键 = 新头.cwd === 'D:\\原工作区' ? 'project' : (新头.cwd === 'D:\\新工作区' ? 'new' : 'third')
        目录 = path.join(家目录, 'sessions', 项目键, 会话标识)
      }
      await mkdir(目录, { recursive: true })
      await writeFile(path.join(目录, 'session.v4.jsonl.zstd'), 'new')
      return {
        header: 头信息, inheritedEventCount: 0,
        append: async (批次) => {
          if (选项.创建失败一次) { 选项.创建失败一次 = false; throw new Error('模拟候选写入失败') }
          事件列表.push(...批次)
        },
        flush: async () => {}, close: async () => {},
      }
    },
  }
  let 服务
  const 宿主 = {
    typert: { register: async () => () => {} },
    storageDomain: { open: async () => ({ table: () => 数据表, close: async () => {} }) },
    sessionPersistence: 持久层,
    sessionProjections: { register: async (定义) => { 投影注册.push(定义); return {} } },
    sessionProjectionCache: {
      write: async (预备) => {
        缓存写入.push(预备)
        if (选项.缓存失败次数 > 0) { 选项.缓存失败次数 -= 1; throw new Error('模拟投影缓存写失败') }
      },
    },
    sessionController: {
      prompt: async (请求) => {
        提问列表.push(请求)
        if (选项.提问失败次数 > 0) { 选项.提问失败次数 -= 1; throw new Error('模拟发送失败') }
        return { accepted: true }
      },
    },
    workspaceRegistry: {
      list: () => 工作区列表,
      get: (标识) => 工作区列表.find((项) => 项.id === 标识),
      archiveSession: async () => {},
      unarchiveSession: async () => {},
    },
    sessions: {
      get: () => 活动会话,
      flush: async () => {
        flush次数 += 1
        if (选项.刷新失败次数 > 0) { 选项.刷新失败次数 -= 1; throw new Error('模拟 replacement 持久化失败') }
        return true
      },
      prepare: (标识, 配置) => ({
        id: 标识,
        header: 配置.meta,
        inheritedEventCount: 配置.inheritedEventCount,
        options: 配置,
        snapshotEvents: () => [...配置.seed],
      }),
    },
    agents: { get: () => undefined },
    logger: { warn: () => {} },
    provide: (名称, 值) => { if (名称 === 'sessionEditor') 服务 = 值 },
    on: (名称, 函数) => { 监听器表.set(名称, 函数) },
    effect: (函数) => { const 清理函数 = 函数(); 清理器列表.push(清理函数); return 清理函数 },
  }
  await apply(宿主)
  t.after(async () => { for (const 清理函数 of 清理器列表.reverse()) if (typeof 清理函数 === 'function') await 清理函数() })
  /** 冷会话的待办失败只会进 se.log（调度层最多重试 5 次后放弃）；这里等待日志出现后再断言。 */
  async function 等待诊断(片段) {
    const 截止 = Date.now() + 3000
    let 文本 = ''
    while (Date.now() < 截止) {
      文本 = await readFile(path.join(家目录, 'storages', 'session-editor', 'se.log'), 'utf8').catch(() => '')
      if (文本.includes(片段)) return 文本
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    throw new Error(`等待诊断日志超时：${片段}\n${文本}`)
  }
  async function 等完成(请求标识) {
    const 截止 = Date.now() + 2000
    while (Date.now() < 截止) {
      if (记录表.get(请求标识)?.phase === 'done') return 记录表.get(请求标识)
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    const 诊断 = await readFile(path.join(家目录, 'storages', 'session-editor', 'se.log'), 'utf8').catch(() => '')
    throw new Error(`等待操作完成超时：${请求标识}；当前=${JSON.stringify(记录表.get(请求标识))}\n${诊断}`)
  }
  return {
    服务, 记录表, 事件列表: () => 事件列表, 头信息: () => 头信息, 工作区列表, 提问列表,
    flush次数: () => flush次数,
    投影: () => 投影注册.at(-1), 缓存写入,
    等待诊断,
    冷会话: () => { 活动会话 = undefined }, 恢复会话: () => { 活动会话 = 会话 },
    触发销毁: () => 监听器表.get('session/disposed')?.(会话),
    等完成, 目录, 原始目录, 当前目录: () => 目录,
    恢复源目录: () => { 目录 = 原始目录; 头信息 = { ...头信息, cwd: 'D:\\原工作区' } },
    家目录,
  }
}

test('RPC 删除整轮并延迟物理重写，重试不会重复删除', async (t) => {
  const 夹具 = await 创建夹具(t)
  const 请求标识 = 'request-delete-1'
  const 回复 = await 夹具.服务.execute({ op: 'delete-round', requestId: 请求标识, sessionId: 'session-test', messageId: 'u1' })
  assert.equal(回复.ok, true)
  assert.equal(回复.value.status, 'surface-committed')
  assert.equal(夹具.服务.typertRemote.service, 夹具.服务)
  assert.equal(夹具.服务.typertRemote.serviceKey, 'sessionEditor')
  assert.equal(夹具.服务.typertRemote.namespace, 'sessionEditor')
  assert.equal(夹具.投影().key, 'turnOutline')
  assert.equal(夹具.投影().stateVersion, 3)
  const 替换事件 = 夹具.事件列表().find((事件) => 事件.data?.id === `session-editor-${请求标识}`)
  assert.equal(替换事件.type, 'user/message')
  assert.deepEqual(替换事件.data.content, [])
  assert.deepEqual(替换事件.data.source.sessionEditor, { version: 1, startSeq: 0, endSeq: 3, tombstone: true })
  assert.equal(夹具.事件列表().some((事件) => 事件.type === 'command/run' || 事件.type === 'command/done'), false)

  夹具.冷会话(); 夹具.触发销毁()
  const 完成 = await 夹具.等完成(请求标识)
  assert.equal(完成.phase, 'done')
  assert.deepEqual(夹具.事件列表().map((事件) => 事件.seq), 夹具.事件列表().map((忽略, 下标) => 下标))
  assert.equal(夹具.事件列表().some((事件) => JSON.stringify(事件).includes('第一轮')), false)
  assert.equal(夹具.事件列表().some((事件) => 事件.data?.id === `session-editor-${请求标识}`), false)
  const 数量 = 夹具.事件列表().length
  const 重试 = await 夹具.服务.execute({ op: 'delete-round', requestId: 请求标识, sessionId: 'session-test', messageId: 'u1' })
  assert.equal(重试.ok, true)
  assert.equal(重试.value.status, 'done')
  assert.equal(夹具.事件列表().length, 数量)
})

test('已被压缩覆盖的轮次使用 append 删除标记，并在冷会话清除摘要链', async (t) => {
  const 夹具 = await 创建夹具(t, { 事件列表: () => [
    { type: 'turn/start', seq: 0, time: 1000, data: { turn: 1 } },
    { type: 'user/message', seq: 1, time: 1001, surfaceOp: 'append', data: { id: 'u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '压缩前的第一轮' }] } },
    { type: 'assistant/message', seq: 2, time: 1002, surfaceOp: 'append', data: { turn: 1, step: 1, message: { id: 'a1', role: 'assistant', content: [{ type: 'text', text: '旧回答' }] }, stream: [] } },
    { type: 'turn/end', seq: 3, time: 1003, data: { turn: 1, reason: { kind: 'completed' } } },
    { type: 'user/message', seq: 4, time: 1004, surfaceOp: { op: 'replace', startSeq: 1, endSeq: 2 }, sourceEventSeqs: [1, 2], data: { id: 'compact-1', role: 'user', source: { kind: 'compact-checkpoint', compactionId: 'c1' }, content: [{ type: 'text', text: '第一轮摘要' }] } },
    { type: 'turn/start', seq: 5, time: 1005, data: { turn: 2 } },
    { type: 'user/message', seq: 6, time: 1006, surfaceOp: 'append', data: { id: 'u2', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '保留的第二轮' }] } },
    { type: 'assistant/message', seq: 7, time: 1007, surfaceOp: 'append', data: { turn: 2, step: 1, message: { id: 'a2', role: 'assistant', content: [{ type: 'text', text: '保留回答' }] }, stream: [] } },
    { type: 'turn/end', seq: 8, time: 1008, data: { turn: 2, reason: { kind: 'completed' } } },
  ] })
  const 请求标识 = 'request-delete-compacted'
  const 回复 = await 夹具.服务.execute({ op: 'delete-round', requestId: 请求标识, sessionId: 'session-test', messageId: 'a1' })
  assert.equal(回复.ok, true)
  assert.equal(回复.value.deferred, true)
  assert.match(回复.value.message, /压缩摘要清理将在会话关闭后完成/)
  const 标记 = 夹具.事件列表().find((事件) => 事件.data?.id === `session-editor-${请求标识}`)
  assert.equal(标记.type, 'user/message')
  assert.equal(标记.surfaceOp, 'append')
  assert.deepEqual(标记.data.content, [])
  assert.deepEqual(标记.data.source.sessionEditor, { version: 1, startSeq: 0, endSeq: 3, deferred: true, tombstone: true })
  assert.equal(夹具.事件列表().some((事件) => 事件.data?.id === 'compact-1'), true, '活动阶段不伪装摘要已清理')

  夹具.冷会话(); 夹具.触发销毁()
  const 完成 = await 夹具.等完成(请求标识)
  assert.equal(完成.phase, 'done')
  assert.equal(夹具.事件列表().some((事件) => JSON.stringify(事件).includes('压缩前的第一轮')), false)
  assert.equal(夹具.事件列表().some((事件) => 事件.data?.id === 'compact-1'), false)
  assert.equal(夹具.事件列表().some((事件) => 事件.data?.id === `session-editor-${请求标识}`), false)
  assert.equal(夹具.事件列表().find((事件) => 事件.data?.message?.id === 'a2')?.data.turn, 1)
})

test('压缩轮次编辑只追加删除标记，新提问只由原生 prompt 发送', async (t) => {
  const 夹具 = await 创建夹具(t, { 事件列表: () => {
    const 事件列表 = 初始事件()
    事件列表.push({ type: 'user/message', seq: 8, time: 1008, surfaceOp: { op: 'replace', startSeq: 1, endSeq: 2 }, sourceEventSeqs: [1, 2], data: { id: 'compact-1', role: 'user', source: { kind: 'compact-checkpoint', compactionId: 'c1' }, content: [{ type: 'text', text: '第一轮摘要' }] } })
    return 事件列表
  } })
  const 请求标识 = 'request-edit-compacted'
  const 回复 = await 夹具.服务.execute({ op: 'edit-round', requestId: 请求标识, sessionId: 'session-test', messageId: 'a1', text: '新的提问' })
  assert.equal(回复.ok, true)
  assert.equal(回复.value.deferred, true)
  const 标记 = 夹具.事件列表().find((事件) => 事件.data?.id === `session-editor-${请求标识}`)
  assert.equal(标记.type, 'user/message')
  assert.equal(标记.surfaceOp, 'append')
  assert.deepEqual(标记.data.content, [])
  assert.equal(夹具.提问列表.length, 1)
  assert.equal(夹具.提问列表[0].content[0].text, '新的提问')
  assert.equal(夹具.事件列表().filter((事件) => 事件.data?.content?.[0]?.text === '新的提问').length, 0)
})

test('编辑发送失败后同 requestId 只补发，不重复替换', async (t) => {
  const 夹具 = await 创建夹具(t, { 提问失败次数: 1 })
  const 请求 = { op: 'edit-round', requestId: 'request-edit-1', sessionId: 'session-test', messageId: 'a1', text: '改写问题' }
  const 第一次 = await 夹具.服务.execute(请求)
  assert.equal(第一次.ok, false)
  assert.equal(第一次.error.code, 'prompt-failed', JSON.stringify(第一次))
  assert.equal(夹具.事件列表().filter((事件) => 事件.data?.id === `session-editor-${请求.requestId}`).length, 1)
  const 第二次 = await 夹具.服务.execute(请求)
  assert.equal(第二次.ok, true)
  assert.equal(第二次.value.status, 'prompt-accepted')
  assert.equal(夹具.事件列表().filter((事件) => 事件.data?.id === `session-editor-${请求.requestId}`).length, 1)
  assert.equal(夹具.提问列表.length, 2)
  assert.equal(夹具.提问列表[1].content[0].text, '改写问题')
})

test('删除一轮与移动会话独立执行，不互相吞任务', async (t) => {
  const 夹具 = await 创建夹具(t)
  await 夹具.服务.execute({ op: 'delete-round', requestId: 'request-round-move', sessionId: 'session-test', messageId: 'a1' })
  const 移动 = await 夹具.服务.execute({ op: 'move-session', requestId: 'request-move-1', sessionId: 'session-test', workspaceId: 'w2' })
  assert.equal(移动.ok, true)
  assert.equal(移动.value.status, 'queued')
  夹具.冷会话(); 夹具.触发销毁()
  await 夹具.等完成('request-round-move'); await 夹具.等完成('request-move-1')
  assert.equal(夹具.头信息().cwd, 'D:\\新工作区')
  assert.deepEqual(夹具.工作区列表[1].sessionIds, ['session-test'])
  assert.equal(夹具.事件列表().some((事件) => JSON.stringify(事件).includes('第一轮')), false)
})

test('崩溃在删除源目录之前时安全重试并完成', async (t) => {
  const 夹具 = await 创建夹具(t)
  const 请求标识 = 'request-crash-1'
  await 夹具.服务.execute({ op: 'delete-round', requestId: 请求标识, sessionId: 'session-test', messageId: 'a1' })
  const 操作 = 夹具.记录表.get(请求标识)
  // 模拟在 sourceRemoved 记账之前崩溃：源目录完好，重置后必须能安全重试。
  操作.phase = 'rewrite-started'
  操作.rewrite = { groupId: 'crash', sourcePath: path.join(夹具.目录, 'session.v4.jsonl.zstd'), resumePhase: 'surface-committed' }
  夹具.冷会话()
  夹具.触发销毁()
  const 完成 = await 夹具.等完成(请求标识)
  assert.equal(完成.phase, 'done')
  assert.equal((await stat(夹具.目录)).isDirectory(), true)
  assert.equal(夹具.事件列表().some((事件) => JSON.stringify(事件).includes('第一轮')), false)
})

test('源已删除且候选未校验时拒绝恢复，保留现场并暴露错误', async (t) => {
  const 夹具 = await 创建夹具(t)
  const 请求标识 = 'request-unrecoverable'
  await 夹具.服务.execute({ op: 'delete-round', requestId: 请求标识, sessionId: 'session-test', messageId: 'a1' })
  const 操作 = 夹具.记录表.get(请求标识)
  // 模拟源目录已删除、候选未通过 readback 的崩溃点：无备份可回滚，必须拒绝而不是猜删。
  操作.phase = 'rewrite-started'
  操作.rewrite = {
    groupId: 'lost', sourcePath: path.join(夹具.目录, 'session.v4.jsonl.zstd'),
    sourceRemoved: true, resumePhase: 'surface-committed',
  }
  夹具.冷会话()
  夹具.触发销毁()
  await new Promise((resolve) => setTimeout(resolve, 150))
  const 当前 = 夹具.记录表.get(请求标识)
  assert.equal(当前.phase, 'rewrite-started', '不可恢复时不得把操作重置或标记完成')
  assert.equal(当前.rewrite?.groupId, 'lost', 'journal 证据必须保留')
  const 日志 = await readFile(path.join(夹具.家目录, 'storages', 'session-editor', 'se.log'), 'utf8').catch(() => '')
  assert.equal(日志.includes('不可恢复'), true, `错误必须暴露到日志：${日志}`)
})

test('重写不产生任何备份目录', async (t) => {
  const 夹具 = await 创建夹具(t)
  const 请求标识 = 'request-no-backup'
  await 夹具.服务.execute({ op: 'delete-round', requestId: 请求标识, sessionId: 'session-test', messageId: 'a1' })
  夹具.冷会话(); 夹具.触发销毁()
  await 夹具.等完成(请求标识)
  const 全部 = await readdir(夹具.家目录, { recursive: true, withFileTypes: true })
  const 备份 = 全部.filter((条目) => 条目.name.includes('session-editor-backup') || 条目.name.includes('rewrite-backups'))
  assert.deepEqual(备份, [], '重写链路不得再产生任何备份目录')
  assert.equal(夹具.记录表.get(请求标识).rewrite, undefined, '完成后 journal 不得残留 rewrite 记录')
})

test('候选写入失败时源日志已删除且不恢复，错误写入操作记录', async (t) => {
  const 夹具 = await 创建夹具(t, { 创建失败一次: true })
  const 请求标识 = 'request-create-fail'
  await 夹具.服务.execute({ op: 'delete-round', requestId: 请求标识, sessionId: 'session-test', messageId: 'a1' })
  夹具.冷会话(); 夹具.触发销毁()
  await new Promise((resolve) => setTimeout(resolve, 150))
  const 当前 = 夹具.记录表.get(请求标识)
  assert.notEqual(当前.phase, 'done', '失败不得被掩盖成完成')
  assert.equal(typeof 当前.lastError, 'string', '错误必须写入操作记录')
  assert.equal(当前.lastError.includes('模拟候选写入失败'), true, `lastError=${当前.lastError}`)
  assert.equal(当前.rewrite?.sourceRemoved, true, '必须留下删除已开始的证据')
  const 全部 = await readdir(夹具.家目录, { recursive: true, withFileTypes: true })
  assert.deepEqual(全部.filter((条目) => 条目.name.includes('session-editor-backup')), [], '失败路径同样不得产生备份')
})

test('requestId 拒绝不同载荷，原生 prompt 使用独立派生键', async (t) => {
  const 夹具 = await 创建夹具(t, { 提问失败次数: 1 })
  const 请求 = { op: 'edit-round', requestId: 'request-payload-1', sessionId: 'session-test', messageId: 'a1', text: '原文本' }
  await 夹具.服务.execute(请求)
  const 冲突 = await 夹具.服务.execute({ ...请求, text: '不同文本' })
  assert.equal(冲突.ok, false)
  assert.equal(冲突.error.code, 'request-conflict')
  const 重试 = await 夹具.服务.execute(请求)
  assert.equal(重试.ok, true)
  assert.equal(夹具.提问列表[1].requestId, 'session-editor-prompt-request-payload-1')
  assert.equal(夹具.提问列表[1].content[0].text, '原文本')
})

test('连续多个 move 在同一冷会话窗口全部完成', async (t) => {
  const 夹具 = await 创建夹具(t, { 按cwd建目录: true })
  夹具.工作区列表.push({
    id: 'w3', path: 'D:\\第三工作区', title: '三', sessionIds: [],
    detachSession: async () => {},
    attachSession: async (标识) => { 夹具.工作区列表[2].sessionIds.push(标识) },
  })
  await 夹具.服务.execute({ op: 'move-session', requestId: 'request-move-a', sessionId: 'session-test', workspaceId: 'w2' })
  await 夹具.服务.execute({ op: 'move-session', requestId: 'request-move-b', sessionId: 'session-test', workspaceId: 'w3' })
  夹具.冷会话(); 夹具.触发销毁()
  await 夹具.等完成('request-move-a'); await 夹具.等完成('request-move-b')
  assert.equal(夹具.头信息().cwd, 'D:\\第三工作区')
  assert.deepEqual(夹具.工作区列表[2].sessionIds, ['session-test'])
  const 重试 = await 夹具.服务.execute({ op: 'move-session', requestId: 'request-move-a', sessionId: 'session-test', workspaceId: 'w2' })
  assert.equal(重试.ok, true)
  assert.equal(重试.value.status, 'done')
  assert.equal(typeof 重试.value.message, 'string')
})

test('跨 cwd 候选写入失败不再回滚：源已删除，现场保留并暴露错误', async (t) => {
  const 夹具 = await 创建夹具(t, { 按cwd建目录: true, 创建失败一次: true })
  夹具.冷会话()
  const 候选目录 = path.join(夹具.家目录, 'sessions', 'new', 'session-test')
  const 回复 = await 夹具.服务.execute({ op: 'move-session', requestId: 'request-candidate-fail', sessionId: 'session-test', workspaceId: 'w2' })
  assert.equal(回复.ok, false)
  const 操作 = 夹具.记录表.get('request-candidate-fail')
  assert.equal(操作.rewrite?.sourceRemoved, true, '必须留下删除已开始的证据')
  assert.equal(操作.lastError.includes('模拟候选写入失败'), true, `lastError=${操作.lastError}`)
  assert.equal(existsSync(夹具.原始目录), false, '无备份：源目录已删除且不再恢复')
  assert.equal(existsSync(候选目录), true, '候选现场必须保留，不得清理')
  // 重试必须继续失败并说明不可恢复，绝不能假装完成或悄悄重写半成品候选。
  const 重试 = await 夹具.服务.execute({ op: 'move-session', requestId: 'request-candidate-fail', sessionId: 'session-test', workspaceId: 'w2' })
  assert.equal(重试.ok, false, '不可恢复时重试必须继续失败')
  assert.equal(夹具.记录表.get('request-candidate-fail').phase, 'rewrite-started', '不得被重置或标记完成')
})

test('混合 rewrite 阶段按 group 收尾，不回滚已验证候选', async (t) => {
  const 夹具 = await 创建夹具(t, { 落盘失败一次: true })
  await 夹具.服务.execute({ op: 'delete-round', requestId: 'request-group-a', sessionId: 'session-test', messageId: 'a1' })
  await 夹具.服务.execute({ op: 'delete-round', requestId: 'request-group-b', sessionId: 'session-test', messageId: 'a2' })
  夹具.冷会话(); 夹具.触发销毁()
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.equal(夹具.记录表.get('request-group-a').phase, 'rewrite-durable')
  assert.equal(夹具.记录表.get('request-group-b').phase, 'rewrite-started')
  const 回复 = await 夹具.服务.execute({ op: 'delete-round', requestId: 'request-group-a', sessionId: 'session-test', messageId: 'a1' })
  assert.equal(回复.ok, true)
  assert.equal(回复.value.status, 'done')
  assert.equal(夹具.记录表.get('request-group-b').phase, 'done')
  assert.equal(夹具.事件列表().length, 0, '已 readback 的空日志不能被同组另一条 started 恢复成旧日志')
})

test('改写第一轮后标题使用原生合法的 provider 来源与新提问', async (t) => {
  // 原生只接受 fallback/provider/user；自定义 session-editor kind 会在标题快照复制时抛错。
  // 首轮区间包含受保护 system/message，所以这里按"只遮蔽用户消息"的真实形状构造首轮。
  const 夹具 = await 创建夹具(t, { 事件列表: () => [
    { type: 'turn/start', seq: 0, time: 1000, data: { turn: 1 } },
    { type: 'user/message', seq: 1, time: 1001, surfaceOp: 'append', data: { id: 'u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '第一轮' }] } },
    { type: 'assistant/message', seq: 2, time: 1002, surfaceOp: 'append', data: { turn: 1, step: 1, message: { id: 'a1', role: 'assistant', content: [{ type: 'text', text: '回答一' }] }, stream: [] } },
    { type: 'turn/end', seq: 3, time: 1003, data: { turn: 1, reason: { kind: 'completed' } } },
    { type: 'session/title', seq: 4, time: 1004, data: { title: '第一轮', messageSeqs: [1], source: { kind: 'fallback' } } },
  ] })
  const 请求标识 = 'request-edit-first'
  const 回复 = await 夹具.服务.execute({ op: 'edit-round', requestId: 请求标识, sessionId: 'session-test', messageId: 'u1', text: '改写后的第一轮问题' })
  assert.equal(回复.ok, true)
  assert.equal(回复.value.titleChange, 'regenerated')
  const 标题 = 夹具.事件列表().filter((事件) => 事件.type === 'session/title').at(-1)
  const 新提问 = 夹具.事件列表().find((事件) => 事件.data?.id === `session-editor-${请求标识}`)
  assert.deepEqual(标题.data, {
    title: '改写后的第一轮问题', messageSeqs: [新提问.seq],
    source: { kind: 'provider', provider: 'session-editor' },
  })
  assert.equal(回复.value.titleSeq, 标题.seq)
  assert.equal(标题.seq > 新提问.seq, true, '标题必须排在它引用的消息之后')
  // 不新增 fallback；原生 first-prompt 自动命名仍由其自身策略决定。
  assert.equal(夹具.事件列表().filter((事件) => 事件.type === 'session/title' && 事件.data.source.kind === 'fallback').length, 1)
})

test('改写后续轮次或用户自定义标题时保持原标题不变', async (t) => {
  const 夹具 = await 创建夹具(t, { 事件列表: () => {
    const 事件列表 = 初始事件()
    事件列表.push({ type: 'session/title', seq: 8, time: 1008, data: { title: '自动命名的标题', messageSeqs: [1], source: { kind: 'provider', provider: 'p' } } })
    return 事件列表
  } })
  await 夹具.服务.execute({ op: 'edit-round', requestId: 'request-edit-second', sessionId: 'session-test', messageId: 'u2', text: '改写第二轮' })
  const 标题事件 = 夹具.事件列表().filter((事件) => 事件.type === 'session/title')
  assert.equal(标题事件.length, 1, '锚点仍存活时不得追加新标题')
  assert.equal(标题事件[0].data.title, '自动命名的标题')

  const 用户标题夹具 = await 创建夹具(t, { 事件列表: () => {
    const 事件列表 = 初始事件()
    事件列表.push({ type: 'session/title', seq: 8, time: 1008, data: { title: '我起的名字', messageSeqs: [], source: { kind: 'user' } } })
    return 事件列表
  } })
  await 用户标题夹具.服务.execute({ op: 'edit-round', requestId: 'request-edit-renamed', sessionId: 'session-test', messageId: 'u1', text: '改写第一轮' })
  const 用户标题 = 用户标题夹具.事件列表().filter((事件) => 事件.type === 'session/title')
  assert.equal(用户标题.length, 1)
  assert.deepEqual(用户标题[0].data.source, { kind: 'user' })
})

test('冷会话恢复失败时错误进日志，不静默吞掉', async (t) => {
  // 冷会话没有后续调度窗口：恢复失败必须落到 se.log，而不是变成无人观察的拒绝。
  const 夹具 = await 创建夹具(t, { 按cwd建目录: true, 创建失败一次: true })
  const 移动 = await 夹具.服务.execute({ op: 'move-session', requestId: 'request-move-fail', sessionId: 'session-test', workspaceId: 'w2' })
  assert.equal(移动.ok, true)
  夹具.冷会话(); 夹具.触发销毁()
  const 日志 = await 夹具.等待诊断('清理失败 session-test：模拟候选写入失败')
  assert.match(日志, /清理失败 session-test：模拟候选写入失败/u)
  assert.equal(夹具.记录表.get('request-move-fail').phase !== 'done', true)
})

test('目录已不存在时删除会话仍能幂等完成', async (t) => {
  const 夹具 = await 创建夹具(t)
  夹具.冷会话()
  await rm(夹具.原始目录, { recursive: true, force: true })
  const 回复 = await 夹具.服务.execute({ op: 'delete-session', requestId: 'request-delete-absent', sessionId: 'session-test' })
  assert.equal(回复.ok, true)
  assert.equal(回复.value.status, 'done')
  assert.equal(typeof 回复.value.message, 'string')
  const 重试 = await 夹具.服务.execute({ op: 'delete-session', requestId: 'request-delete-absent', sessionId: 'session-test' })
  assert.equal(重试.ok, true)
  assert.equal(重试.value.status, 'done')
})

test('活动会话绝不执行目录删除或重写', async (t) => {
  const 夹具 = await 创建夹具(t)
  const 请求标识 = 'request-active-recovery'
  await 夹具.服务.execute({ op: 'delete-round', requestId: 请求标识, sessionId: 'session-test', messageId: 'a1' })
  const 操作 = 夹具.记录表.get(请求标识)
  操作.phase = 'rewrite-started'
  操作.rewrite = {
    groupId: 'active', sourcePath: path.join(夹具.目录, 'session.v4.jsonl.zstd'),
    sourceRemoved: true, resumePhase: 'surface-committed',
  }
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.equal(existsSync(夹具.目录), true, '活动状态不得 rm 原目录')
  assert.equal(existsSync(path.join(夹具.目录, 'session.v4.jsonl.zstd')), true, '活动状态不得改动源日志')
})

test('再次编辑 replacement 仍锁定原始轮次，不误删下一轮', async (t) => {
  const 夹具 = await 创建夹具(t)
  const 第一次 = await 夹具.服务.execute({
    op: 'edit-round', requestId: 'request-edit-chain-1', sessionId: 'session-test', messageId: 'u1', text: '第一次改写',
  })
  assert.equal(第一次.ok, true)
  const 首个替换 = 夹具.事件列表().find((事件) => 事件.data?.id === 'session-editor-request-edit-chain-1')
  const 第二次 = await 夹具.服务.execute({
    op: 'edit-round', requestId: 'request-edit-chain-2', sessionId: 'session-test',
    messageId: 首个替换.data.id, text: '第二次改写',
  })
  assert.equal(第二次.ok, true, JSON.stringify(第二次))
  const 操作 = 夹具.记录表.get('request-edit-chain-2')
  assert.equal(操作.target.turn, 1)
  assert.equal(操作.target.startSeq, 0)
  assert.equal(操作.target.endSeq, 3)
  assert.deepEqual(操作.target.replacementSeqs, [首个替换.seq])
  const 新替换 = 夹具.事件列表().find((事件) => 事件.data?.id === 'session-editor-request-edit-chain-2')
  assert.deepEqual(新替换.surfaceOp, { op: 'replace', startSeq: 首个替换.seq, endSeq: 首个替换.seq })

  夹具.冷会话(); 夹具.触发销毁()
  await 夹具.等完成('request-edit-chain-1'); await 夹具.等完成('request-edit-chain-2')
  assert.equal(夹具.事件列表().some((事件) => 事件.data?.id === 'u2'), true, '下一轮必须保留')
  assert.equal(夹具.事件列表().some((事件) => JSON.stringify(事件).includes('第一次改写')), false)
  assert.equal(夹具.事件列表().some((事件) => JSON.stringify(事件).includes('第二次改写')), false)
})

test('编辑 prompt 未接受时冷清理不得标记完成，恢复后仍能补发', async (t) => {
  const 夹具 = await 创建夹具(t, { 提问失败次数: 1 })
  const 请求 = { op: 'edit-round', requestId: 'request-prompt-pending', sessionId: 'session-test', messageId: 'u1', text: '补发问题' }
  const 第一次 = await 夹具.服务.execute(请求)
  assert.equal(第一次.ok, false)
  assert.equal(第一次.error.code, 'prompt-failed')
  夹具.冷会话(); 夹具.触发销毁()
  await new Promise((resolve) => setTimeout(resolve, 80))
  assert.equal(夹具.记录表.get(请求.requestId).phase, 'surface-committed')
  assert.equal(夹具.事件列表().some((事件) => 事件.data?.id === 'u1'), true, 'prompt 未接受时暂不物理收尾')

  夹具.恢复会话()
  const 第二次 = await 夹具.服务.execute(请求)
  assert.equal(第二次.ok, true, JSON.stringify(第二次))
  assert.equal(夹具.提问列表.length, 2)
  夹具.冷会话(); 夹具.触发销毁()
  await 夹具.等完成(请求.requestId)
  assert.equal(夹具.记录表.get(请求.requestId).phase, 'done')
})

test('prepared 崩溃点从 replacementMessageId 对账并继续物理清理', async (t) => {
  const 夹具 = await 创建夹具(t)
  const 请求标识 = 'request-prepared-reconcile'
  await 夹具.服务.execute({ op: 'delete-round', requestId: 请求标识, sessionId: 'session-test', messageId: 'u1' })
  const 操作 = 夹具.记录表.get(请求标识)
  操作.phase = 'prepared'
  delete 操作.replacementSeq
  夹具.冷会话(); 夹具.触发销毁()
  await 夹具.等完成(请求标识)
  assert.equal(夹具.记录表.get(请求标识).phase, 'done')
  assert.equal(夹具.事件列表().some((事件) => 事件.data?.id === 'u1'), false)
  assert.equal(夹具.事件列表().some((事件) => 事件.data?.id === 'u2'), true)
})

test('物理重写后以完整新日志重建投影缓存', async (t) => {
  const 夹具 = await 创建夹具(t)
  const 请求标识 = 'request-cache-refresh'
  await 夹具.服务.execute({ op: 'delete-round', requestId: 请求标识, sessionId: 'session-test', messageId: 'u1' })
  夹具.冷会话(); 夹具.触发销毁()
  await 夹具.等完成(请求标识)
  assert.equal(夹具.缓存写入.length, 1)
  assert.deepEqual(夹具.缓存写入[0].snapshotEvents(), 夹具.事件列表())
  assert.equal(夹具.缓存写入[0].options.eventState, 'detached')
})

test('候选已校验但缓存写失败时保留日志并恢复缓存收尾', async (t) => {
  const 夹具 = await 创建夹具(t, { 缓存失败次数: 1 })
  const 请求 = { op: 'delete-round', requestId: 'request-cache-retry', sessionId: 'session-test', messageId: 'u1' }
  await 夹具.服务.execute(请求)
  夹具.冷会话(); 夹具.触发销毁()
  await 夹具.等待诊断('模拟投影缓存写失败')
  const 中间 = 夹具.记录表.get(请求.requestId)
  assert.equal(中间.rewrite?.verified, true)
  assert.equal(中间.rewrite?.cacheRefreshed, undefined)
  const 重试 = await 夹具.服务.execute(请求)
  assert.equal(重试.ok, true, JSON.stringify(重试))
  assert.equal(重试.value.status, 'done')
  assert.equal(夹具.缓存写入.length, 2)
  assert.deepEqual(夹具.缓存写入.at(-1).snapshotEvents(), 夹具.事件列表())
})

test('sourceRemoved 记账后 rm 前崩溃可凭 revision 安全重试', async (t) => {
  const 夹具 = await 创建夹具(t)
  const 请求标识 = 'request-before-rm'
  await 夹具.服务.execute({ op: 'delete-round', requestId: 请求标识, sessionId: 'session-test', messageId: 'u1' })
  const 操作 = 夹具.记录表.get(请求标识)
  操作.phase = 'rewrite-started'
  操作.rewrite = {
    groupId: 'before-rm', sourcePath: path.join(夹具.目录, 'session.v4.jsonl.zstd'), sourceRevision: 'r1',
    sourceRemoved: true, resumePhase: 'surface-committed',
  }
  夹具.冷会话(); 夹具.触发销毁()
  await 夹具.等完成(请求标识)
  assert.equal(夹具.事件列表().some((事件) => 事件.data?.id === 'u1'), false)
  assert.equal(夹具.事件列表().some((事件) => 事件.data?.id === 'u2'), true)
})

test('运行中的轮次明确拒绝编辑和删除，不写墓碑或待办', async (t) => {
  const 夹具 = await 创建夹具(t, { 事件列表: () => 初始事件().slice(0, 3) })
  const 读取 = await 夹具.服务.execute({ op: 'round-info', sessionId: 'session-test', messageId: 'u1' })
  assert.equal(读取.ok, false)
  assert.equal(读取.error.code, 'turn-active')
  const 删除 = await 夹具.服务.execute({ op: 'delete-round', requestId: 'request-active-turn', sessionId: 'session-test', messageId: 'u1' })
  assert.equal(删除.ok, false)
  assert.equal(删除.error.code, 'turn-active')
  assert.equal(夹具.记录表.size, 0)
  assert.equal(夹具.事件列表().some((事件) => String(事件.data?.id ?? '').startsWith('session-editor-')), false)
})

test('等待补发的编辑会暂停同 Session 其它重写，接受后统一收尾', async (t) => {
  const 夹具 = await 创建夹具(t, { 提问失败次数: 1 })
  const 请求 = { op: 'edit-round', requestId: 'request-pending-a', sessionId: 'session-test', messageId: 'u1', text: 'A 新提问' }
  await 夹具.服务.execute(请求)
  await 夹具.服务.execute({ op: 'delete-round', requestId: 'request-delete-b', sessionId: 'session-test', messageId: 'u2' })
  夹具.冷会话(); 夹具.触发销毁()
  await new Promise((resolve) => setTimeout(resolve, 80))
  assert.equal(夹具.记录表.get(请求.requestId).phase, 'surface-committed')
  assert.equal(夹具.记录表.get('request-delete-b').phase, 'surface-committed', '其它删除不得先把 pending 编辑的证据重编号')
  assert.equal(夹具.事件列表().some((事件) => 事件.data?.id === 'u1'), true)
  assert.equal(夹具.事件列表().some((事件) => 事件.data?.id === 'u2'), true)

  夹具.恢复会话()
  const 补发 = await 夹具.服务.execute(请求)
  assert.equal(补发.ok, true, JSON.stringify(补发))
  夹具.冷会话(); 夹具.触发销毁()
  await 夹具.等完成(请求.requestId); await 夹具.等完成('request-delete-b')
  assert.equal(夹具.事件列表().some((事件) => 事件.data?.id === 'u1'), false)
  assert.equal(夹具.事件列表().some((事件) => 事件.data?.id === 'u2'), false)
})

test('prepared 同进程重试先重新 flush，再提升 surface-committed', async (t) => {
  const 夹具 = await 创建夹具(t, { 刷新失败次数: 1 })
  const 请求 = { op: 'delete-round', requestId: 'request-flush-reconcile', sessionId: 'session-test', messageId: 'u1' }
  const 第一次 = await 夹具.服务.execute(请求)
  assert.equal(第一次.ok, false)
  assert.match(第一次.error.message, /模拟 replacement 持久化失败/)
  assert.equal(夹具.记录表.get(请求.requestId).phase, 'prepared')
  assert.equal(夹具.flush次数(), 1)
  const 第二次 = await 夹具.服务.execute(请求)
  assert.equal(第二次.ok, true, JSON.stringify(第二次))
  assert.equal(夹具.flush次数(), 2, '已有 live replacement 不能跳过 durable 屏障')
  assert.equal(夹具.记录表.get(请求.requestId).phase, 'surface-committed')
  assert.equal(夹具.事件列表().filter((事件) => 事件.data?.id === `session-editor-${请求.requestId}`).length, 1)
})
