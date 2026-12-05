window.__ModuleLoader__.load({
  id: 'dsh-session-editor',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    const 文案 = {
      删除: '删除这一轮对话',
      编辑: '编辑后立即重新提问',
      确认删除: '再次点击确认删除',
    };

    const 图标 = {
      编辑: '<svg viewBox="0 0 16 16" width="22" height="22" fill="none" stroke="currentColor"'
        + ' stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round">'
        + '<path d="M11.2 2.4a1.45 1.45 0 0 1 2.05 2.05L5.4 12.3l-2.75.6.6-2.75z"/></svg>',
      删除: '<svg viewBox="0 0 16 16" width="22" height="22" fill="none" stroke="currentColor"'
        + ' stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round">'
        + '<path d="M2.6 4.4h10.8M6.2 4.4V2.9h3.6v1.5M4 4.4l.65 8.3h6.7L12 4.4M6.6 6.9v3.4M9.4 6.9v3.4"/></svg>',
      菜单删除: '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor"'
        + ' stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round">'
        + '<path d="M2.6 4.4h10.8M6.2 4.4V2.9h3.6v1.5M4 4.4l.65 8.3h6.7L12 4.4M6.6 6.9v3.4M9.4 6.9v3.4"/></svg>',
      菜单移动: '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor"'
        + ' stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round">'
        + '<path d="M2.4 8h8.6M8.2 4.9 11.3 8l-3.1 3.1"/><path d="M13.6 3.4v9.2"/></svg>',
    };

    const 行容器样式 = {
      display: 'inline-flex',
      alignItems: 'center',
      // 原生 .actions 的兄弟间距是 8px（MessageIconActions.module.css 的 gap）
      gap: '8px',
      order: '-1',
    };

    /** 与原生图标行同规格的按钮外观（28px 方形、6px 内边距、圆角、悬停变色）。 */
    const 图标按钮样式 = {
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      width: 'calc(28px + var(--dsh-content-font-delta, 0px))',
      height: 'calc(28px + var(--dsh-content-font-delta, 0px))',
      padding: '6px',
      border: 'none',
      borderRadius: 'var(--dsw-radius-sm)',
      background: 'transparent',
      color: 'var(--dsw-alias-label-tertiary)',
      cursor: 'pointer',
    };

    /** 编辑面板：贴着图标行向上弹出，限制在聊天列宽度内，避免压到左侧会话列表。 */
    const 编辑面板样式 = {
      position: 'absolute',
      bottom: 'calc(100% + 8px)',
      right: 0,
      zIndex: 1000,
      width: 'min(520px, calc(100vw - 380px))',
      maxWidth: 'calc(100vw - 380px)',
      maxHeight: '60vh',
      overflow: 'auto',
      padding: '10px',
      border: '1px solid var(--dsw-alias-border-l2)',
      borderRadius: 'var(--dsw-radius-md, 8px)',
      background: 'var(--dsw-alias-bg-base)',
      boxShadow: 'var(--dsw-elevation-panel, 0 8px 24px rgba(0, 0, 0, 0.28))',
      textAlign: 'left',
    };

    const 文本域样式 = {
      width: '100%',
      boxSizing: 'border-box',
      resize: 'vertical',
      padding: '8px',
      font: 'inherit',
      fontSize: 'var(--dsh-content-font-size-secondary, 13px)',
      lineHeight: 1.5,
      color: 'var(--dsw-alias-label-primary)',
      border: '1px solid var(--dsw-alias-border-l2)',
      borderRadius: 'var(--dsw-radius-sm)',
      background: 'var(--dsw-alias-bg-base)',
    };

    const 次要按钮样式 = {
      padding: '5px 12px',
      border: '1px solid var(--dsw-alias-border-l2)',
      borderRadius: 'var(--dsw-radius-sm)',
      background: 'transparent',
      color: 'var(--dsw-alias-label-secondary)',
      cursor: 'pointer',
    };

    const 主要按钮样式 = {
      ...次要按钮样式,
      border: 'none',
      // 不依赖可能缺失/低对比度的主题 token，保证文字始终可读。
      background: '#2563eb',
      color: '#ffffff',
      fontWeight: 600,
    };

    const 危险按钮样式 = {
      ...次要按钮样式,
      border: 'none',
      background: 'var(--dsw-alias-label-error, #d93025)',
      color: '#fff',
    };

    /** 行内错误提示：不使用 window.alert（桌面渲染器里会被静默吞掉）。 */
    const 错误样式 = {
      position: 'absolute',
      bottom: 'calc(100% + 6px)',
      right: 0,
      zIndex: 31,
      maxWidth: '360px',
      padding: '6px 8px',
      borderRadius: 'var(--dsw-radius-sm)',
      background: 'var(--dsw-alias-label-error, #d93025)',
      color: '#fff',
      fontSize: '12px',
      lineHeight: 1.4,
      whiteSpace: 'pre-wrap',
    };

    /** 行内删除确认条。 */
    const 确认条样式 = {
      position: 'absolute',
      bottom: 'calc(100% + 6px)',
      right: 0,
      zIndex: 30,
      display: 'flex',
      alignItems: 'center',
      gap: '8px',
      padding: '6px 8px',
      border: '1px solid var(--dsw-alias-border-l2)',
      borderRadius: 'var(--dsw-radius-sm)',
      background: 'var(--dsw-alias-bg-base)',
      boxShadow: 'var(--dsw-elevation-panel)',
      whiteSpace: 'nowrap',
    };

    /** 带悬停反馈的图标按钮。 */
    function 图标按钮(属性) {
      const [悬停中, 设置悬停] = React.useState(false);
      const 启用 = !属性.禁用;
      const 样式 = {
        ...图标按钮样式,
        background: 悬停中 && 启用 ? 'var(--dsw-alias-interactive-bg-hover)' : 'transparent',
        color: 悬停中 && 启用 ? 'var(--dsw-alias-label-secondary)' : 'var(--dsw-alias-label-tertiary)',
        ...(启用 ? {} : { opacity: '0.5', cursor: 'default' }),
      };
      return h('button', {
        type: 'button',
        title: 属性.标题,
        'aria-label': 属性.标题,
        style: 样式,
        disabled: 属性.禁用,
        onClick: 属性.点击,
        onMouseEnter: () => 设置悬停(true),
        onMouseLeave: () => 设置悬停(false),
        dangerouslySetInnerHTML: { __html: 属性.图形 },
      });
    }

    /** 通过斜杠命令通道调用一次 Host 侧操作。 */
    async function 调用宿主(ctx, 会话ID, 载荷) {
      const 命令行 = '/se ' + encodeURIComponent(JSON.stringify(载荷));
      const 执行命令 = ctx.remote && ctx.remote.commands && ctx.remote.commands.execute;
      if (typeof 执行命令 === 'function') {
        try {
          const 结果 = await 执行命令(会话ID, 命令行, []);
          if (结果 && typeof 结果 === 'object' && 'ok' in 结果) {
            if (!结果.ok) {
              const 失败 = 结果.error || {};
              return { kind: 'error', text: String(失败.message || 失败.code || '请求失败') };
            }
            const 执行结果 = 结果.value && 结果.value.result;
            if (!执行结果) {
              return { kind: 'error', text: 'Host 没有执行该命令（命令未注册、被策略拒绝，或会话不是活动状态）' };
            }
            return 执行结果;
          }
          if (结果 && typeof 结果 === 'object' && 'result' in 结果) return 结果.result;
          if (结果 === undefined || 结果 === null) {
            return { kind: 'error', text: 'Host 没有执行该命令（未找到 se 命令）' };
          }
        } catch {
          // 落到下面的会话门面备用通道。
        }
      }
      const 绑定 = ctx.sessions && ctx.sessions.binding && ctx.sessions.binding(会话ID);
      const 会话 = 绑定 && 绑定.session;
      if (!会话 || typeof 会话.command !== 'function') {
        return { kind: 'error', text: '无法连到 Host' };
      }
      try {
        const 命令结果 = await 会话.command(命令行);
        if (命令结果 && 命令结果.ok === false) {
          const 失败 = 命令结果.error || {};
          return { kind: 'error', text: String(失败.message || 失败.code || '会话命令执行失败') };
        }
        const 值 = 命令结果 && 命令结果.value;
        if (值 && 值.matched === false) {
          return { kind: 'error', text: 'Host 上没有找到 se 命令（matched=false）' };
        }
        return { kind: 'success' };
      } catch (错误) {
        return { kind: 'error', text: String((错误 && 错误.message) || 错误) };
      }
    }

    /**
     * 被删除的消息标识（UUID 全局唯一）。客户端的讲义是 append-only 的：
     * Host 的 surfaceOp 替换只影响模型上下文，不会删掉聊天界面里的旧行。
     * 这里注册一个“隐藏定义”，在 chat 目标上独占这些事件并返回空节点，
     * 于是重建时对应行不再生成；标识/时间戳持久化到 localStorage，刷新后仍隐藏。
     */
    const 已删消息标识 = new Set();
    /** 被删轮次内所有事件的 time（毫秒级全局唯一），用于隐藏工具、过程、完成状态等非消息行。 */
    const 已删事件时间 = new Set();
    /** 本插件内部 `se` 命令的 commandId；这些传输命令不应显示成聊天记录里的命令行。 */
    const 内部命令 = new Set();
    const 已删存储键 = 'session-editor.deleted-messages';
    const 已删时间键 = 'session-editor.deleted-times';
    try {
      const 已存 = JSON.parse(localStorage.getItem(已删存储键) || '[]');
      if (Array.isArray(已存)) {
        for (const 标识 of 已存) if (typeof 标识 === 'string') 已删消息标识.add(标识);
      }
      const 已存时间 = JSON.parse(localStorage.getItem(已删时间键) || '[]');
      if (Array.isArray(已存时间)) {
        for (const 时间 of 已存时间) if (typeof 时间 === 'number') 已删事件时间.add(时间);
      }
    } catch {
      // 本地存储不可用时只影响刷新后的隐藏持久性。
    }

    const 隐藏定义 = {
      kind: 'session-editor.hidden-message',
      target: 'chat',
      match(event) {
        // 内部 `se` 命令只是界面到 Host 的传输通道，不生成聊天行。
        if (event.type === 'command/run' && event.data && event.data.name === 'se') {
          const 命令ID = String(event.data.commandId ?? '');
          if (命令ID !== '') 内部命令.add(命令ID);
          return { id: 'session-editor-hidden-command-' + 命令ID, role: 'start', exclusive: true };
        }
        if (event.type === 'command/done' && event.data && 内部命令.has(String(event.data.commandId))) {
          return { id: 'session-editor-hidden-command-' + event.data.commandId, role: 'start', exclusive: true };
        }
        // 被删轮次里的一切事件（含工具调用/结果、step/turn 过程、完成用时）按时间戳整体隐藏。
        if (typeof event.time === 'number' && 已删事件时间.has(event.time)) {
          return { id: 'session-editor-hidden-time-' + event.time, role: 'start', exclusive: true };
        }
        if (event.surfaceOp !== 'append') return null;
        let 标识;
        if (event.type === 'user/message') 标识 = event.data && event.data.id;
        else if (event.type === 'assistant/message') 标识 = event.data && event.data.message && event.data.message.id;
        if (typeof 标识 !== 'string' || !已删消息标识.has(标识)) return null;
        return { id: 'session-editor-hidden-' + 标识, role: 'start', exclusive: true };
      },
      start: (_context, match) => ({ seq: match.event.seq }),
      update: (context) => context.state,
      buildViewNode: () => null,
    };
    let 隐藏注销 = null;
    function 注册隐藏(ctx) {
      try {
        if (隐藏注销 === null && ctx.uiConversation && ctx.uiConversation.events
          && typeof ctx.uiConversation.events.register === 'function') {
          隐藏注销 = ctx.uiConversation.events.register(隐藏定义);
        }
      } catch (错误) {
        console.error('[session-editor] 隐藏定义注册失败', 错误);
      }
    }
    /** 记下被删轮次的标识与时间戳，并触发一次定义重建，让已渲染的节点立即消失。 */
    function 隐藏已删消息(ctx, 删除信息) {
      const 标识列表 = (删除信息 && 删除信息.ids) || [];
      const 时间列表 = (删除信息 && 删除信息.times) || [];
      let 变化 = false;
      for (const 标识 of 标识列表) {
        if (typeof 标识 === 'string' && !已删消息标识.has(标识)) {
          已删消息标识.add(标识);
          变化 = true;
        }
      }
      for (const 时间 of 时间列表) {
        if (typeof 时间 === 'number' && !已删事件时间.has(时间)) {
          已删事件时间.add(时间);
          变化 = true;
        }
      }
      if (!变化) return;
      try {
        localStorage.setItem(已删存储键, JSON.stringify([...已删消息标识]));
        localStorage.setItem(已删时间键, JSON.stringify([...已删事件时间]));
      } catch {
        // 写不进去时仅失去刷新后的隐藏持久性。
      }
      if (隐藏注销 !== null) {
        try { 隐藏注销(); } catch { /* 旧定义已经释放 */ }
        隐藏注销 = null;
      }
      注册隐藏(ctx);
    }
    /** 把 Host 回来的一轮结构（删除和改写共用）解析成整轮隐藏所需的信息。 */
    function 解析整轮(结果) {
      try {
        const 值 = JSON.parse(String((结果 && 结果.text) || ''));
        return {
          ids: Array.isArray(值.ids) ? 值.ids : [],
          times: Array.isArray(值.times) ? 值.times : [],
          prompt: typeof 值.prompt === 'string' ? 值.prompt : '',
          messageId: typeof 值.messageId === 'string' ? 值.messageId : undefined,
          sessionId: typeof 值.sessionId === 'string' ? 值.sessionId : undefined,
          prompts: Array.isArray(值.prompts) ? 值.prompts : [],
        };
      } catch {
        return { ids: [], times: [], prompt: '', prompts: [] };
      }
    }

    /** 已知的轮次原文：按助手回答的消息 id 记录，供编辑面板预填与刷新后恢复。 */
    const 已知原文 = new Map();
    const 原文存储键 = 'session-editor.round-prompts';
    try {
      const 已存原文 = JSON.parse(localStorage.getItem(原文存储键) || '{}');
      if (已存原文 !== null && typeof 已存原文 === 'object') {
        for (const [标识, 文本] of Object.entries(已存原文)) {
          if (typeof 文本 === 'string') 已知原文.set(标识, 文本);
        }
      }
    } catch {
      // 本地存储不可用时仅影响刷新后的预填。
    }
    function 取已记原文(消息标识) {
      return 已知原文.get(消息标识) || '';
    }
    function 记住原文(消息标识, 原文) {
      if (typeof 消息标识 !== 'string' || 原文 === '' || 已知原文.get(消息标识) === 原文) return;
      已知原文.set(消息标识, 原文);
      try {
        localStorage.setItem(原文存储键, JSON.stringify(Object.fromEntries(已知原文)));
      } catch {
        // 写不进去时仅失去刷新后的预填。
      }
    }

    /** 每个会话只补齐一次时间戳（刷新后重新补齐）。 */
    const 已补齐会话 = new Set();
    async function 补齐被删时间戳(ctx, 会话ID) {
      if (typeof 会话ID !== 'string' || 已补齐会话.has(会话ID)) return;
      已补齐会话.add(会话ID);
      if (已删消息标识.size === 0) return;
      try {
        const 结果 = await 调用宿主(ctx, 会话ID, { op: 'deleted-times', sessionId: 会话ID });
        if (!结果 || 结果.kind !== 'success') return;
        const 值 = JSON.parse(String(结果.text || ''));
        if (Array.isArray(值.prompts)) {
          for (const 条目 of 值.prompts) {
            if (条目 && typeof 条目.id === 'string' && typeof 条目.prompt === 'string') 记住原文(条目.id, 条目.prompt);
          }
        }
        if (Array.isArray(值.times) && 值.times.length > 0) {
          隐藏已删消息(ctx, { ids: [], times: 值.times });
        }
      } catch {
        // 补齐失败时保持现状，不阻塞界面。
      }
    }

    function 取会话(ctx, 会话ID) {
      const 绑定 = ctx.sessions && ctx.sessions.binding && ctx.sessions.binding(会话ID);
      return (绑定 && 绑定.session) || undefined;
    }

    /** 从一段已加载窗口里取纯文本。 */
    function 内容文本(内容) {
      if (!Array.isArray(内容)) return '';
      return 内容.filter((块) => 块 && 块.type === 'text' && typeof 块.text === 'string')
        .map((块) => 块.text)
        .join('\n');
    }

    /**
     * 读出当前已加载窗口里的“回答 id → 该轮提问原文”。
     * 只用本地快照，不发任何命令，因此不会在会话日志里留下记录。
     */
    async function 记录已加载消息(ctx, 会话ID) {
      const 结果 = new Map();
      try {
        const 绑定 = ctx.sessions && ctx.sessions.binding && ctx.sessions.binding(会话ID);
        const 源 = 绑定 && 绑定.eventSource;
        if (源 === undefined) return 结果;
        const 窗口 = typeof 源.getSnapshot === 'function' ? 源.getSnapshot() : undefined;
        const 条目 = (窗口 && 窗口.entries) || [];
        let 提问 = '';
        for (const 项 of 条目) {
          const 事件 = (项 && 项.event) || 项;
          if (!事件 || typeof 事件 !== 'object') continue;
          if (事件.type === 'turn/start') { 提问 = ''; continue; }
          if (事件.type === 'user/message') {
            const 消息 = 事件.data && (事件.data.message || 事件.data);
            const 文本 = 内容文本(消息 && 消息.content);
            if (文本 !== '' && !提问) 提问 = 文本;
            continue;
          }
          if (事件.type === 'assistant/message' && 提问 !== '') {
            const 标识 = 事件.data && 事件.data.message && 事件.data.message.id;
            if (typeof 标识 === 'string') 结果.set(标识, { prompt: 提问 });
          }
        }
      } catch (错误) {
        console.error('[session-editor] 读取本地窗口失败', 错误);
      }
      return 结果;
    }

    /**
     * 助手回答图标行里的编辑/删除按钮（assistant-actions 座位，与复制、点赞同一行）。
     * Client 上下文必须显式传入：座位注册为 `(属性) => 回合操作(属性, ctx)`。
     * @param 属性 - 座位给的 messageId（ownerProps）与 sessionId（Session 标准属性）。
     * @param ctx - Client 插件上下文，用于命令通道与 Session 门面。
     */
    function 回合操作(属性, ctx) {
      const 消息ID = 属性.messageId;
      const 会话ID = 属性.sessionId;
      const [忙碌中, 设置忙碌] = React.useState(false);
      const [编辑中, 设置编辑中] = React.useState(false);
      const [草稿, 设置草稿] = React.useState('');
      const [确认删除, 设置确认删除] = React.useState(false);
      const [错误, 设置错误] = React.useState(null);
      React.useEffect(() => { void 补齐被删时间戳(ctx, 会话ID); }, [会话ID]);
      if (typeof 会话ID !== 'string' || typeof 消息ID !== 'string') return null;

      const 执行 = async (操作) => {
        if (忙碌中) return;
        设置忙碌(true);
        设置错误(null);
        try {
          await 操作();
        } catch (错误对象) {
          // 座位组件里的同步/异步异常不会自己冒出来，这里必须显式暴露（行内红字，不依赖原生弹窗）。
          const 文本 = String((错误对象 && 错误对象.message) || 错误对象);
          console.error('[session-editor] 操作失败', 错误对象);
          设置错误(文本);
        } finally {
          设置忙碌(false);
        }
      };

      // Electron 的桌面渲染器不支持原生 confirm，直接返回 false；所以删除用行内二次确认。
      const 删除 = () => {
        if (!确认删除) {
          设置确认删除(true);
          return;
        }
        设置确认删除(false);
        void 执行(async () => {
          const 结果 = await 调用宿主(ctx, 会话ID, { op: 'delete-round', sessionId: 会话ID, messageId: 消息ID });
          if (结果 && 结果.kind === 'error') { 设置错误(结果.text); return; }
          const 整轮 = 解析整轮(结果);
          记住原文(整轮.messageId || 消息ID, 整轮.prompt);
          隐藏已删消息(ctx, 整轮);
        });
      };

      // 编辑面板要预填“这一轮的原文”。原文只从**本地已加载的会话窗口**里读：
      // 列表里存的原文优先，其次从协议事件里找提问消息。绝不走 `se` 命令通道——
      // 命令通道会把每次调用写进会话日志，制造出与对话无关的残留记录。
      const 编辑 = () => void 执行(async () => {
        let 原文 = 取已记原文(消息ID);
        if (原文 === '') {
          const 记录 = await 记录已加载消息(ctx, 会话ID);
          const 命中 = 记录.get(消息ID);
          原文 = 命中 && typeof 命中.prompt === 'string' ? 命中.prompt : '';
        }
        if (原文 === '') {
          设置错误('没读到这一轮的原文：请刷新页面后重试，或直接在上方输入新内容');
        }
        记住原文(消息ID, 原文);
        设置草稿(原文);
        设置编辑中(true);
      });

      // 改写与删除走同一套整轮清理：Host 把这一轮在模型表面上整体替换成新提问，
      // 并把该轮全部事件的消息标识/时间戳回来，界面据此隐藏问题、回答、工具与用时，
      // 随后用新文本重新提问，会话释放时旧轮从磁盘物理清除。
      const 提交编辑 = () => void 执行(async () => {
        const 文本 = 草稿.trim();
        if (文本 === '') return;
        const 结果 = await 调用宿主(ctx, 会话ID, { op: 'edit-round', sessionId: 会话ID, messageId: 消息ID, text: 文本 });
        if (结果 && 结果.kind === 'error') {
          设置错误(结果.text);
          return;
        }
        const 整轮 = 解析整轮(结果);
        记住原文(整轮.messageId || 消息ID, 整轮.prompt);
        隐藏已删消息(ctx, 整轮);
        设置编辑中(false);
        // 先隐藏再提问：新提问落进 Inbox，成为这一轮新的开头。
        const 目标会话ID = 整轮.sessionId || 会话ID;
        const 会话 = 取会话(ctx, 目标会话ID);
        if (会话 && typeof 会话.prompt === 'function') {
          const 回复 = await 会话.prompt([{ type: 'text', text: 文本 }], 'queue');
          if (回复 && 回复.ok === false) {
            设置错误(String(回复.error?.message || '重新提问被拒绝'));
          }
        } else {
          设置错误('已改写完成，但找不到该会话的界面通道，请手动重新发送');
        }
      });

      const 编辑面板 = !编辑中 ? null : h('div', { style: 编辑面板样式 },
        h('div', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-tertiary)', marginBottom: '6px' } },
          '改写这一轮的提问，保存后立即用新内容重新提问：'),
        h('textarea', {
          value: 草稿,
          autoFocus: true,
          rows: 4,
          style: 文本域样式,
          onChange: (事件) => 设置草稿(事件.target.value),
          onKeyDown: (事件) => {
            if (事件.key === 'Escape') { 事件.preventDefault(); 设置编辑中(false); }
            if (事件.key === 'Enter' && (事件.ctrlKey || 事件.metaKey)) { 事件.preventDefault(); 提交编辑(); }
          },
        }),
        h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' } },
          h('button', { type: 'button', style: 次要按钮样式, onClick: () => 设置编辑中(false), disabled: 忙碌中 }, '取消'),
          h('button', { type: 'button', style: 主要按钮样式, onClick: 提交编辑, disabled: 忙碌中 }, '保存并重新提问'),
        ),
      );

      return h('span', { style: { position: 'relative', display: 'inline-flex' } },
        h('span', { style: 行容器样式 },
          h(图标按钮, {
            标题: 文案.编辑,
            图形: 图标.编辑,
            禁用: 忙碌中,
            点击: 编辑,
          }),
          h(图标按钮, {
            标题: 确认删除 ? 文案.确认删除 : 文案.删除,
            图形: 图标.删除,
            禁用: 忙碌中,
            危险: 确认删除,
            点击: 删除,
          }),
        ),
        编辑面板,
        错误 === null ? null : h('div', { style: 错误样式 }, 错误),
        确认删除 === false ? null : h('div', { style: 确认条样式 },
          h('span', { style: { color: 'var(--dsw-alias-label-secondary)', fontSize: '12px' } }, '删除这一轮对话？'),
          h('button', { type: 'button', style: 危险按钮样式, onClick: 删除, disabled: 忙碌中 }, '确认'),
          h('button', { type: 'button', style: 次要按钮样式, onClick: () => 设置确认删除(false), disabled: 忙碌中 }, '取消'),
        ),
      );
    }

    /** 菜单图标渲染器（contextMenu.icon 是 keyed 插槽）。 */
    function 菜单图标(属性) {
      const 图 = 属性 && 属性.icon && 属性.icon.key;
      const 内容 = 图 === 'session-editor.移动' ? 图标.菜单移动 : 图标.菜单删除;
      return h('span', {
        style: { display: 'inline-flex', alignItems: 'center', width: '16px', height: '16px' },
        dangerouslySetInnerHTML: { __html: 内容 },
      });
    }

    /** 取当前 Client 仍然持有引用的第一个会话，用它作为会话级调用的传输通道。 */
    function 活动会话ID(ctx) {
      let 状态;
      try {
        状态 = ctx.sessions && ctx.sessions.list && ctx.sessions.list.get();
      } catch {
        return undefined;
      }
      const 条目列表 = (状态 && (状态.items || 状态.sessions)) || [];
      const 候选 = [];
      for (const 条目 of 条目列表) {
        const 标识 = (条目 && (条目.id || 条目.sessionId)) || 条目;
        if (typeof 标识 === 'string') 候选.push(标识);
      }
      for (const 标识 of 候选) {
        try {
          const 信息 = ctx.sessions.retainInfo(标识).get();
          if (信息 && 信息.referenceCount > 0) return 标识;
        } catch {
          // 读不到的条目直接跳过。
        }
      }
      return undefined;
    }

    function 工作区源(ctx) {
      const 服务 = ctx.workspaces;
      return 服务 && (服务.list || 服务);
    }

    function 工作区列表(ctx) {
      try {
        const 源 = 工作区源(ctx);
        if (!源 || typeof 源.getSnapshot !== 'function') return [];
        const 快照 = 源.getSnapshot();
        const 条目 = (快照 && 快照.items) || [];
        return 条目.filter((项) => 项 && typeof 项.id === 'string');
      } catch {
        return [];
      }
    }

    /** 工作区列表缓存：快照尚未到达时短暂等待推送，不通过聊天命令查询。 */
    let 工作区缓存 = { 时间: 0, 列表: [] };

    async function 取工作区(ctx, _目标会话) {
      const 本地 = 工作区列表(ctx);
      if (本地.length > 0) {
        工作区缓存 = { 时间: Date.now(), 列表: 本地 };
        return 本地;
      }
      if (工作区缓存.列表.length > 0) return 工作区缓存.列表;
      // 等工作区快照首次到达：用命令通道查询会把 JSON 结果作为一行命令记录
      // 留在当前对话里，所以这里只订阅客户端快照。
      const 源 = 工作区源(ctx);
      if (源 && typeof 源.subscribe === 'function') {
        const 列表 = await new Promise((resolve) => {
          let 完成 = false;
          let 计时器;
          let 取消 = () => {};
          const 结束 = (值) => {
            if (完成) return;
            完成 = true;
            try { 取消(); } catch { /* 订阅可能已失效 */ }
            if (计时器 !== undefined) clearTimeout(计时器);
            resolve(值);
          };
          try {
            取消 = 源.subscribe(() => {
              const 当前 = 工作区列表(ctx);
              if (当前.length > 0) 结束(当前);
            });
          } catch {
            // 订阅失败就只等超时。
          }
          计时器 = setTimeout(() => 结束(工作区列表(ctx)), 800);
          const 立即 = 工作区列表(ctx);
          if (立即.length > 0) 结束(立即);
        });
        if (Array.isArray(列表) && 列表.length > 0) {
          工作区缓存 = { 时间: Date.now(), 列表 };
          return 列表;
        }
      }
      return 工作区缓存.列表;
    }

    async function 删除会话(ctx, 目标) {
      const 会话ID = (目标 && (目标.sessionId || 目标.id)) || undefined;
      if (typeof 会话ID !== 'string') {
        window.alert('无法识别该会话');
        return;
      }
      const 标题 = (目标 && (目标.title || 目标.displayTitle || 目标.name)) || 会话ID;
      const 已确认 = window.confirm(
        '删除会话「' + 标题 + '」？\n\n'
        + '该会话的所有记录将从磁盘删除，不可恢复。'
      );
      if (!已确认) return;
      // 重启前先给个可见的标记：把标题改成「【待删除】…」。会话不在内存时可能改名失败，忽略即可。
      const 新标题 = '【待删除】' + 标题;
      try {
        const 改名 = ctx.remote && ctx.remote.session && ctx.remote.session.rename;
        if (typeof 改名 === 'function') await 改名({ sessionId: 会话ID, title: 新标题 });
      } catch {
        // 改不了名不影响删除。
      }
      const 传输会话 = 活动会话ID(ctx) || 会话ID;
      const 结果 = await 调用宿主(ctx, 传输会话, { op: 'delete-session', sessionId: 会话ID });
      if (结果 && 结果.kind === 'error') {
        window.alert(结果.text);
        return;
      }
      // 客户端本地也立刻摘除，不等远程事件到达。
      try {
        if (ctx.sessions && typeof ctx.sessions.handleSessionRemoved === 'function') {
          ctx.sessions.handleSessionRemoved(会话ID);
        }
      } catch {
        // 本地摘除失败不影响宿主已经完成的删除。
      }
      try {
        if (ctx.sessions && typeof ctx.sessions.refresh === 'function') await ctx.sessions.refresh();
      } catch {
        // 列表刷新失败不影响已登记的删除。
      }
    }

    async function 移动会话(ctx, 会话ID, 工作区ID, 工作区名) {
      const 已确认 = window.confirm('把该会话移动到工作区「' + 工作区名 + '」？\n\n会话内容不变，只更换它所属的工作区。');
      if (!已确认) return;
      const 传输会话 = 活动会话ID(ctx) || 会话ID;
      const 结果 = await 调用宿主(ctx, 传输会话, { op: 'move-session', sessionId: 会话ID, workspaceId: 工作区ID });
      if (结果 && 结果.kind === 'error') {
        window.alert(结果.text);
        return;
      }
      try {
        if (ctx.sessions && typeof ctx.sessions.refresh === 'function') await ctx.sessions.refresh();
      } catch {
        // 列表刷新失败不影响已完成移动。
      }
    }

    /** 目标会话当前所属的工作区 id。 */
    function 所属工作区(工作区, 会话ID) {
      for (const 项 of 工作区) {
        const 集合 = 项.sessionIds || 项.sessions || [];
        if (Array.isArray(集合) && 集合.includes(会话ID)) return 项.id;
      }
      return undefined;
    }

    return {
      inject: ['slots', 'sessions', 'remote', 'remote.commands', 'remote.session', 'contextMenus', 'workspaces', 'uiConversation'],
      apply(ctx) {
        // 先装隐藏定义：本会话或历史里已被删除的消息不再生成聊天行。
        注册隐藏(ctx);
        // 工作区快照是懒加载流：先订阅一次，菜单解析时才有数据。
        try {
          const 源 = ctx.workspaces && (ctx.workspaces.list || ctx.workspaces);
          if (源 && typeof 源.subscribe === 'function') {
            const 取消订阅 = 源.subscribe(() => {});
            if (typeof ctx.effect === 'function') ctx.effect(() => () => { if (typeof 取消订阅 === 'function') 取消订阅(); });
          }
        } catch (错误) {
          console.error('[session-editor] 工作区快照订阅失败', 错误);
        }

        ctx.slots.inject('conversation.chat.assistant-actions', () => ctx.slots.register({
          name: 'conversation.chat.assistant-actions',
          id: 'session-editor.round-actions',
          order: 10,
        }, (属性) => 回合操作(属性, ctx)));

        try {
          ctx.slots.inject('contextMenu.icon', () => {
            ctx.slots.register({ name: 'contextMenu.icon', key: 'session-editor.删除' }, 菜单图标);
            ctx.slots.register({ name: 'contextMenu.icon', key: 'session-editor.移动' }, 菜单图标);
          });
        } catch (错误) {
          console.error('[session-editor] 菜单图标注册失败', 错误);
        }

        ctx.contextMenus.register({
          id: 'session-editor.session-actions',
          target: 'session',
          order: 700,
          resolve: async (目标) => {
            const 会话ID = (目标 && (目标.sessionId || 目标.id)) || undefined;
            if (typeof 会话ID !== 'string') return [];
            const 全部工作区 = await 取工作区(ctx, 会话ID);
            const 当前 = 所属工作区(全部工作区, 会话ID);
            const 其它 = 全部工作区.filter((项) => 项.id !== 当前);
            const 动作 = [{
              id: 'delete-session',
              label: '删除会话',
              icon: { key: 'session-editor.删除' },
              danger: true,
              separatorBefore: true,
              afterContent: true,
              run: () => 删除会话(ctx, 目标),
            }];
            if (其它.length > 0) {
              动作.unshift({
                id: 'move-session',
                label: '移动会话',
                icon: { key: 'session-editor.移动' },
                afterContent: true,
                children: 其它.map((项) => ({
                  id: 'move-to-' + 项.id,
                  label: 项.title || 项.path || 项.id,
                  run: () => 移动会话(ctx, 会话ID, 项.id, 项.title || 项.path || 项.id),
                })),
              });
            } else {
              动作.unshift({
                id: 'move-session',
                label: '移动会话',
                icon: { key: 'session-editor.移动' },
                afterContent: true,
                children: [{
                  id: 'move-none',
                  label: 全部工作区.length === 0 ? '（工作区列表尚未加载）' : '（没有其它工作区）',
                  disabled: true,
                }],
              });
            }
            return 动作;
          },
        });
      },
    };
  },
});
