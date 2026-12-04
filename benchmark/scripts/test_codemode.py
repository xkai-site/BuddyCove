"""只读取指定证据行；不执行历史脚本或输出其参数。"""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from harness_stats import CodeModeResults, study
from test_reconstruction import H, assistant, entry, put


class CodeModeTest(unittest.TestCase):
    def test_two_producers_different_coverage_and_status(self):
        cm = CodeModeResults()
        result = dict(content=[], isError=False)
        # 有 UI 快照不表示 runtime 快照存在；模型 helper 并不需要走 executeTool。
        cm.observe(dict(result, details={'calls': [{'name': 'models.classify', 'status': 'ok'}]}))
        cm.observe(dict(result, nestedCalls={'calls': []}))
        cm.observe(dict(result, nestedCalls={'calls': [{'name': 'read', 'status': 'unfinished'}], 'complete': False},
                        details={'calls': [{'name': 'read', 'status': 'cancelled'}]}))
        report = cm.report()
        self.assertEqual(report['counts']['nested_complete_unknown'], 1)
        self.assertEqual(report['counts']['nested_complete_false'], 1)
        self.assertEqual(report['counts']['both_same_ordered_id_name_status'], 0)
        self.assertEqual(report['measurements']['nested_records_per_result']['n'], 2)
        self.assertEqual(report['statuses']['nested'], {'unfinished': 1})
        self.assertEqual(report['statuses']['details'], {'ok': 1, 'cancelled': 1})

    def test_top_slot_without_result_and_tool_usage_not_assistant_usage(self):
        usage = dict(input=7, output=2, reasoning=1, cacheRead=0, cacheWrite=0, totalTokens=9)
        a = dict(assistant('toolUse'), api='dummy', content=[
            dict(type='toolCall', name='codemode', id=k, arguments={'code': 'return 1'}) for k in ('x', 'y')])
        r = dict(role='toolResult', toolName='codemode', toolCallId='x', content=[], isError=False, usage=usage)
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            put(root / 's.jsonl', [H, entry('a', None, type='message', message=a), entry('r', 'a', type='message', message=r)])
            report = study(root)
        tools = report['tool_execution']
        self.assertEqual(tools['by_recorded_tool_name']['codemode']['counts']['usage_totalTokens'], 9)
        self.assertEqual(report['llm_api']['by_api']['dummy']['counts']['totalTokens'], 0)
        self.assertEqual(tools['codemode']['counts']['results'], 1)
        month = tools['codemode']['by_entry_month']['2000-01']
        self.assertEqual((month['codemode_slots'], month['assistant_with_codemode'], month['sessions_with_codemode_slot']), (2, 1, 1))

    def test_archive_incomplete_argument_and_absent_wrapper(self):
        root = Path(__file__).resolve().parents[2] / 'data/sessions'
        cases = [('01a22a21-53da-7701-9694-7b3dce946a44', 27, '3e1bcd57'),
                 ('01a2204a-8d91-74f4-92f3-56e74243b0a1', 98, 'd4c8722c')]
        cm = CodeModeResults()
        for sid, line, eid in cases:
            path, = root.glob(f'*/*_{sid}.jsonl')
            with path.open('rb') as f:
                e = json.loads(next(raw for i, raw in enumerate(f, 1) if i == line))
            self.assertEqual(e['id'], eid)
            self.assertEqual(e['message']['toolName'], 'codemode')
            cm.observe(e['message'])
        c = cm.report()['counts']
        self.assertEqual((c['details_calls_list'], c['nested_calls_list'], c['nested_complete_false']), (2, 1, 1))
        self.assertEqual((c['nested_arguments_present'], c['nested_arguments_bytes_present']), (3, 1))
        self.assertEqual((c['with_nested_error_and_parent_not_error'], c['both_same_ordered_id_name_status']), (1, 1))
        self.assertEqual(cm.report()['measurements']['nested_records_per_result']['min'], 4)
        self.assertEqual(cm.report()['measurements']['details_records_per_result']['min'], 0)
