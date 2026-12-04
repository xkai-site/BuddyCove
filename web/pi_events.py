"""Pi v1.7.0 API 目录：定义固定于源码；运行时计数与关联归档证据分开。"""

COMMIT = 'fb0fe823539f6d04850f6e34748c01f01f212e1f'
BASE = f'https://github.com/earendil-works/pi/blob/{COMMIT}/packages/'
CORE = 'coding-agent/src/core/'
SESSION = 'agent-session.ts'
RUNTIME = 'agent-session-runtime.ts'
RUNNER = 'extensions/runner.ts'
LOOP = 'agent/src/agent-loop.ts'
SDK = 'sdk.ts'


def source(location):
    return BASE + (location if location.startswith(('agent/', 'ai/')) else CORE + location)


def definition(trigger, effect, payload, gap, collect, location, node, *metrics):
    return dict(trigger=trigger, effect=effect, payload=payload, gap=gap, collect=collect,
                source=source(location), node=node, metrics=metrics, evidence='Source Verified', runtimeEvidence='Unobserved')


# 行顺序是在分类内的阅读顺序，不是跨请求、分支、并行工具的全局时间线。
EXTENSION = {
    'Startup / Resources': {
        'project_trust': definition(
            '启动或 Session 替换进入尚未解析信任的项目时，在加载项目扩展前询问全局／CLI 扩展；已有显式 override 或无待授权资源时跳过。',
            '首个 yes/no 生效并跳过内建询问；可 remember；undecided 继续默认流程。', 'cwd；返回 trusted、remember',
            'Session header 有 cwd，没有信任候选、决策历史或进程缓存。', '在 trust 解析与决策出口记录触发、决策来源、是否缓存和结果，不采路径。',
            'project-trust.ts#L38-L75', 'control/session'),
        'resources_discover': definition(
            '绑定的资源加载阶段，在 session_start 之后请求附加资源；reload 单独标记，无订阅时跳过。',
            '可贡献 skill、prompt、theme 路径；收集 handlers 的结果，不是逐次请求 Hook。', 'cwd、reason；返回三类路径列表',
            'system 分节不能归因于本事件，且不含发现失败或未使用资源。', '在 emitResourcesDiscover 记录阶段、handler 数、各资源类的贡献数量。',
            f'{RUNNER}#L1489-L1537', 'context/loadout'),
        'mcp_servers_change': definition(
            '扩展绑定后，有效注册／替换／注销触发完整快照；扩展加载期间的初始注册不发。',
            '通知，无 veto；分发不等待，密集变更可交错。实现该事件的扩展承担连接职责。', 'servers（注册快照）',
            'Session 无注册表变更；工具声明不是成功连接或注册变更。', '在 registry 变更与 dispatch 边界记录全量数量、变化类型和 generation。',
            f'{RUNNER}#L452-L474', 'context/loadout'),
    },
    'Session Events': {
        'session_start': definition(
            '绑定扩展 dispatch；可在 startup、new、resume、fork 或 reload 发生，同一文件可多次绑定。',
            '通知，可建立 session-scoped 状态。', 'reason、previousSessionFile（按路径）',
            'header 只见被保存的文件；无法识别 resume、reload、重绑或 ephemeral 会话。',
            '在绑定时记录实例 ID、操作 ID、脱敏前后 Session ID 与 reason。', f'{SESSION}#L3428-L3453', 'control/session', 'sessions'),
        'session_info_changed': definition(
            'setSessionName 先追加 session_info 再发 SDK，Extension dispatch 从调用方异步启动。',
            '通知，不能撤销已写入的名称。', 'name（归一化后；可 undefined）',
            '有 session_info 条目，不能证实历史代码走了哪条分发路径或某个扩展实际收到。',
            '在 Extension dispatch 处记录 rename 操作 ID、entry ID 和是否清空，不采名称。', f'{SESSION}#L4117-L4123', 'control/session', 'entry-session_info'),
        'session_before_switch': definition(
            '宿主准备 new / resume 时先向旧 runner 请求；批准且成功替换才接旧 shutdown / 新 start。',
            '可 cancel；欲打开的目标不一定能打开。', 'reason、targetSessionFile（resume）',
            '条目和 header 没有切换尝试、取消或原实例离开记录。', '在新建／切换入口记录操作 ID、原因、允许／取消／失败以及新旧 Session ID。',
            f'{RUNTIME}#L155-L195', 'control/session'),
        'session_before_fork': definition(
            'fork 或 clone 选择分支位置后、替换会话前向旧 runner 请求。',
            '可 cancel；skipConversationRestore 是预留，不应解释为已实现的恢复开关。', 'entryId、position（before/at）',
            'parentSession 只表示文件关系；没有尝试、取消、位置，不能反推事件次数。',
            '在 fork 入口和出口记录操作 ID、来源 Session/entry、position、结果。', f'{RUNTIME}#L174-L186', 'control/session', 'parent-link'),
        'session_before_compact': definition(
            '手工或自动压缩获得 preparation 后、调用摘要/提交前；缺 preparation 的路径不到这里。',
            '可 cancel 或提供 compaction；切点仍需校验。', 'reason、willRetry、preparation、branchEntries、customInstructions、signal',
            '归档只存提交结果；条目还可由 boundary draft 写入。无准备失败、取消或尝试标识。',
            '记录 compaction ID、reason、输入大小、preparation/override/cancel 结果。', f'{SESSION}#L3285-L3326', 'control/recovery', 'entry-compaction'),
        'session_compact': definition(
            '成功应用压缩，先 append 并刷新投影后通知；通常在对应 SDK compaction_end 之前。',
            '通知，不能取消已提交的压缩。', 'compactionEntry、fromExtension、reason、willRetry',
            '可见压缩条目，但 draft 也能追加；历史没有证明每条走过该 dispatch。',
            '在成功通知处关联 compaction ID、entry ID、来源及是否续行。', f'{SESSION}#L3339-L3381', 'control/recovery', 'entry-compaction', 'cut-delta'),
        'session_compact_failed': definition(
            '压缩失败或取消；手动/自动失败通知在 SDK compaction_end 后；重复 overflow 保护可跳过 before。',
            '通知，不能改失败分类。', 'reason、errorMessage?、aborted、willRetry、fromExtension',
            '未成功提交不会有相应 compaction 行；无可用失败分母，也不能以「没有摘要」判断失败。',
            '在失败/取消出口记录 compaction ID、phase、reason、错误分类及是否有 start。', f'{SESSION}#L1118-L1122', 'control/recovery'),
        'session_before_tree': definition(
            'navigateTree 准备离开旧叶时、可选的分支摘要生成前；无实际导航或无 handler 的路径可不发。',
            '可 cancel、改摘要说明与 label；替换摘要以请求生成摘要为前提。',
            'preparation（目标／旧叶／共同祖先／摘要选项）、signal', '父链和摘要条目不含纯导航、取消和尝试历史。',
            '在导航准备处记录导航 ID、目标/旧叶、请求总结及跳过／取消原因。', f'{SESSION}#L4139-L4229', 'context/projection', 'branched'),
        'session_tree': definition(
            '应用导航并重建消息/工具后通知；可只移内存叶，handler 此时可以再次导航。', '通知，无 veto。',
            'newLeafId、oldLeafId、summaryEntry?、fromExtension', '文件末链和结构叶都不是活动叶时间线。',
            '在应用导航后关联导航 ID、前后叶、摘要 entry（若有）与结果。', f'{SESSION}#L4295-L4340', 'context/projection', 'branched'),
        'session_shutdown': definition(
            '退出、reload 或替换时清理旧实例；替换先等待活动 abort 收敛，再处理 shutdown 与新实例绑定。',
            '通知，扩展可清理资源；不是 agent_end，也不能证明崩溃路径经过。', 'reason、targetSessionFile（按路径）',
            '物理末条或最后消息不代表 teardown，崩溃也可能没通知。',
            '在 teardown dispatch 记录实例 ID、操作 ID、reason，区分未闭合实例。', f'{RUNTIME}#L188-L202', 'control/session'),
    },
    'Agent Lifecycle': {
        'before_agent_start': definition(
            '外层宿主准备 Run 时在 Core prompt 前触发；低层 retry 的 continue 不重新发本事件。',
            '可附加自定义消息、调整 system 选项与工具或强制 system prompt。', 'messageType；prompt/images 或自定义 message；systemPrompt、systemPromptOptions',
            '起始消息和 system 差量不表明 handler 是否触发、覆盖了什么或低层重开了几次。',
            '在 emitBeforeAgentStart 记录活动 ID、入口来源、返回决策和增补数量。', f'{SESSION}#L2011-L2062', 'context/input'),
        'agent_start': definition(
            'Core 每启动一次 Run，Coding 转发给扩展并重置 turnIndex；一次宿主活动可启动多个 Run。',
            '通知，无 veto。', '无额外载荷', '消息或 user 记录不足以划分 run，失败也可能在首次 Run 之前。',
            '在 _emitExtensionEvent 关联 activity ID 与新 run ID，记录启动原因。', f'{SESSION}#L1354-L1385', 'control/run'),
        'agent_end': definition(
            'Core Run 末端通知；之后宿主还可 retry、压缩恢复或处理队列。', '通知；handler 可另行入队。',
            'messages（该低层 Run）；无 SDK 的 willRetry', '归档无 Run 边界；stopReason 或文件尾不是 agent_end。',
            '在扩展桥接记录 run ID、最终 stopReason 与消息数；另记宿主后续决策。', f'{SESSION}#L1354-L1448', 'control/run'),
        'agent_before_settle': definition(
            '常规恢复和队列已处理，宿主尝试收敛前；可续行后再次到达此边界。',
            '可提议受验证的 entries 和 continue；活动取消时已接受 drafts 仍可写入，但不续行。',
            'outcome、entries、continue、context', '可见的 drafts 没有归因，不能还原触发/拒绝/续行。',
            '在 emitBoundary 入口和提交后记录 activity ID、边界序号、接受/拒绝、实际续行。', f'{SESSION}#L2102-L2129', 'control/settle'),
        'agent_settled': definition(
            '活动已准备且不再自动推进后先发 Extension，再发 SDK；准备阶段提前失败可两者都不发。',
            '通知，不是 veto、用户验收或 waitForIdle 已返回。', 'aborted', '归档无活动终点、abort 状态和用户等待。',
            '在 _emitAgentSettled 记录 activity ID、aborted、单调时间和结束分类。', f'{SESSION}#L1143-L1166', 'control/settle'),
        'ui_prompt_start': definition(
            '受包装的有 UI 环境进入最外层阻塞 select/confirm/input/editor/custom；重叠调用合并。',
            '尽力通知，不等待 handler，也不改变 UI 结果。', 'reason=ui_prompt、kind、title?',
            '没有阻塞 UI 开始行；归档 user 消息不是提示次数。',
            '在 UI 包装器记录等待 span ID、kind、单调开始时间；不采标题或输入。', f'{RUNNER}#L582-L636', 'control/settle'),
        'ui_prompt_end': definition(
            '已发 start 的外层等待跨度在最后一个重叠弹窗退出时结束，含异常退出（finally）。',
            '尽力通知，不等待 handler。', 'reason=ui_prompt、外层 kind、title?', 'Session 无等待结束、配对键或真实耗时。',
            '与 start 共用 span ID，记录关闭/异常结果与单调结束时间，标记未闭合。', f'{RUNNER}#L595-L636', 'control/settle'),
    },
    'Turn / Message': {
        'turn_start': definition(
            'Core 选定新 Turn 发通知；Coding 递增每 Run 独立的 turnIndex。', '通知，无 veto。',
            'turnIndex、timestamp', 'Session 没有 turnIndex 或 Core Run ID；无法从 assistant 行反推所有边界。',
            '记录 run ID、turnIndex、单调时间与是否属于低层重开。', f'{SESSION}#L1354-L1385', 'control/turn'),
        'turn_end': definition(
            '常规路径在本轮消息提交后由 finishTurn 分发，再发 Core 通知；合成错误可在 Core 转发时补分发。',
            '可提交条目草案、请求下一轮；false 不拦自然续行；error/aborted 硬退出不采纳续行。',
            'turnIndex、message、toolResults、entry IDs、outcome、entries、continue、context',
            '有 assistant / ToolResult / 编辑或 draft，但没有该边界或提案来源、决定。',
            '在 _dispatchTurnEndBoundary 记录 run/turn ID、entry IDs、outcome、提议与实际续行。', f'{SESSION}#L911-L961', 'control/turn'),
        'message_start': definition(
            'Core 开始发布一条消息；启动输入、合成消息、工具结果及流式 assistant 都可触发。',
            '通知。父 toolResult 可由宿主先附加 nestedCalls 与子调用 usage。', 'message',
            '只存最终可持久化消息；无 start，也不知中间候选状态。',
            '在扩展桥接记录消息实例 ID、role、关联 Run/Turn 与起始时间。', f'{SESSION}#L1168-L1240', 'model/stream'),
        'message_update': definition(
            'Core 消费抽象流中的 assistant 更新；一次响应可多次，也可没有。', '通知，不是 tool call 执行，也不等同 provider 帧。',
            'message（累计快照）、assistantMessageEvent', '终态无法恢复增量顺序、次数或首增量延迟。',
            '在桥接按消息 ID 聚合增量类型数、首/末时间和尺寸。', f'{SESSION}#L1385-L1448', 'model/stream'),
        'message_end': definition(
            'Core 提交消息时经 Coding 发布；先扩展替换，再发 SDK，最后追加支持的 Session Entry。',
            '可替换同角色终态，可能改变此后的工具决策；不能撤回流或请求。', 'message；返回 message?',
            '归档只有最终消息；副录虽然捕获同名行，但未验证是这个 API 层。',
            '在 emitMessageEnd 关联消息实例、role、前后尺寸、是否替换及最终 entry ID。', f'{RUNNER}#L1163-L1200', 'model/commit', 'side-message'),
    },
    'Context / Provider': {
        'context': definition(
            '装配后由 transformContext 先发布非 system 消息视图；摘要等其他调用可绕过主 Loop。',
            '可改消息列表；只影响本次请求。', 'messages（非 system）', '只有历史投影，没有临时改写后的消息，也没有 Hook 分发。',
            '在 emitContext 第一段记录 invocation ID、前后角色数量/字节与来源。', f'{RUNNER}#L1317-L1378', 'context/transform', 'prefixes'),
        'context_with_system': definition(
            'context 之后、工具声明过滤和强制 prompt 等后续处理前。', '可改完整 transcript，包含 system；不写回 Session。',
            'messages（含 system）', 'system checkpoints 不能给出该阶段实时输出或执行频率。',
            '在 emitContext 第二段关联 invocation ID 记录 system/正文/工具声明的前后大小。', f'{RUNNER}#L1348-L1378', 'context/transform'),
        'before_provider_headers': definition(
            'ModelRuntime 合并 headers 后、adapter 补自己的 headers 前；并非逐传输 attempt。', '可原地修改，null 标记删除；不解释 handler 返回值。',
            'headers', '未存请求或 headers；不能用 AssistantMessage 推出该入口或发送次数。',
            '在 transformHeaders 记录 invocation ID、能力覆盖、修改数，不采 header 值。', 'model-runtime.ts#L672-L720', 'model/invocation'),
        'before_provider_request': definition(
            'adapter 支持 onPayload 时提交准备好的 payload；某些重连或差量模式仍会在之后调整。',
            '可返回非 undefined 替换 payload，处理按 handler 串接。', 'payload（provider 格式）',
            '归档没有 adapter payload 或每次发送尝试，无法从终态还原改写。',
            '在 onPayload 记录 invocation ID、adapter、修改及尺寸，再与传输层 attempt 关联。', f'{SDK}#L340-L443', 'model/transport'),
        'after_provider_response': definition(
            '支持 onResponse 的 adapter 收到 HTTP response 时；成功时在消费流前，有 response 的重试可能多次。',
            '通知；无 HTTP response 或 WS/流中错误不能靠它覆盖。', 'status、headers',
            '没有 HTTP response / attempt ID；stopReason 和 durationMs 不能还原实际请求。',
            '在 onResponse 关联 invocation/attempt ID，记 status、transport 和单调响应时间。',
            'ai/src/api/openai-responses.ts#L178-L243', 'model/transport'),
        'provider_stream_event': definition(
            '支持的 adapter 解码 provider item 后、归一化前；一个流可能发很多条或不可用。',
            '通知（视 data 为只读）；handler await 可延后消费。', 'provider、api、model、data',
            'Session 仅终态，没有已解码 provider items；也不能用 message_update 反推。',
            '按 stream/attempt ID 聚合 item 类型、数量、首末时间和采集能力。',
            'ai/src/api/openai-responses-shared.ts#L710-L725', 'model/stream'),
        'cache_warming_decision': definition(
            'PromptCacheWarmer 在拟定刷新前发估算和默认选择；可能周期性发生或直接停止。',
            '可覆盖 warm / stop，最后一个有效 action 生效；stop 结束当前轮 warming。',
            'warmCost、missCost、continuationProbability、action', '缓存 usage 或标记不是决策记录；无跳过原因和真实刷新覆盖。',
            '在决策与刷新尝试边界关联 decision ID，记录 action、覆盖值、估算及是否实际发送。',
            'cache-warmer.ts#L205-L276', 'model/invocation'),
    },
    'Model': {
        'model_select': definition(
            '显式 set 或 cycle 的模型选择路径通知；恢复 Session 不因此触发，虚拟模型逐请求路由另有路径。',
            '通知，无 veto；选择未变化不发。', 'model、previousModel?、source（类型允许 restore，源码无对应发射）',
            'model_change 与响应模型只见归档选择或状态，不能区分初始化、路由、通知及 handler。',
            '在模型选择分发记录 source、匿名前后模型、是否同值和关联 entry。', f'{SESSION}#L2640-L2709', 'model/invocation', 'entry-model_change'),
        'thinking_level_select': definition(
            '有效 thinking level 变化后发布；按模型能力夹取；SDK thinking_level_changed 在前。',
            '通知；写条目后发，不等待 handler 返回。', 'level、previousLevel', 'setting marker 可包含初始状态；响应字段不含变更源或事件。',
            '在 setThinkingLevel 分发记录前后有效值、模型能力以及关联 entry。', f'{SESSION}#L2774-L2813', 'model/invocation', 'entry-thinking_level_change'),
    },
    'Tool': {
        'tool_execution_start': definition(
            '顶层槽位预检前；length 合成路径也可发。嵌套 start 可早于排队后的实际执行。',
            '通知，不代表许可或 execute 入口。', 'toolCallId、toolName、args、parentToolCallId?',
            'ToolCall 是模型意图；sidecar 共用事件名，不能确认 Extension 层。',
            '在扩展桥接记录调用键、直接父键、槽位、时间与 synthesized 分支。', f'{LOOP}#L488-L577', 'tools/dispatch', 'side-start'),
        'tool_execution_update': definition(
            '执行器调用 onUpdate 时，经宿主转发；某些工具从不发，其他可多次发，嵌套可交错。',
            '通知，不是模型参数增量。', 'toolCallId、toolName、args、partialResult、parentToolCallId?',
            'ToolResult 仅保存最终结果或部分自有快照，没有 progress 事件。',
            '在转发处按调用键统计 update 次数、首末时间和大小。', f'{LOOP}#L825-L861', 'tools/execute'),
        'tool_execution_end': definition(
            '每槽最终结果的通知；可能是合成失败。并行槽位可按完成顺序结束，ToolResultMessage 仍按槽位序提交。',
            '通知，不修改结果。', 'toolCallId、toolName、result、isError、durationMs?、parentToolCallId?',
            '回执行序不等于完成序；已有同名侧录不能归因 Extension。',
            '在扩展桥接记录调用键、end 分类、execute 耗时可用性及完成顺序。', f'{LOOP}#L540-L692', 'tools/results', 'side-end'),
        'tool_call': definition(
            '实际工具路径中，查找、准备和 schema 校验成功后、execute 前；并行批先顺序进行整批预检；嵌套可达。',
            '可原地改 input（不重验），或 block/说明；阻断时 terminate 可参与批次判断。',
            'toolCallId、toolName、input、parentToolCallId?；返回 block/reason/terminate',
            '持久化的是模型参数或最终回执，不能区分校验没过、扩展阻断、执行器失败。',
            '在 _beforeToolCall 和 execute 入口关联调用键，分别记录预检、阻断、变更、是否执行。',
            f'{SESSION}#L717-L765', 'tools/execute', 'tool-slots'),
        'tool_result': definition(
            '实际 execute 返回或抛错后，before 预检早退及 length 合成结果不发；嵌套也可到达。',
            '可累积改 content/details/structuredContent/isError/usage；扩展返回不支持 terminate（Core Hook 可改）。',
            'toolCallId、toolName、input、content、details、isError、usage?、structuredContent?、parentToolCallId?',
            'ToolResultMessage 是后续归并结果；无 Hook 前字段、修改者及运行状态。',
            '在 _afterToolCall 关联调用键，记录耗时、前后错误标记、尺寸和是否覆盖。',
            f'{RUNNER}#L1231-L1279', 'tools/results', 'toolResult'),
    },
    'Input / User Bash': {
        'input': definition(
            '普通 prompt 路径在 extension 命令之后、skill/template 展开或入队前；已处理命令等路径跳过。',
            '可串接改 text/images；首个 handled 结束普通 agent 路径。', 'text、images?、source、streamingBehavior?',
            '只存经处理且提交的消息；原始输入、handled、排队等待和部分命令不可见。',
            '在 emitInput 记录输入 ID、来源、长度/图像数、继续/改写/消费/排队结果。', f'{SESSION}#L2126-L2256', 'context/input', 'user'),
        'user_bash': definition(
            '交互 ! / !! 与 RPC bash 的宿主入口可在默认 shell backend 前分发；直接 SDK 调用底层执行器可绕过，也不是模型 bash 工具。',
            '首个有效结果接管 operations 或直接提供 result；handler 失败时中止而非静默回退。',
            'command、cwd、excludeFromContext；返回 operations 或 result',
            'bashExecution 消息只存最终记录；不区分入口、拦截、替换或真实执行。',
            '在 emitUserBash 与后端入口/出口关联 shell ID，记录覆盖、是否执行、退出/取消与时长，不采命令。',
            f'{RUNNER}#L1281-L1316', 'context/input', 'bashExecution', 'bashExecution-coverage'),
    },
}


SDK_GROUPS = {
    'Core Forwarding': {
        'agent_start': definition(
            'Core Run 起点，经 AgentSession 在扩展桥接之后转发。', 'SDK 通知，无返回协议。', '无额外载荷',
            '文件中没有 Core Run 分隔符；低层继续可从相同父链重开。',
            '在 subscribe 记录 activity/run ID 和开始时间。', f'{SESSION}#L1168-L1240', 'control/run'),
        'agent_end': definition(
            '向 SDK 转发 Core Run 结束；willRetry 是此时普通宿主 retry 的预估，非实际重发或所有恢复。',
            'SDK 通知；不表明宿主收敛。', 'messages、willRetry', '无 Run 边界和 willRetry；仅 error 消息不足以判定重试。',
            '关联 run ID，记录预测 willRetry 及随后真实恢复路径。', f'{SESSION}#L1168-L1224', 'control/run'),
        'turn_start': definition(
            'Core Turn 起点，经 Session 转发；与扩展的 turnIndex/timestamp 载荷不同。', 'SDK 通知。', '无额外载荷',
            '没有 Turn 时序，消息关系不能覆盖中止或合成边界。', '按 run ID 为 Turn 分配序号与单调开始时间。',
            f'{SESSION}#L1168-L1224', 'control/turn'),
        'turn_end': definition(
            'Core finishTurn 之后转发；扩展草案与续行在另一个边界处理，合成失败路径也可发出。',
            'SDK 通知，不能提交草案或控制继续。', 'message、toolResults',
            '条目没有 Turn ID，无法恢复所有 Turn 或确定所属结果集合。',
            '关联 run/turn ID、消息与结果 entry IDs，记录完成类别。', f'{SESSION}#L911-L961', 'control/turn'),
        'message_start': definition(
            'Core 开始提交消息；SDK 在宿主附加元数据并转发扩展之后收到。', 'SDK 通知。', 'message',
            '无开始事件及其快照；只存最终的可持久化角色。', '按消息 ID 记录 role、开始、所处 Run/Turn。',
            f'{SESSION}#L1168-L1240', 'model/stream'),
        'message_update': definition(
            'Core assistant 流中更新，经扩展后转发；SDK 有累计快照，JSON/RPC 可裁剪。', 'SDK 通知。',
            'message、assistantMessageEvent', '历史持久化不含增量或首字时延。',
            '按消息 ID 记录增量类型、首末时间与计数。', f'{SESSION}#L1168-L1240', 'model/stream'),
        'message_end': definition(
            '可替换的 Extension message_end 后、持久化之前把终态交给 SDK；不是写入确认。', 'SDK 通知，不提供替换结果的协议。',
            'message', '只有持久化终态和少量同名 sidecar 行；无法验证历史版本、订阅层及捕获完整性。',
            '在 SDK 观测面计消息 ID 与角色，另关联最终持久化结果。', f'{SESSION}#L1198-L1240', 'model/commit', 'side-message'),
        'tool_execution_start': definition(
            '顶层来自 Core；嵌套由 Coding 自行发布。发出时可能尚未预检或进入执行器。', 'SDK 通知。',
            'toolCallId、toolName、args、parentToolCallId?', '存模型槽位，不存运行时开始；同名侧录不能确认 SDK API。',
            '在 SDK 订阅处按 run/turn/call ID 与 parent ID 记录时间并区分顶层和嵌套。', f'{SESSION}#L795-L830', 'tools/dispatch', 'side-start'),
        'tool_execution_update': definition(
            '顶层 Core 与嵌套 runner 可发任意次数进度；并行槽位可交错。', 'SDK 通知。', 'toolCallId、toolName、args、partialResult、parentToolCallId?',
            '最终回执和 nestedCalls 列表不含可重建的进度序列。', '按调用键记录增量序号、类型、规模与时间。',
            f'{SESSION}#L795-L830', 'tools/execute'),
        'tool_execution_end': definition(
            '工具状态结束通知；顶层可合成，嵌套有直接父 ID。结束行序不同于结果消息提交次序。', 'SDK 通知。',
            'toolCallId、toolName、result、isError、durationMs?、parentToolCallId?', '回执不是通知；部分回执自报 durationMs 不能还原 SDK 结束点。',
            '记录调用键、执行与合成分类、结束和耗时，关联结果提交。', f'{SESSION}#L795-L830', 'tools/results', 'side-end'),
    },
    'Session / Host': {
        'agent_settled': definition(
            '扩展 settled handlers 完毕后由宿主发给 SDK，仍早于释放延后工作；准备阶段提前失败可跳过。', 'SDK 通知，不是用户验收。', 'aborted',
            '没有宿主活动 ID 或结束记录；文件尾不可替代。', '关联 activity ID、aborted、时间，并区分无 settle 的会话。',
            f'{SESSION}#L1143-L1166', 'control/settle'),
        'queue_update': definition(
            '宿主变更 steering / follow-up 队列时发快照，数目可增、减或清空；不是逐输入 delivered。', 'SDK 通知。', 'steering、followUp（文本快照）',
            '归档只见已提交的输入，无排队、清空和交付历史。', '记队列类型、长度、输入 ID 与 add/dequeue/clear 边界，不采文本。',
            f'{SESSION}#L1104-L1117', 'control/run'),
        'entry_appended': definition(
            '宿主部分显式追加路径发出（例如 boundary drafts、路由标记、cache warming）；普通消息追加不统一发。',
            'SDK 通知，不保证同步落盘或涵盖所有 append。', 'entry', '条目不含 append 路径是否发此通知；计文件行会过计或漏计。',
            '观测 SDK 分发和 SessionManager append/persist 两处，按 entry ID 做关联，不合并计数。',
            f'{SESSION}#L1078-L1094', 'control/session', 'entries'),
        'session_info_changed': definition(
            'setSessionName 追加 session_info 后通知 SDK，再发异步 Extension 通知。', 'SDK 通知。', 'name（可清空）',
            '有类型记录，不含 SDK 订阅或历史发射出处。', '关联操作/entry ID，记录是否清空与发射层。', f'{SESSION}#L4117-L4123', 'control/session', 'entry-session_info'),
        'thinking_level_changed': definition(
            '有效 thinking level 真正变化后直接通知 SDK，先于 Extension thinking_level_select。', 'SDK 通知。', 'level',
            '初始标记和响应字段不区分 SDK 通知；恢复不等于改设置。', '在 SDK 发射处记有效 level、模型类别和关联设置操作。',
            f'{SESSION}#L2774-L2813', 'model/invocation', 'entry-thinking_level_change'),
        'bash_execution_update': definition(
            'AgentSession 的 shell execution 流式输出回调产生日志块时；可能没有进度或有很多块。', 'SDK 通知。', 'id?、delta',
            'bashExecution 只保存最终输出或截断结果，没有 delta 序号和时间。',
            '按 shell ID 记录 delta 大小、时间和截断，不采文本。', f'{SESSION}#L4006-L4059', 'context/input', 'bashExecution'),
    },
    'Compaction / Retry': {
        'compaction_start': definition(
            '手工压缩进入口即发；自动路径准备后发。无准备的自动路径可能跳过；不是摘要 HTTP attempt。',
            'SDK 通知。', 'reason=manual/threshold/overflow', '没有尝试或起点，只有压缩结果记录；draft 也可直接写。',
            '在手动/自动入口分配 compaction ID，记 reason、preparation 与 start 时间。', f'{SESSION}#L2938-L2979', 'control/recovery', 'entry-compaction'),
        'compaction_end': definition(
            '压缩成功、取消或失败的宿主通知；重复 overflow 保护可单发 end，不总与 start 一一对应。',
            'SDK 通知；willRetry 不是已发请求。', 'reason、result?、aborted、willRetry、errorMessage?',
            '失败或取消通常无条目；无法重建 attempt 分母或结束分布。', '按 compaction ID 记录分类、是否有 start、entry ID、续行决定。',
            f'{SESSION}#L3181-L3205', 'control/recovery', 'entry-compaction', 'cut-delta'),
        'auto_retry_start': definition(
            '普通宿主 retry 判定后、可取消的退避前发；发出不保证低层 continue 实际启动。',
            'SDK 通知，与 provider transport retry 和摘要 retry 不同。', 'attempt、maxAttempts、delayMs、errorMessage',
            '省略编辑不含 retry ID、退避、取消或新 Run；不能计重试触发率。',
            '记录 activity/run/retry ID、原因、计划 vs 实际继续、单调退避起点。', f'{SESSION}#L3936-L3979', 'control/recovery', 'omissions'),
        'auto_retry_end': definition(
            '普通宿主重试序列结算，不逐 attempt 发 end；响应 stopReason ≠ error 即可报 success:true（含 aborted/length）。',
            'SDK 通知。', 'success、attempt、finalError?', '连续错误或转好都不能证明由同组自动重试造成。',
            '在重试序列结算处记 retry group ID、最终 attempt、结果、实际 Run 数。', f'{SESSION}#L3919-L3934', 'control/recovery'),
        'summarization_retry_scheduled': definition(
            '分支摘要或压缩摘要的可重试错误在退避安排时通知；与普通 auto_retry_* 不同。', 'SDK 通知。',
            'attempt、maxAttempts、delayMs、errorMessage', '保留摘要结果而非调度历史；失败可无摘要条目。',
            '记录 summary ID、source、attempt、错误分类及计划延时。', f'{SESSION}#L3895-L3917', 'control/recovery'),
        'summarization_retry_attempt_start': definition(
            '内建摘要退避完成、发起下一次尝试之前；首轮或扩展提供摘要时不发。', 'SDK 通知，不代表 HTTP 发送。',
            'source=branchSummary/compaction；compaction 时含 reason', '摘要、usage 和 tokensBefore 不能分配到各尝试。',
            '按 summary ID 关联 attempt 序号、source/reason 与开始时间。', f'{SESSION}#L3895-L3917', 'control/recovery'),
        'summarization_retry_finished': definition(
            '发生摘要 retry 的序列结束（包括终止路径）的通知；不是每次 attempt 的结束。', 'SDK 通知。',
            '无额外载荷', '终止状态、失败分母和重试次数均不能从成功摘要重建。',
            '在摘要 retry 收尾关联 summary ID 与成功／失败／取消、累计尝试数。', f'{SESSION}#L3895-L3917', 'control/recovery'),
    },
}


OPERATIONS = {
    'open': ('启动 / 绑定', '启动可创建、载入或绑定一个实例；reload 也可在同一文件上重新绑定。',
             '文件数可数，打开、重绑与未落盘会话次数不可重建。', ['session_start', 'resources_discover']),
    'switch': ('新建 / 切换', '新建或恢复前允许取消；替换成功才拆除旧扩展并绑定新 Session。',
               '没有新旧实例操作日志；不要把文件的时间戳当切换历史。', ['session_before_switch', 'session_shutdown', 'session_start']),
    'fork': ('Fork / Clone', '按所选位置复制路径并切换；before / at 是不同分支位置。',
             'parentSession 只表示档案溯源。无取消或尝试历史，不重建操作数。', ['session_before_fork', 'session_start']),
    'tree': ('Tree 导航', '可选择移动叶与生成摘要；纯叶移动不一定写条目。',
             '父链可重建结构及归档投影，不可重建成功导航数。', ['session_before_tree', 'session_tree']),
    'compact': ('Compaction', '准备、可取消或替换摘要、提交新切点；成功通知与失败通知分开。',
                '成功提交的条目可比较；无失败分母、全尝试数或摘要请求事件。', ['session_before_compact', 'session_compact', 'session_compact_failed']),
    'rename': ('名称修改', '写入 session_info 后通知 SDK 与 Extension，清空也是一次写入。',
               '可数名称条目及文件覆盖，不把条目数代作历史 handler 调用。', ['session_info_changed']),
    'shutdown': ('退出 / Reload 清理', '释放旧扩展资源；退出、替换与 reload 的原因不同。',
                 '没有 teardown 时点；崩溃与正常结束不能从末条区分。', ['session_shutdown']),
}


# 插入行自己的观测目标。关联 Event 的计数不代表 Core callback 或整组 Hook 的计数。
HOOKS = {
    'input': ('消费、变换与跳过', ['input']),
    'before-agent-start': ('扩展增补与覆盖', ['before_agent_start']),
    'refresh': ('下一轮刷新、跳过与耗时', []),
    'loadout': ('工具声明改写或隐藏', []),
    'project': ('请求投影调用与重选模型', []),
    'tree': ('导航准备、取消与应用', ['session_before_tree', 'session_tree']),
    'context': ('两次临时改写的次数和差量', ['context', 'context_with_system']),
    'headers': ('可用 adapter 覆盖与修改次数', ['before_provider_headers']),
    'payload': ('初次准备与替换', ['before_provider_request']),
    'response': ('收到 response 的尝试与状态分布', ['after_provider_response']),
    'provider-stream': ('已解码 item 数及到达时间', ['provider_stream_event']),
    'delta': ('抽象消息增量的类型和频率', ['message_update', 'sdk:message_update']),
    'message-end': ('终态替换和通知覆盖', ['message_end', 'sdk:message_end']),
    'tool-start': ('分发、预检或合成分支', ['tool_execution_start', 'sdk:tool_execution_start']),
    'before-tool': ('预检后实际拦截或改写', ['tool_call']),
    'tool-update': ('执行器进度数与首末时间', ['tool_execution_update', 'sdk:tool_execution_update']),
    'nested-hooks': ('嵌套分发、干预与直接父调用关联', ['tool_call', 'tool_result']),
    'nested-events': ('嵌套进度和起止通知', ['tool_execution_start', 'tool_execution_update', 'tool_execution_end']),
    'parent-message': ('父消息附加记录器与通知', ['message_start', 'message_end']),
    'after-tool': ('执行后修改与最终状态差量', ['tool_result']),
    'tool-end': ('每槽结算、结果消息提交及二者间延迟', ['tool_execution_end', 'message_start', 'message_end']),
    'finish-turn': ('Core 决策、实际采纳与短路', []),
    'turn-end': ('提议、提交及后续续行决策', ['turn_end', 'sdk:turn_end']),
    'run-events': ('低层 Run 与 Turn 的时序', ['agent_start', 'agent_end', 'turn_start', 'sdk:agent_end']),
    'queue': ('入队、清空和实际交付', ['sdk:queue_update']),
    'retry': ('宿主退避及重试序列结算', ['sdk:auto_retry_start', 'sdk:auto_retry_end']),
    'compact': ('压缩准备、提交、失败及重试', ['session_before_compact', 'session_compact', 'session_compact_failed', 'sdk:compaction_end']),
    'before-settle': ('收敛前草案与续行', ['agent_before_settle']),
    'settled': ('外层活动收敛与取消', ['agent_settled', 'sdk:agent_settled']),
    'replace-session': ('替换请求、取消与重绑', ['session_before_switch', 'session_before_fork', 'session_start', 'session_shutdown']),
    'append': ('通知覆盖与文件写入对应关系', ['sdk:entry_appended']),
}

CORE_HOOK_GAPS = {
    'refresh': ('归档只存刷新后的部分消息和条目，无 callback 或跳过记录。', '在 prepareNextTurn 按 run/turn ID 记录请求、应用的变化和耗时。'),
    'loadout': ('声明变更不是 prepareLoadout 调用；隐藏的工具声明可不留下条目。', '在 _applyToolLoadout 记录选中／隐藏工具数与回调结果。'),
    'project': ('可以重建归档父链，不能证明 prepareRequest 调用、失败或实际路由。', '在 prepareRequest 记录 invocation ID、叶、匿名模型与投影版本。'),
    'finish-turn': ('无 finishTurn 返回值，也无硬退出或自然续行是否覆盖该决策的记录。', '在 finishTurn 返回与后续分支记录 turn ID、返回值和实际来源。'),
}


def hook_catalog():
    hooks = {}
    for key, (measure, refs) in HOOKS.items():
        gap, collect = CORE_HOOK_GAPS.get(key, (
            'Session 不存这条插入边界的分发或 handler 结果；相关条目或侧录不等同于该层触发。',
            '按下方对应 API 的采集边界记录调用键、分发层、实际 handler 次数和结果。',
        ))
        hooks[key] = dict(measure=measure, events=refs, gap=gap, collect=collect,
                          evidence='Source Verified', runtimeEvidence='Unobserved')
    return hooks


def catalog():
    return {layer: {name: dict(data, group=group) for group, definitions in groups.items()
                    for name, data in definitions.items()}
            for layer, groups in (('extension', EXTENSION), ('sdk', SDK_GROUPS))}
