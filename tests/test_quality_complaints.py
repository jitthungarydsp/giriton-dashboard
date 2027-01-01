import ast
import unittest
from datetime import date, datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from typing import Any


class ApiError(Exception):
    def __init__(self, status_code, detail):
        self.status_code = status_code


class QualityComplaintTest(unittest.TestCase):
    def function(self, db, user=None):
        tree = ast.parse((Path(__file__).resolve().parents[1] / 'pwa_api.py').read_text(encoding='utf-8'))
        node = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == 'create_quality_complaint')
        helper = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == 'create_quality_complaint_for_user')
        node.decorator_list = []
        ns = dict(Any=Any, QualityComplaintRequest=Any, Cookie=lambda **k: None, date=date,
                  datetime=SimpleNamespace(now=lambda tz: datetime(2026, 12, 6, tzinfo=tz)), LOCAL_TIMEZONE=timezone.utc,
                  require_user=lambda _: user or {'username': 'courier', 'courierId': '6498'},
                  quality_complaint_manager=lambda u: u.get('role') in {'admin', 'superadmin'},
                  workflow_view_user=lambda u, target: (dict(u, courierId=target, username='Kiválasztott futár'), True) if target else (u, False),
                  courier_identity=lambda u: (u['courierId'], u['username']),
                  parse_month=lambda m: date.fromisoformat(m + '-01'),
                  HTTPException=ApiError, supabase_rest=db, QUALITY_COMPLAINT_MONTH=date(2026,10,1))
        exec(compile(ast.Module(body=[helper, node], type_ignores=[]), 'quality_complaints', 'exec'), ns)
        return ns['create_quality_complaint']

    def payload(self, **changes):
        values = dict(request_id='request', courier='', month='2026-10', topic='lateShift',
                      message='Indoklás', items=[{'date': '2026-10-13', 'label': '08:45–13:15'}])
        return SimpleNamespace(**(values | changes))

    def test_identity_from_session_and_confirmed_insert(self):
        calls = []
        def db(method, table, **kwargs):
            calls.append((method, table, kwargs))
            return [{'id': 'saved', 'created_at': 'now'}]
        self.assertEqual(self.function(db)(self.payload())['id'], 'saved')
        self.assertEqual(calls[0][1], 'pwa_quality_complaints')
        self.assertEqual(calls[0][2]['payload']['courier_id'], '6498')
        self.assertEqual(calls[0][2]['payload']['affected_items'][0]['date'], '2026-10-13')
        self.assertTrue(calls[0][2]['payload']['affected_items'][0]['courierWritten'])

    def test_retry_reads_existing_record(self):
        calls = []
        def db(method, table, **kwargs):
            calls.append(method)
            return [] if method == 'POST' else [{'id': 'existing'}]
        self.assertEqual(self.function(db)(self.payload())['id'], 'existing')
        self.assertEqual(calls, ['POST', 'GET'])

    def test_admin_submission_uses_target_but_audits_actual_admin(self):
        calls = []
        def db(*args, **kwargs):
            calls.append(kwargs)
            return [{'id': 'saved'}]
        result = self.function(db, {'username': 'Admin', 'role': 'admin'})(self.payload(courier='7644'))
        self.assertTrue(result['ok'])
        record = calls[0]['payload']
        self.assertEqual(record['courier_id'], '7644')
        self.assertEqual(record['courier_name'], 'Kiválasztott futár')
        self.assertEqual(record['created_by'], 'Admin')
        self.assertFalse(record['affected_items'][0]['courierWritten'])

    def test_courier_cannot_submit_for_another_courier(self):
        fn = self.function(lambda *a, **k: self.fail('Unauthorized DB write'))
        with self.assertRaises(ApiError) as error:
            fn(self.payload(courier='7644'))
        self.assertEqual(error.exception.status_code, 403)

    def test_no_false_success_and_wrong_month_rejected(self):
        fn = self.function(lambda *a, **k: [])
        with self.assertRaises(ApiError) as error:
            fn(self.payload())
        self.assertEqual(error.exception.status_code, 502)
        with self.assertRaises(ApiError) as error:
            fn(self.payload(items=[{'date': '2026-11-01'}]))
        self.assertEqual(error.exception.status_code, 422)

    def test_mixed_days_rejected_before_database_write(self):
        fn = self.function(lambda *a, **k: self.fail('Mixed dates must not be saved'))
        with self.assertRaises(ApiError) as error:
            fn(self.payload(items=[{'date': '2026-10-13'}, {'date': '2026-10-14'}]))
        self.assertEqual(error.exception.status_code, 422)

    def test_december_route_complaint_is_saved_and_future_month_is_rejected(self):
        calls = []
        def db(method, table, **kwargs):
            calls.append(kwargs["payload"])
            return [{"id": "saved"}]
        fn = self.function(db)
        result = fn(self.payload(month="2026-12", topic="uncleanedTimeWindowLate",
                                 items=[{"date": "2026-12-04", "routeId": "1629393"}]))
        self.assertTrue(result["ok"])
        self.assertEqual(calls[0]["work_month"], "2026-12-01")
        self.assertEqual(calls[0]["affected_items"][0]["routeId"], "1629393")
        with self.assertRaises(ApiError) as error:
            fn(self.payload(month="2027-01", items=[{"date": "2027-01-01"}]))
        self.assertEqual(error.exception.status_code, 422)
        self.assertEqual(len(calls), 1)

    def test_multiple_routes_same_day_rejected_before_write(self):
        calls = []
        def db(*args, **kwargs):
            calls.append(kwargs['payload'])
            return [{'id': 'day-case'}]
        with self.assertRaises(ApiError) as error:
            self.function(db)(self.payload(topic='uncleanedTimeWindowLate', items=[{'date': '2026-10-13', 'routeId': '1'}, {'date': '2026-10-13', 'routeId': '2'}]))
        self.assertEqual(error.exception.status_code,422)
        self.assertEqual(calls,[])

    def test_route_is_required_and_cannot_contain_a_list(self):
        for route in ['', '1,2', '1 2', '1;2']:
            with self.assertRaises(ApiError) as error:
                self.function(lambda *a, **k: self.fail('Must reject before write'))(self.payload(topic='cleanedTimeWindowLate',items=[{'date':'2026-10-13','routeId':route}]))
            self.assertEqual(error.exception.status_code,422)

    def test_category_is_saved_on_every_affected_item(self):
        for category in ['Túra alatti késés', 'Futárbüntetés', 'Pénztárca/tankolás', 'Elszámolás', 'Jármű', 'Műszak']:
            calls = []
            def db(*args, **kwargs):
                calls.append(kwargs['payload'])
                return [{'id': 'category-case'}]
            self.function(db)(self.payload(category=category, items=[{'date': '2026-10-13', 'category': 'wrong'}]))
            self.assertEqual(calls[0]['affected_items'][0]['category'], category)

    def test_invalid_category_rejected_before_write(self):
        with self.assertRaises(ApiError) as error:
            self.function(lambda *a, **k: self.fail('Invalid category must not write'))(self.payload(category='unknown'))
        self.assertEqual(error.exception.status_code, 422)

    def test_legacy_request_gets_shift_category(self):
        calls = []
        def db(*args, **kwargs):
            calls.append(kwargs['payload'])
            return [{'id': 'legacy'}]
        self.function(db)(self.payload())
        self.assertEqual(calls[0]['affected_items'][0]['category'], 'Műszak')


class ComplaintManagementTest(unittest.TestCase):
    def functions(self, role, db):
        from uuid import UUID
        tree = ast.parse((Path(__file__).resolve().parents[1] / 'pwa_api.py').read_text(encoding='utf-8'))
        names = {'quality_complaint_manager', 'manage_quality_complaint', 'apply_quality_complaint_action', 'list_quality_complaints', 'own_quality_complaints'}
        nodes = [n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name in names]
        for node in nodes:
            node.decorator_list = []
            node.body = [statement for statement in node.body if not (isinstance(statement, ast.ImportFrom) and statement.module == 'resources.quality_complaint_decisions')]
        ns = dict(Any=Any, UUID=UUID, date=date, QualityComplaintActionRequest=Any,
                  Cookie=lambda **k: None, Query=lambda *args, **k: k.get('default'),
                  require_user=lambda _: {'username': 'Operator', 'role': role},
                  courier_identity=lambda _: ('6498', 'Futár'),
                  workflow_view_user=lambda user, courier: (user, False),
                  parse_month=lambda value: date.fromisoformat(value + '-01'),
                  load_setting=lambda name: '',
                  HTTPException=ApiError, supabase_rest=db, QUALITY_COMPLAINT_MONTH=date(2026,11,1),
                  attach_partner_decisions=lambda *args, **kwargs: None)
        exec(compile(ast.Module(body=nodes, type_ignores=[]), 'management', 'exec'), ns)
        return ns

    def test_admin_only_mutations(self):
        for role in ['courier', 'coordinator', 'hr']:
            ns = self.functions(role, lambda *a, **k: self.fail('Unauthorized DB write'))
            with self.assertRaises(ApiError) as error:
                ns['manage_quality_complaint']('id', SimpleNamespace(action='close', message='Válasz', reference=''))
            self.assertEqual(error.exception.status_code, 403)

    def test_close_requires_text_and_forward_requires_reference(self):
        ns = self.functions('admin', lambda *a, **k: self.fail('Invalid DB write'))
        for action in ['close', 'reply', 'forward']:
            with self.assertRaises(ApiError) as error:
                ns['manage_quality_complaint']('id', SimpleNamespace(action=action, message='', reference=''))
            self.assertEqual(error.exception.status_code, 422)

    def test_confirmed_admin_close_and_identity(self):
        calls = []
        def db(*args, **kwargs):
            calls.append((args, kwargs))
            return [{'id': 'id', 'status': 'closed'}]
        ns = self.functions('admin', db)
        result = ns['manage_quality_complaint']('id', SimpleNamespace(action='close', message='Megvizsgáltuk.', reference=''))
        self.assertTrue(result['ok'])
        self.assertEqual(calls[0][0], ('POST', 'rpc/pwa_manage_quality_complaint'))
        self.assertEqual(calls[0][1]['payload']['p_actor'], 'Operator')

    def test_courier_cannot_read_other_couriers(self):
        calls = []
        def db(*args, **kwargs):
            calls.append(kwargs)
            return []
        result = self.functions('courier', db)['list_quality_complaints']()
        self.assertFalse(result['canManage'])
        self.assertEqual(calls[0]['params']['courier_id'], 'eq.6498')

    def test_forwarded_history_includes_previously_forwarded_closed_cases(self):
        calls = []
        def db(*args, **kwargs):
            calls.append(kwargs)
            return []
        self.functions('admin', db)['list_quality_complaints'](status='forwarded-history')
        self.assertEqual(calls[0]['params']['or'], '(status.eq.forwarded,forwarded_at.not.is.null)')
        self.assertNotIn('status', calls[0]['params'])
        with self.assertRaises(ApiError):
            self.functions('courier', db)['list_quality_complaints'](status='forwarded-history')

    def test_monthly_statuses_are_scoped_even_for_admin(self):
        calls = []
        def db(*args, **kwargs):
            calls.append(kwargs)
            return [{'id': 'mine', 'status': 'forwarded'}]
        result = self.functions('admin', db)['own_quality_complaints']('2026-10')
        self.assertEqual(result['items'][0]['status'], 'forwarded')
        self.assertEqual(calls[0]['params']['courier_id'], 'eq.6498')
        self.assertEqual(calls[0]['params']['work_month'], 'eq.2026-10-01')


if __name__ == '__main__':
    unittest.main()
