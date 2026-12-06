# dsh-plugins

[DeepSeek Harness](https://github.com/deepseek-ai)（DSH）插件，现在开源出来。都按 DSH 的 bundle 约定打包（`package.json` 里的 `dsh.bundle.patch` + `cordis.patch.yml`），装进 profile 就能用，不启动后台进程、不监听端口。

| 目录                               | npm 包                         | 作用                                              | 验证               |
| -------------------------------- | ----------------------------- | ----------------------------------------------- | ---------------- |
| [`上下文`](上下文)                     | `dsh-lightweight-context`     | 模型驱动的分层上下文管理：较早历史折叠为摘要，原文仍留在会话日志里，可检索恢复         | 47 项 `node:test` |
| [`共享WorkBuddy记忆`](共享WorkBuddy记忆) | `dsh-workbuddy-shared-memory` | 让 DSH 与 WorkBuddy 桌面应用读写同一份记忆文件，两边共享一套用户级与项目级记忆 | 无自动化测试，靠真机联调     |
| [`修改会话`](修改会话)                   | `dsh-session-editor`          | 在会话界面上删除某一轮、改写某一轮并立即重新提问、删除整个会话或把它移到其它工作区       | 无自动化测试，靠真机操作     |

## 安装

推荐用 DSH 自己的插件管理器（会做版本要求检查、写 profile 的 bundle 列表、支持卸载）：

```
让 DSH 执行：plugin_manager install_bundle，target 填 dsh-lightweight-context@0.3.1
或直接在 Web 界面的 Plugins 页面搜索安装。
```

另外两个同理：`dsh-workbuddy-shared-memory@0.1.1`、`dsh-session-editor@0.1.0`。手动安装也可以，等价于在 profile 目录里装依赖并把包名加进 `dsh.profile.bundles`：

```bash
cd ~/.dsh/profiles/desktop
pnpm add dsh-lightweight-context
```

装完**新开一个会话**再生效——已打开的会话不会追溯改变插件修订。带 Host 半的插件（`共享WorkBuddy记忆`、`修改会话`）还需要重启 DSH 才会加载。

## 版本要求

三个包都声明 `engines.dsh: "^0.2.2-rc.5"`，即在 DSH `0.2.2-rc.5` 上开发验证、允许后续 `0.2.x`；同时都要求 Node `>=24.9.0`（`engines.node`）。DSH 安装时会读这两个字段（`engines.dsh` 缺失时回退到 `peerDependencies` 里的 `@deepseek-ai/*` 范围），不满足会拒绝安装。跨小版本升级前请先跑各自的验证（见下）。

## 开发

三个包互相独立，各自安装、各自验证，没有 workspace 联动：

```bash
# 上下文（TypeScript + tsup，产物在 产物/）
cd 上下文
npm install
npm run verify          # check + build + test，47 项
npm pack --dry-run      # 看发布内容

# 共享WorkBuddy记忆（纯 JS，无构建）
cd "共享WorkBuddy记忆"
npm install
npm run check           # 五个运行时文件逐个 node --check
npm pack --dry-run

# 修改会话（纯 JS，无构建、无依赖）
cd 修改会话
npm run check           # 宿主.js + 界面.js 语法自检
npm pack --dry-run
```

`产物/` 是本机构建输出，已加入 `.gitignore`，发布时由 `prepack` 重新生成；从仓库 clone 后做本地 `link:` 安装需要先 `npm run build`。

源码文件与项目自有标识符用中文，npm / DSH / 模型协议要求的位置用英文——这是三个包共同的约定，改动时请保持。每个包只有一份说明文档 `读我.md`，不再有 `README.md`、`说明.md` 或英文版本；DSH 插件卡片上的标题与描述直接回退到 `package.json` 的 `name` 与中文 `description`（DSH 只从导出的 locale JSON 读 `meta.title`，本项目不提供 locale）。

## 仓库结构

```
.
├── 上下文/                  dsh-lightweight-context
│   ├── 入口.ts 客户端.js     Host 插件入口与 Web 客户端补丁
│   ├── 内核/                分层压缩内核（层级、叶子、摘要、数据模型）
│   ├── 配置.ts 保护.ts 钉住.ts 范围.ts 消息.ts
│   ├── 测试/                47 项 node:test
│   ├── 读我.md              该包唯一的说明文档
│   └── 许可与来源.md         第三方许可原文
├── 共享WorkBuddy记忆/       dsh-workbuddy-shared-memory
│   ├── 入口.js 路径.js 记忆文件.js 策略.js 工具.js
│   └── 读我.md 文档/         该包唯一的说明文档与预览图
├── 修改会话/                dsh-session-editor
│   ├── 宿主.js 界面.js       Host 半与 Web 客户端半
│   └── 读我.md              该包唯一的说明文档
├── 参与开发.md               代码约定、验证命令、不要提交的清单
├── 发布清单.md               三个包的发布步骤与版本记录
└── LICENSE                  MIT（英文原文，文件名为生态约定）
```

本地另有 `统计视图/`（把 DSH 实验性 Statistics 面板挂到会话视图）与 `研究/`（调研归档），都不在开源范围内，已被 `.gitignore` 排除。

## 许可

MIT，见 [LICENSE](LICENSE)。`上下文` 与 `共享WorkBuddy记忆` 分别改编或互操作于第三方作品：`dsh-lightweight-context` 的上游带一条**附加署名条款**，要求在终端用户可见的产品里显著说明使用了 billion-context 并附链接，原文见 [上下文/许可与来源.md](上下文/许可与来源.md)；`共享WorkBuddy记忆` 只遵循对方已落盘的文件约定，不含其源代码或资源。

本项目与 DeepSeek、腾讯均无隶属关系，非官方项目。
