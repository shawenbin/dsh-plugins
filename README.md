# dsh-plugins

两个自用的 [DeepSeek Harness](https://github.com/deepseek-ai)（DSH）插件，现在开源出来。都按 DSH 的 bundle 约定打包（`package.json` 里的 `dsh.bundle.patch` + `cordis.patch.yml`），装进 profile 就能用，不启动后台进程、不监听端口、不读模型凭据。

| 目录 | npm 包 | 作用 | 状态 |
|---|---|---|---|
| [`上下文`](上下文) | `dsh-lightweightcontext` | 模型驱动的分层上下文管理：较早历史折叠为摘要，原文仍留在会话日志里，可检索恢复 | 28 项 `node:test` 通过 |
| [`共享WorkBuddy记忆`](WorkBuddy%20共享记忆) | `dsh-workbuddy-shared-memory` | 让 DSH 与 WorkBuddy 桌面应用读写同一份记忆文件，两边共享一套用户级与项目级记忆 | 无自动化测试，靠真机联调 |

## 安装

推荐用 DSH 自己的插件管理器（会做版本要求检查、写 profile 的 bundle 列表、支持卸载）：

```
让 DSH 执行：plugin_manager install_bundle，target 填 dsh-lightweightcontext@0.1.0
或直接在 Web 界面的 Plugins 页面搜索安装。
```

`dsh-workbuddy-shared-memory` 同理。手动安装也可以，等价于在 profile 目录里装依赖并把包名加进 `dsh.profile.bundles`：

```bash
cd ~/.dsh/profiles/desktop
pnpm add dsh-lightweightcontext
```

装完**新开一个会话**再生效——已打开的会话不会追溯改变插件修订。

## 版本要求

两个包都声明 `engines.dsh: "^0.2.2-rc.5"`，即在 DSH `0.2.2-rc.5` 上开发验证、允许后续 `0.2.x`。DSH 安装时会读这个字段（没有时回退到 `peerDependencies` 里的 `@deepseek-ai/*` 范围），不满足会拒绝安装。跨小版本升级前请先跑各自的验证（见下）。

## 开发

两个包互相独立，各自安装、各自验证，没有 workspace 联动：

```bash
# 上下文（TypeScript + tsup，产物在 产物/）
cd 上下文
npm install
npm run verify          # check + build + test，28 项
npm pack --dry-run      # 看发布内容

# 共享WorkBuddy记忆（纯 JS，无构建）
cd "共享WorkBuddy记忆"
npm install
node --check 入口.js    # 语法自检
npm pack --dry-run
```

`产物/` 是本机构建输出，已加入 `.gitignore`，发布时由 `prepack` 重新生成；从仓库 clone 后做本地 `link:` 安装需要先 `npm run build`。

源码文件与项目自有标识符用中文，npm / DSH / 模型协议要求的位置用英文——这是两个包共同的约定，改动时请保持。每个包只有一份说明文档 `读我.md`，不再有 `README.md`、`说明.md` 或英文版本；DSH 插件卡片上的标题与描述直接回退到 `package.json` 的 `name` 与中文 `description`（DSH 只从导出的 locale JSON 读 `meta.title`，本项目不提供 locale）。

## 仓库结构

```
.
├── 上下文/                  dsh-lightweightcontext
│   ├── 入口.ts 客户端.js     Host 插件入口与 Web 客户端补丁
│   ├── 内核/                分层压缩内核（层级、叶子、摘要、数据模型）
│   ├── 测试/                28 项 node:test
│   ├── 技能/上游更新/        显式调用的维护技能（不后台自更新）
│   ├── 读我.md              该包唯一的说明文档
│   └── 许可与来源.md         第三方许可原文
├── 共享WorkBuddy记忆/       dsh-workbuddy-shared-memory
│   ├── 入口.js 路径.js 记忆文件.js 策略.js 工具.js
│   ├── 读我.md 文档/         该包唯一的说明文档与预览图
│   └── 设计方案.md           设计记录（含被替换掉的本地路径）
├── 研究/                     其他 Agent 方案的调研归档（结论未采纳，仅作背景）
├── THIRD-PARTY-NOTICES.md   第三方出处、署名条款与商标说明
└── LICENSE                  MIT
```

## 许可

MIT，见 [LICENSE](LICENSE)。两个插件都改编或互操作于第三方作品，分发前请读 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)——尤其 `dsh-lightweightcontext` 的上游带一条**附加署名条款**，要求在终端用户可见的产品里显著说明使用了 billion-context 并附链接。

本项目与 DeepSeek、腾讯均无隶属关系，非官方项目。