import 断言 from 'node:assert/strict'
import { test as 测试 } from 'node:test'
import { Config, 创建配置视图, 默认配置 } from '../配置.ts'
import { 应用提升阈值, type 会话状态 } from '../会话投影.ts'
import { 创建钉住表 } from '../钉住.ts'

测试('设置表单暴露 26 个热更新字段，启停仍由插件开关负责', () => {
  const 字段 = Object.entries(Config.dict ?? {})
  断言.equal(字段.filter(([, 节点]) => 节点.meta.volatile === true).length, 26)
  断言.notEqual(Config.dict?.enabled?.meta.volatile, true)
  const 视图 = 创建配置视图(Config({}))
  for (const [键, 默认值] of Object.entries(默认配置)) {
    断言.deepEqual(视图[键 as keyof typeof 视图], 默认值)
  }
})

测试('运行配置外观每次读取最新值而不是固化 apply 时的快照', () => {
  let 增长 = 50_000
  let 比例 = 0.75
  let 工具 = ['read']
  const 配置 = 创建配置视图({
    nudgeGrowthTokens: { get: () => 增长 },
    pressureRatio: { get: () => 比例 },
    protectedTools: { get: () => 工具 },
  })
  断言.equal(配置.nudgeGrowthTokens, 50_000)
  断言.equal(配置.pressureRatio, 0.75)
  断言.deepEqual(配置.protectedTools, ['read'])
  增长 = 80_000
  比例 = 0.8
  工具 = ['read', 'write']
  断言.equal(配置.nudgeGrowthTokens, 80_000)
  断言.equal(配置.pressureRatio, 0.8)
  断言.deepEqual(配置.protectedTools, ['read', 'write'])
  断言.equal(配置.defaultContextWindow, 200_000)
})

测试('提升阈值在投影外派生，配置变化可重新解释已有块', () => {
  const 基础 = {
    blocks: [{ survivedCount: 4, generation: 'young' }, { survivedCount: 6, generation: 'old' }],
    byReplacementSeq: {}, nextBlockNumber: 1, compressedTokens: 0,
    lastBlockId: null, lastError: null,
    view: { activeBlocks: 2, totalBlocks: 2, compressedTokens: 0, lastBlockId: null, lastError: null },
  } as 会话状态
  const 提高 = 应用提升阈值(基础, 7)
  断言.deepEqual(提高.blocks.map(块 => 块.generation), ['young', 'young'])
  const 降低 = 应用提升阈值(提高, 5)
  断言.deepEqual(降低.blocks.map(块 => 块.generation), ['young', 'old'])
  断言.equal(应用提升阈值(降低, 5), 降低)
  断言.equal(基础.blocks[0]?.generation, 'young')
})

测试('钉住上限支持热更新并在下次写入时采用最新值', () => {
  let 上限 = 2
  const 表 = 创建钉住表(() => 上限)
  表.添加('s', ['a', 'b', 'c'])
  断言.deepEqual(表.读取('s'), ['b', 'c'])
  上限 = 1
  表.添加('s', ['d'])
  断言.deepEqual(表.读取('s'), ['d'])
  上限 = 0
  表.添加('s', ['e', 'f'])
  断言.deepEqual(表.读取('s'), ['d', 'e', 'f'])
})
