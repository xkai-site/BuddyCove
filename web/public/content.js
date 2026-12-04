// 个案转述固定于对应研究文档，不随汇总数据的刷新改写。
export const issues = {
  repeat: {
    n: '01', title: '重复的 ToolResult 常见，上下文的体积主要花在哪里？', nodes: ['context/projection', 'tools/dispatch'],
    chart: 'context-repeat', tag: '重复与携带',
    fields: 'harness-stats.json · context_assembly.assistant_parent_prefix_by_prior_assistant_count.all：counts.with_repeated_toolResult / measured；measurements 下 repeat_toolResult 与 toolResult 的 field_json_bytes.sum。',
    question: '应该优先研究同一工具结果长期随历史携带、少数大结果，还是重复生成？按前缀计频率和按字节计体积会给出不同优先级。',
    limit: '写入之后重新读取，即使内容相同也可能是有效复验。没有按来源的线上 token 或缓存归因，不能将相同正文当成可互换证据。',
    cases: [
      ['01a1a58b-7d7a-74b1-b32f-20f416169c9c', 'L196 · c365fee7', '沿该锚的严格祖先可找到 L36（50fa27e7）与 L159（1fe6d299）：同工具、错误标志与正文，后件计入重复。', '36:196'],
      ['01a0cd66-30d5-75f6-ac34-c09b692a4a9d', 'L267 / L272 / L275', '写后复验反例：结果相同，获取证据时面对的状态却可能已经改变。', '267:275'],
    ], references: ['observations/harness-statistics.md#context', 'observations/tool-use.md'],
  },
  context: {
    n: '02', title: 'Compaction 之后，哪些信息跨过了切点？', nodes: ['control/recovery', 'context/projection'],
    chart: 'context-compaction', tag: '压缩与保留',
    fields: 'harness-stats.json · context_assembly.compaction_pairs.counts.{body_size_decreased,measured_pairs,records}；census.json · counts.latest_user_at_compaction.before_cut。',
    question: '在下一次请求中，哪些约束由原文、摘要、system 检查点或工具再取证承载？先区分表示改变与没有载体。',
    limit: '原文在切点前不等于遗忘，留在后缀里也不保证验收明确。归档可以定位载体，却不能证明模型收到或使用了它。',
    cases: [
      ['01a084de-2a91-7306-885a-d69edf421872', 'L5 → L32 → L73', '要求原文在切点 L32 之前，但 L73（fd3af793）的摘要仍复述了兼容约束。', '5:73'],
      ['01a084c1-b484-7405-b34d-b33abf83327c', 'L18 / L23–25 / L79–80', '原文位于切点 L18 后的保留段；具体验收是压缩 L79 之后才在 L80 明确的。', '18:80'],
    ], references: ['observations/context-and-events.md#o3', 'observations/harness-statistics.md#context'],
  },
  recovery: {
    n: '03', title: '一次可见失败发生在哪一层，又因何续行？', nodes: ['control/run', 'control/recovery', 'model/transport', 'model/commit'],
    chart: 'control-edges', tag: '失败与恢复',
    fields: 'census.json · counts.stop_reason、counts.zero_total_by_stop_reason 中的 error 与 aborted；counts.edit_target[omit/assistant/error]。续行图另按父链重建。',
    question: '请求准备、传输尝试、响应终态、宿主恢复与新输入，各自带来了哪些成本？它们没有可一一对应的归档计数。',
    limit: '零报告用量不等于免费，编辑不等于重试，无归档 user 不等于同一 Run。需要尝试、退避、队列与活动边界的关联证据。',
    cases: [
      ['01a1d5ab-7b58-735d-b15c-43fe30e42b55', 'L111–119 · 8ceffbfe', 'L112–117 的剔除在另一枝；L118 直接回挂 L111，L119 的继续请求并未经过那些编辑。', '111:119'],
      ['01a0b9fa-ea86-7671-a4d0-ae1567479624', 'L874–879 · 08bb1b4d → 7f9ec1ac', 'stop 与后继 assistant 间是四条 custom_message，不是归档 user。仅凭相邻回复无法归因续行。', '874:879'],
    ], references: ['observations/context-and-events.md#o2', 'observations/harness-statistics.md#control'],
  },
  batch: {
    n: '04', title: '早完成的工具结果，什么时候才对下一步可用？', nodes: ['tools/results', 'control/session'],
    chart: 'tools-event-order', tag: '批次与顺序',
    fields: 'event-join.json · [*].counts.{end_order_differs_from_session_results,covered_multicall_batches} 分别跨 sidecar 求和。',
    question: '等待主要发生在预检、最慢的工具，还是整批归并之后？end 通知的顺序不一定就是结果写入 Session 的顺序。',
    limit: '重叠 span 不证明 CPU 并行；这里缺单调耗时、依赖和模型收件证据，不能推断全库并发率或用户侧提速。',
    cases: [
      ['584c72c2-a926-42ca-ba35-80ec3fffce11', 'Events · L5–16', '第三方 sidecar 的四调用样例。下图字母代表 L5–8 的四个 start，不是耗时刻度。'],
      ['01a20c4f-0fbc-758d-afb3-90b3babc5755', 'Session · L8–12 · 5fef098e', 'L8 保留四个 ToolCall；L9–12 的 ToolResult 与调用顺序一致，却与 end 事件行序不同。sidecar 标识不是官方 Run ID。', '8:12'],
    ], references: ['observations/context-and-events.md#o1', 'analysis/event-join.json'],
  },
  codemode: {
    n: '05', title: '一个 Code Mode ToolResult 能说明多少子调用行为？', nodes: ['tools/codemode'],
    chart: 'code-snapshots', tag: 'Nested Calls 与归档边界',
    fields: 'harness-stats.json · tool_execution.codemode.counts、statuses.nested、measurements.nested_records_per_result；event-join.json · [*].tool_event_fields。',
    question: '如果分别记录 execute 的进入、恢复与失败，哪些行为只是脚本看到，哪些最终进入了模型上下文？能否区分父结果成功与某个子调用成功？',
    limit: '两份列表不是两组独立调用，也没有对应的 Code Mode Events 证明实际顺序。要对照请求侧的来源标记和大小，仍缺前瞻观测。',
    cases: [
      ['01a2204a-8d91-74f4-92f3-56e74243b0a1', 'L98 · d4c8722c / L108 · 0b3fefff', 'L98 父结果标错，展示列表为空且无 runtime 列表；L108 父结果未标错，但有子描述符报错。', '98:108'],
      ['01a22a21-53da-7701-9694-7b3dce946a44', 'L27 · 3e1bcd57', '4 个描述符仍在列表内，其中一个因参数超过限制只留 argumentsBytes；complete=false 不能证明调用缺失。', '27:27'],
    ], references: ['observations/codemode-audit.md', 'analysis/pi-harness-hooks-events.md#nested'],
  },
};
