/**
 * 与 DSH 0.2.2-rc.5 原生 turnOutline 兼容的投影，并消费 sessionEditor 删除区间。
 * cordis.patch.yml 必须停用 session-turn-outline，不能与其同时注册同 key。
 */
import { z } from 'zod'

const 提问预览上限 = 50
const 回答预览上限 = 120

function 预览(内容, 上限) {
  let 文本 = ''
  let 未完 = false
  for (const 块 of 内容) {
    if (块.type !== 'text') continue
    if (文本.length >= 上限 * 2) {
      未完 = true
      break
    }
    const 被截断 = 块.text.length > 上限 * 2
    const 片段 = 被截断 ? 块.text.slice(0, 上限 * 2) : 块.text
    文本 += 文本 === '' ? 片段 : ` ${片段}`
    if (被截断) {
      未完 = true
      break
    }
  }
  const 规整文本 = 文本.replace(/\s+/g, ' ').trim()
  if (规整文本.length > 上限 - 1) return `${规整文本.slice(0, 上限 - 1).trimEnd()}…`
  return 未完 ? `${规整文本}…` : 规整文本
}

const 条目Schema = z.array(z.object({
  turn: z.number().int().nonnegative(),
  seq: z.number().int().nonnegative(),
  prompt: z.string().max(提问预览上限),
  response: z.string().max(回答预览上限),
}).strict()).superRefine((轮次列表, 上下文) => {
  let 前序 = -1
  for (const 条目 of 轮次列表) {
    if (条目.turn <= 前序) {
      上下文.addIssue({ code: 'custom', message: 'turn outline entries must be strictly increasing by turn' })
      return
    }
    前序 = 条目.turn
  }
})

const 状态Schema = z.object({
  turns: 条目Schema,
  draft: z.string().max(回答预览上限),
}).strict()

const 空状态 = { turns: [], draft: '' }

function 删除区间(状态, 事件) {
  const 区间 = 事件.data?.source?.sessionEditor
  if (区间?.version !== 1 || !Number.isSafeInteger(区间.startSeq) || !Number.isSafeInteger(区间.endSeq)) return undefined
  const 保留轮次 = 状态.turns.filter((条目) => 条目.seq < 区间.startSeq || 条目.seq > 区间.endSeq)
  if (保留轮次.length === 状态.turns.length) return 状态
  const 删除当前草稿 = 保留轮次.at(-1)?.turn !== 状态.turns.at(-1)?.turn
  return { turns: 保留轮次, draft: 删除当前草稿 ? '' : 状态.draft }
}

export const 轮次导航投影 = {
  key: 'turnOutline',
  // 原生为 2；删除区间改变 fold 语义，旧 checkpoint 必须全量重放。
  stateVersion: 3,
  stateSchema: 状态Schema,
  init: () => 空状态,
  apply(状态, 事件) {
    switch (事件.type) {
      case 'turn/start': {
        const 末项 = 状态.turns.at(-1)
        if (末项 !== undefined && 事件.data.turn <= 末项.turn) return 状态
        return {
          turns: [...状态.turns, { turn: 事件.data.turn, seq: 事件.seq, prompt: '', response: '' }],
          draft: '',
        }
      }
      case 'user/message': {
        if (事件.data.source.kind !== 'user') return 状态
        const 删除后 = 删除区间(状态, 事件)
        if (删除后 !== undefined) return 删除后
        // 损坏或旧版删除标记也不能冒充下一轮的开场提问。
        if (String(事件.data.id ?? '').startsWith('session-editor-')) return 状态
        const 末项 = 状态.turns.at(-1)
        if (末项 === undefined || 末项.prompt !== '') return 状态
        const 提问 = 预览(事件.data.content, 提问预览上限)
        if (提问 === '') return 状态
        return { turns: [...状态.turns.slice(0, -1), { ...末项, prompt: 提问 }], draft: 状态.draft }
      }
      case 'assistant/message': {
        const 草稿 = 预览(事件.data.message.content, 回答预览上限)
        if (草稿 === '' || 草稿 === 状态.draft) return 状态
        return { turns: 状态.turns, draft: 草稿 }
      }
      case 'turn/end': {
        if (状态.draft === '') return 状态
        const 末项 = 状态.turns.at(-1)
        if (末项 === undefined || 末项.response === 状态.draft) return { turns: 状态.turns, draft: '' }
        return { turns: [...状态.turns.slice(0, -1), { ...末项, response: 状态.draft }], draft: '' }
      }
      default:
        return 状态
    }
  },
  wire: {
    viewSchema: 条目Schema,
    view: (状态) => 状态.turns,
    summary: false,
  },
}

export const 轮次导航测试 = { 预览 }
