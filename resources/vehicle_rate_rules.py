"""Shared date-effective vehicle rates used by DevTest and Hub."""
import re
from datetime import date
import math

TABLE = "cfg_jitt_vehicle_rates"


def validate_vehicle_rate(payload):
    result = dict(payload)
    result["vehicle_plate"] = plate_key(result.get("vehicle_plate")) or None
    if not result["vehicle_plate"] and result.get("vehicle_band") not in {"kifli","l1_passive","l2_passive","l2_active_small","l2_active_large"}:
        raise ValueError("Ismeretlen járműsáv.")
    if result.get("route_type") not in {"normal","regional","express"}:
        raise ValueError("Ismeretlen túratípus.")
    for field in ("base_amount_huf", "vehicle_fee_huf"):
        value = result[field]
        if value is None and not result.get("is_active", True):
            continue
        if isinstance(value, bool) or not isinstance(value, (int,float)) or not math.isfinite(value) or value < 0 or int(value) != value:
            raise ValueError("A díj nemnegatív egész forintösszeg legyen.")
    if result["base_amount_huf"] is not None and result["vehicle_fee_huf"] is not None and result["base_amount_huf"] < result["vehicle_fee_huf"]:
        raise ValueError("Az alapdíj nem lehet kisebb az autóhasználati díjnál.")
    start = date.fromisoformat(str(result["valid_from"]))
    if result.get("valid_to") and date.fromisoformat(str(result["valid_to"])) < start:
        raise ValueError("Érvénytelen érvényességi időszak.")
    return {key: result.get(key) for key in ("vehicle_plate","vehicle_band","route_type","base_amount_huf","vehicle_fee_huf",
        "valid_from","valid_to","priority","is_active","note")}


def plate_key(value):
    return re.sub(r"[^A-Z0-9]", "", str(value or "").upper())


def vehicle_route_price(rules, work_date, route_type, size=None, internal=None, fridge_type=None, capacity=None, vehicle_plate=None):
    day = str(work_date)[:10]
    route = str(route_type).lower()
    route = {"city":"normal","normál":"normal","régió":"regional","regionális":"regional","region":"regional","expressz":"express","exp":"express"}.get(route,route)
    # Once a plate catalogue exists, an unconfigured vehicle must stay unpriced.
    if any(rule.get("vehicle_plate") for rule in rules):
        matches = [rule for rule in rules if plate_key(rule.get("vehicle_plate")) == plate_key(vehicle_plate)
            and plate_key(vehicle_plate) and rule.get("route_type") == route
            and rule.get("is_active", True) and not rule.get("deleted_at")
            and day >= str(rule["valid_from"]) and (not rule.get("valid_to") or day <= str(rule["valid_to"]))]
        matches.sort(key=lambda r:(r.get("priority",100),-date.fromisoformat(str(r["valid_from"])).toordinal(),str(r.get("id",""))))
        if not matches or matches[0].get("base_amount_huf") is None or matches[0].get("vehicle_fee_huf") is None:
            return None
        rule = matches[0]
        base, fee = int(rule["base_amount_huf"]), int(rule["vehicle_fee_huf"])
        return {"base":base,"fee":fee,"net":base-fee,"rule_id":rule.get("id")}
    own_fleet = internal is False or str(internal).lower() in {"false","extern","external"}
    kifli = internal is True or str(internal).lower() in {"true","intern","internal"}
    if not own_fleet and not kifli:
        return None
    size = str(size or "").upper()
    if (own_fleet and fridge_type == "Aktív") or size in {"MEDIUM", "LARGE", "L2"}:
        category = "L2"
    elif size in {"SMALL", "L1"}:
        category = "L1"
    else:
        category = ""
    if capacity in (None,""):
        below = True
    else:
        try:
            liters=float(str(capacity).replace(",","."))
            below = liters < 1000 if math.isfinite(liters) and liters > 0 else None
        except ValueError:
            below=None
    if kifli:
        band = "kifli"
    elif category == "L1" and fridge_type == "Passzív":
        band = "l1_passive"
    elif category == "L2" and fridge_type == "Passzív" and below:
        band = "l2_passive"
    elif category == "L2" and fridge_type == "Aktív" and below is not None:
        band = "l2_active_small" if below else "l2_active_large"
    else:
        return None
    for rule in sorted(rules,key=lambda r:(r.get("priority",100),-date.fromisoformat(str(r["valid_from"])).toordinal(),str(r.get("id","")))):
        if rule.get("vehicle_band")!=band or rule.get("route_type")!=route or not rule.get("is_active",True) or rule.get("deleted_at"):
            continue
        if day < str(rule["valid_from"]) or (rule.get("valid_to") and day > str(rule["valid_to"])):
            continue
        base=int(rule["base_amount_huf"])
        fee=int(rule["vehicle_fee_huf"])
        return {"base":base,"fee":fee,"net":base-fee,"rule_id":rule.get("id")}
    return None


def load_vehicle_rate_catalog(client):
    import re
    try:
        rules = client.schema("settlement").table(TABLE).select("*").is_("deleted_at", "null").execute().data or []
    except Exception as exc:
        if any(code in str(exc) for code in ("PGRST205", "42P01")):
            return [], {}
        raise
    vehicles = []
    for offset in range(0, 10000, 500):
        batch = (client.schema("public").table("courier_hub_vehicle_raw")
                 .select("registration_number,list_response_json,detail_response_json,warehouse_id,removed")
                 .eq("dsp_id",8).order("removed").order("vehicle_id").order("warehouse_id")
                 .range(offset,offset+499).execute().data or [])
        vehicles.extend(batch)
        if len(batch)<500:
            break
    plate_key=lambda value: re.sub(r"[^A-Z0-9]","",str(value or "").upper())
    by_plate={}
    for vehicle in vehicles:
        by_plate.setdefault(plate_key(vehicle["registration_number"]),vehicle)
    return rules, by_plate


def normalized_vehicle_price(data, day, rules, by_plate):
    import re
    from resources.settlement_usage_fees import field_key
    fields = {field_key(k): v for k, v in data.items()}
    plate = re.sub(r"[^A-Z0-9]", "", str(fields.get("licenseplate") or fields.get("vehicleplate") or "").upper())
    vehicle = by_plate.get(plate, {})
    config = vehicle.get("list_response_json") or {}
    detail = (vehicle.get("detail_response_json") or {}).get("vehicle") or {}
    fridge = str(config.get("fridgeType") or detail.get("fridgeType") or "")
    fridge_type = "Aktív" if fridge.startswith("ACTIVE") or plate == "AIIW117" else "Passzív" if fridge.startswith(("PASSIVE", "EPS_BOX")) else None
    internal = fields.get("internexterncar")
    if internal is None:
        internal = fields.get("internalvehicle")
    return vehicle_route_price(rules, day, fields.get("routetype") or fields.get("e"),
        config.get("size") or detail.get("size"), internal, fridge_type,
        config.get("fridgeCapacityLiters") or detail.get("fridgeCapacityLiters"), vehicle_plate=plate)


def recalculate_vehicle_session(client, session_id):
    """Store pre-deduction base when Excel publishes a separate vehicle fee."""
    rules, by_plate = load_vehicle_rate_catalog(client)
    if not rules:
        return
    table=client.schema("settlement").table("jit_row")
    for offset in range(0,100000,500):
        records=(table.select("id,normalized_data,route_date,source_sheet").eq("session_id",session_id)
                 .eq("is_route_primary",True).gte("route_date","2026-11-01")
                 .order("id").range(offset,offset+499).execute().data or [])
        for record in records:
            from resources.settlement_sheet_policy import excluded_from_settlement
            if excluded_from_settlement(record.get("source_sheet")):
                continue
            data=record.get("normalized_data") or {}
            price=normalized_vehicle_price(data, record["route_date"], rules, by_plate)
            if price is None and any(rule.get("vehicle_plate") for rule in rules):
                raise ValueError(f"Hiányzó rendszámonkénti díjszabály a túrához: {record['id']}")
            if price:
                from resources.settlement_usage_fees import usage_fee_values
                base = price["base"] if any(rule.get("vehicle_plate") for rule in rules) or "vehicle_fee" in usage_fee_values(data) else price["net"]
                table.update({"courier_base_rate_huf":base}).eq("id",record["id"]).eq("session_id",session_id).execute()
        if len(records)<500:
            break
    else:
        raise ValueError("A DevTest munkamenet túl nagy a járműdíjak újraszámításához.")


def sync_vehicle_rates(client, actor):
    """Add every fleet plate and route type, never replace an edited rate."""
    _, vehicles = load_vehicle_rate_catalog(client)
    existing = client.schema("settlement").table(TABLE).select("vehicle_plate,route_type").is_("deleted_at", "null").execute().data or []
    identities = {(plate_key(row.get("vehicle_plate")), row["route_type"]) for row in existing}
    for offset in range(0,100000,500):
        batch = (client.schema("public").table("courier_financial_overview_compliance")
            .select("vehicle_plate,vehicle_model,vehicle_ownership").eq("dsp_id",8).gte("shift_date","2026-11-01")
            .order("warehouse_id").order("courier_id").order("route_id").range(offset,offset+499).execute().data or [])
        for item in batch:
            plate = plate_key(item.get("vehicle_plate"))
            if not plate:
                continue
            vehicles.setdefault(plate,{"registration_number":plate})
        if len(batch)<500:
            break
    else:
        raise ValueError("Az autótörzs szinkronizálásához túl sok túra tartozik.")
    additions = []
    for plate, vehicle in vehicles.items():
        if not plate:
            continue
        for route in ("normal", "express", "regional"):
            if (plate, route) in identities:
                continue
            additions.append({"vehicle_plate":plate,"vehicle_band":None,"route_type":route,
                "base_amount_huf":None,"vehicle_fee_huf":None,
                "valid_from":"2026-11-01","priority":100,"is_active":False,
                "note":"Autótörzsből felvett rendszám. Díjazás beállítása szükséges.",
                "created_by":actor})
    for offset in range(0,len(additions),200):
        client.schema("settlement").table(TABLE).upsert(additions[offset:offset+200],
            on_conflict="vehicle_plate,route_type,valid_from", ignore_duplicates=True).execute()
    return len(additions)
