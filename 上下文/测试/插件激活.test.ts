import 断言 from 'node:assert/strict'
import { test as 测试 } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import { TokenMeter } from '@deepseek-ai/dsh-token-meter'
import { SessionId } from '@deepseek-ai/dsh-session'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'

测试('插件以真实 Cordis 服务激活并注册工具、命令和内嵌技能', async () => {
  const ctx = new Context()
  const 原fetch = globalThis.fetch
  try {
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(TokenMeter)
    await ctx.plugin(CommandRuntime)
    await ctx.plugin(SkillRegistry)
    const 构建入口 = new URL('../产物/入口.js', import.meta.url).href
    const 插件: typeof import('../入口.ts') = await import(构建入口)
    await ctx.plugin(插件, { preserveRecentTokens: 0 })
    const harness = await mountAgentLoopTestHarness(ctx)
    const agent = await harness.create(SessionId('插件激活测试'), { provider: 'test-provider', model: 'test-model' })

    const 工具名 = ctx.tools.schemas(agent).map(项 => 项.name)
    for (const 名称 of ['context_compress', 'context_decompress', 'context_search', 'context_status']) {
      断言.ok(工具名.includes(名称), `缺少工具 ${名称}`)
    }
    const 命令 = await ctx.commands.execute(agent, '/context', [], new AbortController().signal)
    断言.equal(命令?.result.kind, 'success')
    断言.match(命令?.result.text ?? '', /当前请求估算/)

    const 技能目录 = await ctx.skills.list({ scope: agent })
    const 技能 = 技能目录.find(项 => 项.name === 'upstream-update')
    断言.ok(技能)
    断言.equal(技能.invocation.modelInvocable, false)
    断言.equal(技能.invocation.userInvocable, true)
    const 技能内容 = await ctx.skills.get('upstream-update', { scope: agent })
    断言.match(技能内容?.content ?? '', /上游更新/)
    断言.equal(globalThis.fetch, 原fetch)
  } finally {
    await ctx.fiber.dispose()
  }
})
