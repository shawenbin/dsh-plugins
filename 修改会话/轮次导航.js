/**
 * 与 DSH 0.2.2-rc.5 原生 turnOutline 兼容的投影，并消费 sessionEditor 删除区间。
 * cordis.patch.yml 必须停用 session-turn-outline，不能与其同时注册同 key。
 */
import { z } from 'zod'

const PROMPT_PREVIEW_LIMIT = 50
const RESPONSE_PREVIEW_LIMIT = 120

function 预览(content, limit) {
  let text = ''
  let unread = false
  for (const block of content) {
    if (block.type !== 'text') continue
    if (text.length >= limit * 2) {
      unread = true
      break
    }
    const clipped = block.text.length > limit * 2
    const chunk = clipped ? block.text.slice(0, limit * 2) : block.text
    text += text === '' ? chunk : ` ${chunk}`
    if (clipped) {
      unread = true
      break
    }
  }
  const normalized = text.replace(/\s+/g, ' ').trim()
  if (normalized.length > limit - 1) return `${normalized.slice(0, limit - 1).trimEnd()}…`
  return unread ? `${normalized}…` : normalized
}

const 条目Schema = z.array(z.object({
  turn: z.number().int().nonnegative(),
  seq: z.number().int().nonnegative(),
  prompt: z.string().max(PROMPT_PREVIEW_LIMIT),
  response: z.string().max(RESPONSE_PREVIEW_LIMIT),
}).strict()).superRefine((turns, context) => {
  let previous = -1
  for (const entry of turns) {
    if (entry.turn <= previous) {
      context.addIssue({ code: 'custom', message: 'turn outline entries must be strictly increasing by turn' })
      return
    }
    previous = entry.turn
  }
})

const 状态Schema = z.object({
  turns: 条目Schema,
  draft: z.string().max(RESPONSE_PREVIEW_LIMIT),
}).strict()

const 空状态 = { turns: [], draft: '' }

function 删除区间(state, event) {
  const range = event.data?.source?.sessionEditor
  if (range?.version !== 1 || !Number.isSafeInteger(range.startSeq) || !Number.isSafeInteger(range.endSeq)) return undefined
  const turns = state.turns.filter((entry) => entry.seq < range.startSeq || entry.seq > range.endSeq)
  if (turns.length === state.turns.length) return { turns: state.turns, draft: state.draft }
  const 删除当前草稿 = turns.at(-1)?.turn !== state.turns.at(-1)?.turn
  return { turns, draft: 删除当前草稿 ? '' : state.draft }
}

export const 轮次导航投影 = {
  key: 'turnOutline',
  // 原生为 2；删除区间改变 fold 语义，旧 checkpoint 必须全量重放。
  stateVersion: 3,
  stateSchema: 状态Schema,
  init: () => 空状态,
  apply(state, event) {
    switch (event.type) {
      case 'turn/start': {
        const last = state.turns.at(-1)
        if (last !== undefined && event.data.turn <= last.turn) return state
        return {
          turns: [...state.turns, { turn: event.data.turn, seq: event.seq, prompt: '', response: '' }],
          draft: '',
        }
      }
      case 'user/message': {
        if (event.data.source.kind !== 'user') return state
        const 删除后 = 删除区间(state, event)
        if (删除后 !== undefined) return 删除后
        // 损坏或旧版删除标记也不能冒充下一轮的开场提问。
        if (String(event.data.id ?? '').startsWith('session-editor-')) return state
        const last = state.turns.at(-1)
        if (last === undefined || last.prompt !== '') return state
        const prompt = 预览(event.data.content, PROMPT_PREVIEW_LIMIT)
        if (prompt === '') return state
        return { turns: [...state.turns.slice(0, -1), { ...last, prompt }], draft: state.draft }
      }
      case 'assistant/message': {
        const draft = 预览(event.data.message.content, RESPONSE_PREVIEW_LIMIT)
        if (draft === '' || draft === state.draft) return state
        return { turns: state.turns, draft }
      }
      case 'turn/end': {
        if (state.draft === '') return state
        const last = state.turns.at(-1)
        if (last === undefined || last.response === state.draft) return { turns: state.turns, draft: '' }
        return { turns: [...state.turns.slice(0, -1), { ...last, response: state.draft }], draft: '' }
      }
      default:
        return state
    }
  },
  wire: {
    viewSchema: 条目Schema,
    view: (state) => state.turns,
    summary: false,
  },
}

export const 轮次导航测试 = { 预览 }
