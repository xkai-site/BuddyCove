# Research Issues｜Harness

这些是可追溯的待答问题，不是已确认的缺陷或候选改动清单。机制看 [Harness Pipeline](../analysis/harness-pipeline.md)；分母、反例和回查坐标看 [Harness Statistics](../observations/harness-statistics.md)。

<a id="repeat"></a>
## 1. 重复回执不是正文开销的主要来源，那么大头在哪？

**观察。** 在 19,875 个归档前缀里，11,759 个含同名、同错误标志、同正文的重复回执；但后件只占回执正文体积代理的 0.97%，而回执整体占非 system 正文代理的 55.4%。`01a1a58b-7d7a-74b1-b32f-20f416169c9c` L196 是重复体积最大的锚，来源对见[上下文证据](../observations/harness-statistics.md#context)。

**待回答。** 实际请求中，更多开销来自同一回执长期随历史携带，还是来自单次大回执、工具声明或少数前缀？按出现次数和按体积得出不同优先级；重复结果也可能是有效复验。现在没有线上请求、按来源 token 或缓存归因，不能把 0.97% 解读为某种节省上限，更不能从正文相同推断两条证据可互换。[Context](../analysis/harness-pipeline.md#context) · [Tools](../analysis/harness-pipeline.md#tools) · [前三轮复验反例](task-research.md#reuse)

<a id="context"></a>
## 2. 压缩确实缩小归档投影；哪些信息实际跨过了边界？

**观察。** 107 个压缩前后非 system 正文代理都减小；37 次最近 user 原文在切点前。一个案例原文虽然不在保留段，摘要仍复述了兼容约束；另一个案例原文留在保留段，而具体验收后来才提出。[两例原始坐标](../observations/context-and-events.md#o3) · [尺寸配对](../observations/harness-statistics.md#context)

**待回答。** 对后续请求，原文、摘要、工具再取证和 system 检查点分别贡献了什么？哪些减少只是表示变化，哪些信息不再有载体？目前只知归档来源和摘要文字；不知道最终请求和模型是否使用该信息，不能用长度判定压缩质量。[Context](../analysis/harness-pipeline.md#context)

<a id="recovery"></a>
## 3. 一次可见失败到底发生在哪一层，因何续行？

**观察。** 952 条 `error/aborted` 均报零用量，457 个 edits 从后继投影剔除了失败消息。`01a1d5ab-7b58-735d-b15c-43fe30e42b55` L111–119 显示：有剔除的分支和用户后来继续的分支并不相同。另有 138 个从 `stop` 出发、中间无归档 user 的响应转移；[有一例](../observations/harness-statistics.md#control)中间是四条 `custom_message`。

**待回答。** 能否分别归因请求准备、传输尝试、响应终态、宿主恢复和新的队列输入？它们会产生不同的耗时和重复成本。历史缺 attempt、退避、队列投递与活动结束关联键；不能把零 token 当免费、把 edit 当重试、把无 user 当同 Run。工具错误后重取是另一个问题，保留其[原始证据](task-research.md#recovery)。[Anton 验收](../observations/pi-observability.md#instrumentation)补列了运行时取证位置；本问题仍不具备历史归因所需的分母。[API](../analysis/harness-pipeline.md#api) · [Control Flow](../analysis/harness-pipeline.md#control)

<a id="batch"></a>
## 4. 完成较早的工具结果，什么时候才对下一步可用？

**观察。** 五份 sidecar 覆盖的 14 个完整多槽批次中有 12 个 end 的行序不同于 Session 结果顺序；可直接回查一个[四调用对照](../observations/context-and-events.md#o1)。Pi 1.7.0 默认并行路径有预检和归并边界，早完成不意味着早交给下一次模型请求。

**待回答。** 一次批次的等待主要来自预检、长尾工具还是结果归并／反馈？时间和依赖证据不够，不能判定批处理加快了用户侧等待，或能提前交付某个结果。旧问题“何时值得把独立取证成批”仍相关，但这批样本只支持先区分上述边界。[Tool Execution](../analysis/harness-pipeline.md#tools) · [事件汇总](../analysis/event-join.json)

<a id="codemode"></a>
## 5. 一个 Code Mode ToolResult 能说明多少子调用行为？

**观察。** 父结果可以同时保存展示列表和 runtime 描述符。两组各有 350 项并不表示有 700 次执行；也存在父结果未标错、子描述符报错的例子。[字段、分母与证据](../observations/codemode-audit.md)

**待回答。** 如何区分脚本内部看到的结果、父 ToolResult 保留的结果和下一次请求实际收到的内容？先记录 execute 入口、直接父 ID、描述符省略原因与请求侧的来源，不能从列表大小推断实际执行量或节省的 token。[Explorer 入口](../../web/README.md)（`/#issue/codemode`）。

## 已保留但暂缓

[前三轮问题与证据](task-research.md)保留授权、证据有效期、交付交接与其反例；不再扩展 Task 识别或语义标注。先前的[受控对照设计](round-4-experiments.md)未执行。本轮只建立机制与证据的对应关系，不用历史会话给 Config、Extensions 或模型排名。
