/**
 * 钉住事实：跨折叠常驻的一小块事实区。
 *
 * 上游没有这个概念，但它的失败模式在这里被复现过：用户目标、已确认的路径、
 * 已排除的假设一旦被折进摘要，模型就只能靠摘要作者当时的自觉。钉住区把这些
 * 条目移出压缩范围：它们既不参与折叠，也不依赖摘要质量，每轮随提醒与状态
 * 报告重新出现。
 */

export interface 钉住表 {
  读取: (会话标识: string) => readonly string[]
  添加: (会话标识: string, 条目: readonly string[]) => readonly string[]
  移除: (会话标识: string, 条目: readonly string[]) => readonly string[]
  清空: (会话标识: string) => void
}

/** 单条最长字符数：钉住区是提醒级信息，不是仓库。 */
export const 单条最长 = 240

function 规范化(条目: string): string {
  return 条目.replace(/\s+/g, ' ').trim().slice(0, 单条最长)
}

export function 创建钉住表(上限: number | (() => number)): 钉住表 {
  const 表 = new Map<string, string[]>()
  const 读 = (会话标识: string): string[] => 表.get(会话标识) ?? []
  const 当前上限 = (): number => typeof 上限 === 'function' ? 上限() : 上限

  return {
    读取: 会话标识 => 读(会话标识),
    添加: (会话标识, 条目) => {
      const 当前 = [...读(会话标识)]
      for (const 原始 of 条目) {
        const 条目值 = 规范化(原始)
        if (条目值.length === 0) continue
        const 已有 = 当前.findIndex(候选 => 候选 === 条目值)
        if (已有 >= 0) {
          当前.splice(已有, 1)
          当前.push(条目值)
          continue
        }
        当前.push(条目值)
      }
      const 上限值 = 当前上限()
      const 裁剪 = 上限值 > 0 ? 当前.slice(-上限值) : 当前
      表.set(会话标识, 裁剪)
      return 裁剪
    },
    移除: (会话标识, 条目) => {
      const 待删 = new Set(条目.map(规范化))
      const 保留 = 读(会话标识).filter(候选 => !待删.has(候选))
      表.set(会话标识, 保留)
      return 保留
    },
    清空: 会话标识 => {
      表.delete(会话标识)
    },
  }
}
