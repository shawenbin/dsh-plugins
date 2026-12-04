window.__ModuleLoader__.load({
  id: 'dsh-lightweightcontext',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    function 上下文入口() {
      return h('span', {
        title: '上下文由模型自动管理。输入 /context 查看用量、压缩块和可压缩范围。',
        'aria-label': '上下文管理已启用',
        style: {
          display: 'inline-flex',
          alignItems: 'center',
          gap: '4px',
          color: 'var(--dsw-alias-text-secondary, currentColor)',
          fontSize: '12px',
          whiteSpace: 'nowrap',
        },
      }, '上下文');
    }
    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock', id: 'context', order: 5,
        }, 上下文入口));
      },
    };
  },
});
