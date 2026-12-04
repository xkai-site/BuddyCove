#!/usr/bin/env python3
"""Inventory a local Pi archive; the unit is a stored record, not a task or request.
Usage: python benchmark/scripts/session_census.py [--root data/sessions]
       python benchmark/scripts/session_census.py --locate UUID [--lines 25:28]
Locator is the only mode printing local filenames; neither mode prints message bodies.
"""
import argparse
from collections import Counter, defaultdict
import hashlib
import json
from math import ceil
from pathlib import Path
import re

UUID = re.compile(r'[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}', re.I)
TOKENS = ('input', 'output', 'cacheRead', 'cacheWrite', 'totalTokens')


def distribution(values):
    s = sorted(values)
    if not s:
        return {'n': 0}
    return {'n': len(s), 'min': s[0], 'p50': s[ceil(.50*len(s))-1],
            'p90': s[ceil(.90*len(s))-1], 'max': s[-1]}


def rows(path):
    with path.open('rb') as f:
        return [json.loads(line) for line in f]


def locate(root, uid, lines):
    for path in sorted(root.rglob('*.jsonl')):
        with path.open('rb') as f:
            try:
                h = json.loads(next(f))
            except (ValueError, StopIteration):
                continue
        if h.get('id', h.get('runId')) != uid:
            continue
        print(path)
        if lines:
            lo, hi = map(int, lines.split(':'))
            for i, e in enumerate(rows(path), 1):
                if lo <= i <= hi:
                    if 'sourceEventType' in e:
                        print(i, e['sourceEventType'], e.get('toolCallId', '-'))
                        continue
                    m = e.get('message', {})
                    print(i, *(str(v) for v in [e.get('id', '-'), e.get('parentId', '-'),
                          e.get('type', e.get('recordType')), m.get('role', '-'),
                          m.get('stopReason', '-'), e.get('targetId', e.get('firstKeptEntryId', '-'))]))
        return
    raise SystemExit('No matching session header or sidecar run ID')


def census(root):
    files = sorted(p for p in root.rglob('*') if p.is_file())
    if not files:
        raise ValueError('empty or missing archive')
    # JSON-serializable flat counters + grouped counters. File order never selects a branch.
    counts = defaultdict(Counter)
    models, months, projects, layout = (defaultdict(Counter) for _ in range(4))
    durations, lengths = defaultdict(list), defaultdict(list)
    starts, event_dates, sessions, entries, seen = [], [], set(), set(), set()
    links, fingerprints, edited_targets = [], [], set()
    for check in ('invalid_jsonl_files_excluded', 'empty_or_non_object_files_excluded',
                  'parent_not_previously_seen', 'repeated_entry_id_across_or_within_files',
                  'iso_timestamp_backsteps_in_file'):
        counts['integrity'][check] = 0
    model_sessions = defaultdict(set)
    nested_runs, reported_runs = [], set()
    for p in files:
        counts['files'][p.suffix or '(marker)'] += 1
        if p.suffix != '.jsonl':
            continue
        raw = p.read_bytes()
        fingerprints.append(hashlib.sha256(raw).digest())
        try:
            es = [json.loads(line) for line in raw.splitlines()]
        except (ValueError, UnicodeError):
            counts['integrity']['invalid_jsonl_files_excluded'] += 1
            continue
        if not es or not all(isinstance(e, dict) for e in es):
            counts['integrity']['empty_or_non_object_files_excluded'] += 1
            continue
        h = es[0]
        if h.get('type') != 'session':
            if h.get('version') != 1 or not h.get('runId') or 'recordType' not in h:
                counts['integrity']['unrecognized_non_session_jsonl'] += 1
                continue
            counts['sidecar']['files'] += 1
            counts['jsonl_bytes']['sidecar'] += len(raw)
            for e in es:
                counts['sidecar'][e.get('sourceEventType', '(unknown)')] += 1
            continue
        if h.get('version') != 3:
            raise ValueError('unsupported session format')
        counts['jsonl_bytes']['session'] += len(raw)
        del es[0]
        sid = h['id']; starts.append(h['timestamp']); sessions.add(sid)
        part = p.relative_to(root).parts
        kind = 'project-dir' if len(part) == 2 else 'nested-run' if part[-2:] == ('run-0', 'session.jsonl') else 'other'
        project = projects[h['cwd']]; lc = layout[kind]
        for c in (project, lc):
            c['sessions'] += 1
            c['entries'] += len(es)
        counts['start_month'][h['timestamp'][:7]] += 1
        counts['format'][str(h.get('version'))] += 1
        if 'parentSession' in h:
            links.append(('header', UUID.findall(re.split(r'[\\/]', h['parentSession'])[-1])))
            lc['with_parentSession'] += 1
        if kind == 'nested-run':
            owners = UUID.findall(part[1]); links.append(('outer_folder', owners))
            if len(owners) == 1:
                nested_runs.append((owners[0], part[-3]))
        byid = {e['id']: e for e in es}
        leaf_path = set(); cur = es[-1]['id'] if es else None
        while cur in byid and cur not in leaf_path:
            leaf_path.add(cur); cur = byid[cur].get('parentId')
        prior, children, states = set(), Counter(), {None: (None, None)}
        latest_user = {None: None}
        last_assistant = {None: (None, 'none')}; physical_assistant = last_assistant[None]
        has_continue = False; roles = set()
        comp = Counter(); users = 0; have = set(); last_stamp = ''
        for e in es:
            k, eid, parent = e['type'], e['id'], e['parentId']; children[parent] += 1
            ancestry_model, ancestry_level = states.get(parent, (None, None))
            if parent is not None and parent not in prior:
                counts['integrity']['parent_not_previously_seen'] += 1
            if eid in entries:
                counts['integrity']['repeated_entry_id_across_or_within_files'] += 1
            prior.add(eid); entries.add(eid)
            stamp = e['timestamp']; event_dates.append(stamp)
            if stamp < last_stamp:
                counts['integrity']['iso_timestamp_backsteps_in_file'] += 1
            last_stamp = stamp
            counts['entry_type'][k] += 1; have.add(k)
            if k == 'model_change':
                ancestry_model = (e.get('provider'), e.get('modelId'))
            if k == 'thinking_level_change':
                ancestry_level = e.get('thinkingLevel')
                counts['thinking_level_markers'][str(ancestry_level)] += 1
            states[eid] = (ancestry_model, ancestry_level)
            latest_user[eid] = eid if e.get('message', {}).get('role') == 'user' else latest_user.get(parent)
            last_assistant[eid] = last_assistant.get(parent, (None, 'none'))
            if k == 'compaction':
                comp[k] += 1
                counts['compaction']['on_last_appended_path'] += eid in leaf_path
                target = e.get('firstKeptEntryId')
                ancestor = parent
                suffix = set()
                while ancestor in prior and ancestor not in suffix:
                    suffix.add(ancestor)
                    if ancestor == target:
                        break
                    ancestor = byid[ancestor]['parentId']
                on_path = target in suffix
                counts['compaction']['first_kept_on_ancestor_path'] += on_path
                # Pi 用压缩节点自身表示不保留旧条目；缺失或在别枝上的切点不是空后缀。
                if target == eid:
                    kept_type = '(none)'
                    suffix.clear()
                elif on_path:
                    kept = byid[target]
                    kept_type = kept.get('message', {}).get('role', kept['type'])
                else:
                    kept_type = '?'
                if not on_path and target != eid:
                    position = 'unresolved_cut'
                elif latest_user[eid] is None:
                    position = 'no_prior_user'
                else:
                    position = 'in_raw_kept_suffix' if latest_user[eid] in suffix else 'before_cut'
                counts['latest_user_at_compaction'][position] += 1
                counts['first_kept_type'][kept_type] += 1
                lengths['tokensBefore_field'].append(e['tokensBefore'])
                counts['compaction']['with_systemMessage'] += 'systemMessage' in e
                counts['compaction']['with_usage'] += 'usage' in e
                if 'usage' in e:
                    for field in TOKENS:
                        counts['compaction_usage'][field] += e['usage'][field]
            if k == 'context_edit':
                t = byid.get(e.get('targetId'), {}); tm = t.get('message', {})
                edited_targets.add((sid, e.get('targetId')))
                edit_kind = 'omit' if e['replacement'] is None else 'replace'
                counts['edit_target'][f"{edit_kind}/{tm.get('role')}/{tm.get('stopReason')}"] += 1
                counts['context_edit']['on_last_appended_path'] += eid in leaf_path
                counts['context_edit']['target_is_parent'] += e.get('targetId') == parent
            if k != 'message':
                continue
            m = e['message']; role = m['role']; counts['role'][role] += 1; roles.add(role)
            if role == 'system':
                for field in ('sections', 'toolsAdded', 'toolsRemoved'):
                    counts['system_fields'][field] += field in m
            if role == 'bashExecution':
                counts['bash_excludeFromContext'][str(m.get('excludeFromContext'))] += 1
            if role == 'toolResult' and m.get('toolName') == 'subagent' and isinstance(m.get('details'), dict):
                rid = m['details'].get('runId')
                if isinstance(rid, str):
                    reported_runs.add((sid, rid))
            if role == 'user':
                users += 1
                content = m['content']
                body = content if isinstance(content, str) else '\n'.join(b['text'] for b in content) if all(
                    b.get('type') == 'text' for b in content) else ''
                if body.strip().casefold() == 'continue':
                    has_continue = True
                    prev = last_assistant[eid]
                    counts['exact_continue_previous_ancestral_assistant'][prev[1]] += 1
                    counts['exact_continue']['physical_vs_ancestral_id_differs'] += prev[0] != physical_assistant[0]
                    counts['exact_continue']['physical_vs_ancestral_reason_differs'] += prev[1] != physical_assistant[1]
            if role != 'assistant':
                continue
            model = (m['provider'], m['model']); mk = '/'.join(model); why = m['stopReason']
            last_assistant[eid] = physical_assistant = (eid, why)
            month = months[stamp[:7]]; model_sessions[mk].add(sid)
            for c in (models[mk], month, project, lc, counts['assistant']):
                c['assistant'] += 1; c['error'] += why == 'error'
                for field in ('durationMs', 'thinkingLevel'):
                    c[field+'_present'] += field in m
                for field in TOKENS:
                    c[field] += m['usage'][field]
                c['zero_total'] += not m['usage']['totalTokens']
            if 'durationMs' in m:
                durations[mk].append(m['durationMs'])
            if 'responseId' in m:
                rid = m['responseId']
                counts['integrity']['duplicate_present_responseId'] += rid in seen
                seen.add(rid)
            counts['stop_reason'][why] += 1
            counts['zero_total_by_stop_reason'][why] += not m['usage']['totalTokens']
            counts['assistant_level'][str(m.get('thinkingLevel', '(absent)'))] += 1
            counts['model_marker_alignment']['missing' if ancestry_model is None else 'match' if ancestry_model == model else 'different'] += 1
            if 'thinkingLevel' in m:
                counts['level_marker_alignment']['missing' if ancestry_level is None else 'match' if ancestry_level == m['thinkingLevel'] else 'different'] += 1
            counts['integrity']['usage_sum_mismatch'] += sum(m['usage'][field] for field in TOKENS[:-1]) != m['usage']['totalTokens']
            counts['assistant_on_last_path'][why] += eid in leaf_path
        for role in roles:
            counts['sessions_with_role'][role] += 1
        counts['exact_continue']['sessions'] += has_continue
        for k in have:
            counts['sessions_with_entry_type'][k] += 1
        lengths['entries_per_file'].append(len(es)); lengths['user_records_per_file'].append(users)
        if comp:
            lengths['compactions_per_affected_session'].append(comp['compaction'])
        counts['tree']['sessions_with_multiple_children_including_virtual_root'] += any(x > 1 for x in children.values())
        counts['tree']['entries_off_last_appended_ancestry'] += len(es) - len(leaf_path)
        counts['tree']['leaves'] += sum(x not in children for x in prior)
        counts['integrity']['header_only'] += not es
    counts['link_candidates']['nested_folder_runId_equals_outer_subagent_result_details_runId'] = sum(
        key in reported_runs for key in nested_runs)
    counts['context_edit']['distinct_target_pairs'] = len(edited_targets)
    for k, candidates in links:
        counts['link_candidates'][k + '_one_UUID_in_stored_headers'] += len(candidates) == 1 and candidates[0] in sessions
        counts['link_candidates'][k + '_total'] += 1
    for m, c in models.items():
        c['sessions'] = len(model_sessions[m])
    counts['integrity'].update(distinct_session_ids=len(sessions), session_files=len(starts), distinct_nonheader_entry_ids=len(entries))
    return dict(jsonl_content_fingerprint_sha256=hashlib.sha256(b''.join(sorted(fingerprints))).hexdigest(),
                session_start_range=[min(starts),max(starts)] if starts else [],
                nonheader_timestamp_range=[min(event_dates),max(event_dates)] if event_dates else [],
                counts=counts, by_entry_month=months, by_layout=layout, by_provider_model=models,
                duration_ms_when_present_by_provider_model={m: distribution(v) for m,v in durations.items()},
                by_exact_header_cwd_anonymized=[c for _,c in sorted(projects.items(), key=lambda kv: (-kv[1]['sessions'],kv[0]))],
                distributions={k: distribution(v) for k,v in lengths.items()})


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--root', type=Path, default=Path('data/sessions'))
    ap.add_argument('--locate', metavar='SESSION_OR_RUN_UUID'); ap.add_argument('--lines', metavar='FIRST:LAST')
    opts = ap.parse_args()
    if opts.locate:
        locate(opts.root, opts.locate, opts.lines)
    else:
        print(json.dumps(census(opts.root), ensure_ascii=False, sort_keys=True, indent=2))
