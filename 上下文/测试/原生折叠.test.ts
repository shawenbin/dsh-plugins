import 断言 from 'node:assert/strict'
import { test as 测试 } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { createSystemMessage, createUserMessage } from '@deepseek-ai/dsh-llm'
import { Session, SessionId, SessionSeq, SessionLogOffset, SESSION_FORMAT_VERSION, buildForkSeed, type Session as 会话实例 } from '@deepseek-ai/dsh-session'
import { TokenMeter } from '@deepseek-ai/dsh-token-meter'
import { compactSurfaceRegion } from '@deepseek-ai/dsh-compaction-basic/src/region.ts'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { 创建会话投影, type 会话状态 } from '../会话投影.ts'
import { 提交原生折叠, type 折叠配置 } from '../原生折叠.ts'
import { 保护起点 } from '../保护.ts'
import { 恢复原文, 检索历史 } from '../原文.ts'

const 配置: 折叠配置 & { nudgeGrowthTokens: number } = {
  preserveRecentMessages: 1,
  preserveRecentTokens: 0,
  maxSummaryChars: 20000,
  minSummaryCategories: 2,
  enforceSummaryChecklist: true,
  minCompressRange: 5000,
  nudgeGrowthTokens: 1000,
}

function 消息(文本: string) {
  return createUserMessage({ content: [{ type: 'text', text: 文本 }], source: { kind: 'user' } })
}

function 追加用户(会话: 会话实例, 文本: string): void {
  会话.append('user/message', 消息(文本), { surfaceOp: 'append' })
}

function 引用(序号: number): string {
  return `m${String(序号).padStart(5, '0')}`
}

function 构造代理(会话: 会话实例): Agent {
  return {
    id: 会话.id,
    session: 会话,
    options: { provider: 'test-provider', model: 'test-model' },
  } as unknown as Agent
}

async function 准备() {
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(TokenMeter)
  const 会话 = ctx.sessions.create(SessionId(`上下文测试-${crypto.randomUUID()}`))
  会话.append('system/message', {
    turn: 0,
    step: 0,
    message: createSystemMessage('测试系统提示'),
  }, { surfaceOp: 'append' })
  const 状态句柄 = await ctx.sessionProjections.register(创建会话投影())
  return { ctx, 会话, 状态句柄 }
}

测试('保护区：条数与 token 阈值都为 0 时不保留尾部，但仍保留首条 system', async () => {
  const { ctx, 会话 } = await 准备()
  try {
    追加用户(会话, '甲'.repeat(100))
    追加用户(会话, '乙'.repeat(100))
    const 起点 = 保护起点(会话, {
      ...配置,
      preserveRecentMessages: 0,
      preserveRecentTokens: 0,
    })
    断言.equal(起点, 会话.surface.nodes.length - 1)
  } finally {
    await ctx.fiber.dispose()
  }
})

测试('真实 DSH 事务完成 T1→T2、恢复、检索与重放', async () => {
  const { ctx, 会话, 状态句柄 } = await 准备()
  try {
    追加用户(会话, `早期需求-${'甲'.repeat(3000)}`)
    追加用户(会话, `早期探索-${'乙'.repeat(3000)}`)
    追加用户(会话, `后续工作-${'丙'.repeat(3000)}`)
    追加用户(会话, '当前用户希望继续完成任务')
    会话.append('turn/start', { turn: 1 })
    const agent = 构造代理(会话)
    const 原消息数 = 会话.deriveMessages().length
    const 第一块 = await 提交原生折叠({
      agent,
      meter: ctx.tokenMeter,
      状态: 状态句柄.stateOf(会话),
      startRef: 引用(1),
      endRef: 引用(2),
      summary: '用户要求实现原生上下文压缩。已经完成早期需求分析和探索，后续应保留精确路径、错误及未完成目标，并继续验证恢复、分叉和重放行为。',
      topic: '早期探索',
      配置,
      flush: async () => { await ctx.sessions.flush(会话) },
    })
    断言.equal(第一块.blockId, 'b00001')
    断言.equal(第一块.tier, 1)
    断言.ok(会话.deriveMessages().length < 原消息数)
    断言.ok(会话.deriveMessages().some(项 => 项.content.some(块 => 块.type === 'text' && 块.text.includes('b00001'))))

    let 状态: 会话状态 = 状态句柄.stateOf(会话)
    const 恢复 = 恢复原文({ 会话, 状态, blockId: 'b00001', full: true, limit: 5000 })
    断言.match(恢复.text, /早期需求/)
    断言.match(恢复.text, /早期探索/)
    断言.equal(恢复.restoredCount, 2)
    const 命中 = 检索历史({ 会话, 状态, query: '早期需求', limit: 5 })
    断言.equal(命中[0]?.blockId, 'b00001')

    追加用户(会话, `第二阶段-${'丁'.repeat(3000)}`)
    追加用户(会话, '第二阶段之后的当前问题')
    const 第二块 = await 提交原生折叠({
      agent,
      meter: ctx.tokenMeter,
      状态,
      startRef: 引用(状态.blocks[0]!.replacementSeq!),
      endRef: 引用(会话.surface.nodes.at(-2)!),
      summary: '将早期需求、探索和第二阶段工作蒸馏为长期有效的决策：继续采用 DSH 原生事务，保留未完成验收、精确恢复、分层引用和重放一致性要求。',
      topic: '阶段蒸馏',
      配置,
      flush: async () => { await ctx.sessions.flush(会话) },
    })
    断言.equal(第二块.blockId, 'b00002')
    断言.equal(第二块.tier, 2)
    状态 = 状态句柄.stateOf(会话)
    断言.equal(状态.blocks.find(块 => 块.blockId === 'b00001')?.active, false)
    const 全部恢复 = 恢复原文({ 会话, 状态, blockId: 'b00002', full: true, limit: 20000 })
    断言.match(全部恢复.text, /早期需求/)
    断言.match(全部恢复.text, /第二阶段/)
    const 一层恢复 = 恢复原文({ 会话, 状态, blockId: 'b00002', full: false, limit: 20000 })
    断言.doesNotMatch(一层恢复.text, /<compacted-summary>/)
    断言.match(一层恢复.text, /【上下文 b00001 · T1】/)

    const 事件 = 会话.snapshotEvents()
    const 重放 = Session.create(SessionId('重放会话'), 事件)
    const 重放状态 = 状态句柄.stateOf(重放)
    断言.deepEqual(重放.deriveMessages(), 会话.deriveMessages())
    断言.equal(重放状态.blocks.length, 状态.blocks.length)
    断言.equal(重放状态.blocks.find(块 => 块.blockId === 'b00002')?.tier, 2)
    const 重放恢复 = 恢复原文({ 会话: 重放, 状态: 重放状态, blockId: 'b00002', full: true, limit: 20000 })
    断言.equal(重放恢复.text, 全部恢复.text)

    const 分叉种子 = buildForkSeed(事件, SessionSeq(事件.length - 1))
    const 分叉 = Session.create(SessionId('分叉会话'), 分叉种子, {
      version: SESSION_FORMAT_VERSION,
      id: SessionId('分叉会话'),
      createdAt: Date.now(),
      isSeeded: true,
    }, SessionLogOffset(事件.length))
    const 分叉状态 = 状态句柄.stateOf(分叉)
    断言.equal(分叉状态.blocks.length, 状态.blocks.length)
    const 分叉恢复 = 恢复原文({ 会话: 分叉, 状态: 分叉状态, blockId: 'b00002', full: true, limit: 20000 })
    断言.equal(分叉恢复.text, 全部恢复.text)
  } finally {
    await ctx.fiber.dispose()
  }
})

测试('最近消息保护和无效范围不会写入折叠事件', async () => {
  const { ctx, 会话, 状态句柄 } = await 准备()
  try {
    追加用户(会话, 'x'.repeat(6000))
    追加用户(会话, '当前问题')
    会话.append('turn/start', { turn: 1 })
    const 原事件数 = 会话.seq
    await 断言.rejects(() => 提交原生折叠({
      agent: 构造代理(会话),
      meter: ctx.tokenMeter,
      状态: 状态句柄.stateOf(会话),
      startRef: 引用(1),
      endRef: 引用(2),
      summary: '这个摘要虽然长度足够，但范围触及最近用户消息，因此必须被拒绝，不能写入任何折叠事件，也不能改变当前可见历史。',
      配置,
      flush: async () => { await ctx.sessions.flush(会话) },
    }), /保护区/)
    断言.equal(会话.seq, 原事件数)
    断言.equal(状态句柄.stateOf(会话).blocks.length, 0)
  } finally {
    await ctx.fiber.dispose()
  }
})

测试('DSH 原生摘要与插件折叠共享块谱系', async () => {
  const { ctx, 会话, 状态句柄 } = await 准备()
  try {
    追加用户(会话, `原生历史-${'甲'.repeat(3000)}`)
    追加用户(会话, `原生探索-${'乙'.repeat(3000)}`)
    追加用户(会话, '当前问题')
    会话.append('turn/start', { turn: 1 })
    const agent = 构造代理(会话)
    await compactSurfaceRegion({
      meter: ctx.tokenMeter,
      summarize: async () => ({
        summary: [{ type: 'text', text: '这是 DSH 原生压缩器产生的历史摘要，保留用户目标、关键决定、错误和后续工作，供插件继续分层管理。' }],
        provider: 'test-provider',
        model: 'test-model',
        llmStreamCall: true,
        rawOutput: [{ type: 'text', text: '原生摘要完整输出' }],
      }),
      recover: () => false,
    }, 会话, SessionSeq(1), SessionSeq(2), agent, {
      owner: 'current-turn',
      stability: 'selected-span',
      flush: async () => { await ctx.sessions.flush(会话) },
    })
    let 状态 = 状态句柄.stateOf(会话)
    断言.equal(状态.blocks.length, 1)
    断言.equal(状态.blocks[0]!.source, 'native')
    追加用户(会话, `后续阶段-${'丙'.repeat(6000)}`)
    追加用户(会话, '新的当前问题')
    const 结果 = await 提交原生折叠({
      agent,
      meter: ctx.tokenMeter,
      状态,
      startRef: 引用(状态.blocks[0]!.replacementSeq!),
      endRef: 引用(会话.surface.nodes.at(-2)!),
      summary: '插件继续蒸馏 DSH 原生摘要与后续阶段，统一保留目标、决策、错误、未完成要求和原始消息恢复锚点，并验证两个压缩器可以共享同一日志谱系。',
      配置,
      flush: async () => { await ctx.sessions.flush(会话) },
    })
    断言.equal(结果.tier, 2)
    状态 = 状态句柄.stateOf(会话)
    断言.equal(状态.blocks[0]!.active, false)
    断言.deepEqual(状态.blocks[1]!.directBlockIds, [状态.blocks[0]!.blockId])
  } finally {
    await ctx.fiber.dispose()
  }
})

测试('取消折叠不会写入可见摘要，并保留明确的失败闭环', async () => {
  const { ctx, 会话, 状态句柄 } = await 准备()
  try {
    追加用户(会话, `可取消历史-${'甲'.repeat(6000)}`)
    追加用户(会话, '当前问题')
    会话.append('turn/start', { turn: 1 })
    const 控制器 = new AbortController()
    控制器.abort(new Error('用户取消'))
    const 原消息 = 会话.deriveMessages()
    await 断言.rejects(() => 提交原生折叠({
      agent: 构造代理(会话),
      meter: ctx.tokenMeter,
      状态: 状态句柄.stateOf(会话),
      startRef: 引用(1),
      endRef: 引用(1),
      summary: '这是一段用于验证取消语义的完整摘要：入口.ts:31 注册 context_compress，已决定折叠失败时不写入可见 checkpoint，避免污染历史。',
      配置,
      flush: async () => { await ctx.sessions.flush(会话) },
      signal: 控制器.signal,
    }), /用户取消/)
    断言.deepEqual(会话.deriveMessages(), 原消息)
    const 类型 = 会话.snapshotEvents().map(事件 => 事件.type)
    断言.ok(类型.includes('compaction/start'))
    断言.ok(!类型.includes('compaction/summary'))
    断言.equal(会话.snapshotEvents().at(-1)?.type, 'compaction/end')
    断言.equal(状态句柄.stateOf(会话).blocks.length, 0)
  } finally {
    await ctx.fiber.dispose()
  }
})

测试('flush 失败明确提示摘要已提交，避免盲目重复折叠', async () => {
  const { ctx, 会话, 状态句柄 } = await 准备()
  try {
    追加用户(会话, `持久化历史-${'甲'.repeat(6000)}`)
    追加用户(会话, '当前问题')
    会话.append('turn/start', { turn: 1 })
    await 断言.rejects(() => 提交原生折叠({
      agent: 构造代理(会话),
      meter: ctx.tokenMeter,
      状态: 状态句柄.stateOf(会话),
      startRef: 引用(1),
      endRef: 引用(1),
      summary: '这段摘要用于验证持久化刷新失败后的调用语义：原生折叠.ts:105 提交事务后 flush 失败，调用方必须知道摘要已经提交，不能盲目重试。',
      配置,
      flush: async () => { throw new Error('模拟磁盘刷新失败') },
    }), /摘要事件已经写入.*不要直接重试/)
    断言.equal(状态句柄.stateOf(会话).blocks.length, 1)
    断言.ok(会话.deriveMessages().some(项 => 项.content.some(块 => 块.type === 'text' && 块.text.includes('b00001'))))
  } finally {
    await ctx.fiber.dispose()
  }
})

测试('折叠过程不启动网络监听或改写网络入口', async () => {
  const { readFile } = await import('node:fs/promises')
  const 文件 = ['入口.ts', '原生折叠.ts', '工具.ts', '提醒.ts', '原文.ts']
  for (const 路径 of 文件) {
    const 源码 = await readFile(new URL(`../${路径}`, import.meta.url), 'utf8')
    断言.doesNotMatch(源码, /globalThis\.fetch\s*=|createServer\s*\(|\.listen\s*\(|https\.createServer|node-forge|\/bili\//)
  }
})
测试('块引用可作为 T2 蒸馏的范围边界', async () => {
  const { ctx, 会话, 状态句柄 } = await 准备()
  try {
    追加用户(会话, `第一阶段-${'甲'.repeat(5000)}`)
    追加用户(会话, '当前问题')
    会话.append('turn/start', { turn: 1 })
    const agent = 构造代理(会话)
    const 第一块 = await 提交原生折叠({
      agent,
      meter: ctx.tokenMeter,
      状态: 状态句柄.stateOf(会话),
      startRef: 引用(1),
      endRef: 引用(1),
      summary: '决定先折叠第一阶段：入口.ts:31 注册压缩工具，用户约束是不丢结论；未完成：补 T2 测试与文档。',
      配置,
      flush: async () => { await ctx.sessions.flush(会话) },
    })
    断言.equal(第一块.tier, 1)
    追加用户(会话, `第二阶段-${'乙'.repeat(6000)}`)
    追加用户(会话, '当前问题')
    const 状态 = 状态句柄.stateOf(会话)
    const 结果 = await 提交原生折叠({
      agent,
      meter: ctx.tokenMeter,
      状态,
      startRef: 第一块.blockId,
      endRef: 引用(会话.surface.nodes.at(-2)!),
      summary: '决定把 b00001 与第二阶段一起蒸馏：入口.ts:31、原生折叠.ts:105 为关键路径；未完成：验收与回归测试。',
      配置,
      flush: async () => { await ctx.sessions.flush(会话) },
    })
    断言.equal(结果.tier, 2)
    断言.deepEqual(状态句柄.stateOf(会话).blocks.at(-1)!.directBlockIds, [第一块.blockId])
  } finally {
    await ctx.fiber.dispose()
  }
})
