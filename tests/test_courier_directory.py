import unittest
from unittest.mock import Mock

from scripts.reconcile_courier_directory import apply_proposals, build_report, user_sheet_rows


class CourierDirectoryTests(unittest.TestCase):
    def test_only_unambiguous_missing_contacts_are_filled(self):
        master = [
            {"courier_id": 1001, "courier_name": "Minta Anna", "email": None},
            {"courier_id": 1002, "courier_name": "Minta Béla", "email": "existing@example.test"},
            {"courier_id": 1003, "courier_name": "Minta Cecil", "email": ""},
        ]
        sheet = list(user_sheet_rows(
            "Minta D1001 Anna,,,New@example.test\n"
            "Minta 1002 Béla,,,different@example.test\n"
            "Minta 1003 Cecil,,,shared@example.test\n"
            "Minta 1004 Dénes,,,shared@example.test\n"
            "Minta 1005 Eszter,,,unique@example.test\n"
        ))
        counts, issues, proposals = build_report(master, {"Google": sheet}, {"1004", "1005"}, {"1001"}, set())
        self.assertEqual([(action, identifier) for action, identifier, _, _ in proposals], [("email", "1001")])
        self.assertEqual(counts["email_conflict"], 1)
        self.assertEqual(counts["shared_email"], 2)
        self.assertNotIn("missing_portrait", issues["1001"])
        _, _, selected = build_report(master, {"Google": sheet}, {"1004", "1005"}, set(), {"1005"})
        self.assertEqual(selected[0][:3], ("insert", "1005", "unique@example.test"))
        db = Mock()
        db.request.return_value = [{"courier_id": 1001}]
        self.assertEqual(apply_proposals(db, proposals)["email"], 1)
        self.assertEqual(db.request.call_args.args[1]["email"], "is.null")
        self.assertEqual(set(db.request.call_args.kwargs["body"]), {"email", "updated_at"})


if __name__ == "__main__":
    unittest.main()
