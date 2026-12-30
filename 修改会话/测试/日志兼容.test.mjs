import assert from 'node:assert/strict'
import test from 'node:test'

import { 计划重写, 应用重写计划, 移动重写日志 } from '../会话日志.js'

const 头 = {
  version: 4,
  id: 'session-rewrite-test',
  createdAt: 1,
  isSeeded: false,
  delegationDepth: 0,
  cwd: 'D:\\测试',
  agentPreset: 'standard',
}

function 事件(seq, type, time, data, extra = {}) {
  return { type, seq, time, data, ...extra }
}

function 请求头(seq, provider, reason, tools = []) {
  return 事件(seq, 'request/header', 100 + seq, {
    header: { config: { provider, model: `${provider}-model` }, ...(tools.length === 0 ? {} : { tools }) },
    reason,
  })
}

function 用户(seq, id, text) {
  return 事件(seq, 'user/message', 100 + seq, {
    id,
    role: 'user',
    source: { kind: 'user' },
    content: [{ type: 'text', text }],
  }, { surfaceOp: 'append' })
}

test('删除前缀后恢复被删请求头的真实快照，后续重试仍与 provider 对齐', () => {
  const q头 = 请求头(6, 'provider-q', 'change', [{ name: 'sentinel', description: 'kept from the deleted snapshot' }])
  const sourceEvents = [
    事件(0, 'turn/start', 100, { turn: 1 }),
    事件(1, 'step/start', 101, { turn: 1, step: 1 }),
    请求头(2, 'provider-p', 'initial'),
    用户(3, 'u1', '旧的一轮'),
    事件(4, 'llm/retry', 104, { retryId: 'retry-p', turn: 1, step: 1, provider: 'provider-p', policyKey: 'test-policy', retry: 1 }),
    事件(5, 'llm/retry-started', 105, { retryId: 'retry-p', turn: 1, step: 1, retry: 1 }),
    { ...q头, seq: 6 },
    事件(7, 'step/end', 107, { turn: 1, step: 1 }),
    事件(8, 'turn/end', 108, { turn: 1, reason: { kind: 'completed' } }),
    事件(9, 'turn/start', 109, { turn: 2 }),
    事件(10, 'step/start', 110, { turn: 2, step: 1 }),
    事件(11, 'llm/retry', 111, { retryId: 'retry-q', turn: 2, step: 1, provider: 'provider-q', policyKey: 'test-policy', retry: 1 }),
    事件(12, 'llm/retry-started', 112, { retryId: 'retry-q', turn: 2, step: 1, retry: 1 }),
    事件(13, 'step/end', 113, { turn: 2, step: 1 }),
    事件(14, 'turn/end', 114, { turn: 2, reason: { kind: 'completed' } }),
  ]
  const log = { header: 头, inheritedEventCount: 0, events: sourceEvents }
  const plan = 计划重写(log, [{ startSeq: 0, endSeq: 8, turn: 1 }])
  assert.equal(plan.blocked, false)
  const result = 应用重写计划(log, plan)

  assert.deepEqual(result.events.map((item) => item.seq), result.events.map((_, index) => index))
  const restored = result.events.find((item) => item.type === 'request/header')
  assert.equal(restored.data.reason, 'resume')
  assert.equal(restored.data.header.config.provider, 'provider-q')
  assert.deepEqual(restored.data.header.tools, q头.data.header.tools)
  assert.equal(restored.data.startsSeries, undefined)
  assert.equal(restored.seq, 2, '新请求头应位于首个存活 step/start 后，并重算之后的 seq')
  assert.ok(restored.time >= result.events[1].time && restored.time <= result.events[3].time)

  const retry = result.events.find((item) => item.type === 'llm/retry')
  assert.equal(retry.data.provider, restored.data.header.config.provider)
  assert.equal(retry.data.turn, 1, '旧 turn 2 应被重编号为 1')
  assert.equal(result.events.some((item) => item.data?.provider === 'provider-p'), false)
  assert.equal(result.events.some((item) => item.data?.id === 'u1'), false)
})

test('未删到生效请求头时不生成多余的 resume 快照', () => {
  const sourceEvents = [
    事件(0, 'turn/start', 100, { turn: 1 }),
    事件(1, 'step/start', 101, { turn: 1, step: 1 }),
    请求头(2, 'provider-p', 'initial'),
    事件(3, 'llm/retry', 103, { retryId: 'r1', turn: 1, step: 1, provider: 'provider-p', policyKey: 'k', retry: 1 }),
    事件(4, 'llm/retry-started', 104, { retryId: 'r1', turn: 1, step: 1, retry: 1 }),
    事件(5, 'step/end', 105, { turn: 1, step: 1 }),
    事件(6, 'turn/end', 106, { turn: 1, reason: { kind: 'completed' } }),
    事件(7, 'turn/start', 107, { turn: 2 }),
    事件(8, 'step/start', 108, { turn: 2, step: 1 }),
    事件(9, 'step/end', 109, { turn: 2, step: 1 }),
    事件(10, 'turn/end', 110, { turn: 2, reason: { kind: 'completed' } }),
  ]
  const log = { header: 头, inheritedEventCount: 0, events: sourceEvents }
  const result = 应用重写计划(log, 计划重写(log, [{ startSeq: 7, endSeq: 10, turn: 2 }]))
  assert.equal(result.events.filter((item) => item.type === 'request/header').length, 1)
  assert.equal(result.events[2].data.reason, 'initial')
  assert.equal(result.events[3].data.provider, 'provider-p')
})

test('压缩事务任一成员被引用收敛删除时，其余成员、摘要与 checkpoint 一并清理', () => {
  const sourceEvents = [
    事件(0, 'turn/start', 100, { turn: 1 }),
    事件(1, 'step/start', 101, { turn: 1, step: 1 }),
    请求头(2, 'provider-p', 'initial'),
    用户(3, 'u1', '第一轮的问题'),
    事件(4, 'step/end', 104, { turn: 1, step: 1 }),
    事件(5, 'turn/end', 105, { turn: 1, reason: { kind: 'completed' } }),
    事件(6, 'turn/start', 106, { turn: 2 }),
    事件(7, 'step/start', 107, { turn: 2, step: 1 }),
    事件(8, 'step/end', 108, { turn: 2, step: 1 }),
    事件(9, 'compaction/start', 109, { compactionId: 'compact-1', turn: 2 }),
    事件(10, 'compaction/summary', 110, {
      compactionId: 'compact-1', summary: '第一轮摘要', shadowedRange: { start: 3, end: 3 },
      shadowedSeqs: [3], shadowedTokenCount: 10, provider: 'provider-p', model: 'provider-p-model',
    }),
    事件(11, 'user/message', 111, {
      id: 'checkpoint-1', role: 'user',
      source: { kind: 'compact-checkpoint', compactionId: 'compact-1' },
      content: [{ type: 'text', text: '第一轮摘要' }],
    }, { surfaceOp: { op: 'replace', startSeq: 3, endSeq: 3 }, sourceEventSeqs: [9, 10, 3] }),
    事件(12, 'compaction/end', 112, { compactionId: 'compact-1', turn: 2 }),
    事件(13, 'step/start', 113, { turn: 2, step: 2 }),
    用户(14, 'u2', '第二轮的问题'),
    事件(15, 'step/end', 115, { turn: 2, step: 2 }),
    事件(16, 'turn/end', 116, { turn: 2, reason: { kind: 'completed' } }),
  ]
  const log = { header: 头, inheritedEventCount: 0, events: sourceEvents }
  const plan = 计划重写(log, [{ startSeq: 0, endSeq: 5, turn: 1 }])
  assert.equal(plan.blocked, false)
  for (const seq of [9, 10, 11, 12]) assert.ok(plan.deleteSeqs.includes(seq), `缺少压缩事务成员 ${seq}`)
  const result = 应用重写计划(log, plan)
  assert.equal(result.events.some((item) => item.type.startsWith('compaction/')), false)
  assert.equal(result.events.some((item) => item.data?.id === 'checkpoint-1'), false)
  assert.equal(result.events.some((item) => item.data?.id === 'u1'), false)
  assert.equal(result.events.some((item) => item.data?.id === 'u2'), true)
  assert.equal(result.events.filter((item) => item.type === 'request/header').at(-1).data.reason, 'resume')
  assert.deepEqual(result.events.map((item) => item.seq), result.events.map((_, index) => index))
})

test('environment/change 在删除旧轮后存活并参与重编号，不被 fail-closed 拒绝', () => {
  const sourceEvents = [
    事件(0, 'turn/start', 100, { turn: 1 }),
    事件(1, 'step/start', 101, { turn: 1, step: 1 }),
    用户(2, 'u1', '旧问题'),
    事件(3, 'step/end', 103, { turn: 1, step: 1 }),
    事件(4, 'turn/end', 104, { turn: 1, reason: { kind: 'completed' } }),
    事件(5, 'environment/change', 105, { id: 'env-target' }),
    事件(6, 'turn/start', 106, { turn: 2 }),
    事件(7, 'step/start', 107, { turn: 2, step: 1 }),
    用户(8, 'u2', '新问题'),
    事件(9, 'step/end', 109, { turn: 2, step: 1 }),
    事件(10, 'turn/end', 110, { turn: 2, reason: { kind: 'completed' } }),
  ]
  const log = { header: 头, inheritedEventCount: 0, events: sourceEvents }
  const plan = 计划重写(log, [{ startSeq: 0, endSeq: 4, turn: 1 }])
  assert.equal(plan.blocked, false)
  const result = 应用重写计划(log, plan)
  assert.deepEqual(result.events.map((item) => item.seq), result.events.map((_, index) => index))
  assert.equal(result.events[0].type, 'environment/change')
  assert.equal(result.events[0].data.id, 'env-target')
  assert.equal(result.events.filter((item) => item.type === 'environment/change').length, 1)
  const 后续轮 = result.events.filter((item) => item.type === 'turn/start').at(-1)
  assert.equal(后续轮.data.turn, 1)
})

test('移动会话改用目标默认环境主目录，并同步已有的 environment/change', () => {
  const 原日志 = {
    header: { ...头, cwd: 'D:\\旧工作区' },
    inheritedEventCount: 0,
    events: [
      事件(0, 'turn/start', 100, { turn: 1 }),
      事件(1, 'environment/change', 101, { id: 'env-old' }),
      事件(2, 'step/start', 102, { turn: 1, step: 1 }),
      用户(3, 'u1', '问题'),
      事件(4, 'step/end', 104, { turn: 1, step: 1 }),
      事件(5, 'turn/end', 105, { turn: 1, reason: { kind: 'completed' } }),
    ],
  }
  const 移动 = 移动重写日志(原日志, 'D:\\新工作区', 'env-new', 777)
  assert.equal(移动.需改目录, true)
  assert.equal(移动.需换环境, true)
  assert.equal(移动.日志.header.cwd, 'D:\\新工作区')
  const 环境事件 = 移动.日志.events.filter((项) => 项.type === 'environment/change')
  assert.equal(环境事件.length, 2)
  assert.deepEqual(环境事件.at(-1), {
    type: 'environment/change', seq: 移动.日志.events.length - 1, time: 777, data: { id: 'env-new' },
  })

  const 不变 = 移动重写日志(移动.日志, 'D:\\新工作区', 'env-new', 888)
  assert.equal(不变.需改目录, false)
  assert.equal(不变.需换环境, false)
  assert.equal(不变.日志, 移动.日志)

  const 未记录环境 = {
    header: { ...头, cwd: 'D:\\旧工作区' },
    inheritedEventCount: 0,
    events: [
      事件(0, 'turn/start', 100, { turn: 1 }),
      事件(1, 'step/start', 101, { turn: 1, step: 1 }),
      用户(2, 'u1', '问题'),
      事件(3, 'step/end', 103, { turn: 1, step: 1 }),
      事件(4, 'turn/end', 104, { turn: 1, reason: { kind: 'completed' } }),
    ],
  }
  const 仅改目录 = 移动重写日志(未记录环境, 'D:\\新工作区', 'env-new', 999)
  assert.equal(仅改目录.需改目录, true)
  assert.equal(仅改目录.需换环境, false)
  assert.equal(仅改目录.日志.events.some((项) => 项.type === 'environment/change'), false)
})
