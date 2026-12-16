import 模式 from '@deepseek-ai/schemastery'
import { 构建主代理策略, 构建子代理策略 } from './策略.js'
import { 创建名称解析器, 构建委派工具, 快速工具, 旗舰工具 } from './委派.js'

const 插件名称 = 'strong-fast-pairing'
const 注入服务 = ['systemPrompt', 'subagents', 'tools']

const 路由结构 = 模式.object({
  服务商: 模式.string().required(),
  模型: 模式.string().required(),
  推理等级: 模式.string().default(''),
})

// volatile 让这些字段进入 Host 设置文档：设置页可读写，读取结果每次实时生效。
const 配置结构 = 模式.object({
  启用: 模式.boolean().default(true).volatile(),
  快速模型: 路由结构.default({ 服务商: 'sensenova', 模型: 'deepseek-flash', 推理等级: 'low' }).volatile(),
  旗舰模型: 路由结构.default({ 服务商: 'nvidia', 模型: 'moonshotai/kimi-k3.1-pro', 推理等级: 'high' }).volatile(),
  快速模型修复次数: 模式.number().step(1).min(0).max(3).default(1).volatile(),
  注入子代理策略: 模式.boolean().default(true).volatile(),
})

const 默认配置 = {
  启用: true,
  快速模型: { 服务商: 'sensenova', 模型: 'deepseek-flash', 推理等级: 'low' },
  旗舰模型: { 服务商: 'nvidia', 模型: 'moonshotai/kimi-k3.1-pro', 推理等级: 'high' },
  快速模型修复次数: 1,
  注入子代理策略: true,
}

/**
 * 读取一个配置字段：volatile 字段是带 get() 的访问器，普通字段直接是值。
 * 访问器尚未就绪或返回 undefined 时退回兜底值。
 * @param 字段 配置字段
 * @param 兜底 缺省值
 * @returns 有效值
 */
function 读取(字段, 兜底) {
  if (字段 === undefined || 字段 === null) return 兜底
  if (typeof 字段.get === 'function') {
    const 值 = 字段.get()
    return 值 === undefined ? 兜底 : 值
  }
  return 字段
}

/**
 * 只提供模型调度指令，不接管会话、不拦截请求，也不改变根代理模型。
 * 两个委派工具由本插件注册，路由每次从设置读取，结果中显示友好名称。
 */
function 应用(宿主, 用户配置 = {}) {
  const 配置 = 用户配置 ?? {}
  const 读配置 = () => ({
    启用: 读取(配置.启用, 默认配置.启用),
    快速模型: 读取(配置.快速模型, 默认配置.快速模型),
    旗舰模型: 读取(配置.旗舰模型, 默认配置.旗舰模型),
    快速模型修复次数: 读取(配置.快速模型修复次数, 默认配置.快速模型修复次数),
    注入子代理策略: 读取(配置.注入子代理策略, 默认配置.注入子代理策略),
  })
  if (读配置().启用 === false) return

  宿主.systemPrompt.section({
    name: '模型调度:强快搭配',
    order: 7800,
    interpolate: false,
    retirement: '强快模型搭配的调度指令不再适用。',
    text: ({ agent: 代理 }) => {
      if (代理 === undefined) return ''
      try {
        const 是否根代理 = 宿主.subagents.namesOf(代理).parent === undefined
        if (是否根代理) return 构建主代理策略(读配置())
        return 读配置().注入子代理策略 ? 构建子代理策略() : ''
      } catch {
        // 独立恢复的子代理可能暂时没有可用的根代理，此时不注入调度指令。
        return ''
      }
    },
  })

  let 已注册
  const 解析名称 = 创建名称解析器(宿主)
  const 挂载 = () => {
    if (已注册 !== undefined) return
    已注册 = 宿主.effect(() => {
      const 释放快速 = 宿主.tools.register(
        构建委派工具(宿主, () => 读配置().快速模型, 快速工具, '快速模型', 解析名称))
      const 释放旗舰 = 宿主.tools.register(
        构建委派工具(宿主, () => 读配置().旗舰模型, 旗舰工具, '旗舰模型', 解析名称))
      return () => {
        释放快速()
        释放旗舰()
      }
    })
  }
  // spawn 后端可能比本插件更晚激活，缺失时等待其注册。
  宿主.on('subagent/provider-added', (提供者) => {
    if (提供者.name === 'spawn') 挂载()
  })
  宿主.on('subagent/provider-removed', (名称) => {
    if (名称 !== 'spawn' || 已注册 === undefined) return
    已注册()
    已注册 = undefined
  })
  if (宿主.subagents.getProvider('spawn') !== undefined) 挂载()
}

export { 插件名称 as name, 注入服务 as inject, 配置结构 as Config, 应用 as apply }
