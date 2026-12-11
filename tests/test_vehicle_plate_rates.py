import unittest
from resources.vehicle_rate_rules import vehicle_route_price, validate_vehicle_rate

class PlateRates(unittest.TestCase):
    def test_exact_plate_dates_and_incomplete_metadata(self):
        rules=[dict(id="a",vehicle_plate="ABC123",route_type="normal",base_amount_huf=12000,vehicle_fee_huf=5000,valid_from="2026-11-01",is_active=True),
               dict(id="b",vehicle_plate="ABC123",route_type="normal",base_amount_huf=13000,vehicle_fee_huf=5500,valid_from="2026-12-01",is_active=True)]
        self.assertEqual(vehicle_route_price(rules,"2026-11-30","City",vehicle_plate="abc-123")["net"],7000)
        self.assertEqual(vehicle_route_price(rules,"2026-12-01","City",vehicle_plate="ABC123")["net"],7500)
        self.assertIsNone(vehicle_route_price(rules,"2026-12-01","City",vehicle_plate="UNKNOWN"))
        self.assertIsNone(vehicle_route_price(rules,"2026-10-31","City",vehicle_plate="ABC123"))
    def test_validation_pending_and_net(self):
        row=dict(vehicle_plate="abc-123",route_type="normal",base_amount_huf=12000,vehicle_fee_huf=5000,valid_from="2026-11-01",is_active=True)
        self.assertEqual(validate_vehicle_rate(row)["vehicle_plate"],"ABC123")
        with self.assertRaises(ValueError):validate_vehicle_rate({**row,"vehicle_fee_huf":13000})
        with self.assertRaises(ValueError):validate_vehicle_rate({**row,"base_amount_huf":None})
        validate_vehicle_rate({**row,"base_amount_huf":None,"vehicle_fee_huf":None,"is_active":False})
