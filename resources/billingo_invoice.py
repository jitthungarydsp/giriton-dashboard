"""Prepare Billingo invoice data from a published settlement.

This module deliberately does not issue invoices. The caller must enforce the
workflow, identify the account and reserve an idempotency key before posting.
"""

from datetime import date


def build_invoice_payload(tig, *, partner_id, block_id, vendor_id):
    if not tig.get("available"):
        raise ValueError("A számla alapjául szolgáló elszámolás nem érhető el.")
    if not partner_id or not block_id or not vendor_id:
        raise ValueError("Hiányzik a Billingo partner, számlatömb vagy azonosító.")
    buyer = tig.get("buyer") or {}
    try:
        fulfillment = date.fromisoformat(buyer["performanceDate"]).isoformat()
        due = date.fromisoformat(buyer["paymentDueDate"]).isoformat()
    except (ValueError, KeyError, TypeError) as exc:
        raise ValueError("Hiányzik a teljesítés vagy a fizetés dátuma.") from exc
    rows = [r for r in tig.get("rows", []) if r.get("key") in ("transfer_service", "tip")]
    if not rows or len({r.get("key") for r in rows}) != len(rows):
        raise ValueError("A számla tételei hiányosak vagy ismétlődnek.")
    items = []
    for row in rows:
        amount = row.get("netHuf")
        vat = row.get("vatLabel")
        if not isinstance(amount, int) or amount < 0 or vat not in ("AAM", "TAM", "27%"):
            raise ValueError("A számla egyik összege vagy áfakulcsa nem megfelelő.")
        if amount:
            items.append({"name": row.get("label"), "unit_price": amount,
                          "unit_price_type": "net", "quantity": 1,
                          "unit": "db", "vat": vat})
    if not items or sum(int(r.get("grossHuf") or 0) for r in rows) != tig.get("finalTotalHuf"):
        raise ValueError("A számlatételek nem egyeznek az elszámolással.")
    return {"vendor_id": str(vendor_id), "partner_id": int(partner_id),
            "block_id": int(block_id), "type": "invoice", "fulfillment_date": fulfillment,
            "due_date": due, "payment_method": "wire_transfer", "language": "hu",
            "currency": "HUF", "paid": False, "items": items}
