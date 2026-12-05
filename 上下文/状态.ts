import type { Agent } from '@deepseek-ai/dsh-agent'
import type { TokenMeter } from '@deepseek-ai/dsh-token-meter'
import type { 折叠配置 } from './原生折叠.ts'
import type { 会话状态, 压缩块 } from './会话投影.ts'
import { 状态块表 } from './会话投影.ts'
import { 收集叶子序号 } from './内核/索引.ts'
import { 计算可压缩范围 } from './范围.ts'

function 引用跨度(状态: 会话状态, 块: 压缩块): string {
  const 叶子 = 收集叶子序号(块, 状态块表(状态))
  if (叶子.length === 0) return ''
  const 起 = `m${String(叶子[0]).padStart(5, '0')}`
  const 止 = `m${String(叶子.at(-1)).padStart(5, '0')}`
  return ` · ${起}–${止}`
}

export function 生成状态报告(参数: {
  agent: Agent
  meter: TokenMeter
  状态: 会话状态
  配置: 折叠配置 & { nudgeGrowthTokens: number }
  钉住事实?: readonly string[]
}): string {
  const { agent, meter, 状态, 配置 } = 参数
  const 测量 = meter.measure(agent.session)
  const 范围 = 计算可压缩范围(agent.session, meter, 配置, 状态.blocks)
  const 活动 = 状态.blocks.filter(块 => 块.active)
  const 行 = [
    '上下文状态',
    `会话：${agent.session.id}`,
    `当前请求估算：${测量.totalTokens.toLocaleString()} tokens（可见历史 ${测量.surfaceTokens.toLocaleString()}）`,
    `压缩块：${活动.length} 个活动 / ${状态.blocks.length} 个总计`,
    `累计折叠原文：${状态.compressedTokens.toLocaleString()} tokens`,
    `最近块：${状态.lastBlockId ?? '无'}`,
  ]
  if (状态.lastError !== null) 行.push(`最近错误：${状态.lastError}`)
  行.push('', '活动块：')
  if (活动.length === 0) 行.push('（暂无）')
  for (const 块 of 活动.slice(-12)) {
    行.push(`- ${块.blockId} · T${块.tier} · ${块.source === 'context' ? '插件' : 'DSH'}${引用跨度(状态, 块)} · 覆盖 ${块.shadowedSeqs.length} 个节点 · 约 ${块.compressedTokens} tokens`)
  }
  行.push('', '钉住事实：')
  const 钉住 = 参数.钉住事实 ?? []
  if (钉住.length === 0) 行.push('（暂无；用 context_pin 钉住用户目标、已确认路径、已排除的假设）')
  for (const 条目 of 钉住) 行.push(`- ${条目}`)
  行.push('', '可压缩范围：')
  if (范围.length === 0) 行.push('（当前没有满足最小规模的范围）')
  for (const 项 of 范围.slice(0, 12)) 行.push(`- ${项.startRef}–${项.endRef} · T${项.tier}${项.blockIds === undefined ? '' : ` · ${项.blockIds.length} 个源块`} · ${项.count} 个节点 · 约 ${项.tokens} tokens${项.crossesBlock ? ' · 跨块边界（按位置折叠）' : ''}`)
  return 行.join('\n')
}
