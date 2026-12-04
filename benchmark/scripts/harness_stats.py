#!/usr/bin/env python3
"""按 Pi 1.7.0 的 Harness 环节统计 v3 归档；不重放 Session，不输出载荷。"""
import argparse
from collections import Counter, defaultdict
import json
import re
from math import fsum
from pathlib import Path

from session_census import TOKENS, distribution, rows
from tool_study import EID, SAFE_TOOLS, SID, fp, safe

BODY_ROLES = ('user', 'assistant', 'toolResult', 'custom', 'bashExecution',
              'compactionSummary', 'branchSummary')
EDITABLE = {'user', 'assistant', 'toolResult', 'custom'}
TOOL_NAMES = SAFE_TOOLS | {'codemode', 'tool_search'}
BLOCK_TYPES = {'text', 'thinking', 'toolCall'}
SYSTEM_SECTIONS = {'preamble', 'tools', 'rules', 'cwd', 'docs', 'skills', 'project_context', 'addendum'}


# 只取 system.docs 中安装路径的版本片段；它是文档来源线索，不是运行时版本。
DOCS_RELEASE = re.compile(r'/install/releases/(\d+\.\d+\.\d+)/node_modules/@earendil-works/pi-coding-agent/')
NESTED_NAMES = TOOL_NAMES | {'fetch_content', 'web_search', 'models.classify', 'models.generateImages'}


def field_bytes(value):
    return len(json.dumps(value, sort_keys=True, ensure_ascii=False,
                          separators=(',', ':')).encode('utf-8'))


def text_bytes(value):
    return len(value.encode('utf-8'))


def coordinate(sid, line, eid):
    return {'session': safe(sid, SID), 'line': line, 'entry': safe(eid, EID)}


def role(entry):
    return entry['message']['role'] if entry['type'] == 'message' else entry['type']


def ancestors(index, leaf):
    path = []
    while leaf is not None:
        e = index[leaf]
        path.append(e)
        leaf = e['parentId']
    return path[::-1]


def project_entries(path):
    """返回 (来源, 生效的 edit)；切点不在祖先内时不发布体积代理。"""
    cut = next((i for i in range(len(path) - 1, -1, -1) if path[i]['type'] == 'compaction'), None)
    if cut is not None:
        compaction = path[cut]
        first = compaction.get('firstKeptEntryId')
        start = next((i for i, e in enumerate(path[:cut + 1]) if e['id'] == first), None)
        if start is None:
            return None
        path = [compaction] + [e for e in path[start:cut] if role(e) != 'system'] + path[cut + 1:]
    edits = {e['targetId']: e for e in path if e['type'] == 'context_edit'}
    return [(e, edits.get(e['id'])) for i, e in enumerate(path)
            if e['type'] != 'compaction' or i == 0]


def system_delta(message):
    content = message.get('content') or ''
    if not isinstance(content, str):
        content = '\n'.join(b['text'] for b in content if b['type'] == 'text')
    sections = {name: None if text is None else text_bytes(text)
                for name, text in (message.get('sections') or {}).items()}
    removed = [tool['name'] for tool in message.get('toolsRemoved', [])]
    added = {tool['name']: field_bytes(tool) for tool in message.get('toolsAdded', [])}
    return text_bytes(content), sections, removed, added


class ContextProfile:
    """量选中的归档字段；不复刻 provider 序列化。缓存尺寸和指纹，不重复编解码历史正文。"""

    def __init__(self):
        self.bodies = {}
        self.systems = {}

    def body(self, entry, edit, kind):
        message = entry.get('message', entry)
        if kind == 'bashExecution':
            if message.get('excludeFromContext'):
                return None
            content = {key: message[key] for key in ('command', 'output')}
        elif kind in ('compaction', 'branch_summary'):
            content = entry['summary']
            if kind == 'branch_summary' and not content:
                return None
            kind = 'compactionSummary' if kind == 'compaction' else 'branchSummary'
        elif (entry['type'] == 'message' and kind in EDITABLE) or kind == 'custom_message':
            kind = 'custom' if kind == 'custom_message' else kind
            content = [] if message.get('content') is None else message['content']
            if edit is not None:
                if edit['replacement'] is None:
                    return None
                content = edit['replacement']['content']
                if kind in ('assistant', 'toolResult') and isinstance(content, str):
                    content = [{'type': 'text', 'text': content}]
        else:
            return None
        same = fp([message['toolName'], message['isError'], content]) if kind == 'toolResult' else None
        image_bytes = 0
        if isinstance(content, list):
            image_bytes = sum(text_bytes(b['data']) for b in content if b['type'] == 'image')
        return kind, field_bytes(content), same, image_bytes

    def measure(self, path):
        selected = project_entries(path)
        if selected is None:
            return None, None
        metrics = Counter()
        sections, tools, seen = {}, {}, {}
        system_content = []
        repeat_example = None
        for e, edit in selected:
            eid, kind = e['id'], role(e)
            system = None
            if kind == 'system':
                system = e['message']
            elif kind == 'compaction':
                system = e.get('systemMessage')
            if system is not None:
                if eid not in self.systems:
                    self.systems[eid] = system_delta(system)
                size, patch, removed, added = self.systems[eid]
                metrics['system_records'] += 1
                if size:
                    system_content.append(size)
                for name, size in patch.items():
                    if size is None:
                        sections.pop(name, None)
                    else:
                        sections[name] = size
                for name in removed:
                    tools.pop(name, None)
                tools.update(added)
            key = eid, edit['id'] if edit else None
            if key not in self.bodies:
                self.bodies[key] = self.body(e, edit, kind)
            material = self.bodies[key]
            if material is None:
                continue
            kind, size, same, image_bytes = material
            metrics[f'{kind}_records'] += 1
            metrics[f'{kind}_field_json_bytes'] += size
            metrics['body_records'] += 1
            metrics['body_field_json_bytes'] += size
            metrics['image_data_bytes_in_body'] += image_bytes
            if same is not None:
                first = seen.setdefault(same, eid)
                if first != eid:
                    metrics['repeat_toolResult_records'] += 1
                    metrics['repeat_toolResult_field_json_bytes'] += size
                    if repeat_example is None or size > repeat_example[0]:
                        repeat_example = size, first, eid
        prompt_parts = system_content + [size for size in sections.values() if size]
        if metrics['system_records']:
            metrics['resolved_prompt_text_bytes'] = sum(prompt_parts) + 2 * max(0, len(prompt_parts) - 1)
            metrics['resolved_tool_declarations'] = len(tools)
            metrics['resolved_tool_declaration_json_bytes'] = sum(tools.values())
            for name, size in sections.items():
                bucket = name if name in SYSTEM_SECTIONS else 'other'
                metrics[f'resolved_section_{bucket}_text_bytes'] += size
        return metrics, repeat_example


def add_samples(samples, values, keys):
    for key in keys:
        samples[key].append(values[key])


def summaries(samples):
    return {key: {**distribution(values), 'sum': sum(values)} for key, values in samples.items()}


def depth_bucket(n):
    if not n:
        return '0'
    if n < 10:
        return '1-9'
    if n < 50:
        return '10-49'
    return '50+'


def observe_prefix(groups, depth, metrics):
    for group in ('all', depth_bucket(depth)):
        counts, samples = groups[group]
        counts['assistant_anchors'] += 1
        if metrics is None:
            counts['unresolved_cut'] += 1
            continue
        counts['measured'] += 1
        counts['with_repeated_toolResult'] += bool(metrics['repeat_toolResult_records'])
        counts['with_image_data'] += bool(metrics['image_data_bytes_in_body'])
        add_samples(samples, metrics, ('body_records', 'body_field_json_bytes', 'image_data_bytes_in_body',
                    'repeat_toolResult_records', 'repeat_toolResult_field_json_bytes'))
        for kind in BODY_ROLES:
            counts[f'with_{kind}'] += bool(metrics[f'{kind}_records'])
            add_samples(samples, metrics, (f'{kind}_records', f'{kind}_field_json_bytes'))
        counts['with_system_projection'] += bool(metrics['system_records'])
        if metrics['system_records']:
            add_samples(samples, metrics, ('system_records', 'resolved_prompt_text_bytes',
                        'resolved_tool_declarations', 'resolved_tool_declaration_json_bytes'))
            add_samples(samples, metrics, (f'resolved_section_{name}_text_bytes'
                        for name in sorted(SYSTEM_SECTIONS | {'other'})))


def observe_usage(groups, key, message):
    counts, samples = groups[key]
    usage = message['usage']
    counts['assistant_records'] += 1
    counts['stop_' + message['stopReason']] += 1
    counts['zero_total'] += usage['totalTokens'] == 0
    for field in TOKENS:
        counts[field] += usage[field]
    # reasoning 和 imageOutput 是 output 的分项，不再加到 totalTokens。
    for field in ('reasoning', 'imageOutput'):
        if field in usage:
            counts[field + '_present'] += 1
            counts[field] += usage[field]
    if 'durationMs' in message:
        samples['duration_ms'].append(message['durationMs'])
    if 'cost' in usage and 'total' in usage['cost']:
        samples['reported_cost'].append(usage['cost']['total'])
        counts['cost_total_from_provider'] += usage['cost'].get('totalFromProvider') is True


def usage_report(groups):
    return {key: {'counts': counts, 'duration_ms_when_present': distribution(samples['duration_ms']),
                  'cost_total_fields_present': len(samples['reported_cost']),
                  'reported_cost_total_sum': round(fsum(samples['reported_cost']), 6)}
            for key, (counts, samples) in groups.items()}


def tool_observation(groups, name, value, *, result=False):
    bucket = name if name in TOOL_NAMES else 'other'
    counts, samples = groups[bucket]
    if result:
        counts['result_records'] += 1
        counts['isError_true'] += value['isError'] is True
        counts['isError_false'] += value['isError'] is False
        samples['result_content_json_bytes'].append(field_bytes(value['content']))
        if 'durationMs' in value:
            samples['result_duration_ms'].append(value['durationMs'])
        counts['usage_present'] += 'usage' in value
        if 'usage' in value:
            usage = value['usage']
            for token in TOKENS:
                counts['usage_' + token] += usage[token]
            if 'total' in usage.get('cost', {}):
                samples['reported_usage_cost_total'].append(usage['cost']['total'])
        details = value.get('details')
        truncation = details.get('truncation') if isinstance(details, dict) else None
        counts['details_truncation_true'] += isinstance(truncation, dict) and truncation.get('truncated') is True
    else:
        counts['call_slots'] += 1
        counts['argumentsError_present'] += 'argumentsError' in value
        if 'arguments' in value:
            samples['slot_arguments_json_bytes'].append(field_bytes(value['arguments']))


class CodeModeResults:
    """两个不同生产者的快照；只在同一父回执内核对，绝不合并调用数。"""

    def __init__(self):
        self.coverage = Counter()
        self.names = defaultdict(Counter)
        self.statuses = defaultdict(Counter)
        self.samples = defaultdict(list)

    def observe(self, message):
        counts = self.coverage
        counts['results'] += 1
        images = [block for block in message['content'] if block['type'] == 'image']
        counts['results_with_image'] += bool(images)
        counts['image_blocks'] += len(images)
        counts['image_data_bytes'] += sum(text_bytes(block['data']) for block in images)
        details = message.get('details')
        if isinstance(details, dict):
            counts['details_object'] += 1
            counts['full_output_path_present'] += 'fullOutputPath' in details
        wrapper = message.get('nestedCalls')
        snapshots = {}
        for source, obj in (('details', details), ('nested', wrapper)):
            if not isinstance(obj, dict) or not isinstance(obj.get('calls'), list):
                continue
            calls = obj['calls']
            statuses = {'ok', 'error', 'unfinished'} if source == 'nested' else {'ok', 'error', 'running', 'cancelled'}
            counts[source + '_calls_list'] += 1
            self.samples[source + '_records_per_result'].append(len(calls))
            snapshots[source] = [(z.get('id'), z.get('name'), z.get('status')) for z in calls]
            for z in calls:
                name, status = z.get('name'), z.get('status')
                self.names[source][name if name in NESTED_NAMES else 'other'] += 1
                self.statuses[source][status if status in statuses else 'other'] += 1
                if 'durationMs' in z:
                    self.samples[source + '_duration_ms'].append(z['durationMs'])
                if source == 'nested':
                    counts['nested_arguments_present'] += 'arguments' in z
                    counts['nested_arguments_bytes_present'] += 'argumentsBytes' in z
            if source == 'nested':
                marker = wrapper.get('complete')
                label = str(marker).lower() if type(marker) is bool else 'unknown'
                counts['nested_complete_' + label] += 1
                if marker is True:
                    self.samples['nested_records_per_complete_result'].append(len(calls))
                if any(z.get('status') == 'error' for z in calls):
                    counts['with_nested_error'] += 1
                    counts['with_nested_error_and_parent_not_error'] += message['isError'] is False
        if len(snapshots) == 2:
            counts['both_lists'] += 1
            comparable = all(isinstance(v, str) and v for seq in snapshots.values() for row in seq for v in row)
            counts['both_same_ordered_id_name_status'] += comparable and snapshots['details'] == snapshots['nested']

    def report(self):
        return dict(counts=self.coverage, names=self.names, statuses=self.statuses,
                    measurements=summaries(self.samples))


def observe_response(message, response, blocks, widths, shapes, tool_groups):
    present = Counter()
    code_slots = 0
    for block in message['content']:
        kind = block['type'] if block['type'] in BLOCK_TYPES else 'other'
        present[kind] += 1
        blocks[kind] += 1
        if kind == 'toolCall':
            tool_observation(tool_groups, block['name'], block)
            code_slots += block['name'] == 'codemode'
        elif kind in ('text', 'thinking'):
            response[kind + '_utf8_bytes_per_block'].append(text_bytes(block[kind]))
    stop = message['stopReason']
    shape = '+'.join(sorted(present)) if present else '(empty)'
    shapes[stop][shape] += 1
    widths[stop][present['toolCall']] += 1
    return present['toolCall'], code_slots


def group():
    return Counter(), defaultdict(list)


def study(root):
    census = Counter()
    prefix, api, model, period_api, tool_groups = (defaultdict(group) for _ in range(5))
    blocks, cuts, tails, physical_tails = Counter(), Counter(), Counter(), Counter()
    widths, shapes, transitions = (defaultdict(Counter) for _ in range(3))
    cut_samples, response, sessions = (defaultdict(list) for _ in range(3))
    aux_usage = defaultdict(Counter)
    codemode = CodeModeResults()
    by_month = defaultdict(Counter)
    by_docs_hint = defaultdict(Counter)
    evidence = {}
    best_repeat = 0

    for path in sorted(root.rglob('*.jsonl')):
        header, *entries = rows(path)
        if header.get('type') != 'session':
            census['non_session_jsonl_files'] += 1
            continue
        if header.get('version') != 3:
            raise ValueError('unsupported session format')
        census['v3_sessions'] += 1
        index, lines = {}, {}
        # 状态按父链继承；兄弟分支不会互相引入 assistant 或 user。
        states = {None: (0, '(none)', False, '(none)')}
        measure = ContextProfile().measure
        one = Counter()
        months = defaultdict(Counter)
        docs_releases = set()
        sid = header['id']
        for line, entry in enumerate(entries, 2):
            eid, parent, kind = entry['id'], entry['parentId'], role(entry)
            if eid in index or parent not in states:
                raise ValueError('invalid parent graph')
            index[eid], lines[eid] = entry, line
            depth, previous, user_since, tail = states[parent]
            one[kind] += 1
            if kind in ('compaction', 'branch_summary', 'usage', 'toolResult'):
                source = entry['message'] if kind == 'toolResult' else entry
                if 'usage' in source:
                    usage = aux_usage[kind]
                    usage['records'] += 1
                    for token in TOKENS:
                        usage[token] += source['usage'][token]
            if kind == 'system':
                docs = (entry['message'].get('sections') or {}).get('docs') or ''
                docs_releases.update(DOCS_RELEASE.findall(docs.replace('\\', '/')))
            if kind == 'assistant':
                m = entry['message']
                adapter = m['api']
                observe_usage(api, adapter, m)
                observe_usage(model, '/'.join((adapter, m['provider'], m['model'])), m)
                observe_usage(period_api, entry['timestamp'][:7] + '/' + adapter, m)
                width, code_slots = observe_response(m, response, blocks, widths, shapes, tool_groups)
                month = months[entry['timestamp'][:7]]
                month['assistant_records'] += 1
                month['all_slots'] += width
                month['codemode_slots'] += code_slots
                month['assistant_with_codemode'] += bool(code_slots)
                one['codemode_slots'] += code_slots
                one['toolCall_slots'] += width
                one['assistant_totalTokens'] += m['usage']['totalTokens']
                reason = m['stopReason']
                transition = 'with_user' if user_since else 'without_user'
                if not depth:
                    transition = 'no_prior_assistant'
                transitions[transition][previous + ' → ' + reason] += 1
                metrics, repeat = measure(ancestors(index, parent))
                observe_prefix(prefix, depth, metrics)
                if metrics is not None and metrics['repeat_toolResult_field_json_bytes'] > best_repeat:
                    best_repeat = metrics['repeat_toolResult_field_json_bytes']
                    size, first, later = repeat
                    evidence['largest_repeat_prefix'] = {
                        'anchor': coordinate(sid, line, eid),
                        'example_result_pair': [coordinate(sid, lines[key], key) for key in (first, later)],
                        'example_body_field_json_bytes': size,
                        'repeat_body_field_json_bytes': best_repeat,
                        'toolResult_field_json_bytes': metrics['toolResult_field_json_bytes'],
                    }
                depth, previous, user_since, tail = depth + 1, reason, False, 'assistant/' + reason
            elif kind == 'user':
                user_since, tail = True, 'user'
            elif kind == 'toolResult':
                m = entry['message']
                tool_observation(tool_groups, m['toolName'], m, result=True)
                if m['toolName'] == 'codemode':
                    codemode.observe(m)
                tail = 'toolResult'
            elif kind == 'compaction':
                path_to_cut = ancestors(index, parent)
                before, _ = measure(path_to_cut)
                after, _ = measure([*path_to_cut, entry])
                cuts['records'] += 1
                cuts['with_system_checkpoint'] += 'systemMessage' in entry
                cuts['fromHook_true'] += entry.get('fromHook') is True
                if before is not None and after is not None:
                    cuts['measured_pairs'] += 1
                    for metric in ('body_field_json_bytes', 'body_records', 'toolResult_field_json_bytes'):
                        change = after[metric] - before[metric]
                        cut_samples[f'before_{metric}'].append(before[metric])
                        cut_samples[f'after_{metric}'].append(after[metric])
                        cut_samples[f'after_minus_before_{metric}'].append(change)
                    diff = after['body_field_json_bytes'] - before['body_field_json_bytes']
                    direction = 'decreased' if diff < 0 else 'increased' if diff > 0 else 'unchanged'
                    cuts['body_size_' + direction] += 1
                    evidence.setdefault('compaction_' + direction, {
                        'anchor': coordinate(sid, line, eid),
                        'first_kept': coordinate(sid, lines[entry['firstKeptEntryId']], entry['firstKeptEntryId']),
                        'before_body_field_json_bytes': before['body_field_json_bytes'],
                        'after_body_field_json_bytes': after['body_field_json_bytes'],
                    })
            states[eid] = depth, previous, user_since, tail
        for month, counts in months.items():
            by_month[month].update(counts)
            by_month[month]['sessions_with_assistant'] += 1
            by_month[month]['sessions_with_codemode_slot'] += bool(counts['codemode_slots'])
        hint = next(iter(docs_releases)) if len(docs_releases) == 1 else 'multiple' if docs_releases else 'absent'
        by_docs_hint[hint]['sessions'] += 1
        by_docs_hint[hint]['sessions_with_codemode_slot'] += bool(one['codemode_slots'])
        last = entries[-1] if entries else None
        physical = role(last) if last else '(none)'
        if physical == 'assistant':
            physical += '/' + last['message']['stopReason']
        physical_tails[physical] += 1
        tails[states[last['id'] if last else None][3]] += 1
        for key in ('assistant', 'toolCall_slots', 'toolResult', 'assistant_totalTokens'):
            sessions[key].append(one[key])

    if not census['v3_sessions']:
        raise ValueError('no v3 session files')
    return {
        'schema_version': 1,
        'scope': census,
        'context_assembly': {
            'assistant_parent_prefix_by_prior_assistant_count': {
                k: {'counts': c, 'measurements': summaries(v)} for k, (c, v) in prefix.items()},
            'compaction_pairs': {'counts': cuts, 'measurements': summaries(cut_samples)},
        },
        'llm_api': {'by_api': usage_report(api), 'by_api_provider_model': usage_report(model),
                    'by_entry_month_and_api': usage_report(period_api), 'non_assistant_usage': aux_usage},
        'response_processing': {'content_blocks': blocks, 'shape_by_stop_reason': shapes,
                                'tool_call_width_by_stop_reason': widths, 'measurements': summaries(response)},
        'tool_execution': {'codemode': {**codemode.report(), 'by_entry_month': by_month,
                                        'sessions_by_system_docs_release_hint': by_docs_hint},
                           'by_recorded_tool_name': {
            k: {'counts': c, 'measurements': summaries(v)} for k, (c, v) in tool_groups.items()}},
        'control_flow': {'assistant_transitions_by_user_presence': transitions,
                         'physical_last_entry': physical_tails, 'last_dialogue_role_on_last_appended_path': tails,
                         'per_session_full_tree': summaries(sessions)},
        'evidence': evidence,
    }


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', default=Path('data/sessions'), type=Path)
    options = parser.parse_args()
    try:
        print(json.dumps(study(options.root), ensure_ascii=False, sort_keys=True, indent=2))
    except (OSError, ValueError, TypeError, KeyError, AttributeError, IndexError):
        parser.exit(1, '未完成：检查归档路径、v3 schema 和父链；不输出出错记录正文。\n')
