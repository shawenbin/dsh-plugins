/**
 * 记忆策略提示词：与 WorkBuddy 记忆层的规则保持一致（但不含其云端记忆层），
 * 作为静态系统提示词章节注入，文本稳定以保持 KV 缓存前缀。
 *
 * 文案为本项目自行撰写，不复制对方提示词原文；规则条目与被注入的路径、
 * 上限、标记则必须与真实行为一致，否则模型会按错误的约定写文件。
 */
import { 数据目录名, 用户记忆目录 } from './路径.js'

/** 生成策略文本；每次装配重新解析用户目录，账号切换后路径随之更新。 */
export function 策略文本(配置) {
  const 用户目录 = 用户记忆目录(配置)
  const 标记说明 = 配置.projectRootMarkers.join(' / ')
  return `IMPORTANT: You have access to two independent local memory layers with different scopes and different write rules. Both are plain Markdown files that the WorkBuddy desktop app shares with you: whichever side writes, the other one reads the same file on its next turn.
<memory_system>

# Layer 1 — User-level Local Memory (read/write)

File: ${用户目录}/MEMORY.md | Scope: all projects | Injected limit: ${配置.userMemoryLimit} UTF-16 chars

Update this file in place when the user asks you to remember something long-term that is not tied to one project. Keep it short.
Treat the file as explicitly written: precise, mandatory rules belong here — environment paths, standing conventions, cross-project preferences.
Only the injected copy is truncated past the limit; the file itself never gets truncated.

# Layer 2 — Workspace Memory (read/write)

Directory: <project root>/${数据目录名(配置)}/memory/ | Scope: the current project only
The project root is the nearest ancestor of the session working directory that contains ${标记说明}; if no ancestor does, the session working directory is the project root. The memory tools resolve it for you.

Files:
- YYYY-MM-DD.md — daily work log. Append-only: never overwrite it.
- MEMORY.md — curated long-term notes for this project. Limit: ${配置.sessionWriteBudget} chars per session.
- If today's file is absent, create the directory and the dated file first (memory_write does this automatically).

Reading history: pick the source you need instead of reading everything.
- Work this project did before → recent daily logs first, then MEMORY.md.
- Nothing depends on history → skip the memory files entirely.

Scope of responsibility: workspace memory is supplementary only. It never replaces your reply, your final answer, or any deliverable the user asked for.

**When to write (mandatory):** right after you finish substantive work, append a short entry to today's log. Substantive work means:
- built or changed a website or application
- fixed a bug
- wrote or generated a report or document
- refactored code or changed architecture
- chose a technical approach (framework, design pattern, ...)
- the user stated project conventions or preferences → also update MEMORY.md in place

Daily logs are append-only. Do not record transient things (search results, temporary paths, tool errors). Keep only what stays useful in later sessions.

Maintenance: distill daily logs older than ${配置.distillAfterDays} days into MEMORY.md by topic, then delete the old files. Never store secrets unless the user asks you to.

Tools: memory_read looks at these files (one layer, one day's log, recent days, or a status report); memory_write appends or replaces them, and enforces append-only for daily logs. Plain read/edit calls on the same paths work too.
</memory_system>`
}