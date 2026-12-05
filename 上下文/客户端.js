window.__ModuleLoader__.load({
  id: 'dsh-lightweight-context',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const NS = 'settings.context';

    const zh = {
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
    const en = {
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

    function numberField(key, label, enLabel, value, min, max, step, hint, enHint) {
      return { key, kind: 'number', label: [label, enLabel], default: value, min, max, step, hint: [hint, enHint] };
    }
    function booleanField(key, label, enLabel, value, hint, enHint) {
      return { key, kind: 'boolean', label: [label, enLabel], default: value, hint: [hint, enHint] };
    }
    function listField(key, label, enLabel, hint, enHint) {
      return { key, kind: 'list', label: [label, enLabel], default: [], hint: [hint, enHint] };
    }
    function group(id, title, enTitle, fields) { return { id, title: [title, enTitle], fields }; }

    // 默认值与 Host 配置.ts 保持一致；上游未移植的代理、absorb、CCR 参数不在此列出。
    const groups = [
      group('growth', '基础与增长', 'Basics and growth', [
        numberField('defaultContextWindow', '默认上下文窗口', 'Default context window', 200000, 1000, null, 1000, '模型未提供窗口信息时使用的 token 数。', 'Fallback token window when the model reports none.'),
        numberField('nudgeGrowthTokens', 'T1 增长步长', 'T1 growth step', 50000, 1000, null, 1000, 'T1 提醒的阈值与增长步长，单位为 token。', 'Threshold and growth interval for T1 nudges, in tokens.'),
        numberField('minGrowthFloorTokens', '增长门限下限', 'Minimum growth floor', 20000, 0, null, 1000, '实际增长门限不会低于此 token 数。', 'The effective growth threshold never falls below this token count.'),
        numberField('minGrowthRatio', '增长门限比例', 'Minimum growth ratio', 0.45, 0, null, 0.01, '增长门限相对增长步长的比例。', 'Minimum growth threshold as a share of the growth step.'),
      ]),
      group('pressure', '压力与分层', 'Pressure and tiers', [
        numberField('pressureRatio', '压力比例', 'Pressure ratio', 0.75, 0.1, 1, 0.01, '窗口占用超过此比例后进入压力带。', 'Enter the pressure band above this window usage ratio.'),
        numberField('minPressureRatio', '最低压力比例', 'Minimum pressure ratio', 0.45, 0, 1, 0.01, '首见积压或积压排空旁路所需的占用下限。', 'Usage floor for first-sight and drain bypasses.'),
        numberField('emergencyRatio', '紧急比例', 'Emergency ratio', 0.95, 0.1, 1, 0.01, '达到此比例后优先选择可回收量最大的层。', 'Above this ratio, select the tier with the largest reclaimable mass.'),
        numberField('truncateThreshold', '超窗告警线', 'Overflow warning ratio', 0.95, 0.1, 1, 0.01, '仅发出告警；DSH 原生模式不会据此截断内容。', 'Warning only; native DSH mode never truncates content at this line.'),
        numberField('minPressureBenefitTokens', '压力带最小收益', 'Minimum pressure benefit', 0, 0, null, 1000, '单位为 token；0 表示按窗口大小自适应。', 'In tokens; 0 derives the benefit from the context window.'),
        booleanField('requireUsageSampleForPressure', '压力判断要求真实用量', 'Require usage sample for pressure', true, '只有估算读数时暂缓压力提醒，避免幻影压力。', 'Hold pressure nudges on estimate-only readings to avoid phantom pressure.'),
        numberField('maxEstimateHoldRounds', '估算读数最多推迟轮数', 'Maximum estimate hold rounds', 2, 0, null, 1, '超过该轮数后，即使仍无真实用量也照常判断。', 'After this many rounds, proceed even without a usage sample.'),
        booleanField('tiersEnabled', '启用 T2/T3 分层', 'Enable T2/T3 tiers', true, '允许把旧摘要继续蒸馏为更高层摘要。', 'Allow older summaries to be distilled into higher tiers.'),
        numberField('tier2GrowthMultiplier', 'T2/T3 质量阈值倍数', 'T2/T3 mass multiplier', 1.5, 1, null, 0.1, '高层摘要的 token 质量阈值 = 增长步长 × 此倍数。', 'Higher-tier token mass threshold = growth step × this multiplier.'),
        numberField('tier2Trigger', 'T2 计数触发', 'T2 count trigger', 1000, 1, null, 1, '活动 T1 块达到此数量时触发 T2；大数值相当于关闭计数通道。', 'Trigger T2 at this many active T1 blocks; a large value effectively disables the count path.'),
        numberField('tier3Trigger', 'T3 计数触发', 'T3 count trigger', 2000, 2, null, 1, '活动 T2 块达到此数量时触发 T3，且必须大于 T2 触发数。', 'Trigger T3 at this many active T2 blocks; must exceed the T2 trigger.'),
        numberField('promotionThreshold', '旧块提升轮数', 'Old-block promotion threshold', 5, 1, null, 1, '活动块存活多少轮折叠后标记为 old。', 'Mark an active block old after it survives this many folds.'),
      ]),
      group('folding', '折叠与摘要', 'Folding and summaries', [
        numberField('preserveRecentMessages', '最近消息保护条数', 'Protected recent messages', 3, 0, null, 1, '最近多少条消息不参与折叠。', 'Keep this many recent messages out of folds.'),
        numberField('preserveRecentTokens', '最近 token 保护下限', 'Protected recent tokens', 5000, 0, null, 500, '与消息条数共同形成保护区，单位为 token。', 'Combine with the message count to form the protected tail, in tokens.'),
        numberField('minCompressRange', '最小折叠范围', 'Minimum fold range', 5000, 0, null, 500, '单次折叠的原文字符数下限。', 'Minimum source characters required for one fold.'),
        numberField('maxSummaryChars', '摘要字符上限', 'Maximum summary characters', 20000, 50, null, 500, '单个摘要允许的最大字符数。', 'Maximum characters allowed in one summary.'),
        booleanField('enforceSummaryChecklist', '强制摘要清单校验', 'Enforce summary checklist', false, '开启后额外拒绝空指针与信息类别不足的摘要。', 'Reject pointer-only summaries and summaries with too few information categories.'),
        numberField('minSummaryCategories', '摘要最少信息类别', 'Minimum summary categories', 2, 0, 6, 1, '仅在校验开启时生效，范围为 0–6 类。', 'Used only when checklist enforcement is on; accepts 0–6 categories.'),
        numberField('maxPinnedFacts', '钉住事实条数上限', 'Pinned fact limit', 20, 0, null, 1, '0 表示不限制；降低后在下次钉住操作时裁剪。', '0 means unlimited; lowering trims on the next pin operation.'),
      ]),
      group('tools', '工具保护', 'Tool protection', [
        listField('protectedTools', '整条保护的工具', 'Fully protected tools', '这些工具的调用与结果都不参与折叠。', 'Calls and results from these tools are never folded.'),
        listField('protectedLatestTools', '只保护最后一次的工具', 'Latest-only protected tools', '只保留每种工具最近一次出现的完整内容。', 'Preserve only the latest complete occurrence of each listed tool.'),
        listField('neverPreserveRecentTools', '不占最近保护区的工具', 'Tools excluded from recent protection', '大结果仍可见、可折叠，但不占最近窗口名额。', 'Large results stay visible and foldable without consuming recent-window slots.'),
      ]),
    ];
    const fields = groups.flatMap(item => item.fields);
    for (const item of groups) {
      zh[`group.${item.id}`] = item.title[0];
      en[`group.${item.id}`] = item.title[1];
      for (const field of item.fields) {
        zh[`field.${field.key}`] = field.label[0];
        en[`field.${field.key}`] = field.label[1];
        zh[`hint.${field.key}`] = field.hint[0];
        en[`hint.${field.key}`] = field.hint[1];
      }
    }

    const css = `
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

    function draftFrom(value) {
      const result = {};
      for (const field of fields) {
        const current = value?.[field.key] ?? field.default;
        result[field.key] = field.kind === 'list' ? current.join('\n') : field.kind === 'number' ? String(current) : current;
      }
      return result;
    }
    function defaultDraft() { return draftFrom({}); }
    function sameValue(left, right) { return JSON.stringify(left) === JSON.stringify(right); }
    function parseField(field, text) {
      if (field.kind === 'boolean') return text;
      if (field.kind === 'list') return [...new Set(String(text).split(/\r?\n/).map(item => item.trim()).filter(Boolean))];
      return Number(String(text).trim());
    }
    function changedFieldList(candidates, draft, baseline) {
      return candidates.filter(field =>
        !sameValue(parseField(field, draft[field.key]), parseField(field, baseline[field.key])));
    }
    function setOperations(candidates, draft) {
      return candidates.map(field => ({
        op: 'set', path: [field.key], value: parseField(field, draft[field.key]),
      }));
    }
    function validate(field, draft, t) {
      const text = draft[field.key];
      if (field.kind !== 'number') return undefined;
      if (String(text).trim() === '') return t('required');
      const value = Number(text);
      if (!Number.isFinite(value)) return t('invalidNumber');
      if (field.min !== null && value < field.min || field.max !== null && value > field.max) {
        return `${t('range')}: ${field.min ?? '−∞'}–${field.max ?? '∞'}`;
      }
      // step 同时用于输入框步进；整数字段的 Host 约束始终是 1，不能被界面步进值误收紧。
      const requiredStep = field.step >= 1 ? 1 : field.step;
      const steps = value / requiredStep;
      if (Math.abs(steps - Math.round(steps)) > 1e-7) return `${t('stepError')} ${requiredStep}`;
      return undefined;
    }
    function validateDraft(draft, t) {
      const errors = {};
      for (const field of fields) {
        const error = validate(field, draft, t);
        if (error !== undefined) errors[field.key] = error;
      }
      if (!errors.pressureRatio && !errors.minPressureRatio && Number(draft.pressureRatio) < Number(draft.minPressureRatio)) errors.pressureRatio = t('relationPressure');
      if (!errors.emergencyRatio && !errors.pressureRatio && Number(draft.emergencyRatio) < Number(draft.pressureRatio)) errors.emergencyRatio = t('relationEmergency');
      if (!errors.tier2Trigger && !errors.tier3Trigger && Number(draft.tier3Trigger) <= Number(draft.tier2Trigger)) errors.tier3Trigger = t('relationTiers');
      return errors;
    }

    function Field({ field, draft, error, overridden, disabled, readOnly, onEdit, t }) {
      const id = `dsh-context-${field.key}`;
      const hintId = `${id}-hint`;
      const errorId = `${id}-error`;
      const label = h('div', { className: 'dsh-context-label' },
        h('label', { htmlFor: id }, t(`field.${field.key}`)),
        overridden ? h('span', { className: 'dsh-context-badge' }, t('overridden')) : null);
      const hint = h('div', { className: 'dsh-context-hint', id: hintId },
        h('div', null, t(`hint.${field.key}`)),
        field.kind === 'list' ? h('div', null, t('listHint')) : null,
        h('div', { className: 'dsh-context-default' }, `${t('default')}: ${field.kind === 'list' ? t('emptyList') : String(field.default)}`));
      let control;
      if (field.kind === 'boolean') {
        control = h('div', { className: 'dsh-context-boolean' },
          h('button', {
            id, type: 'button', className: 'dsh-context-switch', role: 'switch',
            'aria-checked': draft[field.key], 'aria-label': t(`field.${field.key}`),
            'aria-describedby': hintId, disabled: disabled || readOnly,
            onClick: () => onEdit(field.key, !draft[field.key]),
          }, h('span', { className: 'dsh-context-knob' })),
          h('span', null, draft[field.key] ? t('enabled') : t('disabled')));
      } else if (field.kind === 'list') {
        control = h('textarea', {
          id, className: 'dsh-context-list', value: draft[field.key], rows: 3,
          readOnly: disabled || readOnly,
          'aria-invalid': error !== undefined, 'aria-describedby': `${hintId}${error ? ` ${errorId}` : ''}`,
          onChange: event => onEdit(field.key, event.target.value),
        });
      } else {
        control = h('input', {
          id, className: 'dsh-context-input', type: 'number', inputMode: 'decimal',
          min: field.min ?? undefined, max: field.max ?? undefined, step: field.step,
          value: draft[field.key], readOnly: disabled || readOnly,
          'aria-invalid': error !== undefined, 'aria-describedby': `${hintId}${error ? ` ${errorId}` : ''}`,
          onChange: event => onEdit(field.key, event.target.value),
        });
      }
      return h('div', { className: 'dsh-context-row' },
        h('div', null, label, hint),
        h('div', { className: 'dsh-context-control' }, control,
          error ? h('div', { className: 'dsh-context-error', id: errorId, role: 'alert' }, error) : null));
    }

    function SettingsPage({ form, t, view }) {
      const snapshot = React.useSyncExternalStore(listener => form.subscribe(listener), () => form.getSnapshot(), () => form.getSnapshot());
      const [draft, setDraft] = React.useState(null);
      const [baseline, setBaseline] = React.useState(null);
      const [revision, setRevision] = React.useState();
      const [saving, setSaving] = React.useState(false);
      const [notice, setNotice] = React.useState(null);
      const [needsOverwrite, setNeedsOverwrite] = React.useState(false);
      const changedFields = draft === null || baseline === null ? [] : changedFieldList(fields, draft, baseline);
      const dirty = changedFields.length > 0;

      React.useEffect(() => {
        if (snapshot.status !== 'ready' || snapshot.value === undefined || dirty) return;
        const next = draftFrom(snapshot.value);
        setDraft(next);
        setBaseline(next);
        setRevision(snapshot.revision);
        setNeedsOverwrite(false);
      }, [snapshot.status, snapshot.value, snapshot.revision, dirty]);

      if (view === 'summary') return t('description');
      if (snapshot.status === 'loading' || snapshot.status === 'ready' && (draft === null || baseline === null)) return h('div', { className: 'dsh-context-status', role: 'status' }, t('loading'));
      if (snapshot.status === 'unavailable' || snapshot.value === undefined) return h('div', { className: 'dsh-context-status', role: 'status' }, t('unavailable'));

      const errors = validateDraft(draft, t);
      const invalid = Object.keys(errors).length > 0;
      const disabled = saving || !snapshot.writable;
      const externalChange = dirty && snapshot.revision !== revision;
      const latestDraft = draftFrom(snapshot.value);
      // 覆盖确认只列出草稿与“最新 Host 值”仍不同的字段；未触碰字段永不写入。
      const overwriteFields = changedFieldList(changedFields, draft, latestDraft);
      const edit = (key, value) => {
        setDraft(current => ({ ...current, [key]: value }));
        if (!dirty) setRevision(snapshot.revision);
        setNotice(null);
      };
      const discard = () => {
        const next = draftFrom(snapshot.value);
        setDraft(next);
        setBaseline(next);
        setRevision(snapshot.revision);
        setNeedsOverwrite(false);
        setNotice(null);
      };
      const reset = () => {
        setDraft(defaultDraft());
        if (!dirty) setRevision(snapshot.revision);
        setNotice(null);
      };
      const save = async (overwrite = false) => {
        if (invalid || disabled || !dirty || needsOverwrite && !overwrite) return;
        const targetFields = overwrite ? overwriteFields : changedFields;
        if (targetFields.length === 0) {
          const next = draftFrom(snapshot.value);
          setDraft(next);
          setBaseline(next);
          setRevision(snapshot.revision);
          setNeedsOverwrite(false);
          setNotice({ kind: 'success', text: t('saved') });
          return;
        }
        setSaving(true);
        setNotice(null);
        try {
          // 内建默认值也是显式 set；unset 表示恢复继承值，不能用于普通保存或恢复默认。
          const operations = setOperations(targetFields, draft);
          const accepted = await form.mutate(operations, revision);
          const latest = form.getSnapshot();
          if (accepted) {
            const next = draftFrom(latest.value);
            setDraft(next);
            setBaseline(next);
            setRevision(latest.revision);
            setNeedsOverwrite(false);
            setNotice({ kind: 'success', text: t('saved') });
          } else if (latest.revision !== undefined && latest.revision !== revision) {
            // 只有确认区可以发起第二次写入；警告和字段差异在确认前始终保留。
            setRevision(latest.revision);
            setNeedsOverwrite(true);
          } else {
            setNotice({ kind: 'error', text: t('saveFailed') });
          }
        } catch (error) {
          setNotice({ kind: 'error', text: `${t('saveError')}${error instanceof Error ? error.message : String(error)}` });
        } finally {
          setSaving(false);
        }
      };

      return h('div', { className: 'dsh-context-settings' },
        h('style', null, css),
        h('p', { className: 'dsh-context-intro' }, t('description')),
        h('div', { className: 'dsh-context-note' }, t('pluginSwitch')),
        !snapshot.writable ? h('div', { className: 'dsh-context-status', role: 'status' }, t('readOnly')) : null,
        externalChange ? h('div', { className: 'dsh-context-status', role: 'status' }, t('changedElsewhere')) : null,
        notice ? h('div', { className: 'dsh-context-status', 'data-kind': notice.kind, role: notice.kind === 'error' ? 'alert' : 'status', 'aria-live': 'polite' }, notice.text) : null,
        needsOverwrite ? h('div', { className: 'dsh-context-status', 'data-kind': 'error', role: 'alert' },
          h('strong', null, t('conflictTitle')),
          h('p', null, t('conflictWarning')),
          h('p', null, `${t('overwriteFields')}: ${overwriteFields.map(field => t(`field.${field.key}`)).join('、')}`),
          h('button', { type: 'button', className: 'dsh-context-button', 'data-primary': true, disabled: disabled || invalid, onClick: () => save(true) }, saving ? t('saving') : t('confirmOverwrite'))) : null,
        groups.map(item => h('section', { className: 'dsh-context-group', key: item.id },
          h('h3', null, t(`group.${item.id}`)),
          item.fields.map(field => h(Field, {
            key: field.key, field, draft, t, disabled: saving, readOnly: !snapshot.writable,
            error: errors[field.key],
            overridden: snapshot.user !== null && typeof snapshot.user === 'object' && Object.prototype.hasOwnProperty.call(snapshot.user, field.key),
            onEdit: edit,
          })))),
        invalid && dirty ? h('div', { className: 'dsh-context-error' }, t('invalid')) : null,
        h('div', { className: 'dsh-context-actions' },
          h('button', { type: 'button', className: 'dsh-context-button', 'data-primary': true, disabled: disabled || !dirty || invalid || needsOverwrite, onClick: () => save(false) }, saving ? t('saving') : t('save')),
          h('button', { type: 'button', className: 'dsh-context-button', disabled: saving || !dirty, onClick: discard }, t('discard')),
          h('button', { type: 'button', className: 'dsh-context-button', disabled, onClick: reset }, t('defaults'))),
        h('p', { className: 'dsh-context-attribution' }, `${t('attribution')} `,
          h('a', { href: 'https://github.com/ranxianglei/billion-context', target: '_blank', rel: 'noreferrer', title: t('upstream') }, 'billion-context / acp-kernel'), '.'));
    }

    function ContextIcon({ size = 16 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 20 20', fill: 'none', 'aria-hidden': true },
        h('path', { d: 'M3 5.5 10 2l7 3.5-7 3.5-7-3.5Zm0 4L10 13l7-3.5M3 13.5 10 17l7-3.5', stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    }

    return {
      inject: ['slots', 'locale', 'configForms'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'context: settings dictionaries');
        const t = ctx.locale.bind(NS);
        const form = ctx.configForms.get('context');
        const page = props => h(SettingsPage, { ...props, form, t: props.t ?? t });
        ctx.effect(() => ctx.configForms.whileServed(['context'], () => {
          const disposers = [
            ctx.slots.inject('settings.section', () => ctx.slots.register({
              name: 'settings.section', id: 'context', order: 25, label: () => t('title'), locale: NS,
            }, page)),
            ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
              name: 'settings.section.icon', id: 'context', locale: NS,
            }, ContextIcon)),
            ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
              name: 'plugins.row.config', key: 'dsh-lightweight-context#context', locale: NS,
            }, page)),
          ];
          return () => { for (const dispose of disposers) dispose(); };
        }), 'context: settings pages');
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock', id: 'context', order: 5,
        }, () => h('span', {
          title: t('composer'), 'aria-label': t('title'),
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
        }, t('title'))));
      },
    };
  },
});
