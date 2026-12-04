"""小型合成日志：检验分支、压缩和工具关联的统计口径；不需要历史工作区。"""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from event_join import scan
from harness_stats import ContextProfile, field_bytes, study
from select_tasks import callid
from session_census import census


def put(path, objects):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(''.join(json.dumps(o) + '\n' for o in objects), encoding='utf8')


H = dict(type='session', id='sample', version=3, timestamp='2000-01-01T00:00:00Z', cwd='sample')


def entry(i, parent, **kw):
    return dict(id=i, parentId=parent, timestamp=H['timestamp'], **kw)


def assistant(why):
    return dict(role='assistant', provider='dummy', model='dummy', content=[], stopReason=why,
                usage=dict(input=0, output=0, cacheRead=0, cacheWrite=0, totalTokens=0))


def read_call(key):
    return dict(type='toolCall', id=key, name='read', arguments={'path': 'sample'})


def result(key, parent):
    return entry('r' + key, parent, type='message', message=dict(
        role='toolResult', toolCallId=key, toolName='read', isError=False, content=[]))


def event(kind, key):
    return dict(version=1, runId='r', childIndex=0, recordType='tool_' + kind,
                sourceEventType='tool_execution_' + kind, toolCallId=key, toolName='read', isError=False)


def join(events, y_parent='rx'):
    batch = entry('a', None, type='message', message=dict(role='assistant', content=[read_call('x'), read_call('y')]))
    with tempfile.TemporaryDirectory() as td:
        root = Path(td)
        put(root / 's.jsonl', [H, batch, result('x', 'a'), result('y', y_parent)])
        put(root / 'events.jsonl', events)
        report, = scan(root)
    return report


class Reconstruction(unittest.TestCase):
    def test_backtrack_then_compact(self):
        u = entry('u', None, type='message', message=dict(role='user', content='please investigate'))
        a = entry('a', 'u', type='message', message=assistant('error'))
        e = entry('e', 'a', type='context_edit', targetId='a', replacement=None)
        sibling = entry('b', 'e', type='message', message=assistant('stop'))
        go = entry('go', 'a', type='message', message=dict(role='user', content='Continue'))
        end = entry('c', 'go', type='compaction', firstKeptEntryId='go', tokensBefore=200)
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            put(root / 'one' / 's.jsonl', [H, u, a, e, sibling, go, end])
            c = census(root)['counts']
        self.assertEqual(c['exact_continue_previous_ancestral_assistant'], {'error': 1})
        self.assertEqual(c['exact_continue']['physical_vs_ancestral_reason_differs'], 1)
        self.assertEqual(c['tree']['entries_off_last_appended_ancestry'], 2)
        self.assertEqual(c['context_edit']['on_last_appended_path'], 0)
        self.assertEqual(c['latest_user_at_compaction'], {'in_raw_kept_suffix': 1})

    def test_empty_kept_suffix_is_not_an_unknown_cut(self):
        u = entry('u', None, type='message', message=dict(role='user', content='keep this constraint'))
        a = entry('a', 'u', type='message', message=assistant('stop'))
        cuts = [entry('c1', 'a', type='compaction', firstKeptEntryId='c1', tokensBefore=200),
                entry('c2', 'a', type='compaction', tokensBefore=200),
                entry('c3', 'u', type='compaction', firstKeptEntryId='a', tokensBefore=200)]
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            put(root / 's.jsonl', [H, u, a, *cuts])
            c = census(root)['counts']
        self.assertEqual(c['latest_user_at_compaction'], {'before_cut': 1, 'unresolved_cut': 2})
        self.assertEqual(c['compaction']['first_kept_on_ancestor_path'], 0)
        self.assertEqual(c['first_kept_type'], {'(none)': 1, '?': 2})

    def test_projection_uses_selected_edits_and_only_latest_compaction(self):
        sys0 = entry('s', None, type='message', message=dict(role='system', content='', sections={'skills': 'old'}))
        u = entry('u', 's', type='message', message=dict(role='user', content='original'))
        edit = entry('e', 'u', type='context_edit', targetId='u', replacement=dict(content='edited'))
        old_cut = entry('c1', 'e', type='compaction', firstKeptEntryId='u', summary='older')
        state = entry('state', 'c1', type='custom', customType='dummy', data={'not_context': True})
        custom = entry('custom', 'state', type='custom_message', customType='dummy', content='visible')
        a = entry('a', 'custom', type='message', message=assistant('stop'))
        tool = dict(name='read', description='Reader', parameters={})
        new_cut = entry('c2', 'a', type='compaction', firstKeptEntryId='u', summary='latest', systemMessage=dict(
            role='system', content='', sections={'skills': 'new'}, toolsAdded=[tool]))
        patch = entry('patch', 'c2', type='message', message=dict(
            role='system', content='π', sections={'skills': None}, toolsRemoved=[{'name': 'read'}]))
        last_edit = entry('end', 'patch', type='context_edit', targetId='u', replacement=None)
        profile = ContextProfile()
        path = [sys0, u, edit, old_cut, state, custom, a, new_cut, patch]
        metrics, _ = profile.measure(path)
        self.assertEqual(metrics['compactionSummary_records'], 1)
        self.assertEqual(metrics['custom_records'], 1)
        self.assertEqual(metrics['custom_field_json_bytes'], field_bytes('visible'))
        self.assertEqual(metrics['user_field_json_bytes'], field_bytes('edited'))
        self.assertEqual(metrics['system_records'], 2)
        self.assertEqual(metrics['resolved_tool_declarations'], 0)
        self.assertEqual(metrics['resolved_prompt_text_bytes'], 2)
        self.assertEqual(profile.measure([*path, last_edit])[0]['user_records'], 0)
        sibling = entry('sibling', 'u', type='message', message=assistant('stop'))
        self.assertEqual(profile.measure([sys0, u, sibling])[0]['user_field_json_bytes'], field_bytes('original'))

    def test_projection_retain_none_and_invalid_cut(self):
        u = entry('u', None, type='message', message=dict(role='user', content='original'))
        e = entry('e', 'u', type='context_edit', targetId='u', replacement=None)
        a = entry('a', 'e', type='message', message=assistant('error'))
        cut = entry('c', 'a', type='compaction', firstKeptEntryId='c', summary='latest')
        profile = ContextProfile()
        self.assertEqual(profile.measure([u, e, a, cut])[0]['body_records'], 1)
        invalid = dict(cut, id='invalid', firstKeptEntryId='sibling')
        self.assertEqual(profile.measure([u, e, a, invalid]), (None, None))
        kept = dict(cut, id='kept', firstKeptEntryId='a')
        metrics, _ = profile.measure([u, e, a, kept])
        self.assertEqual(metrics['assistant_records'], 1)
        self.assertEqual(metrics['user_records'], 0)

    def test_prefix_repeat_and_control_are_branch_relative(self):
        u = entry('u', None, type='message', message=dict(role='user', content='prompt'))
        a = entry('a', 'u', type='message', message=dict(assistant('toolUse'), api='dummy'))
        x = result('x', 'a')
        y = result('y', 'rx')
        z = result('z', 'a')
        b = entry('b', 'ry', type='message', message=dict(assistant('stop'), api='dummy'))
        c = entry('c', 'rz', type='message', message=dict(assistant('stop'), api='dummy'))
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            put(root / 's.jsonl', [H, u, a, x, y, b, z, c])
            report = study(root)
        context = report['context_assembly']['assistant_parent_prefix_by_prior_assistant_count']['all']
        self.assertEqual(context['counts']['with_repeated_toolResult'], 1)
        self.assertEqual(context['measurements']['repeat_toolResult_field_json_bytes']['sum'], field_bytes([]))
        self.assertEqual(report['control_flow']['assistant_transitions_by_user_presence']['without_user'],
                         {'toolUse → stop': 2})

    def test_execution_ends_out_of_persisted_order(self):
        report = join([event('start', 'x'), event('start', 'y'), event('end', 'y'), event('end', 'x')])
        self.assertEqual(report['anomalies'], {})
        self.assertEqual(report['counts']['end_order_differs_from_session_results'], 1)
        self.assertEqual(report['counts']['peak_open_spans'], 2)

    def test_parent_tagged_events_need_no_model_slot_or_persisted_result(self):
        report = join([dict(event('start', 'cm'), toolName='codemode', ts=10),
                       dict(event('start', 'nested'), parentToolCallId='cm', ts=11),
                       dict(event('update', 'nested'), parentToolCallId='cm', ts=12),
                       dict(event('end', 'nested'), parentToolCallId='cm', ts=16, durationMs=1),
                       dict(event('end', 'cm'), toolName='codemode', ts=20)])
        # 只有外层两行缺少对应槽；update 不计新调用，时钟差不替代 durationMs。
        self.assertEqual(report['anomalies'], {'ambiguous_or_missing_call_result_pair_events': 2})
        self.assertEqual(report['tool_event_fields']['rows_naming_codemode_parent'], 3)
        self.assertEqual(report['tool_event_fields']['ends_with_duration_ms'], 1)
        self.assertEqual(report['capture_start_to_end_ms']['min'], 5)
        self.assertEqual(report['counts']['starts'], 2)

    def test_only_complete_valid_batches_contribute_order(self):
        x = [event('start', 'x'), event('end', 'x')]
        y = [event('start', 'y'), event('end', 'y')]
        for anomaly, events, parent in [
                ('end_without_start', [*x, event('end', 'x')], 'rx'),
                ('duplicate_start', [event('start', 'x'), *x, *y], 'rx'),
                ('session_or_name_mismatch', [*x, dict(y[0], toolName='edit'), y[1]], 'rx'),
                ('error_flag_mismatch', [*x, y[0], dict(y[1], isError=True)], 'rx'),
                ('call_not_result_ancestor', [*x, *y], None)]:
            with self.subTest(anomaly=anomaly):
                report = join(events, parent)
                self.assertGreater(report['anomalies'][anomaly], 0)
                self.assertEqual(report['counts']['covered_multicall_batches'], 0)
        self.assertEqual(join(x)['counts']['covered_multicall_batches'], 0)

    def test_tool_comparisons_require_evidence_on_this_path(self):
        first = entry('a', None, type='message', message=dict(role='assistant', content=[read_call('x')]))
        again = entry('b', 'a', type='message', message=dict(role='assistant', content=[read_call('y')]))
        run = '12345678-1234-1234-1234-123456789abc'
        # start 与 v3 参数相同，但 sidecar 的 assistant 槽位不同；不能算三方一致。
        other = dict(read_call('x'), arguments={'path': 'other'})
        side = [dict(recordType='message', message=dict(role='assistant', content=[other])),
                dict(recordType='tool_start', toolCallId='x', toolName='read', argsPayload='{"path":"sample"}'),
                dict(recordType='tool_end', toolCallId='x', toolName='read', isError=False),
                dict(recordType='message', toolCallId='x', toolName='read', isError=False,
                     message=result('x', 'a')['message'])]
        with tempfile.TemporaryDirectory() as td:
            archive = Path(td) / 'data' / 'sessions' / 'sample'
            put(archive / 'session.jsonl', [H, first, result('x', 'a'), again, result('y', 'b')])
            put(archive / 'events.jsonl', [dict(x, version=1, runId=run, childIndex=0) for x in side])
            output = subprocess.check_output([sys.executable, Path(__file__).with_name('tool_study.py').resolve()], cwd=td)
        stats = json.loads(output)
        repeats = stats['v3']['top_level']['repeat']
        self.assertEqual(repeats['exact_prior_result_unavailable'], 1)
        self.assertNotIn('comparable_exact', repeats)
        self.assertEqual(stats['v1_sidecars_separate']['groups_v3_ID_pair_but_names_or_call_args_differ'], 1)

    def test_pair_index_compares_two_different_predecessors(self):
        def call(eid, parent, key, path):
            slot = dict(read_call(key), arguments={'path': path})
            return entry(eid, parent, type='message', message=dict(role='assistant', content=[slot]))

        # L6 是无回执的兄弟调用；L7 的两个合法前件分别是最近同参及最近同名。
        rows = [H, call('a', None, 'x', 'first'), result('x', 'a'),
                call('b', 'rx', 'y', 'second'), result('y', 'b'),
                call('s', 'rx', 'sibling', 'first'), call('c', 'ry', 'z', 'first'), result('z', 'c')]
        rows[4]['message']['details'] = None  # 显式 null 不等于无字段，不属于正文投影。
        with tempfile.TemporaryDirectory() as td:
            put(Path(td) / 'data/sessions/one/s.jsonl', rows)
            output = subprocess.check_output([sys.executable, Path(__file__).with_name('tool_study.py').resolve(),
                                              '--pair-index'], cwd=td)
        pairs = json.loads(output)
        self.assertEqual([(p['cohort'], p['calls'], p['results']) for p in pairs], [
            ('different_input_equal_result', [[2, 1], [4, 1]], [3, 5]),
            ('exact', [[2, 1], [7, 1]], [3, 8]),
            ('different_input_equal_result', [[4, 1], [7, 1]], [5, 8]),
        ])
        self.assertEqual([p['details'] for p in pairs], ['different', 'both_absent', 'different'])
        self.assertNotIn('first', output.decode())

    def test_compound_call_id_is_visible_in_task_index(self):
        self.assertEqual(callid('call_1234|fc_5678'), 'call_1234|fc_5678')
        self.assertEqual(callid('call_1234|private/path'), '?')


if __name__ == '__main__':
    unittest.main()
