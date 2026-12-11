from __future__ import annotations

from datetime import date
import json
from typing import Any, Callable

import pandas as pd
import streamlit as st

from resources.discord_notifier import send_discord_text_message
from resources.email_sender import DEFAULT_EMAIL_TEMPLATES, template_variables
from resources.email_templates_db import (
    ensure_default_email_templates,
    read_email_templates,
    save_email_template,
)
from resources.settlement_parameters import (
    BASE_RATE_TABLE,
    COMPLIANCE_TABLE,
    CUSTOMER_RATING_TABLE,
    DAY_TABLE,
    DELAY_TABLE,
    EFO_ASSIGNMENT_TABLE,
    LIFE_INSURANCE_TABLE,
    LOYALTY_BONUS_TABLE,
    PERIODIC_FEE_TABLE,
    RESERVE_INSURANCE_TABLE,
    parameter_status,
    read_items,
    recalculate_excel_base_rates,
    save_item,
    soft_delete_item,
    validate_base_rate,
    validate_customer_rating_rule,
    validate_day_definition,
    validate_efo_assignment,
    validate_performance_rule,
    validate_periodic_fee,
    validate_life_insurance_rule,
    validate_loyalty_bonus_rule,
    validate_reserve_insurance_rule,
)


DAY_LABELS = {"highlighted": "Kiemelt nap", "normal": "Normál nap", "any": "Bármely nap"}
ROUTE_LABELS = {"express": "Expressz", "normal": "Normál", "regional": "Regionális", "any": "Bármely túra"}
UNIT_LABELS = {"fixed": "Fix összeg", "per_route": "Ft / túra", "per_order": "Ft / cím", "per_hour": "Ft / óra"}
CALCULATION_MODE_LABELS = {"excel": "Közös / Excel", "api": "API előnyben", "custom": "Egyéni"}
CONDITION_LABELS = {"none": "Nincs feltétel", "orders_per_route": "Címek száma túránként", "routes_per_day": "Kifutott túrák száma naponta", "routes_in_period": "Kifutott túrák száma az időszakban", "orders_in_period": "Címek száma az időszakban", "every_n_routes_per_day": "Minden N. kifutott túra után naponta", "every_n_routes_in_period": "Minden N. kifutott túra után az időszakban", "orders_over_threshold_every_n_per_route": "X felett minden Y cím túránként"}
WEEKDAY_LABELS = {1: "Hétfő", 2: "Kedd", 3: "Szerda", 4: "Csütörtök", 5: "Péntek", 6: "Szombat", 7: "Vasárnap"}
CUSTOMER_RATING_DEFAULT_RULES = [
    {
        "level_code": "Customer rating normal 4.90-5.00",
        "route_type": "normal",
        "rating_min": 4.90,
        "rating_max": 5.00,
        "courier_amount_huf": 500,
        "valid_from": date(2026, 5, 1),
        "valid_to": None,
        "priority": 1,
        "is_active": True,
        "note": "Customer rating bonus: 4.90-5.00 average gives 500 HUF per route",
    },
    {
        "level_code": "Customer rating normal 4.80-4.89",
        "route_type": "normal",
        "rating_min": 4.80,
        "rating_max": 4.89,
        "courier_amount_huf": 300,
        "valid_from": date(2026, 5, 1),
        "valid_to": None,
        "priority": 2,
        "is_active": True,
        "note": "Customer rating bonus: 4.80-4.89 average gives 300 HUF per route",
    },
    {
        "level_code": "Customer rating normal 4.70-4.79",
        "route_type": "normal",
        "rating_min": 4.70,
        "rating_max": 4.79,
        "courier_amount_huf": 150,
        "valid_from": date(2026, 5, 1),
        "valid_to": None,
        "priority": 3,
        "is_active": True,
        "note": "Customer rating bonus: 4.70-4.79 average gives 150 HUF per route",
    },
    {
        "level_code": "Customer rating express 4.90-5.00",
        "route_type": "express",
        "rating_min": 4.90,
        "rating_max": 5.00,
        "courier_amount_huf": 500,
        "valid_from": date(2026, 5, 1),
        "valid_to": None,
        "priority": 1,
        "is_active": True,
        "note": "Customer rating bonus: 4.90-5.00 average gives 500 HUF per express route",
    },
    {
        "level_code": "Customer rating express 4.80-4.89",
        "route_type": "express",
        "rating_min": 4.80,
        "rating_max": 4.89,
        "courier_amount_huf": 300,
        "valid_from": date(2026, 5, 1),
        "valid_to": None,
        "priority": 2,
        "is_active": True,
        "note": "Customer rating bonus: 4.80-4.89 average gives 300 HUF per express route",
    },
    {
        "level_code": "Customer rating express 4.70-4.79",
        "route_type": "express",
        "rating_min": 4.70,
        "rating_max": 4.79,
        "courier_amount_huf": 150,
        "valid_from": date(2026, 5, 1),
        "valid_to": None,
        "priority": 3,
        "is_active": True,
        "note": "Customer rating bonus: 4.70-4.79 average gives 150 HUF per express route",
    },
]


def _actor() -> str:
    return str(st.session_state.get("user", {}).get("username") or "unknown").strip()


def _mark_parameters_changed(client: Any) -> None:
    st.session_state["settlement_parameter_revision"] = int(
        st.session_state.get("settlement_parameter_revision", 0)
    ) + 1
    for key in [
        "current_filtered_data",
        "settlement_base_rate_summary",
        "settlement_number_audit_report",
    ]:
        st.session_state.pop(key, None)
    st.session_state["settlement_force_profile_refresh"] = True
    try:
        recalculate_excel_base_rates(
            client,
        )
    except BaseException:
        # The parameter is saved even if the SQL migration is not deployed yet.
        pass


def _clean(value: Any, default: Any = None) -> Any:
    if value is None:
        return default
    try:
        if pd.isna(value):
            return default
    except (TypeError, ValueError):
        pass
    return value


def _text(value: Any) -> str:
    return str(_clean(value, "") or "").strip()


def _number(value: Any, default: float = 0.0) -> float:
    try:
        return float(_clean(value, default))
    except (TypeError, ValueError):
        return default


def _int(value: Any, default: int = 0) -> int:
    return int(round(_number(value, default)))


def _date(value: Any) -> date:
    if isinstance(value, date):
        return value
    try:
        return date.fromisoformat(_text(value))
    except ValueError:
        return date.today()


def _index(options: list[str], value: Any) -> int:
    try:
        return options.index(_text(value))
    except ValueError:
        return 0


def _condition_key(value: Any) -> str:
    text = _text(value)
    if text in CONDITION_LABELS:
        return text
    reverse = {label: key for key, label in CONDITION_LABELS.items()}
    return reverse.get(text, text)


def _money(value: Any) -> str:
    return f"{_int(value):,} Ft".replace(",", " ")


def _excel_source_headers(client: Any) -> list[str]:
    """Read the real JITT Excel headers from already imported rows."""
    try:
        query = client.schema("settlement").table("jit_row").select("normalized_data").limit(1000)
        session_id = _text(st.session_state.get("settlement_import_session_id"))
        if session_id:
            query = query.eq("session_id", session_id)
        rows = query.execute().data or []
    except Exception:
        return []
    headers: set[str] = set()
    for row in rows:
        normalized_data = row.get("normalized_data") or {}
        if isinstance(normalized_data, str):
            try:
                normalized_data = json.loads(normalized_data)
            except json.JSONDecodeError:
                normalized_data = {}
        if isinstance(normalized_data, dict):
            headers.update(str(header).strip() for header in normalized_data if str(header).strip())
    return sorted(headers, key=str.casefold)


def _range(minimum: Any, maximum: Any, suffix: str = "") -> str:
    minimum, maximum = _clean(minimum), _clean(maximum)
    if minimum is None and maximum is None:
        return "-"
    if minimum is None:
        return f"≤ {float(maximum):g}{suffix}"
    if maximum is None:
        return f"≥ {float(minimum):g}{suffix}"
    return f"{float(minimum):g}–{float(maximum):g}{suffix}"


def _weekdays(value: Any) -> list[int]:
    if value in (None, ""):
        return []
    if isinstance(value, str):
        try:
            loaded = json.loads(value)
            value = loaded
        except json.JSONDecodeError:
            value = [item for item in value.replace("{", "").replace("}", "").split(",") if item.strip()]
    try:
        return sorted({int(item) for item in value if int(item) in WEEKDAY_LABELS})
    except TypeError:
        return []


def _weekday_text(value: Any) -> str:
    days = _weekdays(value)
    if not days:
        return "Minden nap"
    return ", ".join(WEEKDAY_LABELS.get(day, str(day)) for day in days)


def _periodic_condition_text(condition: str, minimum: Any, maximum: Any) -> str:
    if condition == "orders_over_threshold_every_n_per_route":
        return f"X>{float(minimum or 0):g}, minden {float(maximum or 0):g} cím"
    if condition in {"every_n_routes_per_day", "every_n_routes_in_period"}:
        return f"{CONDITION_LABELS.get(condition, condition)}: {float(minimum or 0):g}"
    return f"{CONDITION_LABELS.get(condition, condition)} · {_range(minimum, maximum)}"


def _render_bonus_discord_template(template: str, values: dict[str, object]) -> str:
    result = str(template or "")
    for key, value in values.items():
        result = result.replace("{" + key + "}", str(value))
    return result


def _editor_row(data: pd.DataFrame, key: str, label_field: str) -> dict[str, Any] | None:
    rows = data.to_dict("records")
    choices = {"Új tétel": None}
    for row in rows:
        label = f"{_text(row.get(label_field))} · {_text(row.get('valid_from'))} · {_text(row.get('id'))[:8]}"
        choices[label] = row
    selected = st.selectbox("Szerkesztendő tétel", list(choices), key=f"{key}_select")
    return choices[selected]


def _delete_control(client: Any, table_name: str, row: dict[str, Any] | None, key: str) -> None:
    if not row:
        return
    confirmed = st.checkbox("Törlés megerősítése", key=f"{key}_confirm")
    if st.button("Kiválasztott törlése", key=f"{key}_delete"):
        if not confirmed:
            st.warning("A törléshez jelöld be a megerősítést.")
            return
        try:
            soft_delete_item(client, table_name, _text(row.get("id")), _actor())
            _mark_parameters_changed(client)
            st.success("A tétel törölve. A Paraméterértékek ablak nyitva marad.")
        except Exception as exc:
            st.error(f"A tétel nem törölhető: {exc}")


def _common_period(row: dict[str, Any], key: str) -> tuple[date, date, bool, int, bool, str]:
    row_key = f"{key}_{_text(row.get('id')) or 'new'}"
    col1, col2, col3 = st.columns(3)
    valid_from = col1.date_input("Érvényes ettől", value=_date(row.get("valid_from")), key=f"{row_key}_from")
    has_end = col2.checkbox("Van záródátum", value=_clean(row.get("valid_to")) is not None, key=f"{row_key}_has_end")
    valid_to = col2.date_input("Érvényes eddig", value=_date(row.get("valid_to")), key=f"{row_key}_to")
    if valid_to < date.today():
        has_end = True
    priority = col3.number_input("Prioritás", value=_int(row.get("priority"), 100), step=1, key=f"{row_key}_priority")
    is_active = st.checkbox("Engedélyezett", value=bool(row.get("is_active", True)), key=f"{row_key}_active")
    note = st.text_area("Megjegyzés", value=_text(row.get("note")), key=f"{row_key}_note", height=70)
    return valid_from, valid_to, has_end, priority, is_active, note


def _show_days(client: Any) -> None:
    st.caption("Itt állítható be, hogy az egyes időszakokban mely hétköznapok számítanak kiemeltnek vagy normálnak.")
    data = read_items(client, DAY_TABLE)
    table_slot = st.empty()

    def render_day_table(table_data: pd.DataFrame) -> None:
        if table_data.empty:
            table_slot.info("Még nincs mentett napbesorolás.")
            return
        view = table_data.copy()
        view["Naptípus"] = view["day_type"].map(DAY_LABELS)
        view["Napok"] = view["weekdays"].apply(lambda values: ", ".join(WEEKDAY_LABELS.get(int(value), str(value)) for value in (values or [])))
        view["Vége"] = view["valid_to"].fillna("Folyamatos")
        view["Státusz"] = [parameter_status(a, b, c) for a, b, c in zip(view["valid_from"], view["valid_to"], view["is_active"])]
        table_slot.dataframe(view[["Naptípus", "Napok", "valid_from", "Vége", "Státusz", "note"]], use_container_width=True, hide_index=True)

    render_day_table(data)
    row = _editor_row(data, "day", "day_type")
    form_key = f"day_form_{_text((row or {}).get('id')) or 'new'}"
    with st.form(form_key):
        types = ["highlighted", "normal"]
        day_type = st.selectbox("Naptípus", types, index=_index(types, (row or {}).get("day_type")), format_func=DAY_LABELS.get, key=(form_key) + '_Naptípus')
        weekdays = st.multiselect("Érintett napok", list(WEEKDAY_LABELS), default=[int(value) for value in ((row or {}).get("weekdays") or [])], format_func=WEEKDAY_LABELS.get, help="Egy bejegyzéshez több nap is kijelölhető.", key=(form_key) + '_Érintett napok')
        valid_from, valid_to, has_end, priority, is_active, note = _common_period(row or {}, "day")
        saved = st.form_submit_button("Módosítás mentése" if row else "Napbesorolás mentése", type="primary")
    if saved:
        try:
            save_item(client, DAY_TABLE, validate_day_definition({"day_type": day_type, "weekdays": weekdays, "valid_from": valid_from, "valid_to": valid_to if has_end else None, "priority": priority, "is_active": is_active, "note": note}), _actor(), _text((row or {}).get("id")) or None)
            _mark_parameters_changed(client)
            render_day_table(read_items(client, DAY_TABLE))
            st.success("A napbesorolás mentve. A Paraméterértékek ablak nyitva marad.")
        except Exception as exc:
            st.error(f"Nem menthető: {exc}")
    _delete_control(client, DAY_TABLE, row, "day")


def _show_base_rates(client: Any) -> None:
    st.caption("Az itt megadott vállalkozói és futár-alapdíj felülírja az Excel Fixed Rate értékét. Ugyanez lesz a központi szabály az API-s számításhoz is.")
    data = read_items(client, BASE_RATE_TABLE)
    table_slot = st.empty()

    def render_base_rate_table(table_data: pd.DataFrame) -> None:
        if table_data.empty:
            table_slot.info("Még nincs mentett alapdíj-szabály.")
            return
        view = table_data.copy(); view["Naptípus"] = view["day_type"].map(DAY_LABELS); view["Túratípus"] = view["route_type"].map(ROUTE_LABELS); view["JITT"] = view["company_amount_huf"].map(_money); view["Futár"] = view["courier_amount_huf"].map(_money); view["Vége"] = view["valid_to"].fillna("Folyamatos")
        table_slot.dataframe(view[["Naptípus", "Túratípus", "warehouse_code", "JITT", "Futár", "calculation_unit", "valid_from", "Vége", "note"]], use_container_width=True, hide_index=True)

    render_base_rate_table(data)
    row = _editor_row(data, "base", "route_type")
    form_key = f"base_form_{_text((row or {}).get('id')) or 'new'}"
    with st.form(form_key):
        left, right = st.columns(2)
        days, routes, units = list(DAY_LABELS), list(ROUTE_LABELS), list(UNIT_LABELS)
        day_type = left.selectbox("Naptípus", days, index=_index(days, (row or {}).get("day_type")), format_func=DAY_LABELS.get, key=(form_key) + '_Naptípus')
        route_type = right.selectbox("Túratípus", routes, index=_index(routes, (row or {}).get("route_type")), format_func=ROUTE_LABELS.get, key=(form_key) + '_Túratípus')
        warehouse = left.text_input("Raktár", value=_text((row or {}).get("warehouse_code")), placeholder="Üres = minden raktár", key=(form_key) + '_Raktár')
        unit = right.selectbox("Elszámolási egység", units, index=_index(units, (row or {}).get("calculation_unit") or "per_route"), format_func=UNIT_LABELS.get, key=(form_key) + '_Elszámolási egység')
        money1, money2 = st.columns(2); company = money1.number_input("Vállalkozói Fixed Rate (Ft)", min_value=0, value=_int((row or {}).get("company_amount_huf")), step=100, key=(form_key) + '_Vállalkozói Fixed Rate (Ft)'); courier = money2.number_input("Futár Fixed Rate (Ft)", min_value=0, value=_int((row or {}).get("courier_amount_huf")), step=100, key=(form_key) + '_Futár Fixed Rate (Ft)')
        valid_from, valid_to, has_end, priority, is_active, note = _common_period(row or {}, "base")
        saved = st.form_submit_button("Módosítás mentése" if row else "Alapdíj mentése", type="primary")
    if saved:
        try:
            save_item(client, BASE_RATE_TABLE, validate_base_rate({"day_type": day_type, "route_type": route_type, "warehouse_code": warehouse, "company_amount_huf": company, "courier_amount_huf": courier, "calculation_unit": unit, "valid_from": valid_from, "valid_to": valid_to if has_end else None, "priority": priority, "is_active": is_active, "note": note}), _actor(), _text((row or {}).get("id")) or None)
            _mark_parameters_changed(client)
            render_base_rate_table(read_items(client, BASE_RATE_TABLE))
            st.success("Az alapdíj mentve. A Paraméterértékek ablak nyitva marad.")
        except Exception as exc: st.error(f"Nem menthető: {exc}")
    _delete_control(client, BASE_RATE_TABLE, row, "base")


def _show_performance(client: Any, table: str, title: str, key: str) -> None:
    st.caption(f"{title}: a szabály közös Excelhez és API-hoz is. API-nál az elsődleges kulcs a szint + túratípus, például LEVEL-1 + Normál.")
    data = read_items(client, table)
    if not data.empty:
        view = data.copy(); view["Naptípus"] = view["day_type"].map(DAY_LABELS); view["Túratípus"] = view["route_type"].map(ROUTE_LABELS); view["Számítás módja"] = view["calculation_mode"].map(CALCULATION_MODE_LABELS); view["Mutatósáv"] = [_range(a, b, "%") for a, b in zip(view["threshold_min"], view["threshold_max"])]; view["Túrahossz"] = [_range(a, b, " óra") for a, b in zip(view["duration_min_hours"], view["duration_max_hours"])]; view["JITT"] = view["company_amount_huf"].map(_money); view["Futár"] = view["courier_amount_huf"].map(_money); view["Vége"] = view["valid_to"].fillna("Folyamatos")
        st.dataframe(view[["level_code", "Számítás módja", "Naptípus", "Túratípus", "Mutatósáv", "Túrahossz", "JITT", "Futár", "valid_from", "Vége"]], use_container_width=True, hide_index=True)
    row = _editor_row(data, key, "level_code")
    form_key = f"{key}_form_{_text((row or {}).get('id')) or 'new'}"
    with st.form(form_key):
        left, right = st.columns(2); days, routes, units = list(DAY_LABELS), list(ROUTE_LABELS), list(UNIT_LABELS)
        level = left.text_input("Szint", value=_text((row or {}).get("level_code")), placeholder="Például: Szint 1", key=(form_key) + '_Szint')
        day_type = right.selectbox("Naptípus", days, index=_index(days, (row or {}).get("day_type")), format_func=DAY_LABELS.get, key=(form_key) + '_Naptípus')
        route_type = left.selectbox("Túratípus", routes, index=_index(routes, (row or {}).get("route_type")), format_func=ROUTE_LABELS.get, key=(form_key) + '_Túratípus')
        warehouse = right.text_input("Raktár", value=_text((row or {}).get("warehouse_code")), placeholder="Üres = minden raktár", key=(form_key) + '_Raktár')
        source_headers = ["(nincs kiválasztva)"] + _excel_source_headers(client)
        stored_source = _text((row or {}).get("excel_source_field"))
        default_source = stored_source or ("Delay Bonus" if key == "delay" else "Compliance Bonus")
        if default_source not in source_headers:
            source_headers.append(default_source)
        excel_source_field = right.selectbox(
            "Excel forrásmező",
            source_headers,
            index=_index(source_headers, default_source),
            help="A feltöltött JITT Excelből beolvasott fejléc. API esetén a szabályt ugyanebből a sorból használjuk, a matchedTier + túratípus alapján.",
            key=(form_key) + '_Excel forrásmező',
        )
        if len(source_headers) == 2 and source_headers[1] == default_source:
            st.info("A JITT Excel fejléc-lista még nem érhető el az adatbázisból. Ellenőrizd, hogy van-e betöltött settlement.jit_row adat.")
        st.markdown("##### Mutatósáv és tervezett túrahossz")
        c1,c2,c3,c4 = st.columns(4); threshold_min = c1.number_input("Mutató minimum (%)", value=_number((row or {}).get("threshold_min")), step=0.01, key=(form_key) + '_Mutató minimum (%)'); threshold_max = c2.number_input("Mutató maximum (%)", value=_number((row or {}).get("threshold_max")), step=0.01, key=(form_key) + '_Mutató maximum (%)'); duration_min = c3.number_input("Túrahossz minimum", value=_number((row or {}).get("duration_min_hours")), min_value=0.0, step=0.5, key=(form_key) + '_Túrahossz minimum'); duration_max = c4.number_input("Túrahossz maximum", value=_number((row or {}).get("duration_max_hours")), min_value=0.0, step=0.5, key=(form_key) + '_Túrahossz maximum')
        bounds = st.columns(2); has_threshold_min = bounds[0].checkbox("Van alsó mutatóhatár", value=_clean((row or {}).get("threshold_min")) is not None, key=(form_key) + '_Van alsó mutatóhatár'); has_threshold_max = bounds[1].checkbox("Van felső mutatóhatár", value=_clean((row or {}).get("threshold_max")) is not None, key=(form_key) + '_Van felső mutatóhatár')
        durations = st.columns(2); has_duration_min = durations[0].checkbox("Van minimum túrahossz", value=_clean((row or {}).get("duration_min_hours")) is not None, key=(form_key) + '_Van minimum túrahossz'); has_duration_max = durations[1].checkbox("Van maximum túrahossz", value=_clean((row or {}).get("duration_max_hours")) is not None, key=(form_key) + '_Van maximum túrahossz')
        m1,m2,m3,m4 = st.columns(4); company = m1.number_input("JITT összege (Ft)", min_value=0, value=_int((row or {}).get("company_amount_huf")), step=100, key=(form_key) + '_JITT összege (Ft)'); courier = m2.number_input("Futár összege (Ft)", min_value=0, value=_int((row or {}).get("courier_amount_huf")), step=100, key=(form_key) + '_Futár összege (Ft)'); unit = m3.selectbox("Elszámolási egység", units, index=_index(units, (row or {}).get("calculation_unit") or "per_route"), format_func=UNIT_LABELS.get, key=(form_key) + '_Elszámolási egység'); modes = list(CALCULATION_MODE_LABELS); calculation_mode = m4.selectbox("Számítás módja", modes, index=_index(modes, (row or {}).get("calculation_mode") or "excel"), format_func=CALCULATION_MODE_LABELS.get, key=(form_key) + '_Számítás módja')
        valid_from, valid_to, has_end, priority, is_active, note = _common_period(row or {}, key)
        saved = st.form_submit_button("Módosítás mentése" if row else f"{title} mentése", type="primary")
    if saved:
        try:
            save_item(client, table, validate_performance_rule({"level_code": level, "day_type": day_type, "route_type": route_type, "warehouse_code": warehouse, "threshold_min": threshold_min if has_threshold_min else None, "threshold_max": threshold_max if has_threshold_max else None, "duration_min": duration_min if has_duration_min else None, "duration_max": duration_max if has_duration_max else None, "company_amount_huf": company, "courier_amount_huf": courier, "calculation_unit": unit, "calculation_mode": calculation_mode, "excel_source_field": None if excel_source_field == "(nincs kiválasztva)" else excel_source_field, "valid_from": valid_from, "valid_to": valid_to if has_end else None, "priority": priority, "is_active": is_active, "note": note}), _actor(), _text((row or {}).get("id")) or None)
            _mark_parameters_changed(client)
            st.success(f"{title} mentve. A Paraméterértékek ablak nyitva marad.")
        except Exception as exc: st.error(f"Nem menthető: {exc}")
    _delete_control(client, table, row, key)


def _show_periodic(client: Any) -> None:
    st.caption("Egyedi dátumtartományú díjak és bónuszok. Például: 2026-06-07–09 között, minimum 12 címes túrára 1 000 Ft.")
    data = read_items(client, PERIODIC_FEE_TABLE)
    if not data.empty:
        view = data.copy()
        view["Naptípus"] = view["day_type"].map(DAY_LABELS)
        view["Túratípus"] = view["route_type"].map(ROUTE_LABELS)
        view["Napok"] = view.get("weekdays", pd.Series([[]] * len(view), index=view.index)).map(_weekday_text)
        view["Feltétel"] = [
            _periodic_condition_text(condition, minimum, maximum)
            for condition, minimum, maximum in zip(view["condition_metric"], view["condition_min"], view["condition_max"])
        ]
        view["JITT"] = view["company_amount_huf"].map(_money)
        view["Futár"] = view["courier_amount_huf"].map(_money)
        view["Vége"] = view["valid_to"].fillna("Folyamatos")
        st.dataframe(
            view[["fee_name", "Naptípus", "Túratípus", "Napok", "Feltétel", "JITT", "Futár", "valid_from", "Vége"]],
            use_container_width=True,
            hide_index=True,
        )
    row = _editor_row(data, "periodic", "fee_name")
    form_key = f"periodic_form_{_text((row or {}).get('id')) or 'new'}"
    with st.form(form_key):
        left, right = st.columns(2)
        days, routes, units, conditions = list(DAY_LABELS), list(ROUTE_LABELS), list(UNIT_LABELS), list(CONDITION_LABELS)
        fee_name = left.text_input("Megnevezés", value=_text((row or {}).get("fee_name")), placeholder="Például: 12 címes túrabónusz", key=(form_key) + '_Megnevezés')
        day_type = right.selectbox("Naptípus", days, index=_index(days,(row or {}).get("day_type")), format_func=DAY_LABELS.get, key=(form_key) + '_Naptípus')
        route_type = left.selectbox("Túratípus", routes, index=_index(routes,(row or {}).get("route_type")), format_func=ROUTE_LABELS.get, key=(form_key) + '_Túratípus')
        warehouse = right.text_input("Raktár", value=_text((row or {}).get("warehouse_code")), placeholder="Üres = minden raktár", key=(form_key) + '_Raktár')
        selected_weekdays = st.multiselect(
            "Hét napja",
            options=list(WEEKDAY_LABELS),
            default=_weekdays((row or {}).get("weekdays")),
            format_func=WEEKDAY_LABELS.get,
            help="Üresen hagyva minden napra érvényes. Vasárnapi Hősökhöz csak a Vasárnapot jelöld.",
            key=(form_key) + '_Hét napja',
        )
        condition = left.selectbox("Feltétel", conditions, index=_index(conditions,_condition_key((row or {}).get("condition_metric") or "none")), format_func=CONDITION_LABELS.get, key=(form_key) + '_Feltétel')
        condition = _condition_key(condition)
        condition_min = None
        condition_max = None
        has_max = False
        c1, c2 = right.columns(2)
        default_min = _number((row or {}).get("condition_min"), 3.0)
        default_max = _number((row or {}).get("condition_max"), 1.0)
        condition_min_input = c1.number_input(
            "Küszöb / minden N. kifutott túra",
            min_value=0.0,
            value=default_min if default_min is not None else 3.0,
            step=1.0,
            help="Vasárnapi Hősök: ide 3 kell, ez a kifutott normál túrákat számolja. Címküszöb szabálynál ez a kezdő küszöb.",
            key=(form_key) + '_Küszöb / minden N. kifutott túra',
        )
        condition_max_input = c2.number_input(
            "Lépcső / felső határ",
            min_value=0.0,
            value=default_max if default_max is not None else 1.0,
            step=1.0,
            help="Címküszöb szabálynál ez az Y. Minden N. kifutott túra szabálynál nem kell.",
            key=(form_key) + '_Lépcső / felső határ',
        )
        has_max = c2.checkbox(
            "Lépcső / felső határ használata",
            value=(
                condition == "orders_over_threshold_every_n_per_route"
                or _clean((row or {}).get("condition_max")) is not None
            ),
            key=(form_key) + '_Lépcső / felső határ használata',
        )
        if condition == "none":
            condition_min = None
            condition_max = None
        elif condition in {"every_n_routes_per_day", "every_n_routes_in_period"}:
            condition_min = condition_min_input
            condition_max = None
        elif condition == "orders_over_threshold_every_n_per_route":
            condition_min = condition_min_input
            condition_max = condition_max_input or 1
            has_max = True
        elif condition != "none":
            condition_min = condition_min_input
            condition_max = condition_max_input
        m1,m2,m3=st.columns(3); company=m1.number_input("JITT összege (Ft)", min_value=0, value=_int((row or {}).get("company_amount_huf")), step=100, key=(form_key) + '_JITT összege (Ft)'); courier=m2.number_input("Futár összege (Ft)", min_value=0, value=_int((row or {}).get("courier_amount_huf")), step=100, key=(form_key) + '_Futár összege (Ft)'); unit=m3.selectbox("Elszámolási egység",units,index=_index(units,(row or {}).get("calculation_unit") or "per_route"),format_func=UNIT_LABELS.get, key=(form_key) + '_Elszámolási egység')
        valid_from,valid_to,has_end,priority,is_active,note=_common_period(row or {},"periodic")
        saved=st.form_submit_button("Módosítás mentése" if row else "Időszakos díj mentése",type="primary")
    if saved:
        try:
            save_item(client, PERIODIC_FEE_TABLE, validate_periodic_fee({"fee_name":fee_name,"day_type":day_type,"route_type":route_type,"weekdays":selected_weekdays,"warehouse_code":warehouse,"condition_metric":condition,"condition_min":condition_min if condition != "none" else None,"condition_max":condition_max if condition != "none" and has_max else None,"company_amount_huf":company,"courier_amount_huf":courier,"calculation_unit":unit,"valid_from":valid_from,"valid_to":valid_to if has_end else None,"priority":priority,"is_active":is_active,"note":note}),_actor(),_text((row or {}).get("id")) or None)
            _mark_parameters_changed(client)
            st.success("Az időszakos díj mentve. A Paraméterértékek ablak nyitva marad.")
        except Exception as exc: st.error(f"Nem menthető: {exc}")
    with st.expander("Discord értesítés az időszakos bónuszról", expanded=False):
        discord_values = {
            "megnevezes": fee_name or "Időszakos bónusz",
            "kezdete": valid_from.isoformat() if valid_from else "",
            "vege": valid_to.isoformat() if has_end and valid_to else "visszavonásig",
            "naptipus": DAY_LABELS.get(day_type, day_type),
            "turatipus": ROUTE_LABELS.get(route_type, route_type),
            "napok": _weekday_text(selected_weekdays),
            "feltetel": _periodic_condition_text(condition, condition_min if condition != "none" else None, condition_max if condition != "none" and has_max else None),
            "jitt_osszeg": _money(company),
            "futar_osszeg": _money(courier),
            "egyseg": UNIT_LABELS.get(unit, unit),
            "raktar": warehouse.strip() or "minden raktár",
        }
        st.caption("Használható változók: " + ", ".join(f"{{{key}}}" for key in discord_values))
        default_message = (
            "Kedves Kollégák!\n\n"
            "Örömmel értesítünk, hogy {kezdete} dátumtól {vege} időpontig elérhető a(z) {megnevezes}.\n"
            "Érintett napok: {napok}. Túratípus: {turatipus}. Feltétel: {feltetel}.\n"
            "Futár bónusz: {futar_osszeg} / {egyseg}.\n\n"
            "Köszönjük a munkátokat!"
        )
        message_template = st.text_area(
            "Discord üzenet szövege",
            value=st.session_state.get("periodic_discord_template", default_message),
            height=190,
            key="periodic_discord_template",
        )
        preview_message = _render_bonus_discord_template(message_template, discord_values)
        st.text_area("Előnézet", value=preview_message, height=190, disabled=True)
        send_cols = st.columns([0.25, 0.75])
        if send_cols[0].button("Discord értesítés kiküldése", type="primary", use_container_width=True, key="send_periodic_bonus_discord"):
            if not preview_message.strip():
                st.error("Az üzenet nem lehet üres.")
            else:
                ok, status_message = send_discord_text_message(preview_message, warehouse)
                if ok:
                    st.success(status_message)
                else:
                    st.error(status_message)
        send_cols[1].caption("A raktár mező alapján raktár webhookra küld, üres raktárnál az alap Discord webhookot használja.")
    _delete_control(client, PERIODIC_FEE_TABLE, row, "periodic")


def _show_reserve_insurance(client: Any) -> None:
    st.caption("A céltartalék célösszegének elérése után csak a biztosítás díját vonjuk. A havi levonást a százalék, a havi maximum és a célösszegből hiányzó rész korlátozza.")
    data = read_items(client, RESERVE_INSURANCE_TABLE)
    if not data.empty:
        view = data.copy()
        view["Biztosítás díja"] = view["insurance_fee_huf"].map(_money)
        view["Céltartalék célösszege"] = view["base_insurance_total_huf"].map(_money)
        if "reserve_target_huf" not in view.columns:
            view["reserve_target_huf"] = 50_000
        view["Havi levonás maximuma"] = view["reserve_target_huf"].map(_money)
        view["Levonás"] = view["deduction_percent"].map(lambda value: f"{_number(value):g}%")
        view["Vége"] = view["valid_to"].fillna("Folyamatos")
        st.dataframe(view[["Biztosítás díja", "Céltartalék célösszege", "Havi levonás maximuma", "Levonás", "valid_from", "Vége", "note"]], use_container_width=True, hide_index=True)
    row = _editor_row(data, "reserve_insurance", "valid_from")
    with st.form(f"reserve_insurance_form_{_text((row or {}).get('id')) or 'new'}"):
        left, right, target_col, third = st.columns(4)
        insurance_fee = left.number_input("Biztosítás díja (Ft)", min_value=0, value=_int((row or {}).get("insurance_fee_huf")), step=100, key=(f"reserve_insurance_form_{_text((row or {}).get('id')) or 'new'}") + '_Biztosítás díja (Ft)')
        base_total = right.number_input("Céltartalék célösszege (Ft)", min_value=0, value=_int((row or {}).get("base_insurance_total_huf")), step=100, key=(f"reserve_insurance_form_{_text((row or {}).get('id')) or 'new'}") + '_Céltartalék célösszege (Ft)')
        reserve_target = target_col.number_input("Havi levonás maximuma (Ft)", min_value=0, value=_int((row or {}).get("reserve_target_huf"), 50_000), step=1000, key=(f"reserve_insurance_form_{_text((row or {}).get('id')) or 'new'}") + '_Havi levonás maximuma (Ft)')
        deduction = third.number_input("Levonás (%)", min_value=0.0, max_value=100.0, value=_number((row or {}).get("deduction_percent")), step=0.1, key=(f"reserve_insurance_form_{_text((row or {}).get('id')) or 'new'}") + '_Levonás (%)')
        valid_from, valid_to, has_end, priority, is_active, note = _common_period(row or {}, "reserve_insurance")
        saved = st.form_submit_button("Módosítás mentése" if row else "Biztosítási szabály mentése", type="primary")
    if saved:
        try:
            save_item(client, RESERVE_INSURANCE_TABLE, validate_reserve_insurance_rule({"insurance_fee_huf": insurance_fee, "base_insurance_total_huf": base_total, "reserve_target_huf": reserve_target, "deduction_percent": deduction, "valid_from": valid_from, "valid_to": valid_to if has_end else None, "priority": priority, "is_active": is_active, "note": note}), _actor(), _text((row or {}).get("id")) or None)
            st.success("A Céltartalék / Biztosítás szabály mentve.")
        except Exception as exc:
            st.error(f"Nem menthető: {exc}")
    _delete_control(client, RESERVE_INSURANCE_TABLE, row, "reserve_insurance")


def _show_loyalty_bonus(client: Any) -> None:
    st.caption("A lojalitási bónusz csak city (normál) túrákra jár. A díjsávot az előre foglalt műszakok száma és a munkakezdés óta eltelt hónapok határozzák meg.")
    data = read_items(client, LOYALTY_BONUS_TABLE)
    if not data.empty:
        view = data.copy()
        view["Hónapok"] = pd.to_numeric(view.get("loyalty_months_required", 0), errors="coerce").fillna(0).astype(int)
        view["Előre foglalt műszak min."] = pd.to_numeric(view.get("previous_normal_routes_min", 0), errors="coerce").fillna(0).astype(int)
        view["Túratípus"] = view.get("route_type", pd.Series("normal", index=view.index)).fillna("normal").map(ROUTE_LABELS)
        view["Egység"] = view.get("calculation_unit", pd.Series("per_route", index=view.index)).fillna("per_route").map(UNIT_LABELS)
        view["Összeg"] = view["bonus_amount_huf"].map(_money)
        view["Előfoglalás kell"] = view.get("require_advance_booking", pd.Series(True, index=view.index)).fillna(True).astype(bool)
        view["Aktív jogviszony kell"] = view.get("require_active_relationship", pd.Series(True, index=view.index)).fillna(True).astype(bool)
        view["Vége"] = view["valid_to"].fillna("Folyamatos")
        st.dataframe(view[["Hónapok", "Előre foglalt műszak min.", "Túratípus", "Egység", "Összeg", "Előfoglalás kell", "Aktív jogviszony kell", "valid_from", "Vége", "note"]], use_container_width=True, hide_index=True)
    row = _editor_row(data, "loyalty", "valid_from")
    with st.form(f"loyalty_form_{_text((row or {}).get('id')) or 'new'}"):
        left, middle, right = st.columns(3)
        required_months = left.number_input("Lojális bónusz hónapok száma", min_value=0, value=_int((row or {}).get("loyalty_months_required")), step=1, key=(f"loyalty_form_{_text((row or {}).get('id')) or 'new'}") + '_Lojális bónusz hónapok száma')
        previous_normal_routes_min = left.number_input("Előre foglalt műszak minimum", min_value=0, value=_int((row or {}).get("previous_normal_routes_min")), step=1, key=(f"loyalty_form_{_text((row or {}).get('id')) or 'new'}") + '_Előre foglalt műszak minimum')
        routes = ["normal"]
        route_type = middle.selectbox("Túratípus", routes, index=_index(routes, (row or {}).get("route_type") or "normal"), format_func=ROUTE_LABELS.get, key=(f"loyalty_form_{_text((row or {}).get('id')) or 'new'}") + '_Túratípus')
        units = ["per_route", "per_order"]
        unit = right.selectbox("Elszámolási egység", units, index=_index(units, (row or {}).get("calculation_unit") or "per_route"), format_func=UNIT_LABELS.get, key=(f"loyalty_form_{_text((row or {}).get('id')) or 'new'}") + '_Elszámolási egység')
        require_advance_booking = middle.checkbox("Előfoglalás szükséges", value=bool((row or {}).get("require_advance_booking", True)), key=(f"loyalty_form_{_text((row or {}).get('id')) or 'new'}") + '_Előfoglalás szükséges')
        require_active_relationship = right.checkbox("Aktív jogviszony szükséges", value=bool((row or {}).get("require_active_relationship", True)), key=(f"loyalty_form_{_text((row or {}).get('id')) or 'new'}") + '_Aktív jogviszony szükséges')
        amount = st.number_input("Lojalitási bónusz összege (Ft)", min_value=0, value=_int((row or {}).get("bonus_amount_huf")), step=100, key=(f"loyalty_form_{_text((row or {}).get('id')) or 'new'}") + '_Lojalitási bónusz összege (Ft)')
        valid_from, valid_to, has_end, priority, is_active, note = _common_period(row or {}, "loyalty")
        saved = st.form_submit_button("Módosítás mentése" if row else "Lojalitási bónusz mentése", type="primary")
    if saved:
        try:
            save_item(client, LOYALTY_BONUS_TABLE, validate_loyalty_bonus_rule({"loyalty_months_required": required_months, "previous_normal_routes_min": previous_normal_routes_min, "require_acceptance": False, "require_advance_booking": require_advance_booking, "require_active_relationship": require_active_relationship, "route_type": route_type, "calculation_unit": unit, "bonus_amount_huf": amount, "valid_from": valid_from, "valid_to": valid_to if has_end else None, "priority": priority, "is_active": is_active, "note": note}), _actor(), _text((row or {}).get("id")) or None)
            st.success("A lojalitási bónusz mentve.")
        except Exception as exc:
            st.error(f"Nem menthető: {exc}")
    _delete_control(client, LOYALTY_BONUS_TABLE, row, "loyalty")


def _show_efo_assignments(client: Any) -> None:
    st.caption("EFO-s kollégák időszakos nyilvántartása. Itt tartható karban, mettől meddig volt bejelentve és mennyi a napi díj levonása.")
    data = read_items(client, EFO_ASSIGNMENT_TABLE)
    if data.attrs.get("missing_table"):
        st.info("Az EFO nyilvántartási tábla nincs telepítve. A havi számlázás kihagyását most a futár Dokumentumok menüjében, kézzel lehet kapcsolni.")
        return
    if not data.empty:
        view = data.copy()
        view["Napi levonás"] = view["daily_deduction_huf"].map(_money)
        view["Vége"] = view["valid_to"].fillna("Folyamatos")
        view["Státusz"] = [parameter_status(a, b, c) for a, b, c in zip(view["valid_from"], view["valid_to"], view["is_active"])]
        st.dataframe(
            view[["courier_id", "courier_name", "valid_from", "Vége", "Napi levonás", "Státusz", "note"]],
            use_container_width=True,
            hide_index=True,
        )
    row = _editor_row(data, "efo", "courier_id")
    with st.form(f"efo_form_{_text((row or {}).get('id')) or 'new'}"):
        left, middle, right = st.columns(3)
        courier_id = left.text_input("Futár azonosító", value=_text((row or {}).get("courier_id")), key=(f"efo_form_{_text((row or {}).get('id')) or 'new'}") + '_Futár azonosító')
        courier_name = middle.text_input("Futár neve", value=_text((row or {}).get("courier_name")), key=(f"efo_form_{_text((row or {}).get('id')) or 'new'}") + '_Futár neve')
        daily_deduction = right.number_input("Napi díj levonása (Ft)", min_value=0, value=_int((row or {}).get("daily_deduction_huf")), step=100, key=(f"efo_form_{_text((row or {}).get('id')) or 'new'}") + '_Napi díj levonása (Ft)')

        row_key = f"efo_{_text((row or {}).get('id')) or 'new'}"
        period_cols = st.columns(3)
        valid_from = period_cols[0].date_input("Bejelentve ettől", value=_date((row or {}).get("valid_from")), key=f"{row_key}_from")
        has_end = period_cols[1].checkbox("Van záródátum", value=_clean((row or {}).get("valid_to")) is not None, key=f"{row_key}_has_end")
        valid_to = period_cols[1].date_input("Bejelentve eddig", value=_date((row or {}).get("valid_to")), key=f"{row_key}_to")
        is_active = period_cols[2].checkbox("Aktív", value=bool((row or {}).get("is_active", True)), key=f"{row_key}_active")
        note = st.text_area("Megjegyzés", value=_text((row or {}).get("note")), height=70, key=f"{row_key}_note")
        saved = st.form_submit_button("Módosítás mentése" if row else "EFO időszak mentése", type="primary")
    if saved:
        try:
            save_item(
                client,
                EFO_ASSIGNMENT_TABLE,
                validate_efo_assignment(
                    {
                        "courier_id": courier_id,
                        "courier_name": courier_name,
                        "valid_from": valid_from,
                        "valid_to": valid_to if has_end else None,
                        "daily_deduction_huf": daily_deduction,
                        "is_active": is_active,
                        "note": note,
                    }
                ),
                _actor(),
                _text((row or {}).get("id")) or None,
            )
            st.success("Az EFO időszak mentve.")
        except Exception as exc:
            st.error(f"Nem menthető: {exc}")
    _delete_control(client, EFO_ASSIGNMENT_TABLE, row, "efo")


def _show_life_insurance(client: Any) -> None:
    st.caption("Életbiztosítási összeg verziózott érvényességi idővel.")
    data = read_items(client, LIFE_INSURANCE_TABLE)
    if not data.empty:
        view = data.copy(); view["Életbiztosítás összege"] = view["life_insurance_amount_huf"].map(_money); view["Vége"] = view["valid_to"].fillna("Folyamatos")
        st.dataframe(view[["Életbiztosítás összege", "valid_from", "Vége", "note"]], use_container_width=True, hide_index=True)
    row = _editor_row(data, "life_insurance", "valid_from")
    with st.form(f"life_insurance_form_{_text((row or {}).get('id')) or 'new'}"):
        amount = st.number_input("Életbiztosítás összege (Ft)", min_value=0, value=_int((row or {}).get("life_insurance_amount_huf")), step=100, key=(f"life_insurance_form_{_text((row or {}).get('id')) or 'new'}") + '_Életbiztosítás összege (Ft)')
        valid_from, valid_to, has_end, priority, is_active, note = _common_period(row or {}, "life_insurance")
        saved = st.form_submit_button("Módosítás mentése" if row else "Életbiztosítás mentése", type="primary")
    if saved:
        try:
            save_item(client, LIFE_INSURANCE_TABLE, validate_life_insurance_rule({"life_insurance_amount_huf": amount, "valid_from": valid_from, "valid_to": valid_to if has_end else None, "priority": priority, "is_active": is_active, "note": note}), _actor(), _text((row or {}).get("id")) or None)
            st.success("Az életbiztosítási szabály mentve.")
        except Exception as exc:
            st.error(f"Nem menthető: {exc}")
    _delete_control(client, LIFE_INSURANCE_TABLE, row, "life_insurance")


def _show_customer_rating(client: Any) -> None:
    st.caption("Ügyfélértékelési bónusz 1-5 értékelési sávval, futárösszeggel és verziózott érvényességgel.")
    data = read_items(client, CUSTOMER_RATING_TABLE)
    if st.button("Alap ügyfélértékelési sávok feltöltése 2026-05-01-től", key="customer_rating_seed_defaults"):
        try:
            existing = {
                (_text(row.get("level_code")), _text(row.get("route_type") or "normal"), _text(row.get("valid_from")))
                for row in data.to_dict("records")
            } if not data.empty else set()
            inserted = 0
            for rule in CUSTOMER_RATING_DEFAULT_RULES:
                marker = (_text(rule["level_code"]), _text(rule["route_type"]), rule["valid_from"].isoformat())
                if marker in existing:
                    continue
                save_item(client, CUSTOMER_RATING_TABLE, validate_customer_rating_rule(rule), _actor())
                inserted += 1
            if inserted:
                _mark_parameters_changed(client)
                data = read_items(client, CUSTOMER_RATING_TABLE)
                st.success(f"{inserted} ügyfélértékelési szabály feltöltve.")
            else:
                st.info("Az alap ügyfélértékelési sávok már szerepelnek a Paraméterértékekben.")
        except Exception as exc:
            st.error(f"Az alap ügyfélértékelési sávok nem tölthetők fel: {exc}")
    if not data.empty:
        view = data.copy()
        view["Túratípus"] = view.get("route_type", pd.Series("normal", index=view.index)).fillna("normal").map(ROUTE_LABELS)
        view["Értékelési sáv"] = [_range(a, b) for a, b in zip(view["rating_min_percent"], view["rating_max_percent"])]
        view["Futár összege"] = view["courier_amount_huf"].map(_money)
        view["Vége"] = view["valid_to"].fillna("Folyamatos")
        st.dataframe(view[["level_code", "Túratípus", "Értékelési sáv", "Futár összege", "valid_from", "Vége", "note"]], use_container_width=True, hide_index=True)
    row = _editor_row(data, "customer_rating", "level_code")
    with st.form(f"customer_rating_form_{_text((row or {}).get('id')) or 'new'}"):
        left, middle, right = st.columns(3)
        level = left.text_input("Megnevezés", value=_text((row or {}).get("level_code")) or "Ügyfélértékelés", key=(f"customer_rating_form_{_text((row or {}).get('id')) or 'new'}") + '_Megnevezés')
        routes = ["normal", "express"]
        route_type = middle.selectbox("Túratípus", routes, index=_index(routes, (row or {}).get("route_type") or "normal"), format_func=ROUTE_LABELS.get, key=(f"customer_rating_form_{_text((row or {}).get('id')) or 'new'}") + '_Túratípus')
        courier_amount = right.number_input("Futár összege (Ft)", min_value=0, value=_int((row or {}).get("courier_amount_huf")), step=100, key=(f"customer_rating_form_{_text((row or {}).get('id')) or 'new'}") + '_Futár összege (Ft)')
        rating_cols = st.columns(2)
        rating_min = rating_cols[0].number_input("Minimum értékelés", min_value=0.0, max_value=5.0, value=_number((row or {}).get("rating_min_percent")), step=0.01, help="Az Excelben szereplő 1-5 skálás átlagértékelés alsó határa.", key=(f"customer_rating_form_{_text((row or {}).get('id')) or 'new'}") + '_Minimum értékelés')
        rating_max = rating_cols[1].number_input("Maximum értékelés", min_value=0.0, max_value=5.0, value=_number((row or {}).get("rating_max_percent")), step=0.01, help="Az Excelben szereplő 1-5 skálás átlagértékelés felső határa.", key=(f"customer_rating_form_{_text((row or {}).get('id')) or 'new'}") + '_Maximum értékelés')
        bounds = st.columns(2)
        has_min = bounds[0].checkbox("Van minimum", value=_clean((row or {}).get("rating_min_percent")) is not None, key=(f"customer_rating_form_{_text((row or {}).get('id')) or 'new'}") + '_Van minimum')
        has_max = bounds[1].checkbox("Van maximum", value=_clean((row or {}).get("rating_max_percent")) is not None, key=(f"customer_rating_form_{_text((row or {}).get('id')) or 'new'}") + '_Van maximum')
        valid_from, valid_to, has_end, priority, is_active, note = _common_period(row or {}, "customer_rating")
        saved = st.form_submit_button("Módosítás mentése" if row else "Ügyfélértékelés mentése", type="primary")
    if saved:
        try:
            save_item(client, CUSTOMER_RATING_TABLE, validate_customer_rating_rule({"level_code": level, "route_type": route_type, "rating_min": rating_min if has_min else None, "rating_max": rating_max if has_max else None, "courier_amount_huf": courier_amount, "valid_from": valid_from, "valid_to": valid_to if has_end else None, "priority": priority, "is_active": is_active, "note": note}), _actor(), _text((row or {}).get("id")) or None)
            st.success("Az ügyfélértékelési szabály mentve.")
        except Exception as exc:
            st.error(f"Nem menthető: {exc}")
    _delete_control(client, CUSTOMER_RATING_TABLE, row, "customer_rating")


def _show_email_templates(client: Any) -> None:
    st.markdown("#### E-mail sablonok")
    st.caption("Ezeket a sablonokat használja a futár profil E-mail küldése menüpontja és az automatikus értesítés.")
    action_cols = st.columns([1, 2])
    if action_cols[0].button("Alap sablonok létrehozása", use_container_width=True, key="email_template_seed_defaults"):
        try:
            created = ensure_default_email_templates(_actor())
            st.success(f"Alap sablonok ellenőrizve. Érintett sorok: {created}")
        except Exception as exc:
            st.error(f"Az alap sablonok nem menthetők: {exc}")

    try:
        template_rows = read_email_templates(active_only=False)
    except Exception as exc:
        st.warning(f"Az e-mail sablonok nem olvashatók: {exc}")
        template_rows = []

    if template_rows:
        view = pd.DataFrame(template_rows)
        view = view.rename(columns={
            "template_key": "Kulcs",
            "template_name": "Megnevezés",
            "subject": "Tárgy",
            "is_active": "Aktív",
            "updated_by": "Módosította",
            "updated_at": "Módosítva",
        })
        visible_columns = [column for column in ["Kulcs", "Megnevezés", "Tárgy", "Aktív", "Módosította", "Módosítva"] if column in view.columns]
        st.dataframe(view[visible_columns], use_container_width=True, hide_index=True)

    default_options = [
        {
            "template_key": key,
            "template_name": str(value.get("name") or key),
            "subject": str(value.get("subject") or ""),
            "body": str(value.get("body") or ""),
            "is_active": True,
        }
        for key, value in DEFAULT_EMAIL_TEMPLATES.items()
    ]
    options = template_rows or default_options
    option_keys = [str(item.get("template_key") or "") for item in options]
    selected_key = st.selectbox(
        "Sablon kiválasztása",
        ["__new__"] + option_keys,
        format_func=lambda value: "Új sablon" if value == "__new__" else next(
            (
                f"{item.get('template_name') or item.get('template_key')} ({item.get('template_key')})"
                for item in options
                if str(item.get("template_key") or "") == value
            ),
            value,
        ),
        key="email_template_selector",
    )
    selected_row = {}
    if selected_key != "__new__":
        selected_row = next((item for item in options if str(item.get("template_key") or "") == selected_key), {})

    with st.form(f"email_template_form_{selected_key}"):
        template_key = st.text_input(
            "Sablon kulcs",
            value=_text(selected_row.get("template_key")) if selected_row else "",
            disabled=selected_key != "__new__",
            help="Rövid technikai kulcs, például payment_rejected.",
            key=(f"email_template_form_{selected_key}") + '_Sablon kulcs',
        )
        template_name = st.text_input("Megnevezés", value=_text(selected_row.get("template_name")), key=(f"email_template_form_{selected_key}") + '_Megnevezés')
        subject = st.text_input("Tárgy", value=_text(selected_row.get("subject")), key=(f"email_template_form_{selected_key}") + '_Tárgy')
        body = st.text_area("Sablon szövege", value=_text(selected_row.get("body")), height=280, key=(f"email_template_form_{selected_key}") + '_Sablon szövege')
        is_active = st.checkbox("Aktív", value=bool(selected_row.get("is_active", True)), key=(f"email_template_form_{selected_key}") + '_Aktív')
        saved = st.form_submit_button("Sablon mentése", type="primary")
    if saved:
        try:
            save_email_template(template_key, template_name, subject, body, is_active, _actor())
            st.success("E-mail sablon mentve.")
            st.rerun()
        except Exception as exc:
            st.error(f"A sablon nem menthető: {exc}")

    used_variables = sorted(set(template_variables(subject) + template_variables(body)))
    st.info(
        "Használható mezők: "
        + ", ".join([
            "{courier_name}",
            "{courier_id}",
            "{month}",
            "{amount_huf}",
            "{document_type}",
            "{document_title}",
            "{admin_message}",
            "{status_note}",
            "{free_text}",
            "{login_url}",
        ])
    )
    if used_variables:
        st.caption("A kiválasztott sablonban szereplő változók: " + ", ".join(f"{{{name}}}" for name in used_variables))


def _show_vehicle_rates_v2(client: Any) -> None:
    from resources.vehicle_rate_rules import TABLE, validate_vehicle_rate, sync_vehicle_rates
    try:
        rows = client.schema("settlement").table(TABLE).select("*").is_("deleted_at", "null").order("valid_from", desc=True).execute().data or []
    except Exception as exc:
        if any(code in str(exc) for code in ("PGRST205", "42P01")):
            st.info("A Paraméterértékek 2.0 telepítéséhez futtasd a sql/hub_finance_excel_parameters_v2.sql migrációt.")
            return
        raise
    if rows and "vehicle_plate" not in rows[0]:
        st.warning("A rendszámonkénti díjazás telepítéséhez futtasd a sql/vehicle_plate_rates_v2.sql migrációt.")
        return
    st.caption("A Hub API, Hub Excel és DevTest közös, rendszámonkénti díjai, lojalitás nélkül. A futárnál maradó összeg az alapdíj és az autóhasználati díj különbsége.")
    if st.button("Összes autó felvétele / autótörzs szinkronizálása", key="vehicle_rates_sync"):
        added = sync_vehicle_rates(client,_actor())
        st.success(f"{added} új rendszám / túratípus beállítás felvéve. A meglévő díjak változatlanok.")
        st.rerun()
    rows = [row for row in rows if row.get("vehicle_plate")]
    search = st.text_input("Rendszám keresése", key="vehicle_rates_plate_search").strip().upper()
    rows = [row for row in rows if not search or search in row["vehicle_plate"]]
    for row in rows:
        row["net_amount_huf"] = row["base_amount_huf"]-row["vehicle_fee_huf"] if row["base_amount_huf"] is not None and row["vehicle_fee_huf"] is not None else None
    visible = pd.DataFrame(rows).reindex(columns=["vehicle_plate","route_type","base_amount_huf","vehicle_fee_huf","net_amount_huf","valid_from","valid_to","is_active"])
    st.dataframe(visible.rename(columns={"vehicle_plate":"Rendszám","route_type":"Túratípus","base_amount_huf":"Alapdíj (Ft)","vehicle_fee_huf":"Autóhasználati díj (Ft)","net_amount_huf":"Futárnál marad (Ft)","valid_from":"Érvényes ettől","valid_to":"Érvényes eddig","is_active":"Aktív"}), use_container_width=True, hide_index=True)
    if not rows:
        return
    selected = st.selectbox("Járműdíjszabály", range(len(rows)),
        format_func=lambda i: f"{rows[i]['vehicle_plate']} · {rows[i]['route_type']} · {rows[i]['valid_from']}",
        key="vehicle_rates_v2_selected")
    row = rows[selected]
    with st.form("vehicle_rates_v2_edit_" + str(row["id"])):
        base = st.number_input("Bázis alapdíj lojalitás nélkül (Ft)", min_value=0, value=int(row["base_amount_huf"] or 0))
        fee = st.number_input("Autóhasználati díj (Ft)", min_value=0, value=int(row["vehicle_fee_huf"] or 0))
        st.caption(f"Futárnál marad lojalitás nélkül: {base-fee:,.0f} Ft")
        valid_from = st.date_input("Érvényes ettől", value=date.fromisoformat(row["valid_from"]))
        valid_to = st.date_input("Érvényes eddig (üres: folyamatos)", value=date.fromisoformat(row["valid_to"]) if row.get("valid_to") else None)
        active = st.checkbox("Aktív", value=row["is_active"])
        note = st.text_input("Megjegyzés", value=row.get("note") or "")
        if st.form_submit_button("Közös paraméter mentése"):
            payload = validate_vehicle_rate({**row, "base_amount_huf":base,"vehicle_fee_huf":fee,
                "valid_from":valid_from.isoformat(),"valid_to":valid_to.isoformat() if valid_to else None,"is_active":active,"note":note})
            save_item(client,TABLE,payload,_actor(),str(row["id"]))
            _mark_parameters_changed(client)
            st.success("A közös díjszabály mentve.")
            st.rerun()


def render_parameter_catalog(client: Any) -> None:
    st.subheader("Paraméterértékek")
    st.caption("Minden szabály külön menüpontban kezelhető. A dátum nélküli zárás folyamatos érvényességet jelent.")
    try:
        tabs = st.tabs(["Kiemelt / Normál napok", "Alap díjak", "Delay bónusz", "Compliance bónusz", "Időszakos díjak", "Céltartalék / Biztosítás", "Lojalitási bónusz", "EFO", "Életbiztosítás", "Ügyfélértékelés", "E-mail sablonok", "Paraméterértékek 2.0"])
        with tabs[0]: _show_days(client)
        with tabs[1]: _show_base_rates(client)
        with tabs[2]: _show_performance(client, DELAY_TABLE, "Delay bónusz", "delay")
        with tabs[3]: _show_performance(client, COMPLIANCE_TABLE, "Compliance bónusz", "compliance")
        with tabs[4]: _show_periodic(client)
        with tabs[5]: _show_reserve_insurance(client)
        with tabs[6]: _show_loyalty_bonus(client)
        with tabs[7]: _show_efo_assignments(client)
        with tabs[8]: _show_life_insurance(client)
        with tabs[9]: _show_customer_rating(client)
        with tabs[10]: _show_email_templates(client)
        with tabs[11]: _show_vehicle_rates_v2(client)
    except ValueError as exc:
        st.error(f"A paraméter értéke hibás: {exc}")
    except Exception as exc:
        st.error("A settlement paramétertáblák nem olvashatók. Ha most telepíted először, futtasd a `sql/settlement_parameterized_base_rate.sql` fájlt a Supabase SQL Editorban. Részlet: " + str(exc))
