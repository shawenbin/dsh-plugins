import 断言 from 'node:assert/strict'
import { test as 测试 } from 'node:test'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

interface 注册项 { name: string; id?: string; key?: string; label?: () => string }

function 加载客户端() {
  let 定义: { factory: (require: (id: string) => unknown) => {
    inject: string[]
    apply: (ctx: unknown) => void
  } } | undefined
  const window = { __ModuleLoader__: { load: (值: typeof 定义) => { 定义 = 值 } } }
  vm.runInNewContext(readFileSync(new URL('../客户端.js', import.meta.url), 'utf8'), { window, console })
  const React = { createElement: (type: unknown, props: unknown, ...children: unknown[]) => ({ type, props, children }) }
  const 插件 = 定义!.factory((id) => {
    断言.equal(id, 'react')
    return React
  })
  return 插件
}

interface 表单字段 { key: string; kind: string; default: unknown }
interface 表单工具 {
  fields: 表单字段[]
  draftFrom: (value: Record<string, unknown>) => Record<string, unknown>
  changedFieldList: (fields: 表单字段[], draft: Record<string, unknown>, baseline: Record<string, unknown>) => 表单字段[]
  setOperations: (fields: 表单字段[], draft: Record<string, unknown>) => { op: string; path: string[]; value: unknown }[]
}

function 加载表单工具(): 表单工具 {
  let 定义: { factory: (require: (id: string) => unknown) => unknown } | undefined
  const 沙盒 = {
    window: { __ModuleLoader__: { load: (值: typeof 定义) => { 定义 = 值 } } },
    console,
    __表单测试: undefined as 表单工具 | undefined,
  }
  const 源码 = readFileSync(new URL('../客户端.js', import.meta.url), 'utf8').replace(
    '    function SettingsPage',
    '    globalThis.__表单测试 = { fields, draftFrom, changedFieldList, setOperations };\n\n    function SettingsPage',
  )
  vm.runInNewContext(源码, 沙盒)
  定义!.factory(() => ({ createElement: () => ({}) }))
  return 沙盒.__表单测试!
}

测试('保存只写实际修改字段，恢复默认与冲突覆盖均不误写其他配置', () => {
  const 工具 = 加载表单工具()
  const 初始 = 工具.draftFrom({ pressureRatio: 0.75, maxPinnedFacts: 20 })
  断言.equal(工具.changedFieldList(工具.fields, 初始, 初始).length, 0)
  断言.equal(工具.changedFieldList(工具.fields, { ...初始, nudgeGrowthTokens: '5e4' }, 初始).length, 0)

  const 草稿 = { ...初始, maxPinnedFacts: '30' }
  const 修改 = 工具.changedFieldList(工具.fields, 草稿, 初始)
  断言.deepEqual([...修改].map(字段 => 字段.key), ['maxPinnedFacts'])
  const 操作 = 工具.setOperations(修改, 草稿)
  断言.deepEqual([...操作].map(项 => [项.op, ...项.path]), [['set', 'maxPinnedFacts']])
  断言.equal(操作[0]?.value, 30)

  const 最新 = 工具.draftFrom({ pressureRatio: 0.8, maxPinnedFacts: 20 })
  const 覆盖字段 = 工具.changedFieldList(修改, 草稿, 最新)
  断言.deepEqual([...覆盖字段].map(字段 => 字段.key), ['maxPinnedFacts'])
  断言.ok(工具.setOperations(覆盖字段, 草稿).every(项 => !项.path.includes('pressureRatio')))

  const 默认草稿 = 工具.draftFrom({})
  const 默认操作 = 工具.setOperations(工具.changedFieldList(工具.fields, 默认草稿, 最新), 默认草稿)
  断言.ok(默认操作.every(项 => 项.op === 'set'))
  断言.ok(默认操作.some(项 => 项.path[0] === 'pressureRatio' && 项.value === 0.75))
})

测试('客户端声明所需服务并注册设置页、插件配置页与状态入口', () => {
  const 插件 = 加载客户端()
  断言.deepEqual([...插件.inject], ['slots', 'locale', 'configForms'])
  const 注册: 注册项[] = []
  const 词典: Record<string, Record<string, string>> = {}
  const 清理: (() => void)[] = []
  const 上下文 = {
    effect: (回调: () => () => void) => { 清理.push(回调()); return () => {} },
    locale: {
      register: (_ns: string, 值: Record<string, Record<string, string>>) => { Object.assign(词典, 值); return () => {} },
      bind: () => (键: string) => 键,
    },
    configForms: {
      get: (键: string) => { 断言.equal(键, 'context'); return {} },
      whileServed: (_键: string[], 回调: () => () => void) => 回调(),
    },
    slots: {
      inject: (_键: string, 回调: () => () => void) => 回调(),
      register: (选项: 注册项) => { 注册.push(选项); return () => {} },
    },
  }
  插件.apply(上下文)
  const 名称 = 注册.map(项 => 项.name)
  断言.ok(名称.includes('settings.section'))
  断言.ok(名称.includes('settings.section.icon'))
  断言.ok(名称.includes('plugins.row.config'))
  断言.ok(名称.includes('conversation.composer.dock'))
  断言.equal(注册.find(项 => 项.name === 'plugins.row.config')?.key, 'dsh-lightweight-context#context')
  断言.equal(注册.find(项 => 项.name === 'settings.section')?.label?.(), 'title')
  断言.equal(词典.zh?.title, '上下文')
  断言.equal(词典.en?.title, 'Context')
  断言.equal(Object.keys(词典.zh ?? {}).filter(键 => 键.startsWith('field.')).length, 26)
  for (const 项 of Object.values(词典.zh ?? {})) 断言.ok(Object.values(词典.en ?? {}).includes(项) || 项.length > 0)
  for (const  dispose of 清理) 断言.doesNotThrow(dispose)
})
