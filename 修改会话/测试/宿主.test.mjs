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
  const home = await mkdtemp(path.join(os.tmpdir(), 'session-editor-host-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  process.env.DSH_HOME = home
  const sessionId = 'session-test'
  let 目录 = path.join(home, 'sessions', 'project', sessionId)
  const 原始目录 = 目录
  await mkdir(目录, { recursive: true })
  await writeFile(path.join(目录, 'session.v4.jsonl.zstd'), 'fake')
  let events = 选项.events?.() ?? 初始事件()
  let header = { version: 4, id: sessionId, createdAt: 1, cwd: 'D:\\原工作区', isSeeded: false }
  const records = 选项.records ?? new Map()
  const table = {
    get: (key) => records.get(key),
    entries: () => records.entries(),
    put: async (key, value) => {
      assert.equal(JSON.stringify(value).includes('undefined'), false)
      records.set(key, value)
      if (value.phase === 'rewrite-durable' && 选项.durableFailureOnce) {
        选项.durableFailureOnce = false
        throw new Error('模拟 durable 阶段硬崩溃')
      }
    },
    update: async (key, fn) => { const value = fn(records.get(key)); records.set(key, value); return value },
  }
  const effects = []
  const listeners = new Map()
  const prompts = []
  const 投影注册 = []
  let live
  const session = {
    id: sessionId,
    snapshotEvents: () => [...events],
    append(type, data, options) {
      if (表面类型.has(type) && options === undefined) {
        throw new Error(`session event "${type}" is surface-eligible and requires a surfaceOp marker`)
      }
      const event = { type, seq: events.length, time: 2000 + events.length, data, ...(options ?? {}) }
      events.push(event)
      return event
    },
  }
  live = session
  const workspaces = [
    {
      id: 'w1', path: 'D:\\原工作区', title: '原', sessionIds: [sessionId],
      detachSession: async (id) => { workspaces[0].sessionIds = workspaces[0].sessionIds.filter((x) => x !== id) },
      attachSession: async (id) => { if (!workspaces[0].sessionIds.includes(id)) workspaces[0].sessionIds.push(id) },
    },
    {
      id: 'w2', path: 'D:\\新工作区', title: '新', sessionIds: [],
      detachSession: async (id) => { workspaces[1].sessionIds = workspaces[1].sessionIds.filter((x) => x !== id) },
      attachSession: async (id) => { if (!workspaces[1].sessionIds.includes(id)) workspaces[1].sessionIds.push(id) },
    },
  ]
  const persistence = {
    open: async (_id, access) => ({
      header, inheritedEventCount: 0,
      read: async () => ({ events: [...events] }),
      append: async (批次) => { events.push(...批次) },
      flush: async () => {}, close: async () => {}, access,
    }),
    stat: async () => existsSync(目录) ? { header, revision: 'r1', location: { kind: 'jsonl', path: path.join(目录, 'session.v4.jsonl.zstd') } } : undefined,
    create: async (新头) => {
      header = 新头
      events = []
      if (选项.按cwd建目录) {
        const projectKey = 新头.cwd === 'D:\\原工作区' ? 'project' : (新头.cwd === 'D:\\新工作区' ? 'new' : 'third')
        目录 = path.join(home, 'sessions', projectKey, sessionId)
      }
      await mkdir(目录, { recursive: true })
      await writeFile(path.join(目录, 'session.v4.jsonl.zstd'), 'new')
      return {
        header, inheritedEventCount: 0,
        append: async (批次) => {
          if (选项.createFailureOnce) { 选项.createFailureOnce = false; throw new Error('模拟候选写入失败') }
          events.push(...批次)
        },
        flush: async () => {}, close: async () => {},
      }
    },
  }
  let service
  const ctx = {
    typert: { register: async () => () => {} },
    storageDomain: { open: async () => ({ table: () => table, close: async () => {} }) },
    sessionPersistence: persistence,
    sessionProjections: { register: async (definition) => { 投影注册.push(definition); return {} } },
    sessionController: {
      prompt: async (request) => {
        prompts.push(request)
        if (选项.promptFailures > 0) { 选项.promptFailures -= 1; throw new Error('模拟发送失败') }
        return { accepted: true }
      },
    },
    workspaceRegistry: {
      list: () => workspaces,
      get: (id) => workspaces.find((项) => 项.id === id),
      archiveSession: async () => {},
      unarchiveSession: async () => {},
    },
    sessions: { get: () => live, flush: async () => true },
    agents: { get: () => undefined },
    logger: { warn: () => {} },
    provide: (name, value) => { if (name === 'sessionEditor') service = value },
    on: (name, fn) => { listeners.set(name, fn) },
    effect: (fn) => { const dispose = fn(); effects.push(dispose); return dispose },
  }
  await apply(ctx)
  t.after(async () => { for (const dispose of effects.reverse()) if (typeof dispose === 'function') await dispose() })
  /** 冷会话的待办失败只会进 se.log（调度层最多重试 5 次后放弃）；这里等待日志出现后再断言。 */
  async function 等待诊断(片段) {
    const 截止 = Date.now() + 3000
    let 文本 = ''
    while (Date.now() < 截止) {
      文本 = await readFile(path.join(home, 'storages', 'session-editor', 'se.log'), 'utf8').catch(() => '')
      if (文本.includes(片段)) return 文本
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    throw new Error(`等待诊断日志超时：${片段}\n${文本}`)
  }
  async function 等完成(requestId) {
    const 截止 = Date.now() + 2000
    while (Date.now() < 截止) {
      if (records.get(requestId)?.phase === 'done') return records.get(requestId)
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    const 诊断 = await readFile(path.join(home, 'storages', 'session-editor', 'se.log'), 'utf8').catch(() => '')
    throw new Error(`等待操作完成超时：${requestId}；当前=${JSON.stringify(records.get(requestId))}\n${诊断}`)
  }
  return {
    service, records, events: () => events, header: () => header, workspaces, prompts,
    投影: () => 投影注册.at(-1),
    等待诊断,
    冷会话: () => { live = undefined }, 恢复会话: () => { live = session },
    disposed: () => listeners.get('session/disposed')?.(session),
    等完成, 目录, 原始目录, 当前目录: () => 目录,
    恢复源目录: () => { 目录 = 原始目录; header = { ...header, cwd: 'D:\\原工作区' } },
    home,
  }
}

test('RPC 删除整轮并延迟物理重写，重试不会重复删除', async (t) => {
  const f = await 创建夹具(t)
  const requestId = 'request-delete-1'
  const 回复 = await f.service.execute({ op: 'delete-round', requestId, sessionId: 'session-test', messageId: 'u1' })
  assert.equal(回复.ok, true)
  assert.equal(回复.value.status, 'surface-committed')
  assert.equal(f.service.typertRemote.service, f.service)
  assert.equal(f.service.typertRemote.serviceKey, 'sessionEditor')
  assert.equal(f.service.typertRemote.namespace, 'sessionEditor')
  assert.equal(f.投影().key, 'turnOutline')
  assert.equal(f.投影().stateVersion, 3)
  const replacement = f.events().find((event) => event.data?.id === `session-editor-${requestId}`)
  assert.equal(replacement.type, 'user/message')
  assert.deepEqual(replacement.data.content, [])
  assert.deepEqual(replacement.data.source.sessionEditor, { version: 1, startSeq: 0, endSeq: 3, tombstone: true })
  assert.equal(f.events().some((event) => event.type === 'command/run' || event.type === 'command/done'), false)

  f.冷会话(); f.disposed()
  const 完成 = await f.等完成(requestId)
  assert.equal(完成.phase, 'done')
  assert.deepEqual(f.events().map((event) => event.seq), f.events().map((_, index) => index))
  assert.equal(f.events().some((event) => JSON.stringify(event).includes('第一轮')), false)
  assert.equal(f.events().some((event) => event.data?.id === `session-editor-${requestId}`), false)
  const 数量 = f.events().length
  const 重试 = await f.service.execute({ op: 'delete-round', requestId, sessionId: 'session-test', messageId: 'u1' })
  assert.equal(重试.ok, true)
  assert.equal(重试.value.status, 'done')
  assert.equal(f.events().length, 数量)
})

test('已被压缩覆盖的轮次使用 append 删除标记，并在冷会话清除摘要链', async (t) => {
  const f = await 创建夹具(t, { events: () => [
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
  const requestId = 'request-delete-compacted'
  const 回复 = await f.service.execute({ op: 'delete-round', requestId, sessionId: 'session-test', messageId: 'a1' })
  assert.equal(回复.ok, true)
  assert.equal(回复.value.deferred, true)
  assert.match(回复.value.message, /压缩摘要清理将在会话关闭后完成/)
  const 标记 = f.events().find((event) => event.data?.id === `session-editor-${requestId}`)
  assert.equal(标记.type, 'user/message')
  assert.equal(标记.surfaceOp, 'append')
  assert.deepEqual(标记.data.content, [])
  assert.deepEqual(标记.data.source.sessionEditor, { version: 1, startSeq: 0, endSeq: 3, deferred: true, tombstone: true })
  assert.equal(f.events().some((event) => event.data?.id === 'compact-1'), true, '活动阶段不伪装摘要已清理')

  f.冷会话(); f.disposed()
  const 完成 = await f.等完成(requestId)
  assert.equal(完成.phase, 'done')
  assert.equal(f.events().some((event) => JSON.stringify(event).includes('压缩前的第一轮')), false)
  assert.equal(f.events().some((event) => event.data?.id === 'compact-1'), false)
  assert.equal(f.events().some((event) => event.data?.id === `session-editor-${requestId}`), false)
  assert.equal(f.events().find((event) => event.data?.message?.id === 'a2')?.data.turn, 1)
})

test('压缩轮次编辑只追加删除标记，新提问只由原生 prompt 发送', async (t) => {
  const f = await 创建夹具(t, { events: () => {
    const events = 初始事件()
    events.push({ type: 'user/message', seq: 8, time: 1008, surfaceOp: { op: 'replace', startSeq: 1, endSeq: 2 }, sourceEventSeqs: [1, 2], data: { id: 'compact-1', role: 'user', source: { kind: 'compact-checkpoint', compactionId: 'c1' }, content: [{ type: 'text', text: '第一轮摘要' }] } })
    return events
  } })
  const requestId = 'request-edit-compacted'
  const 回复 = await f.service.execute({ op: 'edit-round', requestId, sessionId: 'session-test', messageId: 'a1', text: '新的提问' })
  assert.equal(回复.ok, true)
  assert.equal(回复.value.deferred, true)
  const 标记 = f.events().find((event) => event.data?.id === `session-editor-${requestId}`)
  assert.equal(标记.type, 'user/message')
  assert.equal(标记.surfaceOp, 'append')
  assert.deepEqual(标记.data.content, [])
  assert.equal(f.prompts.length, 1)
  assert.equal(f.prompts[0].content[0].text, '新的提问')
  assert.equal(f.events().filter((event) => event.data?.content?.[0]?.text === '新的提问').length, 0)
})

test('编辑发送失败后同 requestId 只补发，不重复替换', async (t) => {
  const f = await 创建夹具(t, { promptFailures: 1 })
  const request = { op: 'edit-round', requestId: 'request-edit-1', sessionId: 'session-test', messageId: 'a1', text: '改写问题' }
  const 第一次 = await f.service.execute(request)
  assert.equal(第一次.ok, false)
  assert.equal(第一次.error.code, 'prompt-failed', JSON.stringify(第一次))
  assert.equal(f.events().filter((event) => event.data?.id === `session-editor-${request.requestId}`).length, 1)
  const 第二次 = await f.service.execute(request)
  assert.equal(第二次.ok, true)
  assert.equal(第二次.value.status, 'prompt-accepted')
  assert.equal(f.events().filter((event) => event.data?.id === `session-editor-${request.requestId}`).length, 1)
  assert.equal(f.prompts.length, 2)
  assert.equal(f.prompts[1].content[0].text, '改写问题')
})

test('删除一轮与移动会话独立执行，不互相吞任务', async (t) => {
  const f = await 创建夹具(t)
  await f.service.execute({ op: 'delete-round', requestId: 'request-round-move', sessionId: 'session-test', messageId: 'a1' })
  const 移动 = await f.service.execute({ op: 'move-session', requestId: 'request-move-1', sessionId: 'session-test', workspaceId: 'w2' })
  assert.equal(移动.ok, true)
  assert.equal(移动.value.status, 'queued')
  f.冷会话(); f.disposed()
  await f.等完成('request-round-move'); await f.等完成('request-move-1')
  assert.equal(f.header().cwd, 'D:\\新工作区')
  assert.deepEqual(f.workspaces[1].sessionIds, ['session-test'])
  assert.equal(f.events().some((event) => JSON.stringify(event).includes('第一轮')), false)
})

test('崩溃在删除源目录之前时安全重试并完成', async (t) => {
  const f = await 创建夹具(t)
  const requestId = 'request-crash-1'
  await f.service.execute({ op: 'delete-round', requestId, sessionId: 'session-test', messageId: 'a1' })
  const 操作 = f.records.get(requestId)
  // 模拟在 sourceRemoved 记账之前崩溃：源目录完好，重置后必须能安全重试。
  操作.phase = 'rewrite-started'
  操作.rewrite = { groupId: 'crash', sourcePath: path.join(f.目录, 'session.v4.jsonl.zstd'), resumePhase: 'surface-committed' }
  f.冷会话()
  f.disposed()
  const 完成 = await f.等完成(requestId)
  assert.equal(完成.phase, 'done')
  assert.equal((await stat(f.目录)).isDirectory(), true)
  assert.equal(f.events().some((event) => JSON.stringify(event).includes('第一轮')), false)
})

test('源已删除且候选未校验时拒绝恢复，保留现场并暴露错误', async (t) => {
  const f = await 创建夹具(t)
  const requestId = 'request-unrecoverable'
  await f.service.execute({ op: 'delete-round', requestId, sessionId: 'session-test', messageId: 'a1' })
  const 操作 = f.records.get(requestId)
  // 模拟源目录已删除、候选未通过 readback 的崩溃点：无备份可回滚，必须拒绝而不是猜删。
  操作.phase = 'rewrite-started'
  操作.rewrite = {
    groupId: 'lost', sourcePath: path.join(f.目录, 'session.v4.jsonl.zstd'),
    sourceRemoved: true, resumePhase: 'surface-committed',
  }
  f.冷会话()
  f.disposed()
  await new Promise((resolve) => setTimeout(resolve, 150))
  const 当前 = f.records.get(requestId)
  assert.equal(当前.phase, 'rewrite-started', '不可恢复时不得把操作重置或标记完成')
  assert.equal(当前.rewrite?.groupId, 'lost', 'journal 证据必须保留')
  const 日志 = await readFile(path.join(f.home, 'storages', 'session-editor', 'se.log'), 'utf8').catch(() => '')
  assert.equal(日志.includes('不可恢复'), true, `错误必须暴露到日志：${日志}`)
})

test('重写不产生任何备份目录', async (t) => {
  const f = await 创建夹具(t)
  const requestId = 'request-no-backup'
  await f.service.execute({ op: 'delete-round', requestId, sessionId: 'session-test', messageId: 'a1' })
  f.冷会话(); f.disposed()
  await f.等完成(requestId)
  const 全部 = await readdir(f.home, { recursive: true, withFileTypes: true })
  const 备份 = 全部.filter((条目) => 条目.name.includes('session-editor-backup') || 条目.name.includes('rewrite-backups'))
  assert.deepEqual(备份, [], '重写链路不得再产生任何备份目录')
  assert.equal(f.records.get(requestId).rewrite, undefined, '完成后 journal 不得残留 rewrite 记录')
})

test('候选写入失败时源日志已删除且不恢复，错误写入操作记录', async (t) => {
  const f = await 创建夹具(t, { createFailureOnce: true })
  const requestId = 'request-create-fail'
  await f.service.execute({ op: 'delete-round', requestId, sessionId: 'session-test', messageId: 'a1' })
  f.冷会话(); f.disposed()
  await new Promise((resolve) => setTimeout(resolve, 150))
  const 当前 = f.records.get(requestId)
  assert.notEqual(当前.phase, 'done', '失败不得被掩盖成完成')
  assert.equal(typeof 当前.lastError, 'string', '错误必须写入操作记录')
  assert.equal(当前.lastError.includes('模拟候选写入失败'), true, `lastError=${当前.lastError}`)
  assert.equal(当前.rewrite?.sourceRemoved, true, '必须留下源已删除的证据')
  const 全部 = await readdir(f.home, { recursive: true, withFileTypes: true })
  assert.deepEqual(全部.filter((条目) => 条目.name.includes('session-editor-backup')), [], '失败路径同样不得产生备份')
})

test('requestId 拒绝不同载荷，原生 prompt 使用独立派生键', async (t) => {
  const f = await 创建夹具(t, { promptFailures: 1 })
  const request = { op: 'edit-round', requestId: 'request-payload-1', sessionId: 'session-test', messageId: 'a1', text: '原文本' }
  await f.service.execute(request)
  const 冲突 = await f.service.execute({ ...request, text: '不同文本' })
  assert.equal(冲突.ok, false)
  assert.equal(冲突.error.code, 'request-conflict')
  const 重试 = await f.service.execute(request)
  assert.equal(重试.ok, true)
  assert.equal(f.prompts[1].requestId, 'session-editor-prompt-request-payload-1')
  assert.equal(f.prompts[1].content[0].text, '原文本')
})

test('连续多个 move 在同一冷会话窗口全部完成', async (t) => {
  const f = await 创建夹具(t, { 按cwd建目录: true })
  f.workspaces.push({
    id: 'w3', path: 'D:\\第三工作区', title: '三', sessionIds: [],
    detachSession: async () => {},
    attachSession: async (id) => { f.workspaces[2].sessionIds.push(id) },
  })
  await f.service.execute({ op: 'move-session', requestId: 'request-move-a', sessionId: 'session-test', workspaceId: 'w2' })
  await f.service.execute({ op: 'move-session', requestId: 'request-move-b', sessionId: 'session-test', workspaceId: 'w3' })
  f.冷会话(); f.disposed()
  await f.等完成('request-move-a'); await f.等完成('request-move-b')
  assert.equal(f.header().cwd, 'D:\\第三工作区')
  assert.deepEqual(f.workspaces[2].sessionIds, ['session-test'])
  const 重试 = await f.service.execute({ op: 'move-session', requestId: 'request-move-a', sessionId: 'session-test', workspaceId: 'w2' })
  assert.equal(重试.ok, true)
  assert.equal(重试.value.status, 'done')
  assert.equal(typeof 重试.value.message, 'string')
})

test('跨 cwd 候选写入失败不再回滚：源已删除，现场保留并暴露错误', async (t) => {
  const f = await 创建夹具(t, { 按cwd建目录: true, createFailureOnce: true })
  f.冷会话()
  const 候选目录 = path.join(f.home, 'sessions', 'new', 'session-test')
  const 回复 = await f.service.execute({ op: 'move-session', requestId: 'request-candidate-fail', sessionId: 'session-test', workspaceId: 'w2' })
  assert.equal(回复.ok, false)
  const 操作 = f.records.get('request-candidate-fail')
  assert.equal(操作.rewrite?.sourceRemoved, true, '必须留下源已删除的证据')
  assert.equal(操作.lastError.includes('模拟候选写入失败'), true, `lastError=${操作.lastError}`)
  assert.equal(existsSync(f.原始目录), false, '无备份：源目录已删除且不再恢复')
  assert.equal(existsSync(候选目录), true, '候选现场必须保留，不得清理')
  // 重试必须继续失败并说明不可恢复，绝不能假装完成或悄悄重写半成品候选。
  const 重试 = await f.service.execute({ op: 'move-session', requestId: 'request-candidate-fail', sessionId: 'session-test', workspaceId: 'w2' })
  assert.equal(重试.ok, false, '不可恢复时重试必须继续失败')
  assert.equal(f.records.get('request-candidate-fail').phase, 'rewrite-started', '不得被重置或标记完成')
})

test('混合 rewrite 阶段按 group 收尾，不回滚已验证候选', async (t) => {
  const f = await 创建夹具(t, { durableFailureOnce: true })
  await f.service.execute({ op: 'delete-round', requestId: 'request-group-a', sessionId: 'session-test', messageId: 'a1' })
  await f.service.execute({ op: 'delete-round', requestId: 'request-group-b', sessionId: 'session-test', messageId: 'a2' })
  f.冷会话(); f.disposed()
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.equal(f.records.get('request-group-a').phase, 'rewrite-durable')
  assert.equal(f.records.get('request-group-b').phase, 'rewrite-started')
  const 回复 = await f.service.execute({ op: 'delete-round', requestId: 'request-group-a', sessionId: 'session-test', messageId: 'a1' })
  assert.equal(回复.ok, true)
  assert.equal(回复.value.status, 'done')
  assert.equal(f.records.get('request-group-b').phase, 'done')
  assert.equal(f.events().length, 0, '已 readback 的空日志不能被同组另一条 started 恢复成旧日志')
})

test('改写第一轮后标题以未定稿 provider 来源重新生成，交回原生自动命名', async (t) => {
  // 真实故障：原生 fallback 标题锚定第一轮提问，改写后该消息被遮蔽，标题落到"未命名"。
  // 首轮区间包含受保护 system/message，所以这里按"只遮蔽用户消息"的真实形状构造首轮。
  const f = await 创建夹具(t, { events: () => [
    { type: 'turn/start', seq: 0, time: 1000, data: { turn: 1 } },
    { type: 'user/message', seq: 1, time: 1001, surfaceOp: 'append', data: { id: 'u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '第一轮' }] } },
    { type: 'assistant/message', seq: 2, time: 1002, surfaceOp: 'append', data: { turn: 1, step: 1, message: { id: 'a1', role: 'assistant', content: [{ type: 'text', text: '回答一' }] }, stream: [] } },
    { type: 'turn/end', seq: 3, time: 1003, data: { turn: 1, reason: { kind: 'completed' } } },
    { type: 'session/title', seq: 4, time: 1004, data: { title: '第一轮', messageSeqs: [1], source: { kind: 'fallback' } } },
  ] })
  const requestId = 'request-edit-first'
  const 回复 = await f.service.execute({ op: 'edit-round', requestId, sessionId: 'session-test', messageId: 'u1', text: '改写后的第一轮问题' })
  assert.equal(回复.ok, true)
  assert.equal(回复.value.titleChange, 'regenerated')
  const 标题 = f.events().filter((event) => event.type === 'session/title').at(-1)
  const 新提问 = f.events().find((event) => event.data?.id === `session-editor-${requestId}`)
  assert.deepEqual(标题.data, { title: '改写后的第一轮问题', messageSeqs: [新提问.seq], source: { kind: 'session-editor' } })
  assert.equal(回复.value.titleSeq, 标题.seq)
  assert.equal(标题.seq > 新提问.seq, true, '标题必须排在它引用的消息之后')
  // 原生的 fallback 会让自动命名永久跳过，改写后只能停在截断文本或"未命名"：只保留旧的那一条。
  assert.equal(f.events().filter((event) => event.type === 'session/title' && event.data.source.kind === 'fallback').length, 1)
})

test('改写后续轮次或用户自定义标题时保持原标题不变', async (t) => {
  const f = await 创建夹具(t, { events: () => {
    const events = 初始事件()
    events.push({ type: 'session/title', seq: 8, time: 1008, data: { title: '自动命名的标题', messageSeqs: [1], source: { kind: 'provider', provider: 'p' } } })
    return events
  } })
  await f.service.execute({ op: 'edit-round', requestId: 'request-edit-second', sessionId: 'session-test', messageId: 'u2', text: '改写第二轮' })
  const 标题事件 = f.events().filter((event) => event.type === 'session/title')
  assert.equal(标题事件.length, 1, '锚点仍存活时不得追加新标题')
  assert.equal(标题事件[0].data.title, '自动命名的标题')

  const 用户标题夹具 = await 创建夹具(t, { events: () => {
    const events = 初始事件()
    events.push({ type: 'session/title', seq: 8, time: 1008, data: { title: '我起的名字', messageSeqs: [], source: { kind: 'user' } } })
    return events
  } })
  await 用户标题夹具.service.execute({ op: 'edit-round', requestId: 'request-edit-renamed', sessionId: 'session-test', messageId: 'u1', text: '改写第一轮' })
  const 用户标题 = 用户标题夹具.events().filter((event) => event.type === 'session/title')
  assert.equal(用户标题.length, 1)
  assert.deepEqual(用户标题[0].data.source, { kind: 'user' })
})

test('冷会话恢复失败时错误进日志，不静默吞掉', async (t) => {
  // 冷会话没有后续调度窗口：恢复失败必须落到 se.log，而不是变成无人观察的拒绝。
  const f = await 创建夹具(t, { 按cwd建目录: true, createFailureOnce: true })
  const 移动 = await f.service.execute({ op: 'move-session', requestId: 'request-move-fail', sessionId: 'session-test', workspaceId: 'w2' })
  assert.equal(移动.ok, true)
  f.冷会话(); f.disposed()
  const 日志 = await f.等待诊断('清理失败 session-test：模拟候选写入失败')
  assert.match(日志, /清理失败 session-test：模拟候选写入失败/u)
  assert.equal(f.records.get('request-move-fail').phase !== 'done', true)
})

test('目录已不存在时删除会话仍能幂等完成', async (t) => {
  const f = await 创建夹具(t)
  f.冷会话()
  await rm(f.原始目录, { recursive: true, force: true })
  const 回复 = await f.service.execute({ op: 'delete-session', requestId: 'request-delete-absent', sessionId: 'session-test' })
  assert.equal(回复.ok, true)
  assert.equal(回复.value.status, 'done')
  assert.equal(typeof 回复.value.message, 'string')
  const 重试 = await f.service.execute({ op: 'delete-session', requestId: 'request-delete-absent', sessionId: 'session-test' })
  assert.equal(重试.ok, true)
  assert.equal(重试.value.status, 'done')
})

test('活动会话绝不执行目录删除或重写', async (t) => {
  const f = await 创建夹具(t)
  const requestId = 'request-active-recovery'
  await f.service.execute({ op: 'delete-round', requestId, sessionId: 'session-test', messageId: 'a1' })
  const 操作 = f.records.get(requestId)
  操作.phase = 'rewrite-started'
  操作.rewrite = {
    groupId: 'active', sourcePath: path.join(f.目录, 'session.v4.jsonl.zstd'),
    sourceRemoved: true, resumePhase: 'surface-committed',
  }
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.equal(existsSync(f.目录), true, '活动状态不得 rm 原目录')
  assert.equal(existsSync(path.join(f.目录, 'session.v4.jsonl.zstd')), true, '活动状态不得改动源日志')
})
