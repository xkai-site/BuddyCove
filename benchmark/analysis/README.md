# BuddyCove 研究入口｜Harness Research

**Harness 怎样把当前状态变成模型请求、把响应变成动作，又怎样决定续行或结束？** 机制以 Pi `v1.7.0` 的实际源码为参照；统计延续此前的历史归档研究，不把归档当线上请求，也不做性能对照实验。

| 从哪里进入 | 能读到什么 |
|---|---|
| **[Harness Explorer](../../web/README.md)** | 四个循环环节与 Session 横切入口；纵向 Concrete Pipeline、节点/Hook 统计、Extension 与 AgentSession SDK 分层事件目录。 |
| **[Harness Pipeline](harness-pipeline.md)** | 四个 Abstract Part 与各自的 Pi Implementation Pipeline、Package Relationship、源码坐标、观测与介入点。旧五段统计链接保留。 |
| **[Hooks & Events Mapping](pi-harness-hooks-events.md)** | Core、Provider、Extension 与 SDK 的实际传播路径；哪些是通知、哪些能改执行、哪些另写 Session Entry。 |
| **[Anton 验收：Pi Events 可观测性](../observations/pi-observability.md)** | 全目录逐项矩阵、分母与归档复核、不能重建的指标和建议采集边界。 |
| **[Program 审核与 Code Mode 专项](../observations/codemode-audit.md)** | 两种子调用快照、实际版本证据、字段覆盖与反例；哪些分母不应变化。 |
| **[Session、Events 与模型输入](pi-harness.md)** | 三种证据面、历史归档的关联规则和不可见边界。 |
| **[Research Issues](../issues/README.md)** | 原有四个工程问题与 Code Mode 入口，附样本、反例、证据坐标和仍未知的部分。 |

**归档里最值得看的三组对比：**

- **频率不等于开销。** 59.2% 的归档前缀有同名、同错误标志和同正文的重复回执，重复项却只占回执体积代理的 0.97%；回执整体占非 system 正文代理的 55.4%。这提示先区分历史反复携带与真正重复生成，而不是先去重。[上下文与压缩统计](../observations/harness-statistics.md#context)
- **收到响应不等于一次实际请求。** 19,875 条 assistant 仅有 9,145 条带流耗时，缺失依时期和 adapter 不均；失败消息、剔除、传输重试和新 Run 不能互作计数。[模型计量与覆盖](../observations/harness-statistics.md#api)
- **活动结束、工具完成和落盘不是一回事。** 五份局部事件流覆盖的 14 个多槽批次有 12 个 end 顺序不同于 Session 结果顺序；全库文件尾也不是活动结束事件。[工具和控制流统计](../observations/harness-statistics.md#tools)

**范围。** `data/sessions/` 为只读的 419 个 v3 Session 与 5 份第三方 sidecar（550 行）。全库统计按物理条目计一次；上下文统计从锚点沿 `parentId`，而 sidecar 结果只对该局部样本。v3 是 Session 格式，不是历史 Pi 版本。没有历史工作区、真实请求体或完整运行事件，不重放历史命令、不补猜不可观测字段。前三轮成果保留在 [Task Research 归档](task-research.md)，[原对照实验草案](../issues/round-4-experiments.md)暂缓。

<a id="reproduce"></a>
## 复跑与回查

从仓库根运行，使用 Python 3.8+ 标准库，不需模型、网络或历史项目。程序直接读归档，不相互读取已保存的汇总。

| 统计产物 | 程序和数据口径 |
|---|---|
| [harness-stats.json](harness-stats.json) | [harness_stats.py](../scripts/harness_stats.py)：按 Pipeline 分组，含 assistant 前缀、压缩前后配对、响应模型与用量、块宽度、工具大小和时长、父链转移和尾部。`n/min/p50/p90/max/sum` 为聚合；缺耗时不计零。`evidence` 只保存所选例的 UUID、行号、entry ID 和尺寸。字段定义见[观察页](../observations/harness-statistics.md)。 |
| [census.json](census.json) | [session_census.py](../scripts/session_census.py)：解析覆盖、布局、树和末链、配置字段、用量、切点和编辑。`jsonl_content_fingerprint_sha256` 固定内容（不含路径）；完整复现仍需同一目录布局。 |
| [tool-stats.json](tool-stats.json) | [tool_study.py](../scripts/tool_study.py)：工具调用与回执配对、同参／同名后件、v1 与 v3 重叠。`--candidates` 给有限的原始证据坐标，`--pair-index` 输出前三轮保留的配对坐标。 |
| [event-join.json](event-join.json) | [event_join.py](../scripts/event_join.py)：逐 sidecar 用完整 Call ID 校验祖先槽位和结果，比较起止和落盘行序。 |

```sh
export PYTHONDONTWRITEBYTECODE=1
python3 benchmark/scripts/harness_stats.py | cmp - benchmark/analysis/harness-stats.json
python3 benchmark/scripts/session_census.py | cmp - benchmark/analysis/census.json
python3 benchmark/scripts/tool_study.py | cmp - benchmark/analysis/tool-stats.json
python3 benchmark/scripts/event_join.py | cmp - benchmark/analysis/event-join.json
python3 -m unittest discover -s benchmark/scripts
python3 web/export_data.py
python3 web/test_export.py

# 定位一次压缩；行号从 1 起，输出元数据而不打印正文
python3 benchmark/scripts/session_census.py --locate 01a0b9fa-ea86-7671-a4d0-ae1567479624 --lines 55:126
```

校验用合成小树测试剪枝、压缩、编辑和关联，并与 1.7.0 的 `buildSessionProjection` 交叉核对全库来源角色计数、压缩前后消息数、合成 system 文本大小和工具声明数量；这不校验历史线上请求。

定位器会显示本机路径；引用时只使用 UUID、行号、entry ID 和必要转述。建议后续先关联同一次活动的投影来源、请求尝试和工具／回执边界，记录必要的尺寸和单调时间，而非默认采集请求正文、工具参数或认证头。
