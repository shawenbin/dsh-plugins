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
        op: { type: 'string', enum: ['round-info', 'delete-round', 'edit-round', 'edit-from-round', 'delete-session', 'move-session'] },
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
    const 编解码 = (类型符号, JSON模式) => ({
      mode: 'strict', typeSymbol: 类型符号, jsonSchema: JSON模式, create: () => ({ parse: (值) => 值 }),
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

    async function 调用宿主(宿主, 载荷) {
      // mutation 不设置备用通道：传输结果未知时换通道重发可能重复修改历史。
      const 回复 = await 宿主.remote.sessionEditor.execute(载荷);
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
      let 当前宿主 = null;

      const 定义 = {
        kind: 'session-editor.hidden-message', target: 'chat',
        match(事件) {
          // 仅兼容旧版传输留下的事件；新版 RPC 不再产生 command/run/done。
          if (事件.type === 'command/run' && 事件.data?.name === 'se') {
            const 命令标识 = String(事件.data.commandId ?? '');
            if (命令标识) 旧命令.add(命令标识);
            return { id: 'session-editor-old-command-' + 命令标识, role: 'start', exclusive: true };
          }
          if (事件.type === 'command/done' && 旧命令.has(String(事件.data?.commandId))) {
            const 命令标识 = String(事件.data.commandId);
            旧命令.delete(命令标识);
            return { id: 'session-editor-old-command-' + 命令标识, role: 'start', exclusive: true };
          }
          if (!隐藏事件.has(事件)) return null;
          return { id: 'session-editor-hidden-' + 事件.seq + '-' + 事件.time, role: 'start', exclusive: true };
        },
        start: (_上下文, 命中) => ({ seq: 命中.event.seq }),
        update: (上下文) => 上下文.state,
        buildViewNode: () => null,
      };
      function 注册(宿主) {
        当前宿主 = 宿主;
        if (隐藏注销 === null) 隐藏注销 = 宿主.uiConversation.events.register(定义);
      }
      function 安排重建() {
        if (重建待排 || 当前宿主 === null) return;
        重建待排 = true;
        queueMicrotask(() => {
          重建待排 = false;
          const 宿主 = 当前宿主;
          if (宿主 === null) return;
          if (隐藏注销 !== null) { try { 隐藏注销(); } catch { /* 已释放 */ } }
          隐藏注销 = null;
          注册(宿主);
        });
      }
      const 取事件 = (项) => (项 && 项.event) || 项;
      const 消息载荷 = (事件) => 事件?.data;
      const 是替换 = (事件) => 事件?.type === 'user/message'
        && String(消息载荷(事件)?.id ?? '').startsWith('session-editor-')
        && (消息载荷(事件)?.source?.sessionEditor?.version === 1
          || (事件.surfaceOp !== 'append' && 事件.surfaceOp?.op === 'replace'));
      const 是墓碑 = (事件) => {
        if (!是替换(事件)) return false;
        const 消息 = 消息载荷(事件);
        if (消息?.source?.sessionEditor?.tombstone === true) return true;
        // 兼容 0.3.x 已写入的用户占位气泡；编辑后的正常提问不能隐藏。
        return 事件.type === 'user/message' && (消息?.content || []).some((块) =>
          块?.type === 'text' && 块.text === '（这一轮对话已被用户删除，不要再引用它。）');
      };

      function 完整区间(事件列表, 替换) {
        const 操作 = 替换.surfaceOp;
        const 元数据 = 消息载荷(替换)?.source?.sessionEditor;
        if (元数据?.version === 1 && Number.isSafeInteger(元数据.startSeq) && Number.isSafeInteger(元数据.endSeq)) {
          return { startSeq: 元数据.startSeq, endSeq: 元数据.endSeq };
        }
        if (操作 === undefined || 操作 === 'append' || 操作.op !== 'replace') return undefined;
        // 兼容 v0.1 替换事件：surface 区间不是整轮区间时，用同 turn 事件补齐。
        const 表面 = 事件列表.filter((事件) => 事件.seq >= 操作.startSeq && 事件.seq <= 操作.endSeq);
        const 轮次 = new Set(表面.map((事件) => 事件.data?.turn).filter((轮次号) => typeof 轮次号 === 'number'));
        if (轮次.size !== 1) return { startSeq: 操作.startSeq, endSeq: 操作.endSeq };
        const 轮次号 = 轮次.values().next().value;
        const 相关 = 事件列表.filter((事件) => (事件.seq >= 操作.startSeq && 事件.seq <= 操作.endSeq) || 事件.data?.turn === 轮次号);
        return {
          startSeq: Math.min(...相关.map((事件) => 事件.seq), 操作.startSeq),
          endSeq: Math.max(...相关.map((事件) => 事件.seq), 操作.endSeq),
        };
      }
      function 同步(宿主, 会话标识) {
        const 状态 = 会话.get(会话标识);
        const 来源 = 状态?.来源;
        if (!状态 || !来源) return;
        const 窗口 = 来源.getSnapshot();
        if (状态.修订 === 窗口.revision) return;
        // 普通流式 append 只扫描新增项；只有新 replacement 或整窗变化才重建索引。
        if (状态.修订 >= 0 && 窗口.change?.kind === 'append') {
          const 新增 = (窗口.change.entries || []).map(取事件).filter(Boolean);
          if (!新增.some(是替换)) {
            let 变化 = false;
            for (const 事件 of 新增) {
              if (!状态.区间列表.some((区间) => 事件.seq >= 区间.startSeq && 事件.seq <= 区间.endSeq)) continue;
              if (!状态.目标集.has(事件)) { 状态.目标集.add(事件); 隐藏事件.add(事件); 变化 = true; }
            }
            状态.修订 = 窗口.revision;
            if (变化) 安排重建();
            return;
          }
        }
        const 事件列表 = (窗口.entries || []).map(取事件).filter((事件) => 事件 && typeof 事件 === 'object');
        const 替换事件列表 = 事件列表.filter(是替换);
        const 区间列表 = 替换事件列表.map((替换) => 完整区间(事件列表, 替换)).filter((区间) => 区间 !== undefined);
        // 删除墓碑本身也不进入聊天；正常编辑 replacement 仍作为新提问显示。
        const 新目标 = new Set(替换事件列表.filter(是墓碑));
        for (const 事件 of 事件列表) {
          if (区间列表.some((区间) => 事件.seq >= 区间.startSeq && 事件.seq <= 区间.endSeq)) 新目标.add(事件);
        }
        let 变化 = false;
        for (const 事件 of 事件列表) {
          const 应隐藏 = 新目标.has(事件);
          if (隐藏事件.has(事件) !== 应隐藏) 变化 = true;
          if (应隐藏) 隐藏事件.add(事件); else 隐藏事件.delete(事件);
        }
        状态.目标集 = 新目标;
        状态.区间列表 = 区间列表;
        状态.修订 = 窗口.revision;
        // 普通 prepend/append 没有改变隐藏集合时，不重建整个 Conversation definition。
        if (变化) 安排重建();
      }
      return {
        注册,
        监听(宿主, 会话标识) {
          const 来源 = 宿主.sessions.binding(会话标识)?.eventSource;
          const 旧状态 = 会话.get(会话标识);
          if (旧状态?.来源 === 来源) { 旧状态.观察者数 += 1; 同步(宿主, 会话标识); return; }
          try { 旧状态?.退订?.(); } catch { /* 旧 binding 已释放 */ }
          for (const 事件 of 旧状态?.目标集 || []) 隐藏事件.delete(事件);
          const 状态 = { 来源, 修订: -1, 目标集: new Set(), 区间列表: [], 观察者数: (旧状态?.观察者数 ?? 0) + 1, 退订: undefined };
          会话.set(会话标识, 状态);
          状态.退订 = 来源?.subscribe(() => 同步(宿主, 会话标识));
          同步(宿主, 会话标识);
        },
        取消监听(会话标识) {
          const 状态 = 会话.get(会话标识);
          if (!状态) return;
          状态.观察者数 -= 1;
          if (状态.观察者数 > 0) return;
          try { 状态.退订?.(); } catch { /* 旧 binding 已释放 */ }
          // Map/source 强引用必须释放；WeakSet 标记保留，避免最后一个按钮卸载后旧删除行复活。
          会话.delete(会话标识);
        },
        隐藏范围(会话标识, 起始序号, 结束序号) {
          const 状态 = 会话.get(会话标识);
          if (!状态) return;
          if (!状态.区间列表.some((区间) => 区间.startSeq === 起始序号 && 区间.endSeq === 结束序号)) {
            状态.区间列表.push({ startSeq: 起始序号, endSeq: 结束序号 });
          }
          const 绑定 = 当前宿主?.sessions.binding(会话标识);
          const 事件列表 = (绑定?.eventSource.getSnapshot().entries || []).map(取事件);
          let 变化 = false;
          for (const 事件 of 事件列表) {
            if (事件.seq < 起始序号 || 事件.seq > 结束序号 || 状态.目标集.has(事件)) continue;
            状态.目标集.add(事件); 隐藏事件.add(事件); 变化 = true;
          }
          if (变化) 安排重建();
        },
        清理() {
          if (隐藏注销 !== null) { try { 隐藏注销(); } catch { /* 已释放 */ } }
          隐藏注销 = null;
          for (const 状态 of 会话.values()) { try { 状态.退订?.(); } catch { /* 已释放 */ } }
          会话.clear(); 旧命令.clear(); 当前宿主 = null;
        },
        // 测试只读出口，不参与运行逻辑。
        内部状态: (会话标识) => 会话.get(会话标识),
      };
    }

    function 回合操作(属性, 宿主, 隐藏管理器) {
      const 消息ID = 属性.messageId;
      const 会话ID = 属性.sessionId;
      const [忙碌, 设置忙碌] = React.useState(false);
      const 同步锁 = React.useRef(false);
      const 代际 = React.useRef(0);
      React.useEffect(() => {
        隐藏管理器.监听(宿主, 会话ID);
        return () => 隐藏管理器.取消监听(会话ID);
      }, [会话ID]);
      React.useEffect(() => {
        代际.current += 1; 同步锁.current = false; 设置忙碌(false);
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
          const 值 = await 调用宿主(宿主, { op: 'delete-round', requestId: 请求标识(), sessionId: 会话ID, messageId: 消息ID });
          if (代际.current !== 标记) return;
          const 提示 = 隐藏结果(值);
          if (提示) 弹窗.打开({ 标题: '删除已受理', 结果: 提示, 结果标题: '删除已受理' });
        } catch (原因) {
          console.error('[session-editor] 删除轮次失败', 原因);
          if (代际.current === 标记) {
            弹窗.打开({ 标题: '删除失败', 结果: String(原因?.message || 原因), 结果标题: '删除失败' });
          }
        } finally {
          if (代际.current === 标记) { 同步锁.current = false; 设置忙碌(false); }
        }
      };
      const 编辑 = async () => {
        if (同步锁.current) return;
        同步锁.current = true;
        const 标记 = ++代际.current;
        设置忙碌(true);
        try {
          const 值 = await 调用宿主(宿主, { op: 'round-info', sessionId: 会话ID, messageId: 消息ID });
          if (代际.current !== 标记) return;
          弹窗.打开({
            标题: '从此轮截断并重新提问', 编辑器: { 文本: String(值.round?.prompt || '') },
            确认文案: '删除旧后缀并重新提问',
            执行: async (请求标识, 输入) => {
              const 结果 = await 调用宿主(宿主, {
                op: 'edit-from-round', requestId: 请求标识, sessionId: 会话ID, messageId: 消息ID,
                text: 输入.文本, clientTimeZone: 输入.clientTimeZone,
              });
              return 隐藏结果(结果);
            },
          });
        } catch (原因) {
          console.error('[session-editor] 读取轮次失败', 原因);
          if (代际.current === 标记) {
            const 消息 = String(原因?.message || 原因);
            弹窗.打开({ 标题: '无法编辑这一轮', 结果: 消息, 结果标题: '操作失败' });
          }
        } finally {
          if (代际.current === 标记) { 同步锁.current = false; 设置忙碌(false); }
        }
      };

      // extraActions 已位于复制按钮之后，不能再用负 order 把它拉回左侧。
      return h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '8px' } },
        h(图标按钮, { 标题: '从此轮截断并重新提问', 图形: 图标.编辑, 禁用: 忙碌, 点击: 编辑 }),
        h(图标按钮, { 标题: '删除这一轮对话', 图形: 图标.删除, 禁用: 忙碌, 点击: 删除 }),
      );
    }

    /** shell.overlay 使用的插件私有 observable；菜单关闭不会带走确认流程。 */
    const 弹窗 = {
      当前: null, 序号: 0, 监听: new Set(),
      发布() { for (const 监听函数 of this.监听) 监听函数(); },
      打开(配置) { this.当前 = { ...配置, 请求标识: 配置.请求标识 ?? 请求标识(), 序号: ++this.序号, 忙碌: false, 错误: null, 结果: 配置.结果 ?? null }; this.发布(); },
      关闭() { if (this.当前?.忙碌) return; this.当前 = null; this.发布(); },
      // 成功即关闭用于"成功后不需要再让用户确认一次"的操作（整会话删除）：
      // 成功直接关闭，失败仍由调用方写入错误留在面板里。
      完成(结果) {
        if (!this.当前) return;
        if (结果 && !this.当前.成功即关闭) { this.当前 = { ...this.当前, 忙碌: false, 结果: String(结果) }; this.发布(); return; }
        this.当前 = null; this.发布();
      },
      修改(补丁) { if (this.当前) { this.当前 = { ...this.当前, ...补丁 }; this.发布(); } },
      清理() { this.当前 = null; this.监听.clear(); },
    };
    function 操作弹窗() {
      const 当前 = React.useSyncExternalStore((监听函数) => { 弹窗.监听.add(监听函数); return () => 弹窗.监听.delete(监听函数); }, () => 弹窗.当前);
      const 对话框 = React.useRef(null);
      const 关闭按钮 = React.useRef(null);
      const 文本域 = React.useRef(null);
      const [草稿, 设置草稿] = React.useState('');
      React.useEffect(() => {
        if (!当前) return;
        设置草稿(当前.编辑器?.文本 || '');
        const 之前 = document.activeElement;
        return () => { if (之前 && typeof 之前.focus === 'function') 之前.focus(); };
      }, [当前?.序号]);
      React.useEffect(() => {
        if (!当前) return;
        if (当前.忙碌) 对话框.current?.focus();
        else if (当前.编辑器 && !当前.结果) 文本域.current?.focus();
        else 关闭按钮.current?.focus(); // 危险操作默认聚焦取消，结果态聚焦关闭。
      }, [当前?.序号, 当前?.忙碌, 当前?.结果]);
      if (!当前) return null;
      const 确认 = async () => {
        const 请求 = 弹窗.当前;
        if (!请求 || 请求.忙碌 || 请求.结果) return;
        // 第一次提交后永久锁定该弹窗的文本与请求标识，失败重试不能偷偷换载荷。
        const 文本 = 请求.已提交文本 ?? 草稿.trim();
        if (请求.编辑器 && !文本) { 弹窗.修改({ 错误: '新提问不能为空' }); return; }
        弹窗.修改({ 忙碌: true, 错误: null, ...(请求.编辑器 ? { 已提交文本: 文本 } : {}) });
        try {
          const 输入 = 请求.编辑器
            ? { 文本, clientTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }
            : undefined;
          const 结果 = await 请求.执行(请求.请求标识, 输入);
          if (弹窗.当前?.序号 !== 请求.序号) return;
          弹窗.完成(结果);
        } catch (原因) {
          if (弹窗.当前?.序号 === 请求.序号) 弹窗.修改({ 忙碌: false, 错误: String(原因?.message || 原因) });
        }
      };
      const 键盘 = (键盘事件) => {
        if (键盘事件.key === 'Escape') { 键盘事件.preventDefault(); 弹窗.关闭(); }
        if (键盘事件.key !== 'Tab') return;
        const 节点 = [...(对话框.current?.querySelectorAll('button:not([disabled]), textarea, [tabindex="0"]') || [])];
        if (节点.length === 0) { 键盘事件.preventDefault(); 对话框.current?.focus(); return; }
        const 第一 = 节点[0], 最后 = 节点[节点.length - 1];
        if (键盘事件.shiftKey && document.activeElement === 第一) { 键盘事件.preventDefault(); 最后.focus(); }
        else if (!键盘事件.shiftKey && document.activeElement === 最后) { 键盘事件.preventDefault(); 第一.focus(); }
      };
      return h('div', {
        style: { position: 'fixed', inset: 0, zIndex: 10000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px', background: 'color-mix(in srgb, var(--dsw-alias-label-primary) 28%, transparent)', pointerEvents: 'auto' },
        onMouseDown: (鼠标事件) => { if (鼠标事件.target === 鼠标事件.currentTarget) 弹窗.关闭(); },
      }, h('div', {
        ref: 对话框, role: 'dialog', 'aria-modal': true, 'aria-labelledby': 'session-editor-dialog-title', onKeyDown: 键盘, tabIndex: -1,
        style: { width: 当前.编辑器 ? 'min(560px, 100%)' : 'min(440px, 100%)', maxHeight: 'calc(100vh - 48px)', overflow: 'auto', padding: '20px', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 'var(--dsw-radius-md, 10px)', background: 'var(--dsw-alias-bg-overlay)', boxShadow: 'var(--dsw-elevation-panel)', color: 'var(--dsw-alias-label-primary)' },
      },
        h('h2', { id: 'session-editor-dialog-title', style: { margin: '0 0 10px', fontSize: '17px' } }, 当前.结果 ? (当前.结果标题 || '操作已受理') : 当前.标题),
        当前.结果
          ? h('div', { style: { color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.6, whiteSpace: 'pre-wrap' } }, 当前.结果)
          : 当前.编辑器
            ? h('div', null,
              h('div', { style: { marginBottom: '8px', color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.6 } },
                '从这一轮开始删除旧提问、回答及其后的全部对话，再用新内容重新提问。此操作不会撤销旧对话已经产生的文件或命令副作用。'),
              h('textarea', {
                ref: 文本域, value: 草稿, rows: 6, style: 文本域样式,
                readOnly: 当前.忙碌 || 当前.已提交文本 !== undefined,
                'aria-label': '这一轮的新提问',
                onChange: (输入事件) => 设置草稿(输入事件.target.value),
                onKeyDown: (键事件) => {
                  if (键事件.key === 'Enter' && (键事件.ctrlKey || 键事件.metaKey)) { 键事件.preventDefault(); void 确认(); }
                },
              }),
            )
            : h('div', { style: { color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.6, whiteSpace: 'pre-wrap' } }, 当前.正文),
        当前.忙碌 ? h('div', { role: 'status', style: { marginTop: '12px', color: 'var(--dsw-alias-label-secondary)' } }, '正在处理…') : null,
        当前.错误 ? h('div', { role: 'alert', style: { ...错误样式, marginTop: '12px' } }, 当前.错误) : null,
        h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '18px' } },
          h('button', { ref: 关闭按钮, type: 'button', style: 次要按钮样式, disabled: 当前.忙碌, onClick: () => 弹窗.关闭() }, 当前.结果 ? '关闭' : '取消'),
          当前.结果 ? null : h('button', {
            type: 'button', style: 当前.危险 ? 危险按钮样式 : 主要按钮样式, disabled: 当前.忙碌, onClick: 确认,
          }, 当前.编辑器 && 当前.已提交文本 !== undefined ? '重试重新提问' : 当前.确认文案),
        ),
      ));
    }

    function 菜单图标(属性) {
      const 键 = 属性?.icon?.key;
      return h('span', {
        style: { display: 'inline-flex', alignItems: 'center', width: '16px', height: '16px' },
        dangerouslySetInnerHTML: { __html: 键 === 'session-editor.移动' ? 图标.菜单移动 : 图标.菜单删除 },
      });
    }
    const 工作区标识 = (项) => 项?.workspaceId || 项?.id;
    function 工作区快照(宿主) {
      try { return 宿主.workspaces.list.getSnapshot().items || []; } catch { return []; }
    }
    function 全部归属(工作区, 会话标识) {
      return new Set(工作区.filter((项) => (项.sessionIds || []).includes(会话标识)).map(工作区标识));
    }

    // Remote namespace 是独立 Cordis Service。父插件先挂载，子插件再显式
    // inject remote.sessionEditor；同一层既挂载又 inject 会形成启动循环。
    function 注册界面(宿主) {
        const 隐藏管理器 = 创建隐藏管理器();
        隐藏管理器.注册(宿主);
        宿主.effect(() => () => { 隐藏管理器.清理(); 弹窗.清理(); });

        宿主.slots.inject('conversation.chat.user-actions', () => 宿主.slots.register({
          name: 'conversation.chat.user-actions', id: 'session-editor.round-actions', order: 10,
        }, (属性) => 回合操作(属性, 宿主, 隐藏管理器)));
        宿主.slots.inject('shell.overlay', () => 宿主.slots.register({
          name: 'shell.overlay', id: 'session-editor.operation-dialog', order: 3,
        }, 操作弹窗));
        宿主.slots.inject('contextMenu.icon', () => {
          宿主.slots.register({ name: 'contextMenu.icon', key: 'session-editor.删除' }, 菜单图标);
          宿主.slots.register({ name: 'contextMenu.icon', key: 'session-editor.移动' }, 菜单图标);
        });

        宿主.effect(() => 宿主.contextMenus.register({
          id: 'session-editor.session-actions', target: 'session', order: 700,
          observe: () => [宿主.workspaces.list],
          resolve: (目标) => {
            const 会话标识 = 目标?.sessionId || 目标?.id;
            if (typeof 会话标识 !== 'string') return [];
            const 工作区 = 工作区快照(宿主);
            const 当前标识集 = 全部归属(工作区, 会话标识);
            const 其它 = 工作区.filter((项) => 工作区标识(项) && !当前标识集.has(工作区标识(项)));
            const 标题 = 目标?.title || 目标?.displayTitle || 目标?.name || 会话标识;
            const 动作 = [{
              id: 'delete-session', label: '删除会话', icon: { key: 'session-editor.删除' }, danger: true,
              separatorBefore: true, afterContent: true,
              run: () => 弹窗.打开({
                标题: '删除会话', 正文: '删除会话「' + 标题 + '」？\n\n该操作不可恢复。运行中的工作会停止，界面登记会立即移除；写句柄释放后再物理删除日志。',
                确认文案: '永久删除', 危险: true, 成功即关闭: true,
                执行: async (请求标识) => {
                  const 值 = await 调用宿主(宿主, { op: 'delete-session', requestId: 请求标识, sessionId: 会话标识 });
                  return 值.message || '会话已删除。';
                },
              }),
            }];
            动作.unshift({
              id: 'move-session', label: '移动会话', icon: { key: 'session-editor.移动' }, afterContent: true,
              children: 其它.length > 0 ? 其它.map((项) => ({
                id: 'move-to-' + 工作区标识(项), label: 项.title || 项.path || 工作区标识(项),
                run: () => 弹窗.打开({
                  标题: '移动会话', 正文: '把会话「' + 标题 + '」移动到工作区「' + (项.title || 项.path || 工作区标识(项)) + '」？',
                  确认文案: '移动',
                  执行: async (请求标识) => {
                    const 最新 = 工作区快照(宿主);
                    const 目标工作区 = 最新.find((候选) => 工作区标识(候选) === 工作区标识(项));
                    if (!目标工作区) throw new Error('目标工作区已不存在');
                    if (全部归属(最新, 会话标识).has(工作区标识(项))) return '会话已经在目标工作区。';
                    const 值 = await 调用宿主(宿主, {
                      op: 'move-session', requestId: 请求标识, sessionId: 会话标识, workspaceId: 工作区标识(项),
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
      async apply(宿主) {
        await 宿主.remote.$mount(远程贡献);
        await 宿主.plugin({
          name: 'dsh-session-editor.ui',
          inject: ['slots', 'sessions', 'remote.sessionEditor', 'contextMenus', 'workspaces', 'uiConversation'],
          apply: 注册界面,
        });
      },
    };
  },
});
