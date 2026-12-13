/**
 * DSH Agent 实时活动监视器 —— Client 半边。
 *
 * 输入框下方的 composer dock 挂一个 pill 作为入口：它实时显示 Agent 此刻在做什么，
 * 点击后切到界面右侧栏的「Agent 实时活动」tab，展示完整活动时间线。
 * 数据源是 Host 注入的 `agentActivity` 投影，通过 slot 注入的 useProjection 读取。
 *
 * 右侧栏扩展照 SSH 插件原型（sidebar.right.pane.tab + sidebarRightTabs.register）：
 * 一个 tab 类型负责标题/入口卡，一个 keyed slot 负责面板体，二者用同一个 id 关联。
 */
window.__ModuleLoader__.load({
  id: '@staryjie/dsh-do-what',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useMemo, useState } = React

    const TAB_ID = '@staryjie/dsh-do-what'
    const TAB_KIND = 'agent-activity'
    const SIDEBAR_TAB_SLOT = 'sidebar.right.pane.tab'

    const PHASE_META = {
      idle: { label: '空闲', color: '#8b95a5' },
      working: { label: '工作中', color: '#247bbf' },
      thinking: { label: '思考中', color: '#7c5cff' },
      tool: { label: '执行工具', color: '#e08b2c' },
      done: { label: '已完成', color: '#2fa36b' },
    }
    const KIND_ICON = {
      file: '📄', command: '⌨', skill: '✦', subagent: '◇',
      plugin: '⚙', memory: '◈', progress: '☑', message: '💬',
      prompt: '›', tool: '•',
    }
    const STATUS_COLOR = { running: '#247bbf', done: '#2fa36b', error: '#e5484d' }

    function phaseMeta(phase) {
      return PHASE_META[phase] || PHASE_META.idle
    }

    function fmtTime(t) {
      if (!t) return ''
      try {
        return new Date(t).toLocaleTimeString([], {
          hour: '2-digit', minute: '2-digit', second: '2-digit',
        })
      } catch {
        return ''
      }
    }

    /** 右侧栏 tab 的入口卡图标：一段活动波形，呼应 icon.svg。 */
    function ActivityIcon(props) {
      const s = typeof props === 'number' ? props : (props && props.size) || 18
      return h('svg', {
        width: s, height: s, viewBox: '0 0 24 24', fill: 'none',
        'aria-hidden': true, focusable: 'false',
        style: { flex: '0 0 auto', display: 'block' },
      },
        h('path', {
          d: 'M2 13h3l2.2-6 3.3 11 2.4-8 1.8 3H22',
          stroke: 'currentColor', strokeWidth: 1.8,
          strokeLinecap: 'round', strokeLinejoin: 'round',
        })
      )
    }

    /** 过滤芯片：按活动类别降噪；默认隐藏刷屏的助手闲聊消息。 */
    const FILTER_CHIPS = [
      { id: 'all', label: '全部' },
      { id: 'file', label: '文件' },
      { id: 'command', label: '命令' },
      { id: 'skill', label: 'SKILL' },
      { id: 'subagent', label: '子代理' },
      { id: 'plugin', label: '插件' },
      { id: 'progress', label: '进度' },
    ]

    function chipMatches(a, filter, hideChat) {
      if (hideChat && (a.kind === 'message' || a.kind === 'prompt')) return false
      if (filter === 'all') return true
      if (filter === 'plugin') return a.kind === 'plugin' || a.kind === 'memory'
      return a.kind === filter
    }

    /** 展开区的一段单行键值字段。 */
    function detailField(label, value, mono) {
      if (value === undefined || value === null || value === '') return null
      return h('div', { style: { display: 'flex', gap: 8, marginBottom: 4, alignItems: 'flex-start' } },
        h('span', { style: { flex: '0 0 62px', opacity: 0.55, fontSize: 11 } }, label),
        h('span', {
          style: {
            flex: 1, minWidth: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-all',
            fontFamily: mono ? 'ui-monospace, monospace' : 'inherit', fontSize: 11,
          },
        }, String(value))
      )
    }

    /** 活动时间线：可点击展开详情 + 类型过滤降噪。 */
    function ActivityRows({ activities }) {
      const [filter, setFilter] = useState('all')
      const [hideChat, setHideChat] = useState(true)
      const [openSeq, setOpenSeq] = useState(null)

      const rows = useMemo(() => (activities || []).slice().reverse(), [activities])
      const visible = useMemo(
        () => rows.filter((a) => chipMatches(a, filter, hideChat)),
        [rows, filter, hideChat],
      )

      const chips = h('div', {
        style: { display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 8 },
      },
        FILTER_CHIPS.map((c) => h('button', {
          key: c.id, type: 'button',
          onClick: () => setFilter(c.id),
          style: {
            padding: '2px 8px', borderRadius: 999, cursor: 'pointer', fontSize: 11,
            border: '1px solid ' + (filter === c.id ? '#247bbf' : 'rgba(127,135,150,.3)'),
            background: filter === c.id ? '#247bbf18' : 'transparent',
            color: filter === c.id ? '#247bbf' : 'var(--dsh-text-secondary, #6b7684)',
          },
        }, c.label))
      )

      const chatToggle = h('label', {
        style: {
          display: 'inline-flex', alignItems: 'center', gap: 4,
          fontSize: 11, opacity: 0.7, cursor: 'pointer', marginBottom: 8,
        },
      },
        h('input', {
          type: 'checkbox', checked: hideChat,
          onChange: (e) => setHideChat(e.target.checked),
        }),
        '隐藏对话消息'
      )

      if (rows.length === 0) {
        return h('div', null, chips,
          h('div', { style: { padding: '18px 6px', textAlign: 'center', opacity: 0.6 } },
            '尚无活动记录。开始一轮对话后，这里会实时显示 Agent 的每一步操作。'))
      }

      return h('div', null, chips, chatToggle,
        visible.length === 0
          ? h('div', { style: { padding: '14px 6px', textAlign: 'center', opacity: 0.6 } }, '当前筛选下没有活动')
          : visible.map((a, i) => {
            const key = a.seq != null ? a.seq : 'r' + i
            const open = openSeq === key
            const meta = Array.isArray(a.meta) ? a.meta : []
            const hasDetail = meta.length > 0 || a.args || a.result || a.error
            return h('div', {
              key: key,
              style: { borderBottom: '1px solid rgba(127,135,150,.12)' },
            },
              h('div', {
                role: 'button', tabIndex: 0,
                title: hasDetail ? '点击展开/收起详情' : undefined,
                onClick: () => hasDetail && setOpenSeq(open ? null : key),
                onKeyDown: (e) => {
                  if (hasDetail && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault(); setOpenSeq(open ? null : key)
                  }
                },
                style: {
                  display: 'flex', gap: 8, padding: '6px 4px',
                  cursor: hasDetail ? 'pointer' : 'default',
                  background: open ? 'rgba(36,123,191,.06)' : 'transparent',
                },
              },
                h('span', {
                  style: {
                    flex: '0 0 12px', textAlign: 'center', fontSize: 10,
                    opacity: 0.6, paddingTop: 2,
                  },
                }, hasDetail ? (open ? '▾' : '▸') : ''),
                h('span', { style: { flex: '0 0 18px', textAlign: 'center', fontSize: 14 } },
                  KIND_ICON[a.kind] || KIND_ICON.tool),
                h('div', { style: { flex: 1, minWidth: 0 } },
                  h('div', {
                    style: {
                      fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                    },
                  }, a.label || a.type),
                  a.detail
                    ? h('div', {
                      style: {
                        opacity: 0.7, fontSize: 11, marginTop: 2,
                        fontFamily: 'ui-monospace, monospace',
                        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                      },
                    }, a.detail)
                    : null
                ),
                h('div', { style: { flex: '0 0 auto', textAlign: 'right' } },
                  h('div', {
                    style: {
                      width: 7, height: 7, borderRadius: '50%', margin: '0 0 3px auto',
                      background: STATUS_COLOR[a.status] || '#8b95a5',
                    },
                  }),
                  h('div', { style: { fontSize: 10, opacity: 0.5 } }, fmtTime(a.time))
                )
              ),
              open
                ? h('div', {
                  style: {
                    padding: '8px 8px 12px 30px',
                    background: 'rgba(127,135,150,.05)',
                    borderTop: '1px solid rgba(127,135,150,.08)',
                  },
                },
                  detailField('类型', a.toolName || a.kind || a.type),
                  detailField('轮次', (a.turn ? '第 ' + a.turn + ' 轮' : '') + (a.step ? ' · 步骤 ' + a.step : '')),
                  meta.map((m) => detailField(m.k, m.v, true)),
                  detailField('完整参数', a.args, true),
                  detailField('执行结果', a.result, true),
                  a.error ? detailField('错误', a.error, true) : null
                )
                : null
            )
          })
      )
    }

    /** 右侧栏 tab 面板体：自己读投影，铺满 tab 内容区。 */
    function ActivityPanelBody({ useProjection }) {
      const projected = typeof useProjection === 'function' ? useProjection('agentActivity') : undefined
      const counts = (projected && projected.counts) || { total: 0, files: 0, commands: 0, skills: 0 }
      const turn = projected && projected.turn
      const step = projected && projected.step
      return h('div', {
        style: {
          boxSizing: 'border-box', padding: '12px 12px 8px', height: '100%',
          overflowY: 'auto', font: '13px/1.5 system-ui, sans-serif',
          color: 'var(--dsh-text-primary, #1b2430)',
        },
      },
        h('div', {
          style: {
            display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8,
            paddingBottom: 8, borderBottom: '1px solid var(--dsh-border, rgba(127,135,150,.25))',
          },
        },
          h('strong', { style: { fontSize: 13 } }, 'Agent 实时活动'),
          h('span', { style: { opacity: 0.65, fontSize: 11, flex: 1 } },
            `第 ${turn || 0} 轮 · 步骤 ${step || 0} · 文件 ${counts.files || 0} · 命令 ${counts.commands || 0} · SKILL ${counts.skills || 0}`)
        ),
        h(ActivityRows, { activities: projected && projected.activities })
      )
    }

    /** dock pill：一行摘要 + 点击切到右侧栏 tab。 */
    function ActivityMonitor({ useProjection, openActivityTab }) {
      const projected = typeof useProjection === 'function' ? useProjection('agentActivity') : undefined
      const phase = (projected && projected.phase) || 'idle'
      const current = projected && projected.current
      const meta = phaseMeta(phase)
      const label = current ? current.label : meta.label
      const busy = phase === 'tool' || phase === 'thinking' || phase === 'working'

      return h('button', {
        type: 'button', onClick: openActivityTab,
        title: 'Agent 实时活动（点击在右侧栏查看完整时间线）',
        style: {
          display: 'inline-flex', alignItems: 'center', gap: 6,
          padding: '3px 9px', borderRadius: 999,
          border: '1px solid ' + meta.color + '55',
          background: meta.color + '18', color: meta.color,
          font: '12px/1.4 system-ui, sans-serif', cursor: 'pointer', maxWidth: 220,
        },
      },
        h('span', {
          style: {
            width: 7, height: 7, borderRadius: '50%', background: meta.color, flex: '0 0 auto',
            boxShadow: busy ? '0 0 0 3px ' + meta.color + '33' : 'none',
          },
        }),
        h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, label)
      )
    }

    return {
      inject: ['slots', 'sidebarRight', 'sidebarRightTabs'],
      apply(ctx) {
        // 打开右侧栏 tab；openTab 收的是 tab 类型的 kind，不是 slot key。
        function openActivityTab() {
          try {
            if (ctx.sidebarRight && typeof ctx.sidebarRight.openTab === 'function') {
              ctx.sidebarRight.openTab(TAB_KIND)
            }
          } catch (e) {
            console.warn('[agent-activity] openTab failed', e)
          }
        }

        // 1) 注册右侧栏 tab 类型：提供标题与「更多」里的入口卡。
        if (ctx.sidebarRightTabs && typeof ctx.sidebarRightTabs.register === 'function') {
          ctx.effect(function () {
            return ctx.sidebarRightTabs.register({
              id: TAB_ID,
              kind: TAB_KIND,
              title: function () { return 'Agent 实时活动' },
              guide: [{
                id: TAB_ID,
                order: 26,
                title: function () { return 'Agent 实时活动' },
                description: function () { return '实时显示 Agent 的每一步操作：写文件、执行命令、调用插件/SKILL、完成步骤与修复 Bug。' },
                icon: ActivityIcon,
              }],
            })
          }, 'agent-activity: sidebar tab type')
        }

        // 2) 右侧栏面板体：按 key 分发；useProjection 是 tab slot 的标准注入，无需自己声明。
        var paneOptions = { name: SIDEBAR_TAB_SLOT, key: TAB_ID }
        var registerPane = function () { return ctx.slots.register(paneOptions, ActivityPanelBody) }
        ctx.effect(function () {
          return typeof ctx.slots.inject === 'function'
            ? ctx.slots.inject(SIDEBAR_TAB_SLOT, registerPane)
            : registerPane()
        }, 'agent-activity: sidebar pane')

        // 3) composer pill：inject 把 openActivityTab 作为 props 传给组件。
        var pillOptions = {
          name: 'conversation.composer.dock', id: 'agent-activity', order: 6,
          inject: function () { return { openActivityTab: openActivityTab } },
        }
        var registerPill = function () { return ctx.slots.register(pillOptions, ActivityMonitor) }
        ctx.effect(function () {
          return typeof ctx.slots.inject === 'function'
            ? ctx.slots.inject('conversation.composer.dock', registerPill)
            : registerPill()
        }, 'agent-activity: composer pill')
      },
    }
  },
})
