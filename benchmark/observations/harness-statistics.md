# Harness Statistics｜全库归档与局部事件

除明确标为 sidecar 外，分母是 419 份 v3 Session 的**全树**，按物理条目计一次，不等于 419 次独立运行。下列是归档观测，不是 1.7.0 性能 Benchmark。结构化细分见 [harness-stats.json](../analysis/harness-stats.json)；旧的[普查](../analysis/census.json)、[工具配对](../analysis/tool-stats.json)及[事件连接](../analysis/event-join.json)仍独立可复跑。p50 / p90 用最近秩；时长只统计有值记录；大小用字节（表中 kB = 1,000 字节）。L 是物理行号，可按 [UUID 定位](../analysis/README.md#reproduce)。

<a id="context"></a>
## Context Assembly｜重复常见，未必占大头

从每条 assistant 的 **parent** 构造投影，不把它自己的输出算作它的输入。19,875 个锚都能按此口径测量。非 system 的体积是选中字段各自压为 UTF-8 JSON 后的和：`content`、摘要原字段、或允许进入上下文的 shell `command/output`。保留块字段和图像 base64，不算消息封套、回执 `details`、转换模板或 wire 包装。`custom_message` 单列在 `custom` 角色中。**这是归档材料的体积代理，不是 provider 计费 token。**

| 严格祖先已有 assistant 数 | 锚数 | 非 system 正文代理 p50 / p90 | 至少出现一次重复工具结果 |
|---|---:|---:|---:|
| 0 | 430 | 0.5 / 5.5 kB | 0 |
| 1–9 | 3,092 | 68.5 / 214.6 kB | 103 |
| 10–49 | 7,308 | 337.5 / 651.5 kB | 3,465 |
| ≥50 | 9,045 | 738.7 / 1,280.4 kB | 8,191 |

- **体积组成。** 按锚累加，`toolResult` 占 55.4%，assistant 占 42.2%；在 1–9 组回执占 86.8%，到 ≥50 组回执与 assistant 各约 49%。同一旧条目可在多个锚计多次，这是归档材料反复暴露的代理，不是新增存储量或发送量。650 个锚有图像 data，这些字节占非 system 总数约 4.2%。表是不同链深的横截面，不能据此求单条 Session 的增长速率。
- **同前缀重复。** 在同一投影内，对 `[toolName, isError, content]` 完全相同的结果，不计第一个，只计后件。11,759 / 19,875（59.2%）个锚有后件，后件正文体积却只占 `toolResult` 字段累加量的 **0.97%**。一个高重复体积前缀是 `01a1a58b-7d7a-74b1-b32f-20f416169c9c` L196 `c365fee7`：81,369 / 750,060 B；其中 L36 `50fa27e7` 与 L159 `1fe6d299` 都贡献 29,285 B 的相同回执。不能据此删结果：重查可能证明状态未变，等正文仍可能有不同 `details`，前缀也不等于实际上送。[既有配对与反例](tool-use.md)
- **System / Skills / Tools 另计。** 16,451 个锚选中至少一条 system 记录（含检查点）；按名称回放差量，合成的当前 prompt 文本 p50 12.1 kB，`skills` 分节 p50 6.7 kB（未见该节计 0），声明数量 p50 12，声明对象 JSON 和 p50 14.9 kB。它们是从被选中的记录解析的状态，不是历史完整 loadout；不把缺 system 的 3,424 个锚当成空提示，也不把 prompt 文本和 schema 的度量直接当作线上的两个账单项。Skill 目录不是正文载入频率。
- **压缩前后。** 用每个 compaction 的 parent 与自身配对，107 / 107 对的非 system 正文字段体积减少；配对减少量 p50 752.5 kB（两端各自 p50 为 915.8 / 182.9 kB）。例如 `01a0b9fa-ea86-7671-a4d0-ae1567479624` L126 `3747a9f9` 切至 L55 `5ed9a0ca`，代理从 320,122 到 164,793 B。最近 user 原文 37 次在切点前，但已有摘要复述约束的[原始证据](context-and-events.md#o3)。体积降低不是语义保留、cache 收益或整体省钱的证据；摘要另消耗模型调用。

<a id="api"></a>
## LLM API｜用量可核对，时长和重试有覆盖边界

| 自报 `api` | assistant | error / aborted | `durationMs` 有值 | 有值 p50 / p90（s） |
|---|---:|---:|---:|---:|
| `openai-codex-responses` | 10,496 | 572 / 34 | 3,135 | 13.253 / 61.827 |
| `openai-responses` | 8,328 | 233 / 25 | 6,005 | 13.152 / 43.077 |
| `openai-completions` | 1,051 | 84 / 4 | 5 | 0.329 / 0.388 |

- **配置与时间。** 消息自报 35 个 `provider/model` 组合，130 条与最近祖先选择标记不同；thinking 自报 high 8,868、xhigh 2,358、low 64、medium 23，缺 8,562，不用设置标记补。8–9 月 duration 覆盖 0 / 8,656，11 月 5,969 / 5,970；不能比较哪家更快。1.7.0 的流计时从流创建到终态，可包含流内的重试，不包含全部宿主耗时；不是首 token 或每次 HTTP 耗时。
- **报告用量。** assistant input 76,274,828、output 12,011,088、cache read 1,912,392,576、cache write 0，总 2,000,678,492；`reasoning` 如有已含在 output。`cacheRead / (input + cacheRead)` = 96.16%，不是命中请求占比。`usage.cost.total` 记录和为 612.59（没有 `totalFromProvider=true`）；这是日志估价，不是账单。107 个 compaction 另报 6,771,564 tokens，2 条带 usage 的 toolResult 另报 633,185，均不计作普通 assistant。
- **失败可见，物理尝试不可数。** 952 条 error 或 aborted 均报零 `totalTokens`，不证明没发出或不收费；457 条失败省略 edits 证明后继投影有变，不证明发生 457 次 retry。[失败与兄弟分支反例](context-and-events.md#o2) · [按响应模型、API、月份的完整字段覆盖](../analysis/harness-stats.json)。

<a id="response"></a>
## Response Processing｜有输出，不一定有文字或可执行调用

| `stopReason` | assistant | 有 text 块 | 有调用槽位 |
|---|---:|---:|---:|
| `toolUse` | 17,180 | 1,385 | 17,180 |
| `stop` | 1,743 | 1,742 | 0 |
| `error` | 889 | 9 | 42 |
| `aborted` | 63 | 6 | 5 |

全树存有 3,146 个 text、13,844 个 thinking 和 28,419 个 toolCall 块；前两类块的可见文本字节 p50 为 419 和 38。它们不是模型全部推理或 UI 可见性度量。17,227 条有槽位的响应中，13,523 条单槽、3,704 条多槽，最大宽 22；error/aborted 合计含 53 个槽位，均无归档回执。无 `length`，槽位中无 `argumentsError` 字段；不能倒推所有参数均通过工具 schema 校验。切开[四调用示例](context-and-events.md#o1)可看到一条落盘响应如何给出多个执行槽位，而不是四次模型响应。

<a id="tools"></a>
## Tool Execution｜按记录名分组，按记录面比较

[Code Mode 专项与 Program 审核](codemode-audit.md)：84 个槽位与 350 个子描述符如何计数、两种快照为何不能相加，以及历史版本、错误、裁剪、用量和事件计时的证据边界。

| 记录工具名 | 槽位 | 回执 | `isError=true` | 参数 / 回执正文 p50（B） | 执行耗时有值 |
|---|---:|---:|---:|---:|---:|
| read | 10,633 | 10,624 | 100 | 89 / 4,538 | 5,611 |
| bash | 8,217 | 8,209 | 888 | 301 / 1,229 | 3,966 |
| edit | 5,077 | 5,051 | 142 | 943 / 111 | 2,717 |
| write | 1,783 | 1,770 | 0 | 3,164 / 106 | 868 |
| 其他 | 2,709 | 2,703 | 47 | 见 JSON 分组 | 819 |
| **合计** | **28,419** | **28,357** | **1,177** | — | **13,981** |

- **名与实现。** 与 1.7.0 内建工具同名的 read/bash/edit/write/find/grep/ls 占 26,797 个槽位（94.3%）；同名不保证历史用的是内建实现。codemode 84、subagent 306、workflow 15 分开报；未列出的名称汇入 JSON 的 `other`，不从名称猜扩展安装清单。按严格祖先、完整 Call ID 和工具名配对，62 槽未配上（48 error、5 aborted、9 toolUse）；错误分母用回执，不把未匹配算成工具失败。`isError` 不是状态变更验证；错误也不保证进入了 `execute()`。
- **量和时长。** 参数和结果按各自 JSON 字段算大小，不读命令、不把截断后的大小当原始输出。177 条有显式 `details.truncation.truncated=true`（read/bash 各 87/88）；缺此字段不能计作未裁剪。bash 有值执行耗时 p50/p90 为 1.422 / 26.450 s，read 为 0.027 / 0.107 s（仅各自有值子集，不是工具实现优劣或端到端等待）。350 个 `nestedCalls` 描述符、213 条 `bashExecution` 另计，不作为额外顶层槽位。
- **五份 sidecar 的对照。** 149 个完整调用键皆有对应 Session 记录；结果投影 147 对一致，2 对不同，均见 sidecar 截断标记且符合前缀裁剪的形状，不能用 sidecar 替代历史结果全文。66 / 149 次 start 与未闭合 span 重叠，只发生在其中两份文件；14 个完整多槽批次中 12 个 end 行序不同于 Session 结果行序。可见的是调度/落盘顺序差异，不是并行执行提速。[成对原始证据](context-and-events.md#o1) · [配对统计](../analysis/tool-stats.json) · [逐 sidecar 汇总](../analysis/event-join.json)。

<a id="control"></a>
## Control Flow｜能看见续转，不能划出历史 Run 边界

- **父链转移。** 430 条无前驱 assistant；有前驱的 19,445 条中，1,648 条中间有归档 user，17,797 条没有。后者包括 17,074 条前驱为 `toolUse`、584 条前驱为 `error`、138 条前驱为 `stop`、1 条为 `aborted`。一个前驱可有多个分支后件。`01a0b9fa-ea86-7671-a4d0-ae1567479624` L874 `08bb1b4d` 报 stop，沿父链经过四条 `custom_message` 后 L879 `7f9ec1ac` 又有工具槽位；没有 user 不等于没人输入过、没有新 Run 或一定是自动续行。
- **文件尾部。** 物理末条 256 为 `assistant/stop`；改看末追加节点链上最近的 user、assistant 或 toolResult，则 375 stop、38 error、2 aborted、1 toolUse、2 user、1 无三类记录。后者能忽略尾部元数据，但不是 `agent_settled` 的成功率。
- **Session 尺度（不是 Run）。** 含所有分支的每文件 assistant 数 p50/p90 为 20/124，调用槽位 36/180，主 assistant 报告的 total tokens 为 727,524 / 13,844,792。没有历史 run/turn 边界和队列事件，无法给出单次活动用量及整体耗时、正常结束或异常率。将来需要成对记录宿主活动与低层边界，不能用每条 user、`stop` 或文件来分段替代。
