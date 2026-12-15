"""Evaluate manually configured workflow gates without a scheduled database job."""
import json
from datetime import datetime, timezone

GATE_ACTIONS = {
    'summary': 'manual_gate_summary',
    'invoice_manage': 'manual_gate_invoice_manage',
    'invoice_upload': 'manual_gate_invoice_upload',
}
GLOBAL_GATE_COURIER = '__workflow_gate__'


def active_workflow_gates(rows, *, now=None):
    now = now or datetime.now(timezone.utc)
    if now.tzinfo is None:
        raise ValueError('The current time must include a time zone.')
    result = {}
    by_action = {row.get('action_key'): row for row in rows}
    for stage, action in GATE_ACTIONS.items():
        row = by_action.get(action) or {}
        locked = str(row.get('status') or '').lower() == 'done'
        unlock_at = None
        if locked and row.get('status_note'):
            try:
                value = json.loads(row['status_note'])
                unlock_at = value.get('unlockAt') if isinstance(value, dict) else None
                if unlock_at:
                    moment = datetime.fromisoformat(str(unlock_at).replace('Z', '+00:00'))
                    if moment.tzinfo is None:
                        raise ValueError('Time zone required')
                    locked = now < moment
            except (TypeError, ValueError, json.JSONDecodeError):
                # Invalid scheduling data never opens a gate prematurely.
                locked = True
                unlock_at = None
        result[stage] = {'locked': locked, 'unlockAt': unlock_at if locked else None}
    return result
