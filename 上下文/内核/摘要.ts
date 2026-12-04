export const 默认最短摘要长度 = 50
export const 默认最长摘要长度 = 20_000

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
