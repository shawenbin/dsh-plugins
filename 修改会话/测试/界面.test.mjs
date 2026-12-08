import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import { TYPERT } from '../远程.js'

async function 加载客户端(React覆盖 = {}) {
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
    ...React覆盖,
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
  const 事件列表 = [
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
  窗口 = { revision: 1, entries: 事件列表.map((事件) => ({ type: 'event', event: 事件 })) }
  const 来源 = { getSnapshot: () => 窗口, subscribe: (函数) => { 监听 = 函数; return () => {} } }
  const 宿主 = {
    sessions: { binding: () => ({ eventSource: 来源 }) },
    uiConversation: { events: { register: (值) => { 定义 = 值; return () => {} } } },
  }
  const 管理器 = 测试.创建隐藏管理器()
  管理器.注册(宿主)
  管理器.监听(宿主, 's1')
  await new Promise((resolve) => setImmediate(resolve))
  for (const 事件 of 事件列表.slice(0, 5)) assert.equal(定义.match(事件)?.exclusive, true)
  assert.equal(定义.match(事件列表[5]), null)
  const 另一会话同序号 = { type: 'turn/start', seq: 1, time: 1, data: { turn: 1 } }
  assert.equal(定义.match(另一会话同序号), null)

  // 模拟物理重写：替换事件 消失、事件对象与 seq 空间全部更新，旧标记必须撤销。
  const 新事件 = { type: 'turn/start', seq: 1, time: 99, data: { turn: 1 } }
  窗口 = { revision: 2, entries: [{ type: 'event', event: 新事件 }] }
  监听()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(定义.match(新事件), null)
  assert.equal(管理器.内部状态('s1').目标集.size, 0)

  // 0.3.x 已写入的用户占位气泡也必须消失，正常编辑 替换事件 则不受影响（上方 事件列表[5]）。
  const 旧原文 = { type: 'user/message', seq: 1, time: 100, surfaceOp: 'append', data: { id: 'old-target', content: [] } }
  const 旧占位 = {
    type: 'user/message', seq: 2, time: 101, surfaceOp: { op: 'replace', startSeq: 1, endSeq: 1 },
    data: { id: 'session-editor-legacy', source: { sessionEditor: { version: 1, startSeq: 1, endSeq: 1 } }, content: [{ type: 'text', text: '（这一轮对话已被用户删除，不要再引用它。）' }] },
  }
  窗口 = { revision: 3, entries: [旧原文, 旧占位].map((事件) => ({ type: 'event', event: 事件 })) }
  监听()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(定义.match(旧原文)?.exclusive, true)
  assert.equal(定义.match(旧占位)?.exclusive, true)
  管理器.清理()
})

test('deferred append 删除标记也能隐藏完整原始轮次', async () => {
  const { 测试 } = await 加载客户端()
  let 定义
  const 事件列表 = [
    { type: 'turn/start', seq: 0, time: 1, data: { turn: 1 } },
    { type: 'user/message', seq: 1, time: 2, surfaceOp: 'append', data: { id: 'u1', content: [] } },
    { type: 'assistant/message', seq: 2, time: 3, surfaceOp: 'append', data: { turn: 1, message: { id: 'a1' } } },
    { type: 'turn/end', seq: 3, time: 4, data: { turn: 1 } },
    { type: 'user/message', seq: 4, time: 5, surfaceOp: 'append', data: { id: 'session-editor-deferred-1', role: 'user', source: { sessionEditor: { version: 1, startSeq: 0, endSeq: 3, deferred: true, tombstone: true } }, content: [] } },
  ]
  const 来源 = { getSnapshot: () => ({ revision: 1, entries: 事件列表.map((事件) => ({ type: 'event', event: 事件 })) }), subscribe: () => () => {} }
  const 宿主 = {
    sessions: { binding: () => ({ eventSource: 来源 }) },
    uiConversation: { events: { register: (值) => { 定义 = 值; return () => {} } } },
  }
  const 管理器 = 测试.创建隐藏管理器()
  管理器.注册(宿主)
  管理器.监听(宿主, 's1')
  await new Promise((resolve) => setImmediate(resolve))
  for (const 事件 of 事件列表.slice(0, 4)) assert.equal(定义.match(事件)?.exclusive, true)
  assert.equal(定义.match(事件列表[4])?.exclusive, true)
  管理器.清理()
})

test('停止轮次的中断、已停止和注入上下文事件一起隐藏，下一轮保留', async () => {
  const { 测试 } = await 加载客户端()
  let 定义
  const 事件列表 = [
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
  const 来源 = { getSnapshot: () => ({ revision: 1, entries: 事件列表.map((事件) => ({ type: 'event', event: 事件 })) }), subscribe: () => () => {} }
  const 宿主 = {
    sessions: { binding: () => ({ eventSource: 来源 }) },
    uiConversation: { events: { register: (值) => { 定义 = 值; return () => {} } } },
  }
  const 管理器 = 测试.创建隐藏管理器()
  管理器.注册(宿主)
  管理器.监听(宿主, 's1')
  await new Promise((resolve) => setImmediate(resolve))
  for (const 事件 of 事件列表.slice(0, 5)) assert.equal(定义.match(事件)?.exclusive, true)
  assert.equal(定义.match(事件列表[5])?.exclusive, true)
  for (const 事件 of 事件列表.slice(6)) assert.equal(定义.match(事件), null)
  管理器.清理()
})

test('Session 换绑会退订旧 source，卸载后不再执行 pending rebuild', async () => {
  const { 测试 } = await 加载客户端()
  let 定义
  let 绑定
  let 窗口
  let 旧退订 = 0
  const 旧事件 = { type: 'turn/start', seq: 0, time: 1, data: { turn: 1 } }
  const 来源一 = {
    getSnapshot: () => ({ revision: 1, entries: [{ type: 'event', event: 旧事件 }] }),
    subscribe: () => { 旧退订 += 1; return () => { 旧退订 -= 1 } },
  }
  const 新事件 = { type: 'turn/start', seq: 0, time: 2, data: { turn: 1 } }
  const 来源二 = {
    getSnapshot: () => 窗口,
    subscribe: () => () => {},
  }
  窗口 = { revision: 1, entries: [{ type: 'event', event: 新事件 }] }
  绑定 = { eventSource: 来源一 }
  const 宿主 = {
    sessions: { binding: () => 绑定 },
    uiConversation: { events: { register: (值) => { 定义 = 值; return () => {} } } },
  }
  const 管理器 = 测试.创建隐藏管理器()
  管理器.注册(宿主)
  管理器.监听(宿主, 's1')
  绑定 = { eventSource: 来源二 }
  管理器.监听(宿主, 's1')
  assert.equal(旧退订, 0)
  assert.equal(管理器.内部状态('s1').来源, 来源二)
  assert.equal(定义.match(新事件), null)
  管理器.内部状态('s1').区间列表.push({ startSeq: 0, endSeq: 0 })
  管理器.内部状态('s1').目标集.add(新事件)
  管理器.清理()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(管理器.内部状态('s1'), undefined)
})

test('父插件挂载 RPC，子插件显式 inject namespace 后才注册界面', async () => {
  const { 插件, 测试, 源 } = await 加载客户端()
  assert.equal(源.includes('localStorage'), false)
  assert.equal(源.includes('window.confirm'), false)
  assert.equal(源.includes('window.alert'), false)
  assert.deepEqual([...插件.inject], ['remote'])
  const 插槽 = []
  const 菜单 = []
  const 调用 = []
  let 挂载
  let 子插件
  const 父远程 = { $mount: async (贡献) => { 挂载 = 贡献; return () => {} } }
  Object.defineProperty(父远程, 'sessionEditor', {
    get() { throw new Error('cannot get property "remote.sessionEditor" without inject') },
  })
  const 宿主 = {
    remote: 父远程,
    plugin: async (插件定义) => {
      子插件 = 插件定义
      const 子宿主 = Object.create(宿主)
      子宿主.remote = {
        sessionEditor: { execute: async (载荷) => {
          调用.push(载荷)
          return { ok: true, value: { ok: true, value: { status: 'done', message: '会话已删除。' } } }
        } },
      }
      await 插件定义.apply(子宿主)
      return () => {}
    },
    slots: {
      inject: (_name, 函数) => 函数(),
      register: (声明, _renderer) => { 插槽.push(声明); return () => {} },
    },
    contextMenus: { register: (贡献) => { 菜单.push(贡献); return () => {} } },
    workspaces: { list: { getSnapshot: () => ({ items: [] }) } },
    sessions: { binding: () => undefined },
    uiConversation: { events: { register: () => () => {} } },
    effect: (函数) => { const 清理函数 = 函数(); return typeof 清理函数 === 'function' ? 清理函数 : () => {} },
  }
  await 插件.apply(宿主)
  assert.equal(挂载.package, 'dsh-session-editor')
  assert.ok(子插件.inject.includes('remote.sessionEditor'))
  assert.ok(插槽.some((项) => 项.name === 'shell.overlay' && 项.id === 'session-editor.operation-dialog'))
  assert.ok(插槽.some((项) => 项.name === 'conversation.chat.user-actions' && 项.id === 'session-editor.round-actions'))
  assert.equal(插槽.some((项) => 项.name === 'conversation.chat.assistant-actions'), false)
  assert.equal(菜单.length, 1)
  const 删除 = 菜单[0].resolve({ sessionId: 's1', title: '测试' }).find((项) => 项.id === 'delete-session')
  删除.run()
  const 请求 = 测试.弹窗.当前
  assert.equal(请求.成功即关闭, true)
  assert.equal(await 请求.执行(请求.请求标识), '会话已删除。')
  assert.equal(调用[0].op, 'delete-session')
  assert.equal(调用[0].sessionId, 's1')
  测试.弹窗.清理()
})

test('整会话删除成功后直接关闭面板，失败才在面板内提示', async () => {
  const { 测试 } = await 加载客户端()
  let 失败 = false
  const 配置 = () => ({
    标题: '删除会话', 正文: '删除会话「测试」？', 确认文案: '永久删除', 危险: true, 成功即关闭: true,
    执行: async () => {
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
  assert.equal(测试.弹窗.当前?.结果, null)
  assert.equal(测试.弹窗.当前?.忙碌, false)
  assert.equal(测试.弹窗.当前?.错误, '磁盘写入失败')
  assert.equal(测试.弹窗.当前?.标题, '删除会话')

  // 其它操作仍保留结果面板，成功即关闭只影响显式声明的弹窗。
  测试.弹窗.打开({ 标题: '移动会话', 正文: '移动会话？', 确认文案: '移动', 执行: async () => '会话已移动。' })
  await 查找按钮(测试.操作弹窗(), '移动').props.onClick()
  assert.equal(测试.弹窗.当前?.结果, '会话已移动。')
  测试.弹窗.清理()
})

test('整轮删除直接执行不确认，编辑仍用 root 弹窗', async () => {
  const { 测试 } = await 加载客户端()
  const 调用 = []
  const 隐藏 = []
  let 延迟 = false
  const 宿主 = {
    remote: { sessionEditor: { execute: async (载荷) => {
      调用.push(载荷)
      if (载荷.op === 'round-info') return { ok: true, value: { ok: true, value: { round: { prompt: '原始提问' } } } }
      return { ok: true, value: { ok: true, value: {
        status: 'surface-committed', round: { startSeq: 1, endSeq: 5 },
        ...(延迟 ? { deferred: true, message: '物理删除及压缩摘要清理将在会话关闭后完成。' } : {}),
      } } }
    } } },
  }
  const 管理器 = { 监听: () => {}, 隐藏范围: (...范围) => 隐藏.push(范围) }
  const 树 = 测试.回合操作({ messageId: 'm1', sessionId: 's1' }, 宿主, 管理器)
  assert.equal(树.type, 'span')
  assert.equal(树.props.style.order, undefined)
  assert.equal(树.children.length, 2)
  const [编辑, 删除] = 树.children
  // 删除：点一次即发 RPC，不弹确认；普通删除成功后保持安静。
  延迟 = false
  await 删除.props.点击()
  assert.equal(调用.at(-1).op, 'delete-round')
  assert.equal(测试.弹窗.当前, null, '删除成功后不得残留任何弹窗')
  assert.deepEqual(隐藏.at(-1), ['s1', 1, 5])
  // 已压缩轮次返回 延迟 时给出物理删除时间提示，但仍不是二次确认。
  延迟 = true
  await 删除.props.点击()
  assert.equal(测试.弹窗.当前?.结果标题, '删除已受理')
  assert.match(测试.弹窗.当前?.结果 ?? '', /压缩摘要清理将在会话关闭后完成/)
  测试.弹窗.清理()

  延迟 = false
  await 编辑.props.点击()
  const 编辑请求 = 测试.弹窗.当前
  assert.equal(编辑请求.编辑器.文本, '原始提问')
  assert.equal(编辑请求.标题, '从此轮截断并重新提问')
  assert.match(JSON.stringify(测试.操作弹窗()), /其后的全部对话/)
  const 请求标识 = 编辑请求.请求标识
  assert.equal(await 编辑请求.执行(请求标识, { 文本: '改写后的提问', clientTimeZone: 'Asia/Shanghai' }), null)
  assert.equal(调用.at(-1).op, 'edit-from-round')
  assert.equal(调用.at(-1).requestId, 请求标识)
  assert.equal(调用.at(-1).text, '改写后的提问')
  assert.equal(调用.at(-1).clientTimeZone, 'Asia/Shanghai')
  测试.弹窗.清理()
})

test('整轮删除出错时弹窗提示错误原因', async () => {
  const { 测试 } = await 加载客户端()
  const 调用 = []
  const 管理器 = { 监听: () => {}, 隐藏范围: () => {} }
  const 宿主 = {
    remote: { sessionEditor: { execute: async (载荷) => {
      调用.push(载荷)
      return { ok: true, value: { ok: false, error: { code: 'surface-missing', message: '当前可见上下文中没有可替换消息' } } }
    } } },
  }
  const 树 = 测试.回合操作({ messageId: 'm1', sessionId: 's1' }, 宿主, 管理器)
  await 树.children[1].props.点击()
  assert.equal(调用.at(-1).op, 'delete-round', '失败也必须是直接调用的结果，而非确认框')
  assert.equal(测试.弹窗.当前?.结果标题, '删除失败')
  assert.match(测试.弹窗.当前?.结果 ?? '', /当前可见上下文中没有可替换消息/)
  测试.弹窗.清理()
})

test('无隐藏变化的窗口更新不重建 Conversation，目标变化仍重建', async () => {
  const { 测试 } = await 加载客户端()
  let 定义
  let 注册 = 0
  let 注销 = 0
  let 监听
  const 原事件 = { type: 'user/message', seq: 1, time: 1, surfaceOp: 'append', data: { id: 'u1', source: { kind: 'user' }, content: [] } }
  const 前置 = { type: 'turn/start', seq: 0, time: 0, data: { turn: 1 } }
  let 窗口 = { revision: 1, entries: [{ type: 'event', event: 原事件 }] }
  const 来源 = { getSnapshot: () => 窗口, subscribe: (函数) => { 监听 = 函数; return () => {} } }
  const 宿主 = {
    sessions: { binding: () => ({ eventSource: 来源 }) },
    uiConversation: { events: { register: (值) => {
      注册 += 1; 定义 = 值
      return () => { 注销 += 1 }
    } } },
  }
  const 管理器 = 测试.创建隐藏管理器()
  管理器.注册(宿主)
  管理器.监听(宿主, 's1')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(注册, 1, '空目标初次同步不得重复注册')

  窗口 = { revision: 2, change: { kind: 'prepend', entries: [{ type: 'event', event: 前置 }] }, entries: [前置, 原事件].map((事件) => ({ type: 'event', event: 事件 })) }
  监听()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(注册, 1, '没有隐藏集合变化的 prepend 不得重建')

  const 替换事件 = {
    type: 'user/message', seq: 2, time: 2, surfaceOp: { op: 'replace', startSeq: 1, endSeq: 1 },
    data: { id: 'session-editor-noop', source: { kind: 'user', sessionEditor: { version: 1, startSeq: 1, endSeq: 1, tombstone: true } }, content: [] },
  }
  窗口 = { revision: 3, change: { kind: 'append', entries: [{ type: 'event', event: 替换事件 }] }, entries: [前置, 原事件, 替换事件].map((事件) => ({ type: 'event', event: 事件 })) }
  监听()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(注册, 2, '隐藏集合实际变化时仍必须重建')
  assert.equal(定义.match(原事件)?.exclusive, true)
  管理器.清理()
  assert.equal(注销, 注册, '注册与最终注销必须平衡')
})

test('Session 监听按观察者释放，旧删除行不复活且重进会重新校准', async () => {
  const { 测试 } = await 加载客户端()
  let 定义
  let 注册 = 0
  let 监听数 = 0
  const 原事件 = { type: 'user/message', seq: 0, time: 0, surfaceOp: 'append', data: { id: 'u1', content: [] } }
  const 替换事件 = {
    type: 'user/message', seq: 1, time: 1, surfaceOp: { op: 'replace', startSeq: 0, endSeq: 0 },
    data: { id: 'session-editor-release', source: { sessionEditor: { version: 1, startSeq: 0, endSeq: 0, tombstone: true } }, content: [] },
  }
  let 窗口 = { revision: 1, entries: [原事件, 替换事件].map((事件) => ({ type: 'event', event: 事件 })) }
  const 来源 = {
    getSnapshot: () => 窗口,
    subscribe: () => { 监听数 += 1; return () => { 监听数 -= 1 } },
  }
  const 宿主 = {
    sessions: { binding: () => ({ eventSource: 来源 }) },
    uiConversation: { events: { register: (值) => { 注册 += 1; 定义 = 值; return () => {} } } },
  }
  const 管理器 = 测试.创建隐藏管理器()
  管理器.注册(宿主)
  管理器.监听(宿主, 's1'); 管理器.监听(宿主, 's1')
  assert.equal(监听数, 1, '同 Session 多按钮共享一个 source 订阅')
  管理器.取消监听('s1')
  assert.equal(监听数, 1)
  管理器.取消监听('s1')
  assert.equal(监听数, 0)
  assert.equal(管理器.内部状态('s1'), undefined, '最后观察者离开必须释放 source 强引用')
  assert.equal(定义.match(原事件)?.exclusive, true, '没有剩余按钮时旧删除行也不能复活')

  await new Promise((resolve) => setImmediate(resolve))
  const 重进前注册 = 注册
  窗口 = { revision: 2, entries: [{ type: 'event', event: 原事件 }] }
  管理器.监听(宿主, 's1')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(注册, 重进前注册 + 1, '撤销旧隐藏标记必须触发 definition 重建，不能只改 match 数据')
  assert.equal(定义.match(原事件), null, '重进无删除标记的同一事件对象时必须撤销旧标记')
  管理器.取消监听('s1')
  管理器.清理()
})

test('组件复用时旧请求完成不会解锁或改写新请求状态', async () => {
  const 钩子 = []
  let 游标 = 0
  const React覆盖 = {
    useState(初始) {
      const 下标 = 游标++
      钩子[下标] ??= { kind: 'state', value: 初始 }
      return [钩子[下标].value, (值) => { 钩子[下标].value = typeof 值 === 'function' ? 值(钩子[下标].value) : 值 }]
    },
    useRef(初始) {
      const 下标 = 游标++
      钩子[下标] ??= { kind: 'ref', current: 初始 }
      return 钩子[下标]
    },
    useEffect(函数, 依赖) {
      const 下标 = 游标++
      const 旧 = 钩子[下标]
      const 变化 = !旧 || !依赖 || !旧.deps || 依赖.length !== 旧.deps.length || 依赖.some((值, 索引) => !Object.is(值, 旧.deps[索引]))
      钩子[下标] = { kind: 'effect', 依赖: 依赖, cleanup: 旧?.cleanup, pending: 变化 ? 函数 : undefined }
    },
  }
  const { 测试 } = await 加载客户端(React覆盖)
  const 等待 = []
  const 宿主 = { remote: { sessionEditor: { execute: (载荷) => new Promise((resolve) => { 等待.push({ 载荷, resolve }) }) } } }
  const 管理器 = { 监听: () => {}, 取消监听: () => {}, 隐藏范围: () => {} }
  const 渲染 = (消息标识) => {
    游标 = 0
    const 树 = 测试.回合操作({ messageId: 消息标识, sessionId: 's1' }, 宿主, 管理器)
    for (const 钩子项 of 钩子) {
      if (钩子项?.kind !== 'effect' || 钩子项.pending === undefined) continue
      钩子项.cleanup?.()
      钩子项.cleanup = 钩子项.pending()
      钩子项.pending = undefined
    }
    return 树
  }
  const 成功 = () => ({ ok: true, value: { ok: true, value: { status: 'surface-committed', round: { startSeq: 0, endSeq: 1 } } } })
  const 第一树 = 渲染('m1')
  const 第一次完成 = 第一树.children[1].props.点击()
  assert.equal(等待.length, 1)
  const 第二树 = 渲染('m2')
  const 第二次完成 = 第二树.children[1].props.点击()
  assert.equal(等待.length, 2)

  等待[0].resolve(成功())
  await 第一次完成
  void 第二树.children[1].props.点击()
  await Promise.resolve()
  assert.equal(等待.length, 2, '旧 finally 不得解锁仍在执行的新请求')
  assert.equal(钩子[0].value, true, '旧 finally 不得清除新请求的忙碌状态')
  等待[1].resolve(成功())
  await 第二次完成
  assert.equal(钩子[0].value, false)
  for (const 钩子项 of 钩子) if (钩子项?.kind === 'effect') 钩子项.cleanup?.()
})
