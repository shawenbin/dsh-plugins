// 统计上下文插件压缩过多少次。
//
// 插件本身不写“每次压缩一行”的运行日志（只有失败时宿主 logger.warn），也没有累计计数器。
// 但每次压缩都是 DSH 会话日志里的一条 compaction/summary 事件，数它即可：
//   %USERPROFILE%\.dsh\sessions\<工作区>\<会话id>\session.v4.jsonl.zstd
// 插件自己写的块，摘要正文以“【上下文 bNNNNN · TN】”开头；没有该前缀的是 DSH 原生 compaction。
//
// 用法（Node >= 24，自带 zstd）：
//   node 压缩计数.mjs                 # 全部会话汇总
//   node 压缩计数.mjs 上下文          # 只统计路径含“上下文”的会话
//   node 压缩计数.mjs --明细          # 额外列出每个插件块
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'
import { homedir } from 'node:os'

const 参数 = process.argv.slice(2)
const 要明细 = 参数.includes('--明细')
const 过滤 = 参数.find(项 => !项.startsWith('--'))

const 根目录 = join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'sessions')
const 块前缀 = /^【上下文\s+(b\d+)\s+·\s+T([123])】/

const 日志 = []
功能遍历(根目录)
if (日志.length === 0) {
  console.error(`没有找到会话日志：${根目录}`)
  process.exit(1)
}

let 总次数 = 0
let 插件次数 = 0
let 原生次数 = 0
let 总折叠令牌 = 0
const 明细 = []

for (const 文件 of 日志) {
  let 正文
  try {
    正文 = zstdDecompressSync(readFileSync(文件)).toString('utf8')
  } catch (错误) {
    console.error(`跳过（无法解压）：${文件}：${错误.message}`)
    continue
  }
  let 次 = 0
  let 插件 = 0
  let 原生 = 0
  let 令牌 = 0
  const 块 = []
  for (const 行 of 正文.split('\n')) {
    if (行.trim() === '') continue
    let 事件
    try {
      事件 = JSON.parse(行)
    } catch {
      continue
    }
    if (事件?.type !== 'compaction/summary') continue
    const 数据 = 事件.data ?? {}
    const 摘要 = (数据.summary ?? []).filter(项 => 项?.type === 'text').map(项 => 项.text).join('\n')
    const 命中 = 块前缀.exec(摘要)
    次 += 1
    令牌 += 数据.shadowedTokenCount ?? 0
    if (命中 !== null) {
      插件 += 1
      块.push(`${命中[1]} · T${命中[2]} · ${数据.shadowedTokenCount ?? 0} tokens`)
    } else {
      原生 += 1
    }
  }
  总次数 += 次
  插件次数 += 插件
  原生次数 += 原生
  总折叠令牌 += 令牌
  if (次 > 0) 明细.push({ 文件, 次, 插件, 原生, 令牌, 块, 时间: statSync(文件).mtime })
}

明细.sort((左, 右) => 右.次 - 左.次)

const 工作区 = 文件 => relative(根目录, 文件).split('\\')[0]
const 会话 = 文件 => relative(根目录, 文件).split('\\')[1]

console.log(`会话日志：${日志.length} 个（${根目录}）`)
console.log(`发生压缩的会话：${明细.length} 个`)
console.log(`压缩总次数：${总次数}（插件 ${插件次数} / DSH 原生 ${原生次数}）`)
console.log(`累计折叠原文：${总折叠令牌.toLocaleString()} tokens`)
if (要明细 === false) console.log('（加 --明细 可列出每个插件块）')
console.log('')

for (const 项 of 明细) {
  if (过滤 !== undefined && !项.文件.includes(过滤)) continue
  const 时间 = 项.时间.toISOString().replace('T', ' ').slice(0, 16)
  console.log(`${会话(项.文件)}  ${项.次} 次（插件 ${项.插件} / 原生 ${项.原生}）· ${项.令牌.toLocaleString()} tokens · ${时间}`)
  console.log(`  ${工作区(项.文件)}`)
  if (要明细) for (const 行 of 项.块) console.log(`  - ${行}`)
}

function 功能遍历(目录) {
  for (const 条目 of readdirSync(目录, { withFileTypes: true })) {
    const 路径 = join(目录, 条目.name)
    if (条目.isDirectory()) 功能遍历(路径)
    else if (条目.name.endsWith('.jsonl.zstd')) 日志.push(路径)
  }
}
