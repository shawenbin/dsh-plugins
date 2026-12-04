import { readFile as 读取文件, writeFile as 写入文件 } from "node:fs/promises";
import { extname as 取扩展名, resolve as 解析绝对路径 } from "node:path";
import { fileURLToPath as URL转路径, pathToFileURL as 路径转URL } from "node:url";

export const 分类顺序 = Object.freeze(["direct", "semantic", "reference", "forbidden", "unmapped"]);

const 内置禁止规则 = Object.freeze([
  { 上游: ".agents/**", 原因: "其他 agent 配置" },
  { 上游: "src/agent/**", 原因: "其他 agent 适配层" },
  { 上游: "src/agents/**", 原因: "其他 agent 适配层" },
  { 上游: "pi-subagents/**", 原因: "subagent 实现" },
  { 上游: "hermes-plugin/**", 原因: "外部 agent 插件" },
  { 上游: "**/*agent*", 原因: "其他 agent 或 subagent" },
  { 上游: "**/*agent*/**", 原因: "其他 agent 或 subagent 目录" },
  { 上游: "**/*proxy*", 原因: "代理或 MITM" },
  { 上游: "**/*proxy*/**", 原因: "代理或 MITM 目录" },
  { 上游: "**/*mitm*", 原因: "MITM" },
  { 上游: "**/*mitm*/**", 原因: "MITM 目录" },
  { 上游: "**/*launcher*", 原因: "launcher" },
  { 上游: "**/*launcher*/**", 原因: "launcher 目录" },
  { 上游: "**/*fetch*intercept*", 原因: "fetch 拦截" },
  { 上游: "**/*intercept*fetch*", 原因: "fetch 拦截" },
  { 上游: "**/*fetch*intercept*/**", 原因: "fetch 拦截目录" },
  { 上游: "**/*websocket*", 原因: "WebSocket 拦截" },
  { 上游: "**/*websocket*/**", 原因: "WebSocket 拦截目录" },
  { 上游: "**/*ws*intercept*", 原因: "WS 拦截" },
  { 上游: "**/*intercept*ws*", 原因: "WS 拦截" },
  { 上游: "**/*auto-update*", 原因: "自更新" },
  { 上游: "**/*auto-update*/**", 原因: "自更新目录" },
  { 上游: "**/*self-update*", 原因: "自更新" },
  { 上游: "**/*self-update*/**", 原因: "自更新目录" },
  { 上游: "**/*updater*", 原因: "自更新器" },
  { 上游: "**/*updater*/**", 原因: "自更新器目录" },
  { 上游: "auto-update-policy.json", 原因: "自更新策略" },
]);

const 禁止内容规则 = Object.freeze([
  {
    名称: "其他 agent/subagent",
    正则: /(?:\b(?:subagents?|agents?|claude|codex|opencode)\b|pi-coding-agent)/i,
  },
  { 名称: "代理或 MITM", 正则: /(?:\b(?:proxy|mitm)\b|node-forge|http-proxy)/i },
  { 名称: "launcher", 正则: /\blauncher\b/i },
  {
    名称: "fetch 拦截",
    正则: /(?:(?:globalThis|global|window|self)\s*\.\s*fetch\s*=|fetch\s*=\s*(?:async|function|\()|(?:intercept|wrap|patch)\w*\s*\(\s*fetch\b)/i,
  },
  {
    名称: "WebSocket/WS 拦截",
    正则: /(?:\bWebSocket\b|\bws\b\s*=\s*|(?:intercept|wrap|patch)\w*\s*\(\s*ws\b)/i,
  },
  {
    名称: "自更新",
    正则: /(?:(?:auto|self)[-_]?update|\bupdater\b|npm\s+(?:install|update)\s+(?:-g\s+)?billion-context\b)/i,
  },
]);

const 模块目录 = URL转路径(new URL(".", import.meta.url));
const 项目根目录 = 解析绝对路径(模块目录, "..", "..");
const 默认基线路径 = 解析绝对路径(项目根目录, "上游基线.json");
const 默认映射路径 = 解析绝对路径(项目根目录, "上游映射.json");

/** 把上游路径规范为安全的相对 POSIX 路径。 */
export function 规范化路径(路径) {
  if (typeof 路径 !== "string" || 路径.length === 0 || 路径.includes("\0")) {
    throw new TypeError("上游路径必须是非空且不含 NUL 的字符串。");
  }
  const 规范 = 路径.replaceAll("\\", "/").replace(/^\.\//, "").replace(/\/{2,}/g, "/");
  if (规范.startsWith("/") || /^[A-Za-z]:/.test(规范) || 规范.split("/").includes("..")) {
    throw new TypeError(`不安全的上游路径：${路径}`);
  }
  return 规范;
}

/** 支持 *、**、? 的无依赖路径匹配。 */
export function 匹配路径(模式, 路径) {
  const 规范模式 = 规范化路径(模式);
  const 规范路径 = 规范化路径(路径);
  let 正则 = "^";
  for (let 索引 = 0; 索引 < 规范模式.length; 索引 += 1) {
    const 字符 = 规范模式[索引];
    if (字符 === "*") {
      if (规范模式[索引 + 1] === "*") {
        while (规范模式[索引 + 1] === "*") 索引 += 1;
        if (规范模式[索引 + 1] === "/") {
          正则 += "(?:.*/)?";
          索引 += 1;
        } else {
          正则 += ".*";
        }
      } else {
        正则 += "[^/]*";
      }
    } else if (字符 === "?") {
      正则 += "[^/]";
    } else {
      正则 += 字符.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`${正则}$`).test(规范路径);
}

function 取映射规则(映射) {
  if (!映射 || !Array.isArray(映射.映射)) {
    throw new TypeError("上游映射必须包含“映射”数组。");
  }
  return 映射.映射.map((规则, 索引) => {
    const 分类 = 规则?.分类;
    if (typeof 规则?.上游 !== "string" || !["direct", "semantic", "reference", "forbidden"].includes(分类)) {
      throw new TypeError(`映射第 ${索引 + 1} 项缺少有效“上游”或“分类”。`);
    }
    if (规则.本地 !== undefined && !Array.isArray(规则.本地)) {
      throw new TypeError(`映射第 ${索引 + 1} 项的“本地”必须是路径数组。`);
    }
    return 规则;
  });
}

function 取变更路径(变更) {
  const 原路径 = 变更?.路径 ?? 变更?.filename;
  const 原旧路径 = 变更?.旧路径 ?? 变更?.previous_filename;
  return {
    路径: 规范化路径(原路径),
    旧路径: 原旧路径 ? 规范化路径(原旧路径) : undefined,
  };
}

/** 只提取 unified diff 的新增行，避免把删除的危险代码误判为回流。 */
export function 提取新增行(补丁) {
  if (typeof 补丁 !== "string") return "";
  return 补丁
    .split(/\r?\n/)
    .filter((行) => 行.startsWith("+") && !行.startsWith("+++"))
    .map((行) => 行.slice(1))
    .join("\n");
}

/** 禁止规则始终优先，并检查已映射文件中新增的危险能力。 */
export function 检测禁止回流(变更, 映射 = { 映射: [] }) {
  const { 路径, 旧路径 } = 取变更路径(变更);
  const 路径们 = [...new Set([路径, 旧路径].filter(Boolean))];
  const 映射禁止规则 = 取映射规则(映射).filter((规则) => 规则.分类 === "forbidden");
  const 原因们 = [];
  for (const 规则 of [...内置禁止规则, ...映射禁止规则]) {
    for (const 单项路径 of 路径们) {
      if (匹配路径(规则.上游, 单项路径)) {
        原因们.push(`禁止路径「${规则.上游}」：${规则.原因}`);
      }
    }
  }
  const 新增内容 = 提取新增行(变更?.补丁 ?? 变更?.patch);
  for (const 规则 of 禁止内容规则) {
    if (规则.正则.test(新增内容)) 原因们.push(`新增补丁包含${规则.名称}`);
  }
  return [...new Set(原因们)];
}

function 规则具体度(规则) {
  return 规则.上游.replace(/[*?]/g, "").length;
}

/** 非禁止映射采用最具体规则；同具体度但分类不同会形成保护性冲突。 */
export function 选择映射(路径, 映射) {
  const 候选 = 取映射规则(映射)
    .filter((规则) => 规则.分类 !== "forbidden" && 匹配路径(规则.上游, 路径))
    .sort((甲, 乙) => 规则具体度(乙) - 规则具体度(甲) || 甲.上游.localeCompare(乙.上游));
  if (候选.length === 0) return undefined;
  const 最高具体度 = 规则具体度(候选[0]);
  const 最优 = 候选.filter((规则) => 规则具体度(规则) === 最高具体度);
  const 分类们 = new Set(最优.map((规则) => 规则.分类));
  return {
    冲突: 分类们.size > 1,
    分类: 最优[0].分类,
    本地: [...new Set(最优.flatMap((规则) => 规则.本地 ?? []))],
    说明: 最优.map((规则) => 规则.说明).filter(Boolean).join("；"),
    规则: 最优.map((规则) => 规则.上游),
  };
}

function 变更摘要(变更) {
  const { 路径, 旧路径 } = 取变更路径(变更);
  return {
    路径,
    旧路径,
    状态: 变更?.状态 ?? 变更?.status ?? "modified",
    增加: 变更?.增加 ?? 变更?.additions ?? 0,
    删除: 变更?.删除 ?? 变更?.deletions ?? 0,
  };
}

/** 将单个 GitHub 文件变更归为五类之一。 */
export function 分类变更(变更, 映射) {
  const 摘要 = 变更摘要(变更);
  const 禁止原因 = 检测禁止回流(变更, 映射);
  if (禁止原因.length > 0) {
    return { ...摘要, 分类: "forbidden", 本地: [], 原因: 禁止原因.join("；") };
  }

  const 路径们 = [...new Set([摘要.路径, 摘要.旧路径].filter(Boolean))];
  const 选择们 = 路径们.map((路径) => ({ 路径, 选择: 选择映射(路径, 映射) }));
  const 未映射 = 选择们.filter((项目) => !项目.选择);
  if (未映射.length > 0) {
    return {
      ...摘要,
      分类: "unmapped",
      本地: [],
      原因: `未映射保护：${未映射.map((项目) => 项目.路径).join("、")} 没有规则；先人工补充映射，禁止修改源码。`,
    };
  }
  const 冲突 = 选择们.find((项目) => 项目.选择.冲突);
  if (冲突) {
    return { ...摘要, 分类: "unmapped", 本地: [], 原因: `未映射保护：${冲突.路径} 的最具体规则分类冲突。` };
  }
  const 分类们 = new Set(选择们.map((项目) => 项目.选择.分类));
  if (分类们.size > 1) {
    return { ...摘要, 分类: "unmapped", 本地: [], 原因: "未映射保护：重命名前后分类不同，必须人工补充分类。" };
  }

  const 分类 = 选择们[0].选择.分类;
  const 本地 = [...new Set(选择们.flatMap((项目) => 项目.选择.本地))];
  if (["direct", "semantic"].includes(分类) && 本地.length === 0) {
    return { ...摘要, 分类: "unmapped", 本地: [], 原因: `未映射保护：${分类} 规则没有本地目标文件。` };
  }
  return {
    ...摘要,
    分类,
    本地,
    说明: [...new Set(选择们.map((项目) => 项目.选择.说明).filter(Boolean))].join("；"),
  };
}

/** 纯函数：分类整个变更清单，不修改输入。 */
export function 分类变更清单(变更清单, 映射) {
  if (!Array.isArray(变更清单)) throw new TypeError("变更清单必须是数组。");
  return 变更清单.map((变更) => 分类变更(变更, 映射));
}

export function 统计分类(分类清单) {
  const 统计 = Object.fromEntries(分类顺序.map((分类) => [分类, 0]));
  for (const 项目 of 分类清单) {
    if (!(项目.分类 in 统计)) throw new TypeError(`未知分类：${项目.分类}`);
    统计[项目.分类] += 1;
  }
  return 统计;
}

export function 生成保护结论(分类清单) {
  const 禁止 = 分类清单.filter((项目) => 项目.分类 === "forbidden").length;
  const 未映射 = 分类清单.filter((项目) => 项目.分类 === "unmapped").length;
  return {
    通过: 禁止 === 0 && 未映射 === 0,
    禁止,
    未映射,
    说明: 禁止 + 未映射 > 0
      ? `保护阻断：forbidden ${禁止} 项，unmapped ${未映射} 项；禁止修改源码。`
      : "路径与补丁保护通过；仍须先报告并获得用户确认。",
  };
}

/** 纯函数：生成确定性的中文 Markdown 报告。 */
export function 生成中文报告({ 基线, 目标, 分类清单, 试运行 = true }) {
  const 统计 = 统计分类(分类清单);
  const 保护 = 生成保护结论(分类清单);
  const 比较地址 = `https://github.com/${基线.upstream}/compare/${基线.commit}...${目标.提交}`;
  const 行们 = [
    "# 上游更新比较报告",
    "",
    `- 上游：\`${基线.upstream}\``,
    `- 基线：\`${基线.version}\`（\`${基线.commit}\`）`,
    `- 本地 DSH：\`${基线.DSH}\``,
    `- 目标：${目标.来源}；${目标.版本 ? `版本 \`${目标.版本}\`` : "未声明版本"}；提交 \`${目标.提交}\``, 
    `- 比较：${比较地址}`,
    `- 模式：${试运行 ? "dry-run；不写报告文件、源码或基线" : "只读比较；只有显式 --output 才写报告，绝不写源码或基线"}`,
    `- 结论：**${保护.说明}**`,
    "",
    "> 本报告不是合入授权。必须先向用户报告并获得明确确认；不得自动 push、安装依赖、自更新或默认使用 master。",
    "",
    "## 分类统计",
    "",
    "| 分类 | 数量 | 含义 |",
    "| --- | ---: | --- |",
    `| direct | ${统计.direct} | 可逐项人工审阅，仍需确认 |`,
    `| semantic | ${统计.semantic} | 按本地中文模型重新实现 |`,
    `| reference | ${统计.reference} | 只读参考 |`,
    `| forbidden | ${统计.forbidden} | 禁止回流，阻断 |`,
    `| unmapped | ${统计.unmapped} | 未映射保护，阻断 |`,
  ];

  for (const 分类 of 分类顺序) {
    行们.push("", `## ${分类}`, "");
    const 项目们 = 分类清单.filter((项目) => 项目.分类 === 分类);
    if (项目们.length === 0) {
      行们.push("（无）");
      continue;
    }
    for (const 项目 of 项目们) {
      const 本地说明 = 项目.本地.length > 0 ? ` → ${项目.本地.map((路径) => `\`${路径}\``).join("、")}` : "";
      行们.push(`- \`${项目.路径}\`（${项目.状态}；+${项目.增加}/-${项目.删除}）${本地说明}`);
      if (项目.旧路径) 行们.push(`  - 旧路径：\`${项目.旧路径}\``);
      if (项目.原因) 行们.push(`  - 阻断：${项目.原因}`);
      if (项目.说明) 行们.push(`  - 映射：${项目.说明}`);
    }
  }
  行们.push(
    "",
    "## 后续约束",
    "",
    "1. 先向用户展示本报告；未获明确确认，不修改任何源码、映射或基线。",
    "2. forbidden 与 unmapped 必须保持阻断；不得用宽松通配符绕过保护。",
    "3. direct/semantic 仍需人工核对 DSH 兼容性和测试，reference 不直接落码。",
    "4. 比较器不会自动更新基线，也不会自动 push、安装或引入其他 agent、代理、MITM、launcher、fetch/WS 拦截、自更新。",
  );
  return `${行们.join("\n")}\n`;
}

export function 验证稳定版本(版本) {
  if (typeof 版本 !== "string" || !/^v?\d+\.\d+\.\d+$/.test(版本)) {
    throw new TypeError(`目标版本必须是稳定的三段式版本，拒绝预发布或分支：${版本}`);
  }
  return 版本.startsWith("v") ? 版本.slice(1) : 版本;
}

export function 验证目标引用(引用) {
  if (typeof 引用 !== "string" || 引用.length === 0) throw new TypeError("目标引用不能为空。");
  if (/^[0-9a-f]{7,40}$/i.test(引用)) return { 类型: "commit", 引用, 版本: undefined };
  return { 类型: "tag", 引用, 版本: 验证稳定版本(引用) };
}

export function 检查运行环境(版本 = process.versions.node, fetch实现 = globalThis.fetch) {
  const 主版本 = Number(String(版本).split(".")[0]);
  if (!Number.isInteger(主版本) || 主版本 < 20) {
    throw new Error(`运行环境不符合要求：需要 Node.js 20+，当前为 ${版本}。未写入源码或基线。`);
  }
  if (typeof fetch实现 !== "function") {
    throw new Error("运行环境不符合要求：全局 fetch 不可用。本流程不需要 Git，也不会回退到 master。未写入源码或基线。");
  }
  return true;
}

async function 请求JSON(地址, { fetch实现 = globalThis.fetch, 令牌 = process.env.GITHUB_TOKEN, 超时毫秒 = 20_000 } = {}) {
  检查运行环境(process.versions.node, fetch实现);
  const 请求头 = {
    Accept: "application/vnd.github+json, application/json",
    "User-Agent": "dsh-upstream-update-skill",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (令牌) 请求头.Authorization = `Bearer ${令牌}`;
  let 响应;
  try {
    响应 = await fetch实现(地址, { headers: 请求头, signal: AbortSignal.timeout(超时毫秒) });
  } catch (错误) {
    throw new Error(`网络请求失败：${地址}；${错误?.message ?? String(错误)}。未写入源码、报告或基线，也未回退到 master。`, { cause: 错误 });
  }
  if (!响应?.ok) {
    const 错误 = new Error(`上游请求失败：HTTP ${响应?.status ?? "未知"} ${响应?.statusText ?? ""}；${地址}。未写入源码、报告或基线。`);
    错误.状态 = 响应?.status;
    throw 错误;
  }
  try {
    return await 响应.json();
  } catch (错误) {
    throw new Error(`上游响应不是有效 JSON：${地址}；${错误?.message ?? String(错误)}。未写入源码、报告或基线。`, { cause: 错误 });
  }
}

async function 获取提交(仓库, 引用, 选项) {
  const 地址 = `https://api.github.com/repos/${仓库}/commits/${encodeURIComponent(引用)}`;
  const 数据 = await 请求JSON(地址, 选项);
  if (typeof 数据?.sha !== "string" || !/^[0-9a-f]{40}$/i.test(数据.sha)) {
    throw new Error(`GitHub 未返回目标 ${引用} 的完整提交，停止比较；未写入源码或基线。`);
  }
  return 数据.sha;
}

async function 解析最新目标(包名, 仓库, 选项) {
  const 包信息 = await 请求JSON(`https://registry.npmjs.org/${encodeURIComponent(包名)}/latest`, 选项);
  const 版本 = 验证稳定版本(包信息?.version);
  if (typeof 包信息?.gitHead === "string" && /^[0-9a-f]{7,40}$/i.test(包信息.gitHead)) {
    return { 版本, 提交: await 获取提交(仓库, 包信息.gitHead, 选项), 来源: "npm latest" };
  }

  const 候选标签 = [`v${版本}`, 版本];
  let 最后错误;
  for (const 标签 of 候选标签) {
    try {
      return { 版本, 提交: await 获取提交(仓库, 标签, 选项), 来源: "npm latest（稳定 tag）" };
    } catch (错误) {
      最后错误 = 错误;
    }
  }
  throw new Error(`npm latest ${版本} 无法解析到稳定 tag ${候选标签.join(" / ")}；不会回退到 master。${最后错误?.message ?? ""}`, { cause: 最后错误 });
}

export async function 解析目标({ 目标引用, 包名 = "billion-context", 仓库 = "ranxianglei/billion-context", ...选项 } = {}) {
  if (目标引用 !== undefined) {
    const 目标 = 验证目标引用(目标引用);
    return {
      版本: 目标.版本,
      提交: await 获取提交(仓库, 目标.引用, 选项),
      来源: 目标.类型 === "tag" ? "用户指定稳定 tag" : "用户指定提交",
    };
  }
  return 解析最新目标(包名, 仓库, 选项);
}

export async function 获取比较变更({ 仓库 = "ranxianglei/billion-context", 基线提交, 目标提交, ...选项 }) {
  if (!/^[0-9a-f]{40}$/i.test(基线提交 ?? "") || !/^[0-9a-f]{40}$/i.test(目标提交 ?? "")) {
    throw new TypeError("基线和目标都必须解析为 40 位完整提交。");
  }
  const 比较段 = `${encodeURIComponent(基线提交)}...${encodeURIComponent(目标提交)}`;
  const 变更清单 = [];
  for (let 页码 = 1; 页码 <= 20; 页码 += 1) {
    const 地址 = `https://api.github.com/repos/${仓库}/compare/${比较段}?per_page=100&page=${页码}`;
    const 数据 = await 请求JSON(地址, 选项);
    if (页码 === 1 && ["behind", "diverged"].includes(数据?.status)) {
      throw new Error(`目标不是基线的后继（GitHub status=${数据.status}），停止更新；未写入源码或基线。`);
    }
    const 本页 = Array.isArray(数据?.files) ? 数据.files : [];
    变更清单.push(...本页);
    if (本页.length < 100) return 变更清单;
  }
  throw new Error("比较结果超过 2000 个文件或分页未结束，拒绝生成不完整报告；未写入源码或基线。");
}

async function 读取JSON(路径, 名称) {
  let 文本;
  try {
    文本 = await 读取文件(路径, "utf8");
  } catch (错误) {
    throw new Error(`无法读取${名称}：${路径}；${错误?.message ?? String(错误)}`, { cause: 错误 });
  }
  try {
    return JSON.parse(文本);
  } catch (错误) {
    throw new Error(`${名称}不是有效 JSON：${路径}；${错误?.message ?? String(错误)}`, { cause: 错误 });
  }
}

export async function 执行上游比较({
  基线路径 = 默认基线路径,
  映射路径 = 默认映射路径,
  目标引用,
  试运行 = true,
  fetch实现 = globalThis.fetch,
  令牌 = process.env.GITHUB_TOKEN,
} = {}) {
  检查运行环境(process.versions.node, fetch实现);
  const [基线, 映射] = await Promise.all([读取JSON(基线路径, "上游基线"), 读取JSON(映射路径, "上游映射")]);
  if (基线?.upstream !== "ranxianglei/billion-context") throw new Error("基线上游必须固定为 ranxianglei/billion-context。");
  if (!/^[0-9a-f]{40}$/i.test(基线?.commit ?? "")) throw new Error("基线 commit 必须是 40 位完整提交。");
  const 目标 = await 解析目标({
    目标引用,
    包名: 基线.npmPackage ?? "billion-context",
    仓库: 基线.upstream,
    fetch实现,
    令牌,
  });
  const 变更清单 = await 获取比较变更({ 仓库: 基线.upstream, 基线提交: 基线.commit, 目标提交: 目标.提交, fetch实现, 令牌 });
  const 分类清单 = 分类变更清单(变更清单, 映射);
  return {
    基线,
    目标,
    变更清单,
    分类清单,
    试运行,
    报告: 生成中文报告({ 基线, 目标, 分类清单, 试运行 }),
  };
}

/** 唯一可写操作：显式报告路径；dry-run、源码和 JSON 基线均被拒绝。 */
export async function 保存报告(路径, 报告, 试运行 = false) {
  if (试运行) return false;
  if (![".md", ".txt"].includes(取扩展名(路径).toLowerCase())) {
    throw new Error("报告输出只允许 .md 或 .txt；拒绝写源码、JSON 映射或基线。");
  }
  await 写入文件(解析绝对路径(路径), 报告, "utf8");
  return true;
}

export function 解析命令行(参数们) {
  const 结果 = { 试运行: false, 帮助: false };
  const 带值参数 = new Map([
    ["--target", "目标引用"],
    ["--baseline", "基线路径"],
    ["--mapping", "映射路径"],
    ["--output", "输出路径"],
  ]);
  for (let 索引 = 0; 索引 < 参数们.length; 索引 += 1) {
    const 参数 = 参数们[索引];
    if (参数 === "--dry-run") 结果.试运行 = true;
    else if (参数 === "--help" || 参数 === "-h") 结果.帮助 = true;
    else if (带值参数.has(参数)) {
      const 值 = 参数们[索引 + 1];
      if (!值 || 值.startsWith("--")) throw new TypeError(`${参数} 缺少值。`);
      结果[带值参数.get(参数)] = 值;
      索引 += 1;
    } else throw new TypeError(`未知参数：${参数}。使用 --help 查看中文用法。`);
  }
  if (结果.目标引用 !== undefined) 验证目标引用(结果.目标引用);
  return 结果;
}

const 使用说明 = `上游更新比较器（无依赖、无需 Git）

用法：
  node 技能/上游更新/比较上游.mjs [--dry-run] [--target <稳定tag|提交>]
  node 技能/上游更新/比较上游.mjs [--baseline <路径>] [--mapping <路径>] [--output <报告.md|报告.txt>]

默认目标为 npm billion-context 的 latest 稳定版，绝不默认 master。
--dry-run 禁止写报告文件；任何模式都不写源码、不自动更新基线、不安装、不 push。
`;

export async function 主函数(参数们 = process.argv.slice(2)) {
  const 参数 = 解析命令行(参数们);
  if (参数.帮助) {
    console.log(使用说明);
    return 0;
  }
  const 结果 = await 执行上游比较({
    基线路径: 参数.基线路径 ?? 默认基线路径,
    映射路径: 参数.映射路径 ?? 默认映射路径,
    目标引用: 参数.目标引用,
    试运行: 参数.试运行,
  });
  if (参数.输出路径 && !参数.试运行) await 保存报告(参数.输出路径, 结果.报告, false);
  console.log(结果.报告);
  if (参数.输出路径 && 参数.试运行) console.log("dry-run：未写入所指定的报告文件。未修改源码或基线。");
  return 生成保护结论(结果.分类清单).通过 ? 0 : 2;
}

const 入口地址 = process.argv[1] ? 路径转URL(解析绝对路径(process.argv[1])).href : "";
if (import.meta.url === 入口地址) {
  主函数()
    .then((退出码) => {
      process.exitCode = 退出码;
    })
    .catch((错误) => {
      console.error(`上游比较失败：${错误?.message ?? String(错误)}`);
      console.error("已停止：未写源码、未自动更新基线、未安装依赖、未 push。请检查 Node.js 20+、网络和 API 访问后重试。");
      process.exitCode = 1;
    });
}
