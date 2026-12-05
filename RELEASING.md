# 发布清单

三个包互相独立，各自发布、各自升版本。命令都在包目录里执行。

## 0. 一次性准备

- npm 账号：确认邮箱已验证（本机凭据在 `D:\工作区\NPM\密钥.txt`，不要提交）。包名可用性：
  - `dsh-lightweight-context` — 本项目（0.3.1 起；旧名 `dsh-lightweightcontext` 已弃用，别再发布）
  - `dsh-workbuddy-shared-memory` — 本项目（注意 `dsh-workbuddy-memory` 已被他人占用，别发错）
  - `dsh-session-editor` — 本项目
- GitHub：仓库 `shawenbin/dsh-plugins`（三个目录作为子目录提交）。
- 本机 git：`winget install Git.Git`，安装后新开 shell 才能用 `git`。

## 1. 发布前自检

```bash
# 上下文
cd 上下文
npm run verify            # 47 项测试必须全绿
npm publish --dry-run     # 看 tarball 内容与体积（prepack 会自动 build）

# 共享WorkBuddy记忆
cd "共享WorkBuddy记忆"
npm run check
npm publish --dry-run

# 修改会话
cd 修改会话
npm run check
npm publish --dry-run
```

检查点：tarball 里应有 `读我.md`、`LICENSE`、`cordis.patch.yml`、图标；**不应**出现 `node_modules`、`.workbuddy`、`_probe`、本机路径、`.env`。三个包都不导出 locale，插件卡片标题会显示 `package.json` 的 `name`，描述取其中的中文 `description`。

## 2. 发布到 npm

```bash
cd 上下文 && npm publish
cd "共享WorkBuddy记忆" && npm publish
cd 修改会话 && npm publish
```

三个包都带 `publishConfig.access: public`，非 scoped 包其实不需要 `--access`。发布后检查包名、描述与许可证；说明文档是 `读我.md`，npm 只把约定名 `README.md` 渲染到包页面，所以 npmjs.com 上不会显示正文（GitHub 仓库页正常）。

> `上下文` 的 tarball 约 640 kB，其中 2.5 MB 是 sourcemap（解包后 3.6 MB）。若要瘦身，在 `构建配置.ts` 里关掉 `sourcemap`。

## 3. 推到 GitHub

```bash
cd dsh-plugins    # 你的克隆目录
git add -A
git commit -m "上下文包改名 dsh-lightweight-context 并发布 0.3.1"
git push origin main
```

`产物/`、`node_modules/`、`.workbuddy/`、`统计视图/`、`研究/`、`修改会话/_probe/` 已被 `.gitignore` 排除，提交前用 `git status` 确认没有本机记忆数据混进去。

## 4. 打 tag

```bash
git tag -a 上下文-v0.3.1 -m "dsh-lightweight-context 0.3.1（包名从 dsh-lightweightcontext 改名）"
git tag -a 共享记忆-v0.1.1 -m "dsh-workbuddy-shared-memory 0.1.1"
git tag -a 对话编辑-v0.1.0 -m "dsh-session-editor 0.1.0"
git push origin --tags
```

## 5. CI 生效

push 后 `.github/workflows/ci.yml` 自动跑三个 job：

- `上下文`：`npm install` → `npm run verify` → `npm pack --dry-run`
- `共享WorkBuddy记忆`：`npm install` → 五个文件逐个 `node --check` + 入口 import 冒烟 → `npm pack --dry-run`
- `修改会话`：`node --check` 两半 + 两半 import 冒烟 → `npm pack --dry-run`

首次运行需要 Actions 权限（仓库 Settings → Actions → General 允许 GitHub Actions）。

## 6. 发布后验证

- 新开一个 DSH 会话，让 Agent `plugin_manager install_bundle` target 填 `dsh-workbuddy-shared-memory@0.1.1`，确认安装成功、`memory_read target=status` 能读到两层路径。
- 重启 DSH 后检查 `修改会话` 的按钮与右键菜单是否出现。
- README 里的安装命令与 npm 实际包名/版本一致。

## 7. 后续升版

- 改 `package.json` 的 `version`（三个包独立），重新走第 1–4 步。
- 依赖了新版本 DSH 的内部 API 时，同步改 `engines.dsh` 并在 README「版本要求」里更新。
- 本机已把 profile 的依赖改成 `link:` 本地目录，所以日常改动不用重发 npm；只有对外发布才需要。
