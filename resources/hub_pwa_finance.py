"""Render persisted Hub snapshot rows; no Hub HTTP calls or recalculation."""
import hashlib
import json


def unavailable(month,message,phase='hidden'):
    return {'available':False,'month':month,'totalPayableHuf':None,'cards':[],'complaintOptions':[],
        'source':'settlement.courier_finance_snapshot','hubPhase':phase,'message':message}


def hub_financial_breakdown(result,month,courier_id):
    row=result.get('row')
    if not row:
        return unavailable(month,'Ehhez a hónaphoz nincs Hub elszámolás ennél a futárnál.',result.get('phase','hidden'))
    if str(row.get('courierId'))!=str(courier_id) or row.get('source') not in {'Excel','API'}:
        raise ValueError('Eltérő futár vagy hibás Hub-adatforrás.')
    usage=row.get('usageDetails') or {}
    counts=usage.get('counts') or {}
    adjustments=row.get('adjustments') or []
    def negative(value):return -abs(value) if value is not None else None
    def item(key,label,value,note=''):
        return {'key':key,'label':label,'amountHuf':value,'note':note,'source':'settlement.courier_finance_snapshot','unavailable':value is None}
    def adjustment_items(category):
        return [item(category+':'+str(i),r.get('note') or category,(-abs(r.get('amount',0)) if category in {'malus','correction_deduction'} else abs(r.get('amount',0)) if category=='bonus' else r.get('amount')),' · '.join(filter(None,[r.get('day') or r.get('date') or '', ('Érvényes: '+r['validFrom']+' – '+(r.get('validTo') or 'folyamatos')) if r.get('validFrom') else '']))) for i,r in enumerate(adjustments) if r.get('category')==category]
    def usage_items(key,entries):
        return [{**item(key+':'+str(i),r.get('label') or key,r.get('amount'),
            ' · '.join(filter(None,[f"{r['quantity']} {r.get('unit','')}" if r.get('quantity') is not None else '',r.get('note') or '']))), 'quantity':r.get('quantity'),'unit':r.get('unit'),'unitAmountHuf':r.get('unitAmountHuf')} for i,r in enumerate(entries)]
    cards=[]
    def card(key,label,value,items=None,kind='huf',missing=0):
        count_keys={'orders','routes','normal_routes','highlighted_routes','express_normal_routes','express_highlighted_routes','reserve_status'}
        manual=[r for r in row.get('manualCardItems',[]) if r['key']==key or key=='payable' and r['key'] not in count_keys or key=='bonus_malus' and r['key'] in {'bonus','malus'} or key=='bonus' and r['key']=='bonus_malus' or key=='correction_income' and r['key']=='payable']
        if manual:
            delta=sum(r.get('amount') or 0 for r in manual)
            if items is None:
                items=[item(key,label,value-delta if value is not None else None)]
            elif len(items)==1 and items[0].get('amountHuf')==value and key in {'customer_rating','payable'}:
                items=[{**items[0],'amountHuf':value-delta if value is not None else None}]
            elif not items and kind=='huf' and value is not None and value!=delta:
                items=[item(key,label,value-delta)]
            items=items+[{**item(str(r.get('id',key)),r['label'],r.get('amount'),r.get('note','')),'quantity':r.get('quantity'),'unit':r.get('unit',''),'isManual':True} for r in manual]
        cards.append({'key':key,'label':label,'amountHuf':value,'amountKind':kind,
            'unavailable':value is None,'tone':'total' if key=='payable' else 'info' if kind=='count' else 'income' if (value or 0)>=0 else 'deduction',
            'items':items if items is not None else [item(key,label,value)],'missingCount':missing})
    for key,label,field in [('orders','Rendelés','orders'),('routes','Kör','routes'),('normal_routes','Normál túra','normal'),
        ('highlighted_routes','Kiemelt túra','highlighted'),('express_normal_routes','Express normál','expressNormal'),('express_highlighted_routes','Express kiemelt','expressHighlighted')]:
        card(key,label,counts.get(field,row.get('total') if field=='routes' else None),[],kind='count')
    for key,label,field in [('base','Alapdíj','baseFeeHuf'),('tip','Borravaló','tipHuf'),('delay_bonus','Késedelmi díj','delayBonusHuf'),
        ('compliance_bonus','Túramegfelelés','complianceBonusHuf'),('address_bonus_kifli','Cím alapú bónusz' if month>='2026-11' else 'Szerződésen kívüli bónusz','extraBonusHuf'),
        ('loyalty_bonus','Lojalitás','loyaltyBonusHuf'),('customer_rating','Ügyfélértékelési bónusz','customerRatingBonusHuf'),('payable','Fizetendő','finalAmountHuf')]:
        detail=(usage.get("breakdowns") or {}).get(key)
        if key=='customer_rating':
            rating_note=' · '.join(filter(None,[('Átlagos ügyfélértékelés: '+str(row['customerRating'])) if row.get('customerRating') is not None else '',str(row.get('completed',row.get('total','')))+' teljesített túra']))
            card(key,label,row.get(field),[item(key,label,row.get(field),rating_note)])
        else:
            card(key,label,row.get(field),usage_items(key,detail) if detail is not None else None)
    card('correction_income','Korrekció +',row.get('correctionIncomeHuf',0),adjustment_items('correction_income'))
    card('correction_deduction','Korrekció -',negative(row.get('correctionDeductionHuf',0)),adjustment_items('correction_deduction'))
    card('kiflis_bonus_malus','Kiflis levonások / bónuszok',row.get('importedBonusMalusHuf'))
    card('bonus_malus','JITT bónusz / malus',(row.get('bonus') or 0)-(row.get('malus') or 0),adjustment_items('bonus')+adjustment_items('malus'))
    card('atm_effect','ATM hatás',row.get('atmEffectHuf'))
    card('vehicle_fee','Autóhasználati díj',negative(row.get('vehicleUsageFeeHuf')),usage_items('vehicle_fee',usage.get('vehicle') or []),missing=usage.get('missingVehicle',0))
    card('device_fee','Eszközhasználati díj',negative(row.get('deviceFeeHuf')),usage_items('device_fee',usage.get('device') or []),missing=usage.get('missingDevice',0))
    card('salary_advance','Fizetés előleg',negative(row.get('activeAdvanceHuf')))
    for key,label,field in [('reserve','Céltartalék 10%','targetReserveHuf'),('insurance_fee','Biztosítási díj','insuranceFeeHuf'),('previous_excel_balance','Előző havi egyenleg','previousBalanceHuf')]:
        card(key,label,negative(row.get(field)) if key in {'reserve','insurance_fee'} else row.get(field))
    card('bonus','Körbónusz',row.get('bonus'),adjustment_items('bonus'))
    card('malus','Körmalusz',negative(row.get('malus')),adjustment_items('malus'))
    card('other','Egyéb tételek',(row.get('otherEffectHuf') or 0)-(row.get('correctionIncomeHuf') or 0)+(row.get('correctionDeductionHuf') or 0))
    complete=row.get('finalAmountHuf') is not None
    return {'available':complete,'month':month,'source':'settlement.courier_finance_snapshot','sourceMode':row['source'],
        'sessionId':result.get('sessionId') or '', 'sourceSheet':result.get('fileName') or 'Hub API',
        'totalPayableHuf':row.get('finalAmountHuf'),'cards':cards,'complaintOptions':[r for c in cards if c['key']!='payable' for r in c['items'] if r['amountHuf'] is not None],
        'hubFingerprint':hashlib.sha256(json.dumps(row,sort_keys=True,ensure_ascii=False).encode()).hexdigest(),
        'message':'' if complete else 'Az elszámolásban még ellenőrizendő tételek vannak.'}
