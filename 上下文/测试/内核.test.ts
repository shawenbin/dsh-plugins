import 测试 from 'node:test'
import 断言 from 'node:assert/strict'

import {
  应用压缩,
  创建提醒状态,
  默认提醒配置,
  断言摘要有效,
  断言摘要合格,
  检查摘要,
  检查摘要清单,
  摘要补救建议,
  校验摘要,
  推导层级,
  推进存活,
  收集原始叶子序号,
  收集叶子序号,
  计算最低压力收益,
  计算自适应增长,
  计算待压缩分层,
  决定提醒,
  记录压缩成功,
} from '../内核/索引.ts'
import type { 待压缩分层, 压缩块, 压缩状态 } from '../内核/索引.ts'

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

function 分层(参数: {
  t1?: number
  t2?: number
  t2块?: number
  t3?: number
  t3块?: number
  chars?: number
}): 待压缩分层 {
  const 一 = 参数.t1 ?? 0
  return {
    1: {
      tokens: 一,
      ranges: [
        {
          startRef: 'm00001',
          endRef: 'm00010',
          tokens: 一,
          chars: 参数.chars ?? 一 * 4,
        },
      ],
    },
    2: {
      tokens: 参数.t2 ?? 0,
      blocks: Array.from({ length: 参数.t2块 ?? 0 }, (_, 序) => `b${序}`),
    },
    3: {
      tokens: 参数.t3 ?? 0,
      blocks: Array.from({ length: 参数.t3块 ?? 0 }, (_, 序) => `c${序}`),
    },
  }
}

测试('层级推导：普通范围为 T1，取最大父层级加一并封顶 T3', () => {
  断言.equal(推导层级([]), 1)
  断言.equal(推导层级([{ tier: 1 }, { tier: 1 }]), 2)
  断言.equal(推导层级([{ tier: 1 }, { tier: 2 }]), 3)
  断言.equal(推导层级([{ tier: 3 }]), 3)
})

测试('存活推进：活动块 +1，达到阈值转 old，失活块不动', () => {
  const 状态 = 推进存活({
    blocks: [
      创建块('甲', { survivedCount: 4 }),
      创建块('乙', { active: false, survivedCount: 1 }),
    ],
  }, 5)
  断言.equal(状态.blocks[0]?.survivedCount, 5)
  断言.equal(状态.blocks[0]?.generation, 'old')
  断言.equal(状态.blocks[1]?.survivedCount, 1)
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

测试('提醒默认值对齐上游：增长步、增长下限、压力带与分层触发', () => {
  断言.equal(默认提醒配置.growthTokens, 50_000)
  断言.equal(默认提醒配置.pressureRatio, 0.75)
  断言.equal(默认提醒配置.minPressureRatio, 0.45)
  断言.equal(默认提醒配置.emergencyRatio, 0.95)
  断言.equal(默认提醒配置.tiers.tier2Trigger, 1000)
  断言.equal(默认提醒配置.tiers.tier3Trigger, 2000)
  断言.equal(默认提醒配置.minCompressRange, 5_000)
  断言.equal(默认提醒配置.preserveRecentMessages, 3)
  断言.equal(默认提醒配置.preserveRecentTokens, 5_000)
  断言.equal(计算最低压力收益(100_000), 5_000)
  断言.equal(计算最低压力收益(1_000_000), 10_000)
  断言.equal(计算自适应增长(200_000, 默认提醒配置), 50_000)
})

测试('分层待压缩：T1 过原文门槛，T2/T3 只算活动未退休块', () => {
  const 分层结果 = 计算待压缩分层({
    块们: [
      创建块('甲', { summary: '一'.repeat(400) }),
      创建块('乙', { summary: '二'.repeat(400), retired: true }),
      创建块('丙', { tier: 2, summary: '三'.repeat(200) }),
    ],
    范围们: [
      { startRef: 'm00001', endRef: 'm00002', tokens: 2_000, chars: 8_000 },
      { startRef: 'm00003', endRef: 'm00004', tokens: 200, chars: 400 },
    ],
    计token: (文本) => Math.ceil(文本.length / 4),
    最小原文长度: 5_000,
  })
  断言.equal(分层结果[1].tokens, 2_000)
  断言.equal(分层结果[2].tokens, 100)
  断言.deepEqual(分层结果[2].blocks, ['甲'])
  断言.equal(分层结果[3].tokens, 50)
})

测试('增长提醒：先达到增长下限 22500 才注入 T1', () => {
  const 初始 = 决定提醒({
    tokenCount: 100_000,
    windowTokens: 200_000,
    分层: 分层({ t1: 1_000 }),
    state: 创建提醒状态(),
  })
  断言.equal(初始.shouldInject, false)
  断言.equal(初始.state.lastPerMessageNudgeTokens, 100_000)

  const 未达 = 决定提醒({
    tokenCount: 122_499,
    windowTokens: 200_000,
    分层: 分层({ t1: 60_000 }),
    state: 初始.state,
  })
  断言.equal(未达.shouldInject, false)

  const 触发 = 决定提醒({
    tokenCount: 122_500,
    windowTokens: 200_000,
    分层: 分层({ t1: 60_000 }),
    state: 初始.state,
  })
  断言.equal(触发.shouldInject, true)
  断言.equal(触发.tier, 1)
  断言.equal(触发.breakdown.growthFloor, 22_500)
})

测试('压力与紧急：按最大待压缩选层，低于最低收益不注入', () => {
  const 不足 = 决定提醒({
    tokenCount: 750_000,
    windowTokens: 1_000_000,
    分层: 分层({ t1: 9_999 }),
  })
  断言.equal(不足.shouldInject, false)
  断言.match(不足.reason, /最低收益/)

  const 紧急选二层 = 决定提醒({
    tokenCount: 960_000,
    windowTokens: 1_000_000,
    分层: 分层({ t1: 20_000, t2: 80_000 }),
    state: 不足.state,
  })
  断言.equal(紧急选二层.shouldInject, true)
  断言.equal(紧急选二层.tier, 2)
  断言.deepEqual(紧急选二层.targetBlocks, [])
})

测试('计数触发 T2 蒸馏，并按分层节流抑制同层重发', () => {
  const 决策 = 决定提醒({
    tokenCount: 100_000,
    windowTokens: 200_000,
    分层: 分层({ t1: 1_000, t2: 50_000, t2块: 1_000 }),
    state: 创建提醒状态(),
  })
  断言.equal(决策.tier, 2)
  断言.equal(决策.targetBlocks.length, 1_000)

  const 重复 = 决定提醒({
    tokenCount: 100_000,
    windowTokens: 200_000,
    分层: 分层({ t1: 1_000, t2: 50_000, t2块: 1_000 }),
    state: 决策.state,
  })
  断言.equal(重复.shouldInject, false)
})

测试('升级带：压力线以下 5% 内指名蒸馏目标', () => {
  const 决策 = 决定提醒({
    tokenCount: 144_000,
    windowTokens: 200_000,
    分层: 分层({ t1: 1_000, t2: 30_000, t2块: 10 }),
    state: { ...创建提醒状态(), lastPerMessageNudgeTokens: 100_000 },
  })
  断言.equal(决策.shouldInject, true)
  断言.equal(决策.tier, 2)
  断言.match(决策.reason, /升级带/)
})

测试('首见质量：无基线但积压达阈值时直接注入', () => {
  const 决策 = 决定提醒({
    tokenCount: 100_000,
    windowTokens: 200_000,
    分层: 分层({ t1: 90_000 }),
    state: 创建提醒状态(),
  })
  断言.equal(决策.shouldInject, true)
  断言.equal(决策.tier, 1)
  断言.match(决策.reason, /首见质量/)
})

测试('估算读数推迟压力注入，超过兜底轮次后不再推迟', () => {
  const 首轮 = 决定提醒({
    tokenCount: 800_000,
    tokenCountSource: 'estimate',
    windowTokens: 1_000_000,
    分层: 分层({ t1: 80_000 }),
  })
  断言.equal(首轮.shouldInject, false)
  断言.match(首轮.reason, /估算级/)

  const 第三轮 = 决定提醒({
    tokenCount: 800_000,
    tokenCountSource: 'estimate',
    windowTokens: 1_000_000,
    分层: 分层({ t1: 80_000 }),
    state: { ...首轮.state, estimateHoldStreak: 2 },
  })
  断言.equal(第三轮.shouldInject, true)
})

测试('压缩成功后基线归零，并按收割率标记 T1 通道停滞', () => {
  const 注入后 = 决定提醒({
    tokenCount: 200_000,
    windowTokens: 200_000,
    分层: 分层({ t1: 60_000 }),
    state: { ...创建提醒状态(), lastPerMessageNudgeTokens: 100_000 },
  })
  断言.equal(注入后.shouldInject, true)

  const 停滞 = 记录压缩成功(注入后.state, 1_000, false)
  断言.equal(停滞.lastPerMessageNudgeTokens, 0)
  断言.equal(停滞.lastNudgeShownTokens, 0)
  断言.deepEqual(停滞.lastShownByTier, {})
  断言.equal(停滞.t1HarvestStall, true)

  const 蒸馏后 = 记录压缩成功(注入后.state, 1_000, true)
  断言.equal(蒸馏后.t1HarvestStall, false)
})

测试('摘要信息清单：拒绝空指针并给出可执行补救建议', () => {
  const 空指针 = 检查摘要清单('早期调查见 b00003，其余略。')
  断言.equal(空指针.valid, false)
  断言.equal(空指针.空指针, true)

  const 只有结论 = 检查摘要清单('已经完成调研，可以开始实现。')
  断言.equal(只有结论.valid, false)
  断言.ok(只有结论.命中.length < 2)
  断言.match(摘要补救建议(只有结论, 检查摘要('已经完成调研，可以开始实现。')), /至少补两类/)

  const 合格 = 检查摘要清单('决定改 /源代码/DSH插件/上下文/工具.ts:31 的摘要校验；用户约束是不能丢结论；未完成：补测试。')
  断言.equal(合格.valid, true)
  断言.ok(合格.命中.includes('路径'))
  断言.ok(合格.命中.includes('未完成'))
  断言.doesNotThrow(() => 断言摘要合格('决定修改 工具.ts:31 的摘要校验逻辑，因为旧实现只校验长度会丢结论；未完成：补测试、补文档与迁移说明。'))
})

测试('摘要信息清单可关闭，退回上游的长度校验', () => {
  断言.doesNotThrow(() => 断言摘要合格('说'.repeat(80), { 强制清单: false }))
  断言.throws(() => 断言摘要合格('说'.repeat(80)), /信息清单/)
})
