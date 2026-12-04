# Code Mode：一个模型调用槽可以留下两种子调用记录

**结论。** 全树 28,419 个模型顶层调用槽中，84 个名为 `codemode`（0.30%），分布在 8 / 419 份 Session。按同文件、严格祖先、完整 ID 和工具名配对，84 槽各有一条回执。回执中的两种列表各有 350 项，**不能说执行了 700 次，也不能用 350 替代全库实际子调用数**。5 份 Events 没有覆盖这些 Code Mode 调用。

以下数字由 Program 计数，不用 LLM 从代码字符串识别工具、不根据报错文案判因。**Source Verified** 是指定版本的代码路径；**Session Observed / Event Observed** 是两个归档面直接保留的字段；**Program Reconstructed** 是按明示规则做的配对、投影、尺寸及间隔。任务意图、为何选择 Code Mode 等属于 **LLM Inferred**，不进入分母。没有对应采集面的指标标为 **Unobserved**。

## 两种记录是怎样产生的（Source Verified）

与机制研究同一 [Pi v1.7.0，fb0fe823](https://github.com/earendil-works/pi/tree/fb0fe823539f6d04850f6e34748c01f01f212e1f)。核对的是 `packages/agent`、`coding-agent`、`ai`，不是 `durable` 的任务系统。

| 位置 | 机制及统计含义 |
|---|---|
| [`extensions/codemode/tool.ts`](https://github.com/earendil-works/pi/blob/v1.7.0/packages/coding-agent/src/extensions/codemode/tool.ts)、[`agent-loop.ts`](https://github.com/earendil-works/pi/blob/v1.7.0/packages/agent/src/agent-loop.ts) | 即使 provider 用 grammar 约束源代码，归一化后仍是 assistant **content 块**。本库 84/84 为 `type:toolCall, name:codemode, arguments:{code:…}`。槽位只表明终态保留了调用意图；`error/aborted` 可不进入工具批次，`length` 可合成错误回执。`start` 可早于参数校验和阻断 hook。`afterToolCall` 能改 content/details/usage/isError。 |
| [`executeCodemode`](https://github.com/earendil-works/pi/blob/v1.7.0/packages/coding-agent/src/extensions/codemode/execute.ts) | `details.calls` 是 Code Mode 自身的展示快照：参数预览 `args`、状态（可为 running/cancelled）、自己的计时。可记录 `models.classify/generateImages`，而发现/描述工具的 helper 不等于工具管线调用。工具产生的最终 `content` 是脚本选择输出、格式化及截断后的文本/图像，不是各子结果串接；`fullOutputPath` 是独立的溢出文件信号。模型 helper 有 usage 时汇在父结果上。 |
| [`NestedToolCallRunner` / `NestedCallRecorder`](https://github.com/earendil-works/pi/blob/v1.7.0/packages/coding-agent/src/core/nested-tool-calls.ts) | `ctx.executeTool` 分配子 ID，发带**直接父** `parentToolCallId` 的 start/update/end，经 `runToolCall` 跑预检、hooks 和可能的 execute。start 在可能的独占排队之前；end 可带 `isError/durationMs`。不是新的 Core turn，没有独立的 assistant 槽/子结果消息。一个根调用的 recorder **扁平收集全部后代**，不是限于直接子节点。 |
| 同上，`NESTED_CALL_LIMITS` | 最多 256 项；参数 JSON UTF-8 单项 8 KiB、累计 32 KiB，超限记 `argumentsBytes` 而非 `arguments`；错误摘要截到 500 个 JS 字符单元。丢项、漏参数或 snapshot 时仍 `unfinished` 都会使 `complete=false`。`true` 表示这个 recorder 的规则满足，不是保留了完整结果、完整错误文本或全部脚本行为。 |
| [`AgentSession._handleAgentEvent`](https://github.com/earendil-works/pi/blob/v1.7.0/packages/coding-agent/src/core/agent-session.ts)、[`SessionManager._persist`](https://github.com/earendil-works/pi/blob/v1.7.0/packages/coding-agent/src/core/session-manager.ts) | 父 `toolResult` 的 **message_start** 才取 recorder snapshot 作 `message.nestedCalls`，并将子结果报告的 usage（包括未保留描述符的调用）与父 usage 合并。**message_end** 先通知，再按角色 append；append 还受持久化开关/首次 flush 条件约束。`tool_execution_end` 的 result、SDK message 和 Session Entry 不是可互换的对象。不从 ID 字符串切分推断未记录的父事件。 |

**历史核对，而非按日期给 Session 指派版本。** 下列为实际 tag 的 `packages/ai/src/types.ts`、Coding `nested-tool-calls.ts`、`extensions/codemode/execute.ts` 与 `session-manager.ts`，以及 [Core 变更记录](https://github.com/earendil-works/pi/blob/v1.7.0/packages/agent/CHANGELOG.md)。

- [v0.87.1 / f07218c4](https://github.com/earendil-works/pi/tree/v0.87.1)：`ToolResultMessage` 已有 content、可选 details/usage，无 `nestedCalls` 和结果 `durationMs`；没有本次核对的内建 Code Mode 实现。首次会话写盘路径检查 assistant；不能把 1.7 的「user 或 assistant 即可首次 flush」倒推到所有旧文件。
- [v0.99.0 / 4b060d3a](https://github.com/earendil-works/pi/tree/v0.99.0)：已有 Code Mode 的展示 calls、classify 用量、runtime 有界 recorder、`complete`、描述符 `durationMs` 和父 ID 事件；父回执尚无核心 `durationMs` 字段。[v1.0.4 / 7c10bd43](https://github.com/earendil-works/pi/tree/v1.0.4) 仍可看到子描述符计时而不能要求父计时。**子耗时不能补作父耗时。**
- 1.1.0 的 Core/AI 变更加入 execute/流计时；[v1.6.0 / faac5858](https://github.com/earendil-works/pi/tree/v1.6.0) 和 v1.7.0 源码均可见 assistant、子描述符、父回执的不同计时位置。v1.7 的父 `durationMs` 是 `executePreparedToolCall` 对 execute（包括抛错）的单调时钟测量，排除前后 hooks；子 descriptor 计时从 recorder.start 到 finish，可含排队和 hooks。
- 本库头部全部是**格式** v3，不含 Pi 运行版本。Program 只抽取 system 消息 `sections.docs` 中安装路径的版本片段，按整个文件分组：159 份单一线索、2 份多值、258 份无此线索；8 份含 Code Mode 槽的文件都只有 1.7.0 文档线索。这不是逐条运行版本证明、不是工具身份或启用率。解析以实际字段为准，未用线索填缺失值。

## 样本结果与原口径对比

| 原统计 | 本轮新增的区分（分母仅限标明的记录） |
|---|---|
| 84 槽、84 回执 | 84 条 assistant 有该槽；8 月 0/1,737 槽，9 月 0/9,551，10 月 0/7,749，11 月 **84/9,382**（8/114 份当月有 assistant 的文件），12 月有一条 assistant、无槽，**槽位占比无分母**。按 assistant **entry** 月份，不按建档月或发布日期；不是历史普及率。 |
| 83 个 wrapper、350 个描述符 | `details.calls` 覆盖 84/84，`nestedCalls.calls` 覆盖 83/84。对同一父结果逐项核对，83/83 的 `(id,name,status)` 序列相同，不要求预览参数或两套耗时相同。余下 1 条是 `details.calls=[]` 且无 wrapper，不能把缺失补作已知零。 |
| 嵌套总数，无构成分母 | 350 个 runtime 描述符：read 242、bash 76、edit 21、write 7、fetch_content 3、web_search 1；343 ok、7 error。按 83 条有列表的回执计每条 **p50=3、p90=7、max=18**；只看 81 条 `complete=true` 则合计 344 项。两条 `false` 中有 6 项，两条各有一个省略参数（8,849 / 9,452 B），并非发现漏了 2 个工具。展示列表另计，84 条中最小为 0。 |
| 2/84 父回执标错 | 7 个子错误分布在 6 条回执；其中 **5 条父 `isError=false`**。子错不能加到父错误数，父错也不保证有子错。84/84 父回执有执行计时字段，p50/p90 **809/12,719 ms**；350/350 个描述符有计时，p50/p90 **44/2,119 ms**。前者在核对的实现上是进入 execute 的正证据，不是 84 次独立、无阻断且成功的脚本运行；不从时间和反推并行或用户等待。 |
| 仅通用 `details.truncation.truncated` 标记 | Code Mode 该布尔标记为真 0 条，却有 **5/84** 条 `details.fullOutputPath`。最终父 `content`（紧凑 JSON UTF-8，不含 details、nestedCalls、usage 或文件内容）共 **6,114,910 B**，p50/p90 **15,235/48,466 B**；4 条带 11 个 image 块，仅 `data` 字符串已有 4,663,960 B（76.3%）。这是持久化表示，不是图像原大小、模型 token、传输体积或节省量。 |
| 全部工具结果仅合报 633,185 tokens | `message.usage` 仅 **2/28,357**，均属 subagent（输入 123,527、输出 8,410、cacheRead 501,248、cacheWrite 0，报告 cost.total 和 2.157018）；Code Mode **0/84 有字段**，用量未知，不报 0 tokens。不与子 Session 或展示快照的 cost 再加一次。107/107 压缩记录另报 6,771,564 tokens。普通 assistant 仍为 2,000,678,492，其中新拆出的 `usage.reasoning` 有值 18,923/19,875、和 3,881,219，已含在 output，不再加总。 |

**可回查的反例**（只引坐标，不执行载荷）：`01a2204a-8d91-74f4-92f3-56e74243b0a1` L38 `18298403` 有父子错误，L98 `d4c8722c` 是父错、空展示列表、无 wrapper，L108 `0b3fefff` 是父未标错但含子错。`01a22a21-53da-7701-9694-7b3dce946a44` L27 `3e1bcd57` 的 4 项中一项只有 `argumentsBytes`；`01a22a66-041c-70bf-8d4d-52c325342864` L66 `3aba7d40` 省略参数的项仍为 ok。`01a0fb1c-2618-71fd-bbf8-47c9d991b38b` L108/L228 是确实带 usage 的工具回执。参见[定位器与复跑命令](../analysis/README.md#reproduce)。

## Events、上下文和生命周期的审核

- **Event Observed：**5 份是第三方 v1 child transcript，不是第 420–424 个 Session。550 行由 5 个 `initial_prompt`、247 个 `message_end`、149 对工具 start/end 组成；显式 `parentToolCallId` 0/298，`ts` 298/298，end 的 `isError` 149/149（6 true）、`durationMs` 0/149。没有名为 Code Mode 的起止或 update。对照本机 `pi-subagents@0.84.0/src/shared/child-transcript.js`，`baseRecord` 取 `Date.now()`，writer 选择消息/工具事件并裁剪 payload，未转存父 ID、update 和 end.durationMs；这只佐证一种采集机制，不是每个历史 writer 版本的身份证明。
- **Program Reconstructed：**按文件内 `(runId,childIndex)` 校验作用域，唯一同名 start/end 的非负 `ts` 差只是**记录时间差**，见逐文件 `capture_start_to_end_ms`；不从中扣除 hook 或等待时间。与 Session 的连接另外要求完整 call ID、唯一同名祖先槽与回执及 end 错误标记一致。旧连接假设每个执行事件都有顶层槽/回执：现将显式嵌套事件从顶层连接中排除，不将其报作缺失；仅闭合有效配对才记为 matched。现库仍为 149 个有效配对，66/149 个 start 遇到未闭合 span，14 个已覆盖多槽批次有 12 个 end 行序与回执行序不同；这是行序重叠，不是 CPU 并行率。不能用这 5 份文件验证 350 项的执行顺序。
- **保留的正确统计：**`message` entry 才按 message.role 分流；普通 `custom` 是扩展状态，`custom_message` 可投影成消息，`bashExecution` 不是 assistant 调用。`tool_study.v3.nested` 指**子 Session 文件布局**，不是 `nestedCalls`。全库仍为 19,875 条 assistant、28,419 顶层槽、28,357 回执，62 槽未配对不当作执行失败。上下文仍以各 assistant 的严格父链、最近压缩切点及所选 edits 重建，不选兄弟节点，不把当前响应算进自己的输入；19,875 个可测投影、107 对压缩统计不变。这是固定投影规则，不是同时复刻历史所有版本的 loadout、转换、扩展 `context/before_provider_request` 或 provider 请求。
- **边界不改作伪计数：**Core Run 的 `agent_start/end` 与 Core turn（assistant 以及该批可选工具结果）由事件界定。Coding Agent 可在 Core end 后重试、恢复、处理队列再启动 Core；宿主 settle、Session bind/switch/shutdown 是其他边界。sidecar 的 runId 是扩展作用域，不替代以上任一边界。user、stop、文件尾、父链上无 user 的续转均不能给出历史 Run/Turn 次数、成功率或总等待。见[机制对照](../analysis/pi-harness-hooks-events.md)。

**复核结果。** 对比重算前后 `census/tool-stats/harness-stats/event-join.json` 的同名旧字段，当前语料没有旧值需要改数；变化在于补上分母、单列缺失和排除不合法的连接，而非将新观测加进旧总量。原始 JSONL 内容指纹仍为 `48049bbf2d34e8725e031e6c91dde6dbdead6a363fb9fd517d0a00b4e8830b41`。测试包括上述真实 L27/L98、仅有展示记录的合成模型 helper、缺 complete/unfinished、子错误与父状态分离、无回执的顶层槽、有 usage 的父回执、带父 ID 的 update/end 及既有分支/压缩反例。Task 02 曾以独立 `codeMode` 数据块发布这些聚合，不改变当时的图表。新版 Explorer 将它们放入 Tool Execution 的 **Code Mode 与 Nested Calls** 节点；图表口径不改变 Program 的计数。参见 [Explorer 数据入口](../../web/README.md#数据如何刷新)。

**后续采集（Unobserved）。** 若要测实际进入执行器的次数，在 Core 的 execute 入口/退出记录匿名 ID、直接父 ID、单调时钟，区分预检拒绝和 hook 改写；Coding 侧同时采集 nested start/end、是否丢项/丢参、外层活动与 Core run/turn 关联、message 与 append/flush 坐标及 Pi/扩展版本。若要研究请求成本，在 adapter 请求边界关联去正文的内容类别/尺寸、重试和 provider usage。没有同任务对照请求，最终回执再小也不能推算节省的 token。本轮不重放历史脚本、不改原始归档。
