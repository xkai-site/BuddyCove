# Anton 验收｜Pi 1.7.0 Events 与统计可观测性

## A. 实现与复核

起点是四个可点的循环环节、一个 Session 横切入口、17 个 Pi 实现节点和 29 张旧图表。变更前用 Chromium 跑通了桌面、390/320 px、旧深链和问题回查：页面请求同源 `research.json`，Hook 只存在于折叠说明，窄屏实现流程变成两列，部分 Core 节点无图或观测口径。现在保留四个循环环节和有独立统计的第五个入口 Session Lifecycle；Concrete Pipeline 始终纵向，分支、Core、Hook 和纯通知样式分开。31 条插入行、7 个会话操作及两套事件目录均可进入详情；旧图和旧地址仍有效。

[导出](../../web/export_data.py)不重读 Session；新增 [统计映射](../../web/observability.py) 和 [源码目录](../../web/pi_events.py)，在同一 `research.json` 中由 `observability.entities` 指到 `metrics`。统计附单位、分母／样本、覆盖、来源、确定性算法、限制与归档版本；事件同时列出源码已证和触发不可观测。未增加依赖、线上调用、采集器或 Pi Core 改动。只发布聚合和已审核的固定内容，不发布新原始坐标、正文、参数或路径。

四份汇总均从归档重新计算，与已提交结果逐字节一致。范围：419 份 v3 文件，56,236 条非头部记录；条目时间 2026-08-18–2026-12-01 UTC，JSONL 内容 SHA-256 `48049bbf2d34e8725e031e6c91dde6dbdead6a363fb9fd517d0a00b4e8830b41`。v3 是文件格式，不是运行版本。复核的统计结论：

- **423 / 783 个**顶层布局同参可比后件结果不同；分母不是 Session。用最近同名同参祖先、之前已出现的唯一先前回执及当前槽唯一回执，比较 `isError` 与 `content`；不比 `details`，不据此推断变更原因。
- **11,759 / 19,875（59.2%）**个已重建前缀有重复回执；后件仅占回执正文代理 **0.97%**（分母 5,722,211,114 B）；工具回执占非 system 正文代理 **55.4%**（分母 10,332,900,810 B）。前缀按锚沿严格祖先，按切点与编辑重建；只在同锚用工具名、错误标志与正文识别后件。不是存储量、请求字节、token 或可节省的开销。
- **107 / 107** 对同一压缩点的非 system 正文代理减小，配对 `后 − 前` 的中位数 **−752,546 B（约 −752.5 kB）**。每条 compaction 各以 parent 和自身为叶，取逐对差值的最近秩 p50；不是两个总分布 p50 相减，不是压缩成功率。

## B. 源码覆盖

以 [v1.7.0 固定提交](https://github.com/earendil-works/pi/tree/fb0fe823539f6d04850f6e34748c01f01f212e1f) 为准。扩展目录的 **41** 个不同名称与 `ExtensionAPI.on` overload 集合逐项相等，并核对了同版本 [Extensions API](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/docs/extensions.md#events) 和实际发射路径。SDK 目录 **23** 项 = Core 的 10 个 discriminant（`agent_end` 替为含 `willRetry` 的版本；工具通知附可选直接父 ID）+ 13 个宿主事件，与 `AgentSessionEvent` union 集合相等。SDK 由 `AgentSession.subscribe()` 暴露，回调同步调用，不 await 返回的 Promise；同步抛错仍可打断分发，不应用作干预协议。说明中分别给出触发条件、字段、干预/通知与重复或跳过的边界。尤其不合并两个 `turn_end`：Extension 能提交草案并请求续行，SDK 只通知；不合并 `tool_result` 与归档 ToolResult，也不把 `message_end` 视为统一落盘信号。

## C. 观测矩阵

记号：**S** = Session Observed（直接归档），**E** = Event Observed（已采的侧录行），**P** = Program Reconstructed（确定性配对或重建），**U** = Unobserved（不是 0）。下列契约均为 **Source Verified**；本次没有 **LLM Inferred** 指标。来源简称：`C` = `census.json`，`H` = `harness-stats.json`，`T` = `tool-stats.json`，`J` = `event-join.json`。具体 JSON 字段、分母和去重以网页详情／统计映射为准。

### 机制与操作

| 展示对象 | 指标及证据 | 不能据此得到 |
|---|---|---|
| Context Assembly | P/H：前缀锚、重复前缀、非 system 正文代理、工具回执份额 | 最终请求输入 |
| Model Invocation & Response Processing | S/C,H：响应、Session 覆盖、结束标志、已报告用量 | 实发调用与传输失败率 |
| Tool Execution | S/H：模型槽、回执标错；P/T：回执配对 | execute 进入数 |
| Loop Control | P/H：无归档 user 的祖先转移；S/C：失败响应与编辑 | Run、Turn、续行和重试总数 |
| Session Lifecycle | S/C：文件、物理条目与类型；P/C：分支结构 | 每种运行时操作总数 |
| 跳过工具；续行；等待 | U：实际决策；前两者有 S/C 失败终态、P/H 父链转移作旁证 | 不能把所有失败响应、无 user 转移当实际分支次数 |
| `context/input` | S/C：归档 user | 输入分发、处理或入队数 |
| `context/loadout` | S/C：system 记录；P/H：可重建声明的锚 | 隐藏或已执行装载 |
| `context/projection` | P/H：每锚正文条数/字节、角色体积、重复比例 | 运行时最终投影 |
| `context/transform` | U | 临时改写前后、实际 transcript 与耗时 |
| `model/invocation` | S/C,H：assistant、模型、thinking、变更条目 | 调用来源和实际 transport |
| `model/transport` | S/C,H：`durationMs` 覆盖、已测样本 ms 分布 | 每个 attempt 的时间或状态 |
| `model/stream` | U | 首帧、增量数量／类型、首字耗时 |
| `model/commit` | S/C,H：终态、块、报告 usage、槽宽 | 实发请求及改写前候选 |
| `tools/dispatch` | S/H：模型槽；E/C：局部 start 行 | 实际预检／分派入口频率 |
| `tools/execute` | S/H：回执计时字段；P/J：已有 open span 的 start | 进入 execute、整批等待或 CPU 并行 |
| `tools/codemode` | S/H：两类有界列表覆盖、状态；P/H：同一父回执对照和体积 | 子调用真实总数、完整顺序与请求开销 |
| `tools/results` | S/H,C：回执、标错；P/T：28,357 / 28,419 槽位有配对回执、同参对照；E/C：局部 end；P/J：149 对及 5 / 419 文件覆盖、批次异序 | 被阻断、合成或进入执行器的区分 |
| `control/turn` | U | Turn 数、时长和 draft 来源 |
| `control/run` | P/H：17,797 / 19,875 响应有前驱且中间无归档 user | Core Run 边界、队列因果 |
| `control/recovery` | S/C：省略编辑、压缩条目；P/H：配对压缩 Δ | 重试、恢复及 compaction 尝试率 |
| `control/settle` | U | 宿主收敛率、等待和用户验收 |
| `control/session` | S/C：非头部条目类型；S/H 物理末条与 P/H 末链末条对照 | 不等于所有 append 通知或结束率 |
| 启动/绑定 `open` | S/C：419 文件；U：绑定数 | resume、reload、内存或尚未持久化 |
| 新建/切换 `switch` | U | 旧/新实例交接及取消 |
| Fork/Clone `fork` | S/C：25 / 419 文件含 `parentSession`；U：操作数 | 不能归因某次 fork 或 clone |
| Tree 导航 `tree` | P/C：65 / 419 文件有多子节点；U：操作数 | 只移叶、取消和导航历史 |
| Compaction `compact` | S/C：107 条目、58 / 419 文件；P/H：体积配对；U：运行时尝试 | 失败、取消、摘要尝试和成本 |
| 名称修改 `rename` | S/C：139 条目、109 / 419 文件；U：分发 | handler 调用数或实例归因 |
| 退出/Reload `shutdown` | U | 正常结束、崩溃、再次绑定 |

### Extension Events（41）

每项实际触发数、覆盖与 handler 结果为 **U**。右栏是可用的独立旁证（不是触发次数）或具体缺失字段。五份 sidecar 的三个同名事件指标可以从两套目录进入，但在统计映射中共用同一条度量，不能相加。

| 事件 | 可用关联统计或归档缺口 |
|---|---|
| `project_trust` | 有 cwd，无决策、覆盖或已缓存状态 |
| `resources_discover` | 有 system 分节，无资源贡献、命中与失败来源 |
| `mcp_servers_change` | 无 registry 快照、增删及处理状态 |
| `session_start` | S/C 文件计数；无绑定原因和绑定次数 |
| `session_info_changed` | S/C `session_info`；无派发及收到通知的实例 |
| `session_before_switch` | 无 switch 尝试、新旧实例和取消 |
| `session_before_fork` | S/C `parentSession`；无 fork 尝试、位置和取消 |
| `session_before_compact` | S/C `compaction`；无准备、覆盖与取消 |
| `session_compact` | S/C 压缩条目、P/H 大小；draft 也能产生该条目 |
| `session_compact_failed` | 无失败/取消条目与尝试分母 |
| `session_before_tree` | P/C 分支结构；无尝试和取消 |
| `session_tree` | P/C 分支结构；纯内存叶移动可无条目 |
| `session_shutdown` | 文件尾不记录 teardown |
| `before_agent_start` | 增补结果可能落盘，无提案／覆盖来源 |
| `agent_start` | 无低层 Run ID 或起始边界 |
| `agent_end` | 无低层 Run 边界；stopReason 只属于某个响应 |
| `agent_before_settle` | 条目可能来自草案，无提案与实际续行 |
| `agent_settled` | 无外层活动结束或取消记录 |
| `ui_prompt_start` | 无阻塞 UI 开始；归档 user 不是 UI 提示 |
| `ui_prompt_end` | 无配对 ID 或等待结束 |
| `turn_start` | 无 `turnIndex` 或所属 Run |
| `turn_end` | 无 Turn 边界、草案归因和续行决定 |
| `message_start` | 仅支持角色终态落盘；无开始快照 |
| `message_update` | 无累计快照和增量 |
| `message_end` | E/C 247 条同名侧录；无扩展层归因和改写前版本 |
| `context` | P/H 归档前缀；不含临时处理后的消息 |
| `context_with_system` | 无完整请求级 transcript／system 改写 |
| `before_provider_headers` | 无请求级 header 阶段或变更记录 |
| `before_provider_request` | 无 adapter payload 和替换次数 |
| `after_provider_response` | 无 HTTP status 与 attempt；即使采到也不覆盖所有传输 |
| `provider_stream_event` | 无原始解码 item 或帧 |
| `cache_warming_decision` | 无 warm/stop 提案、选择与刷新尝试 |
| `model_select` | S/C 模型标记；初始化标记、路由与通知不是同一事件 |
| `thinking_level_select` | S/C thinking 标记；无真实变更分发或原因 |
| `tool_execution_start` | E/C 149 条同名侧录；未证明 API 层、预检或执行 |
| `tool_execution_update` | 终态回执无进度流；侧录无 update 并不代表运行时零 |
| `tool_execution_end` | E/C 149 条同名侧录；无扩展层归因，不等于执行完成 |
| `tool_call` | S/H 槽；无校验后参数、拦截或实际调用 |
| `tool_result` | S/C 归档回执；无 hook 前后变化、不含未执行分支的分发 |
| `input` | S/C 已提交的 user；无改写前输入、消费与跳过决策 |
| `user_bash` | S/C 终态 shell 记录；无入口、替换与后端执行区分 |

### AgentSession SDK Events（23）

同样每项精确 SDK 触发为 **U**；起始／结束状态缺失不能视为 0 或成功。逐项的采集字段和入口位于 `/#events/sdk/<name>`。

| 事件 | 可用关联统计或归档缺口 |
|---|---|
| `agent_start` | 无低层 Run ID |
| `agent_end` | 无 `willRetry` 和 Run 终点 |
| `turn_start` | 无 Run/Turn 边界 |
| `turn_end` | 无该 Turn 的完整消息集合 |
| `message_start` | 无消息实例的开始快照 |
| `message_update` | 无首增量或累计快照 |
| `message_end` | E/C 同一组 247 行，不是 SDK 已验证分发或写入确认 |
| `tool_execution_start` | E/C 同一组 149 行，不证明执行或 SDK 来源 |
| `tool_execution_update` | 无进度或嵌套增量 |
| `tool_execution_end` | E/C 同一组 149 行；回执和计时字段不能恢复 SDK 事件 |
| `agent_settled` | 无宿主活动 ID、结束与 abort 字段 |
| `queue_update` | 无入队、清队、交付快照 |
| `entry_appended` | S/C 非头部条目；只有显式路径通知，不能用行数替代 |
| `session_info_changed` | S/C 名称条目；无 SDK 观测面来源 |
| `thinking_level_changed` | S/C thinking 标记；无 SDK 观察到的设置变化 |
| `bash_execution_update` | S/C 已有 shell 记录；无 delta 及分块时点 |
| `compaction_start` | S/C 结果条目；无全部准备、跳过、起点 |
| `compaction_end` | S/C 条目、P/H 大小；无失败分母，end 不总有对应 start |
| `auto_retry_start` | S/C omission edits；无退避、取消和实际重开记录 |
| `auto_retry_end` | 无组 ID；源码的 success 标记并非业务成功 |
| `summarization_retry_scheduled` | 无独立摘要调度与退避 |
| `summarization_retry_attempt_start` | 无摘要 attempt 号和触发／发送分界 |
| `summarization_retry_finished` | 无重试序列结束及失败／取消结果 |

### 流程插入行（31）

全部为 **U**：无可归因到该插入边界的分发/耗时/handler 结果记录；预期指标如下。关联 Event 的计数不等于整个桥接或 Hook 调用数，详情列出确切 API。

| 节点 | 各插入行的预期指标 |
|---|---|
| `context/input` | `input` 消费/改写；`before-agent-start` 增补与覆盖 |
| `context/loadout` | `refresh` 调用/跳过/耗时；`loadout` 工具改写/隐藏 |
| `context/projection` | `project` 请求级投影/重选模型；`tree` 取消/应用 |
| `context/transform` | `context` 两次临时改写/前后差值 |
| `model/invocation` | `headers` adapter 覆盖和原地修改 |
| `model/transport` | `payload` 替换数和尺寸；`response` HTTP 状态和覆盖 |
| `model/stream` | `provider-stream` 解码 item 数；`delta` 抽象消息增量类型／频率 |
| `model/commit` | `message-end` 终态替换与通知覆盖 |
| `tools/dispatch` | `tool-start` 分发和合成分支 |
| `tools/execute` | `before-tool` 拦截/变更；`tool-update` 进度和时间 |
| `tools/codemode` | `nested-hooks` 嵌套干预；`nested-events` 嵌套起止/进度；`parent-message` 父消息附加记录 |
| `tools/results` | `after-tool` 实际执行后改动；`tool-end` 结算到提交延迟 |
| `control/turn` | `finish-turn` Core 决策与采纳；`turn-end` 扩展草案与续行 |
| `control/run` | `run-events` Run/Turn 时序；`queue` 排队与交付 |
| `control/recovery` | `retry` 宿主退避结算；`compact` 准备/提交/失败 |
| `control/settle` | `before-settle` 草案与续行；`settled` 宿主收敛、取消 |
| `control/session` | `replace-session` 请求/取消/重绑；`append` 通知与落盘覆盖 |

## D. 为什么这批 Session 不能补齐事件

五份第三方 v1 sidecar 共 550 行（其余 5 行是初始输入记录）；`event_join.py` 校验全 Call ID、祖先槽位、工具名和结果错误标记，149 对起止均可配对。`sourceEventType` 可作记录标签，但没有可审计的订阅层或 Pi 版本来源；`runId` 是第三方捕获范围，非 Core Run ID。未见工具 update、parent ID 和执行耗时字段；有 `ts` 也只支持采集间隔，非单调执行计时。伴随的 worker 元数据不是 Pi 生命周期记录，仓库无另一套可复用的全量采集。

v3 Session 存树与终态，不存活动叶时序、原始输入、Handler 决策、中间增量、传输尝试和未提交操作。`message_end` 之后才可能写入；失败、阻断、合成回执也能产生持久化条目。可重建父链、投影、配对和可验证顺序；**不能**从结果反推原因或把不完整覆盖默认为全覆盖。示例：457 条省略编辑不是 457 次重试；149 对侧录不是 149 次执行；107 条 compaction 不是 107 次尝试。

<a id="instrumentation"></a>

## E. 下一步观测（只提建议）

先用可选 SDK 订阅及受控扩展观察宿主/通知，并验证版本、有效注册面、脱敏和 drop 指标；不将一个只读观察扩展误作完整的 Handler 决策捕获。SDK / 扩展不能看到的真实发送、实际 execute 入口和 append/persist 区分，再评估独立、最小的宿主或 adapter 采集边界，不在本次改 Pi Core。

| 采集边界 | 最小字段 | 解决什么 |
|---|---|---|
| 宿主活动、Core Run/Turn、队列及 settle | `activityId`、`runId`、`turnId`、`inputId`、入队/交付、终态原因、单调时间 | 分清自然续行、排队输入、新 Run 及活动收敛 |
| 投影、扩展分发及 handler | invocation/boundary ID、API 层、匿名 handler ID、阶段、返回/跳过、前后角色计数和字节 | 得到真实触发、可用覆盖与干预率，不采内容 |
| adapter 逻辑调用与实际 send/terminal | `invocationId`、独立 `attemptId`、main/summary/cache 来源、传输、状态类、收发及首末时间 | 区分 preparation、HTTP 重试、WS 重连、宿主重启；补请求覆盖和延迟分母 |
| 工具预检、execute 入口/出口与回执提交 | 批次/槽位、完整调用键与直接父键、block/validation/synthesized/execute、单调时间、结果 entry ID | 真实执行与失败分布，区分调度等待与运行时间 |
| Session 操作结果、append/persist、摘要 retry、UI | `operationId`、实例 generation、前后叶、entry ID、失败/取消、摘要 attempt、UI span ID | 判断是否实际完成、是否写入、可否配对和等待了多久 |

共同封套：记录版本、生产者/发射层、实例与序列、采集覆盖和丢失计数；可关联时传播 `eventId`，按来源去重而不加总同一事件的跨层视图。保留未闭合 span，延迟只用配对且带单调时钟的样本；分别给已观测、完整与截尾分母。默认不采 prompt、工具参数、正文、绝对路径或 header 值。

## F. 验收复跑

在 Anton 的 BuddyCove 仓库根执行：

| 命令 | 结果 |
|---|---|
| `python3 benchmark/scripts/harness_stats.py \| cmp - benchmark/analysis/harness-stats.json`（同法复跑 `session_census.py`、`tool_study.py`、`event_join.py`） | 四份原产物逐字节相等。 |
| `python3 -m unittest discover -s benchmark/scripts` | 14 项通过。 |
| `python3 web/export_data.py`；`PI_SOURCE=/tmp/buddycove-pi-v1.7.0.8y0zVs python3 web/test_export.py` | 导出成功，10 项通过：含快照、Benchmark 分母、分层目录、源码名称集合、触发文件行号和侧录证据。 |
| `python3 -m http.server 8765 --bind 127.0.0.1 --directory web/public`；`node web/test_browser.cjs` | Chromium 157 (`157.0.8103.15`) 通过：17 Core、29 旧图表、5 研究问题、31 插入行、41 Extension / 23 SDK、7 Session 操作。 |
| `git diff --check` | 通过。 |

Chromium 验收实际设置了 `NODE_PATH=$(npm root -g)/@playwright/cli/node_modules`（Node 找到 Playwright）、`LD_LIBRARY_PATH=/tmp/buddycove-browser/usr/lib64` 和 `FONTCONFIG_FILE=/tmp/buddycove-browser/fonts.conf`（本机 Chromium 库、中文字体）。桌面 1366 px、移动 390/320 px 验证了纵向流程、条件分支、节点/图表切换、键盘 Enter、焦点、返回、浏览器后退、旧深链和缺失观测数据。将 `observability` 从测试响应删除后，目录和节点继续可用并显示 `Unobserved`；没有浏览器错误或外网请求。另人工查看了变更前后的桌面和窄屏截图。通用命令见 [复跑入口](../analysis/README.md#reproduce) 与 [Web 验收](../../web/README.md#浏览器验收)。

## G. 仍影响结论的问题

历史没有足够字段恢复指定 API 的触发数、实际 Provider attempts 或完整活动时序；只能从今后有来源标识的采集中建立覆盖。当前 sidecar 是小而非随机的样本，不能报告总体并发、成功或用户等待率。
