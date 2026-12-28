"""Send only newly queued Hub courier emails; uncertain delivery is never retried automatically."""
from datetime import datetime, timezone
import logging
from threading import Event, Thread

logger = logging.getLogger(__name__)


def payment_notice(variables):
    if variables.get('notice_version') != 1:
        raise ValueError('missing_payment_notice')
    invoices = variables.get('company_invoice_numbers')
    efo_exempt = variables.get('efo_invoice_exempt') is True
    company_exempt = variables.get('company_invoice_exempt') is True and bool(str(variables.get('company_invoice_exemption_reason') or '').strip())
    income, expense, payable = (variables.get(k) for k in ('income_huf','expense_huf','payable_huf'))
    if not isinstance(invoices,list) or (not invoices and not (efo_exempt or company_exempt)) or any(not isinstance(n,str) or not n.strip() for n in invoices):
        raise ValueError('missing_invoice_numbers')
    if any(not isinstance(v,int) or isinstance(v,bool) for v in (income,expense,payable)) or income-expense != payable:
        raise ValueError('invalid_payment_amounts')
    if not str(variables.get('invoice_number') or '').strip() and not efo_exempt:
        raise ValueError('missing_income_invoice')
    money=lambda n: format(n, ',').replace(',', ' ')+' Ft'
    name=str(variables.get('payment_recipient_name') or 'Futár')
    month=str(variables.get('month') or '')
    subject=f'Elszámolási és kifizetési értesítő – {month}'
    body=(f'Szia {name}!\n\nA {month} havi elszámolásod alapján a bevételeid és a kapcsolódó kiadások különbözetét rögzítettük.\n\n'
          f'Bevételek összesen: {money(income)}\nKiadások összesen: {money(expense)}\n\n'
          f'Kifizetés rögzítve: {variables.get("payment_date", "")}\nBevételi számla sorszáma: {variables.get("invoice_number") or "EFO esetén nem szükséges"}\n'
          'Céges kiadási számlák sorszámai: '+(', '.join(invoices) if invoices else 'Nem szükséges')+'\n\n'
          'Az elszámolás részleteit és a kapcsolódó számlákat a futárfelületen találod. Ha kérdésed van, kérjük, jelezd nekünk.\n\n'
          'Üdvözlettel:\nJust in Time Transport Hungary Kft.')
    return subject, body


def deliver_pending(rest, send_template, read_template, limit=10, sender_address=None):
    sent = 0
    for _ in range(limit):
        rows = rest('POST', 'rpc/claim_hub_courier_email', schema='settlement', payload={}) or []
        if not rows:
            break
        row = rows[0]
        state, error = 'uncertain', ''
        try:
            if not read_template(row['template_key']).get('is_active', True):
                state = 'skipped'
            elif row['template_key'] == 'invoice_paid' and not str(row['variables'].get('invoice_number') or '').strip() and row['variables'].get('efo_invoice_exempt') is not True:
                state, error = 'skipped', 'missing_invoice_number'
            else:
                overrides = {}
                if row['template_key'] == 'invoice_paid' and row['variables'].get('notice_version') == 1:
                    if sender_address is None or str(sender_address()).strip().lower() != 'system@jitt.hu':
                        raise ValueError('payment_sender_not_system')
                    subject, body = payment_notice(row['variables'])
                    overrides = {'subject_override':subject, 'body_override':body}
                if row['template_key'] == 'free_text':
                    overrides = {'subject_override':row['variables']['custom_subject'], 'body_override':row['variables']['custom_body']}
                result = send_template(courier_id=row['courier_id'], courier_name=row['courier_name'],
                    template_key=row['template_key'], variables=row['variables'], sent_by=row['actor'], **overrides)
                if result.get('error'):
                    error = 'delivery_failed'
                else:
                    state = 'sent'
                    sent += 1
        except Exception as exc:
            error = type(exc).__name__
            logger.warning('Courier email delivery uncertain (id=%s)', row['id'])
        rest('PATCH', 'hub_courier_email_outbox', schema='settlement',
             params={'id':'eq.'+row['id'], 'state':'eq.sending'},
             payload={'state':state, 'finished_at':datetime.now(timezone.utc).isoformat(), 'error_type':error},
             prefer='return=minimal')
    return sent


def start_hub_courier_email_notifier(rest):
    stop = Event()
    def run():
        from resources.email_sender import smtp_config, DEFAULT_EMAIL_TEMPLATES
        from resources.email_templates_db import send_courier_template_email
        def read_template(key):
            rows = rest('GET', 'email_templates', schema='settlement', params={
                'template_key':'eq.'+key, 'select':'template_key,is_active', 'limit':'1'}) or []
            if rows:
                return rows[0]
            return {'is_active': key in DEFAULT_EMAIL_TEMPLATES}
        while not stop.is_set():
            delay = 15
            try:
                smtp_config()
                deliver_pending(rest, send_courier_template_email, read_template, sender_address=lambda: smtp_config()['from_email'])
            except Exception:
                logger.warning('Hub courier email worker unavailable')
                delay = 60
            stop.wait(delay)
    Thread(target=run, name='hub-courier-email', daemon=True).start()
    return stop
