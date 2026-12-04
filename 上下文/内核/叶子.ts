import type { 压缩块 } from './数据模型.ts'

/**
 * 展开一个块覆盖的全部原始表面序号。
 *
 * 优先沿 `shadowedSeqs` 中的摘要序号递归；`directBlockIds` 作为显式
 * 父边补充遍历，兼容父块只保存直接原始序号的派生方式。全局访问集合
 * 同时去除菱形依赖中的重复结果并截断循环，异常图不会导致无限递归。
 */
export function 收集原始叶子序号(
  根块: 压缩块,
  块列表: readonly 压缩块[],
): number[] {
  const 按编号 = new Map<string, 压缩块>()
  const 按摘要序号 = new Map<number, 压缩块>()

  for (const 块 of [根块, ...块列表]) {
    if (!按编号.has(块.blockId)) 按编号.set(块.blockId, 块)
    const 表面序号 = 块.replacementSeq ?? 块.summarySeq
    if (表面序号 !== undefined && !按摘要序号.has(表面序号)) {
      按摘要序号.set(表面序号, 块)
    }
  }

  const 已访问块 = new Set<string>()
  const 叶子集合 = new Set<number>()

  function 访问块(块: 压缩块): void {
    if (已访问块.has(块.blockId)) return
    已访问块.add(块.blockId)

    for (const 序号 of 块.shadowedSeqs) {
      const 被遮蔽摘要 = 按摘要序号.get(序号)
      if (被遮蔽摘要 === undefined) {
        叶子集合.add(序号)
      } else {
        访问块(被遮蔽摘要)
      }
    }

    for (const 父编号 of 块.directBlockIds) {
      const 父块 = 按编号.get(父编号)
      if (父块 !== undefined) 访问块(父块)
    }
  }

  访问块(根块)
  return [...叶子集合].sort((左, 右) => 左 - 右)
}

export interface 叶子块 {
  readonly shadowedSeqs: number[]
  readonly directBlockIds: string[]
  readonly replacementSeq?: number | undefined
  /** 无 replacementSeq 的轻量调用方可直接用摘要表面序号。 */
  readonly summarySeq?: number | undefined
}

/** 宿主块表入口：摘要替换节点继续递归，其余 shadowedSeqs 才是叶子。 */
export function 收集叶子序号(
  块: 叶子块,
  块表: ReadonlyMap<string, 叶子块>,
): number[] {
  const 按表面序号 = new Map<number, 叶子块>()
  for (const 候选 of [块, ...块表.values()]) {
    const 表面序号 = 候选.replacementSeq ?? 候选.summarySeq
    if (表面序号 !== undefined && !按表面序号.has(表面序号)) {
      按表面序号.set(表面序号, 候选)
    }
  }

  const 已访问对象 = new Set<叶子块>()
  const 已访问编号 = new Set<string>()
  const 叶子集合 = new Set<number>()

  function 访问(当前块: 叶子块): void {
    if (已访问对象.has(当前块)) return
    已访问对象.add(当前块)

    for (const 序号 of 当前块.shadowedSeqs) {
      const 被遮蔽摘要 = 按表面序号.get(序号)
      if (被遮蔽摘要 === undefined) 叶子集合.add(序号)
      else 访问(被遮蔽摘要)
    }

    for (const 父编号 of 当前块.directBlockIds) {
      if (已访问编号.has(父编号)) continue
      已访问编号.add(父编号)
      const 父块 = 块表.get(父编号)
      if (父块 !== undefined) 访问(父块)
    }
  }

  访问(块)
  return [...叶子集合].sort((左, 右) => 左 - 右)
}
