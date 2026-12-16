window.__ModuleLoader__.load({
  id: 'dsh-strong-fast-pairing',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** 推理等级候选：留空表示跟随模型默认。 */
    const 等级选项 = [
      { 值: '', 名称: '跟随模型默认' },
      { 值: 'off', 名称: 'off（关闭思考）' },
      { 值: 'low', 名称: 'low' },
      { 值: 'high', 名称: 'high' },
      { 值: 'max', 名称: 'max' },
    ]

    /** 档位顺序：旗舰在左，快速在右。 */
    const 档位列表 = [
      { 键: '旗舰模型', 标题: '旗舰模型', 说明: '高风险、难以自动验证的任务与最终复审' },
      { 键: '快速模型', 标题: '快速模型', 说明: '低风险、可验证的任务，默认执行者' },
    ]

    // 全部使用宿主主题 token，亮色与暗色都由主题决定，不写死颜色。
    const 样式 = {
      页面: { display: 'grid', gap: '14px', padding: '2px 0', maxWidth: '720px' },
      说明: { fontSize: '12px', lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary)' },
      表格: { display: 'grid', gridTemplateColumns: '104px 1fr 1fr', columnGap: '12px', rowGap: '10px', alignItems: 'center' },
      表头: { fontSize: '13px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)' },
      行标签: { fontSize: '13px', color: 'var(--dsw-alias-label-secondary)' },
      控件: {
        width: '100%', boxSizing: 'border-box', fontSize: '13px', padding: '5px 8px',
        color: 'var(--dsw-alias-label-primary)',
        background: 'var(--dsw-alias-bg-layer-2)',
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: '6px', colorScheme: 'inherit',
      },
      分隔: { borderTop: '1px solid var(--dsw-alias-border-l1)', margin: '2px 0' },
      底栏: { display: 'flex', alignItems: 'center', gap: '12px' },
      按钮: {
        fontSize: '13px', padding: '5px 14px', borderRadius: '6px', cursor: 'pointer',
        color: 'var(--dsw-alias-label-primary)',
        background: 'transparent',
        border: '1px solid var(--dsw-alias-border-l2)',
      },
      提示: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' },
      错误: { fontSize: '12px', color: 'var(--dsw-alias-state-error-primary)' },
      成功: { fontSize: '12px', color: 'var(--dsw-alias-state-success-primary)' },
    }

    /** 在 Host 设置镜像里按名字认领本插件的命名空间。 */
    function 找命名空间(镜像快照) {
      const 行 = 镜像快照?.view?.namespaces ?? []
      const 命中 = 行.find(项 => 项.ns === 'strong-fast-pairing')
        ?? 行.find(项 => String(项.ns ?? '').includes('strong-fast'))
      return 命中?.ns
    }

    /** 把目录扁平化成“服务商 → 模型”的候选列表。 */
    function 展平目录(组) {
      const 结果 = []
      for (const 分组 of 组 ?? []) {
        for (const 模型 of 分组.models ?? []) {
          结果.push({ 服务商: 分组.id, 服务商名称: 分组.name ?? 分组.id, 模型: 模型.id, 模型名称: 模型.name ?? 模型.id })
        }
      }
      return 结果
    }

    /**
     * 判断当前是否为暗色主题：读取主题 token 的实际背景色并计算亮度。
     * 用于让浏览器原生下拉列表跟着切到暗色，避免深色页面弹出白色列表。
     * @returns 是否暗色
     */
    function 是否暗色() {
      if (typeof document === 'undefined') return false
      try {
        const 背景 = getComputedStyle(document.documentElement)
          .getPropertyValue('--dsw-alias-bg-base').trim()
        const 数字 = 背景.match(/#([0-9a-f]{6})/i)
        if (数字 !== null) {
          const 值 = parseInt(数字[1], 16)
          const 亮度 = (0.299 * ((值 >> 16) & 255) + 0.587 * ((值 >> 8) & 255) + 0.114 * (值 & 255)) / 255
          return 亮度 < 0.5
        }
        const 颜色 = 背景.match(/rgba?\(([^)]+)\)/i)
        if (颜色 !== null) {
          const [红, 绿, 蓝] = 颜色[1].split(',').map(部分 => Number(部分.trim()))
          return (0.299 * 红 + 0.587 * 绿 + 0.114 * 蓝) / 255 < 0.5
        }
      } catch {
        // 读取失败时按亮色处理，控件仍是主题 token 配色。
      }
      return false
    }

    /** 路由的稳定键，用于下拉框选中判断。 */
    function 路由键(路由) {
      return `${路由?.服务商 ?? ''}\u0000${路由?.模型 ?? ''}`
    }

    function 下拉({ 值, 选项, 变更, 键, 控件样式 }) {
      return h('select', {
        key: 键,
        style: 控件样式,
        value: 值,
        onChange: 事件 => 变更(事件.target.value),
      }, 选项.map(项 => 项.分组 === undefined
        ? h('option', { key: 项.值, value: 项.值 }, 项.名称)
        : h('optgroup', { key: `组-${项.分组}`, label: 项.分组 },
          项.选项.map(子项 => h('option', { key: 子项.值, value: 子项.值 }, 子项.名称)))))
    }

    function 设置页(属性) {
      const { 配置, 模型目录 } = 属性
      const 镜像 = React.useMemo(() => 配置.describe(), [配置])
      const [镜像快照, 设镜像快照] = React.useState(() => 镜像.getSnapshot())
      React.useEffect(() => {
        const 取消 = 镜像.subscribe(() => 设镜像快照(镜像.getSnapshot()))
        if (typeof 镜像.ensure === 'function') 镜像.ensure()
        return 取消
      }, [镜像])

      const [目录, 设目录] = React.useState({ 状态: '载入中', 组: [], 说明: '' })
      React.useEffect(() => {
        let 有效 = true
        const 载入 = async () => {
          try {
            const 应答 = await 模型目录.catalog()
            if (!有效) return
            if (应答.ok) {
              设目录({
                状态: '就绪',
                组: 应答.value.groups ?? [],
                说明: (应答.value.failures ?? []).length > 0 ? '部分服务商目录读取失败' : '',
              })
            } else {
              设目录({ 状态: '失败', 组: [], 说明: 应答.error?.message ?? '模型目录读取失败' })
            }
          } catch (错误) {
            if (有效) 设目录({ 状态: '失败', 组: [], 说明: 错误?.message ?? String(错误) })
          }
        }
        载入()
        return () => { 有效 = false }
      }, [模型目录])

      const 命名空间 = React.useMemo(() => 找命名空间(镜像快照), [镜像快照])
      const 表单 = React.useMemo(() => 命名空间 === undefined ? undefined : 配置.get(命名空间), [配置, 命名空间])
      const [快照, 设快照] = React.useState(() => 表单 === undefined ? undefined : 表单.getSnapshot())
      React.useEffect(() => {
        if (表单 === undefined) return
        设快照(表单.getSnapshot())
        return 表单.subscribe(() => 设快照(表单.getSnapshot()))
      }, [表单])

      const [草稿, 设置草稿] = React.useState(undefined)
      const [状态, 设置状态] = React.useState('')
      const 控件样式 = React.useMemo(
        () => ({ ...样式.控件, colorScheme: 是否暗色() ? 'dark' : 'light' }),
        [镜像快照],
      )
      const 修订号 = 快照?.revision
      const 有效值 = 快照?.value?.快速模型 !== undefined ? 快照.value : (快照?.base ?? 快照?.user ?? {})
      const 已就绪 = 有效值?.快速模型 !== undefined

      React.useEffect(() => {
        if (!已就绪) return
        设置草稿({
          旗舰模型: { 服务商: 有效值.旗舰模型?.服务商 ?? '', 模型: 有效值.旗舰模型?.模型 ?? '', 推理等级: 有效值.旗舰模型?.推理等级 ?? '' },
          快速模型: { 服务商: 有效值.快速模型?.服务商 ?? '', 模型: 有效值.快速模型?.模型 ?? '', 推理等级: 有效值.快速模型?.推理等级 ?? '' },
          快速模型修复次数: 有效值.快速模型修复次数 ?? 1,
        })
      }, [修订号, 已就绪])

      if (表单 === undefined) {
        const 全部 = (镜像快照?.view?.namespaces ?? []).map(项 => 项.ns)
        return h('div', { style: 样式.说明 }, 镜像快照?.status === 'loading' || 镜像快照?.status === 'idle'
          ? '正在读取插件配置…'
          : `没有找到本插件的配置表单（Host 返回 ${全部.length} 个命名空间：${全部.join('、')}）。`)
      }
      if (快照?.status === 'unavailable') {
        return h('div', { style: 样式.说明 }, `Host 没有为该命名空间提供配置：${命名空间}。请确认插件已启用。`)
      }
      if (草稿 === undefined) {
        return h('div', { style: 样式.说明 }, '正在读取插件配置…')
      }

      const 候选 = 展平目录(目录.组)
      const 候选键 = new Set(候选.map(项 => `${项.服务商}\u0000${项.模型}`))
      const 按键查 = 键 => 候选.find(项 => `${项.服务商}\u0000${项.模型}` === 键)
      // 模型下拉按服务商分组（组标题即服务商显示名），选项只写模型显示名。
      const 模型选项 = [{ 值: '', 名称: 目录.状态 === '就绪' ? '请选择模型' : `模型目录${目录.状态}` }]
      for (const 分组 of 目录.组) {
        const 项 = (分组.models ?? []).map(模型 => ({
          值: `${分组.id}\u0000${模型.id}`,
          名称: 模型.name ?? 模型.id,
        }))
        if (项.length > 0) 模型选项.push({ 分组: 分组.name ?? 分组.id, 选项: 项 })
      }
      for (const { 键 } of 档位列表) {
        const 当前键 = 路由键(草稿[键])
        if (当前键 !== '\u0000' && !候选键.has(当前键)) {
          模型选项.push({ 值: 当前键, 名称: `当前设置：${草稿[键].服务商}/${草稿[键].模型}（不在目录中）` })
        }
      }

      const 改模型 = (键, 新键) => {
        const 命中 = 按键查(新键)
        设置草稿(当前 => ({
          ...当前,
          [键]: {
            服务商: 命中?.服务商 ?? '',
            模型: 命中?.模型 ?? '',
            推理等级: 当前[键].推理等级,
          },
        }))
        设置状态('')
      }

      const 保存 = async () => {
        const 操作 = []
        let 无效 = ''
        for (const { 键 } of 档位列表) {
          if (!草稿[键].服务商 || !草稿[键].模型) 无效 = `请为${键}选择模型`
          操作.push({ op: 'set', path: [键, '服务商'], value: 草稿[键].服务商 })
          操作.push({ op: 'set', path: [键, '模型'], value: 草稿[键].模型 })
          操作.push({ op: 'set', path: [键, '推理等级'], value: 草稿[键].推理等级 })
        }
        if (无效 !== '') {
          设置状态(无效)
          return
        }
        操作.push({ op: 'set', path: ['快速模型修复次数'], value: Number(草稿.快速模型修复次数) || 0 })
        设置状态('保存中…')
        try {
          const 成功 = await 表单.mutate(操作, 修订号)
          设置状态(成功 ? '已保存，下一次委派即使用新模型。' : '保存失败：配置可能已被其他窗口修改，请重试。')
        } catch (错误) {
          设置状态(`保存失败：${错误?.message ?? String(错误)}`)
        }
      }

      const 状态样式 = 状态.startsWith('保存失败') || 状态.startsWith('请为')
        ? 样式.错误
        : 状态.startsWith('已保存') ? 样式.成功 : 样式.提示

      return h('div', { style: 样式.页面 },
        h('div', { style: 样式.说明 },
          '下拉里按服务商分组列出已配置的模型；服务商随所选模型自动确定，推理等级留空时使用模型默认值。'),
        h('div', { style: 样式.表格 },
          h('div', { style: 样式.表头 }, ''),
          档位列表.map(({ 标题 }) => h('div', { key: 标题, style: 样式.表头 }, 标题)),

          h('div', { style: 样式.行标签 }, '模型'),
          档位列表.map(({ 键 }) => h('div', { key: `模型-${键}` },
             h(下拉, {
              值: 路由键(草稿[键]),
              选项: 模型选项,
              变更: 新值 => 改模型(键, 新值),
              键: `选择-${键}`,
              控件样式,
            }))),

          h('div', { style: 样式.行标签 }, '推理等级'),
          档位列表.map(({ 键 }) => h('div', { key: `等级-${键}` },
            h(下拉, {
              值: 草稿[键].推理等级 ?? '',
              选项: 等级选项,
              变更: 新值 => {
                设置草稿(当前 => ({ ...当前, [键]: { ...当前[键], 推理等级: 新值 } }))
                设置状态('')
              },
              键: `等级选择-${键}`,
              控件样式,
            }))),

          // 标签较长，占前两列；下拉放在第三列，与“快速模型”下拉对齐。
          h('div', { key: '返工标签', style: { gridColumn: '1 / span 2', alignSelf: 'center', fontSize: '13px', color: 'var(--dsw-alias-label-secondary)' } },
            '快速模型任务验收不合格时返工次数'),
          h('div', { key: '返工下拉' },
            h(下拉, {
              值: String(草稿.快速模型修复次数),
              选项: [0, 1, 2, 3].map(值 => ({ 值: String(值), 名称: 值 === 0 ? '0（不合格直接升级旗舰）' : `${值} 次` })),
              变更: 新值 => {
                设置草稿(当前 => ({ ...当前, 快速模型修复次数: 新值 }))
                设置状态('')
              },
              键: '修复次数',
              控件样式,
            })),
        ),
        h('div', { style: 样式.分隔 }),
        h('div', { style: 样式.底栏 },
          h('button', { type: 'button', style: 样式.按钮, onClick: 保存 }, '保存'),
          h('span', { style: 状态样式 }, 状态),
          h('span', { style: 样式.说明 }, 目录.说明),
        ),
      )
    }

    return {
      inject: ['slots', 'configForms', 'remote', 'remote.models'],
      apply(ctx) {
        ctx.slots.inject('settings.section', () => ctx.slots.register(
          {
            name: 'settings.section',
            id: 'strong-fast-pairing',
            label: '强快模型搭配',
            order: 120,
          },
          () => h(设置页, { 配置: ctx.configForms, 模型目录: ctx.remote.models }),
        ))
      },
    }
  },
})
