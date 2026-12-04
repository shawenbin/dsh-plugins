export type 分类 = "direct" | "semantic" | "reference" | "forbidden" | "unmapped";
export type 允许分类 = Exclude<分类, "unmapped">;

export interface 映射规则 {
  上游: string;
  分类: 允许分类;
  本地?: string[];
  说明?: string;
  原因?: string;
}

export interface 上游映射 {
  说明?: string;
  映射: 映射规则[];
}

export interface GitHub文件变更 {
  filename: string;
  previous_filename?: string;
  status?: string;
  additions?: number;
  deletions?: number;
  patch?: string;
}

export interface 中文文件变更 {
  路径: string;
  旧路径?: string;
  状态?: string;
  增加?: number;
  删除?: number;
  补丁?: string;
}

export type 文件变更 = GitHub文件变更 | 中文文件变更;

export interface 分类结果 {
  路径: string;
  旧路径?: string;
  状态: string;
  增加: number;
  删除: number;
  分类: 分类;
  本地: string[];
  说明?: string;
  原因?: string;
}

export interface 映射选择 {
  冲突: boolean;
  分类: 允许分类;
  本地: string[];
  说明: string;
  规则: string[];
}

export interface 上游基线 {
  upstream: string;
  npmPackage?: string;
  version: string;
  commit: string;
  DSH: string;
  targetPolicy?: string;
  notes?: string;
}

export interface 比较目标 {
  版本?: string;
  提交: string;
  来源: string;
}

export interface 保护结论 {
  通过: boolean;
  禁止: number;
  未映射: number;
  说明: string;
}

export interface 上游响应 {
  ok: boolean;
  status: number;
  statusText: string;
  json(): Promise<unknown>;
}

export type 请求实现 = (
  地址: string,
  选项: { headers: Record<string, string>; signal: AbortSignal },
) => Promise<上游响应>;

export interface 网络选项 {
  fetch实现?: 请求实现;
  令牌?: string;
  超时毫秒?: number;
}

export interface 解析目标选项 extends 网络选项 {
  目标引用?: string;
  包名?: string;
  仓库?: string;
}

export interface 比较变更选项 extends 网络选项 {
  仓库?: string;
  基线提交: string;
  目标提交: string;
}

export interface 执行比较选项 extends 网络选项 {
  基线路径?: string;
  映射路径?: string;
  目标引用?: string;
  试运行?: boolean;
}

export interface 比较结果 {
  基线: 上游基线;
  目标: 比较目标;
  变更清单: GitHub文件变更[];
  分类清单: 分类结果[];
  试运行: boolean;
  报告: string;
}

export interface 命令行参数 {
  试运行: boolean;
  帮助: boolean;
  目标引用?: string;
  基线路径?: string;
  映射路径?: string;
  输出路径?: string;
}

export const 分类顺序: readonly 分类[];

export function 规范化路径(路径: string): string;
export function 匹配路径(模式: string, 路径: string): boolean;
export function 提取新增行(补丁?: string): string;
export function 检测禁止回流(变更: 文件变更, 映射?: 上游映射): string[];
export function 选择映射(路径: string, 映射: 上游映射): 映射选择 | undefined;
export function 分类变更(变更: 文件变更, 映射: 上游映射): 分类结果;
export function 分类变更清单(变更清单: 文件变更[], 映射: 上游映射): 分类结果[];
export function 统计分类(分类清单: 分类结果[]): Record<分类, number>;
export function 生成保护结论(分类清单: 分类结果[]): 保护结论;
export function 生成中文报告(选项: {
  基线: 上游基线;
  目标: 比较目标;
  分类清单: 分类结果[];
  试运行?: boolean;
}): string;
export function 验证稳定版本(版本: string): string;
export function 验证目标引用(引用: string):
  | { 类型: "commit"; 引用: string; 版本?: undefined }
  | { 类型: "tag"; 引用: string; 版本: string };
export function 检查运行环境(版本?: string, fetch实现?: 请求实现): true;
export function 解析目标(选项?: 解析目标选项): Promise<比较目标>;
export function 获取比较变更(选项: 比较变更选项): Promise<GitHub文件变更[]>;
export function 执行上游比较(选项?: 执行比较选项): Promise<比较结果>;
export function 保存报告(路径: string, 报告: string, 试运行?: boolean): Promise<boolean>;
export function 解析命令行(参数们: string[]): 命令行参数;
export function 主函数(参数们?: string[]): Promise<number>;
