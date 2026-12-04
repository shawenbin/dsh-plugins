import type { Session, SessionSeq } from '@deepseek-ai/dsh-session'
import type { TokenMeter } from '@deepseek-ai/dsh-token-meter'
import { toolPairingBalancedAfter, toolPairingBalancedBefore } from '@deepseek-ai/dsh-compaction'
import { 保护起点, type 折叠配置 } from './原生折叠.ts'

export interface 可压缩范围 {
  startRef: string
  endRef: string
  tokens: number
  count: number
}

function 引用(序号: SessionSeq): string {
  return `m${String(序号).padStart(5, '0')}`
}

export function 计算可压缩范围(会话: Session, meter: TokenMeter, 配置: 折叠配置 & { nudgeGrowthTokens: number }): 可压缩范围[] {
  const 测量 = meter.measure(会话)
  const 节点 = 测量.nodes
  const 保护 = 保护起点(会话, 配置)
  const 结果: 可压缩范围[] = []
  let 起点 = 节点[0] !== undefined && 会话.eventAt(节点[0].seq)?.type === 'system/message' ? 1 : 0
  while (起点 < 保护) {
    while (起点 < 保护 && !toolPairingBalancedBefore(会话, 节点[起点]!.seq)) 起点++
    if (起点 >= 保护) break
    let tokens = 0
    let 终点 = 起点
    for (; 终点 < 保护; 终点++) {
      tokens += 节点[终点]!.tokens
      if (tokens >= 配置.nudgeGrowthTokens && toolPairingBalancedAfter(会话, 节点[终点]!.seq)) {
        终点++
        break
      }
    }
    let 有效终点 = 终点 - 1
    while (有效终点 >= 起点 && !toolPairingBalancedAfter(会话, 节点[有效终点]!.seq)) 有效终点--
    if (有效终点 < 起点) break
    if (有效终点 >= 起点) {
      const 片段 = 节点.slice(起点, 有效终点 + 1)
      结果.push({
        startRef: 引用(片段[0]!.seq),
        endRef: 引用(片段.at(-1)!.seq),
        tokens: 片段.reduce((和, 节点) => 和 + 节点.tokens, 0),
        count: 片段.length,
      })
    }
    起点 = 有效终点 + 1
  }
  return 结果.filter(范围 => 范围.tokens >= 1250)
}
