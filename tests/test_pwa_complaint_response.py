import ast
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from uuid import NAMESPACE_URL, uuid5


ROOT = Path(__file__).resolve().parents[1]


def load_function(name, ns):
    tree = ast.parse((ROOT / "pwa_api.py").read_text(encoding="utf-8"))
    node = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == name)
    node.decorator_list = []
    exec(compile(ast.Module(body=[node], type_ignores=[]), "pwa_api.py", "exec"), ns)
    return ns[name]


class ComplaintResponseTest(unittest.TestCase):
    def test_november_followup_keeps_the_old_case_and_blocks_a_second_active_case(self):
        class ApiError(Exception):
            def __init__(self, status_code, detail):
                self.status_code = status_code
                super().__init__(detail)

        cases = []

        def rest(method, table, **kwargs):
            self.assertEqual(table, "peopleforce_complaints")
            if method == "GET":
                return cases[:1]
            self.assertEqual(method, "POST")
            self.assertEqual(kwargs["prefer"], "resolution=ignore-duplicates,return=representation")
            cases.insert(0, kwargs["payload"])
            return cases[:1]

        ns = {
            "ComplaintRequest": Any, "Cookie": lambda **kw: None, "HTTPException": ApiError,
            "require_user": lambda _: {}, "parse_month": lambda value: date.fromisoformat(value + "-01"),
            "require_workflow_month_allowed": lambda *_: None, "normalize_process_id": str,
            "courier_identity": lambda _: ("42", "Teszt Futár"),
            "read_workflow_rows": lambda *_: ([], [], list(cases)), "status_map": lambda *_: {},
            "november_courier_settlement": lambda *_: True,
            "build_financial_breakdown": lambda *_: {"hubPublished": True, "available": True, "hubPhase": "settlement_and_tig"},
            "workflow_done": lambda *_: False, "clean_text": lambda value, limit: value[:limit],
            "process_id_from_action_key": lambda _: "", "base_action_key": str,
            "process_action_key": lambda action, _: action, "supabase_rest": rest,
            "uuid5": uuid5, "NAMESPACE_URL": NAMESPACE_URL, "upsert_workflow_status": lambda *_: None,
            "build_workflow": lambda *_: {"complaints": list(cases)},
        }
        load_function("workflow_complaint_is_closed", ns)
        create = load_function("create_workflow_complaint", ns)
        for action, terminal in [("settlement", "closed"), ("tig", "resolved")]:
            with self.subTest(action=action):
                closed = {"id": "previous", "document_type": action, "status": terminal, "admin_response": "Korábbi válasz"}
                cases[:] = [closed]
                request = SimpleNamespace(action=action, month="2026-11", process="", categories=["Egyéb észrevétel"], message="Új eltérést találtam.")
                self.assertTrue(create(request)["ok"])
                self.assertEqual(cases[1], closed)
                self.assertNotEqual(cases[0]["id"], closed["id"])
                self.assertEqual(cases[0]["status"], "new")
                with self.assertRaises(ApiError) as error:
                    create(request)
                self.assertEqual(error.exception.status_code, 409)
                self.assertEqual(len(cases), 2)

    def test_a_response_document_belongs_to_its_original_complaint(self):
        find = load_function("find_workflow_complaint_response", {})
        response = {"title": "Reklamáció válasz (settlement) - closed-case"}
        self.assertEqual(find({"id": "closed-case"}, "settlement", [response], allow_legacy=False), response)
        self.assertIsNone(find({"id": "new-case"}, "settlement", [response], allow_legacy=False))
        legacy = {"title": "Reklamáció válasz (settlement)"}
        self.assertEqual(find({"id": "only-case"}, "settlement", [legacy], allow_legacy=True), legacy)

    def test_workflow_load_includes_saved_response_for_admin_and_courier(self):
        row = {"id": "complaint", "admin_response": "Megnéztük a foglalásokat.",
               "responded_by": "admin", "responded_at": "2026-10-17T12:00:00+00:00"}
        def read(method, table, **kwargs):
            self.assertEqual(method, "GET")
            if table == "peopleforce_complaints":
                columns = kwargs["params"]["select"].split(",")
                return [{key: value for key, value in row.items() if key in columns}]
            if table == "peopleforce_card_statuses":
                self.assertEqual(kwargs['params']['action_key'], 'not.like.internal_complaint_assignment:*')
                return [{'action_key': 'internal_complaint_assignment:case', 'status_note': 'internal email'}, {'action_key': 'settlement'}]
            return []
        ns = {"Any": Any, "date": date, "ThreadPoolExecutor": ThreadPoolExecutor,
              "supabase_rest": read, "courier_identity": lambda user: ("6206", "Hervai Olivér")}
        fn = load_function("read_workflow_rows", ns)
        _documents, statuses, complaints = fn({}, date(2026, 9, 1))
        self.assertEqual(complaints[0], row)
        self.assertEqual(statuses, [{'action_key': 'settlement'}], 'Internal assignee and mail data must never reach the courier workflow')

    def test_admin_save_confirms_written_response_before_reporting_success(self):
        calls = []
        class ApiError(Exception):
            def __init__(self, **kwargs): self.status_code = kwargs["status_code"]
        def read(method, table, **kwargs):
            calls.append((method, table, kwargs))
            if method == "GET":
                return [{"id": "complaint", "courier_id": "6206", "courier_name": "Hervai Olivér",
                         "document_month": "2026-09-01", "document_type": "settlement"}]
            self.assertEqual(kwargs["prefer"], "return=representation")
            return [{"id": "complaint", **kwargs["payload"]}]
        ns = {"date": date, "datetime": datetime, "timezone": timezone,
              "AdminComplaintUpdateRequest": Any, "Cookie": lambda **k: None,
              "HTTPException": ApiError, "require_user": lambda session: {"username": "admin"},
              "require_settlement_dashboard_admin": lambda user: user,
              "supabase_rest": read, "process_id_from_action_key": lambda value: "",
              "build_workflow": lambda *a, **k: {"ok": True}}
        fn = load_function("admin_update_workflow_complaint", ns)
        result = fn("complaint", SimpleNamespace(status="resolved", response="Válasz"))
        self.assertTrue(result["ok"])
        self.assertEqual(calls[1][2]["payload"]["admin_response"], "Válasz")
        self.assertTrue(all(table == "peopleforce_complaints" for _, table, _ in calls))
        ns["supabase_rest"] = lambda method, table, **kwargs: read(method, table, **kwargs) if method == "GET" else []
        with self.assertRaises(ApiError) as error:
            fn("complaint", SimpleNamespace(status="resolved", response="Válasz"))
        self.assertEqual(error.exception.status_code, 409)


if __name__ == "__main__":
    unittest.main()
