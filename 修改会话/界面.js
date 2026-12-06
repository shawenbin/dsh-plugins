window.__ModuleLoader__.load({
  id: 'dsh-session-editor',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    // 与 Host 远程.js 相同的 direct contribution。Unary 调用的参数/结果由 Host
    // 严格校验；Client 的 codec 只负责满足挂载契约，不在发送前复制业务校验。
    const 请求Schema = {
      type: 'object',
      properties: {
        op: { type: 'string', enum: ['round-info', 'delete-round', 'edit-round', 'delete-session', 'move-session'] },
        requestId: { type: 'string' }, sessionId: { type: 'string' }, messageId: { type: 'string' },
        text: { type: 'string' }, workspaceId: { type: 'string' }, clientTimeZone: { type: 'string' },
      },
      required: ['op', 'sessionId'], additionalProperties: true,
    };
    const 结果Schema = {
      oneOf: [
        { type: 'object', properties: { ok: { const: true }, value: { type: 'object' } }, required: ['ok', 'value'], additionalProperties: true },
        {
          type: 'object',
          properties: {
            ok: { const: false },
            error: {
              type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' } },
              required: ['code', 'message'], additionalProperties: true,
            },
          },
          required: ['ok', 'error'], additionalProperties: true,
        },
      ],
    };
    const 编解码 = (typeSymbol, jsonSchema) => ({
      mode: 'strict', typeSymbol, jsonSchema, create: () => ({ parse: (值) => 值 }),
    });
    const 请求编解码 = 编解码('dsh-session-editor#ExecuteRequest', 请求Schema);
    const 结果编解码 = 编解码('dsh-session-editor#ExecuteResult', 结果Schema);
    const 远程贡献 = {
      package: 'dsh-session-editor',
      descriptors: [{
        id: 'dsh-session-editor#sessionEditor/execute', service: 'sessionEditor',
        namespace: 'sessionEditor', method: 'execute',
        description: 'Read or mutate Session history without writing transport events into that history.',
        invocation: { kind: 'direct' },
        parameters: [{ name: 'request', wire: 'request', source: 'json', codec: 请求编解码, strictCodec: 请求编解码 }],
        result: 结果编解码,
      }],
    };

    async function 调用宿主(ctx, 载荷) {
      // mutation 不设置备用通道：传输结果未知时换通道重发可能重复修改历史。
      const 回复 = await ctx.remote.sessionEditor.execute(载荷);
      if (!回复 || typeof 回复.ok !== 'boolean') throw new Error('Host 返回了无法识别的响应');
      if (!回复.ok) throw new Error(String(回复.error?.message || 回复.error?.code || '请求失败'));
      const 业务 = 回复.value;
      if (!业务 || typeof 业务.ok !== 'boolean') throw new Error('Host 返回了无效的业务响应');
      if (!业务.ok) {
        const 错误 = new Error(String(业务.error?.message || '操作失败'));
        错误.code = String(业务.error?.code || 'operation-failed');
        错误.details = 业务.error?.details;
        throw 错误;
      }
      return 业务.value;
    }

    function 请求标识() {
      if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') return globalThis.crypto.randomUUID();
      return 'session-editor-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
    }

    const 图标 = {
      编辑: '<svg viewBox="0 0 16 16" style="width:calc(17px + var(--dsh-content-font-delta, 0px));height:calc(17px + var(--dsh-content-font-delta, 0px));display:block" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><path d="M11.2 2.4a1.45 1.45 0 0 1 2.05 2.05L5.4 12.3l-2.75.6.6-2.75z"/></svg>',
      删除: '<svg viewBox="0 0 16 16" style="width:calc(17px + var(--dsh-content-font-delta, 0px));height:calc(17px + var(--dsh-content-font-delta, 0px));display:block" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><path d="M2.6 4.4h10.8M6.2 4.4V2.9h3.6v1.5M4 4.4l.65 8.3h6.7L12 4.4M6.6 6.9v3.4M9.4 6.9v3.4"/></svg>',
      菜单删除: '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><path d="M2.6 4.4h10.8M6.2 4.4V2.9h3.6v1.5M4 4.4l.65 8.3h6.7L12 4.4M6.6 6.9v3.4M9.4 6.9v3.4"/></svg>',
      菜单移动: '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><path d="M2.4 8h8.6M8.2 4.9 11.3 8l-3.1 3.1"/><path d="M13.6 3.4v9.2"/></svg>',
    };

    const 图标按钮样式 = {
      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
      width: 'calc(28px + var(--dsh-content-font-delta, 0px))',
      height: 'calc(28px + var(--dsh-content-font-delta, 0px))',
      padding: '6px', border: 'none', borderRadius: 'var(--dsw-radius-sm)',
      background: 'transparent', color: 'var(--dsw-alias-label-tertiary)', cursor: 'pointer',
    };
    const 次要按钮样式 = {
      padding: '6px 13px', border: '1px solid var(--dsw-alias-border-l2)',
      borderRadius: 'var(--dsw-radius-sm)', background: 'transparent',
      color: 'var(--dsw-alias-label-secondary)', cursor: 'pointer', font: 'inherit',
    };
    const 主要按钮样式 = {
      ...次要按钮样式, border: '1px solid var(--dsw-alias-brand-primary)',
      background: 'var(--dsw-alias-brand-primary)', color: 'var(--dsw-alias-bg-overlay)', fontWeight: 600,
    };
    const 危险按钮样式 = {
      ...次要按钮样式, border: '1px solid var(--dsw-alias-state-error-primary)',
      background: 'var(--dsw-alias-state-error-primary)', color: 'var(--dsw-alias-bg-overlay)',
    };
    const 文本域样式 = {
      width: '100%', boxSizing: 'border-box', resize: 'vertical', padding: '8px',
      font: 'inherit', fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: 1.5,
      color: 'var(--dsw-alias-label-primary)', border: '1px solid var(--dsw-alias-border-l2)',
      borderRadius: 'var(--dsw-radius-sm)', background: 'var(--dsw-alias-bg-base)',
    };
    const 错误样式 = { color: 'var(--dsw-alias-state-error-primary)', fontSize: '12px', lineHeight: 1.5, whiteSpace: 'pre-wrap' };

    function 图标按钮(属性) {
      const [悬停, 设置悬停] = React.useState(false);
      const 启用 = !属性.禁用;
      return h('button', {
        type: 'button', title: 属性.标题, 'aria-label': 属性.标题,
        disabled: 属性.禁用, onClick: 属性.点击,
        onMouseEnter: () => 设置悬停(true), onMouseLeave: () => 设置悬停(false),
        style: {
          ...图标按钮样式,
          background: 悬停 && 启用 ? 'var(--dsw-alias-interactive-bg-hover)' : 'transparent',
          color: 悬停 && 启用 ? 'var(--dsw-alias-label-secondary)' : 'var(--dsw-alias-label-tertiary)',
          ...(启用 ? {} : { opacity: 0.4, cursor: 'default' }),
        },
        dangerouslySetInnerHTML: { __html: 属性.图形 },
      });
    }

    /** 每个 Session 的删除区间只落在该窗口的事件对象上，不共享 UUID/time 黑名单。 */
    function 创建隐藏管理器() {
      const 隐藏事件 = new WeakSet();
      const 会话 = new Map();
      const 旧命令 = new Set();
      let 隐藏注销 = null;
      let 重建待排 = false;
      let 当前ctx = null;

      const 定义 = {
        kind: 'session-editor.hidden-message', target: 'chat',
        match(event) {
          // 仅兼容旧版传输留下的事件；新版 RPC 不再产生 command/run/done。
          if (event.type === 'command/run' && event.data?.name === 'se') {
            const id = String(event.data.commandId ?? '');
            if (id) 旧命令.add(id);
            return { id: 'session-editor-old-command-' + id, role: 'start', exclusive: true };
          }
          if (event.type === 'command/done' && 旧命令.has(String(event.data?.commandId))) {
            const id = String(event.data.commandId);
            旧命令.delete(id);
            return { id: 'session-editor-old-command-' + id, role: 'start', exclusive: true };
          }
          if (!隐藏事件.has(event)) return null;
          return { id: 'session-editor-hidden-' + event.seq + '-' + event.time, role: 'start', exclusive: true };
        },
        start: (_context, match) => ({ seq: match.event.seq }),
        update: (context) => context.state,
        buildViewNode: () => null,
      };
      function 注册(ctx) {
        当前ctx = ctx;
        if (隐藏注销 === null) 隐藏注销 = ctx.uiConversation.events.register(定义);
      }
      function 安排重建() {
        if (重建待排 || 当前ctx === null) return;
        重建待排 = true;
        queueMicrotask(() => {
          重建待排 = false;
          const ctx = 当前ctx;
          if (ctx === null) return;
          if (隐藏注销 !== null) { try { 隐藏注销(); } catch { /* 已释放 */ } }
          隐藏注销 = null;
          注册(ctx);
        });
      }
      const 事件 = (项) => (项 && 项.event) || 项;
      const 消息载荷 = (event) => event?.data;
      const 是替换 = (event) => event?.type === 'user/message'
        && String(消息载荷(event)?.id ?? '').startsWith('session-editor-')
        && (消息载荷(event)?.source?.sessionEditor?.version === 1
          || (event.surfaceOp !== 'append' && event.surfaceOp?.op === 'replace'));
      const 是墓碑 = (event) => {
        if (!是替换(event)) return false;
        const 消息 = 消息载荷(event);
        if (消息?.source?.sessionEditor?.tombstone === true) return true;
        // 兼容 0.3.x 已写入的用户占位气泡；编辑后的正常提问不能隐藏。
        return event.type === 'user/message' && (消息?.content || []).some((块) =>
          块?.type === 'text' && 块.text === '（这一轮对话已被用户删除，不要再引用它。）');
      };

      function 完整区间(events, replacement) {
        const 操作 = replacement.surfaceOp;
        const 元数据 = 消息载荷(replacement)?.source?.sessionEditor;
        if (元数据?.version === 1 && Number.isSafeInteger(元数据.startSeq) && Number.isSafeInteger(元数据.endSeq)) {
          return { startSeq: 元数据.startSeq, endSeq: 元数据.endSeq };
        }
        if (操作 === undefined || 操作 === 'append' || 操作.op !== 'replace') return undefined;
        // 兼容 v0.1 替换事件：surface 区间不是整轮区间时，用同 turn 事件补齐。
        const 表面 = events.filter((event) => event.seq >= 操作.startSeq && event.seq <= 操作.endSeq);
        const 轮次 = new Set(表面.map((event) => event.data?.turn).filter((turn) => typeof turn === 'number'));
        if (轮次.size !== 1) return { startSeq: 操作.startSeq, endSeq: 操作.endSeq };
        const turn = 轮次.values().next().value;
        const 相关 = events.filter((event) => (event.seq >= 操作.startSeq && event.seq <= 操作.endSeq) || event.data?.turn === turn);
        return {
          startSeq: Math.min(...相关.map((event) => event.seq), 操作.startSeq),
          endSeq: Math.max(...相关.map((event) => event.seq), 操作.endSeq),
        };
      }
      function 同步(ctx, sessionId) {
        const 状态 = 会话.get(sessionId);
        const source = 状态?.source;
        if (!状态 || !source) return;
        const 窗口 = source.getSnapshot();
        if (状态.revision === 窗口.revision) return;
        // 普通流式 append 只扫描新增项；只有新 replacement 或整窗变化才重建索引。
        if (状态.revision >= 0 && 窗口.change?.kind === 'append') {
          const 新增 = (窗口.change.entries || []).map(事件).filter(Boolean);
          if (!新增.some(是替换)) {
            let 变化 = false;
            for (const event of 新增) {
              if (!状态.ranges.some((范围) => event.seq >= 范围.startSeq && event.seq <= 范围.endSeq)) continue;
              if (!状态.targets.has(event)) { 状态.targets.add(event); 隐藏事件.add(event); 变化 = true; }
            }
            状态.revision = 窗口.revision;
            if (变化) 安排重建();
            return;
          }
        }
        const events = (窗口.entries || []).map(事件).filter((event) => event && typeof event === 'object');
        const replacements = events.filter(是替换);
        const ranges = replacements.map((replacement) => 完整区间(events, replacement)).filter((范围) => 范围 !== undefined);
        // 删除墓碑本身也不进入聊天；正常编辑 replacement 仍作为新提问显示。
        const 新目标 = new Set(replacements.filter(是墓碑));
        for (const event of events) {
          if (ranges.some((范围) => event.seq >= 范围.startSeq && event.seq <= 范围.endSeq)) 新目标.add(event);
        }
        for (const event of 状态.targets) if (!新目标.has(event)) 隐藏事件.delete(event);
        for (const event of 新目标) 隐藏事件.add(event);
        状态.targets = 新目标;
        状态.ranges = ranges;
        状态.revision = 窗口.revision;
        安排重建();
      }
      return {
        注册,
        watch(ctx, sessionId) {
          const source = ctx.sessions.binding(sessionId)?.eventSource;
          const 旧状态 = 会话.get(sessionId);
          if (旧状态?.source === source) { 同步(ctx, sessionId); return; }
          try { 旧状态?.unsubscribe?.(); } catch { /* 旧 binding 已释放 */ }
          for (const event of 旧状态?.targets || []) 隐藏事件.delete(event);
          const 状态 = { source, revision: -1, targets: new Set(), ranges: [], unsubscribe: undefined };
          会话.set(sessionId, 状态);
          状态.unsubscribe = source?.subscribe(() => 同步(ctx, sessionId));
          同步(ctx, sessionId);
        },
        隐藏范围(sessionId, startSeq, endSeq) {
          const 状态 = 会话.get(sessionId);
          if (!状态) return;
          if (!状态.ranges.some((范围) => 范围.startSeq === startSeq && 范围.endSeq === endSeq)) {
            状态.ranges.push({ startSeq, endSeq });
          }
          const binding = 当前ctx?.sessions.binding(sessionId);
          const events = (binding?.eventSource.getSnapshot().entries || []).map(事件);
          let 变化 = false;
          for (const event of events) {
            if (event.seq < startSeq || event.seq > endSeq || 状态.targets.has(event)) continue;
            状态.targets.add(event); 隐藏事件.add(event); 变化 = true;
          }
          if (变化) 安排重建();
        },
        清理() {
          if (隐藏注销 !== null) { try { 隐藏注销(); } catch { /* 已释放 */ } }
          隐藏注销 = null;
          for (const 状态 of 会话.values()) { try { 状态.unsubscribe?.(); } catch { /* 已释放 */ } }
          会话.clear(); 旧命令.clear(); 当前ctx = null;
        },
        // 测试只读出口，不参与运行逻辑。
        _state: (sessionId) => 会话.get(sessionId),
      };
    }

    function 回合操作(属性, ctx, 隐藏管理器) {
      const 消息ID = 属性.messageId;
      const 会话ID = 属性.sessionId;
      const [忙碌, 设置忙碌] = React.useState(false);
      const 同步锁 = React.useRef(false);
      const 代际 = React.useRef(0);
      React.useEffect(() => 隐藏管理器.watch(ctx, 会话ID), [会话ID]);
      React.useEffect(() => {
        代际.current += 1; 同步锁.current = false;
        return () => { 代际.current += 1; 同步锁.current = false; };
      }, [会话ID, 消息ID]);
      if (typeof 会话ID !== 'string' || typeof 消息ID !== 'string') return null;

      const 隐藏结果 = (值) => {
        if (值?.status !== 'done' && 值?.round) 隐藏管理器.隐藏范围(会话ID, 值.round.startSeq, 值.round.endSeq);
        return 值?.deferred === true ? String(值.message || '物理删除及压缩摘要清理将在会话关闭后完成。') : null;
      };
      const 删除 = async () => {
        if (同步锁.current) return;
        同步锁.current = true;
        const 标记 = ++代际.current;
        设置忙碌(true);
        // 删除不再二次确认：点图标即执行。普通的成功保持安静，只有出错才用 root
        // 弹窗说明原因；已压缩轮次排队物理删除时仍提示延迟清理时间，避免用户误以为已落盘。
        try {
          const 值 = await 调用宿主(ctx, { op: 'delete-round', requestId: 请求标识(), sessionId: 会话ID, messageId: 消息ID });
          if (代际.current !== 标记) return;
          const 提示 = 隐藏结果(值);
          if (提示) 弹窗.打开({ title: '删除已受理', result: 提示, resultTitle: '删除已受理' });
        } catch (原因) {
          console.error('[session-editor] 删除轮次失败', 原因);
          if (代际.current === 标记) {
            弹窗.打开({ title: '删除失败', result: String(原因?.message || 原因), resultTitle: '删除失败' });
          }
        } finally {
          同步锁.current = false;
          if (代际.current === 标记) 设置忙碌(false);
        }
      };
      const 编辑 = async () => {
        if (同步锁.current) return;
        同步锁.current = true;
        const 标记 = ++代际.current;
        设置忙碌(true);
        try {
          const 值 = await 调用宿主(ctx, { op: 'round-info', sessionId: 会话ID, messageId: 消息ID });
          if (代际.current !== 标记) return;
          弹窗.打开({
            title: '编辑并重新提问', editor: { text: String(值.round?.prompt || '') },
            confirmLabel: '保存并重新提问',
            run: async (requestId, input) => {
              const 结果 = await 调用宿主(ctx, {
                op: 'edit-round', requestId, sessionId: 会话ID, messageId: 消息ID,
                text: input.text, clientTimeZone: input.clientTimeZone,
              });
              return 隐藏结果(结果);
            },
          });
        } catch (原因) {
          console.error('[session-editor] 读取轮次失败', 原因);
          if (代际.current === 标记) {
            const message = String(原因?.message || 原因);
            弹窗.打开({ title: '无法编辑这一轮', result: message, resultTitle: '操作失败' });
          }
        } finally {
          同步锁.current = false;
          if (代际.current === 标记) 设置忙碌(false);
        }
      };

      // extraActions 已位于复制按钮之后，不能再用负 order 把它拉回左侧。
      return h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '8px' } },
        h(图标按钮, { 标题: '编辑后立即重新提问', 图形: 图标.编辑, 禁用: 忙碌, 点击: 编辑 }),
        h(图标按钮, { 标题: '删除这一轮对话', 图形: 图标.删除, 禁用: 忙碌, 点击: 删除 }),
      );
    }

    /** shell.overlay 使用的插件私有 observable；菜单关闭不会带走确认流程。 */
    const 弹窗 = {
      当前: null, 序号: 0, 监听: new Set(),
      发布() { for (const fn of this.监听) fn(); },
      打开(配置) { this.当前 = { ...配置, requestId: 配置.requestId ?? 请求标识(), id: ++this.序号, busy: false, error: null, result: 配置.result ?? null }; this.发布(); },
      关闭() { if (this.当前?.busy) return; this.当前 = null; this.发布(); },
      // closeOnSuccess 用于"成功后不需要再让用户确认一次"的操作（整会话删除）：
      // 成功直接关闭，失败仍由调用方写入 error 留在面板里。
      完成(结果) {
        if (!this.当前) return;
        if (结果 && !this.当前.closeOnSuccess) { this.当前 = { ...this.当前, busy: false, result: String(结果) }; this.发布(); return; }
        this.当前 = null; this.发布();
      },
      修改(补丁) { if (this.当前) { this.当前 = { ...this.当前, ...补丁 }; this.发布(); } },
      清理() { this.当前 = null; this.监听.clear(); },
    };
    function 操作弹窗() {
      const 当前 = React.useSyncExternalStore((fn) => { 弹窗.监听.add(fn); return () => 弹窗.监听.delete(fn); }, () => 弹窗.当前);
      const 对话框 = React.useRef(null);
      const 关闭按钮 = React.useRef(null);
      const 文本域 = React.useRef(null);
      const [草稿, 设置草稿] = React.useState('');
      React.useEffect(() => {
        if (!当前) return;
        设置草稿(当前.editor?.text || '');
        const 之前 = document.activeElement;
        return () => { if (之前 && typeof 之前.focus === 'function') 之前.focus(); };
      }, [当前?.id]);
      React.useEffect(() => {
        if (!当前) return;
        if (当前.busy) 对话框.current?.focus();
        else if (当前.editor && !当前.result) 文本域.current?.focus();
        else 关闭按钮.current?.focus(); // 危险操作默认聚焦取消，结果态聚焦关闭。
      }, [当前?.id, 当前?.busy, 当前?.result]);
      if (!当前) return null;
      const 确认 = async () => {
        const 请求 = 弹窗.当前;
        if (!请求 || 请求.busy || 请求.result) return;
        // 第一次提交后永久锁定该弹窗的文本与 requestId，失败重试不能偷偷换载荷。
        const 文本 = 请求.submittedText ?? 草稿.trim();
        if (请求.editor && !文本) { 弹窗.修改({ error: '新提问不能为空' }); return; }
        弹窗.修改({ busy: true, error: null, ...(请求.editor ? { submittedText: 文本 } : {}) });
        try {
          const input = 请求.editor
            ? { text: 文本, clientTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }
            : undefined;
          const 结果 = await 请求.run(请求.requestId, input);
          if (弹窗.当前?.id !== 请求.id) return;
          弹窗.完成(结果);
        } catch (原因) {
          if (弹窗.当前?.id === 请求.id) 弹窗.修改({ busy: false, error: String(原因?.message || 原因) });
        }
      };
      const 键盘 = (event) => {
        if (event.key === 'Escape') { event.preventDefault(); 弹窗.关闭(); }
        if (event.key !== 'Tab') return;
        const 节点 = [...(对话框.current?.querySelectorAll('button:not([disabled]), textarea, [tabindex="0"]') || [])];
        if (节点.length === 0) { event.preventDefault(); 对话框.current?.focus(); return; }
        const 第一 = 节点[0], 最后 = 节点[节点.length - 1];
        if (event.shiftKey && document.activeElement === 第一) { event.preventDefault(); 最后.focus(); }
        else if (!event.shiftKey && document.activeElement === 最后) { event.preventDefault(); 第一.focus(); }
      };
      return h('div', {
        style: { position: 'fixed', inset: 0, zIndex: 10000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px', background: 'color-mix(in srgb, var(--dsw-alias-label-primary) 28%, transparent)', pointerEvents: 'auto' },
        onMouseDown: (event) => { if (event.target === event.currentTarget) 弹窗.关闭(); },
      }, h('div', {
        ref: 对话框, role: 'dialog', 'aria-modal': true, 'aria-labelledby': 'session-editor-dialog-title', onKeyDown: 键盘, tabIndex: -1,
        style: { width: 当前.editor ? 'min(560px, 100%)' : 'min(440px, 100%)', maxHeight: 'calc(100vh - 48px)', overflow: 'auto', padding: '20px', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 'var(--dsw-radius-md, 10px)', background: 'var(--dsw-alias-bg-overlay)', boxShadow: 'var(--dsw-elevation-panel)', color: 'var(--dsw-alias-label-primary)' },
      },
        h('h2', { id: 'session-editor-dialog-title', style: { margin: '0 0 10px', fontSize: '17px' } }, 当前.result ? (当前.resultTitle || '操作已受理') : 当前.title),
        当前.result
          ? h('div', { style: { color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.6, whiteSpace: 'pre-wrap' } }, 当前.result)
          : 当前.editor
            ? h('div', null,
              h('div', { style: { marginBottom: '8px', color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.6 } },
                '改写这一轮的提问，保存后立即用新内容重新提问。'),
              h('textarea', {
                ref: 文本域, value: 草稿, rows: 6, style: 文本域样式,
                readOnly: 当前.busy || 当前.submittedText !== undefined,
                'aria-label': '这一轮的新提问',
                onChange: (event) => 设置草稿(event.target.value),
                onKeyDown: (event) => {
                  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void 确认(); }
                },
              }),
            )
            : h('div', { style: { color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.6, whiteSpace: 'pre-wrap' } }, 当前.body),
        当前.busy ? h('div', { role: 'status', style: { marginTop: '12px', color: 'var(--dsw-alias-label-secondary)' } }, '正在处理…') : null,
        当前.error ? h('div', { role: 'alert', style: { ...错误样式, marginTop: '12px' } }, 当前.error) : null,
        h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '18px' } },
          h('button', { ref: 关闭按钮, type: 'button', style: 次要按钮样式, disabled: 当前.busy, onClick: () => 弹窗.关闭() }, 当前.result ? '关闭' : '取消'),
          当前.result ? null : h('button', {
            type: 'button', style: 当前.danger ? 危险按钮样式 : 主要按钮样式, disabled: 当前.busy, onClick: 确认,
          }, 当前.editor && 当前.submittedText !== undefined ? '重试重新提问' : 当前.confirmLabel),
        ),
      ));
    }

    function 菜单图标(属性) {
      const key = 属性?.icon?.key;
      return h('span', {
        style: { display: 'inline-flex', alignItems: 'center', width: '16px', height: '16px' },
        dangerouslySetInnerHTML: { __html: key === 'session-editor.移动' ? 图标.菜单移动 : 图标.菜单删除 },
      });
    }
    const 工作区标识 = (项) => 项?.workspaceId || 项?.id;
    function 工作区快照(ctx) {
      try { return ctx.workspaces.list.getSnapshot().items || []; } catch { return []; }
    }
    function 全部归属(工作区, sessionId) {
      return new Set(工作区.filter((项) => (项.sessionIds || []).includes(sessionId)).map(工作区标识));
    }

    // Remote namespace 是独立 Cordis Service。父插件先挂载，子插件再显式
    // inject remote.sessionEditor；同一层既挂载又 inject 会形成启动循环。
    function 注册界面(ctx) {
        const 隐藏管理器 = 创建隐藏管理器();
        隐藏管理器.注册(ctx);
        ctx.effect(() => () => { 隐藏管理器.清理(); 弹窗.清理(); });

        ctx.slots.inject('conversation.chat.user-actions', () => ctx.slots.register({
          name: 'conversation.chat.user-actions', id: 'session-editor.round-actions', order: 10,
        }, (属性) => 回合操作(属性, ctx, 隐藏管理器)));
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay', id: 'session-editor.operation-dialog', order: 3,
        }, 操作弹窗));
        ctx.slots.inject('contextMenu.icon', () => {
          ctx.slots.register({ name: 'contextMenu.icon', key: 'session-editor.删除' }, 菜单图标);
          ctx.slots.register({ name: 'contextMenu.icon', key: 'session-editor.移动' }, 菜单图标);
        });

        ctx.effect(() => ctx.contextMenus.register({
          id: 'session-editor.session-actions', target: 'session', order: 700,
          observe: () => [ctx.workspaces.list],
          resolve: (目标) => {
            const sessionId = 目标?.sessionId || 目标?.id;
            if (typeof sessionId !== 'string') return [];
            const 工作区 = 工作区快照(ctx);
            const 当前IDs = 全部归属(工作区, sessionId);
            const 其它 = 工作区.filter((项) => 工作区标识(项) && !当前IDs.has(工作区标识(项)));
            const 标题 = 目标?.title || 目标?.displayTitle || 目标?.name || sessionId;
            const 动作 = [{
              id: 'delete-session', label: '删除会话', icon: { key: 'session-editor.删除' }, danger: true,
              separatorBefore: true, afterContent: true,
              run: () => 弹窗.打开({
                title: '删除会话', body: '删除会话「' + 标题 + '」？\n\n该操作不可恢复。运行中的工作会停止，界面登记会立即移除；写句柄释放后再物理删除日志。',
                confirmLabel: '永久删除', danger: true, closeOnSuccess: true,
                run: async (requestId) => {
                  const 值 = await 调用宿主(ctx, { op: 'delete-session', requestId, sessionId });
                  return 值.message || '会话已删除。';
                },
              }),
            }];
            动作.unshift({
              id: 'move-session', label: '移动会话', icon: { key: 'session-editor.移动' }, afterContent: true,
              children: 其它.length > 0 ? 其它.map((项) => ({
                id: 'move-to-' + 工作区标识(项), label: 项.title || 项.path || 工作区标识(项),
                run: () => 弹窗.打开({
                  title: '移动会话', body: '把会话「' + 标题 + '」移动到工作区「' + (项.title || 项.path || 工作区标识(项)) + '」？',
                  confirmLabel: '移动',
                  run: async (requestId) => {
                    const 最新 = 工作区快照(ctx);
                    const 目标工作区 = 最新.find((候选) => 工作区标识(候选) === 工作区标识(项));
                    if (!目标工作区) throw new Error('目标工作区已不存在');
                    if (全部归属(最新, sessionId).has(工作区标识(项))) return '会话已经在目标工作区。';
                    const 值 = await 调用宿主(ctx, {
                      op: 'move-session', requestId, sessionId, workspaceId: 工作区标识(项),
                    });
                    return 值.message || '会话已移动。';
                  },
                }),
              })) : [{ id: 'move-none', label: 工作区.length === 0 ? '（工作区列表尚未加载）' : '（没有其它工作区）', disabled: true }],
            });
            return 动作;
          },
        }));
    }

    return {
      inject: ['remote'],
      async apply(ctx) {
        await ctx.remote.$mount(远程贡献);
        await ctx.plugin({
          name: 'dsh-session-editor.ui',
          inject: ['slots', 'sessions', 'remote.sessionEditor', 'contextMenus', 'workspaces', 'uiConversation'],
          apply: 注册界面,
        });
      },
    };
  },
});
