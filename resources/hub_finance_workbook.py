"""Hub-only settlement workbook normalization. No DevTest sessions are modified."""
from collections import defaultdict
from datetime import date
from io import BytesIO
import math

import pandas as pd

from resources.customer_rating_import import _courier_id_key, _courier_match_key, _normalized_field_key
from resources.settlement_sheet_policy import excluded_from_settlement


def normalize_finance_workbook(content, month, people, courier_overrides=None):
    first = date.fromisoformat(month + "-01")
    names = defaultdict(set)
    for person in people:
        names[_courier_match_key(person["courier_name"])].add(str(person["courier_id"]))
    overrides = {_courier_match_key(name): str(courier) for name, courier in (courier_overrides or {}).items()}
    def identify(value):
        courier = _courier_id_key(value)
        if courier.isdigit():
            return courier
        matches = names.get(_courier_match_key(value), set())
        if not matches:
            tokens = set(_courier_match_key(value).split())
            if len(tokens) >= 2:
                matches = set().union(*(ids for name, ids in names.items() if tokens.issubset(set(name.split()))))
        override = overrides.get(_courier_match_key(value))
        if override and override in matches:
            return override
        if len(matches) != 1:
            raise ValueError(f"Nem azonosítható egyértelműen a futár: {value}")
        return next(iter(matches))
    def amount(value, label):
        if pd.isna(value):
            raise ValueError(f"Hiányzó érték: {label}")
        text = str(value).replace(" ", "").replace("Ft", "").replace(",", ".")
        try:
            result = float(text)
        except ValueError as exc:
            raise ValueError(f"Hibás összeg: {label}") from exc
        if not math.isfinite(result):
            raise ValueError(f"Hibás összeg: {label}")
        return result
    routes, warnings = [], []
    adjustments = defaultdict(lambda: {"atmEffectHuf": 0, "extraBonusHuf": 0, "deviceFeeHuf": 0, "excelCreditHuf": 0})
    seen = set()
    for sheet, frame in pd.read_excel(BytesIO(content), sheet_name=None).items():
        if excluded_from_settlement(sheet):
            warnings.append(f"Kizárt NO munkalap: {sheet}")
            continue
        columns = {_normalized_field_key(c): c for c in frame.columns}
        if {"driver", "routeuniqueid", "date", "tip", "licenseplate"}.issubset(columns):
            for _, row in frame.iterrows():
                if pd.isna(row[columns["routeuniqueid"]]):
                    continue
                work_date = pd.to_datetime(row[columns["date"]], errors="coerce")
                if pd.isna(work_date) or work_date.strftime("%Y-%m") != month:
                    raise ValueError(f"A túra dátuma eltér a kiválasztott hónaptól: {sheet}")
                courier = identify(row[columns["driver"]])
                route_id = _courier_id_key(row[columns["routeuniqueid"]])
                if not route_id.isdigit() or route_id in seen:
                    raise ValueError(f"Hibás vagy ismételt Route Unique ID: {route_id}")
                seen.add(route_id)
                layer_column = columns.get("e") or columns.get("routetype")
                layer = str(row[layer_column]).upper() if layer_column else ""
                if layer not in {"NORMAL", "CITY", "REGION", "REGIONAL", "EXPRESS", "EXP"}:
                    raise ValueError(f"Ismeretlen túratípus: {route_id}")
                location = str(row[columns["location"]]).upper()
                warehouse = "BUD2" if location in {"BUDAÖRS", "BUDAORS", "BUD2"} else "BUD1" if location in {"BUDAPEST", "BUD1"} else ""
                if not warehouse:
                    raise ValueError(f"Ismeretlen raktár: {location}")
                if "vehiclefee" not in columns:
                    raise ValueError("Hiányzó oszlop: Vehicle Fee")
                vehicle_fee = abs(amount(row[columns["vehiclefee"]], "Vehicle Fee"))
                breakdown = []
                for key, fee_type in [("delayperformancedataport", "delay_performance"), ("compliance", "compliance")]:
                    if key not in columns:
                        raise ValueError(f"Hiányzó bónuszoszlop: {key}")
                    breakdown.append({"feeType": fee_type, "amount": {"amount": amount(row[columns[key]], key), "currency": "HUF"}})
                ownership = str(row[columns["internexterncar"]]).strip().lower() if "internexterncar" in columns else ""
                device_column = columns.get("mobliefee") or columns.get("mobilefee")
                device = amount(row[device_column], "Moblie fee / Mobile fee") if device_column else 0
                adjustments[courier]["deviceFeeHuf"] += abs(device)
                routes.append({
                    "day": work_date.date().isoformat(), "warehouse": warehouse,
                    "courierId": courier, "courierName": str(row[columns["driver"]]),
                    "routeId": route_id, "routeLayer": layer,
                    "vehiclePlate": str(row[columns["licenseplate"]]).strip(),
                    "internalVehicle": True if ownership in {"intern", "internal"} else False if ownership in {"extern", "external"} else None,
                    "sourceVehicleUsageFeeHuf": vehicle_fee,
                    "sourceDeviceFeeHuf": abs(device),
                    "tipHuf": amount(row[columns["tip"]], "Tip"),
                    "orderCount": amount(row[columns["orders"]], "Orders") if "orders" in columns else 0,
                    "ruleBreakdown": breakdown,
                })
        elif "driver" in columns and ("walletdeductions" in columns or "osszesen" in columns):
            field = "walletdeductions" if "walletdeductions" in columns else "osszesen"
            for _, row in frame.iterrows():
                value = row[columns["driver"]]
                if pd.isna(value) or _normalized_field_key(value) in {"osszesen", "total"}:
                    continue
                courier = identify(value)
                value = amount(row[columns[field]], field)
                if field == "walletdeductions":
                    adjustments[courier]["atmEffectHuf"] -= abs(value)
                else:
                    adjustments[courier]["extraBonusHuf"] += value
        elif "driver" in columns and "value" in columns and "claims" in sheet.lower():
            for _, row in frame.iterrows():
                if pd.isna(row[columns["driver"]]):
                    continue
                courier = identify(row[columns["driver"]])
                adjustments[courier]["excelCreditHuf"] += amount(row[columns["value"]], "Claims Value")
        elif len(frame.dropna(how="all")):
            warnings.append(f"Feldolgozatlan munkalap: {sheet}")
    if not routes:
        raise ValueError("A fájl nem tartalmaz feldolgozható túrát a kiválasztott hónapra.")
    return {"routes": routes, "adjustments": [{"courierId": courier, **values} for courier, values in adjustments.items()], "warnings": warnings}
