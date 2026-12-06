import test from 'node:test'
import assert from 'node:assert/strict'

import {
  已删除文案,
  解析目标轮次,
  计划重写,
  应用重写计划,
} from '../会话日志.js'

function 事件(seq, type, data = {}, 额外 = {}) {
  return { seq, time: 1000 + seq, type, data, ...额外 }
}

function 用户(seq, id, text, 额外 = {}) {
  return 事件(seq, 'user/message', {
    id,
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: 'user' },
  }, { surfaceOp: 'append', ...额外 })
}

function 助手(seq, id, text = '回答') {
  return 事件(seq, 'assistant/message', {
    turn: 1,
    step: 1,
    message: {
      id,
      role: 'assistant',
      content: [{ type: 'text', text }],
      source: { kind: 'model', provider: 'test', model: 'test' },
    },
    stream: [],
  }, { surfaceOp: 'append' })
}

function 日志(events) {
  return {
    header: { version: 4, id: 'session-test', createdAt: 0, isSeeded: false },
    inheritedEventCount: 0,
    events,
  }
}

function 删除证据(log, startSeq, endSeq, turn, replacementSeq, extra = {}) {
  const 区间 = log.events.slice(startSeq, endSeq + 1)
  return {
    startSeq,
    endSeq,
    turn,
    replacementSeq,
    targetEventSeqs: 区间.map((事件) => 事件.seq),
    targetMessageIds: 区间.flatMap((事件) => {
      if (事件.type === 'user/message') return [事件.data.id]
      if (事件.type === 'assistant/message') return [事件.data.message.id]
      return []
    }),
    targetTimes: 区间.map((事件) => 事件.time),
    ...extra,
  }
}

function 基本日志() {
  return 日志([
    事件(0, 'turn/start', { turn: 1 }),
    用户(1, 'user-1', '旧问题'),
    事件(2, 'step/start', { turn: 1, step: 1 }),
    助手(3, 'assistant-1'),
    事件(4, 'tool/call', { turn: 1, step: 1, callId: 'call-1', name: 'read', arguments: '{}' }),
    事件(5, 'tool/result', {
      turn: 1,
      step: 1,
      message: {
        id: 'tool-message-1', role: 'tool', content: [{ type: 'text', text: '工具输出' }],
        source: { kind: 'tool', callId: 'call-1' }, toolCallId: 'call-1',
      },
    }, { surfaceOp: 'append' }),
    事件(6, 'step/end', { turn: 1, step: 1 }),
    事件(7, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
    用户(8, 'session-editor-op-1', 已删除文案, {
      surfaceOp: { op: 'replace', startSeq: 1, endSeq: 5 },
      sourceEventSeqs: [1, 3, 5],
    }),
    事件(9, 'command/run', { commandId: 'command-1', name: 'se' }),
    事件(10, 'command/done', { commandId: 'command-1', kind: 'success' }),
    事件(11, 'turn/start', { turn: 2 }),
    用户(12, 'user-2', '下一轮'),
    事件(13, 'turn/end', { turn: 2, reason: { kind: 'completed' } }),
  ])
}

test('解析目标轮次返回完整区间、工具事件证据和 promptMessageId', () => {
  const log = 基本日志()
  const 目标 = 解析目标轮次(log.events, { messageId: 'assistant-1' })
  assert.equal(目标.轮次, 1)
  assert.equal(目标.startSeq, 0)
  assert.equal(目标.endSeq, 7)
  assert.equal(目标.promptText, '旧问题')
  assert.equal(目标.promptMessageId, 'user-1')
  assert.deepEqual(目标.消息ID, ['user-1', 'assistant-1'])
  assert.deepEqual(目标.事件时间, [1000, 1001, 1002, 1003, 1004, 1005, 1006, 1007])
  assert.equal(解析目标轮次(log.events, { seq: 1 }).promptMessageId, 'user-1')
  assert.equal(解析目标轮次(log.events, { turn: 1 }).promptMessageId, 'user-1')
  const 用户按钮目标 = 解析目标轮次(log.events, { messageId: 'user-1' })
  assert.equal(用户按钮目标.startSeq, 0)
  assert.equal(用户按钮目标.endSeq, 7)
  assert.equal(用户按钮目标.promptText, '旧问题')
})

test('整轮删除包含工具与指定命令事件，并重排后续 turn', () => {
  const log = 基本日志()
  const task = 删除证据(log, 0, 7, 1, 8, { commandIds: ['command-1'] })
  const plan = 计划重写(log, [task])
  assert.equal(plan.completed, false)
  assert.equal(plan.blocked, false)
  assert.deepEqual(plan.deleteSeqs, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10])

  const result = 应用重写计划(log, plan)
  assert.deepEqual(result.events.map((事件) => 事件.seq), [0, 1, 2])
  assert.deepEqual(result.events.map((事件) => 事件.type), ['turn/start', 'user/message', 'turn/end'])
  assert.ok(result.events.every((事件) => !['tool/call', 'tool/result', 'command/run', 'command/done'].includes(事件.type)))
  assert.equal(result.events[0].data.turn, 1)
  assert.equal(result.events[2].data.turn, 1)
  assert.equal(log.events.length, 14, '纯函数不得修改原日志')
})

test('title.messageSeqs 与 developer/message.headerSeq 正确重映射', () => {
  const log = 日志([
    事件(0, 'turn/start', { turn: 1 }),
    用户(1, 'user-1', '旧问题'),
    事件(2, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
    用户(3, 'session-editor-op-1', 已删除文案, {
      surfaceOp: { op: 'replace', startSeq: 1, endSeq: 1 }, sourceEventSeqs: [1],
    }),
    事件(4, 'turn/start', { turn: 2 }),
    事件(5, 'request/header', {
      header: { config: { provider: 'test', model: 'test' } }, reason: 'initial',
    }),
    用户(6, 'user-2', '保留问题'),
    事件(7, 'developer/message', {
      turn: 2,
      step: 1,
      headerSeq: 5,
      message: { id: 'developer-2', role: 'developer', content: [], source: { kind: 'tool', callId: 'call-2' } },
    }, { surfaceOp: 'append' }),
    事件(8, 'session/title', {
      title: '保留问题', messageSeqs: [6], source: { kind: 'fallback' },
    }),
    事件(9, 'turn/end', { turn: 2, reason: { kind: 'completed' } }),
  ])
  const result = 应用重写计划(log, 计划重写(log, [删除证据(log, 0, 2, 1, 3)]))
  const developer = result.events.find((事件) => 事件.type === 'developer/message')
  const title = result.events.find((事件) => 事件.type === 'session/title')
  assert.equal(developer.data.headerSeq, 1)
  assert.deepEqual(title.data.messageSeqs, [2])
  assert.equal(developer.data.turn, 1)
  assert.ok(Object.values(developer.data).every((值) => 值 !== undefined))
})

test('UUID 只出现在用户正文时不会误删该消息', () => {
  const log = 日志([
    事件(0, 'turn/start', { turn: 1 }),
    用户(1, 'user-1', '旧问题'),
    助手(2, 'assistant-1'),
    事件(3, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
    用户(4, 'session-editor-op-1', 已删除文案, {
      surfaceOp: { op: 'replace', startSeq: 1, endSeq: 2 }, sourceEventSeqs: [1, 2],
    }),
    事件(5, 'turn/start', { turn: 2 }),
    用户(6, 'user-2', '正文只是提到 user-1 和 assistant-1，不是引用结构'),
    事件(7, 'turn/end', { turn: 2, reason: { kind: 'completed' } }),
  ])
  const result = 应用重写计划(log, 计划重写(log, [删除证据(log, 0, 3, 1, 4)]))
  const retained = result.events.find((事件) => 事件.type === 'user/message')
  assert.equal(retained.data.id, 'user-2')
  assert.match(retained.data.content[0].text, /user-1/)
})

test('重写后重试以 replacement 缺失判定完成，绝不误删重编号后的下一轮', () => {
  const log = 基本日志()
  const task = 删除证据(log, 0, 7, 1, 8, { commandIds: ['command-1'] })
  const rewritten = 应用重写计划(log, 计划重写(log, [task]))
  const retryPlan = 计划重写(rewritten, [task])
  assert.equal(retryPlan.completed, true)
  assert.equal(retryPlan.tasks[0].completed, true)
  assert.deepEqual(retryPlan.deleteSeqs, [])
  const retried = 应用重写计划(rewritten, retryPlan)
  assert.deepEqual(retried.events, rewritten.events)
  assert.equal(retried.events[0].data.turn, 1)
  assert.equal(retried.events[1].data.id, 'user-2')
})

test('任何映射缺失都 fail-closed，不写 undefined', () => {
  const log = 日志([
    事件(0, 'turn/start', { turn: 1 }),
    用户(1, 'user-1', '旧问题'),
    事件(2, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
    用户(3, 'session-editor-op-1', 已删除文案, {
      surfaceOp: { op: 'replace', startSeq: 1, endSeq: 1 }, sourceEventSeqs: [1],
    }),
    事件(4, 'turn/start', { turn: 2 }),
    用户(5, 'user-2', '保留问题'),
    事件(6, 'session/title', {
      title: '坏引用', messageSeqs: [999], source: { kind: 'fallback' },
    }),
    事件(7, 'turn/end', { turn: 2, reason: { kind: 'completed' } }),
  ])
  const plan = 计划重写(log, [删除证据(log, 0, 2, 1, 3)])
  assert.throws(() => 应用重写计划(log, plan), /无法重映射.*999.*映射缺失/)
})

test('存活 ignorable/第三方事件 fail-closed', () => {
  const log = 日志([
    事件(0, 'turn/start', { turn: 1 }),
    用户(1, 'user-1', '旧问题'),
    事件(2, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
    用户(3, 'session-editor-op-1', 已删除文案, {
      surfaceOp: { op: 'replace', startSeq: 1, endSeq: 1 }, sourceEventSeqs: [1],
    }),
    事件(4, 'turn/start', { turn: 2 }),
    用户(5, 'user-2', '保留问题'),
    事件(6, 'plugin:third-party/record', { value: 1 }, { ignorable: true }),
    事件(7, 'turn/end', { turn: 2, reason: { kind: 'completed' } }),
  ])
  assert.throws(() => 计划重写(log, [删除证据(log, 0, 2, 1, 3)]), /未证明可迁移/)
})

test('agent/inbox/spliced 只按 inserted 消息数组收敛引用', () => {
  const log = 日志([
    事件(0, 'turn/start', { turn: 1 }),
    用户(1, 'user-1', '旧问题'),
    事件(2, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
    用户(3, 'session-editor-op-1', 已删除文案, {
      surfaceOp: { op: 'replace', startSeq: 1, endSeq: 1 }, sourceEventSeqs: [1],
    }),
    事件(4, 'turn/start', { turn: 2 }),
    用户(5, 'user-2', '保留问题'),
    事件(6, 'turn/end', { turn: 2, reason: { kind: 'completed' } }),
    事件(7, 'agent/inbox/spliced', {
      target: 'next-turn', start: 0, inserted: [{ id: 'user-1', role: 'user', content: [] }],
    }),
    事件(8, 'agent/inbox/spliced', {
      target: 'next-turn', start: 0, inserted: [{ id: 'user-2', role: 'user', content: [] }],
    }),
  ])
  const result = 应用重写计划(log, 计划重写(log, [删除证据(log, 0, 2, 1, 3)]))
  const inbox = result.events.filter((事件) => 事件.type === 'agent/inbox/spliced')
  assert.equal(inbox.length, 1)
  assert.equal(inbox[0].data.inserted[0].id, 'user-2')
})

test('原始目标指纹不匹配时 blocked，应用计划拒绝部分重写', () => {
  const log = 基本日志()
  const task = 删除证据(log, 0, 7, 1, 8, { targetMessageIds: ['not-the-original-user'] })
  const plan = 计划重写(log, [task])
  assert.equal(plan.blocked, true)
  assert.equal(plan.tasks[0].reason, 'target-messages-mismatch')
  assert.throws(() => 应用重写计划(log, plan), /blocked/)
  assert.equal(log.events.length, 14)
})

test('用户停止轮次清除中断、停止与注入上下文，保留下一轮提前插入', () => {
  const events = [
    ...Array.from({ length: 21 }, (_, seq) => 事件(seq, 'session/end-seed', {})),
    事件(21, 'agent/inbox/spliced', { target: 'next-turn', start: 0, inserted: [{ id: 'user-1741', role: 'user', content: [] }] }),
    事件(22, 'turn/start', { turn: 1 }),
    事件(23, 'agent/inbox/spliced', { target: 'next-turn', start: 0, removedCount: 1, inserted: [] }),
    事件(24, 'step/start', { turn: 1, step: 1 }),
    用户(25, 'user-1741', '会被停止的问题'),
    事件(26, 'user/message', { id: 'context-1', role: 'user', source: { kind: 'runtime-context' }, content: [{ type: 'text', text: '本轮注入的上下文' }] }, { surfaceOp: 'append' }),
    事件(27, 'request/header', { header: { config: { provider: 'test', model: 'test' } }, reason: 'initial' }),
    事件(28, 'assistant/attempt', { turn: 1, step: 1, stream: [] }),
    事件(29, 'step/end', { turn: 1, step: 1 }),
    事件(30, 'turn/end', { turn: 1, reason: { kind: 'aborted', reason: { kind: 'user' } } }),
    用户(31, 'session-editor-stop-1', 已删除文案, {
      surfaceOp: { op: 'replace', startSeq: 25, endSeq: 26 }, sourceEventSeqs: [25, 26],
    }),
    事件(32, 'session/end-seed', {}),
    事件(33, 'command/run', { commandId: 'command-1', name: 'context' }),
    事件(34, 'command/done', { commandId: 'command-1', kind: 'success' }),
    ...Array.from({ length: 10 }, (_, index) => 事件(35 + index, 'session/end-seed', {})),
    事件(45, 'agent/inbox/spliced', { target: 'next-turn', start: 0, inserted: [{ id: 'user-2396', role: 'user', content: [] }] }),
    事件(46, 'turn/start', { turn: 2 }),
    事件(47, 'agent/inbox/spliced', { target: 'next-turn', start: 0, removedCount: 1, inserted: [] }),
    事件(48, 'step/start', { turn: 2, step: 1 }),
    用户(49, 'user-2396', '下一轮真正的问题'),
    事件(50, 'user/message', { id: 'context-2', role: 'user', source: { kind: 'runtime-context' }, content: [{ type: 'text', text: '下一轮上下文' }] }, { surfaceOp: 'append' }),
  ]
  const log = 日志(events)
  const target = 解析目标轮次(events, { messageId: 'user-1741' })
  assert.equal(target.startSeq, 22)
  assert.equal(target.endSeq, 30)
  const task = {
    startSeq: target.startSeq, endSeq: target.endSeq, turn: 1, replacementSeq: 31,
    targetEventSeqs: events.filter((event) => event.seq >= 22 && event.seq <= 30).map((event) => event.seq),
    targetMessageIds: target.消息ID, targetTimes: target.事件时间,
  }
  const plan = 计划重写(log, [task])
  assert.ok(plan.deleteSeqs.includes(21), '轮前 inbox 插入应按消息证据收敛')
  const result = 应用重写计划(log, plan)
  assert.equal(result.events.some((event) => event.type === 'assistant/attempt'), false)
  assert.equal(result.events.some((event) => event.data?.id === 'context-1'), false)
  assert.equal(result.events.some((event) => event.type === 'turn/end' && event.data?.reason?.kind === 'aborted'), false)
  assert.equal(result.events.some((event) => JSON.stringify(event).includes('user-1741')), false)
  assert.ok(result.events.some((event) => event.type === 'session/end-seed'), '无归属证据的 Session 记录不吞掉')
  assert.ok(result.events.some((event) => event.data?.id === 'user-2396'))
  assert.ok(result.events.some((event) => event.data?.id === 'context-2'))
  assert.equal(result.events.find((event) => event.type === 'turn/start')?.data.turn, 1)

  const pending = []
  for (const event of result.events.filter((item) => item.type === 'agent/inbox/spliced')) {
    const { start = 0, removedCount = 0, inserted = [] } = event.data
    pending.splice(start, removedCount, ...inserted.map((message) => message.id))
  }
  assert.deepEqual(pending, [], '插入与 claim 重放后不得复活已删提问或留下错误 pending')
})

test('当前原生配置、任务与标题请求事件可安全迁移并重映射', () => {
  const log = 日志([
    事件(0, 'permission/preset', { preset: 'standard' }),
    事件(1, 'sandbox/mode', { mode: 'danger-full-access' }),
    事件(2, 'approval/policy', { policy: 'never' }),
    事件(3, 'turn/start', { turn: 1 }),
    用户(4, 'user-1', '旧问题'),
    事件(5, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
    用户(6, 'session-editor-op-1', 已删除文案, {
      surfaceOp: { op: 'replace', startSeq: 4, endSeq: 4 }, sourceEventSeqs: [4],
    }),
    事件(7, 'turn/start', { turn: 2 }),
    用户(8, 'user-2', '保留问题'),
    事件(9, 'session/title-llm-request', { messageSeqs: [8], messages: [] }),
    事件(10, 'job/registered', { jobId: 'job-1', owner: 'session-test' }),
    事件(11, 'job/settled', { jobId: 'job-1', owner: 'session-test', status: 'completed' }),
    事件(12, 'todo/write', { todos: [] }),
    事件(13, 'llm/retry-started', { retryId: 'retry-1', turn: 2, step: 1, retry: 1 }),
    事件(14, 'workspace/changes', { turn: 2 }),
    事件(15, 'turn/end', { turn: 2, reason: { kind: 'completed' } }),
  ])
  const result = 应用重写计划(log, 计划重写(log, [删除证据(log, 3, 5, 1, 6)]))
  const types = result.events.map((event) => event.type)
  for (const type of ['permission/preset', 'sandbox/mode', 'approval/policy', 'job/registered', 'job/settled', 'todo/write', 'llm/retry-started', 'workspace/changes']) {
    assert.ok(types.includes(type), `${type} 应保留`)
  }
  const titleRequest = result.events.find((event) => event.type === 'session/title-llm-request')
  assert.deepEqual(titleRequest.data.messageSeqs, [4])
  assert.equal(result.events.find((event) => event.type === 'llm/retry-started').data.turn, 1)
  assert.equal(result.events.find((event) => event.type === 'workspace/changes').data.turn, 1)
})

function 系统(seq, id, turn, step, 额外 = {}) {
  return 事件(seq, 'system/message', {
    turn,
    step,
    message: {
      id,
      role: 'system',
      source: { kind: 'system-prompt' },
      content: [{ type: 'text', text: `系统提示 ${id}` }],
    },
  }, { surfaceOp: 'append', ...额外 })
}

function 轮内助手(seq, id, turn, step = 1) {
  return 事件(seq, 'assistant/message', {
    turn,
    step,
    message: {
      id,
      role: 'assistant',
      content: [{ type: 'text', text: `回答 ${id}` }],
      source: { kind: 'model', provider: 'test', model: 'test' },
    },
    stream: [],
  }, { surfaceOp: 'append' })
}

function 带系统头的三轮日志() {
  return 日志([
    事件(0, 'turn/start', { turn: 1 }),
    事件(1, 'step/start', { turn: 1, step: 1 }),
    系统(2, 'system-1', 1, 1),
    用户(3, 'user-1', '第一轮'),
    轮内助手(4, 'assistant-1', 1),
    事件(5, 'step/end', { turn: 1, step: 1 }),
    事件(6, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
    事件(7, 'turn/start', { turn: 2 }),
    事件(8, 'step/start', { turn: 2, step: 1 }),
    系统(9, 'system-2', 2, 1, {
      surfaceOp: { op: 'replace', startSeq: 2, endSeq: 2 }, sourceEventSeqs: [2],
    }),
    用户(10, 'user-2', '第二轮'),
    轮内助手(11, 'assistant-2', 2),
    事件(12, 'step/end', { turn: 2, step: 1 }),
    事件(13, 'turn/end', { turn: 2, reason: { kind: 'completed' } }),
    事件(14, 'turn/start', { turn: 3 }),
    事件(15, 'step/start', { turn: 3, step: 1 }),
    事件(16, 'request/header', { header: { config: { provider: 'test', model: 'test' } }, reason: 'initial' }),
    系统(17, 'system-3', 3, 1, {
      surfaceOp: { op: 'replace', startSeq: 9, endSeq: 9 }, sourceEventSeqs: [9],
    }),
    用户(18, 'user-3', '第三轮'),
    轮内助手(19, 'assistant-3', 3),
    事件(20, 'step/end', { turn: 3, step: 1 }),
    事件(21, 'turn/end', { turn: 3, reason: { kind: 'completed' } }),
    用户(22, 'session-editor-first-round', '', {
      surfaceOp: { op: 'replace', startSeq: 3, endSeq: 4 }, sourceEventSeqs: [3, 4],
    }),
  ])
}

test('删除首轮会迁移最新受保护系统头并断开旧 replace 引用', () => {
  const log = 带系统头的三轮日志()
  const plan = 计划重写(log, [删除证据(log, 0, 6, 1, 22)])
  assert.ok(plan.deleteSeqs.includes(9), '后续系统头 replace 链应随旧引用一起清理')
  assert.ok(plan.deleteSeqs.includes(17))
  const result = 应用重写计划(log, plan)
  assert.equal(result.events.length, 14)
  assert.deepEqual(result.events.map((event) => event.seq), Array.from({ length: 14 }, (_, index) => index))
  assert.deepEqual(result.events.slice(0, 3).map((event) => event.type), ['turn/start', 'step/start', 'system/message'])
  const head = result.events[2]
  assert.equal(head.data.message.id, 'system-3', '应保留最新系统提示，而不是恢复过期首版')
  assert.equal(head.data.turn, 1)
  assert.equal(head.data.step, 1)
  assert.equal(head.surfaceOp, 'append')
  assert.equal(head.sourceEventSeqs, undefined)
  assert.equal(result.events.filter((event) => event.type === 'system/message').length, 1)
  assert.deepEqual(result.events.filter((event) => event.type === 'turn/start').map((event) => event.data.turn), [1, 2])
  assert.equal(result.events.some((event) => event.data?.id === 'user-1'), false)
  assert.equal(result.events.some((event) => event.data?.id === 'user-2'), true)
  assert.equal(result.events.some((event) => event.data?.id === 'user-3'), true)
})

test('删除全部表面后不伪造系统头，只保留无表面 Session 记录', () => {
  const events = 带系统头的三轮日志().events.slice(0, 7)
  events.push(用户(7, 'session-editor-only-round', '', {
    surfaceOp: { op: 'replace', startSeq: 3, endSeq: 4 }, sourceEventSeqs: [3, 4],
  }))
  events.push(事件(8, 'session/end-seed', {}))
  const log = 日志(events)
  const result = 应用重写计划(log, 计划重写(log, [删除证据(log, 0, 6, 1, 7)]))
  assert.deepEqual(result.events.map((event) => event.type), ['session/end-seed'])
  assert.equal(result.events[0].seq, 0)
})

test('受保护系统头没有合法存活 step 时 fail-closed', () => {
  const log = 日志([
    事件(0, 'turn/start', { turn: 1 }),
    事件(1, 'step/start', { turn: 1, step: 1 }),
    系统(2, 'system-1', 1, 1),
    用户(3, 'user-1', '第一轮'),
    事件(4, 'step/end', { turn: 1, step: 1 }),
    事件(5, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
    事件(6, 'turn/start', { turn: 2 }),
    用户(7, 'user-2', '第二轮没有 step'),
    事件(8, 'turn/end', { turn: 2, reason: { kind: 'completed' } }),
    用户(9, 'session-editor-first-round', '', {
      surfaceOp: { op: 'replace', startSeq: 3, endSeq: 3 }, sourceEventSeqs: [3],
    }),
  ])
  const plan = 计划重写(log, [删除证据(log, 0, 5, 1, 9)])
  assert.throws(() => 应用重写计划(log, plan), /没有可接收它的 step\/start/)
})
