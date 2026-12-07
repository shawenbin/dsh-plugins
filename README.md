# dsh-plugins：全中文开发的 DeepSeek Harness 插件

三个完全使用中文开发的 [DeepSeek Harness](https://github.com/deepseek-ai)（DSH）插件：**目录、文件、变量、函数、类、注释、文档，凡是能写中文的地方一律写中文**。按 DSH 的 bundle 约定打包（`package.json` 里的 `dsh.bundle.patch` + `cordis.patch.yml`），装进 profile 就能用，不启动后台进程、不监听端口。

## 中文开发：代码即文档

这个项目把「母语命名」当作一条工程原则，而不是风格偏好：

- **目录与文件是中文的**：`上下文/内核/压缩内核.ts`、`修改会话/会话日志.js`、`共享WorkBuddy记忆/记忆文件.js`——看路径就知道模块职责。
- **标识符是中文的**：`创建工具`、`提交原生折叠`、`解析目标轮次`、`读取记忆文本`——函数名直接说出它做什么，读代码不需要在脑子里再做一层英译中。
- **注释与文档是中文的**：设计取舍、失败教训、安全边界都用中文写清楚；每个包只有一份 `读我.md`，没有英文版，也不维护多份说明。
- **英文只出现在不得不用的地方**：npm 包名与 `package.json` 字段、DSH 插件协议导出（`name` / `inject` / `apply` / `Config`）、模型工具名与参数（`context_compress`、`memory_write`）、持久化与传输字段（`sessionId`、`surfaceOp`）等。这些名字是宿主契约或已有磁盘数据的一部分，改成中文会直接破坏兼容性。

一句话：**内部实现全中文，对外契约保留英文**。三个包都遵守这条约定，改动时请保持。

## 三个插件

| 目录 | npm 包 | 一句话作用 |
| --- | --- | --- |
| [`上下文`](上下文) | `dsh-lightweight-context` | 把较早历史折叠成分层摘要，原文仍可检索恢复 |
| [`共享WorkBuddy记忆`](共享WorkBuddy记忆) | `dsh-workbuddy-shared-memory` | DSH 与 WorkBuddy 桌面应用读写同一份记忆文件 |
| [`修改会话`](修改会话) | `dsh-session-editor` | 删除或改写某一轮对话、删除整个会话、移动工作区 |

### 上下文：让长会话始终装得下，也找得回

长会话里，已被模型消费的历史会持续占用上下文预算。这个插件把较早历史折叠成 **T1 → T2 → T3 分层摘要**，同时把原文完整留在 DSH 会话日志里：

- **装得下**：模型看到的可见历史变小，长任务不再被旧日志挤爆；增长提醒与 DSH 原生自动 compaction 共用同一条事务链，日常无需手动压缩。
- **找得回**：`context_search` 检索摘要与原文，`context_decompress` 按块号分页取回原文；摘要只是派生视图，**原文永不删除**。
- **不丢关键事实**：`context_pin` 钉住用户目标、已确认路径、已排除假设，这些条目不参与折叠，每次状态报告与压缩提醒原样带出。
- **零基础设施**：没有代理进程、没有独立数据库、不改写网络请求，只长在 DSH 原生的 compaction 事务、Session Projection 与 TokenMeter 上。

另附 `/context` 命令与「设置 → 上下文」页面，26 项参数保存后立即生效。

### 共享WorkBuddy记忆：两个工具，一份记忆

DSH 和 WorkBuddy 桌面应用各自维护记忆，就会出现「这边刚记住的偏好，那边不知道」。这个插件让两边读写**同一组本地 Markdown 文件**，任一方写入，另一方下一轮即可读到：

- **两层记忆**：用户级 `MEMORY.md`（跨项目偏好、环境路径、长期约定）+ 项目级 `.workbuddy/memory/`（当前工作区的长期笔记与按天追加的工作日志）。
- **规则一致**：注入上限、截断语义、append-only 日志、超期蒸馏等规则与 WorkBuddy 的可观察行为对齐，不会因为实现不同而互相覆盖。
- **纯本地、纯文本**：记忆就是磁盘上的 Markdown，可以直接查看、编辑、备份，不经过任何云端服务。
- **模型可读写**：提供 `memory_read` / `memory_write` 两个工具，重要结论在完成工作时顺手沉淀，下次会话自动注入。

### 修改会话：把错误分支从模型依据里删掉

探索过程中总会留下不确定的假设、被证伪的方向和围绕它们的一长串工具过程。它们留在上下文里，后续模型可能继续当作事实引用。这个插件让用户能主动整理模型接下来要依据的上下文，而不只是让聊天记录好看：

- **删除一轮**：整轮移除没有价值的提问、回答和工具过程，聊天正文与右侧轮次导航同步消失。
- **改写并重新提问**：原提问不准确时直接改写重发，而不是在错误问题上不断追加补救。
- **删除或移动整个会话**：从侧栏与磁盘删除，或移到其它工作区。
- **安全边界清晰**：活动轮次先改表面，冷会话再做物理重写；重写带证据校验、崩溃恢复与投影缓存重建，fork 会话只做表面整理。删除只影响会话记录与后续模型上下文，**不撤销当时已发生的文件修改等外部副作用**。

用户消息上的操作按钮依赖同版本的「原生用户操作」补丁 bundle：它是本地私有的原生 Chat 兼容层，不随仓库与 npm 包发布，源码与构建说明保留在本机。

## 安装

推荐用 DSH 自己的插件管理器（会做版本要求检查、写 profile 的 bundle 列表、支持卸载）：

```
让 DSH 执行：plugin_manager install_bundle，target 填 dsh-lightweight-context@0.3.1
或直接在 Web 界面的 Plugins 页面搜索安装。
```

另外两个同理：`dsh-workbuddy-shared-memory@0.1.1`、`dsh-session-editor@0.3.7`。手动安装等价于在 profile 目录里装依赖并把包名加进 `dsh.profile.bundles`：

```bash
cd ~/.dsh/profiles/desktop
pnpm add dsh-lightweight-context
```

装完**新开一个会话**再生效——已打开的会话不会追溯改变插件修订。带 Host 半的插件（`共享WorkBuddy记忆`、`修改会话`）还需要重启 DSH 才会加载。

## 版本要求

三个包都声明 `engines.dsh: "^0.2.2-rc.5"`，即在 DSH `0.2.2-rc.5` 上开发验证、允许后续 `0.2.x`；同时都要求 Node `>=24.9.0`。DSH 安装时会读这两个字段（`engines.dsh` 缺失时回退到 `peerDependencies` 里的 `@deepseek-ai/*` 范围），不满足会拒绝安装。跨小版本升级前请先跑各自的验证（见下）。

## 开发与验证

三个包互相独立，各自安装、各自验证，没有 workspace 联动：

```bash
# 上下文（TypeScript + tsup，产物在 产物/）
cd 上下文
npm install
npm run check           # tsc 严格检查
npm run build           # tsup → 产物/
npm pack --dry-run      # 看发布内容

# 共享WorkBuddy记忆（纯 JS，无构建）
cd "共享WorkBuddy记忆"
npm install
npm run check           # 五个运行时文件逐个 node --check
npm pack --dry-run

# 修改会话（纯 JS，无构建）
cd 修改会话
npm install
npm run check           # 六个运行时模块逐个 node --check
npm test                # 57 项 node:test
npm pack --dry-run
```

`产物/` 是本机构建输出，已加入 `.gitignore`，发布时由 `prepack` 重新生成；从仓库 clone 后做本地 `link:` 安装需要先 `npm run build`。`上下文` 的自动化测试（`测试/`）与 `验收报告.md` 只留在维护者本机，不随仓库和 npm 包发布，所以 clone 后没有 `npm run verify` 可跑，用 `check` + `build` 验证即可。代码约定与不要提交的清单见 [参与开发.md](参与开发.md)，发布步骤见 [发布清单.md](发布清单.md)。

## 仓库结构

```
.
├── 上下文/                  dsh-lightweight-context
│   ├── 入口.ts 客户端.js     Host 插件入口与 Web 客户端补丁
│   ├── 内核/                分层压缩内核（层级、叶子、摘要、数据模型）
│   ├── 配置.ts 保护.ts 钉住.ts 范围.ts 消息.ts
│   ├── 读我.md              该包唯一的说明文档
│   └── 许可与来源.md         第三方许可原文
├── 共享WorkBuddy记忆/       dsh-workbuddy-shared-memory
│   ├── 入口.js 路径.js 记忆文件.js 策略.js 工具.js
│   └── 读我.md 文档/         该包唯一的说明文档与预览图
├── 修改会话/                dsh-session-editor
│   ├── 宿主.js 界面.js       Host 半与 Web 客户端半
│   ├── 会话日志.js 轮次导航.js 操作存储.js 远程.js
│   ├── 测试/                57 项 node:test
│   └── 读我.md              该包唯一的说明文档
├── 参与开发.md               代码约定、验证命令、不要提交的清单
├── 发布清单.md               三个包的发布步骤与版本记录
└── LICENSE                  MIT（英文原文，文件名为生态约定）
```

本地另有 `统计视图/`（把 DSH 实验性 Statistics 面板挂到会话视图）与 `研究/`（调研归档），都不在开源范围内，已被 `.gitignore` 排除。

## 许可

MIT，见 [LICENSE](LICENSE)。`上下文` 与 `共享WorkBuddy记忆` 分别改编或互操作于第三方作品：`dsh-lightweight-context` 的上游带一条**附加署名条款**，要求在终端用户可见的产品里显著说明使用了 billion-context 并附链接，原文见 [上下文/许可与来源.md](上下文/许可与来源.md)；`共享WorkBuddy记忆` 只遵循对方已落盘的文件约定，不含其源代码或资源。

本项目与 DeepSeek、腾讯均无隶属关系，非官方项目。
