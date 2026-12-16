import 断言 from 'node:assert/strict'
import 测试 from 'node:test'
import { 创建名称解析器, 委派结果文本, 构建委派工具, 快速工具, 旗舰工具 } from '../委派.js'

测试('委派结果文本显示档位、模型与任务', () => {
  断言.equal(
    委派结果文本('快速模型', { 服务商名称: '商汤', 模型名称: 'DeepSeek-4.1-Flash' }, '整理调用关系'),
    '已委派给快速模型（商汤 / DeepSeek-4.1-Flash）：整理调用关系',
  )
})

测试('两个工具名保持稳定，供策略文本引用', () => {
  断言.equal(快速工具, 'delegate_fast')
  断言.equal(旗舰工具, 'delegate_flagship')
})

测试('委派工具不接受 provider 或 model 参数', () => {
  const 宿主 = { subagents: { resolveMaxDepth: () => 1, startActivation: async () => ({ name: 'x' }) } }
  const 定义 = 构建委派工具(宿主, () => ({ 服务商: 'sensenova', 模型: 'deepseek-flash', 推理等级: 'low' }), 快速工具, '快速模型', 创建名称解析器(宿主))
  const 暴露参数 = Object.keys(定义.parameters.properties).sort()
  断言.deepEqual(暴露参数, ['description', 'name', 'prompt'])
  断言.equal(暴露参数.includes('provider'), false)
  断言.equal(暴露参数.includes('model'), false)
})

测试('委派工具把固定路由交给子代理启动', async () => {
  const 调用记录 = []
  const 宿主 = {
    get: 名称 => 名称 === 'llm' ? {
      listProviders: () => [{ id: 'sensenova', name: '商汤' }],
      listModels: async () => [{ provider: 'sensenova', id: 'glm-5.3', name: 'GLM-5.3' }],
    } : undefined,
    subagents: {
      resolveMaxDepth: 配置 => 配置,
      startActivation: async 请求 => {
        调用记录.push(请求)
        return { name: '快速模型/任务一' }
      },
    },
  }
  const 路由 = { 服务商: 'sensenova', 模型: 'glm-5.3', 推理等级: 'high' }
  const 定义 = 构建委派工具(宿主, () => 路由, 快速工具, '快速模型', 创建名称解析器(宿主))
  const 结果 = await 定义.execute(
    { description: '整理调用关系', prompt: '列出所有调用方' },
    { agent: { id: 'lead' }, signal: new AbortController().signal },
  )
  断言.equal(调用记录.length, 1)
  断言.deepEqual(调用记录[0].agentOptions, { provider: 'sensenova', model: 'glm-5.3', reasoningEffort: 'high' })
  断言.equal(调用记录[0].delivery, 'parent')
  断言.equal(调用记录[0].label, '快速模型：整理调用关系')
  断言.equal(结果.name, '快速模型/任务一')
  断言.equal(结果.服务商名称, '商汤')
  断言.equal(结果.模型名称, 'GLM-5.3')
})

测试('每次委派都重新读取路由，设置改动立即生效', async () => {
  let 当前路由 = { 服务商: 'sensenova', 模型: 'deepseek-flash', 推理等级: 'low' }
  const 启动记录 = []
  const 宿主 = {
    subagents: {
      resolveMaxDepth: () => 1,
      startActivation: async 请求 => {
        启动记录.push(请求.agentOptions)
        return { name: 'x' }
      },
    },
  }
  const 定义 = 构建委派工具(宿主, () => 当前路由, 快速工具, '快速模型', 创建名称解析器(宿主))
  await 定义.execute({ description: '任务一', prompt: 'p' }, { agent: {}, signal: new AbortController().signal })
  当前路由 = { 服务商: 'sensenova', 模型: 'glm-5.3', 推理等级: 'high' }
  await 定义.execute({ description: '任务二', prompt: 'p' }, { agent: {}, signal: new AbortController().signal })
  断言.deepEqual(启动记录[0], { provider: 'sensenova', model: 'deepseek-flash', reasoningEffort: 'low' })
  断言.deepEqual(启动记录[1], { provider: 'sensenova', model: 'glm-5.3', reasoningEffort: 'high' })
})

测试('路由为空时给出中文错误而不是静默继承', async () => {
  const 宿主 = { subagents: { resolveMaxDepth: () => 1, startActivation: async () => ({ name: 'x' }) } }
  const 定义 = 构建委派工具(宿主, () => ({ 服务商: '', 模型: '' }), 快速工具, '快速模型', 创建名称解析器(宿主))
  await 断言.rejects(
    定义.execute({ description: '任务', prompt: 'p' }, { agent: {}, signal: new AbortController().signal }),
    /快速模型没有配置服务商或模型/,
  )
})

测试('显示名解析器把标识换成适配器里的友好名称', async () => {
  const 宿主 = {
    get: 名称 => 名称 === 'llm' ? {
      listProviders: () => [{ id: 'sensenova', name: '商汤' }, { id: 'nvidia', name: '英伟达' }],
      listModels: async 服务商 => 服务商 === 'sensenova'
        ? [{ provider: 'sensenova', id: 'deepseek-flash', name: 'DeepSeek-4.1-Flash' }]
        : [{ provider: 'nvidia', id: 'moonshotai/kimi-k3.1-pro', name: 'Kimi-3.1-Pro' }],
    } : undefined,
  }
  const 解析 = 创建名称解析器(宿主)
  断言.deepEqual(await 解析({ 服务商: 'sensenova', 模型: 'deepseek-flash' }), { 服务商名称: '商汤', 模型名称: 'DeepSeek-4.1-Flash' })
  断言.deepEqual(await 解析({ 服务商: 'nvidia', 模型: 'moonshotai/kimi-k3.1-pro' }), { 服务商名称: '英伟达', 模型名称: 'Kimi-3.1-Pro' })
})

测试('适配器不可用时退回原始标识', async () => {
  const 解析 = 创建名称解析器({})
  断言.deepEqual(await 解析({ 服务商: 'sensenova', 模型: 'deepseek-flash' }), { 服务商名称: 'sensenova', 模型名称: 'deepseek-flash' })
})
