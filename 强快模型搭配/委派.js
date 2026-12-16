import { defineTool } from '@deepseek-ai/dsh-tools'

/** 快速通道工具名，模型与界面都使用这个名字。 */
export const 快速工具 = 'delegate_fast'
/** 旗舰通道工具名。 */
export const 旗舰工具 = 'delegate_flagship'

/**
 * 生成界面上可见的委派说明。
 * 工具结果卡片会原样显示这段文字，因此用户能直接看到用了哪个模型。
 * @param 中文名 档位名称，例如“快速模型”
 * @param 名称 解析后的服务商与模型显示名
 * @param 任务 委派任务描述
 * @returns 一行中文说明
 */
export function 委派结果文本(中文名, 名称, 任务) {
  return `已委派给${中文名}（${名称.服务商名称} / ${名称.模型名称}）：${任务}`
}

/**
 * 创建显示名解析器：优先取模型适配器里的中文/友好名称，取不到时退回原始标识。
 * 结果按“服务商 + 模型”缓存，一次会话内重复委派不会反复查询适配器。
 * @param 宿主 携带 llm 服务的上下文
 * @returns 解析函数
 */
export function 创建名称解析器(宿主) {
  const 缓存 = new Map()
  return async function 解析(路由) {
    const 键 = `${路由.服务商}\u0000${路由.模型}`
    if (缓存.has(键)) return 缓存.get(键)
    let 服务商名称 = 路由.服务商
    let 模型名称 = 路由.模型
    const 模型服务 = 宿主.get?.('llm') ?? 宿主.llm
    if (模型服务 !== undefined) {
      try {
        const 服务商 = 模型服务.listProviders().find(项 => 项.id === 路由.服务商)
        if (服务商?.name) 服务商名称 = 服务商.name
      } catch {
        // 适配器不可用时保留原始标识。
      }
      try {
        const 模型列表 = await 模型服务.listModels(路由.服务商)
        const 模型 = 模型列表.find(项 => 项.id === 路由.模型)
        if (模型?.name) 模型名称 = 模型.name
      } catch {
        // 目录读取失败时保留原始标识。
      }
    }
    const 结果 = { 服务商名称, 模型名称 }
    缓存.set(键, 结果)
    return 结果
  }
}

/**
 * 构建一个固定模型路由的委派工具。
 * 路由每次都从插件设置读取，因此设置页改动立刻对下一次委派生效。
 * @param 宿主 携带子代理与工具服务的上下文
 * @param 读路由 返回当前模型路由的函数
 * @param 工具名 模型看到的工具名
 * @param 中文名 档位名称
 * @param 解析名称 显示名解析函数
 * @returns 可注册的工具定义
 */
export function 构建委派工具(宿主, 读路由, 工具名, 中文名, 解析名称) {
  return defineTool({
    name: 工具名,
    host: 'independent',
    description: `把一段自包含的任务委派给${中文名}子代理，模型由插件设置固定（在设置页或插件配置中指定）。`
      + '该子代理在自己的上下文中独立工作，完成任务后把结果返回给你，不占用本对话的上下文。'
      + '本工具会立即返回子代理名称，不会等待结果；子代理完成时由运行环境自动送达完成通知。'
      + '路由由用户配置固定，不要尝试在参数中指定 provider 或 model。',
    parameters: {
      description: {
        type: 'string',
        required: true,
        description: '三到五个字的任务简述，用于界面显示。使用用户当前请求的语言。',
      },
      name: {
        type: 'string',
        description: '可选的子代理短名，在你创建的子代理中唯一：小写字母、数字和连字符，以字母开头，'
          + '最多 32 个字符；lead 为根代理保留。省略时按 agent-1、agent-2 依次命名。',
      },
      prompt: {
        type: 'string',
        required: true,
        description: '交给子代理的完整、自包含任务说明。它看不到本对话，因此必须包含完成任务所需的全部背景、'
          + '允许的写入范围、依赖关系和验收标准。',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          kind: { type: 'string', required: true, const: 'activation' },
          name: { type: 'string', required: true },
          任务: { type: 'string', required: true },
          服务商名称: { type: 'string', required: true },
          模型名称: { type: 'string', required: true },
          档位: { type: 'string', required: true },
        },
      },
      render: (_参数, 值) => [{
        type: 'text',
        text: 委派结果文本(值.档位, { 服务商名称: 值.服务商名称, 模型名称: 值.模型名称 }, 值.任务),
      }],
      presentationMeta: (_参数, 值) => ({ kind: 值.kind, name: 值.name }),
    },
    isConcurrencySafe: () => true,
    async execute(参数, 执行) {
      const 父代理 = 执行.agent
      if (父代理 === undefined) throw new Error('委派工具需要一个调用方代理')
      const 路由 = 读路由()
      if (!路由?.服务商 || !路由?.模型) {
        throw new Error(`${中文名}没有配置服务商或模型，请先在设置页填写。`)
      }
      const 深度 = 宿主.subagents.resolveMaxDepth(1)
      const 名称 = await 解析名称(路由)
      const 启动 = await 宿主.subagents.startActivation({
        provider: 'spawn',
        label: `${中文名}：${参数.description}`,
        ...参数.name === undefined ? {} : { name: 参数.name },
        prompt: [{ type: 'text', text: 参数.prompt }],
        parent: 父代理,
        agentOptions: {
          provider: 路由.服务商,
          model: 路由.模型,
          ...路由.推理等级 ? { reasoningEffort: 路由.推理等级 } : {},
        },
        ...深度 === undefined ? {} : { maxDepth: 深度 },
        signal: 执行.signal,
        delivery: 'parent',
      })
      return {
        kind: 'activation',
        name: 启动.name,
        任务: 参数.description,
        服务商名称: 名称.服务商名称,
        模型名称: 名称.模型名称,
        档位: 中文名,
      }
    },
  })
}
