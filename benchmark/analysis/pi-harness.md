# Session、Events 与模型输入是三种证据

**Session 说明记录了什么、属于哪条分支；Events 说明当前观察面收到的运行时通知；模型请求说明适配器实际送出了什么。** 三者关联但不等价。[Harness Pipeline](harness-pipeline.md) 按职责组织机制与统计，[Hooks & Events Mapping](pi-harness-hooks-events.md) 区分运行时契约；本页说明怎么连历史证据。

## 持久化：一份文件可以有多条路

JSONL 首行是 `SessionHeader`（`id` 标识 Session，`version` 是格式，`parentSession` 是可选派生线索），不属于条目树。其余行用 `entry.id` 和 `parentId` 连成树；`parentId:null` 可有多个根。entry 的 ISO 时间标记条目建立时间，嵌套消息的时间用 Unix 毫秒；二者都不是单调执行计时。assistant content 中的 Call ID 与结果的 `toolCallId` 是第三种键，不是 entry ID。

```mermaid
flowchart LR
    U[用户记录] --> A[assistant 调用槽位]
    A --> R[toolResult 记录]
    R --> C[compaction]
    C --> X[assistant 锚点]
    R --> Y[兄弟分支]
    C -. 切点指回既有祖先，非父边 .-> A
    A -. 完整 Call ID 与工具名 .-> T[局部运行事件 start / end]
    C -. 锚点的 parent 路径投影 .-> P[归档上下文代理]
```

例中 X 的归档代理到 C 为止，不读取 X 或兄弟分支 Y。最后追加的条目在 1.7.0 重载时是默认位置，但不证明历史活动叶：`branch()` 可以只移动内存叶；`createBranchedSession()` 可另建文件并重接所选路径。**65 / 419** 个文件有分支，全树有 569 个结构叶；仅取末追加节点的祖先会漏 1,083 个条目，而顺读所有物理行会串分支。[父链反例](../observations/context-and-events.md#o2)

| 归档条目 | 用途和边界 |
|---|---|
| `message` | 存储 AgentMessage；assistant 的槽位与结果按完整 ID 和同名祖先配对，系统消息可以是 prompt/tool 声明差量。`bashExecution` 是宿主 shell 记录，不是模型的 bash 槽位；按 `excludeFromContext` 过滤。 |
| `model_change`、`thinking_level_change` | 选择标记，不替代响应自报字段；虚拟路由、改写和历史版本差异都可能令二者不同。 |
| `compaction`、`branch_summary`、`context_edit` | 压缩摘要和可选 system 检查点；分支摘要为切换分支保留信息，不等同压缩；edit 只影响后继投影。旧原文仍在。归档没有 `branch_summary`。 |
| `custom`、`custom_message` | 前者是状态，不送模型；后者参与投影，转换时可成为模型侧 user，但并非真人输入。 |
| `label`、`session_info`、`usage` | 导航、会话命名、非 assistant 用量；并不参与模型上下文。 |

**恢复规则（1.7.0）。** 从指定叶回溯；只投影链上最新 compaction → 可选 system 检查点与摘要 → 从 `firstKeptEntryId` 起的旧保留段（去掉普通 system，不生成更老的 compaction 摘要）→ 压缩后的条目。切点等于压缩节点自身表示不保留旧段；本次统计对缺失或异支切点不报尺寸。先选范围再取该范围内每个 `targetId` 最后一条 edit：null 省略目标，非空替换内容但保留来源。没有检查点不能用旧 prompt 补历史缺口。重新装配请求还会跑扩展、转换和 provider 适配，这不是请求回放。

**写入边界。** `AgentSession._handleAgentEvent` 在 `message_end` 时先处理扩展，再通知监听者，然后追加条目；压缩、用量和结构 edits 也可由其他路径写入。持久化模式首次有 user 或 assistant 时才写出积累的条目，随后逐行追加；内存模式不写。文件相邻行、条目时间、结果顺序不能充当工具或 Run 的时长。

*版本核对：* 官版 `docs/session-format.md`、`docs/json.md`，`pi-coding-agent/dist/core/session-manager.js:buildContextEntries/buildSessionProjection/_persist/branch/createBranchedSession` 和 `agent-session.js:_handleAgentEvent`（[版本与源码](harness-pipeline.md#package-relationship)）。

## Events：只连已有键，不拼全流程

- **官方运行时面。** Core `AgentEvent`、Coding `ExtensionEvent`（含 `SessionEvent`）和 SDK `AgentSessionEvent` 是不同契约；扩展的 `turn_end` 可提交草案，低层同名通知只报边界。JSON/RPC 序列化的是 SDK 视图（增量不是 Session 行）。只有部分事件或其效果另有 entry；流增量、排队、退避、tool start/end 等默认不随 Session JSONL 保存。`entry_appended` 也不是全量写入日志。
- **归档 sidecar 面。** 5 份 v1 第三方事件文件、550 行，包含 88 条 assistant `message_end` 和 149 组工具记录；没有足够的 provider/Turn/Run/settled 事件链。`runId` 和 `childIndex` 划分记录范围，不标识官方低层 Run。用完整 Call ID 找唯一 Session 槽位与结果，校验工具名、结果标志和祖先路径；起止事件用于比较**顺序**，不并入额外调用。五份均连到嵌套 Session。[事件连接表](event-join.json) · [原始行号例](../observations/context-and-events.md#o1)
- **父子关联另列。** 92 个嵌套目录的外层 ID 都能命中；外层 `subagent` 回执的顶层 `details.runId` 规则只连 10 / 92。`details.agents[].sessionId` 还有直接关联的个案（`01a211a6-a6c6-72ca-a5a4-818a05415d14` L30 `a840e9e4` → 子 `01a211a7-e122-72ca-a5a4-818e5ca95b54` L1）。另有 25 个 header 的 `parentSession`，仅按末段 UUID 规则命中 24 个。它们不是独立证据的同义词，也不证明继承了 Prompt 或结果已被使用。

## 下一步最缺什么证据？

| 环节 | 现有可读 | 要回答机制问题，仍缺 |
|---|---|---|
| Context Assembly | 祖先、来源 entry、部分 prompt/schema、压缩与编辑；尺寸是按固定版本重建 | 请求关联的投影来源、扩展前后各类尺寸、provider 送出表示与传输增量；不用为此保存原文 |
| Model Invocation / Response Processing | 终态块、停止原因、报告用量和部分流耗时 | 请求与物理 attempt 的关联、失败阶段、首增量和用量来源；不能用行距或零用量补 |
| Tool Execution | 槽位、回执、部分执行计时；局部 start/end 顺序 | 调度到实际执行、回执完成到模型可用的时间和分层错误；未覆盖回执不能归咎工具 |
| Loop Control | 父链上响应转移及归档尾部 | 宿主活动、低层 run/turn 的稳定关联，队列投递／重试／settled 原因与单调时间 |

以上是未来插桩的证据缺口，不是本轮要实现的数据模型。先为[具体问题](../issues/README.md)确定最小字段；不因方便而默认保存原文、实参、请求体或认证信息。
