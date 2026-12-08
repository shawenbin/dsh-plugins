/**
 * sessionEditor/execute 的 Host Typert 描述。
 *
 * 这里故意不依赖 zod、decorator 或 TypertRemoteService：Gateway 只需要结构化
 * codec 与 direct invocation。Host 在 apply 中通过 ctx.typert.register() 注册，
 * Client 用同一形状的 contribution 调 ctx.remote.$mount()。
 * @module dsh-session-editor/remote-contract
 */

const 请求JSONSchema = {
  type: 'object',
  properties: {
    op: { type: 'string', enum: ['round-info', 'delete-round', 'edit-round', 'edit-from-round', 'delete-session', 'move-session'] },
    requestId: { type: 'string' },
    sessionId: { type: 'string' },
    messageId: { type: 'string' },
    text: { type: 'string' },
    workspaceId: { type: 'string' },
    clientTimeZone: { type: 'string' },
  },
  required: ['op', 'sessionId'],
  additionalProperties: true,
}

const 结果JSONSchema = {
  oneOf: [
    {
      type: 'object',
      properties: { ok: { const: true }, value: { type: 'object' } },
      required: ['ok', 'value'],
      additionalProperties: true,
    },
    {
      type: 'object',
      properties: {
        ok: { const: false },
        error: {
          type: 'object',
          properties: { code: { type: 'string' }, message: { type: 'string' } },
          required: ['code', 'message'],
          additionalProperties: true,
        },
      },
      required: ['ok', 'error'],
      additionalProperties: true,
    },
  ],
}

function 是对象(值) {
  return 值 !== null && typeof 值 === 'object' && !Array.isArray(值)
}

function 校验请求(值) {
  if (!是对象(值) || typeof 值.op !== 'string' || typeof 值.sessionId !== 'string') {
    throw new TypeError('sessionEditor/execute: request 必须包含字符串 op 与 sessionId')
  }
  return 值
}

function 校验结果(值) {
  if (!是对象(值) || typeof 值.ok !== 'boolean') {
    throw new TypeError('sessionEditor/execute: 非法业务结果')
  }
  if (值.ok === true && !是对象(值.value)) throw new TypeError('sessionEditor/execute: 成功结果缺少 value')
  if (值.ok === false && (!是对象(值.error) || typeof 值.error.code !== 'string' || typeof 值.error.message !== 'string')) {
    throw new TypeError('sessionEditor/execute: 失败结果缺少 error.code/message')
  }
  return 值
}

function 编解码(类型符号, JSON模式, 解析) {
  return { mode: 'strict', typeSymbol: 类型符号, jsonSchema: JSON模式, create: () => ({ parse: 解析 }) }
}

export const 请求编解码 = 编解码('dsh-session-editor#ExecuteRequest', 请求JSONSchema, 校验请求)
export const 结果编解码 = 编解码('dsh-session-editor#ExecuteResult', 结果JSONSchema, 校验结果)

/** Client 与 Host 共用的 direct descriptor 形状（Client 侧内联同一工厂）。 */
export function 创建远程描述() {
  return [{
    id: 'dsh-session-editor#sessionEditor/execute',
    service: 'sessionEditor',
    namespace: 'sessionEditor',
    method: 'execute',
    description: 'Read or mutate Session history without writing transport events into that history.',
    invocation: { kind: 'direct' },
    parameters: [{
      name: 'request',
      wire: 'request',
      source: 'json',
      codec: 请求编解码,
      strictCodec: 请求编解码,
    }],
    result: 结果编解码,
  }]
}

export const TYPERT = {
  package: 'dsh-session-editor',
  face: 'host',
  schemas: [],
  get invocations() { return 创建远程描述() },
  model: {
    services: [{
      key: 'sessionEditor',
      exportName: 'SessionEditorService',
      description: 'Session history editing operations with durable operation recovery.',
      tags: [],
      members: [{
        kind: 'method',
        name: 'execute',
        signature: 'execute(request: ExecuteRequest): Promise<ExecuteResult>',
        summary: 'Execute one validated Session editor operation without a slash-command transport.',
      }],
      types: [],
    }],
    events: [],
    objects: [],
  },
}
