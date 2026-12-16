import 断言 from 'node:assert/strict'
import 测试 from 'node:test'
import { apply as 应用, Config as 配置结构 } from '../入口.js'

function 创建宿主(名称解析, 选项 = {}) {
  const 提示词段 = []
  const 工具 = []
  const 监听 = new Map()
  return {
    提示词段,
    工具,
    监听,
    上下文: {
      systemPrompt: { section: 定义 => { 提示词段.push(定义) } },
      subagents: {
        namesOf: 名称解析,
        getProvider: 名称 => 选项.无后端 ? undefined : { name: 名称 },
        resolveMaxDepth: () => 1,
      },
      tools: {
        register: 定义 => {
          工具.push(定义)
          return () => {
            const 位置 = 工具.indexOf(定义)
            if (位置 >= 0) 工具.splice(位置, 1)
          }
        },
      },
      effect: 函数 => 函数(),
      on: (事件, 处理) => {
        const 已有 = 监听.get(事件) ?? []
        已有.push(处理)
        监听.set(事件, 已有)
      },
    },
  }
}

测试('配置结构应用默认值并限制修复次数', () => {
  const 默认值 = new 配置结构()
  // volatile 字段在运行时是访问器，默认值通过 get() 读取。
  断言.equal(默认值.快速模型修复次数.get(), 1)
  断言.equal(默认值.启用.get(), true)
  断言.equal(默认值.注入子代理策略.get(), true)
  断言.equal(默认值.快速模型.get().模型, 'deepseek-flash')
  断言.equal(默认值.旗舰模型.get().模型, 'moonshotai/kimi-k3.1-pro')
})

测试('根代理与子代理收到不同的提示词段', () => {
  const 宿主 = 创建宿主(代理 => ({ parent: 代理.parent }))
  应用(宿主.上下文)
  断言.equal(宿主.提示词段.length, 1)
  const 定义 = 宿主.提示词段[0]
  断言.equal(定义.name, '模型调度:强快搭配')
  断言.equal(定义.interpolate, false)
  断言.match(定义.text({ agent: {} }), /你负责规划与整合/)
  断言.match(定义.text({ agent: { parent: 'lead' } }), /你是通过固定旗舰或快速模型路由创建的子代理/)
})

测试('可以分别关闭子代理策略和整个提示词段', () => {
  const 宿主 = 创建宿主(代理 => ({ parent: 代理.parent }))
  应用(宿主.上下文, { 注入子代理策略: false })
  const 定义 = 宿主.提示词段[0]
  断言.match(定义.text({ agent: {} }), /delegate_fast/)
  断言.equal(定义.text({ agent: { parent: 'lead' } }), '')
  断言.equal(定义.text({}), '')

  const 已停用 = 创建宿主(() => ({ parent: undefined }))
  应用(已停用.上下文, { 启用: false })
  断言.equal(已停用.提示词段.length, 0)
  断言.equal(已停用.工具.length, 0)
})

测试('脱离根代理的子代理不注入提示词', () => {
  const 宿主 = 创建宿主(() => { throw new Error('根代理不可用') })
  应用(宿主.上下文)
  断言.equal(宿主.提示词段[0].text({ agent: {} }), '')
})

测试('注册两个固定路由的委派工具', () => {
  const 宿主 = 创建宿主(() => ({ parent: undefined }))
  应用(宿主.上下文)
  断言.deepEqual(宿主.工具.map(定义 => 定义.name).sort(), ['delegate_fast', 'delegate_flagship'])
})

测试('子代理后端缺失时等待其注册', () => {
  const 宿主 = 创建宿主(() => ({ parent: undefined }), { 无后端: true })
  应用(宿主.上下文)
  断言.equal(宿主.工具.length, 0)
  for (const 处理 of 宿主.监听.get('subagent/provider-added') ?? []) 处理({ name: 'spawn' })
  断言.equal(宿主.工具.length, 2)
})

测试('用配置中的路由覆盖默认模型', () => {
  const 宿主 = 创建宿主(() => ({ parent: undefined }))
  应用(宿主.上下文, {
    快速模型: { 服务商: 'sensenova', 模型: 'glm-5.3', 推理等级: 'high' },
    旗舰模型: { 服务商: 'nvidia', 模型: 'moonshotai/kimi-k3.1-pro', 推理等级: 'max' },
  })
  const 旗舰 = 宿主.工具.find(定义 => 定义.name === 'delegate_flagship')
  const 文本 = 旗舰.output.render({}, {
    kind: 'activation', name: 'x', 任务: '分析并发问题', 服务商名称: '英伟达', 模型名称: 'Kimi-3.1-Pro', 档位: '旗舰模型',
  })[0].text
  断言.equal(文本, '已委派给旗舰模型（英伟达 / Kimi-3.1-Pro）：分析并发问题')
})
