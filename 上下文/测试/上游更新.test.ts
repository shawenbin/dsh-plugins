import 断言 from "node:assert/strict";
import { readFile as 读取文件 } from "node:fs/promises";
import { test as 测试 } from "node:test";

import {
  type 上游映射,
  分类变更,
  分类变更清单,
  提取新增行,
  生成中文报告,
  生成保护结论,
  获取比较变更,
  匹配路径,
  解析目标,
  解析命令行,
  统计分类,
  验证目标引用,
  验证稳定版本,
} from "../技能/上游更新/比较上游.mjs";

const 基线提交 = "5d7dbbd3c5fee9cc755091cbe9e539e42724e764";
const 目标提交 = "a".repeat(40);
const 测试映射: 上游映射 = {
  映射: [
    { 上游: "kernel/src/state.ts", 分类: "direct", 本地: ["内核/数据模型.ts"], 说明: "逐项审阅状态。" },
    { 上游: "kernel/src/compress.ts", 分类: "semantic", 本地: ["内核/压缩内核.ts"], 说明: "按本地语义移植。" },
    { 上游: "kernel/DESIGN.md", 分类: "reference", 本地: [], 说明: "只读参考。" },
    { 上游: "src/agent/**", 分类: "forbidden", 原因: "其他 agent 不得回流。" },
  ],
};
const 基线 = {
  upstream: "ranxianglei/billion-context",
  version: "0.1.218",
  commit: 基线提交,
  DSH: "0.2.2-rc.5",
};
const 目标 = { 版本: "0.1.219", 提交: 目标提交, 来源: "npm latest" };

function 构造分类清单() {
  return 分类变更清单([
    { filename: "kernel/src/state.ts", status: "modified", additions: 2, deletions: 1 },
    { filename: "kernel/src/compress.ts", status: "modified", additions: 8, deletions: 3 },
    { filename: "kernel/DESIGN.md", status: "modified", additions: 1, deletions: 1 },
    { filename: "src/agent/dsh-native.ts", status: "added", additions: 20, deletions: 0 },
    { filename: "kernel/src/new-strategy.ts", status: "added", additions: 10, deletions: 0 },
  ], 测试映射);
}

测试("路径通配符覆盖精确、单层和递归匹配", () => {
  断言.equal(匹配路径("kernel/src/*.ts", "kernel/src/compress.ts"), true);
  断言.equal(匹配路径("kernel/src/*.ts", "kernel/src/nested/compress.ts"), false);
  断言.equal(匹配路径("src/**", "src/agent/dsh-native.ts"), true);
  断言.equal(匹配路径("**/agent/**", "agent/native.ts"), true);
  断言.equal(匹配路径("**/agent/**", "src/agent/native.ts"), true);
});

测试("五类分类完整且统计正确", () => {
  const 清单 = 构造分类清单();
  断言.deepEqual(清单.map((项目) => 项目.分类), ["direct", "semantic", "reference", "forbidden", "unmapped"]);
  断言.deepEqual(统计分类(清单), { direct: 1, semantic: 1, reference: 1, forbidden: 1, unmapped: 1 });
  断言.deepEqual(清单[0]!.本地, ["内核/数据模型.ts"]);
  断言.match(清单[4]!.原因 ?? "", /未映射保护/);
  断言.equal(生成保护结论(清单).通过, false);
});

测试("禁止回流优先于宽松 direct 映射", () => {
  const 宽松映射: 上游映射 = { 映射: [{ 上游: "**", 分类: "direct", 本地: ["内核/压缩内核.ts"] }] };
  const 危险路径们 = [
    "src/agent/runtime.ts",
    "src/proxy/server.ts",
    "src/mitm/server.ts",
    "scripts/launcher.ts",
    "src/fetch-intercept.ts",
    "src/ws-intercept.ts",
    "scripts/self-update.ts",
  ];
  for (const 路径 of 危险路径们) {
    const 结果 = 分类变更({ filename: 路径 }, 宽松映射);
    断言.equal(结果.分类, "forbidden", 路径);
    断言.equal(结果.本地.length, 0, "禁止项不得携带可写目标");
  }
});

测试("已映射源码的新增补丁也不能偷运拦截或自更新", () => {
  const 危险补丁 = [
    "@@ -1 +1,4 @@",
    "+globalThis.fetch = wrappedFetch;",
    "+const 连接 = new WebSocket(\"wss://example.invalid\");",
    "+await 执行(\"npm install billion-context\");",
  ].join("\n");
  const 结果 = 分类变更({ filename: "kernel/src/compress.ts", patch: 危险补丁 }, 测试映射);
  断言.equal(结果.分类, "forbidden");
  断言.match(结果.原因 ?? "", /fetch 拦截/);
  断言.match(结果.原因 ?? "", /WebSocket\/WS 拦截/);
  断言.match(结果.原因 ?? "", /自更新/);

  const 删除危险代码 = 分类变更({
    filename: "kernel/src/compress.ts",
    patch: "-globalThis.fetch = oldFetch;\n+const 普通压缩 = true;",
  }, 测试映射);
  断言.equal(删除危险代码.分类, "semantic", "删除行不应触发新增回流检查");
  断言.equal(提取新增行("+++ b/file.ts\n+新增\n-删除"), "新增");
});

测试("重命名后的未映射路径会触发保护", () => {
  const 结果 = 分类变更({
    filename: "kernel/src/new-compress.ts",
    previous_filename: "kernel/src/compress.ts",
    status: "renamed",
  }, 测试映射);
  断言.equal(结果.分类, "unmapped");
  断言.match(结果.原因 ?? "", /new-compress\.ts/);
  断言.equal(生成保护结论([结果]).未映射, 1);
});

测试("中文报告包含基线、目标、分类、阻断与 dry-run 约束", () => {
  const 清单 = 构造分类清单();
  const 原始快照 = JSON.stringify(清单);
  const 选项 = { 基线, 目标, 分类清单: 清单, 试运行: true };
  const 报告 = 生成中文报告(选项);
  断言.equal(报告, 生成中文报告(选项), "报告纯函数必须具有确定性");
  断言.equal(JSON.stringify(清单), 原始快照, "报告不得修改分类输入");
  断言.match(报告, /# 上游更新比较报告/);
  断言.match(报告, /0\.1\.218/);
  断言.match(报告, /0\.1\.219/);
  断言.match(报告, /0\.2\.2-rc\.5/);
  断言.match(报告, /\| direct \| 1 \|/);
  断言.match(报告, /\| forbidden \| 1 \|/);
  断言.match(报告, /\| unmapped \| 1 \|/);
  断言.match(报告, /内核\/压缩内核\.ts/);
  断言.match(报告, /未映射保护/);
  断言.match(报告, /禁止修改源码/);
  断言.match(报告, /dry-run/);
  断言.match(报告, /不会自动更新基线/);
});

测试("默认解析 npm latest，稳定版本检查拒绝 master 和预发布", async () => {
  断言.equal(验证稳定版本("v0.1.219"), "0.1.219");
  断言.throws(() => 验证稳定版本("0.2.0-rc.1"), /稳定的三段式版本/);
  断言.throws(() => 验证目标引用("master"), /拒绝预发布或分支/);
  断言.deepEqual(解析命令行(["--dry-run", "--target", "v0.1.219"]), {
    试运行: true,
    帮助: false,
    目标引用: "v0.1.219",
  });

  const 地址们: string[] = [];
  const 模拟请求 = async (地址: string) => {
    地址们.push(地址);
    if (地址.startsWith("https://registry.npmjs.org/")) {
      return { ok: true, status: 200, statusText: "OK", json: async () => ({ version: "0.1.219", gitHead: 目标提交 }) };
    }
    return { ok: true, status: 200, statusText: "OK", json: async () => ({ sha: 目标提交 }) };
  };
  const 解析结果 = await 解析目标({ fetch实现: 模拟请求 });
  断言.equal(解析结果.版本, "0.1.219");
  断言.equal(解析结果.提交, 目标提交);
  断言.equal(解析结果.来源, "npm latest");
  断言.equal(地址们.some((地址) => 地址.includes("master")), false);
});

测试("网络错误清楚失败并声明未写入", async () => {
  const 断网请求 = async () => {
    throw new Error("连接中断");
  };
  await 断言.rejects(
    获取比较变更({ 基线提交, 目标提交, fetch实现: 断网请求 }),
    /网络请求失败[\s\S]*连接中断[\s\S]*未写入源码、报告或基线/,
  );
});

测试("实际基线、压缩映射与技能 frontmatter 符合维护约定", async () => {
  const 实际基线 = JSON.parse(await 读取文件(new URL("../上游基线.json", import.meta.url), "utf8"));
  断言.equal(实际基线.version, "0.1.218");
  断言.equal(实际基线.commit, 基线提交);
  断言.equal(实际基线.DSH, "0.2.2-rc.5");

  const 实际映射 = JSON.parse(await 读取文件(new URL("../上游映射.json", import.meta.url), "utf8"));
  const 压缩分类 = 分类变更({ filename: "kernel/src/compress.ts" }, 实际映射);
  断言.equal(压缩分类.分类, "semantic");
  断言.equal(压缩分类.本地.includes("内核/压缩内核.ts"), true);
  断言.equal(压缩分类.本地.every((路径: string) => 路径.startsWith("内核/") && /[\u3400-\u9fff]/.test(路径)), true);

  const 技能文本 = await 读取文件(new URL("../技能/上游更新/SKILL.md", import.meta.url), "utf8");
  断言.match(技能文本, /^---\nname: upstream-update\n/);
  断言.match(技能文本, /^disable-model-invocation: true$/m);
  断言.match(技能文本, /^user-invocable: true$/m);
  断言.match(技能文本, /^# 上游更新$/m);
});
