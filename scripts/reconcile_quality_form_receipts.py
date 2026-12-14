"""Reconcile Google Forms receipts against uncertain quality complaint submissions."""
import argparse
import base64
from datetime import datetime, timezone
from email import policy
from email.parser import BytesParser
from email.utils import parseaddr
import json
import os
from pathlib import Path
import re
import tomllib
from urllib.parse import urlencode

from import_complaint_email_responses import gmail_reader, request_json, MAILBOXES, EXCLUDED_LABELS

SENDER = 'forms-receipts-noreply@google.com'
QUERY = 'from:forms-receipts-noreply@google.com newer_than:60d -in:sent -in:drafts -in:spam -in:trash'
CASE = re.compile(r'JITT\s+reklam[áa]ci[óo]\s*:\s*([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})', re.I)


def parse_receipt(message):
    if EXCLUDED_LABELS.intersection(message.get('labelIds', ())):
        return None
    raw = message['raw']
    mail = BytesParser(policy=policy.default).parsebytes(base64.urlsafe_b64decode(raw + '=' * (-len(raw) % 4)))
    if parseaddr(str(mail.get('From', '')))[1].casefold() != SENDER:
        return None
    # Trust Gmail's own authentication result, not a message's From header alone.
    auth = ' '.join(str(v) for v in mail.get_all('Authentication-Results', []) if str(v).lstrip().lower().startswith('mx.google.com;')).lower()
    if not re.search(r'dkim=pass\b[^;]*header\.i=@google\.com\b', auth) or not re.search(r'dmarc=pass\b[^;]*header\.from=google\.com\b', auth):
        return None
    subject = str(mail.get('Subject', '')).casefold()
    if not ('panasz' in subject and ('űrlap' in subject or 'urlap' in subject or 'form' in subject)):
        return None
    part = mail.get_body(preferencelist=('plain',))
    if not part:
        return None
    ids = {x.lower() for x in CASE.findall(part.get_content())}
    if len(ids) != 1:
        return None
    return {'id': ids.pop(), 'message_id': message['id'],
            'received_at': datetime.fromtimestamp(int(message['internalDate']) / 1000, timezone.utc)}


def reconcile(get, lookup, mark, *, mailbox, dry_run=False):
    stats = {'receipts': 0, 'matched': 0, 'updated': 0, 'skipped': 0, 'errors': 0}
    params = {'q': QUERY, 'maxResults': 100}
    seen = set()
    while True:
        page = get('messages', **params)
        for item in page.get('messages', []):
            receipt = parse_receipt(get('messages/' + item['id'], format='raw'))
            if not receipt or receipt['id'] in seen:
                continue
            seen.add(receipt['id']); stats['receipts'] += 1
            row = lookup(receipt['id'])
            if not row:
                stats['skipped'] += 1; continue
            delivery = row.get('delivery') or {}
            if isinstance(delivery, list):
                delivery = delivery[0] if len(delivery) == 1 else {}
            start = delivery.get('submit_started_at')
            if row.get('status') != 'open' or row.get('forwarded_at') or delivery.get('state') != 'uncertain' or not start:
                stats['skipped'] += 1; continue
            submitted = datetime.fromisoformat(start.replace('Z', '+00:00'))
            if submitted.tzinfo is None or receipt['received_at'] < submitted:
                stats['skipped'] += 1; continue
            stats['matched'] += 1
            if not dry_run:
                try:
                    mark(receipt, mailbox)
                    stats['updated'] += 1
                except RuntimeError as exc:
                    print('Failed to reconcile complaint', receipt['id'], str(exc))
                    stats['errors'] += 1
        if not page.get('nextPageToken'):
            return stats
        params['pageToken'] = page['nextPageToken']


def database(settings):
    key = settings['SUPABASE_SERVICE_ROLE_KEY']; base = settings['SUPABASE_URL'].rstrip('/') + '/rest/v1/'
    headers = {'apikey': key, 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json'}
    def lookup(case_id):
        params = {'select': 'id,status,forwarded_at,delivery:pwa_quality_complaint_deliveries(state,submit_started_at)', 'id': 'eq.' + case_id, 'limit': 1}
        rows = request_json('Supabase lookup', base + 'pwa_quality_complaints?' + urlencode(params), headers=headers)
        return rows[0] if rows else None
    def mark(receipt, mailbox):
        # The existing RPC locks the case and delivery guard rejects queued or processing work.
        reference = f"Google Forms e-mail-visszaigazolás: {mailbox}; Gmail ID: {receipt['message_id']}; érkezett: {receipt['received_at'].isoformat()}"
        payload = {'p_id': receipt['id'], 'p_action': 'forward', 'p_message': '', 'p_actor': 'gmail-receipt-reconciliation', 'p_reference': reference}
        result = request_json('Supabase update', base + 'rpc/pwa_manage_quality_complaint', headers=headers, data=json.dumps(payload).encode())
        if not result or result[0].get('status') != 'forwarded':
            raise RuntimeError('Forwarding could not be verified')
    return lookup, mark


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--mailbox', required=True, choices=MAILBOXES)
    parser.add_argument('--dry-run', action='store_true')
    args = parser.parse_args()
    secrets = Path(__file__).resolve().parents[1] / '.streamlit' / 'secrets.toml'
    local = tomllib.loads(secrets.read_text(encoding='utf-8')) if secrets.exists() else {}
    names = ['GMAIL_COMPLAINT_CLIENT_ID', 'GMAIL_COMPLAINT_CLIENT_SECRET', 'GMAIL_COMPLAINT_REFRESH_TOKEN', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']
    settings = {name: (os.getenv(name) or local.get(name) or '').strip() for name in names}
    if any(not value for value in settings.values()):
        parser.exit(1, 'Missing Gmail or Supabase configuration.\n')
    try:
        lookup, mark = database(settings)
        stats = reconcile(gmail_reader(settings, mailbox=args.mailbox), lookup, mark, mailbox=args.mailbox, dry_run=args.dry_run)
    except (RuntimeError, ValueError, KeyError) as exc:
        parser.exit(1, str(exc) + '\n')
    print('Mailbox:', args.mailbox, json.dumps(stats))
    if stats['errors']:
        parser.exit(1, 'Some receipts could not be reconciled.\n')

if __name__ == '__main__':
    main()
