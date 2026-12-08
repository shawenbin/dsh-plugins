import test from 'node:test'
import assert from 'node:assert/strict'

import { 校验操作 } from '../操作存储.js'

const 基础 = {
  requestId: 'request-1',
  sessionId: 'session-1',
  kind: 'delete-round',
  phase: 'prepared',
  target: { startSeq: 0, endSeq: 1, turn: 1 },
  createdAt: 1,
  updatedAt: 1,
}

test('journal 校验拒绝缺少 workspaceId 的 move', () => {
  assert.throws(
    () => 校验操作({ ...基础, kind: 'move-session' }),
    /workspaceId/,
  )
})

test('journal 校验拒绝缺少 groupId/sourcePath 的 rewrite 证据', () => {
  assert.throws(
    () => 校验操作({ ...基础, phase: 'rewrite-started', rewrite: { sourcePath: 'x', resumePhase: 'prepared' } }),
    /groupId/,
  )
  assert.throws(
    () => 校验操作({ ...基础, phase: 'rewrite-started', rewrite: { groupId: 'g', resumePhase: 'prepared' } }),
    /sourcePath/,
  )
})

test('journal 校验允许完成记录裁剪掉 target 与 rewrite', () => {
  assert.doesNotThrow(() => 校验操作({
    requestId: 'request-done',
    sessionId: 'session-1',
    kind: 'delete-round',
    phase: 'done',
    messageId: 'message-1',
    createdAt: 1,
    updatedAt: 2,
    result: { status: 'done', round: { turn: 1, startSeq: 0, endSeq: 1, ids: [], times: [] } },
  }))
})

test('journal 接受带文本的截断编辑，同时保留旧 edit-round 类型', () => {
  assert.doesNotThrow(() => 校验操作({ ...基础, kind: 'edit-from-round', text: '新开头' }))
  assert.doesNotThrow(() => 校验操作({ ...基础, kind: 'edit-round', text: '旧单轮语义' }))
})

test('journal 校验拒绝未知阶段与非对象 result', () => {
  assert.throws(() => 校验操作({ ...基础, phase: 'unknown-phase' }), /phase/)
  assert.throws(() => 校验操作({ ...基础, result: [] }), /result/)
})