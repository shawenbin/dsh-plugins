import type {
  应用压缩结果,
  压缩块,
  压缩层级,
  压缩状态,
  新压缩块,
} from './数据模型.ts'
import { 断言摘要有效 } from './摘要.ts'
import type { 摘要校验选项 } from './摘要.ts'

/** 普通范围从 T1 开始；消费父块时提升最大父层级一级并封顶 T3。 */
export function 推导压缩层级(
  父块们: readonly Pick<压缩块, 'tier'>[],
): 压缩层级 {
  let 最大父层级 = 0
  for (const 父块 of 父块们) {
    最大父层级 = Math.max(最大父层级, 父块.tier)
  }
  if (最大父层级 === 0) return 1
  return Math.min(3, 最大父层级 + 1) as 压缩层级
}

/**
 * 原子登记新块并消费其直接父块。输入状态和父块对象均不被修改。
 * 只允许消费仍存在且处于活动状态的直接父块，避免重复消费恢复旧摘要。
 */
export function 应用压缩(
  状态: 压缩状态,
  输入: 新压缩块,
  摘要选项?: 摘要校验选项,
): 应用压缩结果 {
  if (状态.blocks.some((块) => 块.blockId === 输入.blockId)) {
    throw new Error(`块编号重复：${输入.blockId}`)
  }

  const 摘要 = 断言摘要有效(输入.summary, 摘要选项)
  const 直接父编号 = [...new Set(输入.directBlockIds ?? [])]
  const 父块们: 压缩块[] = []

  for (const 父编号 of 直接父编号) {
    if (父编号 === 输入.blockId) {
      throw new Error(`块不能直接消费自身：${父编号}`)
    }
    const 父块 = 状态.blocks.find((块) => 块.blockId === 父编号)
    if (父块 === undefined) {
      throw new Error(`待消费块不存在：${父编号}`)
    }
    if (!父块.active) {
      throw new Error(`待消费块已不活动：${父编号}`)
    }
    父块们.push(父块)
  }

  const 新块: 压缩块 = {
    compactionId: 输入.compactionId,
    blockId: 输入.blockId,
    tier: 推导压缩层级(父块们),
    shadowedSeqs: [...输入.shadowedSeqs],
    directBlockIds: 直接父编号,
    active: true,
    summary: 摘要,
    survivedCount: 0,
    generation: 'young',
    ...(输入.summarySeq === undefined ? {} : { summarySeq: 输入.summarySeq }),
    ...(输入.replacementSeq === undefined ? {} : { replacementSeq: 输入.replacementSeq }),
  }
  const 消费集合 = new Set(直接父编号)
  const 更新后的旧块 = 状态.blocks.map((块) =>
    消费集合.has(块.blockId) ? { ...块, active: false } : 块,
  )

  return {
    state: { blocks: [...更新后的旧块, 新块] },
    block: 新块,
  }
}

/** 宿主接入所需的精简层级推导入口。 */
export function 推导层级(
  父块: ReadonlyArray<{ tier: 压缩层级 }>,
): 压缩层级 {
  return 推导压缩层级(父块)
}

/**
 * 存活推进，对齐上游 `advanceSurvival`（state.ts）：每次成功折叠后，所有
 * 活动块的存活轮数 +1，达到提升阈值后转为 old。输入状态不被修改。
 */
export function 推进存活(
  状态: 压缩状态,
  提升阈值: number,
): 压缩状态 {
  return {
    blocks: 状态.blocks.map((块) => {
      if (!块.active) return 块
      const 存活 = (块.survivedCount ?? 0) + 1
      return {
        ...块,
        survivedCount: 存活,
        generation: 存活 >= 提升阈值 ? 'old' : (块.generation ?? 'young'),
      }
    }),
  }
}
