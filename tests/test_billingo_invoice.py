import importlib.util
import unittest
from pathlib import Path


spec = importlib.util.spec_from_file_location("billingo_invoice", Path(__file__).parents[1] / "resources" / "billingo_invoice.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class BillingoInvoiceTest(unittest.TestCase):
    def setUp(self):
        self.tig = {
            "available": True,
            "buyer": {"performanceDate": "2026-12-23", "paymentDueDate": "2026-12-23"},
            "finalTotalHuf": 14700,
            "rows": [
                {"key": "transfer_service", "label": "Szállítási díj", "netHuf": 10000, "grossHuf": 12700, "vatLabel": "27%"},
                {"key": "tip", "label": "Borravaló", "netHuf": 2000, "grossHuf": 2000, "vatLabel": "TAM"},
                {"key": "cash_service", "netHuf": 5000, "grossHuf": 5000, "vatLabel": "AAM"},
            ],
        }

    def payload(self):
        return module.build_invoice_payload(self.tig, partner_id=1, block_id=2, vendor_id="jitt-7644-202611")

    def test_income_and_tip_are_invoiced_without_cash(self):
        payload = self.payload()
        self.assertEqual([row["unit_price"] for row in payload["items"]], [10000, 2000])
        self.assertEqual([row["vat"] for row in payload["items"]], ["27%", "TAM"])

    def test_mismatched_total_is_rejected(self):
        self.tig["finalTotalHuf"] = 10000
        with self.assertRaises(ValueError):
            self.payload()

    def test_missing_date_is_rejected(self):
        del self.tig["buyer"]["paymentDueDate"]
        with self.assertRaises(ValueError):
            self.payload()

    def test_duplicate_line_is_rejected(self):
        self.tig["rows"].append(self.tig["rows"][0])
        with self.assertRaises(ValueError):
            self.payload()


if __name__ == "__main__":
    unittest.main()
