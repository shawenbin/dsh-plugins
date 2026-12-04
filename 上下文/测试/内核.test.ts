import 测试 from 'node:test'
import 断言 from 'node:assert/strict'

import {
  应用压缩,
  创建提醒状态,
  默认提醒配置,
  断言摘要有效,
  检查摘要,
  校验摘要,
  推导层级,
  收集原始叶子序号,
  收集叶子序号,
  计算最低压力收益,
  决定提醒,
  评估提醒,
  重置提醒状态,
} from '../内核/索引.ts'
import type { 压缩块, 压缩状态, 提醒状态 } from '../内核/索引.ts'

const 有效摘要 = '要'.repeat(50)

function 创建块(编号: string, 覆盖: Partial<压缩块> = {}): 压缩块 {
  return {
    compactionId: `压缩-${编号}`,
    blockId: 编号,
    tier: 1,
    shadowedSeqs: [],
    directBlockIds: [],
    active: true,
    summary: 有效摘要,
    ...覆盖,
  }
}

测试('层级推导：普通范围为 T1，取最大父层级加一并封顶 T3', () => {
  断言.equal(推导层级([]), 1)
  断言.equal(推导层级([{ tier: 1 }, { tier: 1 }]), 2)
  断言.equal(推导层级([{ tier: 1 }, { tier: 2 }]), 3)
  断言.equal(推导层级([{ tier: 3 }]), 3)
})

测试('应用压缩：新块活动、直接父块失活，且旧状态不可变', () => {
  const 初始状态: 压缩状态 = { blocks: [] }
  const 一级甲 = 应用压缩(初始状态, {
    compactionId: '压缩-甲',
    blockId: '甲',
    shadowedSeqs: [1, 2],
    replacementSeq: 10,
    summary: 有效摘要,
  })
  const 一级乙 = 应用压缩(一级甲.state, {
    compactionId: '压缩-乙',
    blockId: '乙',
    shadowedSeqs: [3],
    replacementSeq: 11,
    summary: 有效摘要,
  })
  const 二级前状态 = 一级乙.state
  const 二级 = 应用压缩(二级前状态, {
    compactionId: '压缩-丙',
    blockId: '丙',
    directBlockIds: ['甲', '乙'],
    shadowedSeqs: [10, 11],
    replacementSeq: 12,
    summary: 有效摘要,
  })

  断言.equal(一级甲.block.tier, 1)
  断言.equal(二级.block.tier, 2)
  断言.deepEqual(
    二级.state.blocks.map((块) => [块.blockId, 块.active]),
    [['甲', false], ['乙', false], ['丙', true]],
  )
  断言.deepEqual(
    二级前状态.blocks.map((块) => [块.blockId, 块.active]),
    [['甲', true], ['乙', true]],
  )
  断言.throws(
    () => 应用压缩(二级.state, {
      compactionId: '压缩-丁',
      blockId: '丁',
      directBlockIds: ['甲'],
      shadowedSeqs: [10],
      summary: 有效摘要,
    }),
    /已不活动/,
  )
})

测试('叶子递归：沿摘要 seq 与 directBlockIds 展开并去重排序', () => {
  const 甲 = 创建块('甲', { shadowedSeqs: [2, 1], replacementSeq: 10, active: false })
  const 乙 = 创建块('乙', { shadowedSeqs: [3], replacementSeq: 11, active: false })
  const 丙 = 创建块('丙', {
    tier: 2,
    shadowedSeqs: [10, 11, 4, 4],
    directBlockIds: ['甲', '乙'],
    replacementSeq: 12,
    active: false,
  })
  const 丁 = 创建块('丁', {
    tier: 3,
    shadowedSeqs: [12, 5],
    directBlockIds: ['丙'],
  })

  断言.deepEqual(收集原始叶子序号(丁, [甲, 乙, 丙, 丁]), [1, 2, 3, 4, 5])
})

测试('宿主叶子入口：递归摘要替换节点并处理共享父块', () => {
  const 甲 = { shadowedSeqs: [1, 2], directBlockIds: [], replacementSeq: 10 }
  const 乙 = { shadowedSeqs: [3], directBlockIds: ['甲'], replacementSeq: 11 }
  const 丙 = { shadowedSeqs: [10, 11, 4, 2], directBlockIds: ['甲', '乙'], replacementSeq: 12 }
  const 块表 = new Map([
    ['甲', 甲],
    ['乙', 乙],
    ['丙', 丙],
  ])

  断言.deepEqual(收集叶子序号(丙, 块表), [1, 2, 3, 4])
})

测试('叶子递归防环：循环块图不会无限递归或把摘要 seq 当叶子', () => {
  const 甲 = 创建块('甲', {
    shadowedSeqs: [11, 1],
    directBlockIds: ['乙'],
    replacementSeq: 10,
  })
  const 乙 = 创建块('乙', {
    shadowedSeqs: [10, 2],
    directBlockIds: ['甲'],
    replacementSeq: 11,
  })
  断言.deepEqual(收集原始叶子序号(甲, [甲, 乙]), [1, 2])

  const 简单甲 = { shadowedSeqs: [1], directBlockIds: ['乙'] }
  const 简单乙 = { shadowedSeqs: [2], directBlockIds: ['甲'] }
  const 块表 = new Map([
    ['甲', 简单甲],
    ['乙', 简单乙],
  ])
  断言.deepEqual(收集叶子序号(简单甲, 块表), [1, 2])
})

测试('摘要校验：拒绝空白、少于 50 和超过默认 20000 字符', () => {
  断言.equal(检查摘要(' \n\t ').code, 'empty')
  断言.equal(检查摘要('短'.repeat(49)).code, 'tooShort')
  断言.equal(检查摘要('长'.repeat(20_001)).code, 'tooLong')
  断言.throws(() => 校验摘要(''), /摘要不能为空/)
  断言.throws(() => 校验摘要('短'.repeat(49)), /摘要过短/)
  断言.throws(() => 校验摘要('长'.repeat(20_001)), /摘要过长/)
  断言.doesNotThrow(() => 校验摘要(有效摘要))
  断言.doesNotThrow(() => 校验摘要('长'.repeat(20_000)))
  断言.throws(() => 校验摘要('长'.repeat(51), 50), /摘要过长/)
  断言.equal(断言摘要有效(`  ${有效摘要}\n`), 有效摘要)
})

测试('默认提醒配置与窗口相关的最低压力收益', () => {
  断言.equal(默认提醒配置.growthTokens, 50_000)
  断言.equal(默认提醒配置.pressureRatio, 0.75)
  断言.equal(默认提醒配置.emergencyRatio, 0.95)
  断言.equal(默认提醒配置.preserveRecentMessages, 3)
  断言.equal(默认提醒配置.preserveRecentTokens, 5_000)
  断言.equal(计算最低压力收益(100_000), 5_000)
  断言.equal(计算最低压力收益(1_000_000), 10_000)
})

测试('增长提醒：达到 50K 才触发，同一轮读数不重复', () => {
  const 首次 = 评估提醒({
    当前token: 10_000,
    基线token: null,
    窗口token: 200_000,
    可压缩token: 60_000,
  })
  断言.equal(首次.应提醒, false)
  断言.equal(首次.新基线token, 10_000)

  const 未达 = 评估提醒({
    当前token: 59_999,
    基线token: 首次.新基线token,
    窗口token: 200_000,
    可压缩token: 60_000,
  })
  断言.equal(未达.应提醒, false)

  const 触发 = 评估提醒({
    当前token: 60_000,
    基线token: 首次.新基线token,
    窗口token: 200_000,
    可压缩token: 60_000,
  })
  断言.equal(触发.应提醒, true)
  断言.equal(触发.原因, 'growth')

  const 重复 = 评估提醒({
    当前token: 60_000,
    基线token: 触发.新基线token,
    窗口token: 200_000,
    可压缩token: 60_000,
  })
  断言.equal(重复.应提醒, false)
})

测试('压力提醒：支持 emergency 升级、带内去重和跌出后重进', () => {
  const 压力 = 评估提醒({
    当前token: 75_000,
    基线token: null,
    窗口token: 100_000,
    可压缩token: 6_000,
  })
  断言.equal(压力.原因, 'pressure')

  const 重复 = 评估提醒({
    当前token: 75_000,
    基线token: 压力.新基线token,
    窗口token: 100_000,
    可压缩token: 6_000,
  })
  断言.equal(重复.应提醒, false)

  const 紧急 = 评估提醒({
    当前token: 95_000,
    基线token: 压力.新基线token,
    窗口token: 100_000,
    可压缩token: 6_000,
  })
  断言.equal(紧急.原因, 'emergency')

  const 回落 = 评估提醒({
    当前token: 70_000,
    基线token: 紧急.新基线token,
    窗口token: 100_000,
    可压缩token: 6_000,
  })
  断言.equal(回落.应提醒, false)
  断言.equal(回落.新基线token, 70_000)

  const 重进 = 评估提醒({
    当前token: 75_000,
    基线token: 回落.新基线token,
    窗口token: 100_000,
    可压缩token: 6_000,
  })
  断言.equal(重进.原因, 'pressure')
})

测试('压力提醒执行最低收益门槛，并在收益后来达标时允许触发', () => {
  const 不足 = 决定提醒({
    tokenCount: 750_000,
    windowTokens: 1_000_000,
    pendingTokens: 9_999,
  })
  断言.equal(不足.shouldInject, false)
  断言.equal(不足.minBenefit, 10_000)

  const 达标 = 决定提醒({
    tokenCount: 750_000,
    windowTokens: 1_000_000,
    pendingTokens: 10_000,
    state: 不足.state,
  })
  断言.equal(达标.shouldInject, true)
  断言.equal(达标.reason, 'pressure')

  const 重复 = 决定提醒({
    tokenCount: 750_000,
    windowTokens: 1_000_000,
    pendingTokens: 10_000,
    state: 达标.state,
  })
  断言.equal(重复.shouldInject, false)
})

测试('完整提醒状态可升级 emergency，重置后重新武装且不改旧状态', () => {
  const 初始状态 = 创建提醒状态(74_000)
  const 压力 = 决定提醒({
    tokenCount: 75_000,
    windowTokens: 100_000,
    pendingTokens: 6_000,
    state: 初始状态,
  })
  断言.equal(压力.reason, 'pressure')

  const 紧急 = 决定提醒({
    tokenCount: 95_000,
    windowTokens: 100_000,
    pendingTokens: 6_000,
    state: 压力.state,
  })
  断言.equal(紧急.reason, 'emergency')
  断言.equal(压力.state.pressureBand, 'pressure')

  const 重置前状态: 提醒状态 = 紧急.state
  const 已重置 = 重置提醒状态(75_000)
  断言.deepEqual(已重置, { referenceTokens: 75_000, pressureBand: 'none' })
  断言.equal(重置前状态.pressureBand, 'emergency')

  const 重置后压力 = 决定提醒({
    tokenCount: 75_000,
    windowTokens: 100_000,
    pendingTokens: 6_000,
    state: 已重置,
  })
  断言.equal(重置后压力.reason, 'pressure')
})

测试('压力百分比可按完整声明窗口判断，不受预留窗口缩窄影响', () => {
  const 决策 = 决定提醒({
    tokenCount: 120_000,
    windowTokens: 150_000,
    bandWindowTokens: 200_000,
    pendingTokens: 20_000,
  })
  断言.equal(决策.usage, 0.6)
  断言.equal(决策.shouldInject, false)
})
