import test from 'node:test'
import assert from 'node:assert/strict'

import { 轮次导航投影 } from '../轮次导航.js'

function 事件(序号, 类型, 数据) {
  return { seq: 序号, time: 1000 + 序号, type: 类型, data: 数据 }
}

function 用户(序号, 标识, 文本, 区间) {
  return 事件(序号, 'user/message', {
    id: 标识, role: 'user', source: { kind: 'user', ...(区间 ? { sessionEditor: 区间 } : {}) },
    content: [{ type: 'text', text: 文本 }],
  })
}

function 墓碑(序号, 标识, 区间) {
  return 事件(序号, 'user/message', {
    id: 标识, role: 'user', source: { kind: 'user', sessionEditor: { ...区间, tombstone: true } }, content: [],
  })
}

function 助手(序号, 轮次, 文本) {
  return 事件(序号, 'assistant/message', {
    turn: 轮次, step: 1, message: { id: `a${序号}`, role: 'assistant', content: [{ type: 'text', text: 文本 }] }, stream: [],
  })
}

function 折叠(事件列表) {
  return 事件列表.reduce((状态, 事件项) => 轮次导航投影.apply(状态, 事件项), 轮次导航投影.init())
}

function 完整两轮() {
  return [
    事件(6, 'turn/start', { turn: 1 }),
    用户(10, 'u1', '  第一轮\n提问  '),
    助手(20, 1, '第一轮回答'),
    事件(30, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
    事件(300, 'turn/start', { turn: 2 }),
    用户(310, 'u2', '第二轮提问'),
    助手(320, 2, '第二轮回答'),
    事件(330, 'turn/end', { turn: 2, reason: { kind: 'completed' } }),
  ]
}

test('保留原生 turn/start 锚点、首条提问和最终回答预览', () => {
  const 状态 = 折叠(完整两轮())
  assert.deepEqual(轮次导航投影.wire.view(状态), [
    { turn: 1, seq: 6, prompt: '第一轮 提问', response: '第一轮回答' },
    { turn: 2, seq: 300, prompt: '第二轮提问', response: '第二轮回答' },
  ])
  assert.equal(轮次导航投影.key, 'turnOutline')
  assert.equal(轮次导航投影.stateVersion, 3)
  assert.equal(轮次导航投影.wire.summary, false)
  assert.doesNotThrow(() => 轮次导航投影.stateSchema.parse(状态))
})

test('replace 删除标记按完整区间移除导航，不影响其它轮次', () => {
  const 前序状态 = 折叠(完整两轮())
  const 后序状态 = 轮次导航投影.apply(前序状态, 墓碑(400, 'session-editor-r1', {
    version: 1, startSeq: 6, endSeq: 30,
  }))
  assert.deepEqual(轮次导航投影.wire.view(后序状态), [
    { turn: 2, seq: 300, prompt: '第二轮提问', response: '第二轮回答' },
  ])
  assert.equal(轮次导航投影.wire.viewSchema.parse(轮次导航投影.wire.view(后序状态)).length, 1)
  const 未命中 = 轮次导航投影.apply(后序状态, 墓碑(401, 'session-editor-miss', {
    version: 1, startSeq: 900, endSeq: 920,
  }))
  assert.equal(未命中, 后序状态, '未命中删除区间必须保持 state 引用不变')
})

test('deferred append 删除标记同样移除导航，且标记不会冒充提问', () => {
  const 前序状态 = 折叠(完整两轮())
  const 后序状态 = 轮次导航投影.apply(前序状态, 用户(400, 'session-editor-r2', '（这一轮对话已被用户删除，不要再引用它。）', {
    version: 1, startSeq: 300, endSeq: 330, deferred: true,
  }))
  assert.deepEqual(轮次导航投影.wire.view(后序状态), [
    { turn: 1, seq: 6, prompt: '第一轮 提问', response: '第一轮回答' },
  ])
  const 忽略损坏标记 = 轮次导航投影.apply(后序状态, 用户(401, 'session-editor-bad', '不应成为提问'))
  assert.equal(忽略损坏标记, 后序状态)
})

test('删除正在起草的最新轮次会清空 draft，避免污染后续轮次', () => {
  const 前序状态 = 折叠([
    事件(0, 'turn/start', { turn: 1 }),
    用户(1, 'u1', '问题'),
    助手(2, 1, '尚未结束的回答'),
  ])
  assert.equal(前序状态.draft, '尚未结束的回答')
  const 后序状态 = 轮次导航投影.apply(前序状态, 墓碑(3, 'session-editor-current', {
    version: 1, startSeq: 0, endSeq: 2,
  }))
  assert.deepEqual(后序状态, { turns: [], draft: '' })
  const 下一轮 = [
    事件(4, 'turn/start', { turn: 2 }),
    用户(5, 'u2', '正确方向'),
  ].reduce((状态, 事件项) => 轮次导航投影.apply(状态, 事件项), 后序状态)
  assert.deepEqual(轮次导航投影.wire.view(下一轮), [
    { turn: 2, seq: 4, prompt: '正确方向', response: '' },
  ])
})
