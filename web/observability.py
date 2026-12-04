"""把已经复核过的归档汇总映射到 Explorer 节点；不读取或重放原始 Session。"""

SESSION = 'Session Observed'
EVENT = 'Event Observed'
PROGRAM = 'Program Reconstructed'
UNOBSERVED = 'Unobserved'

CENSUS = 'census.json · counts'
PREFIX = 'harness-stats.json · context_assembly.assistant_parent_prefix_by_prior_assistant_count.all'
CUTS = 'harness-stats.json · context_assembly.compaction_pairs'
CONTROL = 'harness-stats.json · control_flow.assistant_transitions_by_user_presence'
TOOLS = 'harness-stats.json · tool_execution'
PAIRING = 'tool-stats.json · v3'
CAPTURE = 'event-join.json · [*]'


def archive_observability(stats, census, event_join, tool_study):
    counts = census['counts']
    sessions = stats['scope']['v3_sessions']
    roles = counts['role']
    assistants = roles['assistant']
    results = roles['toolResult']
    entry_types = counts['entry_type']
    entries = sum(entry_types.values())
    sidecars = len(event_join)
    metrics = {}

    def add(key, label, value, unit, denominator, population, evidence, source, derivation, limitation, *,
            coverage='v3 Session 全库 · 全树物理记录', ratio=False):
        if ratio and not denominator:
            value = None
        metrics[key] = dict(label=label, value=value, unit=unit, denominator=dict(value=denominator, unit=population),
                            coverage=coverage, evidence=evidence if value is not None else UNOBSERVED,
                            source=source, derivation=derivation, limitation=limitation, ratio=ratio)

    def direct(key, label, value, unit, denominator, population, fields, limitation, *, ratio=False):
        add(key, label, value, unit, denominator, population, SESSION, f'{CENSUS}.{fields}',
            '同一物理条目只计一次；Session 覆盖按文件去重。', limitation, ratio=ratio)

    for role, label in (('assistant', 'AssistantMessage'), ('user', '归档 user 消息'),
                        ('system', 'system 消息'), ('toolResult', 'ToolResult'), ('bashExecution', 'shell 记录')):
        direct(role, label, roles.get(role, 0), '条', entry_types['message'], '条 message entry',
               f'role.{role}；entry_type.message', '角色只描述归档，不是运行时事件次数或原始输入次数。')
    for role, label in (('assistant', '含 assistant 的 Session'), ('bashExecution', '含 shell 记录的 Session')):
        direct(f'{role}-coverage', label, counts['sessions_with_role'].get(role, 0), '份', sessions, '份 v3 Session',
               f'sessions_with_role.{role}；integrity.session_files', '覆盖以存在对应归档角色为准。', ratio=True)
    direct('sessions', 'v3 Session', sessions, '份', sessions, '份已解析 v3 Session', 'integrity.session_files',
           '这不是启动或加载次数；不含内存或未保存会话。')
    direct('entries', '非头部条目', entries, '条', sessions, '份 v3 Session', 'entry_type.*；integrity.session_files',
           '全树物理条目，含兄弟分支；不是当前投影中的消息数。')
    known_types = ('branch_summary', 'compaction', 'context_edit', 'custom', 'custom_message', 'label',
                   'message', 'model_change', 'session_info', 'thinking_level_change')
    observed_types = {kind: entry_types.get(kind, 0) for kind in known_types}
    other_entries = entries - sum(observed_types.values())
    if other_entries:
        observed_types['other'] = other_entries
    for key, value in observed_types.items():
        direct(f'entry-{key}', f'{key} 条目', value, '条', entries, '条非头部条目', 'entry_type',
               '条目类型不是产生该条目的调用次数或 runtime Event。', ratio=True)
    for kind in ('compaction', 'session_info'):
        direct(f'{kind}-coverage', f'含 {kind} 的 Session', counts['sessions_with_entry_type'].get(kind, 0),
               '份', sessions, '份 v3 Session', f'sessions_with_entry_type.{kind}；integrity.session_files',
               '只统计具有对应持久化条目的文件。', ratio=True)
    direct('parent-link', '含 parentSession 的文件', counts['link_candidates'].get('header_total', 0), '份', sessions,
           '份 v3 Session', 'link_candidates.header_total；integrity.session_files',
           '是父文件指针，不归因为某次 fork；导入、分支复制及来源缺失不能按它区分。', ratio=True)
    add('branched', '归档存在多子节点', counts['tree'].get('sessions_with_multiple_children_including_virtual_root', 0),
        '份', sessions, '份 v3 Session', PROGRAM, f'{CENSUS}.tree.sessions_with_multiple_children_including_virtual_root',
        '在每份文件按 parentId 统计子节点，包含虚根；任一父节点有多个子节点即计该文件一次。',
        '不是成功导航次数；只移动内存叶可完全不留下条目。', ratio=True)
    direct('assistant-fail', 'error / aborted 响应', sum(counts['stop_reason'].get(k, 0) for k in ('error', 'aborted')),
           '条', assistants, '条 AssistantMessage', 'stop_reason.{error,aborted}；role.assistant',
           '可能在发送前失败；不等于请求失败率或活动失败率。', ratio=True)
    direct('thinking', '响应报告 thinkingLevel', counts['assistant'].get('thinkingLevel_present', 0), '条', assistants,
           '条 AssistantMessage', 'assistant.thinkingLevel_present；role.assistant',
           '响应字段不是设置事件，缺字段不是 off。', ratio=True)
    direct('assistant-timing', '有流耗时字段的响应', counts['assistant'].get('durationMs_present', 0), '条', assistants,
           '条 AssistantMessage', 'assistant.durationMs_present；role.assistant',
           '自报 durationMs；不是传输尝试或用户等待，缺失不补零。', ratio=True)
    direct('omissions', '省略失败 assistant 的编辑', counts['edit_target'].get('omit/assistant/error', 0), '条',
           entry_types.get('context_edit', 0), '条 context_edit', 'edit_target[omit/assistant/error]；entry_type.context_edit',
           'edit 是持久化结果，不证明触发原因、重试安排或重试成功。', ratio=True)

    prefix = stats['context_assembly']['assistant_parent_prefix_by_prior_assistant_count']['all']
    measured = prefix['counts']['measured']
    projection = '以 assistant 条目为锚，沿严格祖先按编辑和压缩规则重建，每锚一次；同一历史条目可跨锚重复。'
    proxy = '归档投影，不是 provider 实收内容、token 或可节省的线上开销。'
    for key, label, field, base, population in (
        ('prefixes', '已重建归档前缀', 'measured', assistants, '条 AssistantMessage'),
        ('system-prefixes', '可重建 system 的前缀', 'with_system_projection', measured, '个已重建锚'),
        ('repeated-prefixes', '含重复回执的前缀', 'with_repeated_toolResult', measured, '个已重建锚'),
    ):
        method = projection
        if field == 'with_repeated_toolResult':
            method += ' 同一前缀内同工具名、错误标志与正文的后件计为重复。'
        add(key, label, prefix['counts'].get(field, 0), '个', base, population, PROGRAM,
            f'{PREFIX}.counts.{field}；counts.measured', method, proxy, ratio=True)
    sizes = prefix['measurements']
    for field, label, unit in (('body_records', '每前缀正文条数 p50', '条'),
                               ('body_field_json_bytes', '每前缀非 system 正文 p50', 'B')):
        summary = sizes[field]
        add(f'prefix-{field}', label, summary.get('p50'), unit, summary['n'], '个已重建锚', PROGRAM,
            f'{PREFIX}.measurements.{field}', f'{projection} 各锚分别统计，再取最近秩 p50。', proxy)
    for key, label, a, b in (
        ('repeated-bytes', '重复后件占回执正文', 'repeat_toolResult', 'toolResult'),
        ('tool-body-share', '回执占非 system 正文', 'toolResult', 'body'),
    ):
        n, d = (sizes[f'{field}_field_json_bytes']['sum'] for field in (a, b))
        add(key, label, 100 * n / d if d else None, '%', d, 'B（归档正文代理）', PROGRAM,
            f'{PREFIX}.measurements.{{{a},{b}}}_field_json_bytes.sum',
            f'{projection} 分子为 {n:,} B；前缀内以工具名、错误标志与正文识别重复，仅计后件。', proxy)
    cuts = stats['context_assembly']['compaction_pairs']
    paired = cuts['counts'].get('measured_pairs', 0)
    measure = cuts['measurements'].get('after_minus_before_body_field_json_bytes', {'n': 0})
    compaction_rule = '每个 compaction 条目一次，分别以 parent 与自身为叶重建，比较非 system 正文 UTF-8 字节代理。'
    add('cut-decrease', '正文代理缩小', cuts['counts'].get('body_size_decreased', 0) if paired else None,
        '对', paired, '对可比较压缩点', PROGRAM, f'{CUTS}.counts.{{body_size_decreased,measured_pairs}}',
        compaction_rule, '切点不可验证的样本不比较；不是压缩成功率或语义保留率。', ratio=True)
    add('cut-delta', '配对差值 p50', measure.get('p50'), 'B', measure['n'], '对可比较压缩点', PROGRAM,
        f'{CUTS}.measurements.after_minus_before_body_field_json_bytes',
        f'{compaction_rule} 对逐对「压缩后 − 压缩前」取最近秩 p50。', proxy)

    groups = stats['tool_execution']['by_recorded_tool_name']
    shots = sum(group['counts'].get('call_slots', 0) for group in groups.values())
    failed = sum(group['counts'].get('isError_true', 0) for group in groups.values())
    unflagged = sum(group['counts'].get('isError_false', 0) for group in groups.values())
    flagged = failed + unflagged
    timed = sum(group['measurements'].get('result_duration_ms', {}).get('n', 0) for group in groups.values())
    add('tool-slots', '模型 ToolCall 槽', shots, '个', assistants, '条 AssistantMessage', SESSION,
        f'{TOOLS}.by_recorded_tool_name.*.counts.call_slots', '按 assistant 物理条目内的内容块槽位计，每槽一次。',
        '模型提出的调用，不等于进入执行器，也不计脚本内子调用。')
    add('tool-errors', '回执标错', failed, '条', flagged, '条含布尔 isError 的 ToolResult', SESSION,
        f'{TOOLS}.by_recorded_tool_name.*.counts.isError_{{true,false}}', '按结果条目计一次，未知标记不进分母。',
        '最终归档标签可被扩展改变，也可来自预检失败或合成结果；不是执行器失败率。', ratio=True)
    add('tool-ok', '回执报告 isError=false', unflagged, '条', flagged, '条含布尔 isError 的 ToolResult', SESSION,
        f'{TOOLS}.by_recorded_tool_name.*.counts.isError_{{true,false}}', '按结果条目计一次，未知标记不进分母。',
        '未标错不表示执行成功、执行了工具或完成了用户目标。', ratio=True)
    add('tool-timing', '有计时字段的回执', timed, '条', results, '条 ToolResult', SESSION,
        f'{TOOLS}.by_recorded_tool_name.*.measurements.result_duration_ms.n', '按结果条目计一次，缺失不补零。',
        '不是排队、前置 Hook 或用户等待；分工具的时长分布见图表。', ratio=True)
    layout_counts = [group['counts'] for group in tool_study['v3'].values()]
    add('paired-tools', '有同祖先槽位配对的回执', sum(group.get('result_paired', 0) for group in layout_counts),
        '条', sum(group.get('result_messages', 0) for group in layout_counts), '条 v3 ToolResult', PROGRAM,
        f'{PAIRING}.*.counts.{{result_paired,result_messages}}', '每条回执沿父链匹配完整 Call ID；只接受恰好一个祖先且工具名相同；合计互斥布局。',
        '归档关联而非成功执行证据；兄弟分支的回执不能给另一支补配。', ratio=True)
    add('slot-results', '可配到回执的模型槽', sum(group.get('calls_with_named_result', 0) for group in layout_counts),
        '个', sum(group.get('calls', 0) for group in layout_counts), '个模型 ToolCall 槽', PROGRAM,
        f'{PAIRING}.*.counts.{{calls_with_named_result,calls}}',
        '沿用同祖先回执配对；每个模型槽有至少一个可配的后代回执即计一次；合计互斥布局。',
        '无回执可能是截断、跳过或工具尚未结算，不作为工具错误。', ratio=True)
    top = tool_study['v3']['top_level']
    repeat = top['repeat']
    add('changed-repeat', '同参可比后件结果不同', repeat.get('exact_result_different', 0), '个',
        repeat.get('comparable_exact', 0), '个同参可比后件', PROGRAM,
        f'{PAIRING}.top_level.repeat.{{exact_result_different,comparable_exact}}',
        '每个后件找最近同名、规范化同参的祖先槽；先前回执必须已在当前父链出现且唯一，当前槽也须有唯一可配回执；比较 isError + content 的规范化 JSON，不含 details。',
        '分母是后件，不是 Session；结果变化不证明数据失效、重试、因果或应去重。',
        coverage=f"{top['counts'].get('files', 0):,} 份顶层布局 v3 Session · 不含嵌套布局", ratio=True)
    code = stats['tool_execution']['codemode']['counts']
    add('nested-lists', '带 nestedCalls 列表的父回执', code.get('nested_calls_list', 0), '条',
        code.get('results', 0), '条 codemode ToolResult', SESSION, f'{TOOLS}.codemode.counts',
        '按父 ToolResult 计一次，不与 details.calls 相加。', '列表有界；缺项或 complete=false 都不代表某个子调用未执行。', ratio=True)

    for label, kind, count_key in (
        ('side-start', 'sidecar start 行', 'tool_execution_start'),
        ('side-end', 'sidecar end 行', 'tool_execution_end'),
        ('side-message', 'sidecar message_end 行', 'message_end'),
    ):
        add(label, kind, counts['sidecar'].get(count_key, 0) if sidecars else None, '行', sidecars,
            '份局部 sidecar', EVENT, f'{CENSUS}.sidecar.{count_key}', '按源文件物理行计，不按消息或 Call ID 合并。',
            '第三方选录的同名事件，缺少可核对的 API 层和全量采集证明；不是 Extension / SDK 精确触发次数。',
            coverage='第三方子进程 sidecar · 只对文件内已记录行有效')
    starts = sum(item['counts'].get('starts', 0) for item in event_join)
    joined = sum(item['counts'].get('completed_spans_joined_to_session', 0) for item in event_join)
    covered_sessions = len({session for item in event_join for session in item['matched_sessions']})
    add('side-joined', '与 Session 配对的侧录 span', joined if starts else None, '对', starts, '条侧录 start', PROGRAM,
        f'{CAPTURE}.counts.completed_spans_joined_to_session',
        '逐文件按完整 Call ID 配对 start/end，校验同一祖先槽位与回执、工具名及错误标志。',
        '配对的是通知跨度，不证明进入 execute。', coverage='仅局部 sidecar', ratio=True)
    add('side-coverage', '有工具侧录配对的 Session', covered_sessions if sidecars else None, '份', sessions,
        '份 v3 Session', PROGRAM, f'{CAPTURE}.matched_sessions', '跨 sidecar 按匹配的 Session ID 去重。',
        '不是随机抽样，不能外推至无 sidecar 的会话。', coverage='侧录关联至 v3 Session 全库', ratio=True)
    add('overlapping-starts', '已有未闭合 span 时的 start', sum(item['counts'].get('starts_with_open_span', 0) for item in event_join)
        if starts else None, '条', starts, '条已采 start', PROGRAM, f'{CAPTURE}.counts.{{starts,starts_with_open_span}}',
        '逐文件按事件行序，以完整 Call ID 维护 open 集合，计当时已有 open 项的 start。',
        '不是 CPU 并行率、执行器重叠时间或全库并发率。', coverage='第三方 sidecar · 已采的工具起止子集', ratio=True)
    without_user = sum(stats['control_flow']['assistant_transitions_by_user_presence']['without_user'].values())
    add('ancestor-neighbors', '有前驱且中间无归档 user', without_user, '条', assistants, '条 AssistantMessage', PROGRAM,
        f'{CONTROL}.without_user.*', '每个当前响应沿 parentId 找最近祖先 assistant，并检查中间 user 记录；每个当前响应最多一次。',
        '不是 continuation 次数、自动重试、同一次 Run 或 Turn 的证明。', ratio=True)

    entities = {
        'pipeline:context': ['prefix-body_field_json_bytes', 'prefixes', 'repeated-prefixes', 'tool-body-share'],
        'pipeline:model': ['assistant', 'assistant-coverage', 'assistant-fail'],
        'pipeline:tools': ['tool-slots', 'slot-results', 'tool-errors'],
        'pipeline:control': ['ancestor-neighbors', 'assistant-fail', 'omissions'],
        'pipeline:session': ['sessions', 'entries', 'branched'],
        'branch:tool-bypass': ['assistant-fail'],
        'branch:continue': ['ancestor-neighbors'],
        'branch:idle': [],
        'core:context/input': ['user'],
        'core:context/loadout': ['system-prefixes', 'system'],
        'core:context/projection': ['prefixes', 'prefix-body_records', 'prefix-body_field_json_bytes',
                                    'repeated-prefixes', 'repeated-bytes', 'tool-body-share'],
        'core:context/transform': [],
        'core:model/invocation': ['assistant', 'thinking', 'entry-model_change'],
        'core:model/transport': ['assistant-timing'],
        'core:model/stream': [],
        'core:model/commit': ['assistant', 'assistant-fail', 'tool-slots'],
        'core:tools/dispatch': ['tool-slots', 'side-start'],
        'core:tools/execute': ['tool-timing', 'overlapping-starts'],
        'core:tools/codemode': ['nested-lists'],
        'core:tools/results': ['toolResult', 'tool-errors', 'tool-ok', 'paired-tools', 'slot-results', 'changed-repeat',
                               'side-end', 'side-joined', 'side-coverage'],
        'core:control/turn': [],
        'core:control/run': ['ancestor-neighbors'],
        'core:control/recovery': ['omissions', 'entry-compaction', 'cut-decrease', 'cut-delta'],
        'core:control/settle': [],
        'core:control/session': ['entries', *[f'entry-{kind}' for kind in observed_types]],
        'operation:open': ['sessions'],
        'operation:switch': [],
        'operation:fork': ['parent-link'],
        'operation:tree': ['branched'],
        'operation:compact': ['entry-compaction', 'compaction-coverage', 'cut-decrease', 'cut-delta'],
        'operation:rename': ['entry-session_info', 'session_info-coverage'],
        'operation:shutdown': [],
    }
    return dict(scope=dict(fingerprint=census['jsonl_content_fingerprint_sha256'],
                           entryDates=census['nonheader_timestamp_range']), metrics=metrics, entities=entities)
