// 机制参照固定到 Task 01 / Task 02 核对过的 Pi 源码，不给历史 Session 指派版本。
const commit = 'fb0fe823539f6d04850f6e34748c01f01f212e1f';
// 插入行：[接口类型, 名称, 作用, 观测 ID, 可选位置]。
const source = (symbol, path) => [symbol, `https://github.com/earendil-works/pi/blob/${commit}/packages/${path}`];
const coding = (symbol, path) => source(symbol, `coding-agent/src/core/${path}`);
const core = (symbol, path) => source(symbol, `agent/src/${path}`);
const ai = (symbol, path) => source(symbol, `ai/src/${path}`);

export const packages = {
  coding: ['Coding Agent', 'pi-coding-agent', '负责输入、Session、扩展、工具装载、模型选择与宿主恢复。'],
  core: ['Agent Core', 'pi-agent-core', '驱动 Run / Turn，维护队列和消息，调度工具；不读写 Session。'],
  ai: ['AI', 'pi-ai', '提供共享消息类型和 Provider adapter，负责协议、传输与流解析；不调度工具。'],
};

export const parts = {
  context: {
    name: 'Context Assembly', zh: '装配上下文', abstract: '选取消息、指令与工具声明',
    input: '当前状态、输入与工具能力', output: 'TranscriptContext 与本次模型选择',
    nodes: {
      input: {
        title: '接收与准备输入', owner: ['coding'], flow: '新输入 → 处理、入队或启动',
        text: 'Coding Agent 先处理已注册命令；它们不一定触发模型请求。忙时可按 streamingBehavior 送入 steering 或 follow-up 队列。启动宿主活动时，可先检查 Compaction，再准备提示、工具和起始消息，之后交给 Agent Core 启动 Run。',
        hooks: [
          ['Hook · Extension', 'input', '命令处理之后、普通输入展开之前；可改 text/images，或返回 handled 结束普通输入路径。', 'input', 'before'],
          ['Hook · Extension', 'before_agent_start', '宿主准备启动时可增补消息、修改 system 选项或强制 prompt；低层 retry 的 continue() 不重发。', 'before-agent-start'],
        ],
        sources: [coding('AgentSession.prompt / _preparePrompt', 'agent-session.ts#L2126-L2256'), coding('_prepareRun', 'agent-session.ts#L2011-L2062')],
        limit: '记录下来的消息不是完整输入事件流；不能数出哪些命令被宿主处理、何时入队或何时交付。',
        links: [['control/run', '队列如何触发下一轮']],
      },
      loadout: {
        title: '提交消息与工具声明', owner: ['core', 'coding'], flow: '起始 / 待投递消息 → 当前状态',
        text: 'Core 提交启动消息；续行时调用 Coding Agent 刷新资源和工具，可先做 Compaction。Core 的 declareToolChanges 将声明差异写成 system 消息的 toolsAdded / toolsRemoved。可执行工具、模型侧声明、Nested Calls 可调用的集合并不相同。',
        hooks: [
          ['Hook · Core → Coding', 'prepareNextTurn', '在已选定下个 Turn 后刷新状态；不是每次请求都触发的扩展事件。', 'refresh', 'before'],
          ['Hook · 工具定义', 'prepareLoadout', '装载已选工具时可改变说明或隐藏模型声明；隐藏声明不等于禁用执行。', 'loadout'],
        ],
        sources: [core('runLoop / declareToolChanges', 'agent-loop.ts#L111-L386'), coding('_installAgentNextTurnRefresh', 'agent-session.ts#L963'), coding('_applyToolLoadout', 'agent-session.ts#L1655-L1719')],
        charts: ['context-declarations'],
        limit: '归档里没有 system 记录，不能推断运行时没有提示；Skill 索引也不能证明模型看过 Skill 正文。',
        links: [['control/recovery', 'Compaction 如何改变历史输入']],
      },
      projection: {
        title: '沿分支选取历史与模型', owner: ['core', 'coding'], flow: '当前叶节点 → 请求用消息与来源',
        text: 'Core 在提交待投递消息之后调用 prepareRequest。Coding Agent 从 Session 当前叶节点沿 parentId 选择祖先，应用有效编辑与 Compaction 切点；必要时按虚拟模型路由选实体模型，并按其窗口压缩后重新选取。路由在扩展临时改写 Context 之前。',
        hooks: [
          ['Hook · Core → Coding', 'prepareRequest', '更新本次模型与 Context，不必改写全局模型选择。SessionManager.buildSessionProjection 可检查消息及来源。', 'project', 'before'],
          ['Hook / Event · Extension', 'session_before_tree → session_tree', '分支切换前可取消或调整分支摘要；更新叶节点、消息与工具后通知。不是每次按叶节点选历史都会触发。', 'tree'],
        ],
        sources: [coding('_installAgentRequestProjection', 'agent-session.ts#L841-L907'), coding('buildSessionProjection', 'session-manager.ts#L476-L577'), coding('navigateTree', 'agent-session.ts#L4139-L4340')],
        observation: 'Program 从每条已归档 AssistantMessage 的严格祖先重建当时可能携带的材料：不选兄弟分支，也不把当前响应算进自己的输入。同一历史条目可在多个锚点出现。',
        charts: ['context-sources', 'context-repeat', 'context-depth'],
        limit: '字节代理只度量选中的归档字段。它不是运行时 Context、Provider 实收的内容或 token 账单。',
        links: [['context/transform', '归档之后，请求还会怎么变？']],
      },
      transform: {
        title: '临时改写为模型 transcript', owner: ['core', 'coding', 'ai'], flow: '选中历史 → 请求专用 TranscriptContext',
        text: 'Core 调用注入的 transformContext：Coding Agent 先触发 context，再触发 context_with_system，随后过滤隐藏声明并应用可选的强制 system prompt。convertToLlm 把可投递的摘要、自定义消息等转换成模型侧消息，AI 再做 normalizeContext。之后 adapter 还可改写 system、工具与图像表示。',
        hooks: [
          ['Hook · Extension', 'context → context_with_system', '先改非 system 对话，再改含 system 的 transcript。只影响本次请求，不回写 Session 树。', 'context', 'before'],
        ],
        sources: [core('streamAssistantResponse', 'agent-loop.ts#L390-L480'), coding('emitContext', 'extensions/runner.ts#L1317-L1378'), coding('convertToLlm', 'messages.ts#L157'), ai('normalizeContext', 'utils/transcript.ts#L30')],
        limit: '历史没有临时改写后的 transcript，也没有最终请求体。即使归档字段齐全，也不能还原它们。要分开观测：归档来源 → 本轮 transcript → adapter payload → 实际发送。',
        links: [['model/transport', '看 adapter 与真实发送的差异'], ['control/session', '为什么请求改写不等于持久化']],
      },
    },
  },
  model: {
    name: 'Model Invocation & Response Processing', zh: '调用模型并处理响应', abstract: '构造请求，随流归并为终态',
    input: 'TranscriptContext、模型选择与请求选项', output: '增量（可选）与终态 AssistantMessage',
    nodes: {
      invocation: {
        title: '驱动调用与选择 Provider', owner: ['core', 'coding', 'ai'], flow: 'Core → 注入的 streamFn → adapter',
        text: 'Agent Core 的 streamAssistantResponse 调用 Coding Agent 注入的 streamFn；ModelRuntime 解析 Provider、认证、传输与 headers，再进入 AI adapter。准备失败也可形成终态 error，即使未发送请求。摘要等宿主调用不一定经过 Core Loop。',
        hooks: [
          ['Hook · Extension', 'before_provider_headers', 'ModelRuntime 合并 headers 之后、adapter 补自己的 headers 之前；可原地修改。不是逐次传输尝试的 Hook。', 'headers'],
        ],
        sources: [coding('createAgentSession · 注入 streamFn', 'sdk.ts#L340-L443'), coding('ModelRuntime.prepareRequest / streamSimple', 'model-runtime.ts#L672-L786')],
        charts: ['api-distribution', 'api-models', 'api-thinking'],
        limit: '这些是 AssistantMessage 自报字段，不是 Provider 调用分布、已成功传输次数或历史配置全集。',
      },
      transport: {
        title: '组装 payload 并传输', owner: ['ai', 'coding'], flow: 'adapter payload → 传输；与流消费交叠',
        text: '以 Responses 为例，adapter 构造 payload 后调用 onPayload 再发送。HTTP retry 可用于取得 response，不覆盖之后的 SSE 消费；Codex 可重连或回退 SSE，缓存 WebSocket 也可能在 Hook 之后才改成增量 payload。',
        hooks: [
          ['Hook · Provider → Extension', 'onPayload → before_provider_request', '发送前可替换 adapter 交出的 payload；不等于线上的最终字节或每次重试。', 'payload', 'before'],
          ['Event · Provider → Extension', 'onResponse → after_provider_response', '观察受支持路径的 HTTP status 与 headers；不是流完成，不覆盖无 HTTP 响应及所有传输。', 'response'],
        ],
        sources: [ai('OpenAI Responses · stream / buildParams', 'api/openai-responses.ts#L150-L269'), ai('Codex · processWebSocketStream', 'api/openai-codex-responses.ts#L1480-L1584'), ai('retryProviderRequest', 'utils/provider-retry.ts#L115')],
        charts: ['api-coverage', 'api-latency'],
        limit: 'durationMs 是有字段的流计时，不是首增量、单次 HTTP 尝试或用户等待。归档不能还原实际发送内容、失败阶段或传输重试次数。',
        links: [['control/recovery', '传输重试与宿主重开 Run 有何不同？']],
      },
      stream: {
        title: '随流归并响应', owner: ['ai', 'core', 'coding'], flow: 'Provider item → 内容块与增量通知',
        text: 'AI adapter 边读边归并 text、thinking、ToolCall，并把抽象流交给 Core。Core 同时消费并发出消息更新，不需要等待完整模型调用结束才开始处理。以 Responses 为例，工具内容块结束时解析完整参数对象，失败可留 argumentsError；这还不是执行参数校验。',
        hooks: [
          ['Event · Provider → Extension', 'onProviderStreamEvent → provider_stream_event', '支持路径可观察已解码、尚未归一化的 Provider item；不是网络原始帧。', 'provider-stream'],
          ['Event · AI → Core → Coding', 'toolcall_* → message_update', '内容块进展，不触发工具执行。SDK 的累计快照与 JSON/RPC 的裁剪视图不同。', 'delta'],
        ],
        sources: [ai('processResponsesStream', 'api/openai-responses-shared.ts#L543-L871'), core('streamAssistantResponse', 'agent-loop.ts#L390-L480'), source('JSON/RPC · 事件序列化', 'coding-agent/src/modes/json-event.ts#L11-L60')],
        limit: '全库归档只保留终态，无法比较增量、首字延迟或 UI 实际展示。局部 sidecar 也不是 Provider 原始流。',
      },
      commit: {
        title: '提交终态 AssistantMessage', owner: ['core', 'coding'], flow: '终态 → 工具分支，或直接交给控制层',
        text: 'Core 等待流的终态，将 AssistantMessage 写入状态，再发 message_end。Coding Agent 可替换同角色终态；之后通知 SDK 并追加 Session Entry，Core 才根据最终内容与 stopReason 决定是否进入工具批次。响应内容也可交给用户，展示不是 Loop 的结束条件。',
        hooks: [
          ['Hook / Event · Core → Extension → SDK', 'message_end', '扩展可改后续工具决策看到的终态；SDK 是通知。不能撤回已发送的请求或已显示的增量；持久化的是最终消息，不是事件。', 'message-end'],
        ],
        sources: [core('streamAssistantResponse', 'agent-loop.ts#L390-L480'), coding('_handleAgentEvent / _emitExtensionEvent', 'agent-session.ts#L1168-L1448')],
        charts: ['response-stops', 'response-width', 'response-blocks', 'api-tokens', 'api-reported-usage'],
        limit: '已记录响应不是实发请求；终态 ToolCall 也不是工具已执行的依据。usage 是报告值，不能当作账单。',
        links: [['tools/dispatch', '有可处理的 ToolCall：进入工具分支'], ['control/turn', '无 ToolCall 或硬退出：直接判断后续'], ['control/session', '消息如何变成 Session Entry']],
      },
    },
  },
  tools: {
    name: 'Tool Execution', zh: '执行工具（可选）', abstract: '有动作时执行 · 返回结果',
    input: '终态 ToolCall 与运行时可执行工具', output: '执行更新、ToolResult 与批次控制信号',
    nodes: {
      dispatch: {
        title: '按终态选择执行分支', owner: ['core'], flow: 'ToolCall → 串行 / 并行；异常另走分支',
        text: 'error / aborted 跳过工具批次，交给 Loop Control；length 有 ToolCall 时合成错误结果，不执行工具或调用工具 Hooks。其余路径按是否有 ToolCall 决策，不只看 toolUse。配置要求串行，或批中任一工具要求 sequential，整批就串行；否则默认并行。',
        hooks: [
          ['Event · Core → Coding', 'tool_execution_start', '早于预检，也可出现在 length 合成路径；是通知，不是执行许可或进入执行器的证据。', 'tool-start'],
        ],
        sources: [core('runLoop · stopReason 分支', 'agent-loop.ts#L248-L306'), core('failToolCallsFromTruncatedMessage / executeToolCalls', 'agent-loop.ts#L488-L538')],
        charts: ['tools-profile'],
        limit: 'ToolCall 块只记录模型的动作意图；未配对不等于执行失败，工具同名也不证明历史用了哪个实现。',
        links: [['model/commit', '回看终态的内容块'], ['control/turn', '跳过工具批次时进入控制层']],
      },
      execute: {
        title: '预检、拦截与执行', owner: ['core', 'ai', 'coding'], flow: '校验 → Hook → execute（通过时）',
        text: 'Core 查找工具、处理取消、准备参数并用 AI 的校验工具检查 schema。只对通过预检的调用，经 Coding Agent 的 beforeToolCall 桥接扩展，再进入 execute。并行批也先按 ToolCall 顺序完成整批预检；之后仅并行执行通过的调用。',
        hooks: [
          ['Hook · Core → Extension', 'beforeToolCall → tool_call', '在 schema 校验之后可阻断或原地改参数，不做二次校验。未通过前置校验的调用不到这里。', 'before-tool', 'before'],
          ['Event · Core → Coding', 'tool_execution_update', '执行器的 onUpdate 通知，不是模型参数增量；默认不单独写 Session Entry。', 'tool-update'],
        ],
        sources: [core('prepareToolCall / executePreparedToolCall', 'agent-loop.ts#L708-L861'), ai('validateToolArguments', 'utils/validation.ts#L54'), coding('_beforeToolCall', 'agent-session.ts#L717-L790')],
        charts: ['tools-duration'],
        limit: '历史没有完整的预检、阻断和 execute 入口记录；不能用 start/end 数出实际执行次数。',
        links: [['tools/codemode', '若执行的是 Code Mode，展开 Nested Calls'], ['tools/results', '普通工具：看结果如何提交']],
      },
      codemode: {
        title: 'Code Mode 与 Nested Calls', owner: ['coding', 'core'], flow: '可选分支 · 顶层 codemode → 子调用 → 父 ToolResult',
        text: '模型发出的是一个顶层 codemode ToolCall。脚本通过 ctx.executeTool 使用 callable 工具集合，Coding Agent 的 NestedToolCallRunner 复用 Core runToolCall 的预检与 Hooks，但自行发布嵌套 Events，不走 Core 的 Agent.processEvents。Nested Call 不会新增模型 ToolCall、独立 ToolResultMessage 或 Turn。',
        observation: '同一个父 ToolResult 可留下两种列表：Code Mode 的 details.calls（展示快照，可含模型 helper），以及父消息 message_start 时附加的 nestedCalls.calls（有界记录器汇集全部后代）。两者有重叠，不能相加。父 content 是脚本选择并格式化后的输出，并非子结果正文的拼接。',
        hooks: [
          ['Hook · Core → Extension', 'tool_call / tool_result', '仍走执行 Hooks，扩展收到直接父 parentToolCallId。子调用的 terminate 不直接控制顶层批次。', 'nested-hooks'],
          ['Event · Coding → Extension / SDK', 'tool_execution_start / tool_execution_update / tool_execution_end', '嵌套事件带直接父 ID；start 可早于排队结束。外层脚本进度另有 update，不能当作新的调用。', 'nested-events'],
          ['Event · Core → Coding', 'message_start / message_end', '父结果的 start 附加 nestedCalls 和子调用报告的 usage；随后 end 按顶层消息规则提交。', 'parent-message'],
        ],
        sources: [source('executeCodemode', 'coding-agent/src/extensions/codemode/execute.ts#L525-L588'), coding('NestedToolCallRunner / NestedCallRecorder', 'nested-tool-calls.ts#L18-L263'), core('runToolCall', 'agent-loop.ts#L793-L823'), coding('_handleAgentEvent', 'agent-session.ts#L1168-L1240')],
        charts: ['code-snapshots', 'code-months', 'code-nested-tools', 'code-timing', 'code-output'],
        limit: '记录器限 256 项，并限制参数体积；complete=false 也可能只表示参数省略，并非丢了一个调用。没有覆盖这些样本的 Code Mode Events；无法观测实际子调用总数、完整顺序、用户等待或 token 节省。',
        links: [['tools/results', '回到顶层 ToolResult 的归并路径']],
      },
      results: {
        title: '归并批次并提交 ToolResult', owner: ['core', 'coding'], flow: '结束通知 → 结果消息 → 并入 Turn',
        text: '实际 execute 返回或抛错后先走 afterToolCall、宿主图像规范化，再发 tool_execution_end；预检失败等可合成错误结果，跳过该 Hook。并行批的 end 可按完成顺序出现，但 Core 等整批结算，按原 ToolCall 顺序发 ToolResultMessage；待结果并入本轮 Context 才到 finishTurn。',
        hooks: [
          ['Hook · Core → Extension', 'afterToolCall → tool_result', '实际 execute 之后可改 content、details、isError 和 usage 等；不是 ToolResultMessage，也不是持久化通知。', 'after-tool', 'before'],
          ['Event · Core → Coding', 'tool_execution_end → message_start / message_end', '先通知工具状态，再发布消息。message_end 仍可改最终消息，Coding 随后追加 Session Entry。', 'tool-end'],
        ],
        sources: [core('executeToolCallsSequential / Parallel', 'agent-loop.ts#L540-L678'), core('finalizeExecutedToolCall / createToolResultMessage', 'agent-loop.ts#L862-L952'), coding('_afterToolCall', 'agent-session.ts#L717-L790')],
        charts: ['tools-event-order', 'tools-event-overlap', 'tools-event-coverage', 'tools-errors'],
        limit: 'Event 行序、执行完成、结果写入与模型收到结果是不同边界。局部 sidecar 的重叠不是实际 CPU 并行率，也不能外推到全库。',
        links: [['control/turn', '结果齐备之后，是否进入下个 Turn？'], ['control/session', 'SDK 通知与持久化有何不同？']],
      },
    },
  },
  control: {
    name: 'Loop Control', zh: '决定续行或等待', abstract: '继续、恢复，或等待新输入',
    input: '终态响应、可选的批次结果、队列与策略', output: '续行（回到装配）、恢复或等待',
    nodes: {
      turn: {
        title: '完成 Turn，判断是否续行', owner: ['core', 'coding'], flow: 'Turn 边界 → 同一 Run 继续 / 结束',
        text: 'Turn 通常含一个终态 AssistantMessage 与本批可选的顶层 ToolResult。Core 调 finishTurn 再发 turn_end。正常路径可显式 end；否则依次考虑工具触发、steering、follow-up，最后才履行显式 continue。全部工具结果 terminate=true 只取消工具触发的续行；error / aborted 硬退出，不采纳 finishTurn 返回或轮询队列。',
        hooks: [
          ['Hook · Core', 'finishTurn', '可返回 end 或 continue；有自然续行时不额外增加一轮。', 'finish-turn', 'before'],
          ['Hook / Event · Coding / Core', 'turn_end', 'Coding 的扩展边界可提交草案并请求续行，不能用 continue:false 覆盖自然续行；Core 同名 Event 是通知。只写接受的草案。', 'turn-end'],
        ],
        sources: [core('runLoop · finishTurn 与队列顺序', 'agent-loop.ts#L248-L332'), coding('_installAgentBoundaryHooks', 'agent-session.ts#L911-L961')],
        limit: '父链上可见消息，不能据一条 user、stop 或工具结果划定历史 Turn。',
        links: [['context/loadout', '同一 Run 续行 → 回到装配'], ['control/run', 'Core Run 结束 → 交给宿主']],
      },
      run: {
        title: 'Core Run 结束，宿主接手', owner: ['core', 'coding'], flow: 'agent_end → Coding Agent 决定是否开新 Run',
        text: 'Core Run 由 Agent.prompt() / Agent.continue() 启动，包含一个或多个 Turn。Core 的 agent_end 是最后一个事件，不保证这时订阅者都已结束。Coding Agent 等低层调用返回后，才处理普通 retry、Compaction 恢复与剩余队列（也包括 handler 在 agent_end 新入队的消息）。一个宿主活动可包多个 Core Run。',
        hooks: [
          ['Event · Core → Extension / SDK', 'agent_start / turn_start / agent_end', 'Core 生命周期通知。Coding 的 willRetry 是普通 retry 的预估，不包括所有恢复路径。', 'run-events'],
          ['Event · SDK', 'queue_update', 'Coding 的队列通知；steer() 在下次请求前注入，不抢占当前流或强制取消工具。', 'queue'],
        ],
        sources: [core('Agent.finishRun', 'agent.ts#L517-L570'), coding('_startRun / _handlePostAgentRun', 'agent-session.ts#L1958-L2100')],
        charts: ['control-transitions', 'control-edges'],
        limit: '父链有续转证据，但不能判断同一 Run、队列投递或自动恢复。sidecar 的 runId 是第三方作用域，不是 Core Run ID。',
        links: [['control/recovery', '可恢复时：为何重开 Run？'], ['control/settle', '不再恢复时：如何收敛？']],
      },
      recovery: {
        title: 'Retry 与 Compaction（条件路径）', owner: ['coding', 'ai'], flow: '错误或窗口压力 → 恢复、更新后续输入',
        text: '普通 retry 先追加 omission edits，旧 entry 仍保留；可取消的退避后用 Agent.continue() 开新 Run。符合条件的 overflow / length 恢复会先剔除当前尝试及结果，再尝试 Compaction。Compaction 还可发生在启动前、下一 Turn 前、Run 后或由用户触发；成功本身不必然续行。默认摘要可独立调用模型，不属于主 Loop 的响应。',
        observation: '配对比较压缩点前后的归档正文，并不直接衡量保留了哪些约束、线上用量变化或模型是否遵循摘要。',
        hooks: [
          ['Event · SDK', 'auto_retry_start / auto_retry_end', '宿主重试通知，不是 HTTP 响应或实际传输次数；省略编辑也不等于一次 retry。', 'retry'],
          ['Hook / Event · Extension / SDK', 'session_before_compact → session_compact', '有 preparation 才能取消或提供摘要和切点。成功追加 compaction 后通知；失败走 session_compact_failed。SDK 的 compaction_start / compaction_end 与摘要 retry 各有边界。', 'compact'],
        ],
        sources: [coding('_prepareRetry', 'agent-session.ts#L3936-L3979'), coding('_checkCompaction / _runAutoCompaction', 'agent-session.ts#L3121-L3425'), coding('prepareCompaction / compact', 'compaction/compaction.ts#L861-L1005')],
        charts: ['context-compaction'],
        limit: '历史记录无法完整区分普通 retry、摘要请求、传输尝试和恢复后的新 Run；压缩体积下降不是 token 节省。',
        links: [['context/projection', '新的切点会如何影响历史选择？']],
      },
      settle: {
        title: '宿主收敛并等待新输入', owner: ['coding'], flow: '恢复与队列处理完 → 再开 Run / 等待',
        text: '常规恢复与队列处理之后，Coding Agent 运行 agent_before_settle；只有接受续行请求且有可续上下文时才再开 Run。若不再推进，发 agent_settled。启动准备抛错也可能在首个 Core Run 之前结束。',
        hooks: [
          ['Hook · Extension', 'agent_before_settle', '可追加接受的草案、申请新 Run；活动取消可阻止续行。', 'before-settle', 'before'],
          ['Event · Extension → SDK', 'agent_settled', '通知，不是 veto；handler 结束前可延后新工作，不等于 waitForIdle() 已返回或用户已验收。', 'settled'],
        ],
        sources: [coding('_runBeforeSettleBoundary', 'agent-session.ts#L2102-L2129'), coding('_emitAgentSettled', 'agent-session.ts#L1143-L1166')],
        limit: '归档没有全量 agent_settled 与用户验收记录，不能计算宿主活动的结束时间或成功率。',
        links: [['context/input', '有新输入 → 开始下一次活动']],
      },
      session: {
        title: 'Session 生命周期与持久化', owner: ['coding'], flow: '横切边界 · 消息 / 草案 → 分支条目',
        text: 'Session 可跨多次宿主活动，不是 Run 或 Turn。普通消息从 Core 状态经 Coding 扩展处理、SDK 通知，再追加带 id / parentId 的 Session Entry。内存 Session 不写文件；Pi 1.7.0 新持久化文件等到包含 user 或 assistant 条目才首次写入。Session 切换、分叉及 Compaction 有各自的记录路径，并不等待整个 Loop 结束。',
        hooks: [
          ['Hook / Event · Extension', 'session_before_switch / session_before_fork', '替换或分叉之前可取消。session_start / session_shutdown 是宿主生命周期通知，不是 Core agent_start/end。', 'replace-session', 'before'],
          ['Event · SDK', 'entry_appended', '只覆盖部分显式追加路径，既不是每个 message_end 的同义词，也不是全量文件写入日志。', 'append'],
        ],
        sources: [coding('_handleAgentEvent · 追加消息', 'agent-session.ts#L1168-L1240'), coding('SessionManager._appendEntry / _persist', 'session-manager.ts#L1171-L1234'), coding('AgentSessionRuntime · 切换与退出', 'agent-session-runtime.ts#L152-L370')],
        charts: ['control-tail'],
        limit: '文件物理末条和分支上最后一条对话不是运行结束事件；历史版本的首次写入规则也可能与 1.7.0 不同。',
        links: [['context/projection', '这些条目如何进入新的请求？']],
      },
    },
  },
};
