#!/usr/bin/env python3
"""Persist Courier Hub 28-day categorization snapshots for both warehouses."""
from __future__ import annotations

import argparse
import os
import time
from uuid import uuid4
from datetime import date, datetime, timedelta, timezone
from typing import Any
import requests

from sync_courier_financial_overview import (
    AUTH_REFRESH_STATUS_CODES, courier_hub_auth_configured, courier_hub_headers,
    refresh_courier_hub_headers, raise_for_response, supabase_headers,
)
from sync_courier_hub_performance_ranges import COURIER_HUB_BASE_URL, COURIER_HUB_DSP_ID, read_courier_refs_for_range, upsert


def snapshot_dates(end: date, weeks: int) -> list[date]:
    sunday = end - timedelta(days=(end.weekday() + 1) % 7)
    return sorted({end, *(sunday - timedelta(weeks=i) for i in range(weeks))})


def existing_snapshots(start: date, end: date) -> set[tuple[int, int, str]]:
    url = os.environ['SUPABASE_URL'].rstrip('/') + '/rest/v1/courier_hub_performance_detail'
    result: set[tuple[int, int, str]] = set()
    offset = 0
    while True:
        params = {'select':'courier_id,warehouse_id,requested_date', 'requested_date':f'gte.{start}',
                  'and':f'(requested_date.lte.{end})', 'dsp_id':f'eq.{COURIER_HUB_DSP_ID}', 'order':'requested_date.asc,courier_id.asc,warehouse_id.asc',
                  'limit':1000, 'offset':offset}
        response = requests.get(url, headers=supabase_headers(), params=params, timeout=60)
        raise_for_response(response, 'performance detail existing snapshots')
        rows = response.json()
        result.update((int(row['courier_id']), int(row['warehouse_id']), row['requested_date']) for row in rows)
        if len(rows) < 1000:
            return result
        offset += len(rows)


def fetch_detail(courier_id: int, warehouse_id: int, target: date) -> dict[str, Any]:
    url = f'{COURIER_HUB_BASE_URL}/external/performance/courier/{courier_id}/detail'
    params = {'date':target.isoformat(), 'dspId':COURIER_HUB_DSP_ID, 'warehouseId':warehouse_id}
    response = requests.get(url, params=params, headers=courier_hub_headers(), timeout=60)
    if response.status_code in AUTH_REFRESH_STATUS_CODES and refresh_courier_hub_headers():
        response = requests.get(url, params=params, headers=courier_hub_headers(), timeout=60)
    raise_for_response(response, 'performance detail')
    payload = response.json()
    if not isinstance(payload, dict) or not isinstance(payload.get('summary'), dict):
        raise ValueError('Invalid performance detail response')
    if str(payload['summary'].get('courierId')) != str(courier_id):
        raise ValueError('Performance detail courier mismatch')
    return payload


def sync_summary(end: date, warehouse: int, days: int, apply: bool) -> list[dict[str, Any]]:
    start = end.replace(day=1) if days == 0 else end - timedelta(days=days-1)
    url = f'{COURIER_HUB_BASE_URL}/external/performance/dsp/JIT/couriers'
    params = {'dateFrom':start.isoformat(), 'dateTo':end.isoformat(), 'dspId':COURIER_HUB_DSP_ID, 'warehouseId':warehouse}
    response = requests.get(url, params=params, headers=courier_hub_headers(), timeout=60)
    if response.status_code in AUTH_REFRESH_STATUS_CODES and refresh_courier_hub_headers():
        response = requests.get(url, params=params, headers=courier_hub_headers(), timeout=60)
    raise_for_response(response, 'performance summary')
    payload = response.json()
    if not isinstance(payload, dict) or not isinstance(payload.get('couriers'), list) or not payload['couriers']:
        raise ValueError('Empty or invalid summary; existing snapshot preserved')
    now = datetime.now(timezone.utc).isoformat()
    row = {'source_name':'courier_hub_performance_couriers','dsp_code':'JIT','dsp_id':COURIER_HUB_DSP_ID,
           'warehouse_id':warehouse,'warehouse_code':f'BUD{warehouse}','date_from':start.isoformat(),
           'date_to':end.isoformat(),'request_url':response.url,'status_code':200,'response_json':payload,
           'fetched_at':now,'updated_at':now,'fetch_batch_id':str(uuid4())}
    if apply:
        upsert(f'raw_jitt_invoice_perf_bud{warehouse}',row,'source_name,dsp_code,dsp_id,warehouse_id,date_from,date_to')
    return [{'courier_id':int(item['courierId']), 'warehouse_id':warehouse, 'courier_name':str(item.get('courierName') or '')} for item in payload['couriers'] if str(item.get('courierId') or '').isdigit()]


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument('--date', default=date.today().isoformat())
    parser.add_argument('--weeks', type=int, default=4)
    parser.add_argument('--courier-id', type=int)
    parser.add_argument('--warehouse-id', type=int, choices=[1, 2])
    parser.add_argument('--apply', action='store_true')
    parser.add_argument('--force', action='store_true')
    parser.add_argument('--sleep', type=float, default=.15)
    args = parser.parse_args()
    end = date.fromisoformat(args.date)
    if not 0 <= args.weeks <= 52:
        parser.error('--weeks must be between 0 and 52')
    if not courier_hub_auth_configured():
        raise RuntimeError('Courier Hub authentication is not configured')
    dates = snapshot_dates(end, args.weeks)
    refs = read_courier_refs_for_range(min(dates)-timedelta(days=28), end, args.courier_id, args.warehouse_id)
    existing = existing_snapshots(min(dates), end)
    failed = written = skipped = 0
    summary_refs = []
    for warehouse in ([args.warehouse_id] if args.warehouse_id else [1, 2]):
        for days in (7, 30, 0):
            try:
                summary_refs.extend(sync_summary(end, warehouse, days, args.apply))
            except Exception as exc:
                failed += 1
                print(f'Failed summary warehouse={warehouse} days={days}: {type(exc).__name__}', flush=True)
    combined = {(int(item['warehouse_id']), int(item['courier_id'])):item for item in refs}
    for item in summary_refs:
        if not args.courier_id or item['courier_id'] == args.courier_id:
            combined[(item['warehouse_id'],item['courier_id'])] = item
    refs = list(combined.values())
    for target in dates:
        for ref in refs:
            courier, warehouse = int(ref['courier_id']), int(ref['warehouse_id'])
            if not args.force and target != end and (courier, warehouse, target.isoformat()) in existing:
                skipped += 1
                continue
            try:
                payload = fetch_detail(courier, warehouse, target)
                now = datetime.now(timezone.utc).isoformat()
                row = {'courier_id':courier, 'warehouse_id':warehouse, 'dsp_id':COURIER_HUB_DSP_ID,
                       'requested_date':target.isoformat(), 'calculation_date':payload.get('calculationDate'),
                       'evaluation_days':payload.get('evaluationDays'), 'response_json':payload,
                       'fetched_at':now, 'updated_at':now}
                if args.apply:
                    upsert('courier_hub_performance_detail', row, 'courier_id,warehouse_id,dsp_id,requested_date')
                    written += 1
            except Exception as exc:
                failed += 1
                print(f'Failed detail courier={courier} warehouse={warehouse} date={target}: {type(exc).__name__}', flush=True)
            if args.sleep > 0:
                time.sleep(args.sleep)
    print(f'Performance details: dates={len(dates)} couriers={len(refs)} saved={written} skipped={skipped} failed={failed}', flush=True)
    return int(bool(failed))


if __name__ == '__main__':
    raise SystemExit(main())
