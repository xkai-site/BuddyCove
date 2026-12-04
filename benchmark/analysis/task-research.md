# Task Research 归档｜第一至三轮

> 本页保留前三轮结论及原研究方向。第四轮转向 [Harness Pipeline](README.md)，暂不推进下述 Task 对照实验。

这批记录最适合回答的是：**在当时的任务和授权下，下一步动作有没有依据？** 日志能定位一项要求、一批工具调用、一条报错分别发生在哪条分支上；但没有历史工作区和最终模型请求，不能靠重放聊天验证交付，更不能据此给模型排名。

## 第三轮：哪些证据会改变下一步判断？

| 发现 | 最能区分两种解释的证据 |
|---|---|
| **A．复用的是一个断言的证据，不是整段返回。** | 同样报告“暂停”，用于回顾上次与确认恢复后现状，价值不同；相同的保存确认既不证明新输入已写，也不证明浏览器验收通过。在 300 对最近同名、异参却同正文投影的回执里，231 对的 `details` 不同；而 360 对同参同投影里，再比较 `details` 一对也拆不开。[逐步决策与反例](../observations/evidence-reuse.md) · [全量配对与敏感性检查](../observations/tool-use.md) |
| **B．应该给“动作 × 对象 × 当时条件”判授权，而不是给整轮判继续或停止。** | 有用户同时放行离线实现、保留生产门；另有明确要求停本轮进程，停止操作本身有依据，随手更新测试记录却存在两种合理解释。环境就绪与准许操作、批准方案与批准实施都要分别取证。[决策前缀与疑似多问／越界](../observations/authority-at-decision.md) |
| **C．工作线、交付项、Session 和具体委派是不同关系。** | 有版本标识可以把前次提交与后次阶段要求相连，但不能继承未做的实际送达验收。另一条工作线已在第二个文件启动验收，第一个文件随后才接到写报告的新交付；要求文件不重叠会漏掉它。[交接、交错与反例](../observations/task-evolution.md) |

**仍未解决：**没有历史请求和状态快照，不能核定每次重取的必要性或总体收益；有些请示可识别出局部信息差，却不能证明整轮等待多余；“同工作线”也不是 Task 实例真值。**建议下一步**先在可复位的小任务中分别操纵授权和证据有效期，以独立动作账本和验收断言作对照；Task 切分先测人能一致判到哪一级。[第四轮候选实验与失败条件](../issues/round-4-experiments.md) · [前三轮研究问题](../issues/task-research.md)。

**独立复核改了什么？** [三线对读与裁决](round-3-review.md)保留初判与反证：跨压缩读的是仓储实现而非测试；一处停机后的附带写入仍保留两解；一次委派的子 UUID 能在回执元数据中找到，但不在正文。审查覆盖与未成功定位的窗口分别列出，不把这次对读换算成一致率。

## 前两轮的基础观察

| 发现 | 依据与意义 |
|---|---|
| **等待批准，可能是合规，也可能是多余。** | 同一长会话里，用户先要求逐阶段批准，后改为边界清楚即可连续推进，最后又要求只作判断。另一例中，助手报告拆分文档后，用户才明确要求合并：有返工，但不能倒判拆分时已经违约。见 [Task 案例 L、M](../observations/task-cases.md)。 |
| **不能按文件或消息条数划任务。** | 419 个 Session 有 65 个分支树；只读最后追加节点的祖先会漏 1,083 条记录，反过来按行顺读又会串入兄弟分支。194 条纯文本 `continue` 中有 60 条用这两种读法会找到不同的前驱助手。跨文件相似度 0.984 的一对，前文件甚至止于用户输入；另有相似度仅 0.180 的一对，却有明确的阶段交接。[分支证据](../observations/context-and-events.md#o2) · [跨 Session 对照](../observations/task-cases.md#continuity) |
| **同参不是冗余的判据，没报错也不等于修好了。** | 在顶层布局的 783 个可比同参后续调用中，423 个结果不同；即使结果相同，写入后重新检查仍能提供新状态的证据。894 个“上次同名调用报错”的候选后件只对应 775 个前件，有一例中，六个编辑都命中候选规则，却只有一个目标字符串与报错编辑相同。[工具统计与六个正反例](../observations/tool-use.md) |
| **执行、落盘和进入模型上下文是三件事。** | 五份附属事件流中，149 次工具开始有 66 次与未结束的 span 重叠；完整覆盖的 14 个多调用批次中，12 个的结束事件行序不同于 Session 结果行序。107 次压缩里有 37 次最近的用户原文在切点之前，但在具体案例中仍能在摘要找到兼容性约束。[事件与上下文案例](../observations/context-and-events.md) · [Pi 1.7.0 的实现边界](pi-harness.md) |

**下一步读[当时的开放研究问题](../issues/task-research.md)。** 优先考虑“如何按当时授权评价动作”和“何时需要重新取证”：两者都有正反例，也能在不恢复历史项目的前提下定义独立验收。其余问题涉及跨 Session 交接、错误恢复、上下文保留和工具成批。它们是待验证的问题，不是已发现的 Harness 缺陷。

## 样本与口径

- **范围。** `data/sessions/` 的 424 个 JSONL 中，419 个是 v3 Session，5 个是附属事件流（sidecar，550 行），不合并作两份工作量。419 个 header ID 和 56,236 个非 header entry ID 各不重复；未发现解析失败、空壳 Session、前序中找不到 parent 或文件内 entry 时间倒退。v3 是文件格式，不是历史 Pi 版本。
- **单位。** 327 个 Session 直接位于项目目录，92 个在嵌套运行目录。92 个目录均可匹配外层 Session ID，但只有 10 个还能按外层工具结果的 `details.runId` 连到内层运行；另有 25 个 header 指定 `parentSession`，其中 24 个能按路径末段 UUID 命中库内 header。目录归属、显式派生、语义承接不能互换，也不能把同一工作线拆作独立实验。
- **分布。** Session 开始时间为 2026-08-18 至 12-01（UTC），按月 64 / 155 / 85 / 114 / 1。按 `header.cwd` 原字符串分 21 组，最大两组有 138、121 个文件，不代表识别了 21 个项目。文件非 header 行数的 p50 / p90 / 最大值为 68 / 328 / 1,936，user 条数为 2 / 12 / 64（最近秩分位数）。
- **记录。** 51,011 条 message 中有 2,082 条 user、19,875 条 assistant、28,357 条 toolResult、484 条 system、213 条 bashExecution。user 角色不保证作者是人，assistant 条数不是底层请求尝试数，`bashExecution` 不是模型的 bash 调用槽位。另计 457 条 `context_edit` 和 107 条 compaction；完整计数见 [census.json](census.json)。案例按规则选样并沿当时的父链解读，不是随机样本或 Task 边界的标注真值。

### 为什么不能比较 Config 的优劣？

有 35 种 assistant 自报的 `provider/model` 组合，但配置不是受控变量。以时长为例，只有 9,145 / 19,875 条 assistant 有 `durationMs`：8、9 月共 0 / 8,656，10 月 3,175 / 5,248，11 月 5,969 / 5,970，12 月 1 / 1。同名 `gpt-6.1-sol` 在 `openai` 下时长覆盖 3,173 / 3,173（有值时 p50 为 16,170 ms），在 `openai-codex` 下仅 2,534 / 3,934（14,953 ms）。两组任务、环境和缺失分布都不同；不能填零、用行距补时长或据此判断谁更快。

设置记录也不能当作响应元数据。按祖先路径找最近的 `model_change`，有 130 / 19,875 条 assistant 的 provider/model 与之不同。`thinkingLevel` 缺失 8,562 条；有值的 11,313 条中有一次与最近设置不同：Session `01a22a2b-42cf-7701-9694-7b3eed3d1424` L13 `5d9c4fc3` 设为 xhigh，直接子节点 L14 `f9ed920b` 报 high。不能用标记无声回填自报字段。

按消息累加，assistant 报告 input 76,274,828、output 12,011,088、cacheRead 1,912,392,576、cacheWrite 0，逐条相加均等于 totalTokens，合计 2,000,678,492。`cacheRead / (input + cacheRead)` 是 96.16%，**不是**命中请求占比或节费率。952 条零 total 全为 error 或 aborted；压缩另报 6,771,564 total。日志计量不是完整账单。

## 怎样复核

程序直接读取同一归档，不读彼此生成的 JSON。从仓库根用 Python 3.8+ 标准库运行。无需历史项目、网络或模型；**不要执行日志中的命令**。

| 程序 | 查什么 | 输出 |
|---|---|---|
| [session_census.py](../scripts/session_census.py) | 文件清点、树与末链、配置字段覆盖、用量、编辑及压缩 | [census.json](census.json)；`--locate` 按完整 Session / sidecar run UUID 查原文件和行元数据 |
| [tool_study.py](../scripts/tool_study.py) | v3 全树上的调用与回执、同参与重试候选；v1 事件是否重复记录了同一调用 | [tool-stats.json](tool-stats.json)；`--candidates` 另附有数量上限的证据坐标；第三轮 `--pair-index` 单独输出顶层全量同参可比对及最近同名异参同投影对，含 details 比较，不输出原文 |
| [event_join.py](../scripts/event_join.py) | 只问事件顺序：将 sidecar 的 start/end 按完整调用 ID 连回唯一的 Session 调用和后代结果，比较同一批次两种行序 | [event-join.json](event-join.json)，按 run 列出匹配 Session、重叠、完整批次及异常 |
| [select_tasks.py](../scripts/select_tasks.py) | 按末链、词面与时间挑选 Task 案例和跨 Session 对照，不判定任务标签 | 默认向终端输出选样规则的计数、排序与锚点；`--index SID --lines FIRST LAST` 按 header 定位，只解析指定 Session 的条目，查看局部路径与回执 |
| [test_reconstruction.py](../scripts/test_reconstruction.py) | 用合成小树和事件流检查分支、切点和配对反例 | 单元测试结果，不读历史语料 |

```sh
# 核对已保存的汇总，无需覆盖研究产物
python3 benchmark/scripts/session_census.py > /tmp/bc-census.json && cmp /tmp/bc-census.json benchmark/analysis/census.json
python3 benchmark/scripts/event_join.py > /tmp/bc-events.json && cmp /tmp/bc-events.json benchmark/analysis/event-join.json
python3 benchmark/scripts/tool_study.py > /tmp/bc-tools.json && cmp /tmp/bc-tools.json benchmark/analysis/tool-stats.json
python3 benchmark/scripts/select_tasks.py
PYTHONDONTWRITEBYTECODE=1 python3 benchmark/scripts/test_reconstruction.py

# 只找一个证据窗口；L 是从 1 起的物理行号
python3 benchmark/scripts/session_census.py --locate 01a1d5ab-7b58-735d-b15c-43fe30e42b55 --lines 111:121
```

`census.json` 的内容指纹是将所有 JSONL（含 sidecar）各自的 SHA-256 摘要按字节排序、拼接后再取 SHA-256；不含路径及非 JSONL。要复现目录分组和文件清点，还须保留相同目录布局及非 JSONL 文件。定位器不输出正文，但本机路径可能含私有名称；`select_tasks.py --peek` 是局部文本的启发式遮盖，不是隐私过滤器。对外引用使用本文档的 UUID、行号、entry ID 和转述。
