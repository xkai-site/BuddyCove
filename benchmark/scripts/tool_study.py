#!/usr/bin/env python3
"""从仓库根运行；以 JSON 输出全量工具统计。--candidates 附加有上限的本地证据索引。"""
import argparse
from collections import Counter, defaultdict
from dataclasses import dataclass, field
import hashlib
import json
from pathlib import Path, PureWindowsPath
import re
import sys


BASE = Path('data/sessions')
SID = re.compile(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\Z')
EID = re.compile(r'[a-f0-9]{8}\Z')
CID = re.compile(r'call_[a-zA-Z0-9_-]{1,120}(?:\|[a-zA-Z0-9_-]{1,120})?\Z')
SAFE_TOOLS = {'read', 'bash', 'edit', 'write', 'ls', 'find', 'grep', 'subagent', 'workflow'}
BOUNDARIES = {'system', 'model_change', 'thinking_level_change', 'compaction',
              'context_edit', 'custom_message'}


def ident(v):
    return isinstance(v, str) and bool(v)


def safe(v, pattern):
    return v if isinstance(v, str) and pattern.fullmatch(v) else None


def choose(v, opts):
    return v if isinstance(v, str) and v in opts else 'other'


def fp(v):
    # 只在进程内比较，摘要不落盘；保留 JSON 类型、列表顺序、字符串所有字符。
    s = json.dumps(v, sort_keys=True, ensure_ascii=True, separators=(',', ':'), allow_nan=False)
    return hashlib.sha256(s.encode('ascii')).digest()


def sig(c):
    return (c.get('name'), fp(c['arguments'])) if isinstance(c.get('arguments'), dict) else None


def payload(m):
    return fp([m['isError'], m['content']]) if type(m.get('isError')) is bool and 'content' in m else None


def target(c):
    # 仅作为候选排序提示：原样路径字符串相等；不解释路径、别名或 bash 中的操作。
    a = c.get('arguments')
    if c.get('name') in {'read', 'edit', 'write'} and isinstance(a, dict):
        v = a.get('path', a.get('file_path'))
        if isinstance(v, str):
            return fp(v)
    return None


@dataclass(eq=False)
class Call:
    cid: str
    name: str
    sig: tuple
    target: bytes
    node: 'Node'
    slot: int
    stop: str
    results: list = field(default_factory=list)
    linear_prev: 'Call' = None
    user: 'Node' = None


@dataclass(eq=False)
class Result:
    cid: str
    name: str
    error: bool
    payload: bytes
    node: 'Node'
    call: Call = None
    details_digest: bytes = None


@dataclass(eq=False)
class Node:
    sid: str
    line: int
    eid: str
    kind: str
    depth: int
    latest_user: 'Node' = None
    children: list = field(default_factory=list)
    calls: list = field(default_factory=list)
    result: Result = None


def loc(n):
    return {'session': safe(n.sid, SID), 'entry': safe(n.eid, EID), 'line': n.line} if n else None


def cloc(c):
    return dict(loc(c.node), call=safe(c.cid, CID), slot=c.slot) if c else None


def rloc(r):
    return dict(loc(r.node), call=safe(r.cid, CID)) if r else None


def occurrence(stack, key):
    items = stack.get(key)
    return items[-1] if items else None


def add(stack, key, item, changes):
    stack[key].append(item)
    changes.append((stack, key))


def unwind(changes):
    for stack, key in reversed(changes):
        stack[key].pop()
        if not stack[key]:
            del stack[key]


def row(line, audit):
    try:
        x = json.loads(line)
        if not isinstance(x, dict):
            raise ValueError
        return x
    except (ValueError, UnicodeError, RecursionError):
        audit['unreadable_jsonl_rows'] += 1
        # 不将非法行或异常字符串打印/写盘。
        return None


def scan_session(f, h, s, by_call, by_result, nested_ids, entry_keys, message_keys, evidence, pair_index=None):
    sid = h['id']
    s['files'] += 1
    nodes = {}
    roots = []
    seen_id, seen_sig = set(), {}
    all_calls = []
    for i, line in enumerate(f, 2):
        s['entry_rows'] += 1
        x = row(line, s)
        if x is None:
            raise ValueError('bad session row')
        eid, parent = x.get('id'), x.get('parentId')
        if not ident(eid) or eid in nodes or 'parentId' not in x or (parent is not None and parent not in nodes):
            # 错误的树不能默认为线性，不发布部分分母。
            raise ValueError('invalid session DAG')
        k = (eid, fp(x))
        s['identical_entry_excess_across_sessions'] += k in entry_keys
        entry_keys.add(k)
        m = x['message'] if x.get('type') == 'message' else {}
        kind = m.get('role') if m else x.get('type')
        if m and kind in {'user', 'assistant', 'toolResult'}:
            mk = fp(m)
            prior_sid = message_keys.setdefault(mk, sid)
            s['identical_user_assistant_toolResult_message_excess_across_sessions'] += prior_sid != sid
        p = nodes.get(parent)
        n = Node(sid, i, eid, kind, p.depth + 1 if p else 0)
        (p.children if p else roots).append(n)
        nodes[eid] = n
        n.latest_user = n if kind == 'user' else p.latest_user if p else None
        if kind == 'assistant':
            stop = choose(m.get('stopReason'), {'toolUse', 'aborted', 'error', 'stop', 'length'})
            s['assistant_stop_' + stop] += 1
            for j, z in enumerate(m.get('content', []), 1):
                if not isinstance(z, dict) or z.get('type') != 'toolCall':
                    continue
                c = Call(z.get('id'), z.get('name'), sig(z), target(z), n, j, stop)
                c.user = n.latest_user
                n.calls.append(c)
                all_calls.append(c)
                s['calls'] += 1
                s['calls_signature_valid'] += c.sig is not None
                s['calls_on_assistant_stop_' + stop] += 1
                if ident(c.cid):
                    by_call[c.cid].append(c)
                    seen_id.add(c.cid)
                else:
                    s['calls_missing_id'] += 1
                if c.sig:
                    c.linear_prev = seen_sig.get(c.sig)
            seen_sig.update((c.sig, c) for c in n.calls if c.sig)
        elif kind == 'toolResult':
            r = Result(m.get('toolCallId'), m.get('toolName'), m.get('isError'), payload(m), n)
            if pair_index is not None and 'details' in m:
                r.details_digest = fp(m['details'])
            n.result = r
            s['result_messages'] += 1
            s['results_error_' + error_label(r)] += 1
            if ident(r.cid):
                by_result[r.cid].append(r)
            if 'nestedCalls' in m:
                ns = m['nestedCalls']
                s['nested_wrappers'] += 1
                complete = ns.get('complete') if isinstance(ns, dict) else None
                label = str(complete).lower() if type(complete) is bool else 'unknown'
                s['nested_wrapper_complete_' + label] += 1
                descriptors = ns.get('calls') if isinstance(ns, dict) else None
                if not isinstance(descriptors, list):
                    s['nested_wrappers_without_calls_list'] += 1
                    continue
                for z in descriptors:
                    s['nested_descriptors'] += 1
                    s['nested_status_' + choose(z.get('status'), {'ok', 'error', 'unfinished'})] += 1
                    nk = z.get('id')
                    if ident(nk):
                        nested_ids.add(nk)
                    else:
                        s['nested_missing_id'] += 1
        elif kind == 'bashExecution':
            s['bashExecution_messages_no_call_protocol'] += 1
            s['bashExecution_nonzero_integer_exit'] += type(m.get('exitCode')) is int and m['exitCode'] != 0
            s['bashExecution_cancelled'] += m.get('cancelled') is True
    if not nodes:
        s['header_only_files'] += 1
    if len(roots) > 1:
        s['multiple_root_files'] += 1
    leaves = sum(not n.children for n in nodes.values())
    s['leaves'] += leaves
    s['branch_files'] += leaves > 1
    counters = {'repeat': Counter(), 'retry': Counter(), 'same_tool_adjacency': Counter()}
    pair_walk(roots, seen_id, s, evidence)
    compare_walk(roots, counters, evidence, pair_index)
    for c in all_calls:
        count = len(c.results)
        if c.name == 'codemode':
            bucket = 'one' if count == 1 else 'multiple' if count else 'none'
            s['codemode_slots_with_named_results_' + bucket] += 1
        s['calls_' + ('with_named_result' if count else 'without_named_result')] += 1
        s['calls_with_multiple_named_results'] += count > 1
        if not count:
            s['unmatched_calls_stop_' + c.stop] += 1
            keep(evidence, 'no_result_' + c.stop, cloc(c), 48)
    return nodes, counters


def error_label(r):
    return 'true' if r.error is True else 'false' if r.error is False else 'unknown'


def pair_walk(roots, seen_id, s, evidence):
    calls, got = defaultdict(list), defaultdict(list)
    work = [(n, None) for n in reversed(roots)]
    while work:
        n, changes = work.pop()
        if changes is not None:
            unwind(changes)
            continue
        changes = []
        if r := n.result:
            lineage = calls.get(r.cid, [])
            if not ident(r.cid):
                tag = 'no_id'
            elif not lineage:
                tag = 'id_not_ancestor' if r.cid in seen_id else 'id_absent_from_session'
            elif len(lineage) != 1:
                tag = 'ambiguous_ancestor_id'
            elif r.name != lineage[-1].name or not ident(r.name):
                tag = 'name_mismatch'
            else:
                tag = 'paired'
                r.call = lineage[-1]
                r.call.results.append(r)
                s['subsequent_result_same_id_on_ancestry'] += r.cid in got
                add(got, r.cid, r, changes)
            s['result_' + tag] += 1
            if tag != 'paired':
                keep(evidence, 'result_' + tag, rloc(r), 64)
        for c in n.calls:
            if ident(c.cid):
                s['call_id_reused_on_ancestry_or_in_batch'] += c.cid in calls
                add(calls, c.cid, c, changes)
        work.append((n, changes))
        work.extend((ch, None) for ch in reversed(n.children))


def usable(c):
    if c and len(c.results) == 1 and c.results[0].payload is not None:
        return c.results[0]
    return None


def keep(out, k, v, cap):
    if len(out[k]) < cap:
        out[k].append(v)


def ref_pair(c, prev, prior, cur, flags):
    return {'prior': cloc(prev), 'prior_result': rloc(prior), 'later': cloc(c),
            'later_result': rloc(cur), 'prior_user': loc(prev.user), 'later_user': loc(c.user),
            **flags}


def index_pair(cohort, c, prev, prior, cur, flags):
    # 锚点定位到物理行和槽位，不输出命令、正文、路径或调用 ID。
    if prior.details_digest is None and cur.details_digest is None:
        details = 'both_absent'
    else:
        details = 'equal' if prior.details_digest == cur.details_digest else 'different'
    return dict(cohort=cohort, session=safe(c.node.sid, SID), tool=choose(c.name, SAFE_TOOLS),
                calls=[[k.node.line, k.slot] for k in (prev, c)], results=[prior.node.line, cur.node.line],
                users=[k.user.line if k.user else None for k in (prev, c)], errors=[prior.error, cur.error],
                equal_projection=prior.payload == cur.payload, details=details, **flags)


def compare_walk(roots, ct, evidence, pair_index=None):
    repeat, retry, adj = (ct[k] for k in ('repeat', 'retry', 'same_tool_adjacency'))
    exact, same_tool, ancestors, boundary, arrivals, mut = (defaultdict(list) for _ in range(6))
    retry_predecessors = set()
    work = [(n, None) for n in reversed(roots)]
    while work:
        n, changes = work.pop()
        if changes is not None:
            unwind(changes)
            continue
        changes = []
        if n.kind in BOUNDARIES:
            add(boundary, n.kind, n, changes)
        if (r := n.result) and r.call:
            add(arrivals, r.call, r, changes)
            if r.error is False and r.call.name in {'edit', 'write'} and r.call.target is not None:
                add(mut, r.call.target, r, changes)
        for c in n.calls:
            cur = usable(c)
            prev = occurrence(exact, c.sig) if c.sig else None
            if c.linear_prev and c.linear_prev.node not in ancestors:
                repeat['append_order_latest_exact_not_ancestor'] += 1
                repeat['append_order_only_false_exact_repeat'] += prev is None
                keep(evidence, 'append_order_not_ancestor',
                     ref_pair(c, c.linear_prev, None, cur, {'has_real_ancestor_exact': prev is not None}), 16)
            if prev:
                repeat['later_calls_with_exact_ancestor'] += 1
                u = 'same_user' if prev.user and prev.user is c.user else 'different_user' if c.user else 'no_user'
                rs = arrivals.get(prev, [])
                prior = rs[0] if len(rs) == 1 and rs[0].payload is not None else None
                flags = {'user_scope': u,
                         'crossed': sorted(k for k, rs in boundary.items() if rs[-1].depth > prev.node.depth)}
                repeat['exact_' + u] += 1
                if not prior or not cur:
                    repeat['exact_not_comparable'] += 1
                    repeat['exact_prior_result_unavailable'] += prior is None
                    repeat['exact_later_result_unavailable'] += cur is None
                else:
                    repeat['comparable_exact'] += 1
                    equal = 'same' if cur.payload == prior.payload else 'different'
                    repeat['exact_result_' + equal] += 1
                    repeat['exact_result_' + equal + '_' + u] += 1
                    repeat['comparable_crossed_any_boundary'] += bool(flags['crossed'])
                    repeat['comparable_directly_after_prior_result_' + equal] += n.depth == prior.node.depth + 1
                    changed = occurrence(mut, c.target) if c.target is not None else None
                    if changed and changed.node.depth > prior.node.depth:
                        flags['intervening_direct_write_or_edit'] = rloc(changed)
                        repeat['comparable_direct_mutation_hint_' + equal] += 1
                    key = equal + '_' + u + '_' + choose(c.name, SAFE_TOOLS)
                    if changed and 'intervening_direct_write_or_edit' in flags:
                        key += '_mutation_hint'
                    if prior.error is True or cur.error is True:
                        key += '_error'
                    keep(evidence, 'repeat_' + key, ref_pair(c, prev, prior, cur, flags), 6)
                    if pair_index is not None:
                        pair_index.append(index_pair('exact', c, prev, prior, cur, {
                            'crossed': flags['crossed'],
                            'direct_write_hint': 'intervening_direct_write_or_edit' in flags,
                        }))
            prev = occurrence(same_tool, c.name) if ident(c.name) else None
            if prev:
                adj['later_calls_with_same_tool_ancestor'] += 1
                rs = arrivals.get(prev, [])
                prior = rs[0] if len(rs) == 1 and rs[0].payload is not None else None
                if prior and cur and prev.sig and c.sig:
                    adj['comparable'] += 1
                    if prev.sig != c.sig:
                        adj['different_inputs_comparable'] += 1
                        if prior.payload == cur.payload:
                            adj['different_inputs_same_result'] += 1
                            key = choose(c.name, SAFE_TOOLS)
                            if pair_index is not None:
                                pair_index.append(index_pair('different_input_equal_result', c, prev, prior, cur, {}))
                            keep(evidence, 'equal_result_different_input_' + key,
                                 ref_pair(c, prev, prior, cur, {}), 6)
                if prior and prior.error is True and c.user and c.user is prev.user and prev.sig and c.sig:
                    args = 'exact' if prev.sig == c.sig else 'changed'
                    outcome = 'no_unique_result' if cur is None else error_label(cur)
                    retry['candidates'] += 1
                    retry_predecessors.add(prev)
                    if prev.target is not None and c.target is not None:
                        retry['direct_target_both_known'] += 1
                        retry['direct_target_different'] += prev.target != c.target
                    retry[args + '_args'] += 1
                    retry[args + '_args_later_error_' + outcome] += 1
                    retry['later_error_' + outcome] += 1
                    key = f'retry_{args}_{outcome}_{choose(c.name, SAFE_TOOLS)}'
                    keep(evidence, key, ref_pair(c, prev, prior, cur, {}), 8)
        batch = set()
        for c in n.calls:
            if c.sig:
                repeat['same_assistant_batch_extra_exact_calls'] += c.sig in batch
                batch.add(c.sig)
                add(exact, c.sig, c, changes)
            if ident(c.name):
                add(same_tool, c.name, c, changes)
        add(ancestors, n, n, changes)
        work.append((n, changes))
        work.extend((ch, None) for ch in reversed(n.children))
    retry['distinct_predecessor_calls'] += len(retry_predecessors)


def side_loc(x):
    # 行号相对于证据中 side_run 和 side_child_index 指定的事件流。
    return {'line': x['line'], 'call': safe(x['cid'], CID)}


def scan_sidecar(first, f, file_no, scopes, s):
    def register(x, i):
        if x is None:
            return
        s['rows'] += 1
        run, child = x.get('runId'), x.get('childIndex')
        if x.get('version') != 1 or not ident(run) or type(child) is not int:
            s['invalid_v1_scope'] += 1
            return
        cluster = scopes[(run, child)]
        typ = x.get('recordType')
        m = x.get('message') or {}
        role = m.get('role')
        cid, name, err = x.get('toolCallId'), x.get('toolName'), x.get('isError')
        base = dict(file=file_no, line=i, cid=cid, name=name, error=err)
        if typ in ('tool_start', 'tool_end') and x.get('parentToolCallId'):
            cluster['explicit_nested'].append(base)
            s['explicit_nested_event_rows'] += 1
            return
        if typ == 'message' and role == 'assistant':
            s['assistant_messages'] += 1
            for a in m.get('content', []):
                if a.get('type') == 'toolCall':
                    z = dict(base, cid=a.get('id'), name=a.get('name'), sig=sig(a))
                    cluster['assistant_call'].append(z)
                    s['assistant_call_rows'] += 1
        elif typ == 'message' and role == 'toolResult':
            s['message_toolResult_rows'] += 1
            s['outer_message_call_id_disagrees'] += cid != m.get('toolCallId')
            s['outer_message_tool_name_disagrees'] += name != m.get('toolName')
            s['outer_message_error_disagrees'] += err is not m.get('isError')
            cluster['result'].append(dict(base, cid=m.get('toolCallId'), name=m.get('toolName'),
                                          error=m.get('isError'), payload=payload(m)))
        elif typ == 'tool_start':
            s['tool_start_rows'] += 1
            try:
                a = json.loads(x['argsPayload'])
                c = sig({'arguments': a, 'name': name})
            except (ValueError, TypeError, KeyError, RecursionError):
                c = None
            s['start_unusable_args'] += c is None
            cluster['start'].append(dict(base, sig=c))
        elif typ == 'tool_end':
            s['tool_end_rows'] += 1
            cluster['end'].append(base)
        else:
            s['other_rows'] += 1
    register(first, 1)
    for i, line in enumerate(f, 2):
        register(row(line, s), i)


def earlier(a, b):
    return a['file'] == b['file'] and a['line'] < b['line']


def sidecar_stats(scopes, s, by_call, by_result, child_sessions, evidence):
    s['run_child_scopes'] = len(scopes)
    kinds = ('assistant_call', 'start', 'end', 'result')
    for (run, child), rows in scopes.items():
        indexed = defaultdict(lambda: defaultdict(list))
        for k in kinds:
            for x in rows[k]:
                if ident(x['cid']):
                    indexed[x['cid']][k].append(x)
                else:
                    s['missing_id_' + k] += 1
        nested = {x['cid'] for x in rows['explicit_nested']}
        s['call_id_groups'] += len(indexed.keys() - nested)
        for cid, g in indexed.items():
            if cid in nested:
                continue
            s['complete_1to1_ID_groups'] += all(len(g[k]) == 1 for k in kinds)
            for k in kinds:
                s['ID_groups_without_' + k] += not g[k]
                s['ID_groups_multiple_' + k] += len(g[k]) > 1
            if not all(len(g[k]) == 1 for k in kinds):
                continue
            a, start, end, r = (g[k][0] for k in kinds)
            names = len({g[k][0]['name'] for k in kinds}) == 1 and ident(start['name'])
            s['groups_all_names_agree'] += names
            args_agree = a['sig'] is not None and a['sig'] == start['sig']
            s['groups_assistant_start_args_agree'] += args_agree
            s['groups_end_result_error_agree'] += end['error'] is r['error'] and type(end['error']) is bool
            s['groups_start_before_end'] += earlier(start, end)
            s['groups_assistant_before_start'] += earlier(a, start)
            s['groups_end_before_result_message'] += earlier(end, r)
            s['sidecar_result_error_true'] += r['error'] is True
            cs = by_call.get(cid, [])
            rs = by_result.get(cid, [])
            if len(cs) != 1 or len(rs) != 1 or rs[0].call is not cs[0]:
                s['groups_without_unique_v3_pair'] += 1
                continue
            c, v = cs[0], rs[0]
            s['groups_v3_unique_id_pair'] += 1
            if c.node.sid in child_sessions:
                s['groups_v3_unique_id_pair_nested_file'] += 1
            if not names or start['name'] != c.name or not args_agree or start['sig'] != c.sig:
                s['groups_v3_ID_pair_but_names_or_call_args_differ'] += 1
                continue
            s['groups_v3_ID_name_args_agree'] += 1
            s['groups_v3_isError_disagrees'] += r['error'] is not v.error
            equal = r['payload'] is not None and r['payload'] == v.payload
            s['groups_v3_result_projection_equal'] += equal
            if not equal:
                keep(evidence, 'sidecar_v3_payload_difference',
                     {'side_run': safe(run, SID), 'side_child_index': child,
                      'side_start': side_loc(start), 'side_end': side_loc(end),
                      'side_result': side_loc(r), 'v3_call': cloc(c), 'v3_result': rloc(v),
                      'isError_agrees': r['error'] is v.error}, 12)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    mode = ap.add_mutually_exclusive_group()
    mode.add_argument('--candidates', action='store_true')
    mode.add_argument('--pair-index', action='store_true', help='只输出顶层全量同参可比对及最近同名异参同结果对的坐标')
    opts = ap.parse_args()
    if not BASE.is_dir():
        raise ValueError('run from repo root')
    s_counts = {s: Counter() for s in ('top_level', 'nested', 'other_v3_layout')}
    comparisons = {s: {k: Counter() for k in ('repeat', 'retry', 'same_tool_adjacency')} for s in s_counts}
    s_side, inventory, overlap = Counter(), Counter(), Counter()
    entry_keys, nested_ids, message_keys = set(), set(), {}
    by_call, by_result = defaultdict(list), defaultdict(list)
    scopes = defaultdict(lambda: defaultdict(list))
    headers = {}
    by_basename = defaultdict(list)
    evidence = defaultdict(list)
    pair_index = [] if opts.pair_index else None
    top_counts_by_parent_marker = defaultdict(Counter)
    for idx, p in enumerate(sorted(BASE.rglob('*.jsonl')), 1):
        if p.is_symlink() or not p.is_file():
            inventory['skipped_symlink_or_nonfiles'] += 1
            continue
        inventory['jsonl_files'] += 1
        with p.open(encoding='utf-8', errors='strict') as f:
            line = f.readline()
            if not line:
                inventory['empty_jsonl_files'] += 1
                continue
            h = row(line, inventory)
            if not h:
                inventory['unknown_or_unreadable_headers'] += 1
                continue
            parts = p.relative_to(BASE).parts
            if h.get('type') == 'session' and h.get('version') == 3 and ident(h.get('id')):
                sid = h['id']
                if sid in headers:
                    raise ValueError('duplicate session header ID')
                where = 'top_level' if len(parts) == 2 else 'nested' if len(parts) == 5 else 'other_v3_layout'
                owner = parts[1].rsplit('_', 1)[-1] if where == 'nested' else None
                one = Counter()
                nodes, ct = scan_session(f, h, one, by_call, by_result, nested_ids, entry_keys, message_keys,
                                         evidence, pair_index if where == 'top_level' else None)
                s_counts[where].update(one)
                if where == 'top_level':
                    bucket = top_counts_by_parent_marker['marked' if ident(h.get('parentSession')) else 'unmarked']
                    for key in ('files', 'calls', 'result_messages', 'results_error_true'):
                        bucket[key] += one[key]
                headers[sid] = (where, owner, h.get('parentSession'), set(nodes))
                by_basename[p.name].append(sid)
                for k, v in ct.items():
                    comparisons[where][k].update(v)
                inventory['v3_session_files'] += 1
            elif h.get('version') == 1 and ident(h.get('runId')) and 'recordType' in h:
                inventory['v1_run_event_sidecar_files'] += 1
                scan_sidecar(h, f, idx, scopes, s_side)
            else:
                inventory['unknown_or_unsupported_schema_files'] += 1
    if pair_index is not None:
        print(json.dumps(pair_index, sort_keys=True))
        return
    child_sessions = set()
    for sid, (where, owner, parent, es) in headers.items():
        if where == 'nested':
            child_sessions.add(sid)
            overlap['nested_owner_id_matches_top_header'] += owner in headers and headers[owner][0] == 'top_level'
        if ident(parent):
            overlap[where + '_parentSession_marked'] += 1
            # 只做字符串 basename 匹配本地扫描清单，绝不解析或访问该路径。
            ids = by_basename.get(PureWindowsPath(parent.replace('/', '\\')).name, [])
            if len(ids) == 1 and ids[0] != sid:
                par = ids[0]
                overlap[where + '_parentSession_basename_resolved'] += 1
                overlap[where + '_resolved_shared_entry_ids'] += len(es & headers[par][3])
                keep(evidence, where + '_parentSession_resolved',
                     {'session': safe(sid, SID), 'parent_session': safe(par, SID), 'line': 1,
                      'shared_entry_ids': len(es & headers[par][3])}, 8)
            else:
                keep(evidence, where + '_parentSession_unresolved', {'session': safe(sid, SID), 'line': 1}, 8)
    overlap['distinct_top_owners_of_nested_files'] = len({o for where, o, _, _ in headers.values()
                                                        if where == 'nested' and o in headers
                                                        and headers[o][0] == 'top_level'})
    for kind, d in (('call', by_call), ('result', by_result)):
        overlap[kind + '_unique_ids_v3'] = len(d)
        overlap[kind + '_ids_cross_session'] = sum(len({x.node.sid for x in v}) > 1 for v in d.values())
    overlap['nested_descriptor_unique_ids'] = len(nested_ids)
    overlap['nested_descriptor_ids_intersect_v3_calls'] = len(nested_ids & by_call.keys())
    overlap['entry_identity_unique_v3'] = len(entry_keys)
    sidecar_stats(scopes, s_side, by_call, by_result, child_sessions, evidence)
    report = {
        'policy': {
            'session': 'v3 physical entries once per file; fork/child links audited, not joined; child layout split',
            'ordering': 'parentId ancestry; no cross-sibling comparisons; same assistant slots not temporal',
            'result_pair': 'same full call ID and exact name, exactly one call ancestor',
            'repeat': 'latest strict ancestor exact signature; JSON arguments canonically hashed only in memory',
            'comparison': 'prior has one logged result already on this ancestry, later one named result in DAG; compare [isError, content]',
            'retry': 'latest strict ancestor same tool slot, same recorded user, preceding result isError true; no causal claim',
            'separate': 'v1 sidecar, nestedCalls descriptors and bashExecution not added to v3 pairs',
            'evidence': 'bounded deterministic locators, not samples for estimating usefulness; lines and slots 1-based',
        },
        'inventory': inventory,
        'top_level_by_parentSession_marker': top_counts_by_parent_marker,
        'v3_overlap_audit': overlap,
        'v3': {k: {'counts': s_counts[k], **comparisons[k]} for k in s_counts},
        'v1_sidecars_separate': s_side,
    }
    if opts.candidates:
        report['evidence'] = evidence
    print(json.dumps(report, ensure_ascii=True, sort_keys=True, indent=2))


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, TypeError, KeyError, AttributeError, RecursionError):
        # 解析/IO异常可能夹带输入，保持错误消息固定。
        sys.exit('未完成：请从仓库根运行并检查本地文件、JSONL schema 与祖先图。')
