# 跨 Agent 记忆：WorkBuddy / Trae / Qoder 三方案对比

> **归档说明**：这是开源准备阶段的调研，**结论未被采纳**。最终决定是插件只服务 WorkBuddy（现名「WorkBuddy 共享记忆」，npm 包 `dsh-workbuddy-shared-memory`），不接入 Trae、Qoder 或其他 Agent。本文件保留作为背景资料，不代表当前实现范围；文中提到的 `crossagent-memory` 是当时的临时包名。

勘察对象：WorkBuddy 5.11.3（本机 `~/.workbuddy`）、Trae CN（`<Trae 安装目录>`）、Qoder CN 0.5.21（`<Qoder 安装目录>`）。勘察时间：2026-12-04。

---

## 0. 结论先说

三个都能作为「跨 Agent 记忆」的来源，但**不对等**，能承担的角色只有三种：

| 角色 | 含义 | 谁够格 |
| --- | --- | --- |
| 权威源（authority） | 唯一的可写真相，其余 Agent 读它 | WorkBuddy；Trae 勉强 |
| 镜像（mirror） | 可写但会被对方整文件覆写，需合并策略 | Trae |
| 只读/导入（readonly） | 只能读或一次性导入，不能实时共享 | Qoder |

一句话判断：

- **WorkBuddy**：文件即真相，写入者就是模型自己 → 唯一能「同源共享、无同步、无副本」的通道。现有插件已经是这条路。
- **Trae**：文件也是记忆，但写入者是 Trae 自己的记忆智能体（`extract_topics_and_update_memory`），每次会话结束会**整文件覆盖** user_profile / project_memory → DSH 可读可写，但必须接受「对方下次会重写」。
- **Qoder**：真相在 SQLite（`db/memory.db` + 向量），Markdown 只是 `fileSync` 的投影，且 `memory.enabled` 默认 **false**、靠服务端灰度激活；本机 `~/.qoder` 只有 `browser-connector`，记忆功能**从未运行**。它更适合当「导入目标」，不适合当共享存储。

推荐落地：**WorkBuddy 目录做权威源**，Trae 目录做双向软同步（摘要级合并），Qoder 走它自带的 WorkBuddy 导入器做一次性迁移。即「1 主 + 1 软 + 1 导」，而不是三个平级选项。

---

## 1. 三家落盘事实

### 1.1 WorkBuddy

| 项 | 事实 |
| --- | --- |
| 用户级 | `~/.workbuddy/user-<uid>-<enterpriseId|personal>/MEMORY.md`（另有根级 `~/.workbuddy/MEMORY.md`） |
| 项目级 | `<项目根>/.workbuddy/memory/{MEMORY.md, YYYY-MM-DD.md}` |
| 格式 | 自由 Markdown，无 frontmatter，无固定小节 |
| 写入者 | 模型自己（Edit/Write）+ 设置页覆盖；DSH 写入与之同通道 |
| 注入 | `<user_memory>` / `<working_memory_content>` 两个块，按 UTF-16 码元截断（4,000 / 10,000） |
| 开关 | 无，本地文件就是真相 |
| 本机状态 | 活跃：`user-9cf2f176-…-personal/MEMORY.md` 2,274 B，项目日志 `2026-12-04.md` 已在写 |

要点：没有「记忆 API」概念，只有「文件 + 注入」，所以外部只要能原子写这两个文件，就等于加入了同一套记忆。这也是现有 `crossagent-memory` 插件能成立的原因。

### 1.2 Trae

| 项 | 事实 |
| --- | --- |
| 用户画像 | `~/.trae-cn/memory/user_profile.md`（`# User Profile`，跨项目偏好/环境/编码约定） |
| 项目记忆 | `~/.trae-cn/memory/projects/<slug>-p2-<20hex>/project_memory.md` |
| 日程主题 | `…/<YYYYMMDD>/topics.md`，追加式，每条前缀 `[session_id: … \| topic_summary_time: YYYY-MM-DD HH:MM:SS]` 紧跟正文 |
| 会话结构化记忆 | `…/<YYYYMMDD>/session_memory_<16hex>.jsonl`，字段 `intent` / `actions[]` / `outcome` / `learned[]` / `message_summary_time` / `message_id` |
| 其它 | `.cleanup/`、`.tmp/`（原子写残留目录） |
| 写入者 | Trae 自己的记忆智能体：`domain/plan/memory.rs` 的 `fetch_topics_memory` → 产出 `no_update` 或 `new_memory{…}` → 覆写 `user_profile` / `project_memory` + 追加 topic；写临时文件后 rename；受 `local_write_enabled` 门控 |
| 注入 | `fetch_topics_memory` 装配渲染变量 `current_user_memory` / `current_project_memory` / `lastest_message_summaries` → `build_chat_memory_context` 注入对话上下文；`local_read_enabled=false` 时整段跳过本地记忆；另有虚拟路径 `context://memory/projects/<project>/project_memory.md` 供读取；`core_memory_enabled` / `core_memories` 是并行的「核心记忆」通道 |
| 本机状态 | 活跃：`user_profile.md` 2,831 B，13 个项目目录，最早 2026-10-10 |

项目目录命名：`<slug>-p2-<hash>`。slug 把路径里所有非 `[A-Za-z0-9]` 字符换成 `-`（例：`d:\源代码\全能下载` → `-d-----------`，ASCII 片段保留，如 `-d------Trae-CN-temp-20261107-01--p2-…`）。后缀 20 位 hex **未能**用 sha1/sha256/md5（UTF-8 与 UTF-16LE）复现，说明不是朴素哈希；工程上不要算它，改为**枚举目录 + 读文件里的「工作目录：」行**反查。

要点：Trae 的记忆是「LLM 归纳产物」，不是模型随手写的笔记。它对同一份文件做整文件覆写，所以任何外部写入都会在下次归纳时被当作素材重新摘要——**能流过去，但会被改写**。

### 1.3 Qoder

| 项 | 事实 |
| --- | --- |
| 形态 | MCP 插件 `qoder-memory-plugin` 0.1.3（`resources/bundled-resources/archives/qoder-cn-memory-plugin/*.zip`） |
| 存储根 | `~/.qoder/memories`（`storage.homeDir`，env `QODER_MEMORY_HOME`） |
| 数据库 | `<home>/db/memory.db`（SQLite，WAL 强制开启），向量检索 `sqlite-vec`，服务端向量化 `text-embedding-v4`（512 维） |
| 文件镜像 | `memory.fileSync: true`：DB→文件在存储变更钩子实时落盘（含 `MEMORY.md` 索引行）；文件→DB 在初始化/绑定工作区/`POST /admin/sync`/每 30 分钟全量对齐；`fileChangeSync` 另开 watcher 实时回读 |
| 镜像格式 | 目录常量 `.qoder/memories` + `projects/<key>/memory`；索引 `MEMORY.md`，行格式 `- [label](file) — summary`，预算 200 行 / label 150 字符，超限标 `unindexed` / `index_budget_exceeded`；记忆文件带 frontmatter `name` / `description` / `metadata.type: feedback|user|project` |
| 写入 | 三个 MCP 工具 `GetMemory` / `SearchMemory` / `UpdateMemory`，字段 `title` / `content` / `keywords` / `usage_scenario[]` / `category`，`action: create|update|delete`；长记忆与短记忆（会话快照，只读）分开；`alwaysAllow` |
| 生命周期 | 6 个 Hook：SessionStart、UserPromptSubmit、PostToolUse、PreCompact、Stop、SessionEnd，timeout 3 s，「失败一律放行」 |
| 开关 | `memory.enabled` 默认 **false**，由服务端 QCS `qoderapp/memoryPluginRollout` 灰度激活（只接受 `{enabled:true}`，本地配置无法绕过）；`memory.mode`、`projectMemory`、`globalMemory`、`network` 另开 |
| 本机状态 | **未运行**：`~/.qoder` 仅 `browser-connector`，无 `memories/`；`logs/*/memory-diagnostics.log` 是系统内存日志，与记忆无关 |
| 附带能力 | 一次性导入：Kiro（`kiro-ide-<sha256>.md`）、**WorkBuddy**（读 `workbuddy.db` 列项目 + `.workbuddy/memory` 读记忆，日日志正则 `^(\d{4}-\d{2}-\d{2})\.md$`） |

要点：Qoder 的记忆是**结构化记录 + 向量**，文件镜像只是可读投影；即便开了 `fileSync`，冲突时 DB 赢。本机不满足「可用」前提（灰度 + 登录令牌换向量化），所以不能进实时链路。

### 1.4 一条正交的共享通道：规则文件

三家都读「项目规则」类文本：Qoder 代码里有 `# AGENTS.md instructions for <path>` → `<INSTRUCTIONS>` 的解析；Trae 的提示里明确把 `AGENTS.md`、`CLAUDE.md` 当项目约定来源。规则文件（`AGENTS.md`）是纯文本、原地编辑、用户可写、各家都会读的**稳定**共享面，与「记忆」正交。若要扩大共享面，DSH 侧同时支持 `AGENTS.md` 的注入比强行统一三家记忆格式更划算。

---

## 2. 可行性矩阵

| 维度 | WorkBuddy | Trae | Qoder |
| --- | --- | --- | --- |
| DSH 可读 | 是（直读文件） | 是（直读文件，slug 需反查） | 仅在 `fileSync` 开启后读镜像；本机不可 |
| DSH 可写 | 是，且是唯一写入通道 | 是，但会被对方整文件覆写 | 不应急于写：DB→文件会回灌 |
| 写入语义 | 行级编辑（Edit） | 整文件替换 + 追加 topic | 结构化 CRUD（工具），文件侧是投影 |
| 冲突风险 | 低（同通道、同文件） | 中（对方重写，需摘要合并） | 高（双写必回灌） |
| 依赖账号/服务端 | 否 | 部分（`local_read/write_enabled` 由服务端下发） | 是（灰度 + 登录令牌 + 向量服务） |
| 本机可用性 | 立即可用 | 立即可用 | 不可用 |
| 适合角色 | 权威源 | 双向软镜像 | 导入目标 / 只读 |

---

## 3. DSH 侧的统一抽象

### 3.1 分层

```
记忆源（provider）
├─ 解析目录(工作目录) → { 用户级, 项目级, 日程级 }
├─ 读取快照()        → { 用户块, 项目块, 附加块 }（同步读，供每步重算）
├─ 注入块()          → XML 片段（各家模板不同，顺序固定）
├─ 能力()            → { 可写: 'direct' | 'replace' | 'readonly', 容量, 冲突规则 }
└─ 写入(动作)        → append / replace / edit / topic
```

`记忆源/` 目录三份实现，共用 `记忆文件.js` 里的截断、trim、原子写、追加/覆盖/原地替换语义。

### 3.2 角色配置

```js
// 单权威 + 伴生
记忆源: 'workbuddy',                       // authority：唯一可写
镜像: [{ 源: 'trae', 模式: 'merge-replace' }]  // 可写，但按摘要合并
导入: [{ 源: 'qoder', 方向: 'export-only' }]  // 只导出，不导入
```

三种写入模式的差别：

- `direct`（WorkBuddy）：DSH 的 `memory_write` 直接改文件；下一轮注入读到的就是它。无需合并。
- `merge-replace`（Trae）：写之前先读对方当前文件 → 若对方改动过（mtime/内容哈希变化），按「保守合并」处理：把 DSH 新增段落追加到对应小节，保留对方段落；自己做覆写时**不用**整文件替换。识别被覆写：每轮记录内容哈希，变化即视为对方重写。
- `readonly` / `export-only`（Qoder）：只读镜像，或按 Qoder 导入器要求的 WorkBuddy 布局导出（不做实时写）。

### 3.3 术语与配置项（schemastery）

```js
Config = z.object({
  记忆源: z.union(['workbuddy', 'trae', 'qoder']).default('workbuddy'),
  镜像: z.array(z.object({
    源: z.union(['trae', 'qoder']),
    模式: z.union(['direct', 'merge-replace', 'readonly']).default('readonly'),
  })).default([]),
  用户级预算: z.number().default(4000),      // WorkBuddy 语义；Trae 无硬上限
  项目级预算: z.number().default(10000),
  镜像注入: z.boolean().default(false),      // 是否把镜像内容也注入（默认否，避免重复）
  trae项目目录: z.string().default(''),      // 显式指定，跳过硬链接反查
  qoder镜像根: z.string().default(''),
})
```

默认 `镜像注入: false` 是关键：三份内容高度重叠（本机 `user_profile.md` 与 WorkBuddy 的用户 `MEMORY.md` 已经各自演化、内容重叠但不一致），全注入等于给模型三份互相矛盾的画像。

### 3.4 与现有实现的关系

现有 `crossagent-memory`（`入口.js` / `路径.js` / `记忆文件.js` / `工具.js` / `策略.js`）已经是 WorkBuddy provider 的完整实现。改造只需三步：

1. 把 `路径.js` 与 `记忆文件.js` 的 WorkBuddy 专属部分收进 `记忆源/workbuddy.js`，抽出接口。
2. 新增 `记忆源/trae.js`（三文件 + 日程目录、slug 反查、追加式 topic）与 `记忆源/qoder.js`（只读镜像 + 导出）。
3. `入口.js` 按配置装配 1..n 个 provider；注入顺序固定，`memory_read` / `memory_write` 增加 `源` 参数（缺省 = 权威源）。

---

## 4. 风险与对策

| 风险 | 触发点 | 对策 |
| --- | --- | --- |
| Trae 覆写吃掉 DSH 新写内容 | Trae 会话结束触发归纳 | 写前记录哈希；变化即视为对方重写，改为保守合并；不整文件替换 |
| Qoder 双向回灌 | DSH 写镜像 + Qoder 30 分钟对齐 | 不写 Qoder；只读或一次性导出 |
| Trae 项目目录算不出来 | `p2-<hash>` 不可复现 | 枚举 + 读 `project_memory.md` 的「工作目录：」反查；允许显式配置覆盖 |
| 三份画像互相矛盾 | 三家各自演化 | 默认只注入权威源；镜像内容仅在显式开启时以低优先级追加 |
| 编码/换行差异 | 跨写入者 | 统一 UTF-8 + LF；写入时保留原换行风格 |
| 并发写 | 两个 Agent 同时改同一文件 | 原子写（tmp + rename）+ 写前哈希校验，冲突则放弃本次写入并告警 |

---

## 5. 验收口径

1. 读一致：同一会话内三源快照与磁盘内容逐字节一致（镜像源允许不存在）。
2. 写可见：DSH 写权威源后，下一轮注入立即可见（WorkBuddy）；Trae 镜像写入后文件内容正确、格式合法。
3. 冲突不丢：模拟 Trae 覆写后，DSH 新增内容仍能在合并结果中检索到。
4. 降级：任一源读取失败只告警，不影响对话；Qoder 关闭时静默跳过。

---

## 6. 待确认（下一轮逆向）

- Trae `p2-<hash>` 的确切算法（`memory.rs` 986 行附近的路径派生）。
- Qoder 镜像的真实层级（本机无实例，需 `QODER_MEMORY_MEMORY_ENABLED=true` + 登录态才能生成）。
- Trae 的 `core_memories` 通道是否与 `user_profile.md` 独立，是否值得单独映射。
- Trae `local_read_enabled` / `local_write_enabled` 的默认值来源（服务端下发字段名未定位）。