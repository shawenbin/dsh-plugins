window.__ModuleLoader__.load({
  id: 'dsh-lightweight-context',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const 命名空间 = 'settings.context';

    const 中文词典 = {
      title: '上下文',
      description: '调节分层折叠、增长提醒、历史保护与摘要质量。保存后立即生效，无需重启。',
      pluginSwitch: '启用或停用整个插件，请在插件管理页使用开关。此处编辑 26 项运行参数。',
      loading: '正在读取上下文配置…',
      unavailable: '上下文插件当前未加载，暂时无法配置。',
      readOnly: '当前部署的配置为只读，仍可查看生效值。',
      save: '保存', saving: '保存中…', discard: '放弃更改', defaults: '全部恢复默认',
      saved: '设置已保存并即时生效。',
      saveFailed: '配置未保存。它可能已在其他页面变更；草稿已保留，请核对后重试。',
      saveError: '保存失败：', changedElsewhere: '配置已在其他页面更新。当前草稿未变，保存时仍会进行版本冲突检查。',
      conflictTitle: '配置已在其他页面更新',
      conflictWarning: '请核对差异。确认后仅覆盖下面列出的本次修改，其他字段保持最新值。',
      confirmOverwrite: '以草稿覆盖最新配置', overwriteFields: '将覆盖',
      overridden: '已覆盖', default: '默认', emptyList: '空列表', invalid: '请检查标出的字段。',
      invalidNumber: '请输入数字。', required: '此项不能为空。',
      range: '允许范围', stepError: '步长应为', relationPressure: '压力比例不能低于最低压力比例。',
      relationEmergency: '紧急比例不能低于压力比例。', relationTiers: 'T3 触发数必须大于 T2 触发数。',
      composer: '上下文由模型自动管理。输入 /context 查看状态；在设置 → 上下文中调节参数。',
      attribution: '参数语义参考', upstream: 'billion-context / acp-kernel 上游配置',
      enabled: '启用', disabled: '停用', listHint: '每行一个工具名，空行会被忽略。',
    };
    const 英文词典 = {
      title: 'Context',
      description: 'Tune hierarchical folding, growth nudges, history protection, and summary quality. Changes apply immediately after saving.',
      pluginSwitch: 'Use the switch on the Plugins page to enable or disable the whole plugin. This page edits 26 runtime parameters.',
      loading: 'Loading context settings…',
      unavailable: 'The context plugin is not loaded, so it cannot be configured right now.',
      readOnly: 'This deployment stores settings read-only. Effective values remain visible.',
      save: 'Save', saving: 'Saving…', discard: 'Discard changes', defaults: 'Reset all to defaults',
      saved: 'Settings saved and applied immediately.',
      saveFailed: 'Settings were not saved. They may have changed elsewhere; your draft is preserved for review.',
      saveError: 'Save failed: ', changedElsewhere: 'Settings changed elsewhere. Your draft is intact and saving still uses a revision conflict check.',
      conflictTitle: 'Settings changed elsewhere',
      conflictWarning: 'Review the differences. Confirmation overwrites only the listed fields from this edit; every other field keeps its latest value.',
      confirmOverwrite: 'Overwrite latest settings with my draft', overwriteFields: 'Fields to overwrite',
      overridden: 'Overridden', default: 'Default', emptyList: 'Empty list', invalid: 'Check the highlighted fields.',
      invalidNumber: 'Enter a number.', required: 'This field is required.',
      range: 'Range', stepError: 'Step', relationPressure: 'Pressure ratio cannot be below minimum pressure ratio.',
      relationEmergency: 'Emergency ratio cannot be below pressure ratio.', relationTiers: 'T3 trigger must be greater than T2 trigger.',
      composer: 'The model manages context automatically. Use /context for status and Settings → Context for parameters.',
      attribution: 'Parameter semantics follow the', upstream: 'billion-context / acp-kernel upstream configuration',
      enabled: 'Enabled', disabled: 'Disabled', listHint: 'One tool name per line; blank lines are ignored.',
    };

    function 数字字段(键, 中文名, 英文名, 值, 最小值, 最大值, 步长, 提示, 英文提示) {
      return { 键, 类型: 'number', 标签: [中文名, 英文名], 默认值: 值, 最小值, 最大值, 步长, 提示: [提示, 英文提示] };
    }
    function 布尔字段(键, 中文名, 英文名, 值, 提示, 英文提示) {
      return { 键, 类型: 'boolean', 标签: [中文名, 英文名], 默认值: 值, 提示: [提示, 英文提示] };
    }
    function 列表字段(键, 中文名, 英文名, 提示, 英文提示) {
      return { 键, 类型: 'list', 标签: [中文名, 英文名], 默认值: [], 提示: [提示, 英文提示] };
    }
    function 分组(标识, 中文标题, 英文标题, 字段们) { return { 标识, 标题: [中文标题, 英文标题], 字段列表: 字段们 }; }

    // 默认值与 Host 配置.ts 保持一致；上游未移植的代理、absorb、CCR 参数不在此列出。
    const 分组表 = [
      分组('growth', '基础与增长', 'Basics and growth', [
        数字字段('defaultContextWindow', '默认上下文窗口', 'Default context window', 200000, 1000, null, 1000, '模型未提供窗口信息时使用的 token 数。', 'Fallback token window when the model reports none.'),
        数字字段('nudgeGrowthTokens', 'T1 增长步长', 'T1 growth step', 50000, 1000, null, 1000, 'T1 提醒的阈值与增长步长，单位为 token。', 'Threshold and growth interval for T1 nudges, in tokens.'),
        数字字段('minGrowthFloorTokens', '增长门限下限', 'Minimum growth floor', 20000, 0, null, 1000, '实际增长门限不会低于此 token 数。', 'The effective growth threshold never falls below this token count.'),
        数字字段('minGrowthRatio', '增长门限比例', 'Minimum growth ratio', 0.45, 0, null, 0.01, '增长门限相对增长步长的比例。', 'Minimum growth threshold as a share of the growth step.'),
      ]),
      分组('pressure', '压力与分层', 'Pressure and tiers', [
        数字字段('pressureRatio', '压力比例', 'Pressure ratio', 0.75, 0.1, 1, 0.01, '窗口占用超过此比例后进入压力带。', 'Enter the pressure band above this window usage ratio.'),
        数字字段('minPressureRatio', '最低压力比例', 'Minimum pressure ratio', 0.45, 0, 1, 0.01, '首见积压或积压排空旁路所需的占用下限。', 'Usage floor for first-sight and drain bypasses.'),
        数字字段('emergencyRatio', '紧急比例', 'Emergency ratio', 0.95, 0.1, 1, 0.01, '达到此比例后优先选择可回收量最大的层。', 'Above this ratio, select the tier with the largest reclaimable mass.'),
        数字字段('truncateThreshold', '超窗告警线', 'Overflow warning ratio', 0.95, 0.1, 1, 0.01, '仅发出告警；DSH 原生模式不会据此截断内容。', 'Warning only; native DSH mode never truncates content at this line.'),
        数字字段('minPressureBenefitTokens', '压力带最小收益', 'Minimum pressure benefit', 0, 0, null, 1000, '单位为 token；0 表示按窗口大小自适应。', 'In tokens; 0 derives the benefit from the context window.'),
        布尔字段('requireUsageSampleForPressure', '压力判断要求真实用量', 'Require usage sample for pressure', true, '只有估算读数时暂缓压力提醒，避免幻影压力。', 'Hold pressure nudges on estimate-only readings to avoid phantom pressure.'),
        数字字段('maxEstimateHoldRounds', '估算读数最多推迟轮数', 'Maximum estimate hold rounds', 2, 0, null, 1, '超过该轮数后，即使仍无真实用量也照常判断。', 'After this many rounds, proceed even without a usage sample.'),
        布尔字段('tiersEnabled', '启用 T2/T3 分层', 'Enable T2/T3 tiers', true, '允许把旧摘要继续蒸馏为更高层摘要。', 'Allow older summaries to be distilled into higher tiers.'),
        数字字段('tier2GrowthMultiplier', 'T2/T3 质量阈值倍数', 'T2/T3 mass multiplier', 1.5, 1, null, 0.1, '高层摘要的 token 质量阈值 = 增长步长 × 此倍数。', 'Higher-tier token mass threshold = growth step × this multiplier.'),
        数字字段('tier2Trigger', 'T2 计数触发', 'T2 count trigger', 1000, 1, null, 1, '活动 T1 块达到此数量时触发 T2；大数值相当于关闭计数通道。', 'Trigger T2 at this many active T1 blocks; a large value effectively disables the count path.'),
        数字字段('tier3Trigger', 'T3 计数触发', 'T3 count trigger', 2000, 2, null, 1, '活动 T2 块达到此数量时触发 T3，且必须大于 T2 触发数。', 'Trigger T3 at this many active T2 blocks; must exceed the T2 trigger.'),
        数字字段('promotionThreshold', '旧块提升轮数', 'Old-block promotion threshold', 5, 1, null, 1, '活动块存活多少轮折叠后标记为 old。', 'Mark an active block old after it survives this many folds.'),
      ]),
      分组('folding', '折叠与摘要', 'Folding and summaries', [
        数字字段('preserveRecentMessages', '最近消息保护条数', 'Protected recent messages', 3, 0, null, 1, '最近多少条消息不参与折叠。', 'Keep this many recent messages out of folds.'),
        数字字段('preserveRecentTokens', '最近 token 保护下限', 'Protected recent tokens', 5000, 0, null, 500, '与消息条数共同形成保护区，单位为 token。', 'Combine with the message count to form the protected tail, in tokens.'),
        数字字段('minCompressRange', '最小折叠范围', 'Minimum fold range', 5000, 0, null, 500, '单次折叠的原文字符数下限。', 'Minimum source characters required for one fold.'),
        数字字段('maxSummaryChars', '摘要字符上限', 'Maximum summary characters', 20000, 50, null, 500, '单个摘要允许的最大字符数。', 'Maximum characters allowed in one summary.'),
        布尔字段('enforceSummaryChecklist', '强制摘要清单校验', 'Enforce summary checklist', false, '开启后额外拒绝空指针与信息类别不足的摘要。', 'Reject pointer-only summaries and summaries with too few information categories.'),
        数字字段('minSummaryCategories', '摘要最少信息类别', 'Minimum summary categories', 2, 0, 6, 1, '仅在校验开启时生效，范围为 0–6 类。', 'Used only when checklist enforcement is on; accepts 0–6 categories.'),
        数字字段('maxPinnedFacts', '钉住事实条数上限', 'Pinned fact limit', 20, 0, null, 1, '0 表示不限制；降低后在下次钉住操作时裁剪。', '0 means unlimited; lowering trims on the next pin operation.'),
      ]),
      分组('tools', '工具保护', 'Tool protection', [
        列表字段('protectedTools', '整条保护的工具', 'Fully protected tools', '这些工具的调用与结果都不参与折叠。', 'Calls and results from these tools are never folded.'),
        列表字段('protectedLatestTools', '只保护最后一次的工具', 'Latest-only protected tools', '只保留每种工具最近一次出现的完整内容。', 'Preserve only the latest complete occurrence of each listed tool.'),
        列表字段('neverPreserveRecentTools', '不占最近保护区的工具', 'Tools excluded from recent protection', '大结果仍可见、可折叠，但不占最近窗口名额。', 'Large results stay visible and foldable without consuming recent-window slots.'),
      ]),
    ];
    const 字段列表 = 分组表.flatMap(项 => 项.字段列表);
    for (const 项 of 分组表) {
      中文词典[`group.${项.标识}`] = 项.标题[0];
      英文词典[`group.${项.标识}`] = 项.标题[1];
      for (const 字段 of 项.字段列表) {
        中文词典[`field.${字段.键}`] = 字段.标签[0];
        英文词典[`field.${字段.键}`] = 字段.标签[1];
        中文词典[`hint.${字段.键}`] = 字段.提示[0];
        英文词典[`hint.${字段.键}`] = 字段.提示[1];
      }
    }

    const 样式表 = `
      .dsh-context-settings{color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.55;width:100%;max-width:760px}
      .dsh-context-settings *{box-sizing:border-box}.dsh-context-intro{color:var(--dsw-alias-label-secondary);margin:0 0 8px}
      .dsh-context-note{background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);border-radius:8px;color:var(--dsw-alias-label-secondary);padding:10px 12px;margin:12px 0 20px}
      .dsh-context-group{padding:0 0 20px;margin:0 0 20px;border-bottom:1px solid var(--dsw-alias-border-l1)}
      .dsh-context-group h3{font-size:15px;line-height:1.4;margin:0 0 12px;font-weight:600}
      .dsh-context-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(180px,240px);gap:32px;align-items:center;padding:12px 0}
      .dsh-context-label{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-weight:500;margin-bottom:3px}
      .dsh-context-hint{color:var(--dsw-alias-label-secondary);font-size:12px}.dsh-context-default{margin-top:3px}
      .dsh-context-badge{font-size:11px;font-weight:400;color:var(--dsw-alias-brand-primary);border:1px solid var(--dsw-alias-brand-primary);border-radius:4px;padding:0 4px}
      .dsh-context-input,.dsh-context-list{width:100%;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);border:1px solid var(--dsw-alias-border-l2);border-radius:6px;padding:7px 9px;font:inherit;font-variant-numeric:tabular-nums}
      .dsh-context-list{min-height:72px;resize:vertical;line-height:1.5}.dsh-context-input:focus,.dsh-context-list:focus{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
      .dsh-context-input[aria-invalid="true"],.dsh-context-list[aria-invalid="true"]{border-color:var(--dsw-alias-state-error-primary)}
      .dsh-context-error{color:var(--dsw-alias-state-error-primary);font-size:12px;margin-top:4px}.dsh-context-control{min-width:0}
      .dsh-context-switch{justify-self:end;position:relative;width:38px;height:22px;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-layer-2);padding:2px;cursor:pointer}
      .dsh-context-switch[aria-checked="true"]{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}
      .dsh-context-knob{display:block;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-label-primary);transition:transform 120ms ease}
      .dsh-context-switch[aria-checked="true"] .dsh-context-knob{transform:translateX(16px);background:var(--dsw-alias-bg-base)}
      .dsh-context-switch:focus-visible,.dsh-context-button:focus-visible,.dsh-context-attribution a:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
      .dsh-context-switch:disabled,.dsh-context-button:disabled{cursor:not-allowed;opacity:.55}
      .dsh-context-input[readonly],.dsh-context-list[readonly]{opacity:.65;cursor:default}
      .dsh-context-boolean{display:flex;align-items:center;justify-content:flex-end;gap:8px}
      .dsh-context-status{border-radius:6px;padding:9px 12px;margin:12px 0;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2)}
      .dsh-context-status[data-kind="success"]{color:var(--dsw-alias-state-success-primary)}.dsh-context-status[data-kind="error"]{color:var(--dsw-alias-state-error-primary)}
      .dsh-context-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:12px 0 4px;position:sticky;bottom:0;background:var(--dsw-alias-bg-layer-1)}
      .dsh-context-button{border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-weight:500;padding:7px 14px;cursor:pointer}
      .dsh-context-button[data-primary="true"]{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base)}
      .dsh-context-attribution{color:var(--dsw-alias-label-secondary);font-size:12px;margin:16px 0}.dsh-context-attribution a{color:var(--dsw-alias-brand-primary)}
      @media(max-width:600px){.dsh-context-row{grid-template-columns:1fr;gap:8px}.dsh-context-switch,.dsh-context-boolean{justify-self:start;justify-content:flex-start}.dsh-context-actions{position:static}}
      @media(prefers-reduced-motion:reduce){.dsh-context-knob{transition:none}}
    `;

    function 生成草稿(值) {
      const 结果 = {};
      for (const 字段 of 字段列表) {
        const 当前值 = 值?.[字段.键] ?? 字段.默认值;
        结果[字段.键] = 字段.类型 === 'list' ? 当前值.join('\n') : 字段.类型 === 'number' ? String(当前值) : 当前值;
      }
      return 结果;
    }
    function 默认草稿() { return 生成草稿({}); }
    function 值相同(左, 右) { return JSON.stringify(左) === JSON.stringify(右); }
    function 解析字段(字段, 文本) {
      if (字段.类型 === 'boolean') return 文本;
      if (字段.类型 === 'list') return [...new Set(String(文本).split(/\r?\n/).map(项 => 项.trim()).filter(Boolean))];
      return Number(String(文本).trim());
    }
    function 变更字段列表(候选字段们, 草稿, 基线) {
      return 候选字段们.filter(字段 =>
        !值相同(解析字段(字段, 草稿[字段.键]), 解析字段(字段, 基线[字段.键])));
    }
    function 生成设置操作(候选字段们, 草稿) {
      return 候选字段们.map(字段 => ({
        op: 'set', path: [字段.键], value: 解析字段(字段, 草稿[字段.键]),
      }));
    }
    function 校验字段(字段, 草稿, 译) {
      const 文本 = 草稿[字段.键];
      if (字段.类型 !== 'number') return undefined;
      if (String(文本).trim() === '') return 译('required');
      const 值 = Number(文本);
      if (!Number.isFinite(值)) return 译('invalidNumber');
      if (字段.最小值 !== null && 值 < 字段.最小值 || 字段.最大值 !== null && 值 > 字段.最大值) {
        return `${译('range')}: ${字段.最小值 ?? '−∞'}–${字段.最大值 ?? '∞'}`;
      }
      // step 同时用于输入框步进；整数字段的 Host 约束始终是 1，不能被界面步进值误收紧。
      const 必需步长 = 字段.步长 >= 1 ? 1 : 字段.步长;
      const 步数 = 值 / 必需步长;
      if (Math.abs(步数 - Math.round(步数)) > 1e-7) return `${译('stepError')} ${必需步长}`;
      return undefined;
    }
    function 校验草稿(草稿, 译) {
      const 错误表 = {};
      for (const 字段 of 字段列表) {
        const 错误 = 校验字段(字段, 草稿, 译);
        if (错误 !== undefined) 错误表[字段.键] = 错误;
      }
      if (!错误表.pressureRatio && !错误表.minPressureRatio && Number(草稿.pressureRatio) < Number(草稿.minPressureRatio)) 错误表.pressureRatio = 译('relationPressure');
      if (!错误表.emergencyRatio && !错误表.pressureRatio && Number(草稿.emergencyRatio) < Number(草稿.pressureRatio)) 错误表.emergencyRatio = 译('relationEmergency');
      if (!错误表.tier2Trigger && !错误表.tier3Trigger && Number(草稿.tier3Trigger) <= Number(草稿.tier2Trigger)) 错误表.tier3Trigger = 译('relationTiers');
      return 错误表;
    }

    function 字段组件({ 字段, 草稿, 错误, 已覆盖, 禁用, 只读, 编辑回调, 译 }) {
      const 编号 = `dsh-context-${字段.键}`;
      const 提示编号 = `${编号}-hint`;
      const 错误编号 = `${编号}-error`;
      const 标签 = h('div', { className: 'dsh-context-label' },
        h('label', { htmlFor: 编号 }, 译(`field.${字段.键}`)),
        已覆盖 ? h('span', { className: 'dsh-context-badge' }, 译('overridden')) : null);
      const 提示 = h('div', { className: 'dsh-context-hint', id: 提示编号 },
        h('div', null, 译(`hint.${字段.键}`)),
        字段.类型 === 'list' ? h('div', null, 译('listHint')) : null,
        h('div', { className: 'dsh-context-default' }, `${译('default')}: ${字段.类型 === 'list' ? 译('emptyList') : String(字段.默认值)}`));
      let 控件;
      if (字段.类型 === 'boolean') {
        控件 = h('div', { className: 'dsh-context-boolean' },
          h('button', {
            id: 编号, type: 'button', className: 'dsh-context-switch', role: 'switch',
            'aria-checked': 草稿[字段.键], 'aria-label': 译(`field.${字段.键}`),
            'aria-describedby': 提示编号, disabled: 禁用 || 只读,
            onClick: () => 编辑回调(字段.键, !草稿[字段.键]),
          }, h('span', { className: 'dsh-context-knob' })),
          h('span', null, 草稿[字段.键] ? 译('enabled') : 译('disabled')));
      } else if (字段.类型 === 'list') {
        控件 = h('textarea', {
          id: 编号, className: 'dsh-context-list', value: 草稿[字段.键], rows: 3,
          readOnly: 禁用 || 只读,
          'aria-invalid': 错误 !== undefined, 'aria-describedby': `${提示编号}${错误 ? ` ${错误编号}` : ''}`,
          onChange: 事件 => 编辑回调(字段.键, 事件.target.value),
        });
      } else {
        控件 = h('input', {
          id: 编号, className: 'dsh-context-input', type: 'number', inputMode: 'decimal',
          min: 字段.最小值 ?? undefined, max: 字段.最大值 ?? undefined, step: 字段.步长,
          value: 草稿[字段.键], readOnly: 禁用 || 只读,
          'aria-invalid': 错误 !== undefined, 'aria-describedby': `${提示编号}${错误 ? ` ${错误编号}` : ''}`,
          onChange: 事件 => 编辑回调(字段.键, 事件.target.value),
        });
      }
      return h('div', { className: 'dsh-context-row' },
        h('div', null, 标签, 提示),
        h('div', { className: 'dsh-context-control' }, 控件,
          错误 ? h('div', { className: 'dsh-context-error', id: 错误编号, role: 'alert' }, 错误) : null));
    }

    function 设置页({ form: 表单, t: 译, view }) {
      const 快照 = React.useSyncExternalStore(监听 => 表单.subscribe(监听), () => 表单.getSnapshot(), () => 表单.getSnapshot());
      const [草稿, 设草稿] = React.useState(null);
      const [基线, 设基线] = React.useState(null);
      const [修订号, 设修订号] = React.useState();
      const [保存中, 设保存中] = React.useState(false);
      const [提示, 设提示] = React.useState(null);
      const [需覆盖, 设需覆盖] = React.useState(false);
      const 变更字段 = 草稿 === null || 基线 === null ? [] : 变更字段列表(字段列表, 草稿, 基线);
      const 有改动 = 变更字段.length > 0;

      React.useEffect(() => {
        if (快照.status !== 'ready' || 快照.value === undefined || 有改动) return;
        const 下一 = 生成草稿(快照.value);
        设草稿(下一);
        设基线(下一);
        设修订号(快照.revision);
        设需覆盖(false);
      }, [快照.status, 快照.value, 快照.revision, 有改动]);

      if (view === 'summary') return 译('description');
      if (快照.status === 'loading' || 快照.status === 'ready' && (草稿 === null || 基线 === null)) return h('div', { className: 'dsh-context-status', role: 'status' }, 译('loading'));
      if (快照.status === 'unavailable' || 快照.value === undefined) return h('div', { className: 'dsh-context-status', role: 'status' }, 译('unavailable'));

      const 错误表 = 校验草稿(草稿, 译);
      const 无效 = Object.keys(错误表).length > 0;
      const 禁用 = 保存中 || !快照.writable;
      const 外部变更 = 有改动 && 快照.revision !== 修订号;
      const 最新草稿 = 生成草稿(快照.value);
      // 覆盖确认只列出草稿与“最新 Host 值”仍不同的字段；未触碰字段永不写入。
      const 覆盖字段 = 变更字段列表(变更字段, 草稿, 最新草稿);
      const 编辑 = (key, 值) => {
        设草稿(当前 => ({ ...当前, [key]: 值 }));
        if (!有改动) 设修订号(快照.revision);
        设提示(null);
      };
      const 放弃 = () => {
        const 下一 = 生成草稿(快照.value);
        设草稿(下一);
        设基线(下一);
        设修订号(快照.revision);
        设需覆盖(false);
        设提示(null);
      };
      const 重置 = () => {
        设草稿(默认草稿());
        if (!有改动) 设修订号(快照.revision);
        设提示(null);
      };
      const 保存 = async (覆盖 = false) => {
        if (无效 || 禁用 || !有改动 || 需覆盖 && !覆盖) return;
        const 目标字段 = 覆盖 ? 覆盖字段 : 变更字段;
        if (目标字段.length === 0) {
          const 下一 = 生成草稿(快照.value);
          设草稿(下一);
          设基线(下一);
          设修订号(快照.revision);
          设需覆盖(false);
          设提示({ kind: 'success', text: 译('saved') });
          return;
        }
        设保存中(true);
        设提示(null);
        try {
          // 内建默认值也是显式 set；unset 表示恢复继承值，不能用于普通保存或恢复默认。
          const 操作列表 = 生成设置操作(目标字段, 草稿);
          const 已接受 = await 表单.mutate(操作列表, 修订号);
          const 最新 = 表单.getSnapshot();
          if (已接受) {
            const 下一 = 生成草稿(最新.value);
            设草稿(下一);
            设基线(下一);
            设修订号(最新.revision);
            设需覆盖(false);
            设提示({ kind: 'success', text: 译('saved') });
          } else if (最新.revision !== undefined && 最新.revision !== 修订号) {
            // 只有确认区可以发起第二次写入；警告和字段差异在确认前始终保留。
            设修订号(最新.revision);
            设需覆盖(true);
          } else {
            设提示({ kind: 'error', text: 译('saveFailed') });
          }
        } catch (错误) {
          设提示({ kind: 'error', text: `${译('saveError')}${错误 instanceof Error ? 错误.message : String(错误)}` });
        } finally {
          设保存中(false);
        }
      };

      return h('div', { className: 'dsh-context-settings' },
        h('style', null, 样式表),
        h('p', { className: 'dsh-context-intro' }, 译('description')),
        h('div', { className: 'dsh-context-note' }, 译('pluginSwitch')),
        !快照.writable ? h('div', { className: 'dsh-context-status', role: 'status' }, 译('readOnly')) : null,
        外部变更 ? h('div', { className: 'dsh-context-status', role: 'status' }, 译('changedElsewhere')) : null,
        提示 ? h('div', { className: 'dsh-context-status', 'data-kind': 提示.kind, role: 提示.kind === 'error' ? 'alert' : 'status', 'aria-live': 'polite' }, 提示.text) : null,
        需覆盖 ? h('div', { className: 'dsh-context-status', 'data-kind': 'error', role: 'alert' },
          h('strong', null, 译('conflictTitle')),
          h('p', null, 译('conflictWarning')),
          h('p', null, `${译('overwriteFields')}: ${覆盖字段.map(字段 => 译(`field.${字段.键}`)).join('、')}`),
          h('button', { type: 'button', className: 'dsh-context-button', 'data-primary': true, disabled: 禁用 || 无效, onClick: () => 保存(true) }, 保存中 ? 译('saving') : 译('confirmOverwrite'))) : null,
        分组表.map(项 => h('section', { className: 'dsh-context-group', key: 项.标识 },
          h('h3', null, 译(`group.${项.标识}`)),
          项.字段列表.map(字段 => h(字段组件, {
            key: 字段.键, 字段, 草稿, 译, 禁用: 保存中, 只读: !快照.writable,
            错误: 错误表[字段.键],
            已覆盖: 快照.user !== null && typeof 快照.user === 'object' && Object.prototype.hasOwnProperty.call(快照.user, 字段.键),
            编辑回调: 编辑,
          })))),
        无效 && 有改动 ? h('div', { className: 'dsh-context-error' }, 译('invalid')) : null,
        h('div', { className: 'dsh-context-actions' },
          h('button', { type: 'button', className: 'dsh-context-button', 'data-primary': true, disabled: 禁用 || !有改动 || 无效 || 需覆盖, onClick: () => 保存(false) }, 保存中 ? 译('saving') : 译('save')),
          h('button', { type: 'button', className: 'dsh-context-button', disabled: 保存中 || !有改动, onClick: 放弃 }, 译('discard')),
          h('button', { type: 'button', className: 'dsh-context-button', disabled: 禁用, onClick: 重置 }, 译('defaults'))),
        h('p', { className: 'dsh-context-attribution' }, `${译('attribution')} `,
          h('a', { href: 'https://github.com/ranxianglei/billion-context', target: '_blank', rel: 'noreferrer', title: 译('upstream') }, 'billion-context / acp-kernel'), '.'));
    }

    function 上下文图标({ size: 尺寸 = 16 }) {
      return h('svg', { width: 尺寸, height: 尺寸, viewBox: '0 0 20 20', fill: 'none', 'aria-hidden': true },
        h('path', { d: 'M3 5.5 10 2l7 3.5-7 3.5-7-3.5Zm0 4L10 13l7-3.5M3 13.5 10 17l7-3.5', stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    }

    return {
      inject: ['slots', 'locale', 'configForms'],
      apply(客户端) {
        客户端.effect(() => 客户端.locale.register(命名空间, { zh: 中文词典, en: 英文词典 }), 'context: settings dictionaries');
        const 译 = 客户端.locale.bind(命名空间);
        const 表单 = 客户端.configForms.get('context');
        const 页面 = 属性 => h(设置页, { ...属性, form: 表单, t: 属性.t ?? 译 });
        客户端.effect(() => 客户端.configForms.whileServed(['context'], () => {
          const 清理函数 = [
            客户端.slots.inject('settings.section', () => 客户端.slots.register({
              name: 'settings.section', id: 'context', order: 25, label: () => 译('title'), locale: 命名空间,
            }, 页面)),
            客户端.slots.inject('settings.section.icon', () => 客户端.slots.register({
              name: 'settings.section.icon', id: 'context', locale: 命名空间,
            }, 上下文图标)),
            客户端.slots.inject('plugins.row.config', () => 客户端.slots.register({
              name: 'plugins.row.config', key: 'dsh-lightweight-context#context', locale: 命名空间,
            }, 页面)),
          ];
          return () => { for (const 清理 of 清理函数) 清理(); };
        }), 'context: settings pages');
        客户端.slots.inject('conversation.composer.dock', () => 客户端.slots.register({
          name: 'conversation.composer.dock', id: 'context', order: 5,
        }, () => h('span', {
          title: 译('composer'), 'aria-label': 译('title'),
          // 逐项对齐 composer dock 里的原生统计药丸（如「缓存命中」UsagePill）：
          // StatsPills.module.css 的 .anchor（inline-flex + 字号/行高阶梯）
          // 与 .pill（gap 6px、padding 1px 8px、label-tertiary 前景色、tabular-nums）。
          style: {
            display: 'inline-flex', alignItems: 'center', gap: '6px', whiteSpace: 'nowrap',
            padding: '1px 8px',
            boxSizing: 'border-box',
            borderRadius: 'var(--dsw-radius-sm)',
            color: 'var(--dsw-alias-label-tertiary)',
            fontVariantNumeric: 'tabular-nums',
            // 跟随「设置 → 外观 → 内容字号」：当前 fontSize=20 时 secondary=18、这里算出 17px。
            fontSize: 'calc(var(--dsh-content-font-size-secondary, 13px) - 1px)',
            lineHeight: 'calc(20px + var(--dsh-content-font-delta-secondary, 0px))',
          },
        }, 译('title'))));
      },
    };
  },
});
