export const 默认最短摘要长度 = 50
export const 默认最长摘要长度 = 20_000
/** 上游只校验长度；本地额外要求摘要覆盖若干信息类别，避免「见 b00003」式空指针。 */
export const 默认最少信息类别 = 2

export interface 摘要校验选项 {
  readonly minLength?: number
  readonly maxLength?: number
}

export type 摘要失败原因 = 'empty' | 'tooShort' | 'tooLong'

export interface 摘要校验结果 {
  readonly valid: boolean
  readonly code: 摘要失败原因 | null
  readonly length: number
  readonly summary: string
}

/** 与提交边界一致：先去首尾空白，再按 UTF-16 字符数校验。 */
export function 检查摘要(
  原始摘要: string,
  选项?: 摘要校验选项,
): 摘要校验结果 {
  const 摘要 = 原始摘要.trim()
  const 长度 = 摘要.length
  const 最短 = 选项?.minLength ?? 默认最短摘要长度
  const 最长 = 选项?.maxLength ?? 默认最长摘要长度

  if (长度 === 0) {
    return { valid: false, code: 'empty', length: 长度, summary: 摘要 }
  }
  if (最短 > 0 && 长度 < 最短) {
    return { valid: false, code: 'tooShort', length: 长度, summary: 摘要 }
  }
  if (最长 > 0 && 长度 > 最长) {
    return { valid: false, code: 'tooLong', length: 长度, summary: 摘要 }
  }
  return { valid: true, code: null, length: 长度, summary: 摘要 }
}

export type 信息类别 = '路径' | '消息号' | '错误' | '决策' | '未完成' | '精确值'

export interface 摘要清单结果 {
  readonly valid: boolean
  readonly 命中: readonly 信息类别[]
  readonly 缺失: readonly 信息类别[]
  /** 只写「见 b00003」而没有任何实体的摘要。 */
  readonly 空指针: boolean
}

const 类别模式: ReadonlyArray<readonly [信息类别, RegExp]> = [
  ['路径', /(?:[A-Za-z]:\\|\/)[^\s，。；、）)]+\.[A-Za-z0-9]+(?::\d+)?/],
  ['消息号', /\b[mb]\d{5}\b/],
  ['错误', /(?:错误|报错|异常|失败|超时|拒绝|Error|error|failed|exception|timeout)/],
  ['决策', /(?:决定|选择|采用|改为|放弃|否决|因为|因此|所以|理由|decided|chose|because|instead)/],
  ['未完成', /(?:未完成|待办|尚未|还需要|下一步|TODO|Open objectives|remaining)/i],
  ['精确值', /(?:\bv?\d+\.\d+(?:\.\d+)?\b|:\d{1,6}\b|\b\d{3,}\b)/],
]

/**
 * 摘要清单校验：要求摘要至少覆盖 `最少类别` 个信息类别。
 * 只统计“出现过”的类别，不要求顺序，也不做语义理解。
 */
export function 检查摘要清单(原始摘要: string, 最少类别 = 默认最少信息类别): 摘要清单结果 {
  const 摘要 = 原始摘要.trim()
  const 命中: 信息类别[] = []
  const 缺失: 信息类别[] = []
  for (const [类别, 模式] of 类别模式) {
    if (模式.test(摘要)) 命中.push(类别)
    else 缺失.push(类别)
  }
  const 空指针 =
    /^(?:[\s\S]{0,40})?(?:见|参见|同|详见)\s*[bm]\d{5}/.test(摘要) && 摘要.length < 300
  return {
    valid: 空指针 === false && 命中.length >= 最少类别,
    空指针,
    命中,
    缺失,
  }
}

/** 按失败方向给出可直接照做的补救指令。 */
export function 摘要补救建议(
  结果: 摘要清单结果,
  长度结果: 摘要校验结果,
  配置?: { minLength?: number; maxLength?: number; 最少类别?: number },
): string {
  const 行: string[] = []
  if (长度结果.code === 'empty') 行.push('摘要为空：写入带行号路径、决策与理由、错误原文、未完成事项。')
  if (长度结果.code === 'tooShort') 行.push(`摘要过短（${长度结果.length} 字符，至少 ${配置?.minLength ?? 默认最短摘要长度}）：补全路径、引用号与未完成事项，不要只写结论。`)
  if (长度结果.code === 'tooLong') 行.push(`摘要过长（${长度结果.length} 字符，最多 ${配置?.maxLength ?? 默认最长摘要长度}）：拆分范围或删掉重复过程，保留路径与决策。`)
  if (结果.空指针) 行.push('摘要只写了「见某块」：把被引用的结论抄回来，或改为在摘要里列出具体路径/决策/未完成事项。')
  if (结果.命中.length < (配置?.最少类别 ?? 默认最少信息类别)) {
    行.push(`摘要缺少可核查信息（已含：${结果.命中.join('、') || '无'}）：至少补两类，建议补 ${结果.缺失.slice(0, 3).join('、')}。`)
  }
  return 行.join('\n')
}

/** 在写入口使用的失败快速校验，返回可安全入库的摘要。 */
export function 断言摘要有效(
  原始摘要: string,
  选项?: 摘要校验选项,
): string {
  const 结果 = 检查摘要(原始摘要, 选项)
  if (结果.valid) return 结果.summary

  const 最短 = 选项?.minLength ?? 默认最短摘要长度
  const 最长 = 选项?.maxLength ?? 默认最长摘要长度
  switch (结果.code) {
    case 'empty':
      throw new Error('摘要不能为空')
    case 'tooShort':
      throw new Error(`摘要过短：${结果.length} 字符，至少需要 ${最短} 字符`)
    case 'tooLong':
      throw new Error(`摘要过长：${结果.length} 字符，最多允许 ${最长} 字符`)
    default:
      throw new Error('摘要校验失败')
  }
}

/** 宿主接入所需的失败快速封装；最长省略时为 20000 字符。 */
export function 校验摘要(摘要: string, 最长?: number): void {
  断言摘要有效(摘要, 最长 === undefined ? undefined : { maxLength: 最长 })
}

/** 长度 + 清单双重校验；返回可直接入库的摘要。 */
export function 断言摘要合格(
  原始摘要: string,
  选项?: 摘要校验选项 & { 最少类别?: number; 强制清单?: boolean },
): string {
  const 长度 = 检查摘要(原始摘要, 选项)
  const 摘要 = 长度.valid ? 长度.summary : 断言摘要有效(原始摘要, 选项)
  if (选项?.强制清单 === false) return 摘要
  const 清单 = 检查摘要清单(原始摘要, 选项?.最少类别)
  if (清单.valid) return 摘要
  const 建议配置: { minLength?: number; maxLength?: number; 最少类别?: number } = {}
  if (选项?.minLength !== undefined) 建议配置.minLength = 选项.minLength
  if (选项?.maxLength !== undefined) 建议配置.maxLength = 选项.maxLength
  if (选项?.最少类别 !== undefined) 建议配置.最少类别 = 选项.最少类别
  throw new Error(`摘要未通过信息清单校验\n${摘要补救建议(清单, 长度, 建议配置)}`)
}
