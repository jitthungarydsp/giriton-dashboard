from datetime import date
from io import BytesIO
import unittest

import pandas as pd

from resources.hub_finance_workbook import normalize_finance_workbook
from resources.vehicle_rate_rules import vehicle_route_price


class HubFinanceWorkbookTest(unittest.TestCase):
    def workbook(self, duplicate=False):
        file = BytesIO()
        route = {"Location":"Budapest","Driver":"Teszt 1234 Elek","Route Unique ID":11,"e":"NORMAL",
                 "Date":date(2026,11,2),"Orders":12,"Tip":500,"License Plate":"ABC123",
                 "Intern / Extern Car":"Intern","Fixed Base Rate":99999,
                 "Delay Performance (dataport)":3000,"Compliance":1000,"Vehicle Fee":-6000,"Moblie fee":-300}
        with pd.ExcelWriter(file, engine="openpyxl") as writer:
            pd.DataFrame([route,route] if duplicate else [route]).to_excel(writer,sheet_name="All_JIT",index=False)
            pd.DataFrame([{"Driver":"Teszt 1234 Elek","Összesen":1500}]).to_excel(writer,sheet_name="Bonus Routes",index=False)
            pd.DataFrame([{"Driver":"Teszt 1234 Elek","Wallet deductions":-100}]).to_excel(writer,sheet_name="Wallet deducation",index=False)
            pd.DataFrame([{"Driver":"Pardi Ottó","Value":200}]).to_excel(writer,sheet_name="Claims of last month",index=False)
            pd.DataFrame([{"Driver":"Teszt 1234 Elek","Penalties":-90000}]).to_excel(writer,sheet_name="Panelties-NO",index=False)
        return file.getvalue()

    def people(self):
        return [{"courier_id":5836,"courier_name":"Pardi Ottó"},{"courier_id":5838,"courier_name":"Pardi Ottó"}]

    def test_isolated_normalization_and_explicit_name_match(self):
        result=normalize_finance_workbook(self.workbook(),"2026-11",self.people(),{"Pardi Ottó":"5836"})
        self.assertEqual(len(result["routes"]),1)
        route=result["routes"][0]
        self.assertEqual(route["sourceVehicleUsageFeeHuf"],6000)
        self.assertEqual(route["sourceDeviceFeeHuf"],300)
        self.assertNotIn("baseFeeHuf",route)  # Workbook base amounts never bypass shared pricing.
        adjustments={r["courierId"]:r for r in result["adjustments"]}
        self.assertEqual(adjustments["1234"]["deviceFeeHuf"],300)
        self.assertEqual(adjustments["1234"]["atmEffectHuf"],-100)
        self.assertEqual(adjustments["1234"]["extraBonusHuf"],1500)
        self.assertEqual(adjustments["5836"]["excelCreditHuf"],200)
        self.assertEqual(len(result["warnings"]),1)
        self.assertIn("NO",result["warnings"][0])

    def test_wrong_month_duplicate_route_and_ambiguous_name_are_rejected(self):
        for content,month,overrides in [
            (self.workbook(),"2026-12",{}),
            (self.workbook(True),"2026-11",{"Pardi Ottó":"5836"}),
            (self.workbook(),"2026-11",{}),
        ]:
            with self.assertRaises(ValueError):
                normalize_finance_workbook(content,month,self.people(),overrides)

    def test_shared_rate_amount_changes_apply_to_both_uses(self):
        rules=[{"id":"rule","vehicle_band":"kifli","route_type":"normal","base_amount_huf":9500,
                "vehicle_fee_huf":6000,"valid_from":"2026-11-01","priority":100}]
        args=("2026-11-02","City","SMALL",True,"Aktív",330)
        self.assertEqual(vehicle_route_price(rules,*args)["net"],3500)
        rules[0]["base_amount_huf"]=9800
        self.assertEqual(vehicle_route_price(rules,*args)["net"],3800)
        self.assertIsNone(vehicle_route_price(rules,"2026-10-31",*args[1:]))


if __name__=="__main__":
    unittest.main()
