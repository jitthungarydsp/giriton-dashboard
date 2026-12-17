"""Build the November invoice example from income, independently of expenses."""

INCOME_KEYS = frozenset({
    'base', 'tip', 'delay_bonus', 'compliance_bonus', 'address_bonus_kifli',
    'loyalty_bonus', 'customer_rating', 'bonus', 'correction_income',
})


def november_income_invoice(tig, financial, build_tig):
    if not financial.get('hubPublished') or financial.get('month') != '2026-11':
        return tig
    cards = {str(card.get('key') or ''): card for card in financial.get('cards') or []}
    # Missing amounts are not silently substituted with the net payable.
    if not any(key in cards and cards[key].get('amountHuf') is not None for key in INCOME_KEYS):
        return {**tig, 'available': False, 'rows': [], 'message': 'A bevételi tételek nem érhetők el a számlamintához.'}
    income = sum(int(round(float(cards[key].get('amountHuf') or 0))) for key in INCOME_KEYS if key in cards)
    tip = int(round(float((cards.get('tip') or {}).get('amountHuf') or 0)))
    generated = build_tig({'vat_status': 'ÁFÁS' if tig.get('taxMode') == 'vat' else 'AAM'},
                          {'payable': income, 'tip': tip, 'cash': 0})
    return {**tig, 'incomeOnlyExample': True, 'rows': generated['rows'], 'finalTotalHuf': generated['finalTotalHuf'],
            'transferServiceHuf': generated['transferServiceHuf'], 'tipHuf': generated['tipHuf'],
            'cashGrossHuf': 0, 'cashNetDeductionHuf': 0, 'cashVatHuf': 0}
