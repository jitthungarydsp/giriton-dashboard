"""Informational advances: never alter a published settlement's totals."""
from datetime import date


def add_settlement_advance_info(breakdown, month, courier_id, read):
    if month < date(2026, 12, 1) or not breakdown or not breakdown.get('available'):
        return breakdown
    limit = 10000
    end = date(month.year + (month.month == 12), month.month % 12 + 1, 1)
    common = {'courier_id': f'eq.{courier_id}', 'and': f'(start_date.gte.{month.isoformat()},start_date.lt.{end.isoformat()})', 'limit': str(limit), 'order': 'id.asc'}
    try:
        plans = read('GET', 'courier_salary_advance_plan', schema='settlement', params={**common, 'select': 'id,requested_amount_huf,start_date,status', 'status': 'in.(open,done)'})
        requests = read('GET', 'courier_salary_advance_request', schema='settlement', params={**common, 'select': 'id,requested_amount_huf,start_date,status,plan_id', 'plan_id': 'is.null', 'status': 'in.(approved,paid,closed)'})
        if not isinstance(plans, list) or not isinstance(requests, list) or len(plans) >= limit or len(requests) >= limit:
            raise ValueError('incomplete advance data')
        rows = [r for r in plans if r.get('status') in ('open', 'done')] + [r for r in requests if not r.get('plan_id') and r.get('status') in ('approved', 'paid', 'closed')]
        total = sum(int(r['requested_amount_huf']) for r in rows)
        if total < 0 or any(int(r['requested_amount_huf']) < 0 for r in rows):
            raise ValueError('invalid advance amount')
        card = {'key':'salary_advance_added', 'label':'Hozzáadott fizetési előleg', 'amountHuf':total, 'tone':'income', 'excludeFromTotal':True,
                'note':'Tájékoztató adat; nem része a bevétel és a kifizetendő összeg számításának. A kezdő hónap alapján.',
                'items':[{'key':f'advance:{i}', 'label':'Hozzáadott előleg', 'amountHuf':int(row['requested_amount_huf']), 'note':f"Kezdő dátum: {row.get('start_date') or '—'} · nem igazolja a banki kifizetést", 'excludeFromTotal':True} for i,row in enumerate(rows)]}
    except Exception:
        card = {'key':'salary_advance_added', 'label':'Hozzáadott fizetési előleg', 'amountHuf':None, 'tone':'income', 'unavailable':True, 'excludeFromTotal':True,
                'note':'Az előlegadatok jelenleg nem érhetők el.', 'items':[]}
    breakdown['cards'] = [c for c in breakdown.get('cards', []) if c.get('key') != 'salary_advance_added']
    position = next((i + 1 for i,c in enumerate(breakdown['cards']) if c.get('key') == 'base'), len(breakdown['cards']))
    breakdown['cards'].insert(position, card)
    return breakdown
