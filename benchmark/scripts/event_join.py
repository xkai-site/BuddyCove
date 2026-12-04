#!/usr/bin/env python3
"""对照 sidecar 起止与 Session 行序；采集时钟的配对间隔不等于 execute 耗时。"""
import argparse
from collections import Counter, defaultdict
from itertools import chain
import json
from pathlib import Path

from session_census import distribution


def session_rows(path, wanted, calls, results):
    with path.open('rb') as f:
        sid = json.loads(next(f))['id']
        parents = {}
        call_entries = {}
        for line, entry in enumerate(map(json.loads, f), 2):
            eid, parent = entry['id'], entry['parentId']
            if eid in parents or (parent is not None and parent not in parents):
                raise ValueError('invalid session tree')
            parents[eid] = parent
            if entry['type'] != 'message':
                continue
            message = entry['message']
            if message.get('role') == 'assistant':
                batch = [b for b in message['content'] if b['type'] == 'toolCall']
                for block in batch:
                    key = block['id']
                    if key in wanted:
                        calls[key].append((sid, line, block['name'], len(batch)))
                        call_entries[key] = eid
            elif message.get('role') == 'toolResult' and message['toolCallId'] in wanted:
                key = message['toolCallId']
                target = call_entries.get(key)
                while parent is not None and parent != target:
                    parent = parents[parent]
                on_path = target is not None and parent == target
                results[key].append((sid, line, message['toolName'], message['isError'], on_path))


def report(run, child, events, calls, results):
    counts = Counter()
    bad = Counter()
    sessions = set()
    active = set()
    starts = set()
    ends = {}
    invalid = set()
    parent_keys = {e['toolCallId'] for _, e in events if e.get('parentToolCallId')}
    code_keys = {e['toolCallId'] for _, e in events if e['toolName'] == 'codemode'}
    event_fields = Counter()
    span_starts = {}
    capture_intervals = {}
    for line, e in events:
        typ, key, name = e['sourceEventType'], e['toolCallId'], e['toolName']
        error, ts = e.get('isError'), e.get('ts')
        event_fields['with_parent_id'] += bool(e.get('parentToolCallId'))
        event_fields['with_capture_ts'] += type(ts) is int
        event_fields['codemode_named_rows'] += name == 'codemode'
        event_fields['rows_naming_codemode_parent'] += e.get('parentToolCallId') in code_keys
        if typ == 'tool_execution_update':
            event_fields['updates'] += 1
            continue
        if typ == 'tool_execution_start':
            span_starts[key] = (name, ts)
            counts['starts'] += 1
            counts['starts_with_open_span'] += bool(active)
            if key in starts:
                bad['duplicate_start'] += 1
                invalid.add(key)
            starts.add(key)
            active.add(key)
            counts['peak_open_spans'] = max(counts['peak_open_spans'], len(active))
        else:
            counts['ends'] += 1
            if key not in active:
                bad['end_without_start'] += 1
                invalid.add(key)
            active.discard(key)
            ends[key] = line
            event_fields['ends_with_duration_ms'] += 'durationMs' in e
            event_fields['ends_with_error_flag'] += type(error) is bool
            event_fields['ends_isError_true'] += error is True
            start_name, start_ts = span_starts.get(key, (None, None))
            if start_name == name and type(start_ts) is int and type(ts) is int and ts >= start_ts:
                capture_intervals[key] = ts - start_ts

        # 显式父 ID 是嵌套管线证据，不要求它有顶层 assistant 槽或独立回执。
        if key in parent_keys:
            continue
        if len(calls[key]) != 1 or len(results[key]) != 1:
            bad['ambiguous_or_missing_call_result_pair_events'] += 1
            invalid.add(key)
            continue
        sid, _, call_name, _ = calls[key][0]
        rsid, _, result_name, result_error, on_path = results[key][0]
        if sid != rsid or call_name != name or result_name != name:
            bad['session_or_name_mismatch'] += 1
            invalid.add(key)
        elif not on_path:
            bad['call_not_result_ancestor'] += 1
            invalid.add(key)
        elif typ == 'tool_execution_end' and (type(error) is not bool or result_error is not error):
            bad['error_flag_mismatch'] += 1
            invalid.add(key)

    if active:
        bad['unclosed_spans'] = len(active)
    # 采集时间只需 sidecar 内的一对同名起止，不要求 Session 能连接。
    start_counts = Counter(e['toolCallId'] for _, e in events if e['sourceEventType'] == 'tool_execution_start')
    end_counts = Counter(e['toolCallId'] for _, e in events if e['sourceEventType'] == 'tool_execution_end')
    timing = distribution([v for key, v in capture_intervals.items() if start_counts[key] == end_counts[key] == 1])
    # 每个槽位只贡献一对行号；异常或缺失的 span 不能凑足批次的槽位数。
    groups = defaultdict(list)
    for key, end_line in ends.items():
        if key not in invalid and key not in parent_keys:
            sid, assistant_line, _, size = calls[key][0]
            sessions.add(sid)
            counts['completed_spans_joined_to_session'] += 1
            groups[sid, assistant_line, size].append((end_line, results[key][0][1]))
    for (_, _, size), pairs in groups.items():
        if len(pairs) == size and size > 1:
            counts['covered_multicall_batches'] += 1
            result_order = [line for _, line in sorted(pairs)]
            counts['end_order_differs_from_session_results'] += result_order != sorted(result_order)
    return dict(run=run, child_index=child, matched_sessions=sorted(sessions), counts=counts, anomalies=bad,
                tool_event_fields=event_fields, capture_start_to_end_ms=timing)


def scan(root):
    sides = []
    session_paths = []
    wanted = set()
    for path in sorted(root.rglob('*.jsonl')):
        with path.open('rb') as f:
            header = json.loads(next(f))
            if header.get('type') == 'session':
                if header.get('version') != 3:
                    raise ValueError('unsupported session format')
                session_paths.append(path)
            elif header.get('version') == 1 and header.get('runId') and 'recordType' in header:
                events = []
                for line, e in enumerate(chain([header], map(json.loads, f)), 1):
                    if e['version'] != 1 or (e['runId'], e['childIndex']) != (header['runId'], header['childIndex']):
                        raise ValueError('mixed version or run/child scope in one sidecar')
                    if e.get('sourceEventType') in ('tool_execution_start', 'tool_execution_update', 'tool_execution_end'):
                        wanted.add(e['toolCallId'])
                        events.append((line, {k: e[k] for k in ('sourceEventType', 'toolCallId', 'toolName',
                                            'parentToolCallId', 'isError', 'durationMs', 'ts') if k in e}))
                sides.append((header['runId'], header['childIndex'], events))
    calls = defaultdict(list)
    results = defaultdict(list)
    for path in session_paths:
        session_rows(path, wanted, calls, results)
    return sorted((report(run, child, events, calls, results) for run, child, events in sides),
                  key=lambda r: (r['run'], r['child_index']))


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--root', type=Path, default=Path('data/sessions'))
    print(json.dumps(scan(ap.parse_args().root), sort_keys=True, indent=2))
