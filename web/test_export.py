"""发布边界与导出快照回归测试；只用聚合产物，不读 Session。"""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import export_data as export


class ExportTest(unittest.TestCase):
    def test_published_snapshot_is_current(self):
        published = export.OUTPUT.read_bytes()
        with TemporaryDirectory() as tmp:
            target = Path(tmp) / 'research.json'
            with patch.object(export, 'OUTPUT', target):
                export.main()
            self.assertEqual(published, target.read_bytes(), '请运行 python3 web/export_data.py')

    def test_codemode_uses_independent_record_sources_and_denominators(self):
        charts = json.loads(export.OUTPUT.read_bytes())['charts']
        tools = export.load('harness-stats.json')['tool_execution']
        cm = tools['codemode']
        parent = tools['by_recorded_tool_name']['codemode']
        display_size = cm['measurements']['details_records_per_result']
        runtime_size = cm['measurements']['nested_records_per_result']
        snapshots = charts['code-snapshots']['rows']
        self.assertEqual([r['value'] for r in snapshots[:3]],
                         [display_size['sum'], runtime_size['sum'], cm['counts']['both_same_ordered_id_name_status']])
        self.assertLess(runtime_size['n'], display_size['n'])
        self.assertEqual(sum(r['value'] for r in charts['code-nested-tools']['rows']), runtime_size['sum'])
        self.assertEqual(snapshots[4]['value'], parent['counts']['isError_true'])
        self.assertEqual(snapshots[5]['value'], cm['statuses']['nested']['error'])
        self.assertEqual(snapshots[6]['value'], cm['counts']['with_nested_error_and_parent_not_error'])
        self.assertEqual(snapshots[7]['value'], sum(e['tool_event_fields'].get('codemode_named_rows', 0)
                                                   for e in export.load('event-join.json')))
        self.assertIsNone(charts['code-output']['rows'][-1]['value'])
        self.assertIn('0 / 84', charts['code-output']['rows'][-1]['detail'])

        months = {r['label']: r for r in charts['code-months']['rows']}
        self.assertAlmostEqual(months['2026-11']['value'], 100 * 84 / 9382)
        self.assertAlmostEqual(months['2026-11']['secondValue'], 100 * 8 / 114)
        self.assertEqual(months['2026-10']['value'], 0)
        self.assertIsNone(months['2026-12']['value'])

    def test_task02_context_and_usage_fields(self):
        charts = json.loads(export.OUTPUT.read_bytes())['charts']
        stats = export.load('harness-stats.json')
        context = stats['context_assembly']['assistant_parent_prefix_by_prior_assistant_count']['all']
        declarations = charts['context-declarations']['rows']
        self.assertEqual(declarations[0]['value'], context['counts']['with_system_projection'])
        self.assertEqual(declarations[3]['value'], context['measurements']['resolved_tool_declarations']['p50'])
        api = stats['llm_api']
        usage = charts['api-reported-usage']['rows']
        self.assertEqual(usage[0]['value'], sum(g['counts']['totalTokens'] for g in api['by_api'].values()))
        self.assertEqual(usage[1]['value'], sum(g['counts']['reasoning'] for g in api['by_api'].values()))
        self.assertEqual(usage[2]['value'], api['non_assistant_usage']['compaction']['totalTokens'])
        self.assertEqual(usage[3]['value'], api['non_assistant_usage']['toolResult']['totalTokens'])

    def test_event_coverage_and_order_use_sidecar_subset(self):
        charts = json.loads(export.OUTPUT.read_bytes())['charts']
        events = export.load('event-join.json')
        coverage = charts['tools-event-coverage']['rows']
        self.assertEqual(coverage[0]['value'], sum(e['tool_event_fields']['with_capture_ts'] for e in events))
        self.assertEqual(coverage[1]['value'], 0)
        self.assertEqual(coverage[-1]['value'], sum(e['capture_start_to_end_ms']['n'] for e in events))
        order = charts['tools-event-order']['rows']
        self.assertEqual(order[0]['value'], sum(e['counts'].get('end_order_differs_from_session_results', 0) for e in events))
        self.assertEqual(sum(r['value'] for r in order), sum(e['counts'].get('covered_multicall_batches', 0) for e in events))

    def test_missing_measurement_is_not_zero(self):
        self.assertIsNone(export.ratio('无分母', 0, 0, '条')['value'])
        self.assertEqual(export.ratio('已观测', 0, 3, '条')['value'], 0)
        self.assertIsNone(export.quantile_row('无耗时', {'n': 0}, '条', 'ms')['value'])

    def test_api_aliases_and_new_categories_are_not_published(self):
        group = {'counts': {'assistant_records': 1, 'totalTokens': 4, 'input': 1, 'output': 2,
                            'cacheRead': 1, 'cacheWrite': 0}, 'duration_ms_when_present': {'n': 0}}
        api = {'by_api': {'private-api': group}, 'by_api_provider_model': {'private-api/private-provider/private-model': group}}
        charts = export.api_charts(api, 1, {'private-level': 1})
        self.assertNotIn('private-', json.dumps(charts, ensure_ascii=False))

    def test_tool_shares_use_independent_denominators(self):
        def group(slots, size):
            return {'counts': {'call_slots': slots, 'result_records': slots},
                    'measurements': {'result_content_json_bytes': {'sum': size}}}

        events = export.event_counts([])
        charts = export.tools_charts({'read': group(3, 10), 'edit': group(1, 90)}, events, 0)
        pair = next(chart for chart in charts if chart['id'] == 'tools-profile')
        self.assertEqual([(r['label'], r['value'], r['secondValue']) for r in pair['rows']],
                         [('read', 75, 10), ('edit', 25, 90)])


if __name__ == '__main__':
    unittest.main()
