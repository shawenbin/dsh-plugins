# 第三方声明与出处

本仓库的三个插件中，`上下文` 改编自一个上游上下文内核，`共享WorkBuddy记忆` 与一个桌面 Agent 的记忆文件格式互操作，`修改会话` 完全原创。为满足第三方许可与署名要求，特此集中说明。完整许可原文见 [`上下文/许可与来源.md`](上下文/许可与来源.md)。

## 1. billion-context / acp-kernel（`dsh-lightweight-context` 的上游）

- 来源：<https://github.com/ranxianglei/billion-context>，内核目录 <https://github.com/ranxianglei/billion-context/tree/master/kernel>
- 版权：Copyright (c) 2026 ranxianglei
- 许可：MIT（全文已收录于 [`上下文/许可与来源.md`](上下文/许可与来源.md)）
- 我们做了什么：把它的分层压缩思路（叶子 → 摘要 → 再蒸馏、原文可检索恢复）重写为 DSH 原生插件，去掉了代理进程、独立会话库、其他 Agent 接入与网络拦截，改用 DSH 的 Session log、surface replacement、Session Projection 与 TokenMeter。
- **上游附加署名条款**：任何终端用户可见的产品在使用其内核时，须显著说明使用了 billion-context 并附仓库链接。本插件在 `package.json` 的 `description` 与 [`上下文/读我.md`](上下文/读我.md) 首段都标注了来源与链接（本项目不提供 locale，DSH 插件卡片直接显示该 `description`）。**分发衍生作品时请保留该署名。**

## 2. @deepseek-ai/dsh-compaction-basic（DSH 官方压缩插件）

- 版权：Copyright (c) 2026 DeepSeek
- 许可：MIT（全文已收录于 [`上下文/许可与来源.md`](上下文/许可与来源.md)）
- 我们做了什么：`dsh-lightweight-context` 与它共用 `compaction/start → summary → surface replace → end` 事务和块谱系，因此需要与它的实现对语义。它作为 `peerDependency` 由 DSH 宿主提供，本仓库不分发其代码。

## 3. WorkBuddy（腾讯）——仅文件格式互操作，无代码或文案复制

`dsh-workbuddy-shared-memory` 的目标是让 DSH 与 WorkBuddy 桌面应用读写**同一份**记忆文件，因此必须遵循对方已经落盘的事实性约定：

- 文件位置：`~/.workbuddy/user-<uid>-<entId|personal>/MEMORY.md`、`<项目根>/.workbuddy/memory/MEMORY.md`、`<项目根>/.workbuddy/memory/YYYY-MM-DD.md`
- 注入标记：`<user_memory>`、`<working_memory_content>`
- 注入上限：4,000 / 10,000 UTF-16 字符；截断时按码元回退，不切碎代理对

以上属于互操作所必需的事实性约定，不受版权保护。我们**没有**在仓库中复制、分发 WorkBuddy 的任何源代码、资源文件或界面文案；发给模型的策略提示词是本项目自行撰写的同义说明（见 `策略.js`）。

- WorkBuddy 是腾讯公司的产品。本项目与腾讯公司无任何关联，未获其授权、赞助或背书，也不代表其立场。
- 如果你是该产品的权利人并认为本仓库有不妥之处，请开 issue 说明，我们会立即调整或移除相关部分。

## 4. 商标

DSH、DeepSeek Harness、DeepSeek 归 DeepSeek 所有；WorkBuddy 归腾讯所有；文中出现的其他产品名归各自权利人所有，仅用于说明兼容对象。本项目名称 `dsh-plugins` 及各 npm 包名不代表任何官方身份。