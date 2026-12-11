"""Usage deductions from the selected DevTest import, independent of Hub uploads."""
from datetime import datetime
import json
import math
import re
import unicodedata

from resources.settlement_sheet_policy import excluded_from_settlement


def field_key(value):
    text = unicodedata.normalize('NFKD', str(value or '')).encode('ascii', 'ignore').decode().lower()
    return re.sub('[^a-z0-9]', '', text)


def usage_fee_values(payload):
    fields = {field_key(k): v for k, v in payload.items()}
    result = {}
    for key, aliases in {
        'vehicle_fee': ('vehiclefee', 'autohasznalatidij', 'jarmuhasznalatidij'),
        'device_fee': ('mobliefee', 'mobilefee', 'devicefee', 'eszkozhasznalatidij'),
    }.items():
        found = next((name for name in aliases if name in fields), None)
        if found is None:
            continue
        value = fields[found]
        try:
            number = float(str(value).replace('Ft', '').replace('\u00a0', '').replace(' ', '').replace(',', '.'))
        except (ValueError, TypeError) as exc:
            raise ValueError(f'Hibás vagy hiányzó Excel használati díj: {found}') from exc
        if not math.isfinite(number):
            raise ValueError(f'Hibás Excel használati díj: {found}')
        result[key] = abs(number)
    return result


def usage_fee_drilldown(routes, column):
    """Vehicle charges by plate; phone charges by distinct working days."""
    from collections import Counter
    if column == 'Autóhasználati díj':
        groups = {}
        for row in routes:
            if row.get(column) is None:
                continue
            plate = str(row.get('Rendszám') or '').strip().upper()
            identity = re.sub('[^A-Z0-9]', '', plate) or 'unknown'
            group = groups.setdefault(identity, {'label': plate or 'Ismeretlen rendszám', 'fees': []})
            group['fees'].append(float(row[column]))
        result = []
        for group in groups.values():
            counts = Counter(group['fees'])
            calculation = ' + '.join(f'{count} túra x {amount:,.0f} Ft'.replace(',', ' ')
                                     for amount, count in sorted(counts.items()))
            result.append({'Tétel': group['label'], 'Rendszám': group['label'],
                'Darab': len(group['fees']), 'Mértékegység': 'túra',
                'Összeg': sum(group['fees']), 'Számítás': calculation,
                'Megjegyzés': 'Excel Vehicle Fee'})
        return result
    daily = {}
    undated = 0.0
    for row in routes:
        if row.get(column) is None:
            continue
        day = str(row.get('Excel dátum') or '')[:10]
        if not day or day == '–':
            undated += float(row[column])
            continue
        daily[day] = daily.get(day, 0) + float(row[column])
    if not daily and not undated:
        return []
    counts = Counter(daily.values())
    calculation = ' + '.join(f'{count} nap x {amount:,.0f} Ft'.replace(',', ' ')
                             for amount, count in sorted(counts.items()))
    note = 'Azonos napon több túra is egy munkanapnak számít. Excel Moblie fee / Mobile fee.'
    if undated:
        note += ' Dátum nélküli díjtétel is szerepel az összegben.'
    return [{'Tétel': 'Mobiltelefon', 'Darab': len(daily), 'Mértékegység': 'nap',
             'Összeg': sum(daily.values()) + undated, 'Számítás': calculation, 'Megjegyzés': note}]


def aggregate_usage_fees(records, gross_price, fee_values=None):
    """Deduplicate routes and sum positive deductions; base stays before vehicle fee."""
    totals = {}
    seen = set()
    for record in records:
        if record.get('is_route_primary') is not True or excluded_from_settlement(record.get('source_sheet')):
            continue
        payload = record.get('normalized_data') or {}
        if isinstance(payload, str):
            payload = json.loads(payload)
        values = usage_fee_values(payload)
        if fee_values:
            values = fee_values(record,payload,values)
        fields = {field_key(k): v for k, v in payload.items()}
        from resources.customer_rating_import import _courier_id_key, _courier_match_key
        name = str(fields.get('driver') or fields.get('drivername') or fields.get('futar') or '')
        courier = _courier_id_key(fields.get('courierid') or fields.get('userid') or name)
        courier = courier if courier.isdigit() else ''
        identity = courier or _courier_match_key(name)
        if not identity:
            raise ValueError('A használati díjhoz nem azonosítható futár.')
        route_id = str(record.get('route_unique_id') or fields.get('routeuniqueid') or record.get('id'))
        if (identity, route_id) in seen:
            continue
        seen.add((identity, route_id))
        row = totals.setdefault(identity, {'courier_id': courier, 'courier_name': name,
            'vehicle_fee': 0.0, 'device_fee': 0.0, 'gross_base': 0.0, 'has_vehicle_fee': False, 'has_usage_fee': False, 'routes': []})
        row['vehicle_fee'] += values.get('vehicle_fee', 0)
        row['device_fee'] += values.get('device_fee', 0)
        row['has_vehicle_fee'] |= 'vehicle_fee' in values
        row['has_usage_fee'] |= bool(values)
        base = gross_price(record, payload, values)
        row['gross_base'] += base
        row['routes'].append({'route_id': route_id, 'base': base,
            'vehicle_fee': values.get('vehicle_fee', 0), 'device_fee': values.get('device_fee', 0)})
    return [row for row in totals.values() if row['has_usage_fee']]


def load_session_usage_fees(client, session_id, period_start=None, period_end=None, warehouse=None):
    if not session_id:
        return []
    records = []
    for offset in range(0, 100000, 500):
        batch = (client.schema('settlement').table('jit_row')
            .select('id,normalized_data,is_route_primary,route_unique_id,route_date,source_sheet,courier_base_rate_huf')
            .eq('session_id', session_id).eq('is_route_primary', True).order('id')
            .range(offset, offset + 499).execute().data or [])
        records.extend(batch)
        if len(batch) < 500:
            break
    else:
        raise ValueError('Túl sok túra a használati díjak beolvasásához.')
    selected = []
    for record in records:
        if excluded_from_settlement(record.get('source_sheet')):
            continue
        payload = record.get('normalized_data') or {}
        if isinstance(payload, str):
            payload = json.loads(payload)
        fields = {field_key(k): v for k, v in payload.items()}
        day = str(record.get('route_date') or fields.get('date') or '')[:10]
        if day and re.match(r'^\d{2}\.\d{2}\.\d{4}$', day):
            day = datetime.strptime(day, '%d.%m.%Y').date().isoformat()
        if period_start and day < str(period_start):
            continue
        if period_end and day > str(period_end):
            continue
        location = field_key(fields.get('location') or fields.get('warehousecode'))
        code = 'BUD2' if location in {'bud2', 'budaors'} else 'BUD1' if location in {'bud1', 'budapest'} else None
        if warehouse and warehouse != 'Összes' and code != warehouse:
            continue
        selected.append({**record, 'route_date': day})
    from resources.vehicle_rate_rules import load_vehicle_rate_catalog, normalized_vehicle_price
    rules, vehicles = load_vehicle_rate_catalog(client)

    plate_pricing = any(rule.get('vehicle_plate') for rule in rules)
    def fee_values(record,payload,values):
        if plate_pricing and record['route_date'] >= '2026-11-01':
            price = normalized_vehicle_price(payload,record['route_date'],rules,vehicles)
            if price is None:
                raise ValueError(f"Hiányzó rendszámonkénti díjszabály a túrához: {record.get('route_unique_id')}")
            return {**values,'vehicle_fee':price['fee']}
        return values

    def gross_price(record, payload, values):
        base = float(record.get('courier_base_rate_huf') or 0)
        if 'vehicle_fee' not in values or record['route_date'] < '2026-11-01':
            return base
        price = normalized_vehicle_price(payload, record['route_date'], rules, vehicles)
        if price is None:
            raise ValueError(f"Hiányzó alapdíj-paraméter a túrához: {record.get('route_unique_id')}")
        return price['base']

    result = aggregate_usage_fees(selected, gross_price, fee_values)
    unresolved = [row for row in result if not row['courier_id']]
    if unresolved:
        from resources.customer_rating_import import _courier_match_key
        people = {}
        for offset in range(0, 10000, 500):
            batch = (client.schema('public').table('courier_master').select('courier_id,courier_name')
                .order('courier_id').range(offset, offset + 499).execute().data or [])
            for person in batch:
                people.setdefault(_courier_match_key(person['courier_name']), set()).add(str(person['courier_id']))
            if len(batch) < 500:
                break
        for row in unresolved:
            matches = people.get(_courier_match_key(row['courier_name']), set())
            if len(matches) != 1:
                raise ValueError(f"Nem egyértelmű a használati díj futárja: {row['courier_name']}")
            row['courier_id'] = next(iter(matches))
    return result


def deduct_usage_fees_from_fresh_summary(client, session_id):
    """Run once immediately AFTER rebuilding the summary, never on a read path."""
    from resources.customer_rating_import import _courier_id_key, _courier_match_key
    fees = load_session_usage_fees(client, session_id)
    if not fees:
        return
    records = client.schema('settlement').table('courier_settlement_summary').select('id,courier_id,driver_name,payable_huf,other_expense_huf').eq('session_id', session_id).execute().data or []
    for record in records:
        candidates = [fee for fee in fees if fee['courier_id'] and fee['courier_id'] == _courier_id_key(record.get('courier_id'))]
        if not candidates:
            candidates = [fee for fee in fees if _courier_match_key(fee['courier_name']) == _courier_match_key(record.get('driver_name'))]
        if len(candidates) != 1:
            continue
        fee = candidates[0]['vehicle_fee'] + candidates[0]['device_fee']
        client.schema('settlement').table('courier_settlement_summary').update({
            'payable_huf': float(record.get('payable_huf') or 0) - fee,
            'other_expense_huf': float(record.get('other_expense_huf') or 0) + fee,
        }).eq('id', record['id']).eq('session_id', session_id).execute()
