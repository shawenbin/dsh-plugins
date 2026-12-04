---
name: upstream-update
description: 上游更新：仅在用户显式调用时，跟踪 ranxianglei/billion-context 的稳定 tag 或 npm latest，依据本地基线与映射生成中文变更报告，经用户确认后再人工移植压缩策略。
disable-model-invocation: true
user-invocable: true
---

# 上游更新

这是只能由用户显式调用的维护技能。不得因普通编码、会话启动或模型自行判断而触发，也不得把它变成后台自更新。

## 不可突破的边界

- 上游仅为 `ranxianglei/billion-context`。默认目标是 npm `billion-context` 的 `latest` 稳定版，也可使用用户给出的稳定 tag 或提交；绝不默认使用 `master`、`main` 或任意开发分支，网络失败时也不得回退到分支。
- 必须先检查环境、取得基线到目标的变更、分类并向用户提交中文报告。**未报告且未获得用户明确确认前，不得修改源码、映射或基线。**
- 不自动 `push`，不自动提交，不自动安装或升级依赖，不修改 `package.json`，不执行上游安装脚本。
- 不假设 Git、网络或令牌可用。本流程只需要 Node.js 20+ 的全局 `fetch` 与 HTTPS API，不要求 Git；只有用户另行要求 Git 操作并先确认 `git --version` 可用时，才可使用 Git。
- 禁止引入其他 agent/subagent、代理、MITM、launcher、fetch/WebSocket 拦截、自更新及其配置。危险路径和新增补丁都必须阻断，不能借 `direct` 或 `semantic` 映射绕过。
- 比较器只读基线、映射和上游元数据；除用户显式指定的报告文件外不写文件，绝不写源码或自动更新基线。

## 本地资源

- `上游基线.json`：当前版本、提交与 DSH 兼容基线。
- `上游映射.json`：上游路径到本地中文文件的 `direct`、`semantic`、`reference`、`forbidden` 规则；未命中即为 `unmapped`。
- `技能/上游更新/比较上游.mjs`：无依赖 Node ESM 比较器，不调用 Git，不移植代码。

## 执行流程

1. **检查环境。** 确认当前目录是项目根目录，检查 Node.js 为 20 或更高版本、全局 `fetch` 存在，并确认基线和映射可读。比较器会实际检查 GitHub API 与 npm registry；失败时清楚报告并停止。`GITHUB_TOKEN` 仅作可选 API 认证，不得输出令牌。
2. **只做 dry-run 比较。** 从项目根目录运行：

   ```sh
   node 技能/上游更新/比较上游.mjs --dry-run
   ```

   用户给出稳定 tag 或提交时才增加 `--target`，例如 `--target v0.1.219` 或 `--target <完整提交>`。不得擅自选择分支。需要保存报告时，先向用户展示结果；只有用户明确给出 `.md` 或 `.txt` 输出路径且不要求 dry-run 后，才可使用 `--output`。
3. **审阅完整清单。** 对照 `上游基线.json` 的 `version`、`commit`、`DSH`，核验目标确为稳定版或用户提交，并审阅分类统计、每个文件状态、目标本地路径及阻断原因。
4. **先报告并等待确认。** 报告基线、目标、五类数量、拟审阅的本地文件、所有 `forbidden`/`unmapped` 项和 DSH 兼容风险。只要存在 `forbidden` 或 `unmapped`，就停止移植；不得通过随意新增宽松映射来消除阻断。报告不等于合入授权。
5. **确认后才人工修改。** `direct` 仍须逐项核对，`semantic` 必须按本地中文数据模型重新实现，`reference` 只供阅读。保持本地 DSH `0.2.2-rc.5` 协议，运行已有测试验证，不安装新依赖。
6. **单独确认基线。** 测试通过也不自动推进基线。只有用户再次明确要求时，才可人工把基线更新为已验证的稳定版本和完整提交。任何推送、安装或提交仍需另行明确授权。
