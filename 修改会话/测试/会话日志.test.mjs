import test from 'node:test'
import assert from 'node:assert/strict'

import {
  已删除文案,
  解析目标轮次,
  计划重写,
  应用重写计划,
} from '../会话日志.js'

function 事件(序号, 类型, 数据 = {}, 额外 = {}) {
  return { seq: 序号, time: 1000 + 序号, type: 类型, data: 数据, ...额外 }
}

function 用户(序号, 标识, 文本, 额外 = {}) {
  return 事件(序号, 'user/message', {
    id: 标识,
    role: 'user',
    content: [{ type: 'text', text: 文本 }],
    source: { kind: 'user' },
  }, { surfaceOp: 'append', ...额外 })
}

function 助手(序号, 标识, 文本 = '回答') {
  return 事件(序号, 'assistant/message', {
    turn: 1,
    step: 1,
    message: {
      id: 标识,
      role: 'assistant',
      content: [{ type: 'text', text: 文本 }],
      source: { kind: 'model', provider: 'test', model: 'test' },
    },
    stream: [],
  }, { surfaceOp: 'append' })
}

function 日志(事件列表) {
  return {
    header: { version: 4, id: 'session-test', createdAt: 0, isSeeded: false },
    inheritedEventCount: 0,
    events: 事件列表,
  }
}

function 删除证据(记录, 起始序号, 结束序号, 轮次, 替换序号, 额外 = {}) {
  const 区间 = 记录.events.slice(起始序号, 结束序号 + 1)
  return {
    startSeq: 起始序号,
    endSeq: 结束序号,
    turn: 轮次,
    replacementSeq: 替换序号,
    targetEventSeqs: 区间.map((事件) => 事件.seq),
    targetMessageIds: 区间.flatMap((事件) => {
      if (事件.type === 'user/message') return [事件.data.id]
      if (事件.type === 'assistant/message') return [事件.data.message.id]
      return []
    }),
    targetTimes: 区间.map((事件) => 事件.time),
    ...额外,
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
  const 记录 = 基本日志()
  const 目标 = 解析目标轮次(记录.events, { messageId: 'assistant-1' })
  assert.equal(目标.轮次, 1)
  assert.equal(目标.startSeq, 0)
  assert.equal(目标.endSeq, 7)
  assert.equal(目标.promptText, '旧问题')
  assert.equal(目标.promptMessageId, 'user-1')
  assert.deepEqual(目标.消息ID, ['user-1', 'assistant-1'])
  assert.deepEqual(目标.事件时间, [1000, 1001, 1002, 1003, 1004, 1005, 1006, 1007])
  assert.equal(解析目标轮次(记录.events, { seq: 1 }).promptMessageId, 'user-1')
  assert.equal(解析目标轮次(记录.events, { turn: 1 }).promptMessageId, 'user-1')
  const 用户按钮目标 = 解析目标轮次(记录.events, { messageId: 'user-1' })
  assert.equal(用户按钮目标.startSeq, 0)
  assert.equal(用户按钮目标.endSeq, 7)
  assert.equal(用户按钮目标.promptText, '旧问题')
})

test('整轮删除包含工具与指定命令事件，并重排后续 turn', () => {
  const 记录 = 基本日志()
  const 任务 = 删除证据(记录, 0, 7, 1, 8, { commandIds: ['command-1'] })
  const 计划 = 计划重写(记录, [任务])
  assert.equal(计划.completed, false)
  assert.equal(计划.blocked, false)
  assert.deepEqual(计划.deleteSeqs, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10])

  const 结果 = 应用重写计划(记录, 计划)
  assert.deepEqual(结果.events.map((事件) => 事件.seq), [0, 1, 2])
  assert.deepEqual(结果.events.map((事件) => 事件.type), ['turn/start', 'user/message', 'turn/end'])
  assert.ok(结果.events.every((事件) => !['tool/call', 'tool/result', 'command/run', 'command/done'].includes(事件.type)))
  assert.equal(结果.events[0].data.turn, 1)
  assert.equal(结果.events[2].data.turn, 1)
  assert.equal(记录.events.length, 14, '纯函数不得修改原日志')
})

test('title.messageSeqs 与 developer/message.headerSeq 正确重映射', () => {
  const 记录 = 日志([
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
  const 结果 = 应用重写计划(记录, 计划重写(记录, [删除证据(记录, 0, 2, 1, 3)]))
  const 开发者事件 = 结果.events.find((事件) => 事件.type === 'developer/message')
  const 标题事件 = 结果.events.find((事件) => 事件.type === 'session/title')
  assert.equal(开发者事件.data.headerSeq, 1)
  assert.deepEqual(标题事件.data.messageSeqs, [2])
  assert.equal(开发者事件.data.turn, 1)
  assert.ok(Object.values(开发者事件.data).every((值) => 值 !== undefined))
})

test('标题锚点被 replacement 删除时保留标题并改挂新提问', () => {
  const 记录 = 日志([
    事件(0, 'turn/start', { turn: 1 }),
    用户(1, 'user-1', '旧问题'),
    事件(2, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
    用户(3, 'session-editor-op-1', '改写后的第一轮', {
      surfaceOp: { op: 'replace', startSeq: 1, endSeq: 1 }, sourceEventSeqs: [1],
    }),
    事件(4, 'session/title', {
      title: '改写后的第一轮', messageSeqs: [3],
      source: { kind: 'provider', provider: 'session-editor' },
    }),
    用户(5, 'prompt-new', '改写后的第一轮'),
    事件(6, 'turn/start', { turn: 2 }),
    用户(7, 'user-2', '下一轮'),
    事件(8, 'turn/end', { turn: 2, reason: { kind: 'completed' } }),
  ])
  const 计划 = 计划重写(记录, [删除证据(记录, 0, 2, 1, 3)])
  assert.ok(计划.deleteSeqs.includes(4), '标题原本会被引用收敛删除')
  const 结果 = 应用重写计划(记录, 计划)
  const 标题 = 结果.events.find((事件) => 事件.type === 'session/title')
  assert.ok(标题, '标题必须保留')
  assert.equal(标题.data.title, '改写后的第一轮')
  const 新提问 = 结果.events.find((事件) => 事件.data?.id === 'prompt-new')
  assert.ok(新提问)
  assert.deepEqual(标题.data.messageSeqs, [新提问.seq], '标题应改挂到 replacement 之后的新提问')
  assert.ok(标题.seq > 新提问.seq, '标题必须排在它引用的消息之后，原生 V4 不允许引用更晚的事件')
  assert.equal(结果.events.some((事件) => 事件.data?.id === 'session-editor-op-1'), false)
})

test('改挂后的最新标题仍排在历史标题之后', () => {
  const 记录 = 日志([
    事件(0, 'turn/start', { turn: 1 }),
    用户(1, 'user-1', '旧问题'),
    事件(2, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
    用户(3, 'session-editor-op-1', 已删除文案, {
      surfaceOp: { op: 'replace', startSeq: 1, endSeq: 1 }, sourceEventSeqs: [1],
    }),
    用户(4, 'prompt-new', '新问题'),
    事件(5, 'session/title', {
      title: '历史标题', messageSeqs: [4], source: { kind: 'fallback' },
    }),
    事件(6, 'step/start', { turn: 2, step: 1 }),
    事件(7, 'session/title', {
      title: '最新标题', messageSeqs: [3], source: { kind: 'provider', provider: 'session-editor' },
    }),
  ])
  const 结果 = 应用重写计划(记录, 计划重写(记录, [删除证据(记录, 0, 2, 1, 3)]))
  const 标题列表 = 结果.events.filter((事件) => 事件.type === 'session/title')
  const 历史 = 标题列表.find((事件) => 事件.data.title === '历史标题')
  const 最新 = 标题列表.find((事件) => 事件.data.title === '最新标题')
  assert.ok(历史 && 最新)
  assert.ok(最新.seq > 历史.seq, '最新标题必须排在历史标题之后，避免折叠回旧标题')
  assert.deepEqual(最新.data.messageSeqs, [结果.events.find((事件) => 事件.data?.id === 'prompt-new').seq])
})

test('没有任何存活人类提问时标题降级为 user 来源的空锚点标题', () => {
  const 记录 = 日志([
    事件(0, 'turn/start', { turn: 1 }),
    用户(1, 'user-1', '旧问题'),
    事件(2, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
    用户(3, 'session-editor-op-1', 已删除文案, {
      surfaceOp: { op: 'replace', startSeq: 1, endSeq: 1 }, sourceEventSeqs: [1],
    }),
    事件(4, 'session/title', {
      title: '改写后的第一轮', messageSeqs: [3],
      source: { kind: 'provider', provider: 'session-editor' },
    }),
  ])
  const 结果 = 应用重写计划(记录, 计划重写(记录, [删除证据(记录, 0, 2, 1, 3)]))
  const 标题 = 结果.events.find((事件) => 事件.type === 'session/title')
  assert.ok(标题, '没有人类提问时仍应保留展示标题')
  assert.deepEqual(标题.data.messageSeqs, [])
  assert.deepEqual(标题.data.source, { kind: 'user' }, '空锚点标题只有 user 来源能通过原生校验')
  assert.deepEqual(结果.events.map((事件) => 事件.seq), Array.from({ length: 结果.events.length }, (忽略, 下标) => 下标))
})

test('直接落在删除区间内的标题仍随轮次删除，不复活旧标题', () => {
  const 记录 = 日志([
    事件(0, 'turn/start', { turn: 1 }),
    用户(1, 'user-1', '旧问题'),
    事件(2, 'session/title', {
      title: '旧问题', messageSeqs: [1], source: { kind: 'fallback' },
    }),
    事件(3, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
    用户(4, 'user-2', '保留问题'),
  ])
  const 结果 = 应用重写计划(记录, 计划重写(记录, [删除证据(记录, 0, 3, 1, undefined)]))
  assert.equal(结果.events.some((事件) => 事件.type === 'session/title'), false)
  assert.equal(结果.events.some((事件) => 事件.data?.id === 'user-2'), true)
})

test('UUID 只出现在用户正文时不会误删该消息', () => {
  const 记录 = 日志([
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
  const 结果 = 应用重写计划(记录, 计划重写(记录, [删除证据(记录, 0, 3, 1, 4)]))
  const 保留消息 = 结果.events.find((事件) => 事件.type === 'user/message')
  assert.equal(保留消息.data.id, 'user-2')
  assert.match(保留消息.data.content[0].text, /user-1/)
})

test('重写后重试以 replacement 缺失判定完成，绝不误删重编号后的下一轮', () => {
  const 记录 = 基本日志()
  const 任务 = 删除证据(记录, 0, 7, 1, 8, { commandIds: ['command-1'] })
  const 重写后 = 应用重写计划(记录, 计划重写(记录, [任务]))
  const 重试计划 = 计划重写(重写后, [任务])
  assert.equal(重试计划.completed, true)
  assert.equal(重试计划.tasks[0].completed, true)
  assert.deepEqual(重试计划.deleteSeqs, [])
  const 重试后 = 应用重写计划(重写后, 重试计划)
  assert.deepEqual(重试后.events, 重写后.events)
  assert.equal(重试后.events[0].data.turn, 1)
  assert.equal(重试后.events[1].data.id, 'user-2')
})

test('任何映射缺失都 fail-closed，不写 undefined', () => {
  const 记录 = 日志([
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
  const 计划 = 计划重写(记录, [删除证据(记录, 0, 2, 1, 3)])
  assert.throws(() => 应用重写计划(记录, 计划), /无法重映射.*999.*映射缺失/)
})

test('存活 ignorable/第三方事件 fail-closed', () => {
  const 记录 = 日志([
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
  assert.throws(() => 计划重写(记录, [删除证据(记录, 0, 2, 1, 3)]), /未证明可迁移/)
})

test('agent/inbox/spliced 只按 inserted 消息数组收敛引用', () => {
  const 记录 = 日志([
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
  const 结果 = 应用重写计划(记录, 计划重写(记录, [删除证据(记录, 0, 2, 1, 3)]))
  const 收件事件 = 结果.events.filter((事件) => 事件.type === 'agent/inbox/spliced')
  assert.equal(收件事件.length, 1)
  assert.equal(收件事件[0].data.inserted[0].id, 'user-2')
})

test('原始目标指纹不匹配时 blocked，应用计划拒绝部分重写', () => {
  const 记录 = 基本日志()
  const 任务 = 删除证据(记录, 0, 7, 1, 8, { targetMessageIds: ['not-the-original-user'] })
  const 计划 = 计划重写(记录, [任务])
  assert.equal(计划.blocked, true)
  assert.equal(计划.tasks[0].reason, 'target-messages-mismatch')
  assert.throws(() => 应用重写计划(记录, 计划), /blocked/)
  assert.equal(记录.events.length, 14)
})

test('用户停止轮次清除中断、停止与注入上下文，保留下一轮提前插入', () => {
  const 事件列表 = [
    ...Array.from({ length: 21 }, (忽略, 序号) => 事件(序号, 'session/end-seed', {})),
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
    ...Array.from({ length: 10 }, (忽略, 下标) => 事件(35 + 下标, 'session/end-seed', {})),
    事件(45, 'agent/inbox/spliced', { target: 'next-turn', start: 0, inserted: [{ id: 'user-2396', role: 'user', content: [] }] }),
    事件(46, 'turn/start', { turn: 2 }),
    事件(47, 'agent/inbox/spliced', { target: 'next-turn', start: 0, removedCount: 1, inserted: [] }),
    事件(48, 'step/start', { turn: 2, step: 1 }),
    用户(49, 'user-2396', '下一轮真正的问题'),
    事件(50, 'user/message', { id: 'context-2', role: 'user', source: { kind: 'runtime-context' }, content: [{ type: 'text', text: '下一轮上下文' }] }, { surfaceOp: 'append' }),
  ]
  const 记录 = 日志(事件列表)
  const 目标 = 解析目标轮次(事件列表, { messageId: 'user-1741' })
  assert.equal(目标.startSeq, 22)
  assert.equal(目标.endSeq, 30)
  const 任务 = {
    startSeq: 目标.startSeq, endSeq: 目标.endSeq, turn: 1, replacementSeq: 31,
    targetEventSeqs: 事件列表.filter((事件) => 事件.seq >= 22 && 事件.seq <= 30).map((事件) => 事件.seq),
    targetMessageIds: 目标.消息ID, targetTimes: 目标.事件时间,
  }
  const 计划 = 计划重写(记录, [任务])
  assert.ok(计划.deleteSeqs.includes(21), '轮前 inbox 插入应按消息证据收敛')
  const 结果 = 应用重写计划(记录, 计划)
  assert.equal(结果.events.some((事件) => 事件.type === 'assistant/attempt'), false)
  assert.equal(结果.events.some((事件) => 事件.data?.id === 'context-1'), false)
  assert.equal(结果.events.some((事件) => 事件.type === 'turn/end' && 事件.data?.reason?.kind === 'aborted'), false)
  assert.equal(结果.events.some((事件) => JSON.stringify(事件).includes('user-1741')), false)
  assert.ok(结果.events.some((事件) => 事件.type === 'session/end-seed'), '无归属证据的 Session 记录不吞掉')
  assert.ok(结果.events.some((事件) => 事件.data?.id === 'user-2396'))
  assert.ok(结果.events.some((事件) => 事件.data?.id === 'context-2'))
  assert.equal(结果.events.find((事件) => 事件.type === 'turn/start')?.data.turn, 1)

  const 待处理 = []
  for (const 事件 of 结果.events.filter((项) => 项.type === 'agent/inbox/spliced')) {
    const { start = 0, removedCount = 0, inserted = [] } = 事件.data
    待处理.splice(start, removedCount, ...inserted.map((消息) => 消息.id))
  }
  assert.deepEqual(待处理, [], '插入与 claim 重放后不得复活已删提问或留下错误 pending')
})

test('当前原生配置、任务与标题请求事件可安全迁移并重映射', () => {
  const 记录 = 日志([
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
  const 结果 = 应用重写计划(记录, 计划重写(记录, [删除证据(记录, 3, 5, 1, 6)]))
  const 类型列表 = 结果.events.map((事件) => 事件.type)
  for (const 类型 of ['permission/preset', 'sandbox/mode', 'approval/policy', 'job/registered', 'job/settled', 'todo/write', 'llm/retry-started', 'workspace/changes']) {
    assert.ok(类型列表.includes(类型), `${类型} 应保留`)
  }
  const 标题请求 = 结果.events.find((事件) => 事件.type === 'session/title-llm-request')
  assert.deepEqual(标题请求.data.messageSeqs, [4])
  assert.equal(结果.events.find((事件) => 事件.type === 'llm/retry-started').data.turn, 1)
  assert.equal(结果.events.find((事件) => 事件.type === 'workspace/changes').data.turn, 1)
})

function 系统(序号, 标识, 轮次号, 步骤, 额外 = {}) {
  return 事件(序号, 'system/message', {
    turn: 轮次号,
    step: 步骤,
    message: {
      id: 标识,
      role: 'system',
      source: { kind: 'system-prompt' },
      content: [{ type: 'text', text: `系统提示 ${标识}` }],
    },
  }, { surfaceOp: 'append', ...额外 })
}

function 轮内助手(序号, 标识, 轮次号, 步骤 = 1) {
  return 事件(序号, 'assistant/message', {
    turn: 轮次号,
    step: 步骤,
    message: {
      id: 标识,
      role: 'assistant',
      content: [{ type: 'text', text: `回答 ${标识}` }],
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
  const 记录 = 带系统头的三轮日志()
  const 计划 = 计划重写(记录, [删除证据(记录, 0, 6, 1, 22)])
  assert.ok(计划.deleteSeqs.includes(9), '后续系统头 replace 链应随旧引用一起清理')
  assert.ok(计划.deleteSeqs.includes(17))
  const 结果 = 应用重写计划(记录, 计划)
  assert.equal(结果.events.length, 14)
  assert.deepEqual(结果.events.map((事件) => 事件.seq), Array.from({ length: 14 }, (忽略, 下标) => 下标))
  assert.deepEqual(结果.events.slice(0, 3).map((事件) => 事件.type), ['turn/start', 'step/start', 'system/message'])
  const 系统头 = 结果.events[2]
  assert.equal(系统头.data.message.id, 'system-3', '应保留最新系统提示，而不是恢复过期首版')
  assert.equal(系统头.data.turn, 1)
  assert.equal(系统头.data.step, 1)
  assert.equal(系统头.surfaceOp, 'append')
  assert.equal(系统头.sourceEventSeqs, undefined)
  assert.equal(结果.events.filter((事件) => 事件.type === 'system/message').length, 1)
  assert.deepEqual(结果.events.filter((事件) => 事件.type === 'turn/start').map((事件) => 事件.data.turn), [1, 2])
  assert.equal(结果.events.some((事件) => 事件.data?.id === 'user-1'), false)
  assert.equal(结果.events.some((事件) => 事件.data?.id === 'user-2'), true)
  assert.equal(结果.events.some((事件) => 事件.data?.id === 'user-3'), true)
})

test('删除全部表面后不伪造系统头，只保留无表面 Session 记录', () => {
  const 事件列表 = 带系统头的三轮日志().events.slice(0, 7)
  事件列表.push(用户(7, 'session-editor-only-round', '', {
    surfaceOp: { op: 'replace', startSeq: 3, endSeq: 4 }, sourceEventSeqs: [3, 4],
  }))
  事件列表.push(事件(8, 'session/end-seed', {}))
  const 记录 = 日志(事件列表)
  const 结果 = 应用重写计划(记录, 计划重写(记录, [删除证据(记录, 0, 6, 1, 7)]))
  assert.deepEqual(结果.events.map((事件) => 事件.type), ['session/end-seed'])
  assert.equal(结果.events[0].seq, 0)
})

test('受保护系统头没有合法存活 step 时 fail-closed', () => {
  const 记录 = 日志([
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
  const 计划 = 计划重写(记录, [删除证据(记录, 0, 5, 1, 9)])
  assert.throws(() => 应用重写计划(记录, 计划), /没有可接收它的 step\/start/)
})
