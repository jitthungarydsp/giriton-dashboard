"""Send only newly queued Hub courier emails; uncertain delivery is never retried automatically."""
from datetime import datetime, timezone
import logging
from threading import Event, Thread

logger = logging.getLogger(__name__)


def deliver_pending(rest, send_template, read_template, limit=10):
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
            elif row['template_key'] == 'invoice_paid' and not str(row['variables'].get('invoice_number') or '').strip():
                state, error = 'skipped', 'missing_invoice_number'
            else:
                overrides = {}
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
                deliver_pending(rest, send_courier_template_email, read_template)
            except Exception:
                logger.warning('Hub courier email worker unavailable')
                delay = 60
            stop.wait(delay)
    Thread(target=run, name='hub-courier-email', daemon=True).start()
    return stop
