# Pi Hooks & Events Mapping｜v1.7.0

本页是 [Abstract / Implementation Pipeline](harness-pipeline.md) 的接口索引；[基线与 Package Relationship](harness-pipeline.md#package-relationship) 固定到 `fb0fe823539f6d04850f6e34748c01f01f212e1f`。每行分开写**定义、触发、消费、干预、默认记录**。这里的「不落盘」指该事件没有默认 Session JSONL 行；它可能改变后来写入的消息或条目。扩展主动记录、外部 stdout 或第三方 sidecar 另计。

[完整逐事件矩阵与 Anton 验收](../observations/pi-observability.md) 在本页机制基础上核对了 `ExtensionAPI.on` 的 41 项和 `AgentSessionEvent` 的 23 项。完整 Web 目录分别进入 `/#events/extension` 和 `/#events/sdk`，每项可查触发字段、运行时不可观测原因、可用旁证及建议采集位置。同名侧录不归给任一 API。

## 表面分类：不是六种并列的 Event

| 表面 | 源码契约 | 传播与边界 |
|---|---|---|
| **Core Hook**（研究标签） | Core [`AgentLoopConfig`][core-types]、`Agent` callbacks；工具部分有源码类型 `ToolCallHooks`。 | Loop 在决策点调用函数，可读返回值并改后续执行。`beforeToolCall`、`afterToolCall`、`prepareRequest`、`finishTurn` 是函数，不进入 `AgentEvent`。部分 stream callbacks 由 Core 转交，实际由 AI provider 调用。 |
| **Core Event** | Core [`AgentEvent`][core-events] → [`Agent.processEvents/subscribe`][core-agent] | Core 先更新状态，再按订阅顺序 await listeners；listener 的返回值不是正式决策协议。Coding `AgentSession` 是其中一个订阅者，可将一部分事件桥接到扩展或 SDK；同名不等同于同一类型或同一时点。 |
| **Extension Event** | Coding [`ExtensionEvent`][ext-on]、[`ExtensionAPI.on`][ext-api] → [`ExtensionRunner`][ext-runner] | 通常按扩展加载／handler 注册顺序 await。专用 `emit*` 解释返回值或允许原地修改，普通 `emit` 多数忽略返回值；`session_before_*` 是普通 `emit` 的例外。通知不表示无副作用：handler 仍可能调用 API 入队，也会占用等待时间。 |
| **Provider Stream / response** | AI [`ProviderRequestOptions` / `StreamOptions`][ai-options]；归一化后是 [`AssistantMessageEvent`][ai-events] | provider 解码对象经 `onProviderStreamEvent` 进入 Coding 的 [`ProviderStreamEvent`][ext-context]（`provider_stream_event`）；不是原始网络帧，也不是 `AssistantMessageEvent`，更不是 Core `message_update`。HTTP response metadata 走另一 callback。 |
| **Session 生命周期 vs SDK Session Event** | Coding [`SessionEvent`][ext-session] **是 `ExtensionEvent` 的子集**；SDK 订阅类型则叫 [`AgentSessionEvent`][session-events]。 | 前者含 session start/shutdown/switch/tree/compact 等；后者在 Core 事件基础上增加宿主状态、retry/compaction、部分 entry 通知，以及嵌套 `parentToolCallId`。`AgentSession._emit` 不 await 公开 SDK listener 返回的 Promise；与 Core 的 await 订阅不同。JSON/RPC 序列化的是 SDK 面，不是完整 Extension Event 日志。 |
| **Session Entry** | Coding [`SessionHeader` / `SessionEntry` / `FileEntry`][entries] → [`SessionManager._appendEntry/_persist`][persist] | 有 `id`/`parentId` 的分支数据，不是事件或增量序列。普通消息路径：Core 状态 → Coding 扩展处理 → SDK 通知 → append `message` 或 `custom_message`。`entry_appended` 只在部分显式路径发，不是每一行的写入通知。内存 Session 不写文件；新持久化文件等待 user 或 assistant 条目。 |

<a id="context"></a>
## Context Assembly：投影、临时改写与持久边界

| 入口与定义 | 触发 → 处理 / 后续效果 | 默认记录 |
|---|---|---|
| `input`（[Extension 类型][input-type]） | 普通 [`AgentSession.prompt/_preparePrompt`][input] 先给已注册命令处理机会，再在 skill/template 展开、入队或启动前调用 `_runInputHandlers` / `ExtensionRunner.emitInput`。可改变 text/images，`handled` 使该入口不走正常 prompt 路径。 | 不存事件；继续执行时处理后的输入可进入消息。 |
| `before_agent_start`（[Extension 类型][ext-context]） | [`AgentSession._prepareRun`][prepare-run] → [`emitBeforeAgentStart`][before-start] → 起始 user/custom 消息、可增补 custom messages、编辑 `systemPromptOptions`/工具选择，或返回 `systemPrompt` 强制覆盖。是外层 `_startRun` 的启动入口，低层 retry `continue()` 不重发它；不是每次请求都跑。 | 不存事件。生成的消息/sections 差量可随消息提交；强制 prompt 本身是请求投影，不另存为该段 system 文本。 |
| `prepareNextTurn` / `prepareNextTurnWithContext`、`prepareRequest`、`transformContext` / `convertToLlm`（[Core callbacks][core-types]） | [`runLoop`][loop] 选定下个 Turn 后用 `prepareNextTurn`，宿主可压缩或刷新工具/模型；每轮在输入消息提交后调用 `prepareRequest`，Coding 用当前 leaf 投影并可能路由；[`streamAssistantResponse`][core-stream] 随后运行变换和转换。可替换下一轮／本请求输入，但不是统一事件。 | 不存回调；返回用于提交的 messages、宿主生成的 compaction / routing state 等走各自的 entry 路径。 |
| `context` → `context_with_system`（[Extension 类型][ext-context]） | Core `transformContext` → SDK → [`emitContext`][context] 克隆消息。第一阶段 handlers 看非 system 对话；改动列表时 Pi 补当前 prompt/工具声明，保持未变列表的原有 system 位置；第二阶段可改整份 transcript，即使丢 leading system 也只报错、不撤销输出。之后还可过滤隐藏声明、应用 forced system prompt，再 `convertToLlm`。 | 仅请求视图；不改 Session 树。不应把 `context_with_system` 视作最后的 provider payload。 |
| `ToolDefinition.prepareLoadout` / `setActiveTools`（[ToolDefinition][loadout-type]） | Coding [`_applyToolLoadout`][loadout] 对已选工具调用定义上的 callback，可改说明、隐藏 provider 声明；并非 `pi.on("prepare_loadout")`。隐藏声明和禁用执行不是一回事；声明、active executable、nested callable 三者需分别查看。 | 不存 callback。提交的 system tool 差量与最终 request loadout 可以不同。 |

<a id="provider"></a>
## Model Invocation & Response Processing：逐层观察，不把 callback 计成请求

下列 provider 扩展类型定义在 [Coding `extensions/types.ts`][ext-context]，由 [`createAgentSession`][sdk] 接线。是否覆盖其他调用途径（摘要、cache warming、扩展直接调模型）取决于是否经过此 wrapper、调用者传了哪些 options、适配器是否调用 callback。例：默认 compaction 走 `agent.streamFunction`，可经过 SDK header transform，但 [`completeSummarization`][summary] 自建 options，不经过 Core Loop 的 `transformContext` 或其注入的 payload/response/stream callbacks。

| 入口 | 触发 → 消费 | 是否干预；默认记录 |
|---|---|---|
| `before_provider_headers` | [`ModelRuntime.prepareRequest`][runtime] 合并 session/auth/选项 headers → SDK 的 `transformHeaders` → [`emitBeforeProviderHeaders`][provider-runner] → adapter。它看到的是传给 adapter 的 headers，不包括所有之后的 defaults、签名、握手或内容编码。 | **能**：原地改，返回值忽略；`null` 是删除标记，最终仍受 adapter 规则约束。不是逐 HTTP attempt hook。不落盘。 |
| `onPayload` → `before_provider_request` | 例如 AI [`openai-responses.stream`][responses] `buildParams` 后发送前 → SDK → [`emitBeforeProviderRequest`][provider-runner]。Codex 的缓存 WebSocket 可能之后转换为增量。 | **能**：非 `undefined` 返回替换对象，后续 handler 看上一结果。不是逐物理请求、重试或 on-wire 字节的证据；不落盘。 |
| `onResponse` → `after_provider_response` | 例如 Responses 收到 HTTP response（含 `retryProviderRequest` 报出的 error response）→ SDK → `ExtensionRunner.emit`。成功响应在消费流前。 | **只观察 status/headers**；有响应的重试可以多次，没有 HTTP 响应的错误、WebSocket 路径与流内错误不能靠它计数。覆盖随 adapter/transport；不落盘。 |
| `onProviderStreamEvent` → `provider_stream_event` | AI [`processResponsesStream`][provider-stream] / [`mapCodexEvents`][codex-stream] 读到结构化 provider item → SDK → `ExtensionRunner.emit` → 适配器继续归一化。扩展 payload 带 provider/api/model 和 `data`。 | **只观察，视数据为只读**；await 慢 handler 会影响消费。非 raw bytes，可能不被 adapter 提供；不落盘。 |
| `AssistantMessageEvent` → `message_start/update/end` | AI 发送抽象流 → Core [`streamAssistantResponse`][core-stream] → `Agent.processEvents` → Coding [`_handleAgentEvent/_emitExtensionEvent`][session-bridge]。`message_update` 包含子事件及累计消息；SDK / [JSON/RPC][json] 是不同视图。并非所有 message lifecycle 都来自模型流：启动输入、工具结果、Core 合成错误也会发消息事件。 | `start/update` **通知**，不落盘。`message_end` 不只是通知：[`emitMessageEnd`][message-end] 允许同角色替换，宿主原地更新后再通知和 append。可改变后续 tool 决策、恢复或投影；存最终消息，**不是存 event 或所有候选版本**。 |

<a id="tools"></a>
## Tool Execution：Hook、执行通知和消息提交的对应

| 定义与入口 | 实际传播与执行条件 | 是否干预；默认记录 |
|---|---|---|
| Core `beforeToolCall`（[签名][core-hook-types]）→ Extension `tool_call`（[类型与返回][ext-tool-types]） | Core [`prepareToolCall`][pre-tool] 找到工具，准备并校验参数后才调用。Coding [`_installAgentToolHooks` / `_beforeToolCall`][tool-bridge] → [`emitToolCall`][emit-tool] → handler。传的是已校验/可转换后的 `input`，不是原始 `ToolCall.arguments`。 | **能**：原地改 `input`，无重验；`block` 短路，`reason` 给错误内容，阻断时可带 `terminate` 参与批次判断。handler 抛错变预检失败，不进 `execute()`。不存事件；阻断可产 top-level 错误消息。 |
| Core `afterToolCall`（[签名][core-hook-types]）→ Extension `tool_result`（[定义与返回][ext-tool-types]） | Core [`finalizeExecutedToolCall`][after-tool] 在实际 `execute()` 返回或抛错后调用 → Coding `_afterToolCall` → [`emitToolResult`][emit-tool] 逐 handler 累积结果 → 宿主图像规范化 → Core 完成。未执行的预检失败、阻断、取消和 `length` 合成回执不走这条。 | **能**：扩展可改 `content`、`details`、`structuredContent`、`isError`、`usage`（换正文不重新给结构化值时会清除不再匹配的值）。Core hook 还可改 `terminate`，但扩展 `tool_result` 返回类型不提供它；后者单个 handler 异常上报后可继续，其外层 Core callback 若抛错则变错误结果。不存事件；核心构造的 top-level 结果消息不带 `structuredContent` 或 `terminate`。 |
| `tool_execution_start/update/end`（[`AgentEvent`][core-events]，另有同名 [Extension 类型][ext-execution]） | 顶层由 [Core 批次执行器][batch] 发出，经 `Agent.processEvents` 维护 `pendingToolCalls`，再由 Coding 分发扩展、SDK。start 在预检前；end 可代表合成错误而非执行完成；update 是执行器回调，不是 tool-call 参数 delta。 | **通知**，返回值不控制执行；不落盘。若要计真实执行，不能只靠 start/end 是否成对，`durationMs` 有无也不是通用跨实现契约。 |
| `AgentToolResult` → `ToolResultMessage`（[AI 消息定义][ai-messages]） | [`createToolResultMessage`][after-tool] 从 finalized result 取字段，在 end 后发 `message_start/end`，再由 Coding append。并行 end 可以乱序，结果按 assistant 槽位顺序输出；归并完才进入 `finishTurn`。 | 不是 `tool_result` 事件。扩展仍可在 `message_end` 改消息；top-level `toolResult` 默认成为 Session `message`，是否出现在下次请求看续行和投影。 |

**最小顺序：** `toolcall_*`（响应内容块） → terminal `AssistantMessage` / `message_end` → `tool_execution_start` → `beforeToolCall → tool_call`（条件）→ `execute`（条件）→ `afterToolCall → tool_result`（实际调用后）→ `tool_execution_end` → `ToolResultMessage` / `message_end` → `finishTurn`。这是一槽的语义先后，不把并行批写成全局串行；`error/aborted` 助手硬退出跳过整个工具批。

<a id="nested"></a>
### Code Mode：复用 Hooks，另发 Events

1. Coding 内建扩展的 [`executeCodemode`][codemode] 把可调用工具包装给脚本；脚本调用进入 [`ExtensionRunner.createToolContext`][tool-context] 的 `ctx.executeTool(name, args, options)`，再到 [`AgentSession._executeNestedToolCall`][nested-bridge]。使用 **callable** 集合（active `direct` 加已注册 `codemode/deferred`，排除 hidden），不以本请求是否声明工具为准。不是第三方 subagent 的新 Session。
2. Coding [`NestedToolCallRunner.execute`][nested] 分配 `<callerId>/<n>`，发 start（可早于排队结束）；调用 Core [`runToolCall`][run-tool] 复用预检、执行、before/after callbacks。Coding 的 `_beforeToolCall` / `_afterToolCall` 给扩展 `tool_call` / `tool_result` 带**直接父** `parentToolCallId`；早退条件与顶层相同。嵌套 `terminate` 不参与 Core 顶层批次判断，除非外层执行器自己体现为外层结果。
3. `runToolCall` 本身不发 Core `AgentEvent`、不追加消息。`NestedToolCallRunner` 发嵌套 `tool_execution_start/update/end` → Coding `ExtensionRunner.emit` 再 `_emit` 给 SDK（可到 JSON/RPC），**绕过** `Agent.processEvents` 和顶层 `pendingToolCalls`。外层 codemode 还可用自身 `onUpdate` 发布脚本进度，两种 update 不可互算为新调用。
4. 后代共用顶层调用的有界 recorder。在外层 `toolResult.message_start`，宿主把 `nestedCalls` 和累计 nested usage 合到外层消息，随后按普通外层 `message_end` 持久化。`nestedCalls.complete=false` 可因未完成、超过调用数或参数体积限制；不保存独立嵌套 `ToolResultMessage`、事件序列或嵌套结果正文。脚本可自行把子结果纳入外层内容；那仍是外层结果，不是独立模型收件。

<a id="control"></a>
## Loop Control、Session Lifecycle 与 Compaction

| 入口与定义 | 触发 → 消费 | 改变后续执行；默认记录 |
|---|---|---|
| Core `agent_start` / `turn_start` / `agent_end`（[定义][core-events]）；同名 Extension / SDK 投影（[定义][ext-life] / [SDK][session-events]） | [`runAgentLoop` / `runLoop`][loop] → `Agent.processEvents` → [`_emitExtensionEvent`][session-bridge]；Coding 给扩展 `turn_start` 加 `turnIndex` / timestamp（每个 Core `agent_start` 将 index 归零），给 SDK `agent_end` 加 `willRetry`（普通 retry 预估）。`Agent.waitForIdle()` 在 Core listener 完成后才释放。 | **通知**（handler 可另行入队）。Core Run 结束不等于宿主结束，不存事件。 |
| Core `finishTurn` / `turn_end`；Extension `turn_end`（[Core][core-types] / [Extension][ext-life]） | Core 等 assistant/本批结果 message end 后调用 `finishTurn` → Coding [`_dispatchTurnEndBoundary`][turn-boundary] 用已提交 entry IDs 经 [`emitBoundary`][boundary] 处理草案 → 再发 Core `turn_end`，Coding 转发时避免重复 dispatch；`Agent.handleRunFailure` 合成 `turn_end` 的路线可在事件转发时补做该边界。 | **有两种契约**：Core `finishTurn` 可 `end` 或 `continue`（assistant `error/aborted` 硬退出不采纳）。扩展可提交 drafts、请求续行；`continue:false` 不阻断自然续行。无事件行；接受的 drafts 单独写。 |
| `agent_before_settle` → `agent_settled`（[Extension 定义][ext-life]、后者也是 SDK 事件） | [`_startRun` / `_handlePostAgentRun` / `_runBeforeSettleBoundary`][post-run]：Core Run 后先考虑恢复、队列；否则 `emitBoundary` → commit/检查可续 → 可 `agent.continue()` 新 Run。无续行后 [`_emitAgentSettled`][settled] 先扩展再 SDK，再处理延后工作/idle。 | 前者**可**写 drafts 并申请下一 Run；活动 abort 可抑制续行。后者**通知**，不是 veto 或用户已读；只写接受的 drafts。两个 boundary 的 handlers 见前序提案和重建的 `context`，允许 `custom`、`custom_message`、`context_edit`、`compaction`；先验证后按序 append，不是事务。 |
| `queue_update` / `auto_retry_*` / `summarization_retry_*`（[SDK 定义][session-events]） | `AgentSession._emit` 直送 SDK；例如 [`_prepareRetry`][retry] 安排退避、可取消；摘要有独立重试回调。 | **通知**；`auto_retry_start` 不证明物理请求已发。事件不落盘；恢复 omission 可另写 `context_edit`，不能据 edit 计 retry。 |
| `session_start` / `session_shutdown`；`session_before_switch` / `session_before_fork`（[SessionEvent][ext-session]） | [`AgentSession.bindExtensions`][bind] 发布 start；[`AgentSessionRuntime`][session-runtime] 的 switch/new/fork 入口在替换前向旧 runner 发 before，teardown 先等活动 abort 收敛再发 shutdown；host 重新绑定可在新 session 发 start。reload 亦有 setup/teardown 路径。 | before 的 `cancel` **可**阻止操作；start/shutdown 是通知，不是 `agent_start/end`。生命周期事件不存；Session 文件与条目树按操作另建/加载。 |
| `session_info_changed`（[SessionEvent][ext-session]，也在 SDK union） | [`setSessionName`][session-name] **先** append `session_info`，**再**通知 SDK，随后启动 Extension dispatch，不等待 handler 返回。 | **通知**；事件不写，持久化的是改名条目。这不是 `message_end` 的传播顺序。 |
| `session_before_tree` / `session_tree`（[SessionEvent][ext-session]） | [`AgentSession.navigateTree`][tree] 在 branch navigation 前发 before，有选择地生成摘要；更新 leaf、投影与工具后发 tree。 | before **可**取消或更改分支摘要/说明/label（替换摘要以启用总结为前提）；tree 通知。可能写 `branch_summary`/`label`，也可能只移内存 leaf。 |
| `session_before_compact` / `session_compact` / `session_compact_failed`（[SessionEvent][ext-session]）与 SDK `compaction_start/end` | [`compact`][manual] / [`_runAutoCompaction`][auto]：SDK start → 有 preparation 才到 `session_before_compact` → 取消／扩展提供摘要和切点／默认摘要 → 成功 append `compaction`/刷新投影 → `session_compact` → SDK end。开始后失败或取消走失败通知与 end，顺序不必与成功镜像；自动路径无 preparation 可什么都不发，溢出重复保护也可只发 end/failure。 | before **可**取消/替代 compaction；success/failure 和 SDK start/end **通知**。只在提交成功时有 `compaction` entry；`session_compact` 是已应用的通知，不是摘要请求开始。Boundary draft 直接追加 `compaction` 不等于走过这套生命周期。 |

**交叉验证。** 除源码比对外，用安装版 1.7.0、合成响应和无副作用工具离线检查了：并行预检及 `end` 与结果消息的不同顺序、`length` vs `error` 的工具分支、`NestedToolCallRunner` 与 Core Hooks 的传播。此检查没有调用 provider、运行历史命令或证明所有宿主扩展路径；上游另有 [Core loop tests][loop-tests]、[compaction extension tests][compact-tests] 和 [nested tool tests][nested-tests]。历史可证范围见 [Session、Events 与模型输入](pi-harness.md)。

[core-types]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/agent/src/types.ts#L130-L291
[core-hook-types]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/agent/src/types.ts#L66-L129
[core-events]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/agent/src/types.ts#L528
[core-agent]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/agent/src/agent.ts#L517-L622
[loop]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/agent/src/agent-loop.ts#L111-L332
[core-stream]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/agent/src/agent-loop.ts#L390-L480
[pre-tool]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/agent/src/agent-loop.ts#L708-L780
[run-tool]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/agent/src/agent-loop.ts#L793-L823
[after-tool]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/agent/src/agent-loop.ts#L862-L952
[batch]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/agent/src/agent-loop.ts#L488-L692
[ai-options]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/ai/src/types.ts#L163-L238
[ai-events]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/ai/src/types.ts#L852
[ai-messages]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/ai/src/types.ts#L609-L684
[responses]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/ai/src/api/openai-responses.ts#L209-L243
[provider-stream]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/ai/src/api/openai-responses-shared.ts#L714-L721
[codex-stream]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/ai/src/api/openai-codex-responses.ts#L776-L820
[sdk]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/sdk.ts#L340-L443
[runtime]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/model-runtime.ts#L672-L720
[ext-on]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/extensions/types.ts#L1434-L1470
[ext-api]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/extensions/types.ts#L1656-L1752
[ext-execution]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/extensions/types.ts#L1123-L1157
[ext-runner]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/extensions/runner.ts#L1048-L1137
[ext-session]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/extensions/types.ts#L781-L899
[ext-context]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/extensions/types.ts#L911-L994
[ext-life]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/extensions/types.ts#L990-L1122
[ext-tool-types]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/extensions/types.ts#L1222-L1524
[loadout-type]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/extensions/types.ts#L656-L670
[session-events]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session.ts#L202-L253
[session-bridge]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session.ts#L1104-L1448
[entries]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/session-manager.ts#L43-L199
[persist]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/session-manager.ts#L1171-L1234
[input-type]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/extensions/types.ts#L1198-L1220
[input]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session.ts#L2126-L2256
[prepare-run]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session.ts#L2011-L2062
[before-start]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/extensions/runner.ts#L1439-L1487
[loadout]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session.ts#L1655-L1719
[context]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/extensions/runner.ts#L1317-L1378
[provider-runner]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/extensions/runner.ts#L1380-L1433
[message-end]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/extensions/runner.ts#L1163-L1200
[tool-bridge]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session.ts#L717-L790
[emit-tool]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/extensions/runner.ts#L1202-L1279
[tool-context]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/extensions/runner.ts#L980-L1014
[nested-bridge]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session.ts#L795-L830
[nested]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/nested-tool-calls.ts#L161-L263
[codemode]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/extensions/codemode/execute.ts#L547-L588
[turn-boundary]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session.ts#L911-L961
[boundary]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/extensions/runner.ts#L1048-L1097
[post-run]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session.ts#L1958-L2129
[settled]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session.ts#L1143-L1166
[retry]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session.ts#L3936-L3979
[bind]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session.ts#L3428-L3453
[session-runtime]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session-runtime.ts#L152-L370
[session-name]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session.ts#L4117-L4123
[tree]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session.ts#L4139-L4340
[manual]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session.ts#L2938-L3107
[auto]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session.ts#L3121-L3410
[summary]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/compaction/compaction.ts#L598-L644
[json]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/modes/json-event.ts#L11-L60
[loop-tests]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/agent/test/agent-loop.test.ts#L1231
[compact-tests]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/test/compaction-extensions.test.ts#L124
[nested-tests]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/test/nested-tool-calls.test.ts#L54
