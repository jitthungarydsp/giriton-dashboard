import io
import sys
import types
import unittest
from datetime import date
from pathlib import Path
from pypdf import PdfReader

if 'resources' not in sys.modules:
    package = types.ModuleType('resources')
    package.__path__ = [str(Path(__file__).resolve().parents[1] / 'resources')]
    sys.modules['resources'] = package
from resources.settlement_pdf import build_tig_breakdown, build_tig_pdf
from resources.november_invoice_example import november_income_invoice


class NovemberIncomePdfTests(unittest.TestCase):
    def test_income_example_has_separate_tip_and_no_deduction_or_grand_total(self):
        profile = {'id':'9288', 'name':'Teszt Futár', 'tax_number':'12345678-1-42',
                   'document_month':date(2026,11,1), 'tig_type':'AAM'}
        cards = [{'key':key,'amountHuf':value} for key,value in [
            ('base',125000),('tip',42250),('delay_bonus',39000),('compliance_bonus',39000),
            ('vehicle_fee',-75000),('device_fee',-3900)]]
        base = build_tig_breakdown(profile, {'payable':166350,'tip':42250,'cash':0})
        tig = november_income_invoice(base, {'hubPublished':True,'month':'2026-11','cards':cards}, build_tig_breakdown)
        document = build_tig_pdf(profile, {'payable':166350,'tip':42250,'cash':0}, tig)
        text = ' '.join(page.extract_text() or '' for page in PdfReader(io.BytesIO(document)).pages)
        for expected in ('VEVŐ','ELADÓ','Teljesítési időszak','T+8 nap','203 000 Ft','42 250 Ft','Borravaló'):
            self.assertIn(expected, text)
        for forbidden in ('166 350 Ft','78 900 Ft','245 250 Ft','Kiadási tételek'):
            self.assertNotIn(forbidden, text)


if __name__ == '__main__': unittest.main()
