from datetime import date
from importlib.util import module_from_spec, spec_from_file_location
from io import BytesIO
from pathlib import Path
import unittest

import pandas as pd

spec = spec_from_file_location("customer_rating_import", Path(__file__).resolve().parents[1] / "resources/customer_rating_import.py")
customer_rating_import = module_from_spec(spec)
spec.loader.exec_module(customer_rating_import)


def load_rules(*args):
    return pd.DataFrame([{"route_type":"normal","courier_amount_huf":500}])


class CustomerRatingUploadTest(unittest.TestCase):
    def setUp(self):
        self.grouped = pd.DataFrame({"courier_id": [2875, 6855], "driver_name": ["A", "B"],
            "rating_count": [136, 10], "average_rating": [4.912, 4.792]}, index=[7, 11])
        self.dashboard = pd.DataFrame({"Courier ID": [2875, 6855], "Futár": ["A", "B"], "Kör": [60, 20]})

    def finalize(self, data, dashboard):
        return customer_rating_import._finalize_customer_rating_value_rows(
            data, BytesIO(b"test"), date(2026, 10, 1), "Ratings", dashboard, load_rules)

    def test_missing_completed_routes_uses_dashboard_and_preserves_decimal_ratings(self):
        result = self.finalize(self.grouped, self.dashboard)
        self.assertEqual(result["completed_routes"].tolist(), [60, 20])
        self.assertEqual(result["average_rating"].tolist(), [4.912, 4.792])
        self.assertEqual(result["bonus_total_huf"].tolist(), [30000, 10000])

    def test_existing_counts_and_explicit_zero_keep_their_row_alignment(self):
        data = self.grouped.assign(completed_routes=[3, 0])
        result = self.finalize(data, pd.DataFrame())
        self.assertEqual(result["completed_routes"].tolist(), [3, 0])
        self.assertEqual(result["bonus_total_huf"].tolist(), [1500, 0])

    def test_missing_dashboard_does_not_invent_route_counts(self):
        result = self.finalize(self.grouped, pd.DataFrame())
        self.assertEqual(result["completed_routes"].tolist(), [0, 0])

    def test_monthly_workbook_only_imports_selected_month(self):
        uploaded = BytesIO()
        pd.DataFrame({
            "elszamolasi_honap": ["2026-10", "2026-11"],
            "futar_id": [2875, 2875],
            "futar_nev": ["A", "A"],
            "ugyfelertekeles_havi_atlag": [4.1, 4.9],
            "ertekeles_db": [1, 2],
        }).to_excel(uploaded, sheet_name="Feltoltes_havi", index=False, engine="openpyxl")
        result = customer_rating_import.parse_customer_rating_excel_v2(
            uploaded, date(2026, 11, 1), self.dashboard, load_rules)
        self.assertEqual(result["average_rating"].tolist(), [4.9])
        self.assertEqual(result["bonus_total_huf"].tolist(), [30000])
        with self.assertRaises(ValueError):
            customer_rating_import.parse_customer_rating_excel_v2(
                uploaded, date(2026, 12, 1), self.dashboard, load_rules)

    def test_supplied_october_workbook_read_only(self):
        source = Path(r"C:\Users\gbgyu\Downloads\JIT_2026.X.xlsx")
        if not source.exists():
            self.skipTest("Local reference workbook is not available")
        with source.open("rb") as uploaded:
            result = customer_rating_import.parse_customer_rating_excel_v2(uploaded, date(2026, 10, 1), self.dashboard, load_rules)
        self.assertEqual(len(result), 93)  # 102 couriers minus 9 without numeric ratings.
        self.assertEqual(set(result["worksheet_name"]), {"JITT_courier_ratings_2026-10"})
        racz = result.loc[result["courier_id"].eq("2875")].iloc[0]
        self.assertEqual(racz["average_rating"], 4.912)
        self.assertEqual(racz["completed_routes"], 60)


if __name__ == "__main__":
    unittest.main()
