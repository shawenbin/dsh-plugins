# 参与开发

## 提交前

改动哪个包，就在哪个包目录里跑完验证：

```bash
cd 上下文 && npm run verify
cd "WorkBuddy 共享记忆" && node --check 入口.js && node --check 工具.js
```

`上下文` 的 `verify` = `check`（tsc 严格）+ `build`（tsup）+ `test`（node:test）。提交前必须全绿；新增行为请补测试，测试文件放在 `测试/`，命名 `*.test.ts`。

## 代码约定

- 源码文件、目录、类、函数、变量用中文命名；只在 npm、DSH、模型协议要求的位置用英文（工具名、配置键、XML 标记、字段名）。
- 说明文档每个包只有一份 `读我.md`（中文）。不要新增 `README.md`、`说明.md` 或英文副本；也不提供 locale JSON——插件卡片标题/描述直接取 `package.json` 的 `name` 与 `description`。
- 没有 `src/` 目录，源码就在包根目录和语义子目录里。
- 不引入后台服务、端口监听、网络拦截或对 `globalThis.fetch` 的改写：`上下文` 的全部能力必须落在 DSH 原生 surface 上。
- 新增依赖前先想清楚它是 `peerDependency`（由 DSH 宿主提供）还是 `devDependency`（只用于构建测试）。不要把 `@deepseek-ai/*` 放进 `dependencies`，否则会在 profile 里装出与宿主重复的副本。

## 提交信息

一句话说清改了什么、为什么。涉及契约变化（配置键、工具名、注入标记、路径布局）时在正文里写明迁移方式。

## 兼容性

`engines.dsh` 是承诺边界。改动若依赖新版本 DSH 的内部 API，请同时提升该范围，并在 README 的「版本要求」里更新说明。