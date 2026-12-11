"""Read the Hub's calculation; do not recalculate it or touch DevTest sessions."""
import base64
import hashlib
import hmac
import json
import time
from urllib.parse import urlparse


def load_hub_finance(url, secret, month, courier_id, get, *, preview=False):
    if not url:
        return None  # Deployment has not enabled the bridge.
    if urlparse(url).scheme != 'https' or not secret:
        raise ValueError('A Hub pénzügyi kapcsolat nincs megfelelően beállítva.')
    expires=int(time.time())+60
    payload=f'{month}:{courier_id}:{expires}'
    signature=base64.urlsafe_b64encode(hmac.new(('jitthub-pwa-finance-v1:'+secret).encode(),payload.encode(),hashlib.sha256).digest()).decode().rstrip('=')
    response=get(url.rstrip('/')+'/api/internal/pwa-finance',params={'month':month,'courier':courier_id},
        headers={'x-jitt-finance-expires':str(expires),'x-jitt-finance-signature':signature},timeout=60,allow_redirects=False)
    if response.status_code!=200:
        raise ValueError('A Hub elszámolási adatai most nem tölthetők be.')
    result=response.json()
    phase=result.get('phase','hidden')
    if phase=='hidden' and not preview:
        return unavailable(month,'A havi elszámolás még nincs megnyitva.',phase)
    if result.get('source')=='devtest':
        return {'useDevtest':True,'hubPhase':phase}
    breakdown=hub_financial_breakdown(result,month,courier_id)
    breakdown['hubPhase']=phase
    return breakdown


def unavailable(month,message,phase='hidden'):
    return {'available':False,'month':month,'totalPayableHuf':None,'cards':[],'complaintOptions':[],
        'source':'hub_live','hubPhase':phase,'message':message}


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
        return {'key':key,'label':label,'amountHuf':value,'note':note,'source':'hub_live','unavailable':value is None}
    def adjustment_items(category):
        return [item(category+':'+str(i),r.get('note') or category,r.get('amount'),r.get('date') or '') for i,r in enumerate(adjustments) if r.get('category')==category]
    def usage_items(key,entries):
        return [item(key+':'+str(i),r.get('label') or key,r.get('amount'),
            ' · '.join(filter(None,[f"{r['quantity']} {r.get('unit','')}" if r.get('quantity') is not None else '',r.get('note') or '']))) for i,r in enumerate(entries)]
    cards=[]
    def card(key,label,value,items=None,kind='huf',missing=0):
        cards.append({'key':key,'label':label,'amountHuf':value,'amountKind':kind,
            'unavailable':value is None,'tone':'total' if key=='payable' else 'info' if kind=='count' else 'income' if (value or 0)>=0 else 'deduction',
            'items':items if items is not None else [item(key,label,value)],'missingCount':missing})
    for key,label,field in [('orders','Rendelés','orders'),('routes','Kör','routes'),('normal_routes','Normál túra','normal'),
        ('highlighted_routes','Kiemelt túra','highlighted'),('express_normal_routes','Express normál','expressNormal'),('express_highlighted_routes','Express kiemelt','expressHighlighted')]:
        card(key,label,counts.get(field,row.get('total') if field=='routes' else None),[],kind='count')
    for key,label,field in [('base','Alapdíj','baseFeeHuf'),('tip','Borravaló','tipHuf'),('delay_bonus','Késedelmi díj','delayBonusHuf'),
        ('compliance_bonus','Túramegfelelés','complianceBonusHuf'),('address_bonus_kifli','Cím alapú bónusz' if month>='2026-11' else 'Szerződésen kívüli bónusz','extraBonusHuf'),
        ('loyalty_bonus','Lojalitás','loyaltyBonusHuf'),('customer_rating','Ügyfélértékelési bónusz','customerRatingBonusHuf'),('payable','Fizetendő','finalAmountHuf')]:
        card(key,label,row.get(field))
    card('correction_income','Korrekció +',row.get('correctionIncomeHuf',0),adjustment_items('correction_income'))
    card('correction_deduction','Korrekció -',negative(row.get('correctionDeductionHuf',0)),adjustment_items('correction_deduction'))
    card('kiflis_bonus_malus','Kiflis levonások / bónuszok',row.get('importedBonusMalusHuf'))
    card('bonus_malus','JITT bónusz / malus',(row.get('bonus') or 0)-(row.get('malus') or 0),adjustment_items('bonus')+adjustment_items('malus'))
    card('atm_effect','ATM hatás',row.get('atmEffectHuf'))
    card('vehicle_fee','Autóhasználati díj',negative(row.get('vehicleUsageFeeHuf')),usage_items('vehicle_fee',usage.get('vehicle') or []),missing=usage.get('missingVehicle',0))
    card('device_fee','Eszközhasználati díj',negative(row.get('deviceFeeHuf')),usage_items('device_fee',usage.get('device') or []),missing=usage.get('missingDevice',0))
    card('salary_advance','Fizetés előleg',negative(row.get('activeAdvanceHuf')))
    for key,label,field in [('reserve','Céltartalék 10%','targetReserveHuf'),('insurance_fee','Biztosítási díj','insuranceFeeHuf'),('previous_excel_balance','Előző havi egyenleg','previousBalanceHuf')]:
        card(key,label,row.get(field))
    card('bonus','Körbónusz',row.get('bonus'),adjustment_items('bonus'))
    card('malus','Körmalusz',negative(row.get('malus')),adjustment_items('malus'))
    card('other','Egyéb tételek',(row.get('otherEffectHuf') or 0)-(row.get('correctionIncomeHuf') or 0)+(row.get('correctionDeductionHuf') or 0))
    complete=row.get('finalAmountHuf') is not None
    return {'available':complete,'month':month,'source':'hub_live','sourceMode':row['source'],
        'sessionId':result.get('sessionId') or '', 'sourceSheet':result.get('fileName') or 'Hub API',
        'totalPayableHuf':row.get('finalAmountHuf'),'cards':cards,'complaintOptions':[r for c in cards if c['key']!='payable' for r in c['items'] if r['amountHuf'] is not None],
        'hubFingerprint':hashlib.sha256(json.dumps(row,sort_keys=True,ensure_ascii=False).encode()).hexdigest(),
        'message':'' if complete else 'Az elszámolásban még ellenőrizendő tételek vannak.'}
