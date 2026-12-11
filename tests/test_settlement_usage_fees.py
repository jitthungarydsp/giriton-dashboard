import ast
from datetime import date
from pathlib import Path
from types import SimpleNamespace
from typing import Any
import unittest

import pandas as pd
from resources.settlement_usage_fees import usage_fee_values, aggregate_usage_fees

ROOT = Path(__file__).resolve().parents[1]


def functions(file, names, namespace):
    nodes = [node for node in ast.parse((ROOT / file).read_text(encoding='utf-8')).body
             if isinstance(node, ast.FunctionDef) and node.name in names]
    for node in nodes:
        node.decorator_list = []
    exec(compile(ast.Module(body=nodes, type_ignores=[]), file, 'exec'), namespace)
    return namespace


class UsageFeeTests(unittest.TestCase):
    def test_expanded_cards_group_cars_by_plate_and_phone_by_working_days(self):
        from resources.settlement_usage_fees import usage_fee_drilldown
        routes = [
            {'Route ID': '11', 'Excel dátum': '2026-11-02', 'Rendszám': 'ABC-123',
             'Autóhasználati díj': -5200, 'Eszközhasználati díj': -300},
            {'Route ID': '12', 'Excel dátum': '2026-11-02', 'Rendszám': 'ABC123',
             'Autóhasználati díj': -2500, 'Eszközhasználati díj': -300},
            {'Route ID': '13', 'Excel dátum': '2026-11-03', 'Rendszám': 'XYZ789',
             'Autóhasználati díj': -5200, 'Eszközhasználati díj': -300},
        ]
        vehicle = usage_fee_drilldown(routes, 'Autóhasználati díj')
        phone = usage_fee_drilldown(routes, 'Eszközhasználati díj')
        self.assertEqual(len(vehicle), 2)
        self.assertEqual(vehicle[0]['Darab'], 2)
        self.assertEqual(vehicle[0]['Összeg'], -7700)
        self.assertEqual(phone[0]['Darab'], 2)  # Three routes, two distinct dates.
        self.assertEqual(phone[0]['Mértékegység'], 'nap')
        self.assertEqual(phone[0]['Összeg'], -900)
        self.assertIn('nap x', phone[0]['Számítás'])
        pwa = functions('pwa_api.py', {'snapshot_card_detail_items', 'snapshot_source_payload',
            'compact_snapshot_detail_items', 'snapshot_detail_item', 'amount_from_snapshot_detail_row',
            'snapshot_detail_rows_are_compact', 'format_snapshot_unit_amount'}, {
                'Any': Any, 'money_int': lambda value: round(float(value or 0)),
                'snapshot_manual_adjustment_details': lambda *args: [],
            })
        snapshot = {'sources': [{'source_key': 'card_drilldowns', 'payload': {
            'Autóhasználati díj': vehicle, 'Eszközhasználati díj': phone}}]}
        car_items = pwa['snapshot_card_detail_items'](snapshot, 'Autóhasználati díj', 'vehicle_fee')
        phone_items = pwa['snapshot_card_detail_items'](snapshot, 'Eszközhasználati díj', 'device_fee')
        self.assertEqual(len(car_items), 2)
        self.assertEqual(car_items[0]['label'], 'ABC-123')
        self.assertEqual(sum(item['amountHuf'] for item in car_items), -12900)
        self.assertEqual(len(phone_items), 1)
        self.assertEqual(phone_items[0]['amountHuf'], -900)
        self.assertIn('nap x', phone_items[0]['note'])

    def test_publishing_usage_fee_workbook_refreshes_pwa_snapshots(self):
        calls = []
        state = {'new_warehouse': 'Összes'}
        data = pd.DataFrame([{'Courier ID': '1234', 'Autóhasználati díj': 5200}])
        namespace = {
            'date': date, 'st': SimpleNamespace(session_state=state),
            'parse_month_option': lambda value: date.fromisoformat(value + '-01'),
            'month_bounds': lambda value: (value, date(2026, 11, 30)),
            'save_mobile_settlement_period_config': lambda *args: True,
            'clear_mobile_breakdown_override_cache': lambda: None,
            'load_excel_usage_fee_totals': lambda *args: [{'vehicle_fee': 5200}],
            'refresh_settlement_profile_data': lambda: calls.append('clear'),
            'build_settlement_overview_data': lambda *args: data,
            'save_devtest_finance_snapshots_for_rows': lambda *args, **kwargs: (
                calls.append((args, kwargs)) or {'failed': 0, 'processed': 1}),
        }
        functions('devtest.py', {'publish_excel_session_to_mobile_if_possible'}, namespace)
        self.assertTrue(namespace['publish_excel_session_to_mobile_if_possible']('2026-11', 'devtest-only', 'admin'))
        self.assertEqual(calls[0], 'clear')
        self.assertIs(calls[1][0][0], data)
        self.assertEqual(calls[1][0][4], 'devtest-only')
        self.assertTrue(calls[1][1]['fast_snapshot'])
        self.assertEqual(state['settlement_usage_fee_snapshot_refresh']['processed'], 1)

    def test_persisted_summary_refresh_deducts_excel_fees_once(self):
        from resources.settlement_parameters import recalculate_excel_base_rates

        route = {'id': 'route', 'route_unique_id': '11', 'route_date': '2026-11-02',
            'source_sheet': 'All_JIT', 'is_route_primary': True, 'courier_base_rate_huf': 5000,
            'normalized_data': {'Driver': 'Teszt 1234 Elek', 'e': 'NORMAL', 'License Plate': 'AORX412',
                'Intern / Extern Car': 'Extern', 'Vehicle Fee': -5200, 'Moblie fee': -300}}
        summary = {'id': 'summary', 'courier_id': '1234', 'driver_name': 'Teszt Elek',
                   'payable_huf': 10500, 'other_expense_huf': 0}
        data = {'jit_row': [route], 'courier_settlement_summary': [summary],
                'cfg_jitt_vehicle_rates': [{'id': 'rule', 'vehicle_band': 'l2_active_small', 'route_type': 'normal',
                    'base_amount_huf': 10000, 'vehicle_fee_huf': 5000, 'valid_from': '2026-11-01'}],
                'courier_hub_vehicle_raw': [{'registration_number': 'AORX412', 'list_response_json': {
                    'fridgeType': 'ACTIVE_330', 'size': 'SMALL', 'fridgeCapacityLiters': 330}}]}

        class Query:
            def __init__(self, table): self.table, self.patch, self.offset = table, None, 0
            def select(self, *args): return self
            def eq(self, *args): return self
            def is_(self, *args): return self
            def gte(self, *args): return self
            def order(self, *args): return self
            def range(self, start, end): self.offset = start; return self
            def update(self, patch): self.patch = patch; return self
            def execute(self):
                if self.table == 'recalculate_jitt_base_rates': route['courier_base_rate_huf'] = 5000
                if self.table == 'refresh_courier_settlement_summary':
                    summary.update(payable_huf=route['courier_base_rate_huf'] + 500, other_expense_huf=0)
                values = data.get(self.table, []) if self.offset == 0 else []
                if self.patch:
                    for row in values: row.update(self.patch)
                return SimpleNamespace(data=values)

        client = SimpleNamespace(schema=lambda schema: SimpleNamespace(
            table=lambda name: Query(name), rpc=lambda name, args: Query(name)))
        for _ in range(2):
            recalculate_excel_base_rates(client, 'only-devtest-session')
            self.assertEqual(route['courier_base_rate_huf'], 10000)
            self.assertEqual(summary['other_expense_huf'], 5500)
            self.assertEqual(summary['payable_huf'], 5000)
        # Once the plate tariff is configured, its fee replaces the workbook fee.
        data['cfg_jitt_vehicle_rates'][0].update(vehicle_plate='AORX412',vehicle_fee_huf=4500)
        recalculate_excel_base_rates(client, 'only-devtest-session')
        self.assertEqual(summary['other_expense_huf'], 4800)
        self.assertEqual(summary['payable_huf'], 5700)
        data['cfg_jitt_vehicle_rates'][0].pop('vehicle_plate')
        data['cfg_jitt_vehicle_rates'][0]['vehicle_fee_huf']=5000
        recalculate_excel_base_rates(client, 'only-devtest-session')
        # A name without an ID must never attach one charge to both namesakes.
        from resources.settlement_usage_fees import load_session_usage_fees
        route['normalized_data']['Driver'] = 'Pardi Ottó'
        data['courier_master'] = [{'courier_id': 5836, 'courier_name': 'Pardi Ottó'},
                                 {'courier_id': 5838, 'courier_name': 'Pardi Ottó'}]
        with self.assertRaisesRegex(ValueError, 'Nem egyértelmű'):
            load_session_usage_fees(client, 'only-devtest-session')
        self.assertEqual(summary['payable_huf'], 5000)
        data['courier_master'] = data['courier_master'][:1]
        self.assertEqual(load_session_usage_fees(client, 'only-devtest-session')[0]['courier_id'], '5836')

    def test_pwa_worksheet_preserves_fees_and_rejects_positive_deductions(self):
        from resources.pwa_finance_worksheet import prepare_worksheet
        values = {'base': 10000, 'tip': 500, 'vehicle_fee': -5200, 'device_fee': -300,
                  'income': 10500, 'deductions': -5500, 'payable': 5000}
        snapshot = {'id': 'snapshot', 'version': 1, 'courier_id': '1234', 'period_start': '2026-11-01',
                    'items': [{'section': 'finance', 'item_key': key, 'item_label': key,
                               'amount_kind': 'huf', 'amount_value': value} for key, value in values.items()]}
        result = prepare_worksheet(snapshot, [], [], 'Ellenőrzés')
        self.assertEqual(result['totals']['payable_total'], 5000)
        self.assertEqual(result['tig']['finalTotalHuf'], 5000)
        with self.assertRaises(ValueError):
            prepare_worksheet(snapshot, [{'key': 'vehicle_fee', 'amountHuf': 5200}], [], 'Hibás előjel')

    def test_source_signs_zero_aliases_and_invalid_amounts(self):
        self.assertEqual(usage_fee_values({'Vehicle Fee': -5200, 'Moblie fee': -300}),
                         {'vehicle_fee': 5200, 'device_fee': 300})
        self.assertEqual(usage_fee_values({'Vehicle Fee': 0, 'Mobile fee': 300}),
                         {'vehicle_fee': 0, 'device_fee': 300})
        self.assertEqual(usage_fee_values({'Tip': 123}), {})
        for value in (None, '', 'hibás', float('nan'), float('inf')):
            with self.assertRaises(ValueError):
                usage_fee_values({'Vehicle Fee': value})

    def test_primary_routes_exclude_no_sheets_and_deduplicate(self):
        row = {'id': '1', 'route_unique_id': '11', 'source_sheet': 'All_JIT',
               'is_route_primary': True, 'normalized_data': {'Driver': 'Teszt 1234 Elek',
                   'Vehicle Fee': -5200, 'Moblie fee': -300}}
        rows = [row, row, {**row, 'route_unique_id': '12', 'is_route_primary': False},
                {**row, 'route_unique_id': '13', 'source_sheet': 'Panelties-NO'},
                {**row, 'route_unique_id': '14', 'normalized_data': {'Driver': 'Teszt 1234 Elek'}}]
        totals = aggregate_usage_fees(rows, lambda record, payload, values: 10000)
        self.assertEqual(len(totals), 1)
        self.assertEqual(totals[0]['courier_id'], '1234')
        self.assertEqual(totals[0]['vehicle_fee'], 5200)
        self.assertEqual(totals[0]['device_fee'], 300)
        self.assertEqual(totals[0]['gross_base'], 20000)

    def mobile_functions(self):
        return functions('devtest.py', {'mobile_breakdown_rows_from_settlement_row',
            'recalculate_mobile_breakdown_totals', '_mobile_breakdown_amount', '_set_mobile_breakdown_row_amount'},
            {'parse_huf_value': lambda v: float(v or 0)})

    def test_fee_is_deducted_once_from_gross_base_through_snapshot_and_pwa(self):
        ns = self.mobile_functions()
        rows = ns['mobile_breakdown_rows_from_settlement_row']({
            'Nettó bevétel': 10000, 'Borravaló': 500, 'Autóhasználati díj': 5200,
            'Eszközhasználati díj': 300, 'Levonás': 5500, 'Kifizetendő': 5000})
        for _ in range(2):
            rows = ns['recalculate_mobile_breakdown_totals'](rows)
        values = {row['item_key']: row['amount_value'] for row in rows}
        self.assertEqual(values['vehicle_fee'], -5200)
        self.assertEqual(values['device_fee'], -300)
        self.assertEqual(values['payable'], 5000)
        self.assertEqual(values['deductions'], -5500)
        pwa = functions('pwa_api.py', {'build_financial_breakdown_from_snapshot', 'snapshot_item_map',
            'snapshot_items_by_section', 'snapshot_signed_item', 'signed_item'}, {
                'Any': Any, 'date': date, 'money_int': lambda v: round(float(v or 0)),
                'courier_identity': lambda user: ('1234', 'Teszt Elek'),
                'annotate_quality_financial_cards': lambda cards, notes: cards,
                'snapshot_card_detail_items': lambda *args: [],
            })
        snapshot = {'version': 1, 'items': [{**row, 'section': 'finance'} for row in rows]}
        result = pwa['build_financial_breakdown_from_snapshot']({}, date(2026, 11, 1), snapshot, include_quality_notes=False)
        cards = {card['key']: card for card in result['cards']}
        self.assertEqual(cards['vehicle_fee']['amountHuf'], -5200)
        self.assertEqual(cards['device_fee']['amountHuf'], -300)
        self.assertEqual(result['totalPayableHuf'], 5000)

    def test_overview_refresh_is_idempotent_and_restores_gross_base(self):
        ns = functions('devtest.py', {'apply_excel_usage_fee_totals'}, {
            'pd': pd, 'parse_huf_value': lambda v: float(v or 0),
            '_numeric_series': lambda frame, column: pd.to_numeric(frame.get(column, pd.Series(0, index=frame.index)), errors='coerce').fillna(0),
            'courier_usage_fee_totals': lambda *args: {'vehicle_fee': 5200, 'device_fee': 300, 'gross_base': 10000, 'has_vehicle_fee': True},
        })
        source = pd.DataFrame([{'Courier ID': '1234', 'Futár': 'Teszt Elek', 'Nettó bevétel': 5000,
                                'Levonás': 100, 'Kifizetendő': 4900}])
        result = ns['apply_excel_usage_fee_totals'](source, 'devtest-session')
        again = ns['apply_excel_usage_fee_totals'](result, 'devtest-session')
        self.assertEqual(result.iloc[0]['Kifizetendő'], 4400)
        self.assertEqual(result.iloc[0]['Levonás'], 5600)
        pd.testing.assert_frame_equal(result, again)


if __name__ == '__main__':
    unittest.main()
