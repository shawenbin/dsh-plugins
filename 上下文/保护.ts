import type { Session, SessionSeq } from '@deepseek-ai/dsh-session'
import { 消息文本, 工具名 } from './消息.ts'

/**
 * 保护区判定，对齐上游 `protected.ts` 的可移植部分：
 *
 * 1. 最近 N 条消息；
 * 2. 最近 N tokens（按字符数 ×4 估算，与工作区既有口径一致）；
 * 3. 最近一条可见 user 消息（与规则 1 取更早者）；
 * 4. `protectedTools` 命中的工具调用/结果整条保护；
 * 5. `protectedLatestTools` 命中的工具，只保护其最后一次出现；
 * 6. `neverPreserveRecentTools` 命中的节点不占用最近窗口名额（仍可见、可折叠）。
 *
 * 首条 system 消息永不被折叠（上游 applySingleRange 同款）。
 */
export interface 保护配置 {
  readonly preserveRecentMessages: number
  readonly preserveRecentTokens: number
  readonly protectedTools?: readonly string[]
  readonly protectedLatestTools?: readonly string[]
  readonly neverPreserveRecentTools?: readonly string[]
}

function 命中(名单: readonly string[] | undefined, 名称: string): boolean {
  return 名单 !== undefined && 名单.includes(名称)
}

/** 命中 protectedTools / protectedLatestTools 的节点集合。 */
export function 受保护节点集(
  会话: Session,
  配置: 保护配置,
): ReadonlySet<SessionSeq> {
  const 结果 = new Set<SessionSeq>()
  const 节点 = 会话.surface.nodes
  const 最新工具 = new Set<string>()
  const 待认领 = new Set(配置.protectedLatestTools ?? [])
  for (let 索引 = 节点.length - 1; 索引 >= 0; 索引--) {
    序号: for (const 名称 of 工具名(会话, 节点[索引]!)) {
      if (命中(配置.protectedTools, 名称)) {
        结果.add(节点[索引]!)
        continue 序号
      }
      if (待认领.has(名称) && !最新工具.has(名称)) {
        最新工具.add(名称)
        结果.add(节点[索引]!)
      }
    }
  }
  return 结果
}

/** 是否属于“不占最近窗口”的大结果工具。 */
function 不占最近窗口(
  会话: Session,
  序号: SessionSeq,
  配置: 保护配置,
): boolean {
  return 工具名(会话, 序号).some((名称) =>
    命中(配置.neverPreserveRecentTools, 名称),
  )
}

export function 保护起点(会话: Session, 配置: 保护配置): number {
  const 节点 = 会话.surface.nodes
  const 可用: number[] = []
  for (let 索引 = 0; 索引 < 节点.length; 索引++) {
    if (!不占最近窗口(会话, 节点[索引]!, 配置)) 可用.push(索引)
  }
  if (可用.length === 0) return 节点.length

  // 规则 1：最近 N 条；0 表示不按条数保护。
  let 起点 =
    配置.preserveRecentMessages > 0
      ? 可用[Math.max(0, 可用.length - 配置.preserveRecentMessages)]!
      : 节点.length

  // 规则 2：最近 N tokens（按字符 ×4 估算），从尾部向前累计。
  if (配置.preserveRecentTokens > 0) {
    let 累计 = 0
    for (let 位置 = 可用.length - 1; 位置 >= 0; 位置--) {
      const 索引 = 可用[位置]!
      累计 += 消息文本(会话, 节点[索引]!).length
      if (累计 >= 配置.preserveRecentTokens * 4) {
        起点 = Math.min(起点, 索引)
        break
      }
    }
  }

  // 规则 3：最后一条可见 user 消息（只取最后一条，不是全部）。
  for (let 索引 = 节点.length - 1; 索引 >= 0; 索引--) {
    if (会话.eventAt(节点[索引]!)?.type === 'user/message') {
      起点 = Math.min(起点, 索引)
      break
    }
  }

  const 首事件 = 节点.length > 0 ? 会话.eventAt(节点[0]!) : undefined
  return Math.max(首事件?.type === 'system/message' ? 1 : 0, 起点)
}
