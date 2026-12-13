/**
 * DSH Agent 实时活动监视器 —— Host 半边。
 *
 * 把一个会话的 SessionEvent 流折叠成「Agent 此刻在做什么 + 完整活动时间线」，
 * 注册为 `agentActivity` 投影，通过 wire.view 推给客户端 Dock 上的 pill 渲染。
 *
 * 设计要点（遵循 dsh-session-projection 契约）：
 * - state 是纯 JSON，可被持久化缓存；
 * - apply 是纯函数，不感兴趣的事件返回同一引用（Object.is 门控，零下游开销）；
 * - 所有函数同步；
 * - stateSchema / viewSchema 用 identity schema（{parse:v=>v}），避免引入 zod 依赖。
 */

const identitySchema = { parse: (v) => v }

const PROJECTION_KEY = 'agentActivity'
const STATE_VERSION = 1

/** 单个工具调用的活动记录上限：既保留完整时间线，又防止 state 无限膨胀。 */
const MAX_ACTIVITIES = 300
/** 单条参数摘要的字符上限（时间线行内预览，保持 pill 紧凑）。 */
const ARG_PREVIEW = 160
/** 详情面板里参数/结果全文的上限（仍设上限，防止快照塞进超长输出）。 */
const ARG_FULL = 2000
const RESULT_FULL = 2000

function parseArgs(rawArgs) {
  if (rawArgs && typeof rawArgs === 'object') return rawArgs
  if (typeof rawArgs === 'string' && rawArgs !== '') {
    try {
      const parsed = JSON.parse(rawArgs)
      if (parsed && typeof parsed === 'object') return parsed
    } catch {
      // 参数不是合法 JSON（流式场景可能截断），降级为空对象，仍显示工具名。
    }
  }
  return {}
}

/** 详情面板里展示的正文统一截断，避免 state 随长输出无限膨胀。 */
function truncate(s, limit) {
  const str = typeof s === 'string' ? s : (s != null ? JSON.stringify(s) : '')
  return str.length > limit ? str.slice(0, limit) + '…（已截断）' : str
}

/** 从工具结果消息里抽可读文本。 */
function resultText(message) {
  const content = message && Array.isArray(message.content) ? message.content : []
  let text = ''
  for (const b of content) {
    if (!b) continue
    const piece = typeof b === 'string' ? b : (typeof b.text === 'string' ? b.text : '')
    if (piece) text += piece + '\n'
  }
  return truncate(text.trim(), RESULT_FULL)
}

/** 详情面板置顶的关键字段：路径、命令、SKILL 名等。 */
const META_KEYS = [
  'file_path', 'filePath', 'path', 'filename', 'target_file',
  'command', 'cmd', 'script', 'pattern', 'query', 'url', 'uri',
  'skill', 'skill_name', 'description', 'task', 'prompt', 'new_string', 'content',
]
function metaFromArgs(args) {
  const out = []
  for (const k of META_KEYS) {
    if (typeof args[k] === 'string' && args[k] !== '') {
      out.push({ k, v: truncate(args[k], ARG_FULL) })
    }
  }
  return out.slice(0, 8)
}

/**
 * 把 tool/call 的 name + arguments 翻译成人类可读的一句话。
 * 覆盖文件写入/编辑、命令执行、插件/SKILL 调用、子代理、任务列表等类别。
 */
function describeTool(name, rawArgs) {
  const args = parseArgs(rawArgs)

  const preview = (v) => {
    if (v === undefined || v === null) return ''
    const s = typeof v === 'string' ? v : JSON.stringify(v)
    return s.length > ARG_PREVIEW ? s.slice(0, ARG_PREVIEW) + '…' : s
  }
  const firstStr = (...keys) => {
    for (const k of keys) {
      if (typeof args[k] === 'string' && args[k] !== '') return args[k]
    }
    return ''
  }

  const file = firstStr('file_path', 'filePath', 'path', 'filename', 'target_file')
  const command = firstStr('command', 'cmd', 'script')
  const pattern = firstStr('pattern', 'query', 'regex')
  const url = firstStr('url', 'uri')
  const skillName = firstStr('skill', 'name', 'skill_name')

  // 文件读写 / 编辑
  if (name === 'write' || name === 'write_file' || name === 'edit' || name === 'edit_file' || name === 'create') {
    return { kind: 'file', label: file ? `写入文件 ${file}` : '写入文件', detail: preview(args.content ?? args.new_string ?? '') }
  }
  if (name === 'read' || name === 'read_file') {
    return { kind: 'file', label: file ? `读取文件 ${file}` : '读取文件', detail: '' }
  }
  if (name === 'apply_patch' || name === 'edit_patch') {
    return { kind: 'file', label: file ? `修改文件 ${file}` : '修改文件', detail: '' }
  }
  if (name === 'grep' || name === 'glob' || name === 'search') {
    return { kind: 'file', label: pattern ? `搜索 ${pattern}` : '搜索文件/代码', detail: file ? preview(file) : '' }
  }

  // 命令执行
  if (name === 'pwsh' || name === 'bash' || name === 'shell' || name === 'exec' || name === 'terminal') {
    return { kind: 'command', label: command ? `执行命令 ${command.split('\n')[0]}` : '执行命令', detail: preview(command) }
  }

  // 插件 / SKILL 调用
  if (name === 'skill' || name === 'use_skill' || name === 'invoke_skill') {
    return { kind: 'skill', label: skillName ? `调用 SKILL ${skillName}` : '调用 SKILL', detail: '' }
  }
  if (name === 'subagent' || name === 'agent' || name === 'delegate') {
    return { kind: 'subagent', label: '调用子代理', detail: preview(firstStr('description', 'task', 'prompt')) }
  }
  if (name === 'workflow') {
    return { kind: 'plugin', label: '运行工作流', detail: preview(firstStr('name', 'description')) }
  }
  if (name === 'todo_write' || name === 'todo') {
    const todos = Array.isArray(args.todos) ? args.todos : []
    const done = todos.filter((t) => t && t.status === 'completed').length
    return { kind: 'progress', label: `更新任务清单（${done}/${todos.length} 已完成）`, detail: '' }
  }

  // 浏览器 / 网络
  if (name && name.startsWith('browser_')) {
    return { kind: 'plugin', label: `浏览器操作 ${name}`, detail: url ? preview(url) : '' }
  }
  if (name === 'web_search' || name === 'web_fetch') {
    return { kind: 'plugin', label: name === 'web_search' ? '联网搜索' : '抓取网页', detail: preview(firstStr('query', 'url')) }
  }

  // 记忆 / 上下文
  if (name && (name.startsWith('mnemon_') || name.startsWith('memory_'))) {
    return { kind: 'memory', label: `记忆操作 ${name}`, detail: '' }
  }

  // 兜底：其他插件工具
  return { kind: 'plugin', label: `调用工具 ${name || 'unknown'}`, detail: preview(args) }
}

/** 从 assistant/message 的 content blocks 里抽一段纯文本预览。 */
function assistantPreview(message, limit = 160) {
  const content = message && Array.isArray(message.content) ? message.content : []
  let text = ''
  for (const block of content) {
    if (block && block.type === 'text' && typeof block.text === 'string') {
      text += block.text
      if (text.length >= limit) break
    }
  }
  text = text.replace(/\s+/g, ' ').trim()
  return text.length > limit ? text.slice(0, limit) + '…' : text
}

const EMPTY_STATE = Object.freeze({
  turn: 0,
  step: 0,
  phase: 'idle', // idle | working | thinking | tool | done
  current: null, // 当前正在进行的活动记录（含 startSeq/startTime）
  pending: Object.freeze({}), // callId -> activity seq，用于把 result 关联回 call
  activities: Object.freeze([]), // 完整时间线（最新在末尾）
})

/** 追加一条活动，保持时间线有界。 */
function pushActivity(state, activity) {
  const activities = state.activities.concat(activity)
  const trimmed = activities.length > MAX_ACTIVITIES
    ? activities.slice(activities.length - MAX_ACTIVITIES)
    : activities
  return { ...state, activities: trimmed }
}

/** 更新时间线中某条活动（按 seq 定位）。 */
function patchActivity(state, seq, patch) {
  const idx = state.activities.findIndex((a) => a.seq === seq)
  if (idx === -1) return state
  const activities = state.activities.slice()
  activities[idx] = { ...activities[idx], ...patch }
  return { ...state, activities }
}

const agentActivityDefinition = {
  key: PROJECTION_KEY,
  stateVersion: STATE_VERSION,
  stateSchema: identitySchema,
  init: () => EMPTY_STATE,
  apply: (state, event) => {
    switch (event.type) {
      case 'turn/start':
        return { ...state, turn: event.data.turn, phase: 'working' }

      case 'step/start':
        return { ...state, turn: event.data.turn, step: event.data.step, phase: 'thinking' }

      case 'user/message': {
        const prompt = assistantPreview(event.data, 120)
        if (!prompt) return state
        return pushActivity(state, {
          seq: event.seq,
          time: event.time,
          type: 'user',
          kind: 'prompt',
          label: '用户输入',
          detail: prompt,
          turn: state.turn,
          status: 'done',
        })
      }

      case 'assistant/message': {
        const preview = assistantPreview(event.data.message, 160)
        const next = { ...state, phase: state.current ? 'tool' : 'thinking' }
        if (!preview) return next
        return pushActivity(next, {
          seq: event.seq,
          time: event.time,
          type: 'assistant',
          kind: 'message',
          label: 'Agent 回复',
          detail: preview,
          turn: event.data.turn,
          step: event.data.step,
          status: 'done',
        })
      }

      case 'tool/call': {
        const desc = describeTool(event.data.name, event.data.arguments)
        const args = parseArgs(event.data.arguments)
        const activity = {
          seq: event.seq,
          time: event.time,
          type: 'tool',
          kind: desc.kind,
          label: desc.label,
          detail: desc.detail,
          toolName: event.data.name,
          turn: event.data.turn,
          step: event.data.step,
          callId: event.data.callId,
          status: 'running',
          args: truncate(event.data.arguments, ARG_FULL),
          meta: metaFromArgs(args),
          result: '',
          error: '',
        }
        const withActivity = pushActivity(state, activity)
        return {
          ...withActivity,
          phase: 'tool',
          current: activity,
          pending: { ...withActivity.pending, [event.data.callId]: event.seq },
        }
      }

      case 'tool/result': {
        const callId = event.data.message && event.data.message.source
          ? event.data.message.source.callId
          : undefined
        const seq = callId !== undefined && Object.prototype.hasOwnProperty.call(state.pending, callId)
          ? state.pending[callId]
          : undefined
        const failed = !!(event.data.error)
        const pending = { ...state.pending }
        if (seq !== undefined) delete pending[callId]
        let next = { ...state, pending }
        if (seq !== undefined) {
          next = patchActivity(next, seq, {
            status: failed ? 'error' : 'done',
            result: resultText(event.data.message),
            error: failed ? truncate(
              (event.data.error && (event.data.error.reason || event.data.error.message || event.data.error.name)) || event.data.error,
              ARG_FULL,
            ) : '',
          })
        }
        // 仍有在途工具则保持 tool 状态，否则回到思考态。
        const stillRunning = Object.keys(pending).length > 0
        return {
          ...next,
          phase: stillRunning ? 'tool' : 'thinking',
          current: stillRunning ? state.current : null,
        }
      }

      case 'step/end':
        return {
          ...state,
          step: event.data.step,
          phase: state.current ? 'tool' : 'thinking',
        }

      case 'turn/end':
        // 一个回合结束：清掉在途工具（取消/失败的调用不会有 result），标记完成。
        return {
          ...state,
          phase: 'done',
          current: null,
          pending: {},
        }

      default:
        return state
    }
  },
  wire: {
    viewSchema: identitySchema,
    view: (state) => ({
      turn: state.turn,
      step: state.step,
      phase: state.phase,
      current: state.current,
      activities: state.activities,
      counts: {
        total: state.activities.length,
        files: state.activities.filter((a) => a.kind === 'file').length,
        commands: state.activities.filter((a) => a.kind === 'command').length,
        skills: state.activities.filter((a) => a.kind === 'skill').length,
      },
    }),
    summary: false,
  },
}

/** Host apply：注册投影；返回 disposer 由 cordis effect 管理生命周期。 */
// 依据内置插件（dsh-llm-retry 等）的正规范式：具名导出 inject 让 cordis 在
// Fiber 构造时注入 sessionProjections；apply 内直接 ctx.sessionProjections.register。
// 之前误删 inject 又用 ctx.get 绕过，反而让 profiler 在旧 generation 上报
// 'cannot get property "sessionProjections" without inject'（见 cordis/lib/index.js:1064）。
export const inject = ['sessionProjections']

export async function apply(ctx) {
  return ctx.effect(() => ctx.sessionProjections.register(agentActivityDefinition))
}

export { agentActivityDefinition }
