# Agent 实时活动监视器 — 设计说明

## 目标

实时展示当前 Agent 正在做什么：写文件、执行命令、调用插件/SKILL、完成功能步骤、修复哪个 Bug。

## 架构

插件分两半，遵循 DSH 的 bundle + client 注入模型：

```
SessionEvent 流
     │  (宿主按序提交)
     ▼
┌─────────────────────────────┐
│ Host: agentActivity 投影      │  index.js
│  - 纯同步折叠 fold           │
│  - state 为纯 JSON，可缓存    │
│  - wire.view 推送给客户端     │
└─────────────────────────────┘
     │  useProjection('agentActivity')
     ▼
┌─────────────────────────────┐
│ Client: composer dock pill   │  client.js
│  - 一行实时摘要              │
│  - 点击切到右侧栏活动时间线    │
└─────────────────────────────┘
     │  sidebar.right.pane.tab（复用 ActivityRows）
     ▼
┌─────────────────────────────┐
│ Client: 右侧栏「Agent 实时活动」│  client.js
│  - 类型过滤芯片 + 隐藏闲聊      │
│  - 每条可点击展开完整详情       │
└─────────────────────────────┘
```

### 为什么用投影（projection）而不是订阅事件

DSH 的投影是由框架在**每个已提交事件**上驱动的一次纯函数折叠：`apply(state, event) → nextState`。它天然满足：

- **可持久化**：state 是纯 JSON，进持久化缓存；翻页 / 压缩上下文后事实不丢。
- **零下游开销**：对不关心的事件返回同一 state 引用，`Object.is` 门控直接跳过发布。
- **一致性切分**：所有函数同步，不会在事件流中撕开一致性边界。

### 事件 → 活动映射（index.js 的 `apply`）

| 事件 | 状态变化 |
| --- | --- |
| `turn/start` | turn 递增，phase=working |
| `step/start` | step 递增，phase=thinking |
| `user/message` | 追加一条“用户输入”活动 |
| `assistant/message` | 追加“Agent 回复”摘要，phase 回到 thinking |
| `tool/call` | 追加一条活动（running），设为 current，phase=tool |
| `tool/result` | 把对应 callId 的活动标记 done/error，清空在途 |
| `step/end` / `turn/end` | 收尾，phase=done |

`describeTool(name, arguments)` 把工具调用的 `name` + JSON `arguments` 翻译成人类可读的一句话，并按类别打标：

- 文件类：`write` / `edit` / `apply_patch` / `read` / `grep` / `glob`
- 命令类：`pwsh` / `bash` / `shell`
- SKILL 类：`skill` / `use_skill`
- 子代理：`subagent` / `agent`
- 任务进度：`todo_write`
- 其他插件工具：`mnemon_*` / `browser_*` / `web_search` 等，兜底显示工具名。

时间线有界（`MAX_ACTIVITIES = 300`），防止长时间会话 state 无限膨胀；正文统一截断到 2000 字并标注「已截断」，兼顾可追溯性与快照体积。

每条工具活动在 `tool/call` 时除简短摘要外，还保存结构化 `meta`（文件路径 / 命令 / SKILL 名等关键字段）与截断到 2000 字的完整 `args`；`tool/result` 时回填 `result`（成功输出）或 `error`（失败原因）。客户端点击活动行即可展开这些字段，查看「具体执行了什么命令、读了写了哪个文件、改了什么内容」的详情。

### Schema

为免引入 zod 依赖，`stateSchema` 与 `viewSchema` 用 identity schema `{ parse: v => v }`（运行时只调用 `.parse`，已验证）。

## 客户端

- 通过 `${dsh.client.inject}` 声明注入到会话 UI，模块用 `window.__ModuleLoader__.load` 注册。
- `inject: ['slots', 'sidebarRight', 'sidebarRightTabs']`：在 `conversation.composer.dock` 注册 pill 入口，并注册右侧栏 tab 类型 + keyed pane。
- dock 是会话级 list 插槽，宿主把 `useProjection` 等 standardProps 注入组件；组件调用 `useProjection('agentActivity')` 读投影值。
- 右侧栏复用同一份 `ActivityRows`，提供按类别过滤的芯片（全部 / 文件 / 命令 / SKILL / 子代理 / 插件 / 进度）与「隐藏对话消息」开关（默认开，压掉刷屏的助手消息）；活动行可点击展开详情。
- UI 用 React.createElement 手写（无 JSX 构建步骤），样式内联并优先读 DSH 的 CSS 变量以适配主题。

## 待办 / 已知限制

- 工具名映射覆盖常见内置工具；新增或第三方工具的中文名会走兜底分支（显示原始 name），可按需扩充 `describeTool`。
- 详情正文截断到 2000 字；超长输出（如整文件 diff）无法一次看全，后续可考虑按需向宿主取全文。

## 开发

见仓库 README 与 git 历史（feature/001-agent-activity）。
