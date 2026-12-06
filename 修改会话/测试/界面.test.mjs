import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import { TYPERT } from '../远程.js'

async function 加载客户端() {
  const 源 = await readFile(new URL('../界面.js', import.meta.url), 'utf8')
  let 定义
  const 沙箱 = {
    console,
    window: { __ModuleLoader__: { load: (值) => { 定义 = 值 } } },
    globalThis: {},
    queueMicrotask,
    setTimeout,
    clearTimeout,
    Intl,
    Date,
    Math,
  }
  沙箱.globalThis = 沙箱
  vm.createContext(沙箱)
  const 测试源 = 源.replace('    return {\n      inject:', '    globalThis.__测试 = { 创建隐藏管理器, 回合操作, 弹窗, 操作弹窗, 远程贡献 };\n    return {\n      inject:')
  vm.runInContext(测试源, 沙箱, { filename: '界面.js' })
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    useState: (初始) => [初始, () => {}], useEffect: () => {}, useRef: (current) => ({ current }),
    useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
  }
  const 插件 = 定义.factory(() => React)
  return { 插件, 测试: 沙箱.__测试, 源 }
}

function 可序列化(值) {
  return JSON.parse(JSON.stringify(值))
}

function 查找按钮(树, 文本) {
  if (!树 || typeof 树 !== 'object') return undefined
  if (树.type === 'button' && 树.children.includes(文本)) return 树
  for (const 子 of 树.children || []) {
    const 命中 = 查找按钮(子, 文本)
    if (命中 !== undefined) return 命中
  }
  return undefined
}

test('Client 与 Host 使用同一 Remote 契约', async () => {
  const { 测试 } = await 加载客户端()
  assert.deepEqual(可序列化(测试.远程贡献.descriptors), 可序列化(TYPERT.invocations))
})

test('删除隐藏按事件对象和完整区间工作，不跨 Session 误伤', async () => {
  const { 测试 } = await 加载客户端()
  let 定义
  let 窗口
  let 监听
  const events = [
    { type: 'turn/start', seq: 1, time: 1, data: { turn: 1 } },
    { type: 'user/message', seq: 2, time: 2, surfaceOp: 'append', data: { id: 'u1', role: 'user', content: [] } },
    { type: 'tool/call', seq: 3, time: 3, data: { turn: 1, step: 1 } },
    { type: 'assistant/message', seq: 4, time: 4, surfaceOp: 'append', data: { turn: 1, step: 1, message: { id: 'a1' } } },
    { type: 'turn/end', seq: 5, time: 5, data: { turn: 1 } },
    {
      type: 'user/message', seq: 6, time: 6, surfaceOp: { op: 'replace', startSeq: 2, endSeq: 4 },
      data: { id: 'session-editor-r1', role: 'user', source: { kind: 'user', sessionEditor: { version: 1, startSeq: 1, endSeq: 5 } }, content: [] },
    },
  ]
  窗口 = { revision: 1, entries: events.map((event) => ({ type: 'event', event })) }
  const source = { getSnapshot: () => 窗口, subscribe: (fn) => { 监听 = fn; return () => {} } }
  const ctx = {
    sessions: { binding: () => ({ eventSource: source }) },
    uiConversation: { events: { register: (值) => { 定义 = 值; return () => {} } } },
  }
  const 管理器 = 测试.创建隐藏管理器()
  管理器.注册(ctx)
  管理器.watch(ctx, 's1')
  await new Promise((resolve) => setImmediate(resolve))
  for (const event of events.slice(0, 5)) assert.equal(定义.match(event)?.exclusive, true)
  assert.equal(定义.match(events[5]), null)
  const 另一会话同序号 = { type: 'turn/start', seq: 1, time: 1, data: { turn: 1 } }
  assert.equal(定义.match(另一会话同序号), null)

  // 模拟物理重写：replacement 消失、事件对象与 seq 空间全部更新，旧标记必须撤销。
  const 新事件 = { type: 'turn/start', seq: 1, time: 99, data: { turn: 1 } }
  窗口 = { revision: 2, entries: [{ type: 'event', event: 新事件 }] }
  监听()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(定义.match(新事件), null)
  assert.equal(管理器._state('s1').targets.size, 0)

  // 0.3.x 已写入的用户占位气泡也必须消失，正常编辑 replacement 则不受影响（上方 events[5]）。
  const 旧原文 = { type: 'user/message', seq: 1, time: 100, surfaceOp: 'append', data: { id: 'old-target', content: [] } }
  const 旧占位 = {
    type: 'user/message', seq: 2, time: 101, surfaceOp: { op: 'replace', startSeq: 1, endSeq: 1 },
    data: { id: 'session-editor-legacy', source: { sessionEditor: { version: 1, startSeq: 1, endSeq: 1 } }, content: [{ type: 'text', text: '（这一轮对话已被用户删除，不要再引用它。）' }] },
  }
  窗口 = { revision: 3, entries: [旧原文, 旧占位].map((event) => ({ type: 'event', event })) }
  监听()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(定义.match(旧原文)?.exclusive, true)
  assert.equal(定义.match(旧占位)?.exclusive, true)
  管理器.清理()
})

test('deferred append 删除标记也能隐藏完整原始轮次', async () => {
  const { 测试 } = await 加载客户端()
  let 定义
  const events = [
    { type: 'turn/start', seq: 0, time: 1, data: { turn: 1 } },
    { type: 'user/message', seq: 1, time: 2, surfaceOp: 'append', data: { id: 'u1', content: [] } },
    { type: 'assistant/message', seq: 2, time: 3, surfaceOp: 'append', data: { turn: 1, message: { id: 'a1' } } },
    { type: 'turn/end', seq: 3, time: 4, data: { turn: 1 } },
    { type: 'user/message', seq: 4, time: 5, surfaceOp: 'append', data: { id: 'session-editor-deferred-1', role: 'user', source: { sessionEditor: { version: 1, startSeq: 0, endSeq: 3, deferred: true, tombstone: true } }, content: [] } },
  ]
  const source = { getSnapshot: () => ({ revision: 1, entries: events.map((event) => ({ type: 'event', event })) }), subscribe: () => () => {} }
  const ctx = {
    sessions: { binding: () => ({ eventSource: source }) },
    uiConversation: { events: { register: (值) => { 定义 = 值; return () => {} } } },
  }
  const 管理器 = 测试.创建隐藏管理器()
  管理器.注册(ctx)
  管理器.watch(ctx, 's1')
  await new Promise((resolve) => setImmediate(resolve))
  for (const event of events.slice(0, 4)) assert.equal(定义.match(event)?.exclusive, true)
  assert.equal(定义.match(events[4])?.exclusive, true)
  管理器.清理()
})

test('停止轮次的中断、已停止和注入上下文事件一起隐藏，下一轮保留', async () => {
  const { 测试 } = await 加载客户端()
  let 定义
  const events = [
    { type: 'turn/start', seq: 22, time: 1, data: { turn: 1 } },
    { type: 'user/message', seq: 25, time: 2, surfaceOp: 'append', data: { id: 'u-stop', source: { kind: 'user' }, content: [] } },
    { type: 'user/message', seq: 26, time: 3, surfaceOp: 'append', data: { id: 'ctx-stop', source: { kind: 'runtime-context' }, content: [] } },
    { type: 'assistant/attempt', seq: 28, time: 4, data: { turn: 1, step: 1, stream: [] } },
    { type: 'turn/end', seq: 30, time: 5, data: { turn: 1, reason: { kind: 'aborted', reason: { kind: 'user' } } } },
    { type: 'user/message', seq: 31, time: 6, surfaceOp: { op: 'replace', startSeq: 25, endSeq: 26 }, data: { id: 'session-editor-stop', role: 'user', source: { sessionEditor: { version: 1, startSeq: 22, endSeq: 30, tombstone: true } }, content: [] } },
    { type: 'turn/start', seq: 46, time: 7, data: { turn: 2 } },
    { type: 'user/message', seq: 49, time: 8, surfaceOp: 'append', data: { id: 'u-next', source: { kind: 'user' }, content: [] } },
    { type: 'user/message', seq: 50, time: 9, surfaceOp: 'append', data: { id: 'ctx-next', source: { kind: 'runtime-context' }, content: [] } },
  ]
  const source = { getSnapshot: () => ({ revision: 1, entries: events.map((event) => ({ type: 'event', event })) }), subscribe: () => () => {} }
  const ctx = {
    sessions: { binding: () => ({ eventSource: source }) },
    uiConversation: { events: { register: (值) => { 定义 = 值; return () => {} } } },
  }
  const 管理器 = 测试.创建隐藏管理器()
  管理器.注册(ctx)
  管理器.watch(ctx, 's1')
  await new Promise((resolve) => setImmediate(resolve))
  for (const event of events.slice(0, 5)) assert.equal(定义.match(event)?.exclusive, true)
  assert.equal(定义.match(events[5])?.exclusive, true)
  for (const event of events.slice(6)) assert.equal(定义.match(event), null)
  管理器.清理()
})

test('Session 换绑会退订旧 source，卸载后不再执行 pending rebuild', async () => {
  const { 测试 } = await 加载客户端()
  let 定义
  let binding
  let 窗口
  let 旧退订 = 0
  const 旧事件 = { type: 'turn/start', seq: 0, time: 1, data: { turn: 1 } }
  const source1 = {
    getSnapshot: () => ({ revision: 1, entries: [{ type: 'event', event: 旧事件 }] }),
    subscribe: () => { 旧退订 += 1; return () => { 旧退订 -= 1 } },
  }
  const 新事件 = { type: 'turn/start', seq: 0, time: 2, data: { turn: 1 } }
  const source2 = {
    getSnapshot: () => 窗口,
    subscribe: () => () => {},
  }
  窗口 = { revision: 1, entries: [{ type: 'event', event: 新事件 }] }
  binding = { eventSource: source1 }
  const ctx = {
    sessions: { binding: () => binding },
    uiConversation: { events: { register: (值) => { 定义 = 值; return () => {} } } },
  }
  const 管理器 = 测试.创建隐藏管理器()
  管理器.注册(ctx)
  管理器.watch(ctx, 's1')
  binding = { eventSource: source2 }
  管理器.watch(ctx, 's1')
  assert.equal(旧退订, 0)
  assert.equal(管理器._state('s1').source, source2)
  assert.equal(定义.match(新事件), null)
  管理器._state('s1').ranges.push({ startSeq: 0, endSeq: 0 })
  管理器._state('s1').targets.add(新事件)
  管理器.清理()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(管理器._state('s1'), undefined)
})

test('父插件挂载 RPC，子插件显式 inject namespace 后才注册界面', async () => {
  const { 插件, 测试, 源 } = await 加载客户端()
  assert.equal(源.includes('localStorage'), false)
  assert.equal(源.includes('window.confirm'), false)
  assert.equal(源.includes('window.alert'), false)
  assert.deepEqual([...插件.inject], ['remote'])
  const slots = []
  const menus = []
  const calls = []
  let 挂载
  let 子插件
  const 父remote = { $mount: async (贡献) => { 挂载 = 贡献; return () => {} } }
  Object.defineProperty(父remote, 'sessionEditor', {
    get() { throw new Error('cannot get property "remote.sessionEditor" without inject') },
  })
  const ctx = {
    remote: 父remote,
    plugin: async (插件定义) => {
      子插件 = 插件定义
      const 子ctx = Object.create(ctx)
      子ctx.remote = {
        sessionEditor: { execute: async (载荷) => {
          calls.push(载荷)
          return { ok: true, value: { ok: true, value: { status: 'done', message: '会话已删除。' } } }
        } },
      }
      await 插件定义.apply(子ctx)
      return () => {}
    },
    slots: {
      inject: (_name, fn) => fn(),
      register: (声明, _renderer) => { slots.push(声明); return () => {} },
    },
    contextMenus: { register: (贡献) => { menus.push(贡献); return () => {} } },
    workspaces: { list: { getSnapshot: () => ({ items: [] }) } },
    sessions: { binding: () => undefined },
    uiConversation: { events: { register: () => () => {} } },
    effect: (fn) => { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
  }
  await 插件.apply(ctx)
  assert.equal(挂载.package, 'dsh-session-editor')
  assert.ok(子插件.inject.includes('remote.sessionEditor'))
  assert.ok(slots.some((项) => 项.name === 'shell.overlay' && 项.id === 'session-editor.operation-dialog'))
  assert.ok(slots.some((项) => 项.name === 'conversation.chat.user-actions' && 项.id === 'session-editor.round-actions'))
  assert.equal(slots.some((项) => 项.name === 'conversation.chat.assistant-actions'), false)
  assert.equal(menus.length, 1)
  const 删除 = menus[0].resolve({ sessionId: 's1', title: '测试' }).find((项) => 项.id === 'delete-session')
  删除.run()
  const 请求 = 测试.弹窗.当前
  assert.equal(请求.closeOnSuccess, true)
  assert.equal(await 请求.run(请求.requestId), '会话已删除。')
  assert.equal(calls[0].op, 'delete-session')
  assert.equal(calls[0].sessionId, 's1')
  测试.弹窗.清理()
})

test('整会话删除成功后直接关闭面板，失败才在面板内提示', async () => {
  const { 测试 } = await 加载客户端()
  let 失败 = false
  const 配置 = () => ({
    title: '删除会话', body: '删除会话「测试」？', confirmLabel: '永久删除', danger: true, closeOnSuccess: true,
    run: async () => {
      if (失败) throw new Error('磁盘写入失败')
      return '会话已删除。'
    },
  })
  测试.弹窗.打开(配置())
  await 查找按钮(测试.操作弹窗(), '永久删除').props.onClick()
  assert.equal(测试.弹窗.当前, null)

  失败 = true
  测试.弹窗.打开(配置())
  await 查找按钮(测试.操作弹窗(), '永久删除').props.onClick()
  assert.equal(测试.弹窗.当前?.result, null)
  assert.equal(测试.弹窗.当前?.busy, false)
  assert.equal(测试.弹窗.当前?.error, '磁盘写入失败')
  assert.equal(测试.弹窗.当前?.title, '删除会话')

  // 其它操作仍保留结果面板，closeOnSuccess 只影响显式声明的弹窗。
  测试.弹窗.打开({ title: '移动会话', body: '移动会话？', confirmLabel: '移动', run: async () => '会话已移动。' })
  await 查找按钮(测试.操作弹窗(), '移动').props.onClick()
  assert.equal(测试.弹窗.当前?.result, '会话已移动。')
  测试.弹窗.清理()
})

test('整轮删除直接执行不确认，编辑仍用 root 弹窗', async () => {
  const { 测试 } = await 加载客户端()
  const calls = []
  const 隐藏 = []
  let deferred = false
  const ctx = {
    remote: { sessionEditor: { execute: async (载荷) => {
      calls.push(载荷)
      if (载荷.op === 'round-info') return { ok: true, value: { ok: true, value: { round: { prompt: '原始提问' } } } }
      return { ok: true, value: { ok: true, value: {
        status: 'surface-committed', round: { startSeq: 1, endSeq: 5 },
        ...(deferred ? { deferred: true, message: '物理删除及压缩摘要清理将在会话关闭后完成。' } : {}),
      } } }
    } } },
  }
  const 管理器 = { watch: () => {}, 隐藏范围: (...范围) => 隐藏.push(范围) }
  const tree = 测试.回合操作({ messageId: 'm1', sessionId: 's1' }, ctx, 管理器)
  assert.equal(tree.type, 'span')
  assert.equal(tree.props.style.order, undefined)
  assert.equal(tree.children.length, 2)
  const [编辑, 删除] = tree.children
  // 删除：点一次即发 RPC，不弹确认；普通删除成功后保持安静。
  deferred = false
  await 删除.props.点击()
  assert.equal(calls.at(-1).op, 'delete-round')
  assert.equal(测试.弹窗.当前, null, '删除成功后不得残留任何弹窗')
  assert.deepEqual(隐藏.at(-1), ['s1', 1, 5])
  // 已压缩轮次返回 deferred 时给出物理删除时间提示，但仍不是二次确认。
  deferred = true
  await 删除.props.点击()
  assert.equal(测试.弹窗.当前?.resultTitle, '删除已受理')
  assert.match(测试.弹窗.当前?.result ?? '', /压缩摘要清理将在会话关闭后完成/)
  测试.弹窗.清理()

  deferred = false
  await 编辑.props.点击()
  const 编辑请求 = 测试.弹窗.当前
  assert.equal(编辑请求.editor.text, '原始提问')
  const requestId = 编辑请求.requestId
  assert.equal(await 编辑请求.run(requestId, { text: '改写后的提问', clientTimeZone: 'Asia/Shanghai' }), null)
  assert.equal(calls.at(-1).op, 'edit-round')
  assert.equal(calls.at(-1).requestId, requestId)
  assert.equal(calls.at(-1).text, '改写后的提问')
  assert.equal(calls.at(-1).clientTimeZone, 'Asia/Shanghai')
  测试.弹窗.清理()
})

test('整轮删除出错时弹窗提示错误原因', async () => {
  const { 测试 } = await 加载客户端()
  const calls = []
  const 管理器 = { watch: () => {}, 隐藏范围: () => {} }
  const ctx = {
    remote: { sessionEditor: { execute: async (载荷) => {
      calls.push(载荷)
      return { ok: true, value: { ok: false, error: { code: 'surface-missing', message: '当前可见上下文中没有可替换消息' } } }
    } } },
  }
  const tree = 测试.回合操作({ messageId: 'm1', sessionId: 's1' }, ctx, 管理器)
  await tree.children[1].props.点击()
  assert.equal(calls.at(-1).op, 'delete-round', '失败也必须是直接调用的结果，而非确认框')
  assert.equal(测试.弹窗.当前?.resultTitle, '删除失败')
  assert.match(测试.弹窗.当前?.result ?? '', /当前可见上下文中没有可替换消息/)
  测试.弹窗.清理()
})
