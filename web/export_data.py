#!/usr/bin/env python3
"""将既有研究汇总投影为公开图表；不读原始归档，不导出证据坐标或样本正文。"""
from collections import Counter
import json
import re
from pathlib import Path

from observability import EVENT, PROGRAM, SESSION, archive_observability
from pi_events import OPERATIONS, catalog, hook_catalog


ROOT = Path(__file__).resolve().parents[1]
ANALYSIS = ROOT / 'benchmark' / 'analysis'
OUTPUT = ROOT / 'web' / 'public' / 'research.json'

PREFIX = 'harness-stats.json · context_assembly.assistant_parent_prefix_by_prior_assistant_count'
CUTS = 'harness-stats.json · context_assembly.compaction_pairs'
API = 'harness-stats.json · llm_api'
RESPONSE = 'harness-stats.json · response_processing'
TOOLS = 'harness-stats.json · tool_execution.by_recorded_tool_name'
CONTROL = 'harness-stats.json · control_flow'
EVENTS = 'event-join.json · [*].counts'

BODY_ROLES = {
    'toolResult': 'ToolResult', 'assistant': 'AssistantMessage', 'user': '用户消息',
    'compactionSummary': '压缩摘要', 'branchSummary': '分支摘要',
    'custom': '自定义消息', 'bashExecution': '纳入 Context 的 shell 记录',
}
STOP_REASONS = ('toolUse', 'stop', 'error', 'aborted', 'length')
API_NAMES = ('openai-codex-responses', 'openai-responses', 'openai-completions')
TOOL_NAMES = ('read', 'bash', 'edit', 'write', 'find', 'grep', 'ls',
              'codemode', 'tool_search', 'subagent', 'workflow', 'other')


def load(filename):
    return json.loads((ANALYSIS / filename).read_text(encoding='utf-8'))


def integer(value):
    if type(value) is not int or value < 0:
        raise ValueError('汇总中的计数、尺寸或耗时不是非负整数')
    return value


def count(buckets, key):
    # 只用于穷举的稀疏计数；漏记的时长、未测得的分位数不计为 0。
    return integer(buckets.get(key, 0))


def ranked(items):
    return sorted(items, key=lambda item: (-item[1], item[0]))


def row(label, value, detail=None, *, evidence=None):
    result = {'label': label, 'value': value}
    if detail is not None:
        result['detail'] = detail
    if evidence is not None:
        result['evidence'] = evidence
    return result


def ratio(label, numerator, denominator, measure):
    if numerator > denominator:
        raise ValueError('统计分子大于分母')
    value = 100 * numerator / denominator if denominator else None
    return row(label, value, f'{numerator:,} / {denominator:,} {measure}')


def chart(chart_id, tab, title, description, kind, unit, origin, rows, source, note):
    default = {'Session': SESSION, 'Program': PROGRAM, 'Events': EVENT, 'Events × Session': PROGRAM}[origin]
    evidence = list(dict.fromkeys(row.get('evidence', default) for row in rows)) or [default]
    return dict(id=chart_id, tab=tab, title=title, description=description, kind=kind,
                unit=unit, origin=origin, evidence=evidence, rows=rows, source=source, note=note)


def quantile_row(label, measurement, sample_unit, unit):
    n = integer(measurement['n'])
    if not n:
        return row(label, None, '没有可用样本')
    p50 = integer(measurement['p50'])
    p90 = integer(measurement['p90'])
    return row(label, p50, f'p90 {p90:,} {unit} · {n:,} {sample_unit}')


def context_charts(context):
    prefixes = context['assistant_parent_prefix_by_prior_assistant_count']
    counts, measurements = prefixes['all']['counts'], prefixes['all']['measurements']
    measured = integer(counts['measured'])
    sizes = {role: integer(measurements[f'{role}_field_json_bytes']['sum']) for role in BODY_ROLES}
    result_bytes = sizes['toolResult']
    body_bytes = integer(measurements['body_field_json_bytes']['sum'])
    if sum(sizes.values()) != body_bytes:
        raise ValueError('正文来源组成与正文总量不一致')
    repeat_bytes = integer(measurements['repeat_toolResult_field_json_bytes']['sum'])
    cuts = context['compaction_pairs']['measurements']

    depth_rows = []
    for key, label in (('0', '0'), ('1-9', '1–9'), ('10-49', '10–49'), ('50+', '≥50')):
        group = prefixes.get(key)
        if group is not None:
            measurement = group['measurements'].get('body_field_json_bytes', {'n': 0})
            depth_rows.append(quantile_row(label, measurement, '个已测锚', 'B'))

    system_anchors = count(counts, 'with_system_projection')
    system_rows = [row('可重建 system 的锚点', system_anchors, f'全部 {measured:,} 个锚点')]
    for key, label, unit in (
        ('resolved_prompt_text_bytes', '合成 system 文本', 'B'),
        ('resolved_section_skills_text_bytes', 'skills 分节文本', 'B'),
        ('resolved_tool_declarations', '当前工具声明数量', '个'),
        ('resolved_tool_declaration_json_bytes', '当前工具声明体积', 'B'),
    ):
        system_rows.append(quantile_row(f'{label} p50（{unit}）', measurements[key], '个已测锚', unit))

    return [
        chart('context-declarations', 'System 与工具声明', '归档能重建哪些 system 与工具声明？',
              '只有含 system 记录的锚点纳入以下分布。', 'table', '按行', 'Program', system_rows,
              f'{PREFIX}.all · counts.with_system_projection；measurements.resolved_*',
              '从选中记录回放声明差量；未见 skills 分节计 0，但不把缺 system 的锚点当成空提示。'
              '文本与声明体积不是线上 token，可执行工具也不等于重建声明。'),
        chart('context-repeat', '重复对比', '重复频率高，所占体积未必大',
              '三行分母不同：历史前缀数、工具结果体积、非 system 正文体积。', 'bars', '%', 'Program', [
                  ratio('含重复 ToolResult 的前缀', count(counts, 'with_repeated_toolResult'), measured, '个锚'),
                  ratio('重复项占工具结果体积', repeat_bytes, result_bytes, 'B'),
                  ratio('工具结果占非 system 正文体积', result_bytes, body_bytes, 'B'),
              ],
              f'{PREFIX}.all · counts.{{with_repeated_toolResult, measured}}；'
              'measurements.{repeat_toolResult, toolResult, body}_field_json_bytes.sum',
              '只在同一锚点重建的历史内比较：工具名、错误标志和正文都相同才算重复，首次出现不计。'
              '字节代理不是 token；重建历史不是线上请求，也不能据此估计去重收益。'),
        chart('context-sources', '来源构成', '非 system 正文来自哪里',
              f'分母为 {measured:,} 个已测锚逐锚累加的非 system 正文字节代理。',
              'composition', 'B', 'Program', [
                  row(BODY_ROLES[role], value) for role, value in ranked(sizes.items())
              ], f'{PREFIX}.all.measurements.<正文角色>_field_json_bytes.sum',
              '只计选中的归档字段，不计消息封套或 ToolResult 的 details。同一条记录可随多个锚重复计入；不含 system 或工具声明。'),
        chart('context-depth', '父链深度', '不同父链深度的正文体积',
              f'以严格祖先中的 assistant 数分组；柱为各组 p50，共 {measured:,} 个已测锚。',
              'bars', 'B', 'Program', depth_rows,
              f'{PREFIX}.<深度组>.measurements.body_field_json_bytes.{{n,p50,p90}}',
              '最近秩分位数。各组是横截面，不是同一条会话的增长曲线；未测不记为零。'),
        chart('context-compaction', '压缩前后', '同一压缩点前后的正文体积',
              '对同一个 Compaction，以其 parent 和自身分别重建历史；两根柱各显示一端的 p50。',
              'bars', 'B', 'Program', [
                  quantile_row(label, cuts.get(f'{key}_body_field_json_bytes', {'n': 0}), '对', 'B')
                  for key, label in (('before', '压缩前'), ('after', '压缩后'))
              ], f'{CUTS}.measurements.{{before,after}}_body_field_json_bytes.{{n,p50,p90}}',
              '两端 p50 之差不是配对差值的 p50。体积代理不能判定语义保留、缓存收益或摘要调用成本。'),
    ]


def api_charts(api, assistants, levels):
    groups = api['by_api']
    token_labels = {'input': '输入', 'output': '输出', 'cacheRead': '缓存读取', 'cacheWrite': '缓存写入'}
    token_totals = {key: sum(integer(g['counts'][key]) for g in groups.values()) for key in token_labels}
    reported_total = sum(integer(g['counts']['totalTokens']) for g in groups.values())
    if sum(token_totals.values()) != reported_total:
        raise ValueError('用量分项之和与自报总量不一致')

    # API 仅公开固定的适配器名；provider/model 可能是私有别名，只公开频数排名。
    api_samples = Counter()
    timed_samples = Counter()
    for key, group in groups.items():
        name = key if key in API_NAMES else '其他 API'
        api_samples[name] += integer(group['counts']['assistant_records'])
        timed_samples[name] += integer(group['duration_ms_when_present']['n'])
    models = Counter()
    for key, group in api['by_api_provider_model'].items():
        _, provider_model = key.split('/', 1)
        models[provider_model] += integer(group['counts']['assistant_records'])
    if sum(api_samples.values()) != assistants or sum(models.values()) != assistants:
        raise ValueError('API 或模型分布与助手记录数不一致')

    thinking = Counter()
    for label, n in levels.items():
        if label == '(absent)':
            label = '未记录'
        elif label not in ('off', 'minimal', 'low', 'medium', 'high', 'xhigh'):
            label = '其他记录值'
        thinking[label] += integer(n)
    if sum(thinking.values()) != assistants:
        raise ValueError('thinking level 的字段覆盖与助手记录数不一致')

    api_rows = ranked(api_samples.items())
    reasoning = sum(count(g['counts'], 'reasoning') for g in groups.values())
    reasoning_coverage = sum(count(g['counts'], 'reasoning_present') for g in groups.values())
    usage_rows = [
        row('AssistantMessage · totalTokens', reported_total, f'{assistants:,} 条响应'),
        row('其中 reasoning（已含在 output）', reasoning if reasoning_coverage else None,
            f'{reasoning_coverage:,} / {assistants:,} 条有 reasoning'),
    ]
    for label, usage in sorted(api.get('non_assistant_usage', {}).items()):
        if label not in ('compaction', 'toolResult'):
            continue
        usage_rows.append(row(f'{label} · totalTokens', integer(usage['totalTokens']),
                              f'{integer(usage["records"]):,} 条有 usage'))
    return [
        chart('api-reported-usage', '分开看报告用量', '哪些记录单独报告了模型用量？',
              '每类记录单列；reasoning 不是额外用量。', 'table', 'token', 'Session', usage_rows,
              f'{API}.by_api.*.counts.{{totalTokens,reasoning,reasoning_present}}；non_assistant_usage',
              '压缩和工具结果的报告量不计入主 assistant，也不与子 Session 的用量相加。缺 usage 不代表零成本。'),
        chart('api-tokens', 'Token 组成', 'AssistantMessage 报告的用量花在哪里？',
              f'{assistants:,} 条助手记录；分母为四项合计 {reported_total:,} token。',
              'composition', 'token', 'Session', [row(label, token_totals[key]) for key, label in token_labels.items()],
              f'{API}.by_api.*.counts.{{input,output,cacheRead,cacheWrite,totalTokens}}',
              '如有 reasoning，已计入 output；不合并压缩或工具单报用量。自报用量不是账单或请求次数。'),
        chart('api-distribution', 'API 分布', '响应记录报了哪些 api？',
              f'分母为 {assistants:,} 条助手记录，每条按一个 api 值计算。', 'composition', '条', 'Session',
              [row(label, value) for label, value in api_rows], f'{API}.by_api.*.counts.assistant_records',
              '这是响应记录分布，不是传输尝试分布；记录也可能来自请求准备阶段的失败。'),
        chart('api-models', '模型分布', '响应记录集中在哪些模型组合？',
              f'{len(models):,} 个组合；分母为 {assistants:,} 条助手记录。', 'composition', '条', 'Session', [
                  row(f'组合 {index:02d}', value)
                  for index, (_, value) in enumerate(ranked(models.items()), 1)
              ], f'{API}.by_api_provider_model.*.counts.assistant_records',
              '同一 provider / model 跨 API 合并。编号只表示本次频数排序，不公开原名，也不是稳定标识。'),
        chart('api-thinking', '思考级别', '响应自报的 thinking level',
              f'按记录值分组；分母为全部 {assistants:,} 条助手记录，缺失单列。', 'composition', '条', 'Session',
              [row(label, n) for label, n in ranked(thinking.items())], 'census.json · counts.assistant_level',
              '不使用附近的设置变更补齐缺失。此处的自报级别不表示实际推理 token 数。'),
        chart('api-coverage', '耗时覆盖', '多少响应记录有流耗时',
              '全库及各 api 分组，以本组 AssistantMessage 数为分母。', 'bars', '%', 'Session', [
                  ratio('全部', sum(timed_samples.values()), assistants, '条'),
                  *(ratio(label, timed_samples[label], n, '条') for label, n in api_rows),
              ], f'{API}.by_api.* · duration_ms_when_present.n / counts.assistant_records',
              '缺 durationMs 不当成零；缺失随时期及适配器变化。流耗时不是首 token、传输尝试或宿主端到端耗时。'),
        chart('api-latency', '已记录耗时', '有流耗时记录的 p50',
              '仅示固定 API 标签；样本是各 API 中 durationMs 有值的助手记录。', 'bars', 'ms', 'Session',
              [quantile_row(label, groups[label]['duration_ms_when_present'], '条有耗时记录', 'ms')
               for label, _ in api_rows if label in API_NAMES],
              f'{API}.by_api.<API>.duration_ms_when_present.{{n,p50,p90}}',
              '最近秩分位数。缺失有偏，个别 API 样本很少，不能据此比较服务速度。'),
    ]


def stop_counts(groups):
    counts = {reason: sum(integer(n) for n in values.values()) for reason, values in groups.items()}
    result = {reason: count(counts, reason) for reason in STOP_REASONS}
    other = sum(n for reason, n in counts.items() if reason not in STOP_REASONS)
    if other:
        result['其他'] = other
    return result


def response_charts(response, assistants):
    by_width = response['tool_call_width_by_stop_reason']
    stops = stop_counts(by_width)
    widths = Counter()
    for counts in by_width.values():
        for key, value in counts.items():
            widths[integer(int(key))] += integer(value)
    with_calls = sum(n for width, n in widths.items() if width > 0)
    blocks = response['content_blocks']
    block_counts = {kind: count(blocks, kind) for kind in ('text', 'thinking', 'toolCall', 'other')}
    return [
        chart('response-stops', '停止原因', '响应记录报了什么终态',
              f'分母为 {assistants:,} 条助手记录；每条按一个 stopReason 归组。',
              'composition', '条', 'Session', [row(label, n) for label, n in ranked(stops.items())],
              f'{RESPONSE}.tool_call_width_by_stop_reason.*.*（各停止原因内求和）',
              'stopReason 不是 HTTP 状态或活动结束信号；失败消息也可能带 ToolCall。'),
        chart('response-width', '每条响应的调用数', '一条响应发出几个 ToolCall？',
              f'只看含 ToolCall 的 {with_calls:,} 条 AssistantMessage；不计零调用的响应。',
              'composition', '条', 'Session', [row(f'{width} 个 ToolCall', n) for width, n in sorted(widths.items()) if width],
              f'{RESPONSE}.tool_call_width_by_stop_reason.*.<宽度>（跨停止原因求和）',
              '统计已记录终态的 ToolCall 块，不等于 execute 次数，也不证明批次并行。'),
        chart('response-blocks', '块构成', '助手终态保留了哪些内容块',
              f'分母为 {sum(block_counts.values()):,} 个块，不是助手记录数。',
              'composition', '块', 'Session', [row(kind, n) for kind, n in ranked(block_counts.items())],
              f'{RESPONSE}.content_blocks.{{text,thinking,toolCall,other}}',
              '一条消息可有多个块；已记录的 thinking 并非完整推理，保留文本也不代表界面实际呈现。'),
    ]


def event_counts(events):
    fields = ('starts', 'starts_with_open_span', 'covered_multicall_batches',
              'end_order_differs_from_session_results')
    return {key: sum(count(event['counts'], key) for event in events) for key in fields}


def tools_charts(groups, events, sidecars):
    if groups.keys() - set(TOOL_NAMES):
        raise ValueError('研究工具分组不在公开白名单中')
    calls, results, errors, sizes = {}, {}, {}, {}
    durations = {}
    for name in TOOL_NAMES:
        if name not in groups:
            continue
        group = groups[name]
        calls[name] = count(group['counts'], 'call_slots')
        results[name] = count(group['counts'], 'result_records')
        errors[name] = count(group['counts'], 'isError_true')
        sizes[name] = integer(group['measurements']['result_content_json_bytes']['sum']) if results[name] else 0
        durations[name] = group['measurements'].get('result_duration_ms', {'n': 0})

    # 每种工具放在同一行比较，避免在两张独立排名图之间对名字。
    total_calls = sum(calls.values())
    total_bytes = sum(sizes.values())
    comparison = []
    for name, n in ranked(calls.items()):
        frequency = ratio(name, n, total_calls, '个 ToolCall')
        volume = ratio(name, sizes[name], total_bytes, 'B')
        comparison.append({**frequency, 'secondValue': volume['value'], 'secondDetail': volume['detail']})

    overlap = events['starts_with_open_span']
    starts = events['starts']
    batches = events['covered_multicall_batches']
    differing = events['end_order_differs_from_session_results']
    return [
        dict(chart('tools-profile', '调用与体积', '哪些工具常被调用，哪些工具留下较大的结果份额？',
                   f'按同一工具名并排比较：占全库 {total_calls:,} 个顶层 ToolCall的比例，以及占 '
                   f'{sum(results.values()):,} 条 ToolResult 正文累计字节的比例。', 'paired', '%', 'Program', comparison,
                   f'{TOOLS}.* · counts.call_slots；measurements.result_content_json_bytes.sum',
                   'ToolCall 计数不是 execute 次数，也不能验证工具实现。体积是 content 字段的 JSON 字节，'
                   '每条结果只计一次；不含 details，不是随 Context 多次携带的量，也不是 token。'),
             series=['顶层 ToolCall 占比', 'ToolResult 体积占比']),
        chart('tools-duration', '工具耗时', '哪些 ToolResult 留下了执行耗时？',
              f'{sum(d["n"] for d in durations.values()):,} / {sum(results.values()):,} 条 ToolResult 有 durationMs；按工具名列已有记录的 p50。',
              'bars', 'ms', 'Session',
              [quantile_row(name, durations[name], '条有耗时记录', 'ms') for name, _ in ranked(results.items())],
              f'{TOOLS}.* · measurements.result_duration_ms.{{n,p50,p90}}；counts.result_records',
              'Pi 1.7.0 的工具 durationMs 只计 execute，可能含工具自身等待，不含前后 Hooks 或整批等待。'
              '未记录不是零，也不据此比较工具优劣。'),
        chart('tools-errors', '结果错误标记', '各工具的结果多常被标记为错误？',
              '每个工具以自己的 ToolResult 记录数为分母。', 'bars', '%', 'Session',
              [ratio(name, errors[name], results[name], '条 ToolResult') for name, _ in ranked(results.items())],
              f'{TOOLS}.*.counts · isError_true / result_records',
              '没有配上结果的 ToolCall 不算作工具错误；isError 不能证明是否进入 execute 或是否改变状态。'),
        chart('tools-event-overlap', '事件重叠', 'start 时是否已有未闭合 span',
              f'仅 {sidecars:,} 份局部 sidecar；分母为其中 {starts:,} 条 start 事件。',
              'composition', '条', 'Program', [row('已有未闭合 span', overlap if starts else None),
                                              row('无未闭合 span', starts - overlap if starts else None)],
              f'{EVENTS}.{{starts,starts_with_open_span}}（跨 sidecar 求和）',
              '重叠按事件行序推导，不能当作全库并发率、CPU 并行或提速证据。'),
        chart('tools-event-order', '完成与写入顺序', '先收到 end 的调用，结果会先写入吗？',
              f'仅 {sidecars:,} 份局部 sidecar 中，每个 ToolCall 都有有效事件配对的 {batches:,} 个多调用批次。',
              'composition', '批', 'Events × Session', [row('异序', differing if batches else None),
                                                        row('同序', batches - differing if batches else None)],
              f'{EVENTS}.{{covered_multicall_batches,end_order_differs_from_session_results}}（跨 sidecar 求和）',
              '一批计一次。对照 end 的事件行序与 Session 中写入 ToolResult 的行序，不能推断实际执行顺序或模型何时收到结果。'),
    ]


def event_coverage_chart(sidecars):
    fields = ('updates', 'with_capture_ts', 'with_parent_id', 'ends_with_duration_ms', 'ends_with_error_flag')
    cover = {key: sum(count(e['tool_event_fields'], key) for e in sidecars) for key in fields}
    ends = sum(count(e['counts'], 'ends') for e in sidecars)
    event_rows = ends + cover['updates'] + sum(count(e['counts'], 'starts') for e in sidecars)
    captured_pairs = sum(count(e['capture_start_to_end_ms'], 'n') for e in sidecars)
    return chart('tools-event-coverage', 'Events 字段覆盖', '局部 Events 能测出工具实际执行耗时吗？',
                 f'只看 {len(sidecars):,} 份第三方 sidecar；不外推全库。',
                 'table', '按行', 'Events', [
                     row('工具事件有采集时间 ts', cover['with_capture_ts'] if event_rows else None,
                         f'{event_rows:,} 行工具事件'),
                     row('end 有执行耗时 durationMs', cover['ends_with_duration_ms'] if ends else None, f'{ends:,} 行 end'),
                     row('end 有错误标志 isError', cover['ends_with_error_flag'] if ends else None, f'{ends:,} 行 end'),
                     row('工具事件有显式 parentToolCallId', cover['with_parent_id'] if event_rows else None,
                         f'{event_rows:,} 行工具事件'),
                     row('可比较记录时间的一对起止', captured_pairs if event_rows else None,
                         '同文件内唯一同名、时间差非负', evidence=PROGRAM),
                 ], 'event-join.json · [*].tool_event_fields、counts.{starts,ends}、capture_start_to_end_ms.n',
                 '采集的 start 到 end 时间差不是 execute 耗时：可能包含预检、Hooks 与等待，也不是单调时钟。'
                 '没有父 ID 不说明运行中没有嵌套调用；缺 durationMs 不当成零。')


def codemode_charts(tools, sidecars, sessions):
    cm = tools['codemode']
    groups = tools['by_recorded_tool_name']
    parent = groups.get('codemode', {})
    counts = parent.get('counts', {})
    measures = parent.get('measurements', {})
    cover = cm['counts']
    results = count(counts, 'result_records')
    if results != count(cover, 'results'):
        raise ValueError('Code Mode 专项与 ToolResult 分母不一致')
    calls = count(counts, 'call_slots')
    all_calls = sum(count(g['counts'], 'call_slots') for g in groups.values())
    files = sum(count(g, 'sessions_with_codemode_slot') for g in cm['sessions_by_system_docs_release_hint'].values())
    root = 'harness-stats.json · tool_execution.codemode'
    months = []
    for month, group in sorted(cm['by_entry_month'].items()):
        if not re.fullmatch(r'\d{4}-(?:0[1-9]|1[0-2])', month):
            raise ValueError('未知 Code Mode 月份标签')
        call_share = ratio(month, count(group, 'codemode_slots'), count(group, 'all_slots'), '个 ToolCall')
        file_share = ratio(month, count(group, 'sessions_with_codemode_slot'),
                           count(group, 'sessions_with_assistant'), '份 Session')
        months.append({**call_share, 'secondValue': file_share['value'], 'secondDetail': file_share['detail']})

    names = cm['names'].get('nested', {})
    if names.keys() - (set(TOOL_NAMES) | {'fetch_content', 'web_search', 'models.classify', 'models.generateImages'}):
        raise ValueError('未知 Code Mode 工具分组')
    nested = count(cover, 'nested_calls_list')
    size = cm['measurements'].get('nested_records_per_result', {'n': 0})
    display_size = cm['measurements'].get('details_records_per_result', {'n': 0})
    statuses = cm['statuses'].get('nested', {})
    if integer(size['n']) != nested or sum(map(integer, names.values())) != count(size, 'sum'):
        raise ValueError('Nested Calls 分组与列表覆盖不一致')
    both = count(cover, 'both_lists')
    recorded_events = sum(count(e['tool_event_fields'], 'codemode_named_rows') for e in sidecars)
    usage_records = count(counts, 'usage_present')
    content = measures.get('result_content_json_bytes', {'n': 0})
    return [
        chart('code-snapshots', '双列表与错误', '两份 Nested Calls 记录能相加吗？',
              f'全树记录 {calls:,} 个顶层 codemode ToolCall 与 {results:,} 条同名 ToolResult。两份列表记录的对象可重叠。',
              'table', '按行', 'Program', [
                  row('details.calls 描述符', count(display_size, 'sum'),
                      f'{count(cover, "details_calls_list"):,} / {results:,} 条结果有展示列表', evidence=SESSION),
                  row('nestedCalls.calls 描述符', count(size, 'sum'),
                      f'{nested:,} / {results:,} 条结果有 runtime 列表', evidence=SESSION),
                  row('两列表的 (id, name, status) 序列一致', count(cover, 'both_same_ordered_id_name_status'),
                      f'{both:,} 条结果同时有两份列表'),
                  row('runtime 列表 complete=true', count(cover, 'nested_complete_true'),
                      f'{nested:,} 条有列表：{count(cover, "nested_complete_false"):,} 条不完整，'
                      f'{count(cover, "nested_complete_unknown"):,} 条未知', evidence=SESSION),
                  row('父 ToolResult 标错', count(counts, 'isError_true'), f'{results:,} 条父结果', evidence=SESSION),
                  row('子描述符标错', count(statuses, 'error'),
                      f'{count(size, "sum"):,} 项；分布在 {count(cover, "with_nested_error"):,} 条父结果', evidence=SESSION),
                  row('有子错误，但父 ToolResult 未标错', count(cover, 'with_nested_error_and_parent_not_error'),
                      f'{count(cover, "with_nested_error"):,} 条含子错误的结果'),
                  row('局部 Events 中 toolName=codemode 的行', recorded_events if sidecars else None,
                      f'{len(sidecars):,} 份 sidecar；按 start/update/end 的行数计', evidence=EVENT),
              ], f'{root} · counts、statuses.nested、measurements.*_records_per_result；'
              f'{TOOLS}.codemode.counts；event-join.json · [*].tool_event_fields.codemode_named_rows',
              '顶层 ToolCall 与 ToolResult 按各自记录计数，不用计数相等断定逐条配对。'
              '同一个父结果内只比较双列表的 (id, name, status)，不比较参数或耗时。'
              'complete=false 可由参数省略或未完成等触发；无列表不能当零调用。没有上述 Event 行不表示未执行。'),
        dict(chart('code-months', '顶层调用按月', '哪些归档月份出现了 Code Mode？',
                   f'全树 {calls:,} / {all_calls:,} 个顶层 ToolCall；{files:,} / {sessions:,} 份 Session 含该调用。',
                   'paired', '%', 'Session', months, f'{root}.by_entry_month、sessions_by_system_docs_release_hint；'
                   f'{TOOLS}.*.counts.call_slots；harness-stats.json · scope.v3_sessions',
                   '按 assistant 条目时间分月：两列分别以当月顶层 ToolCall 和当月有 assistant 的文件为分母。'
                   '无分母显示未测；同一文件可跨月，不累加月文件数，不推断版本或启用率。'),
             series=['Code Mode 占顶层 ToolCall', '含 Code Mode 的 Session']),
        chart('code-nested-tools', '子调用构成', 'runtime 记录中有哪些 Nested Calls？',
              '仅按 nestedCalls.calls 的描述符分组，不加入展示列表或顶层 ToolCall。',
              'composition', '项', 'Session', [row(label, n) for label, n in ranked(names.items())],
              f'{root} · names.nested；measurements.nested_records_per_result',
              '计的是有界描述符，不是脚本全部行为或实际 execute 次数。仅含 runtime 列表的父结果入分母。'),
        chart('code-timing', '父子计时', '父 execute 与子调用分别计了多久？',
              '两个时钟边界不同：父结果计 execute；子描述符计 recorder start 到 finish。',
              'table', '按行', 'Session', [
                  quantile_row('父 ToolResult · p50（ms）', measures.get('result_duration_ms', {'n': 0}), '条结果有耗时', 'ms'),
                  quantile_row('子描述符 · p50（ms）', cm['measurements'].get('nested_duration_ms', {'n': 0}), '项有耗时', 'ms'),
                  quantile_row('每条结果的子描述符 · p50（项）', size, '条结果有 runtime 列表', '项'),
              ], f'{root}.measurements.{{nested_duration_ms,nested_records_per_result}}；{TOOLS}.codemode.measurements.result_duration_ms',
              '子计时可含排队及 Hooks，不能补作父计时；也不能用两者的差或和反推并行度或用户等待。'),
        chart('code-output', '外层内容与用量', '脚本最终留下了多大的 ToolResult？',
              '只度量最终父 content；不是子工具原始输出总量。',
              'table', '按行', 'Program', [
                  row('父 content 合计（B）', count(content, 'sum') if content['n'] else None,
                      f'{integer(content["n"]):,} 条有内容度量'),
                  quantile_row('父 content p50（B）', content, '条父结果', 'B'),
                  row('其中图像 data 字符串（B）', count(cover, 'image_data_bytes'),
                      f'{count(cover, "results_with_image"):,} 条结果含 {count(cover, "image_blocks"):,} 个 image 块'),
                  row('含 details.fullOutputPath 的结果', count(cover, 'full_output_path_present'), f'{results:,} 条父结果', evidence=SESSION),
                  row('父 ToolResult 报告 totalTokens', integer(counts['usage_totalTokens']) if usage_records else None,
                      f'{usage_records:,} / {results:,} 条有 usage', evidence=SESSION),
              ], f'{root}.counts；{TOOLS}.codemode · measurements.result_content_json_bytes、counts.usage_*',
              '紧凑 JSON UTF-8，不含 details、完整输出文件或消息封套。图像 data 已在内容体积内。'
              'fullOutputPath 是溢出文件的字段信号，不等同于 details.truncation.truncated。'
              'usage 缺失是未知，不是零用量；体积也不是节省的 token。'),
    ]


def transition_count(group):
    return sum(integer(n) for n in group.values())


def control_charts(control, sessions, assistants):
    transitions = control['assistant_transitions_by_user_presence']
    without_user = transitions['without_user']
    edges = Counter()
    for key, n in without_user.items():
        before, after = key.split(' → ')
        before = before if before in STOP_REASONS else '其他'
        after = after if after in STOP_REASONS else '其他'
        edges[f'{before} → {after}'] += integer(n)
    return [
        chart('control-tail', '尾部 stop', '两种口径下，尾部有多少 stop',
              '两根柱都以 Session 文件数为分母，但各自用不同规则选末条记录。', 'bars', '%', 'Program', [
                  {**ratio('物理末条 · Session', count(control['physical_last_entry'], 'assistant/stop'), sessions, '份'),
                   'evidence': SESSION},
                  ratio('末链最后对话 · Program',
                        count(control['last_dialogue_role_on_last_appended_path'], 'assistant/stop'), sessions, '份'),
              ], f'{CONTROL}.{{physical_last_entry,last_dialogue_role_on_last_appended_path}}[assistant/stop]；'
              'harness-stats.json · scope.v3_sessions',
              '第一柱直接读物理末条；第二柱从末追加节点沿父链找最近的 user、assistant 或 toolResult。都不是活动成功率。'),
        chart('control-transitions', '父链续转', '当前响应与前驱之间有归档 user 吗',
              f'分母为 {assistants:,} 条助手记录：按是否有最近祖先助手、两者之间是否有 user 归组。',
              'composition', '条', 'Program', [
                  row(label, transition_count(transitions[key])) for key, label in (
                      ('without_user', '有前驱，中间无 user'), ('with_user', '有前驱，中间有 user'),
                      ('no_prior_assistant', '无前驱 assistant'),
                  )
              ], f'{CONTROL}.assistant_transitions_by_user_presence.{{without_user,with_user,no_prior_assistant}}.*',
              '只看父链，不看文件中相邻的行。前驱在多个分支上可有后继；没有 user 不能判定自动续行或同一次 Run。'),
        chart('control-edges', '无 user 转移', '没有归档 user，响应的 stopReason 如何变化？',
              f'分母为 {sum(edges.values()):,} 条有前驱、且中间无归档 user 的助手记录。',
              'composition', '条', 'Program', [row(label, n) for label, n in ranked(edges.items())],
              f'{CONTROL}.assistant_transitions_by_user_presence.without_user.<前驱 → 当前 stopReason>',
              '箭头连接父链上的最近两个响应，不是事件时序；看不见重试、队列投递和活动结束边界。'),
    ]


def issue_facts(stats, census, events):
    cuts = stats['context_assembly']['compaction_pairs']['counts']
    census_counts = census['counts']
    return {
        # 压缩问题：已测配对和全部压缩记录是两个分母。原文位置不是语义保留率。
        'compactionPairs': count(cuts, 'measured_pairs'),
        'compactionDecreased': count(cuts, 'body_size_decreased'),
        'compactions': integer(cuts['records']),
        'compactionLatestUserBeforeCut': count(census_counts['latest_user_at_compaction'], 'before_cut'),
        # 恢复问题：Session 的失败、零用量和编辑，与 Program 的父链转移分开计。
        'failedAssistants': sum(count(census_counts['stop_reason'], key) for key in ('error', 'aborted')),
        'zeroTokenFailedAssistants': sum(
            count(census_counts['zero_total_by_stop_reason'], key) for key in ('error', 'aborted')
        ),
        'omittedErrorEdits': count(census_counts['edit_target'], 'omit/assistant/error'),
        # 批次问题：只有 sidecar 小样本，以及其和 Session 的关联。
        'eventCoveredMulticallBatches': events['covered_multicall_batches'],
        'eventOrderDiffers': events['end_order_differs_from_session_results'],
    }


def main():
    stats = load('harness-stats.json')
    census = load('census.json')
    event_join = load('event-join.json')
    if stats['schema_version'] != 1:
        raise ValueError('未支持的研究汇总版本')
    sessions = integer(stats['scope']['v3_sessions'])
    assistants = integer(census['counts']['role']['assistant'])
    sidecars = len(event_join)
    events = event_counts(event_join)
    tools = stats['tool_execution']
    figures = [
        *context_charts(stats['context_assembly']),
        *api_charts(stats['llm_api'], assistants, census['counts']['assistant_level']),
        *response_charts(stats['response_processing'], assistants),
        *tools_charts(tools['by_recorded_tool_name'], events, sidecars),
        event_coverage_chart(event_join),
        *control_charts(stats['control_flow'], sessions, assistants),
        *codemode_charts(tools, event_join, sessions),
    ]
    charts = {}
    for figure in figures:
        chart_id = figure.pop('id')
        if chart_id in charts:
            raise ValueError(f'重复的图表 ID：{chart_id}')
        charts[chart_id] = figure
    observations = archive_observability(stats, census, event_join, load('tool-stats.json'))
    event_catalog = catalog()
    hooks = hook_catalog()
    for layer, definitions in event_catalog.items():
        for name, definition in definitions.items():
            observations['entities'][f'event:{layer}/{name}'] = definition.pop('metrics')
    observations['entities'].update((f'hook:{key}', []) for key in hooks)
    research = {
        'scope': dict(sessions=sessions, assistants=assistants, sidecars=sidecars),
        'observability': observations,
        'events': event_catalog,
        'hooks': hooks,
        'operations': {key: dict(title=title, text=text, gap=gap, events=events)
                       for key, (title, text, gap, events) in OPERATIONS.items()},
        'charts': charts,
        'facts': issue_facts(stats, census, events),
    }
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(research, ensure_ascii=False, allow_nan=False, indent=2) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
