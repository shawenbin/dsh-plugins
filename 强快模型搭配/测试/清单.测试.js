import 断言 from 'node:assert/strict'
import { readFile as 读取文件 } from 'node:fs/promises'
import { createRequire as 创建模块解析器 } from 'node:module'
import 测试 from 'node:test'
import { parse as 解析配置 } from 'yaml'

const 根目录 = new URL('../', import.meta.url)
const 清单 = JSON.parse(await 读取文件(new URL('package.json', 根目录), 'utf8'))
const 补丁 = 解析配置(await 读取文件(new URL('插件配置.yml', 根目录), 'utf8'))
const 配置行 = 补丁.flatMap(条目 => 条目.insert ?? [])
const 解析模块路径 = 创建模块解析器(import.meta.url).resolve

测试('包名导出能解析中文入口与资源路径', async () => {
  const 入口模块 = await import('dsh-strong-fast-pairing')
  断言.equal(typeof 入口模块.apply, 'function')
  断言.match(解析模块路径('dsh-strong-fast-pairing/locale/zh.json'), /语言[\\/]zh\.json$/)
  断言.match(解析模块路径('dsh-strong-fast-pairing/icon'), /图标\.svg$/)
})

测试('包元数据与运行时兼容信息完整', async () => {
  断言.equal(清单.dsh.bundle.patch, './插件配置.yml')
  断言.equal(清单.engines.dsh, '^0.3.0-rc.2')
  断言.equal(清单.exports['./icon'], './图标.svg')
  for (const 文件 of ['入口.js', '策略.js', '委派.js', '客户端.js', '图标.svg', '读我.md', '许可证.txt', '语言/zh.json', '语言/en.json', '文档/详细说明.md']) {
    await 读取文件(new URL(文件, 根目录))
  }
})

测试('客户端设置页声明完整', async () => {
  断言.equal(清单.exports['./client'], './客户端.js')
  断言.equal(清单.dsh.client.platform, 'web')
  断言.deepEqual(清单.dsh.client.inject, ['@deepseek-ai/dsh-client-ui-settings'])
  断言.ok(清单.files.includes('客户端.js'))
  const 文本 = await 读取文件(new URL('客户端.js', 根目录), 'utf8')
  断言.match(文本, /settings\.section/)
  断言.match(文本, /强快模型搭配/)
})

测试('只保留一个插件行，由插件自己注册两个委派工具', () => {
  断言.equal(配置行.length, 1)
  const 行 = 配置行[0]
  断言.equal(行.id, 'strong-fast-pairing')
  断言.equal(行.name, 'dsh-strong-fast-pairing')
})

测试('中文配置里写明两条默认路由', () => {
  const 配置 = 配置行[0].config
  断言.deepEqual(配置.快速模型, { 服务商: 'sensenova', 模型: 'deepseek-flash', 推理等级: 'low' })
  断言.deepEqual(配置.旗舰模型, { 服务商: 'nvidia', 模型: 'moonshotai/kimi-k3.1-pro', 推理等级: 'high' })
})

测试('调度器默认允许一次修复并注入子代理策略', () => {
  const 配置 = 配置行[0].config
  断言.equal(配置.启用, true)
  断言.equal(配置.快速模型修复次数, 1)
  断言.equal(配置.注入子代理策略, true)
})
