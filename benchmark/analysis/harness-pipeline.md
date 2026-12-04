# Harness Pipeline｜Abstract Pipeline 与 Pi 1.7.0 对照

**推荐四个 Part：Context Assembly → Model Invocation & Response Processing → Tool Execution（可选）→ Loop Control。** Pipeline 描述一次决策迭代的职责，而不是整场活动的时间线。模型响应可以边生成边交付；只有当控制层选定下一步，才知道是否再次装配。Session、事件与持久化是横切面，不是追加到末尾的三个阶段。

[Harness Explorer](../../web/README.md) 按下列四个环节展开 Pi 实现节点，另有 Session Lifecycle 横切入口及各自的度量。原 `#api`、`#response` 和第五轮的图表入口仍可回查；新增[可观测性矩阵](../observations/pi-observability.md)明确区分源码、归档、侧录和确定性重建。

## Abstract Pipeline

不从 Pi 的类名或 Session 文件出发：Harness 要把当前状态变成一次模型可理解的请求，把流或终态变成可消费的输出，把动作请求变成观察结果，最后决定下一步。工具、流式增量、重试、压缩、分支和 Session 持久化都不是每次必有，更不是通用 Agent Loop 的定义。

| Part / 建议 ID | 输入 → 输出 | 职责与边界 | 对旧五段的处理 |
|---|---|---|---|
| **Context Assembly** · `context` | 当前工作状态、输入、配置与工具能力 → 模型侧 transcript 和本次请求选择 | 决定携带什么；不决定供应商如何编码或发送。不假定历史来自 JSONL。 | 保留。区分运行时可执行工具、模型可见声明与历史记录。 |
| **Model Invocation & Response Processing** · `model` | transcript、模型选择、请求选项 → 增量（可选）与终态响应 | 一次逻辑调用的两个子流程：适配／传输，以及随流归并／提交。子流程可分开观察，但不等待整个 `LLM API` 阶段结束才开始解析。 | 合并 `LLM API`、`Response Processing`，保留各自的证据与指标。终态包含文本与动作意图，不等于执行。 |
| **Tool Execution** · `tools` | 响应中的动作意图、工具注册表、执行策略 → 更新、结果、执行/终止信号 | 执行前可校验、拦截或跳过；返回结果可能只是合成失败。调度、执行、归并和交回模型不是同一刻。 | 保留。流中解析动作格式归 Model；执行 schema、权限与结果归 Tool。 |
| **Loop Control** · `control` | 终态响应、工具批次结果、队列和策略 → 本轮续行、重新开始、恢复或等待 | 决定是否进入下次装配。实现可有独立的外层活动控制；用户侧展示是旁路，不是退出条件。 | 替代 `Assistant Response`。助手消息在 Model 产生，可同时向用户交付；没有回复文本、出现 `stop` 或单次 Run 结束，都不能单独判定整个活动已停。 |

```mermaid
flowchart LR
    I[输入 / 已选续行] --> C[Context Assembly]
    C --> M[Model Invocation & Response Processing]
    M -->|可处理的动作意图| T[Tool Execution]
    M -->|无动作或硬退出| L[Loop Control]
    T -->|批次结果| L
    L -->|下一次迭代| C
    L -->|不再自动推进| S[等待新输入]
    M -. 增量或终态 .-> O[观察与交付]
    T -. 执行进度 .-> O
    L -. 生命周期 .-> O
```

<a id="package-relationship"></a>
## Package Relationship 与版本

**基线：** 官方 [`v1.7.0`][tag]，commit `fb0fe823539f6d04850f6e34748c01f01f212e1f`。实际核对官方 tag 的 TypeScript、随包文档与本机 `/home/agent/.pi/agent/install/releases/1.7.0/node_modules/@earendil-works/` 下三个 `package.json`（均 `1.7.0`）及 `dist/`；主要机制的 26 个 `.js.map` 内嵌源与 tag 对应文件逐字一致。以下源码链接固定到该 commit，行号是 TypeScript 坐标。历史归档 `version: 3` 是 Session 格式，不能推断当时 Pi 版本、适配器或扩展配置。

| Package | 所有权 | 调用关系 |
|---|---|---|
| **`pi-coding-agent`**（`packages/coding-agent`） | Coding host：`AgentSession`、`SessionManager`、`ExtensionRunner`、`ModelRuntime`；管理用户输入、设置、资源、分支、扩展、工具装载、认证和外层恢复。 | [`createAgentSession`][sdk] 创建 `Agent` 并注入 `streamFn`、`transformContext`、`convertToLlm` 等；`AgentSession` 安装 tool/request/turn hooks，订阅 Core `AgentEvent`。也可直接经 `ModelRuntime` 调模型，不一定经过 Agent Loop。 |
| **`pi-agent-core`**（`packages/agent`） | 通用执行：`Agent` 持有状态、队列和当前 Run；`runLoop` 控制 Turn、调用流函数、调度工具和提交消息。它不读写 Session、不认识 `pi.on()`，也不实现 Coding 的 compaction 或 retry 策略。 | [`Agent.createLoopConfig`][core-config] 向 loop 传 callbacks；从 `pi-ai` 使用消息/流类型、transcript 与参数校验工具；经注入的 `StreamFn` 和执行器回调反调宿主。独立使用时须提供 stream 函数或配置默认 stream；不是硬编码某家 provider。 |
| **`pi-ai`**（`packages/ai`） | 模型／协议层：`TranscriptContext`、`AssistantMessageEventStream`、`AssistantMessage`/`ToolCall`/`ToolResultMessage`，以及适配器、payload、传输、归并、用量与停止原因。共享类型不意味着它执行工具或管理 Loop。 | [`ModelRuntime.streamSimple`][runtime] 选择 ChatProvider 并调用 `provider.streamSimple`；适配器返回流，在可用的位置调用 `onPayload`、`onResponse`、`onProviderStreamEvent`。不会直接调用 Coding 扩展或 Core loop。 |

实际路径是 **Coding host → Core Agent → 注入的 Coding `streamFn` → Coding `ModelRuntime` → `pi-ai` adapter**；返回走异步流。Core 的 tool/turn callbacks、Core 订阅者和 provider callbacks 是三类不同的反向通道。TUI、print/JSON、RPC 和 SDK 共享宿主机制，消费的事件视图不全相同。

## Pi Implementation Pipelines

<a id="context"></a>
### 1. Context Assembly：由当前分支得到本次请求 transcript

| 执行节点 | Package / 源码 | 输入 → 输出 / 状态变化 |
|---|---|---|
| **接收输入，准备启动** | Coding · [`AgentSession.prompt`][prompt]、[`_startRun` / `_prepareRun`][start]、[`_preparePromptAndToolLoadout`][loadout]、[`buildSystemPromptSections`][system] | 命令可由宿主处理而不发请求；忙时可按 `streamingBehavior` 入队。启动时可先检查 compaction，`before_agent_start` 后形成 user/custom、待注入消息和可选的 system sections 差量。基础提示、项目资源、tool snippets 与 skill 索引不是模型读取了全部资源的证明。 |
| **提交本轮输入与工具声明** | Core · [`runAgentLoop` / `runLoop`][loop]、[`declareToolChanges`][decl]; Coding · [`_installAgentNextTurnRefresh`][next] | 首次运行加入启动消息；后续 Turn 由 Core 调 `prepareNextTurn`，Coding 可先压缩、重算 loadout。Core 合并 prepared／队列输入，把可执行工具与 transcript 声明的差异写成 `toolsAdded`/`toolsRemoved`，通过消息事件交给宿主记录。 |
| **以分支重新投影，选本次模型** | Core · `prepareRequest`；Coding · [`_installAgentRequestProjection`][projection]、[`SessionManager.buildSessionProjection`][session-projection] | 每次将已提交的当前叶祖先按最新 compaction / 有效 edits 投影为消息及来源，保留独立的 executable tools。虚拟模型可用该时点的投影与失败信息路由，必要时按实体窗口压缩后重新投影；不把本次实体选择改写成全局选择。路由在下行的 `context` 修改之前。 |
| **临时改写与转换** | Core · [`streamAssistantResponse`][stream]；Coding · [`emitContext`][ctx]、[`_installHiddenDeclarationsProjection` / `_installAgentForcedPromptProjection`][forced]、[`convertToLlm`][messages]；AI · [`normalizeContext`][transcript] | `transformContext`（`context` → `context_with_system` → 隐藏声明过滤 → 可选强制 system prompt）→ `convertToLlm` → `normalizeContext`。摘要、`custom_message`、未排除的宿主 shell 记录可以成为模型侧 user。输出是 `TranscriptContext`，不是最终 payload；适配器还能折叠 system、重写工具与图像表示。请求变换不回写 Session 树。 |

**观察／介入。** `buildSessionProjection`/只读 `ctx.sessionManager` 看 entry 来源；Config、`before_agent_start`、`setActiveTools()`、`prepareLoadout` 改装配来源；`context` / `context_with_system` 只改请求视图；需修改持久投影时用 `turn_end` / `agent_before_settle` 的 entry drafts 或对应的 Session 操作。详见 [Context 与 Session 入口](pi-harness-hooks-events.md#context)。

**已有统计。** 19,875 条 assistant 锚按严格祖先做归档投影；跨锚按出现累加，`toolResult` 占非 system 正文代理 55.4%，assistant 占 42.2%。16,451 个锚可重建至少一条 system 记录。107 对压缩前后投影、重复项与声明分量见[上下文观察](../observations/harness-statistics.md#context)。尺寸代理不是实际 token、最终请求或缓存节省量。相关问题：[回执开销](../issues/README.md#repeat) · [压缩后信息来源](../issues/README.md#context)。

<a id="model"></a>
<a id="api"></a>
### 2. Model Invocation & Response Processing：一条请求链，两个交叠的子流程

| 子流程 / 执行节点 | Package / 源码 | 输入 → 输出 / 状态变化 |
|---|---|---|
| **Invocation · 驱动与认证** | Core · [`streamAssistantResponse`][stream] → Coding · [`createAgentSession` 的 `streamFn`][sdk-stream] → [`ModelRuntime.prepareRequest/streamSimple`][runtime] | 已归一化的 transcript、model、reasoning、signal 与选项进入调用。Coding 从设置补传输/超时/重试选项，解析 provider、auth、base URL 和 headers。`before_provider_headers` 运行于此处合并后、适配器专属 headers 构造前。`pi-ai.lazyStream` 可把准备失败转成流的终态错误，未必发了线上请求。 |
| **Invocation · payload 与传输** | AI · [`openai-responses.stream/buildParams`][responses]、[`retryProviderRequest`][provider-retry]；对照 [`openai-codex-responses.stream`][codex]、[`processWebSocketStream`][codex-ws] | 适配器按能力变换 transcript、构造 provider payload，调用 `onPayload`（扩展 `before_provider_request`），再发送。Responses 示例的 retry 包的是取得 HTTP response，不包后续 SSE 消费；Codex 可重连、选择 SSE 回退，缓存 WebSocket 可能在 payload hook 后构造增量与 `previous_response_id`。`onResponse` 报的是支持路径的 HTTP status/headers，不是模型完成。 |
| <a id="response"></a>**Processing · 流式归并** | AI · [`processResponsesStream`][responses-stream]、[`parseToolCallArguments`][args]、[`AssistantMessageEventStream`][event-stream] | 以 Responses 为例：适配器先建空的 `AssistantMessage`（`pending`），拿到 HTTP response 后发 `start`；随后解析 stream item，边读边归并 text/thinking，并在工具 item 到达时建立 `ToolCall` 块。在支持路径以 `onProviderStreamEvent` 暴露归一化前的已解析对象。抽象流发 `start`、`text_*`/`thinking_*`/`toolcall_*` 与 `done`/`error`。适配器生产事件，Core 同时消费，不能把两者画成两个连续时间段。工具参数增量用于展示；完成项才做完整参数对象解析，不能得到对象则记录 `argumentsError`（以 Responses 为例）。终态归并 `stopReason`、可用 usage 等；`toolcall_end` 只结束内容块，不能执行。 |
| **Processing · 提交终态** | Core · [`streamAssistantResponse`][stream]、[`Agent.processEvents`][core-state] → Coding · [`_handleAgentEvent` / `_emitExtensionEvent`][agent-event] | 将 partial 映射到 `message_start/update`，获得 `response.result()` 后提交 `AssistantMessage` 并发 `message_end`。无 start 的终态会补 start；Core 若在 prepare 等步骤抛错也可合成失败消息（[`handleRunFailure`][core-run]）。Coding 扩展可同角色替换终态，然后 SDK 通知、Session append，之后 Core 才读终态和动作槽位。 |

**观察／介入。** `before_provider_request` 可替换 payload，`after_provider_response` 只报受支持的 HTTP 响应，`provider_stream_event` 看已解码但尚未归一化的 provider 对象；它们都不等于 `message_update/end`。SDK `message_update` 带累计视图；[JSON/RPC][json] 序列化去掉大快照，保留子事件和累计 usage。`message_end` 可改 Core 随后看到的终态，却不能撤回已发送的字节或已经显示的增量。[各表面的覆盖](pi-harness-hooks-events.md#provider)。

**已有统计。** 归档自报 35 个 `provider/model` 组合、3 种 `api`，主 assistant 报告约 20.01 亿 total tokens，另有 compaction 和少量工具用量。`durationMs` 仅 9,145 / 19,875，依时间与 adapter 缺失不均，不等于首增量延迟、物理 attempt 或整段活动耗时。基线实现用单调时钟从设置该字段的 stream 创建计到终态；转发已有耗时不重计。[请求计量](../observations/harness-statistics.md#api) · [失败归因](../issues/README.md#recovery)。终态 17,180 条 `toolUse`、1,743 `stop`、889 `error`、63 `aborted`，无 `length`；17,227 条有槽位（宽度 1–22），`toolUse` 中 15,795 条无 text 块。归档不能恢复增量、执行校验或实际渲染。[块组成与分布](../observations/harness-statistics.md#response)。

<a id="tools"></a>
### 3. Tool Execution：从终态槽位到本轮结果

| 执行节点 | Package / 源码 | 输入 → 输出 / 状态变化 |
|---|---|---|
| **选分支与调度** | Core · [`runLoop`][loop]、[`failToolCallsFromTruncatedMessage` / `executeToolCalls`][tool-batch] | 等 assistant `message_end` 返回后才扫描 `content` 中的 `ToolCall`。`error/aborted` 不处理这些槽位；`length` 有槽位则合成错误结果（可发 start/end），不跑 hooks/执行器。其他路径以是否有槽位分支，不仅看 `toolUse`。设为 sequential 或命中任一 sequential 工具时整批串行，否则默认并行。 |
| **预检与执行** | Core · [`prepareToolCall`][tool-pre]、[`executePreparedToolCall`][tool-exec] → AI · [`validateToolArguments`][validation]；Coding · [`AgentSession._beforeToolCall`][tool-hook] | `tool_execution_start` 先于实际执行；检查 abort/工具存在 → `prepareArguments` → 参数 schema 校验（可转换；检查 `argumentsError`）→ `beforeToolCall` 桥接扩展 `tool_call` → `execute(id, args, signal, onUpdate)`。未知、无效、阻断和部分取消都可直接产错误回执。并行批按槽位串行预检后才并发执行通过者；启动事件不是测并发执行的凭据。 |
| **归并与提交** | Core · [`finalizeExecutedToolCall` / `createToolResultMessage`][tool-final]，[`executeToolCallsSequential/Parallel`][tool-order]；Coding · [`_afterToolCall`][tool-hook] | 实际调用返回或抛错后 `afterToolCall` → 扩展 `tool_result` → Coding 图像规范化 → `tool_execution_end` → 构造 `ToolResultMessage`、发 message start/end，由宿主追加 entry。串行逐槽发结果；并行 end 可按完成先后，等 `Promise.all` 才按槽位序发结果消息。Core 在批次返回后将结果并入 loop context，再 `finishTurn`；能否进入下一次请求由 Control 决定。 |
| **嵌套调用（可选）** | Coding · [`executeCodemode`][codemode]、[`NestedToolCallRunner`][nested] → Core · [`runToolCall`][run-tool] | `ctx.executeTool()` 用 callable loadout、复用 Core 预检/执行/hooks。嵌套 start/update/end 由宿主发布，带 `parentToolCallId`；不会自动加一个模型槽位、独立结果消息或 Turn。记录附于外层结果的 `nestedCalls`（有界），不是嵌套结果正文。[传播与终止边界](pi-harness-hooks-events.md#nested)。 |

**观察／介入。** `tool_execution_{start,update,end}` 是状态通知，不是许可；`tool_call` 可阻断或原地改已校验参数（无二次校验）；`tool_result` 改执行回执，`message_end` 还可改提交给 Session 的消息。`AgentToolResult.terminate` 参与批次控制，不是 `ToolResultMessage` 的字段。`durationMs`（若有）计 `execute()`，不含预检、调度等待、`afterToolCall` 或整批等待；若工具内部自己排队，等待仍可能计入。内建工具各自截断（如 read 取头、bash 取尾），不是统一回执上限；edit/write 同文件排队不等于整批串行。SDK `customTools`、`registerTool`、被加载的内建扩展可插入实现；第三方 `pi-subagents` / `pi-dynamic-workflows` 的 runs、目录与 sidecar 不属于官方 Run/Turn。[Hook 对照](pi-harness-hooks-events.md#tools)。

**已有统计。** 28,419 个槽位、28,357 个结果，62 槽无配对；1,177 个结果 `isError=true`、13,981 个结果有执行耗时。五份第三方 sidecar 可对照 149 个调用；66 次 start 时已有未闭合 span；14 个完整多槽批次有 12 个 end 行序不同于结果落盘行序。不能外推全库并发率、执行重叠量或提速。[工具分布和行序](../observations/harness-statistics.md#tools) · [结果何时可用](../issues/README.md#batch)。

<a id="control"></a>
### 4. Loop Control：区分 Turn、Core Run 与宿主活动

**Turn**：Core 一次决策迭代，通常有一个 terminal assistant、零到多条 top-level tool results 和 turn start/end；准备异常也可能合成失败边界。**Core Run**：`Agent.prompt()` 或 `Agent.continue()` 启动的低层循环，含一个或多个 Turn；`agent_end` 是最后一个事件，不代表所有订阅者已返回（见 [`Agent.finishRun`][core-run]）。**宿主活动**（本文术语，不是 Session Entry）：`AgentSession._startRun` 从准备启动到收敛，可包多个低层 Run；同一 Session 可承载多次活动。Compaction 对切点所用的对话分段也不能当 Core Turn ID。

| 控制层 / 决策 | Package / 源码 | 分支与状态变化 |
|---|---|---|
| **Turn 完成** | Core · [`runLoop`][loop]；Coding · [`_installAgentBoundaryHooks` / `_dispatchTurnEndBoundary`][turn-boundary] | 批次结果完成后 `finishTurn` → Core `turn_end`。Core `finishTurn: end` 直接结束本 Run；`error/aborted` 仍调 `finishTurn`，但忽略其返回、跳过队列轮询并硬退出。正常路径全部槽位的 finalized result 都 `terminate: true`，只取消「由工具批次触发续行」，不是阻止其他输入。 |
| **同一 Run 内续行** | Core · [`runLoop`][loop]、[`Agent.createLoopConfig`][core-config] | 开始及批次后 poll steering；steering 在下一次请求前注入，不抢占流或取消余下工具，`prepareNextTurn` 耗时且先前无待投递时可再 poll。工具/steering 都不会触发下一轮才 poll follow-up，先于显式 `finishTurn: continue`；自然续转满足显式续行，不额外追加一轮。两个队列可按 `all` / `one-at-a-time` 排空；无后续才 `agent_end`。 |
| **低层 Run 之后** | Coding · [`_startRun` / `_handlePostAgentRun`][post-run]、[`_prepareRetry`][retry]、[`_omitRecoveryAttempt`][omit] | 宿主等 `Agent.prompt/continue` 返回后，优先对可重试错误做普通 retry：记 `auto_retry_start`、追加 omission edits（保留旧 entry）、可取消退避，再 `Agent.continue()` 开新 Run。之后检查 compaction/recovery 与剩余队列（含 `agent_end` handler 新入队）。`agent_end.willRetry` 只预估普通 retry；`auto_retry_end` 是宿主通知，不是 HTTP receipt。`Agent.continue()` 通常从非 assistant 尾续跑；assistant 尾若有队列可先用该队列构造新 prompt。 |
| **Compaction：为将来投影生成检查点** | Coding · [`_checkCompaction` / `_runAutoCompaction`][auto-compact]、[`compact`][manual-compact]、[`prepareCompaction` / `compact`][compact] → AI via `streamFn` | 启动前、同 Run 的下一轮前（虚拟路由可在 `prepareRequest` 检查）、低层 Run 后或手动触发。阈值压缩由 [`shouldCompact`][should-compact] 用估算的上下文量与 `contextWindow − reserveTokens` 比较，改变将来 transcript，不因成功必发下一轮；符合条件的最终 `overflow` / `length` 恢复会先剔除该 attempt 及结果，再尝试压缩并新开 Run，设一次恢复门槛。手动 `compact()` 先 abort，不自动重试被中断的 Turn。默认摘要可发独立模型请求（可分段），不是主循环 assistant；扩展也可取消或提供 compaction。 |
| **宿主收敛** | Coding · [`_runBeforeSettleBoundary`][before-settle]、[`_emitAgentSettled`][settled] | 常规恢复与队列处理后，`agent_before_settle` 可提交 drafts、请求新 Run（须有可续上下文）；取消可抑制续行。`agent_settled` 是通知，不可回改这次决策；其 handlers 结束前可延后新工作，不能把通知当成 `waitForIdle()` 已返回或用户已验收。启动准备抛错还可能在首个 Run 之前退出。 |

**观察／介入。** Core `Agent.subscribe()` vs Coding `AgentSession.subscribe()`；后者增补 `queue_update`、`auto_retry_*`、`compaction_*`、`summarization_retry_*`、`agent_settled` 等。`steer()`/`followUp()`、`abort()`、`waitForIdle()` 都要注明调用层；Core abort 传递 `AbortSignal`，不等于已经运行的工具被强制终止。Provider 重试（如两个 Responses 路径默认 HTTP retry 为 0）不等于宿主普通 retry（默认 3 次，不含首次），也不等于摘要自身的 retry 或恢复后新 Run。扩展 `turn_end`/`agent_before_settle` 不是 Core `finishTurn: end`；`continue: false` 不能覆盖自然续行。[控制与压缩事件对照](pi-harness-hooks-events.md#control)。

**已有统计。** 物理文件尾仅 256 / 419 为 `stop`；按末追加节点祖先上最后一个 user/assistant/toolResult 看是 375 / 419。19,445 条有前驱 assistant，其中 17,797 条父链没夹着 user，也包括 138 条从 `stop` 续出的记录。不据此推断 Run 数、Run 时长、队列输入或重试。[可见转移、尾部与资源](../observations/harness-statistics.md#control)。

## 给 Explorer / Program 的接口与未解决问题

- **每个 Part 以「输入 → 步骤/分支 → 输出／状态」为主线。** 节点标 `part`、`owner package`、`symbol`/`source`；观测与介入关联同一节点但分开列，需注明表面、发出／消费、可改变什么、是否有默认 entry。透视 Core 与宿主，不提供虚构的一条全局事件日志。事件契约见 [Hooks & Events Mapping](pi-harness-hooks-events.md)，历史与实时证据的区别见 [Session、Events 与模型输入](pi-harness.md)。
- **推导粒度先于统计。** `activity → core run → turn / logical model invocation → transport attempt` 和 `tool batch → model-issued slot → nested call` 是候选关联轴，不是当前归档已有字段。应另标主 Loop、摘要、cache warming、扩展自发请求；一条 `AssistantMessage` 不是一张请求、attempt 或账单。旧 `#api` / `#response` 和对应指标原样归属 Model 的两个子视图，本轮不迁移 Program 或 Web。
- **仍缺证据。** 哪些 provider/transport 能提供一致的 attempt、失败阶段和首增量？从投影来源到实际发送（含缓存增量）丢了哪些关联？批次等待是在预检、工具长尾还是归并交付？何时实际续行、因队列还是恢复？先用有明确调用来源的前瞻观测验证，仅记录必要的关联键、尺寸、单调时间和原因。不要从历史无事件推断无执行，不默认采集请求正文、实参或认证头。[保留的四个研究问题](../issues/README.md) · [复跑与统计口径](README.md#reproduce)。

[tag]: https://github.com/earendil-works/pi/tree/v1.7.0
[sdk]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/sdk.ts#L191
[sdk-stream]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/sdk.ts#L340-L443
[core-config]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/agent/src/agent.ts#L393-L515
[core-run]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/agent/src/agent.ts#L517-L570
[core-state]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/agent/src/agent.ts#L575
[loop]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/agent/src/agent-loop.ts#L111-L332
[decl]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/agent/src/agent-loop.ts#L342
[stream]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/agent/src/agent-loop.ts#L390-L480
[runtime]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/model-runtime.ts#L672-L786
[prompt]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session.ts#L2177
[start]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session.ts#L1958-L2061
[loadout]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session.ts#L1836
[system]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/system-prompt.ts#L128
[next]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session.ts#L963
[projection]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session.ts#L841-L907
[session-projection]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/session-manager.ts#L476-L577
[ctx]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/extensions/runner.ts#L1317-L1378
[forced]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session.ts#L1865-L1906
[messages]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/messages.ts#L157
[transcript]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/ai/src/utils/transcript.ts#L30
[responses]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/ai/src/api/openai-responses.ts#L150-L269
[provider-retry]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/ai/src/utils/provider-retry.ts#L115
[codex]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/ai/src/api/openai-codex-responses.ts#L237-L490
[codex-ws]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/ai/src/api/openai-codex-responses.ts#L1480-L1584
[responses-stream]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/ai/src/api/openai-responses-shared.ts#L543-L871
[args]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/ai/src/utils/json-parse.ts#L105-L143
[event-stream]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/ai/src/utils/event-stream.ts#L93
[agent-event]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session.ts#L1168-L1448
[json]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/modes/json-event.ts#L11-L60
[tool-batch]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/agent/src/agent-loop.ts#L488-L538
[tool-pre]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/agent/src/agent-loop.ts#L708-L780
[tool-exec]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/agent/src/agent-loop.ts#L824-L861
[validation]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/ai/src/utils/validation.ts#L54
[tool-hook]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session.ts#L717-L790
[tool-final]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/agent/src/agent-loop.ts#L862-L952
[tool-order]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/agent/src/agent-loop.ts#L540-L678
[run-tool]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/agent/src/agent-loop.ts#L793-L823
[codemode]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/extensions/codemode/execute.ts#L525-L588
[nested]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/nested-tool-calls.ts#L161
[turn-boundary]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session.ts#L911-L961
[post-run]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session.ts#L1958-L2100
[retry]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session.ts#L3936
[omit]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session.ts#L1313
[auto-compact]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session.ts#L3121-L3425
[manual-compact]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session.ts#L2893-L3090
[compact]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/compaction/compaction.ts#L861-L1005
[should-compact]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/compaction/compaction.ts#L267-L270
[before-settle]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session.ts#L2102
[settled]: https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session.ts#L1143-L1166
