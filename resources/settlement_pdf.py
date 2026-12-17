from __future__ import annotations

from calendar import monthrange
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo
from html import escape
from io import BytesIO
from pathlib import Path
from typing import Any
import unicodedata
from resources.pwa_invoice_validation import KP_INVOICE_THRESHOLD_HUF
from resources.summary_document_labels import summary_document_text

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle


GREEN = colors.HexColor("#2f7d32")
RED = colors.HexColor("#e00000")
ORANGE = colors.HexColor("#ff9800")
BLUE = colors.HexColor("#0b57d0")
LIGHT_BORDER = colors.HexColor("#dddddd")
LIGHT_BG = colors.HexColor("#fafafa")
MUTED = colors.HexColor("#666666")


def _font_names() -> tuple[str, str]:
    candidates = [
        (Path("C:/Windows/Fonts/arial.ttf"), Path("C:/Windows/Fonts/arialbd.ttf")),
        (Path("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"), Path("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf")),
    ]
    for regular, bold in candidates:
        if regular.exists() and bold.exists():
            pdfmetrics.registerFont(TTFont("Settlement-Regular", str(regular)))
            pdfmetrics.registerFont(TTFont("Settlement-Bold", str(bold)))
            return "Settlement-Regular", "Settlement-Bold"
    return "Helvetica", "Helvetica-Bold"


def _money(value: Any) -> str:
    return f"{float(value or 0):,.0f} Ft".replace(",", " ")


def _int_money(value: Any) -> int:
    try:
        return int(round(float(value or 0)))
    except (TypeError, ValueError):
        return 0


def _tax_number_is_vat_payer(value: Any) -> bool:
    parts = str(value or "").replace(" ", "").split("-")
    return len(parts) >= 2 and parts[1] == "2"


def _ascii_tax_text(value: Any) -> str:
    text = str(value or "").casefold()
    replacements = {
        "Ăˇ": "a", "Ă©": "e", "Ă­": "i", "Ăł": "o", "Ă¶": "o",
        "Ĺ‘": "o", "Ăş": "u", "ĂĽ": "u", "Ĺ±": "u",
        "á": "a", "é": "e", "í": "i", "ó": "o", "ö": "o",
        "ő": "o", "ú": "u", "ü": "u", "ű": "u",
    }
    for old, new in replacements.items():
        text = text.replace(old, new)
    return "".join(
        char for char in unicodedata.normalize("NFKD", text)
        if not unicodedata.combining(char)
    )


def _tig_kind(courier: dict[str, Any]) -> str:
    fields = [
        courier.get("tig_type"),
        courier.get("tig_mode"),
        courier.get("invoice_type"),
        courier.get("invoice_vat_type"),
        courier.get("vat_status"),
        courier.get("afa_status"),
    ]
    text = " ".join(str(value or "") for value in fields).casefold()
    text = (
        text.replace("á", "a")
        .replace("é", "e")
        .replace("í", "i")
        .replace("ó", "o")
        .replace("ö", "o")
        .replace("ő", "o")
        .replace("ú", "u")
        .replace("ü", "u")
        .replace("ű", "u")
    )
    text = _ascii_tax_text(text)
    employment_fields = [
        courier.get("employment_type"),
        courier.get("employment_status"),
        courier.get("employment"),
        courier.get("jogviszony"),
        courier.get("efo_status"),
    ]
    employment_text = _ascii_tax_text(" ".join(str(value or "") for value in employment_fields).casefold())
    if "efo" in employment_text or "efo" in text:
        return "aam"
    if "ellenoriz" in text or "ellenorz" in text:
        return "aam"
    if any(token in text for token in ["aam", "alanyi", "ado mentes", "adomentes", "nem afas", "nem afa", "non vat"]):
        return "aam"
    if any(token in text for token in ["afas", "afa", "vat", "27", "belfoldi adoalany", "belfoldi ado alany"]):
        return "vat"
    return "vat" if _tax_number_is_vat_payer(courier.get("tax_number")) else "aam"


def _split_gross_vat_amount(gross: Any) -> tuple[int, int, int]:
    gross_value = max(_int_money(gross), 0)
    net = int(round(gross_value / 1.27))
    vat = gross_value - net
    return net, vat, gross_value


def _add_vat_to_net(net: Any) -> tuple[int, int, int]:
    net_value = max(_int_money(net), 0)
    vat = int(round(net_value * 0.27))
    return net_value, vat, net_value + vat


def _document_month(value: Any) -> date:
    if isinstance(value, date):
        return value.replace(day=1)
    text = str(value or "").strip()
    try:
        return date.fromisoformat(text[:10]).replace(day=1)
    except ValueError:
        return date.today().replace(day=1)


def _tig_document_dates(courier: dict[str, Any]) -> dict[str, str]:
    month_start = _document_month(courier.get("document_month"))
    month_end = month_start.replace(day=monthrange(month_start.year, month_start.month)[1])
    due_date = date.today() + timedelta(days=8)
    return {
        "periodStart": month_start.isoformat(),
        "periodEnd": month_end.isoformat(),
        "periodLabel": f"{month_start:%Y.%m.%d} - {month_end:%Y.%m.%d}",
        "performanceDate": due_date.isoformat(),
        "paymentDueDate": due_date.isoformat(),
        "note": f"Futár ID: {courier.get('id') or courier.get('courier_id') or '-'}",
    }


def tig_cash_document_meta(document_meta: dict[str, Any] | None = None) -> dict[str, Any]:
    """Cash instructions use the issue day in Hungary, independently of transfer terms."""
    today = datetime.now(ZoneInfo("Europe/Budapest")).date().isoformat()
    return {**(document_meta or {}), "performanceDate": today, "paymentDueDate": today}


def _tig_cash_net_deduction(cash_amount_huf: Any, courier: dict[str, Any]) -> int:
    cash = max(_int_money(cash_amount_huf), 0)
    if _tig_kind(courier) == "vat":
        return _split_gross_vat_amount(cash)[0]
    return cash


def _tig_service_amount_without_cash_and_tip(amounts: dict[str, float], courier: dict[str, Any]) -> int:
    explicit_service = amounts.get("service") or amounts.get("service_amount") or amounts.get("transfer_service")
    if explicit_service is not None:
        return max(_int_money(explicit_service), 0)
    payable = max(_int_money(amounts.get("payable")), 0)
    tip = max(_int_money(amounts.get("tip") or amounts.get("tip_amount")), 0)
    return max(payable - tip, 0)


def _tig_tip_after_service(payable_huf: Any, service_gross_huf: Any, tip_huf: Any) -> int:
    tip = max(_int_money(tip_huf), 0)
    payable = max(_int_money(payable_huf), 0)
    if payable <= 0:
        return tip
    remaining_after_service = max(payable - max(_int_money(service_gross_huf), 0), 0)
    return min(tip, remaining_after_service)


def _tig_cash_service_row(
    cash_amount_huf: Any,
    document_meta: dict[str, str] | None = None,
    *,
    vat_payer: bool = False,
) -> dict[str, Any]:
    cash = max(_int_money(cash_amount_huf), 0)
    meta = document_meta or tig_cash_document_meta()
    if vat_payer:
        cash_net, cash_vat, cash_gross = _split_gross_vat_amount(cash)
        vat_label = "27%"
    else:
        cash_net, cash_vat, cash_gross = cash, 0, cash
        vat_label = "TAM"
    return {
        "key": "cash_service",
        "label": "KP számla - készpénzes teljesítés",
        "netHuf": cash_net,
        "vatHuf": cash_vat,
        "grossHuf": cash_gross,
        "vatLabel": vat_label,
        "note": "Külön KP sor: aznapi teljesítés, aznapi kifizetés.",
        "performanceDate": meta.get("performanceDate") or "",
        "paymentDueDate": meta.get("performanceDate") or meta.get("paymentDueDate") or "",
        "invoiceMode": "cash",
    }


def build_tig_breakdown(courier: dict[str, Any], amounts: dict[str, float]) -> dict[str, Any]:
    service = _tig_service_amount_without_cash_and_tip(amounts, courier)
    cash = max(_int_money(amounts.get("cash") or amounts.get("cash_amount")), 0)
    tip = max(_int_money(amounts.get("tip") or amounts.get("tip_amount")), 0)
    payable = max(_int_money(amounts.get("payable")), 0)
    document_meta = _tig_document_dates(courier)
    cash_document_meta = tig_cash_document_meta(document_meta)
    vat_payer = _tig_kind(courier) == "vat"
    if vat_payer:
        service_net, service_vat, service_gross = _add_vat_to_net(service)
        tax_label = "27%-os AFA"
    else:
        service_net, service_vat, service_gross = service, 0, service
        tax_label = "AAM"
    cash_row = _tig_cash_service_row(cash, cash_document_meta, vat_payer=vat_payer) if cash else None
    cash_net = _int_money((cash_row or {}).get("netHuf"))
    cash_vat = _int_money((cash_row or {}).get("vatHuf"))
    cash_gross = _int_money((cash_row or {}).get("grossHuf"))
    payable_tip = tip if vat_payer else _tig_tip_after_service(payable, service_gross, tip)
    final_total = max(service_gross + payable_tip, 0)
    rows = [
        {
            "key": "transfer_service",
            "label": "Szállítási díj (494107) - átutalás",
            "netHuf": service_net,
            "vatHuf": service_vat,
            "grossHuf": service_gross,
            "vatLabel": "27%" if vat_payer else "AAM",
            "note": "KP és borravaló nélküli szolgaltátasi dij.",
        }
    ]
    if payable_tip:
        tip_net, tip_vat, tip_gross = payable_tip, 0, payable_tip
        tip_vat_label = "TAM"
        rows.append({
            "key": "tip",
            "label": "Borravaló",
            "netHuf": tip_net,
            "vatHuf": tip_vat,
            "grossHuf": tip_gross,
            "vatLabel": tip_vat_label,
            "note": "Külön tétel.",
        })
    if cash_row:
        rows.append(cash_row)
    return {
        "available": payable > 0 or bool(rows),
        "payableHuf": payable,
        "transferServiceHuf": service,
        "tipHuf": payable_tip,
        "originalTipHuf": tip,
        "cashGrossHuf": cash_gross,
        "cashNetDeductionHuf": cash_net,
        "cashVatHuf": cash_vat,
        "finalTotalHuf": final_total,
        "taxMode": "vat" if vat_payer else "aam",
        "taxLabel": tax_label,
        "documentMeta": document_meta,
        "cashDocumentMeta": cash_document_meta,
        "rows": rows,
    }


def _month_label(value: Any) -> str:
    if isinstance(value, date):
        months = [
            "január", "február", "március", "április", "május", "június",
            "július", "augusztus", "szeptember", "október", "november", "december",
        ]
        return f"{value.year}. {months[value.month - 1]}"
    text = str(value or "").strip()
    return text or "-"


def _styles(regular: str, bold: str) -> dict[str, ParagraphStyle]:
    base = getSampleStyleSheet()
    return {
        "title": ParagraphStyle("title", parent=base["Title"], fontName=bold, fontSize=18, leading=22, alignment=0),
        "h1": ParagraphStyle("h1", parent=base["Heading1"], fontName=bold, fontSize=21, leading=25),
        "h2": ParagraphStyle("h2", parent=base["Heading2"], fontName=bold, fontSize=13, leading=17),
        "body": ParagraphStyle("body", parent=base["BodyText"], fontName=regular, fontSize=9.2, leading=12),
        "small": ParagraphStyle("small", parent=base["BodyText"], fontName=regular, fontSize=8, leading=10, textColor=MUTED),
        "red": ParagraphStyle("red", parent=base["BodyText"], fontName=bold, fontSize=11, leading=14, textColor=RED, alignment=1),
        "center": ParagraphStyle("center", parent=base["BodyText"], fontName=regular, fontSize=9.5, leading=12, alignment=1),
        "big_green": ParagraphStyle("big_green", parent=base["Title"], fontName=bold, fontSize=24, leading=28, textColor=colors.HexColor("#39df43"), alignment=1),
    }


def _table(data: list[list[Any]], widths: list[float], style: list[tuple]) -> Table:
    table = Table(data, colWidths=widths, hAlign="CENTER")
    table.setStyle(TableStyle(style))
    return table


def _email_header(story: list[Any], title: str, courier: dict[str, Any], styles: dict[str, ParagraphStyle], regular: str, bold: str) -> None:
    account = courier.get("email") or "elszamolas@jitt.hu"
    story.append(_table(
        [["Gmail", f"{courier.get('name', '')} <{account}>"]],
        [125 * mm, 125 * mm],
        [
            ("FONTNAME", (0, 0), (0, 0), bold),
            ("FONTSIZE", (0, 0), (0, 0), 21),
            ("TEXTCOLOR", (0, 0), (0, 0), RED),
            ("FONTNAME", (1, 0), (1, 0), bold),
            ("FONTSIZE", (1, 0), (1, 0), 9),
            ("ALIGN", (1, 0), (1, 0), "RIGHT"),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
            ("LINEBELOW", (0, 0), (-1, -1), 0.7, colors.HexColor("#999999")),
        ],
    ))
    story += [Spacer(1, 4 * mm), Paragraph(title, styles["title"])]
    story.append(_table(
        [[Paragraph(f"Zoltán Bagoly &lt;zoltan.bagoly@jitt.hu&gt;<br/>Címzett: {account}", styles["body"]), _month_label(courier.get("document_month"))]],
        [170 * mm, 80 * mm],
        [
            ("FONTNAME", (0, 0), (-1, -1), regular),
            ("FONTSIZE", (0, 0), (-1, -1), 9),
            ("ALIGN", (1, 0), (1, 0), "RIGHT"),
            ("LINEABOVE", (0, 0), (-1, -1), 0.7, colors.HexColor("#999999")),
            ("TOPPADDING", (0, 0), (-1, -1), 6),
        ],
    ))
    story.append(Spacer(1, 8 * mm))


def _document_header(story: list[Any], title: str, courier: dict[str, Any], period: str, styles: dict[str, ParagraphStyle], regular: str, bold: str) -> None:
    story.append(_table(
        [[Paragraph(f"<b>{title}</b>", styles["title"]), Paragraph(f"Elszámolási hónap:<br/><b>{period}</b>", styles["body"])]],
        [170 * mm, 70 * mm],
        [
            ("FONTNAME", (0, 0), (-1, -1), regular),
            ("ALIGN", (1, 0), (1, 0), "RIGHT"),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LINEBELOW", (0, 0), (-1, -1), 1.2, RED),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
        ],
    ))
    story.append(Paragraph(f"{courier.get('name', '')} | Futár ID: {courier.get('id', '')}", styles["body"]))
    story.append(Spacer(1, 8 * mm))


def build_settlement_pdf(courier: dict[str, Any], routes: list[dict[str, Any]], amounts: dict[str, float]) -> bytes:
    regular, bold = _font_names()
    styles = _styles(regular, bold)
    buffer = BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=landscape(A4),
        leftMargin=18 * mm,
        rightMargin=18 * mm,
        topMargin=14 * mm,
        bottomMargin=12 * mm,
    )
    period = _month_label(courier.get("document_month"))
    total_income = (
        float(amounts.get("base") or 0)
        + float(amounts.get("tip") or 0)
        + float(amounts.get("bonus") or 0)
        + float(amounts.get("customer_rating") or 0)
    )
    total_expense = (
        float(amounts.get("malus") or 0)
        + float(amounts.get("atm") or 0)
        + float(amounts.get("other") or 0)
        + float(amounts.get("salary_advance") or 0)
        + float(amounts.get("reserve") or 0)
        + float(amounts.get("insurance") or 0)
    )
    payable = float(amounts.get("payable") or (total_income - total_expense))
    deliveries = int(sum(float(item.get("Rendelések") or item.get("Címek") or 0) for item in routes) or 0)
    index_value = total_income / max(deliveries, 1)

    story: list[Any] = []
    _document_header(story, "Összesítő", courier, period, styles, regular, bold)
    story.append(_table(
        [[
            Paragraph(f"<b>{courier.get('name', '')}</b><br/><br/>", styles["h1"]),
            Paragraph(f"Időszak: <b>{period}</b>", styles["body"]),
        ]],
        [180 * mm, 70 * mm],
        [
            ("BOX", (0, 0), (-1, -1), 0.6, LIGHT_BORDER),
            ("ROUNDEDCORNERS", (0, 0), (-1, -1), 10),
            ("LINEBELOW", (0, 0), (-1, 0), 1.5, RED),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("PADDING", (0, 0), (-1, -1), 14),
        ],
    ))
    story.append(Spacer(1, 6 * mm))
    story.append(_table(
        [[Paragraph("<b>TELJESÍTMÉNY INDEX</b><br/><br/>Minden egyes kiszállított címed átlagosan ennyit ért ebben a hónapban:<br/><br/>"
                    f"<font size='18'><b>kb. {_money(index_value)} / {deliveries}</b></font><br/>FT / KISZÁLLÍTOTT CÍM", styles["center"])]],
        [250 * mm],
        [
            ("BOX", (0, 0), (-1, -1), 1.2, ORANGE),
            ("ROUNDEDCORNERS", (0, 0), (-1, -1), 9),
            ("TEXTCOLOR", (0, 0), (-1, -1), colors.HexColor("#e65100")),
            ("PADDING", (0, 0), (-1, -1), 16),
        ],
    ))
    story.append(Spacer(1, 7 * mm))
    story.append(_table(
        [
            [Paragraph("<b>ALAPADATOK ÉS CÉLTARTALÉK</b>", styles["body"]), Paragraph("<b>BÓNUSZOK ÉS TELJESÍTMÉNY</b>", styles["body"])],
            [
                Paragraph(
                    f"Alap címpénz (Ft/db): <b>{int(amounts.get('base_rate') or 0) or '-'}</b><br/>"
                    f"Nyitó céltartalék: <b>{_money(amounts.get('reserve_before'))}</b><br/>"
                    f"Feltöltés (+): <b>{_money(amounts.get('reserve'))}</b><br/>"
                    f"<font color='red'><b>Záró egyenleg: {_money(amounts.get('reserve_after'))}</b></font>",
                    styles["body"],
                ),
                Paragraph(
                    f"Normál / DSP címek: <b>{deliveries} / 0</b><br/>"
                    f"Just in Time / Értékelés: <b>{_money(amounts.get('bonus'))} / {_money(amounts.get('customer_rating'))}</b><br/>"
                    f"<font color='green'><b>Minőségi Prémium Alap: + {_money(amounts.get('customer_rating'))}</b></font><br/>"
                    f"Sorzók összesen: <b>{_money(amounts.get('base_rate'))}</b>",
                    styles["body"],
                ),
            ],
        ],
        [122 * mm, 122 * mm],
        [
            ("BOX", (0, 0), (-1, -1), 0.6, LIGHT_BORDER),
            ("INNERGRID", (0, 0), (-1, -1), 0.5, colors.white),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("PADDING", (0, 0), (-1, -1), 10),
        ],
    ))
    story.append(Spacer(1, 7 * mm))
    story.append(Paragraph("KP Elszámolás: az automata által be nem fizetett KP a bevételi oldalon üzemanyagként jelenik meg.", styles["body"]))
    story.append(Spacer(1, 4 * mm))
    rows = [
        ["Bevételek", "Ft", "Kiadások", "Ft"],
        ["Szállítási díj:", _money(amounts.get("base")), "Maluszok", _money(amounts.get("malus"))],
        ["DSP (Alap + Bónusz):", f"{_money(amounts.get('base'))} + {_money(amounts.get('bonus'))}", "Károkozás:", _money(amounts.get("damage"))],
        ["Délutáni / Hétvégi b.:", _money(amounts.get("weekend_bonus")), "Telefonhasználat:", _money(amounts.get("phone"))],
        ["EXP / Normál kör (EXP):", _money(amounts.get("express_bonus")), "Biztosítás:", _money(amounts.get("insurance"))],
        ["Minőségi Prémium / CT Felh.:", _money(amounts.get("customer_rating")), "Be nem fiz. KP", _money(amounts.get("atm"))],
        ["Táska / Borravaló / Oktatás:", _money(amounts.get("tip")), "Egyéb (Eszköz/Kár):", _money(amounts.get("other"))],
        ["Üzemanyag megelőleg.", _money(amounts.get("fuel_advance")), "Céltartalék képzése(+):", _money(amounts.get("reserve"))],
        ["BEVÉTELEK ÖSSZESEN", _money(total_income), "KIADÁSOK ÖSSZESEN", _money(total_expense)],
    ]
    story.append(_table(
        rows,
        [75 * mm, 45 * mm, 75 * mm, 45 * mm],
        [
            ("FONTNAME", (0, 0), (-1, -1), regular),
            ("FONTNAME", (0, 0), (-1, 0), bold),
            ("FONTNAME", (0, -1), (-1, -1), bold),
            ("TEXTCOLOR", (0, 0), (-1, 0), colors.HexColor("#aaaaaa")),
            ("TEXTCOLOR", (2, 1), (2, -2), colors.black),
            ("TEXTCOLOR", (3, 4), (3, 5), colors.HexColor("#c62828")),
            ("GRID", (0, 0), (-1, -1), 0.35, LIGHT_BORDER),
            ("ALIGN", (1, 0), (1, -1), "RIGHT"),
            ("ALIGN", (3, 0), (3, -1), "RIGHT"),
            ("PADDING", (0, 0), (-1, -1), 7),
        ],
    ))
    story.append(Spacer(1, 10 * mm))
    story.append(Paragraph("PÉNZÜGYILEG RENDEZENDŐ EGYENLEG:", styles["center"]))
    story.append(Paragraph(_money(payable), styles["big_green"]))
    story.append(Spacer(1, 6 * mm))
    story.append(_table(
        [[Paragraph("<b>Elvétett lehetőségek részletezése:</b><br/><br/>Késés (0,5% alatt): <b>0 Ft</b><br/>Mennyiség (750 felett): <b>0 Ft</b>", styles["body"]),
          Paragraph("<br/><br/>Értékelés (4,92 felett): <b>0 Ft</b><br/>Folyamatok/Foglalás: <b>0 Ft</b>", styles["body"])]],
        [120 * mm, 120 * mm],
        [("BOX", (0, 0), (-1, -1), 0.8, ORANGE), ("PADDING", (0, 0), (-1, -1), 10)],
    ))
    story.append(Spacer(1, 6 * mm))
    story.append(Paragraph("Javított részletező. Észrevétel: elszamolas@jitt.hu | Kifizetés: 18.-ig.", styles["small"]))
    doc.build(story)
    return buffer.getvalue()


def _tig_pdf_rows_from_breakdown(tig_breakdown: dict[str, Any] | None) -> tuple[list[dict[str, Any]], list[dict[str, Any]], int] | None:
    if not isinstance(tig_breakdown, dict):
        return None
    rows = [row for row in (tig_breakdown.get("rows") or []) if isinstance(row, dict)]
    if not rows:
        return None
    cash_rows: list[dict[str, Any]] = []
    transfer_rows: list[dict[str, Any]] = []
    for row in rows:
        key = str(row.get("key") or "")
        if key in {"cash_service", "cash_deduction", "tig_cash_deduction"}:
            cash_rows.append(row)
        else:
            transfer_rows.append(row)
    final_total = _int_money(tig_breakdown.get("finalTotalHuf"))
    if final_total <= 0:
        final_total = sum(_int_money(row.get("grossHuf")) for row in transfer_rows)
    return transfer_rows, cash_rows, final_total


def _tig_pdf_vat_cell(row: dict[str, Any]) -> str:
    vat_label = str(row.get("vatLabel") or "").strip()
    if vat_label:
        return vat_label
    vat_huf = _int_money(row.get("vatHuf"))
    if vat_huf:
        return _money(vat_huf)
    return ""


def build_november_income_example_pdf(courier: dict[str, Any], tig_breakdown: dict[str, Any]) -> bytes:
    """Render the income-only November document using the PWA invoice example layout."""
    from reportlab.pdfgen.canvas import Canvas

    regular, bold = _font_names()
    buf = BytesIO()
    canvas = Canvas(buf, pagesize=A4)
    page_width, page_height = A4
    ink = colors.HexColor('#17231c')
    muted = colors.HexColor('#65736d')
    card = colors.HexColor('#f9faf8')
    border = colors.HexColor('#dce3da')
    green = colors.HexColor('#eef4e5')
    margin = 30
    width = page_width - 2 * margin
    canvas.setFillColor(green)
    canvas.rect(0, 0, page_width, page_height, stroke=0, fill=1)

    def rounded(x, top, w, height, fill=card, stroke=border, radius=12):
        canvas.setFillColor(fill); canvas.setStrokeColor(stroke)
        canvas.roundRect(x, top-height, w, height, radius, stroke=1, fill=1)

    def paragraph(text, x, top, w, font=regular, size=10, leading=15, color=ink):
        style = ParagraphStyle('income_pdf', fontName=font, fontSize=size, leading=leading, textColor=color)
        p = Paragraph(text, style)
        _, h = p.wrap(w, page_height)
        p.drawOn(canvas, x, top-h)
        return h

    meta = _tig_document_dates(courier)
    seller_name = str(courier.get('company_name') or courier.get('name') or '')
    seller_address = str(courier.get('address') or courier.get('company_address') or '-')
    seller_tax = str(courier.get('tax_number') or courier.get('tax_id') or '-')
    y = page_height - margin
    paragraph('Teljesítés-összesítő', margin, y, width, bold, 16, 20)
    y -= 30
    gap = 10
    col = (width-gap)/2
    buyer_lines = '<b>VEVŐ</b><br/><b>Just in Time Transport Hungary Kft.</b><br/>1201 Budapest<br/>Atléta utca 44.<br/>Adószám: 32649460-2-43'
    seller_lines = '<b>ELADÓ</b><br/><b>'+escape(seller_name)+'</b><br/>'+escape(seller_address)+'<br/><br/>Adószám: '+escape(seller_tax)
    style = ParagraphStyle('party_measure',fontName=bold,fontSize=10.5,leading=16)
    heights = [Paragraph(lines,style).wrap(col-28,page_height)[1] for lines in (buyer_lines,seller_lines)]
    box_height = max(heights)+28
    for x, lines in ((margin,buyer_lines),(margin+col+gap,seller_lines)):
        rounded(x,y,col,box_height)
        paragraph(lines,x+14,y-14,col-28,bold,10.5,16)
    y -= box_height+10
    detail = (f"<u><b>Teljesítési időszak: {escape(str(meta['periodLabel']))}</b></u><br/>"
              f"<b>Teljesítés: {escape(str(meta['performanceDate']))} (T+8 nap)</b><br/>"
              f"<b>Fizetési határidő: {escape(str(meta['paymentDueDate']))} (T+8 nap)</b><br/>"
              f"<b>Megjegyzés: {escape(str(meta['note']))}</b>")
    h = Paragraph(detail,style).wrap(width-28,page_height)[1]+28
    rounded(margin,y,width,h)
    paragraph(detail,margin+14,y-14,width-28,bold,10.5,16)
    y -= h+10
    rows = [r for r in tig_breakdown.get('rows') or [] if r.get('key') not in {'cash_service','cash_deduction','tig_cash_deduction'}]
    header_h, row_h = 34, 52
    total_h = header_h+len(rows)*row_h
    rounded(margin,y,width,total_h)
    canvas.setFillColor(ink)
    canvas.roundRect(margin,y-header_h,width,header_h,10,stroke=0,fill=1)
    canvas.rect(margin,y-header_h,width,header_h-10,stroke=0,fill=1)
    positions = [margin+12, margin+width*0.58, margin+width*0.76, margin+width-12]
    canvas.setFillColor(colors.white); canvas.setFont(bold,9)
    canvas.drawString(positions[0],y-21,'TÉTEL')
    for x, label in zip(positions[1:],('NETTÓ','ÁFA','BRUTTÓ')): canvas.drawRightString(x,y-21,label)
    y -= header_h
    for row in rows:
        canvas.setStrokeColor(border); canvas.line(margin,y,margin+width,y)
        paragraph('<b>'+escape(str(row.get('label') or ''))+'</b>',positions[0],y-8,width*.43,bold,10,13)
        if row.get('note'): paragraph(escape(str(row['note'])),positions[0],y-24,width*.43,regular,8,10,muted)
        canvas.setFillColor(ink); canvas.setFont(bold,10)
        for x, value in zip(positions[1:],(_money(row.get('netHuf')), _tig_pdf_vat_cell(row), _money(row.get('grossHuf')))):
            canvas.drawRightString(x,y-24,str(value))
        y -= row_h
    canvas.showPage(); canvas.save()
    return buf.getvalue()


def build_tig_pdf(courier: dict[str, Any], amounts: dict[str, float], tig_breakdown: dict[str, Any] | None = None) -> bytes:
    if (tig_breakdown or {}).get('incomeOnlyExample'):
        return build_november_income_example_pdf(courier, tig_breakdown)
    regular, bold = _font_names()
    base_styles = _styles(regular, bold)
    styles = {
        **base_styles,
        "tig_title": ParagraphStyle("tig_title", fontName=bold, fontSize=15, leading=18, textColor=colors.HexColor("#102018")),
        "tig_body": ParagraphStyle("tig_body", fontName=regular, fontSize=8.8, leading=11, textColor=colors.HexColor("#102018")),
        "tig_small": ParagraphStyle("tig_small", fontName=regular, fontSize=7.4, leading=9, textColor=colors.HexColor("#6b7a70")),
        "tig_hero_label": ParagraphStyle("tig_hero_label", fontName=bold, fontSize=7.8, leading=10, textColor=colors.HexColor("#d7f96c"), alignment=1),
        "tig_hero_amount": ParagraphStyle("tig_hero_amount", fontName=bold, fontSize=24, leading=28, textColor=colors.white, alignment=1),
        "tig_hero_month": ParagraphStyle("tig_hero_month", fontName=bold, fontSize=7.5, leading=9, textColor=colors.white, alignment=1),
        "tig_cell": ParagraphStyle("tig_cell", fontName=regular, fontSize=8.2, leading=10, textColor=colors.HexColor("#102018")),
        "tig_cell_bold": ParagraphStyle("tig_cell_bold", fontName=bold, fontSize=8.2, leading=10, textColor=colors.HexColor("#102018")),
        "tig_note": ParagraphStyle("tig_note", fontName=regular, fontSize=7.2, leading=9, textColor=colors.HexColor("#6b7a70")),
    }
    buffer = BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=22 * mm,
        rightMargin=22 * mm,
        topMargin=18 * mm,
        bottomMargin=14 * mm,
    )
    period = _month_label(courier.get("document_month"))
    document_meta = _tig_document_dates(courier)
    cash_document_meta = tig_cash_document_meta(document_meta)
    if (tig_breakdown or {}).get("processType") == "kp_invoice":
        document_meta = cash_document_meta
    service = _tig_service_amount_without_cash_and_tip(amounts, courier)
    cash = max(_int_money(amounts.get("cash") or amounts.get("cash_amount")), 0)
    tip = max(_int_money(amounts.get("tip") or amounts.get("tip_amount")), 0)
    payable = max(_int_money(amounts.get("payable")), 0)
    vat_payer = _tig_kind(courier) == "vat"
    cash_service_row = _tig_cash_service_row(cash, cash_document_meta, vat_payer=vat_payer) if cash else {}
    cash_net = _int_money(cash_service_row.get("netHuf"))
    cash_vat = _int_money(cash_service_row.get("vatHuf"))
    cash_gross = _int_money(cash_service_row.get("grossHuf"))
    courier_id = str(courier.get("id") or "")
    story: list[Any] = []

    def p(value: Any, style_name: str = "tig_body") -> Paragraph:
        return Paragraph(escape(summary_document_text(value)), styles[style_name])

    def rich(text: str, style_name: str = "tig_body") -> Paragraph:
        return Paragraph(summary_document_text(text), styles[style_name])

    document_month = courier.get("document_month")
    month_code = document_month.strftime("%Y-%m") if isinstance(document_month, date) else str(document_month or period)
    document_reference = str(
        courier.get("document_reference")
        or (tig_breakdown or {}).get("documentReference")
        or ""
    ).strip()
    seller_name = str(courier.get("company_name") or courier.get("name") or "")
    seller_address = str(courier.get("address") or courier.get("company_address") or "-")
    seller_tax = str(courier.get("tax_number") or courier.get("tax_id") or "-")
    breakdown_pdf_rows = _tig_pdf_rows_from_breakdown(tig_breakdown)
    cash_breakdown_rows: list[dict[str, Any]] = []
    if breakdown_pdf_rows:
        transfer_breakdown_rows, cash_breakdown_rows, final_total = breakdown_pdf_rows
    elif vat_payer:
        service_net, service_vat, service_gross = _add_vat_to_net(service)
        payable_tip = tip if vat_payer else _tig_tip_after_service(payable, service_gross, tip)
        transfer_breakdown_rows = [{
            "label": f"Szállítási díj (494107) - átutalás ({courier.get('document_reference') or courier_id})",
            "netHuf": service_net,
            "vatHuf": service_vat,
            "grossHuf": service_gross,
            "vatLabel": "27%",
            "note": "KP és borravaló nélküli szolgáltatási díj.",
        }]
        if payable_tip:
            transfer_breakdown_rows.append({
                "label": "Borravaló",
                "netHuf": payable_tip,
                "vatHuf": 0,
                "grossHuf": payable_tip,
                "vatLabel": "TAM",
                "note": "Külön tétel.",
            })
        final_total = service_gross + payable_tip
    else:
        service_net, service_vat, service_gross = service, 0, service
        payable_tip = tip if vat_payer else _tig_tip_after_service(payable, service_gross, tip)
        transfer_breakdown_rows = [{
            "label": f"Szállítási díj (494107) - átutalás ({courier.get('document_reference') or courier_id})",
            "netHuf": service,
            "vatHuf": 0,
            "grossHuf": service,
            "vatLabel": "AAM",
            "note": "KP és borravaló nélküli szolgáltatási díj.",
        }]
        if payable_tip:
            transfer_breakdown_rows.append({
                "label": "Borravaló",
                "netHuf": payable_tip,
                "vatHuf": 0,
                "grossHuf": payable_tip,
                "vatLabel": "TAM",
                "note": "Külön tétel.",
            })
        final_total = service_gross + payable_tip

    if not cash_breakdown_rows and cash_gross:
        cash_breakdown_rows = [cash_service_row]

    story.append(rich("<b>Teljesítés-összesítő</b>", "tig_title"))
    story.append(Spacer(1, 2 * mm))
    story.append(p("Az adott időszakhoz nyilvántartott elszámolási tételek összesítése.", "tig_small"))
    story.append(Spacer(1, 5 * mm))

    story.append(_table(
        [
            [rich("ÖSSZESÍTETT ÖSSZEG", "tig_hero_label")],
            [rich(escape(_money(final_total)), "tig_hero_amount")],
            [rich(escape(f"{month_code} - {document_reference}" if document_reference else month_code), "tig_hero_month")],
        ],
        [166 * mm],
        [
            ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#163326")),
            ("BOX", (0, 0), (-1, -1), 0.8, colors.HexColor("#163326")),
            ("TOPPADDING", (0, 0), (-1, 0), 8),
            ("BOTTOMPADDING", (0, 0), (-1, 0), 0),
            ("TOPPADDING", (0, 1), (-1, 1), 0),
            ("BOTTOMPADDING", (0, 1), (-1, 1), 0),
            ("TOPPADDING", (0, 2), (-1, 2), 0),
            ("BOTTOMPADDING", (0, 2), (-1, 2), 10),
            ("LEFTPADDING", (0, 0), (-1, -1), 10),
            ("RIGHTPADDING", (0, 0), (-1, -1), 10),
        ],
    ))
    story.append(Spacer(1, 5 * mm))

    story.append(_table(
        [
            [
                rich(
                    "<b>ÖSSZESÍTÉST KÉSZÍTŐ</b><br/>"
                    "Just in Time Transport Hungary Kft.<br/>"
                    "1201 Budapest<br/>"
                    "Atléta utca 44.<br/>"
                    "Adószám: 32649460-2-43<br/>"
                    f"<b>Összesített időszak:</b> {escape(str(document_meta['periodLabel']))}<br/>"
                    f"<b>Elszámolási dátum:</b> {escape(str(document_meta['performanceDate']))}<br/>"
                    f"<b>Fizetési határidő:</b> {escape(str(document_meta['paymentDueDate']))}<br/>"
                    f"<b>Megjegyzés:</b> {escape(str(document_meta['note']))}",
                    "tig_body",
                ),
                rich(
                    "<b>KÖZREMŰKÖDŐ</b><br/>"
                    f"{escape(seller_name)}<br/>"
                    f"{escape(seller_address)}<br/><br/>"
                    f"<b>Adószám:</b> {escape(seller_tax)}",
                    "tig_body",
                ),
            ],
        ],
        [81 * mm, 81 * mm],
        [
            ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#f9faf8")),
            ("BOX", (0, 0), (-1, -1), 0.7, colors.HexColor("#c9ddcd")),
            ("INNERGRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#c9ddcd")),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("TOPPADDING", (0, 0), (-1, -1), 9),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 9),
            ("LEFTPADDING", (0, 0), (-1, -1), 9),
            ("RIGHTPADDING", (0, 0), (-1, -1), 9),
        ],
    ))
    story.append(Spacer(1, 5 * mm))

    amount_rows: list[list[Any]] = [["TÉTEL", "NETTÓ", "ÁFA", "BRUTTÓ"]]
    for row in transfer_breakdown_rows:
        note = str(row.get("note") or "")
        label = escape(str(row.get("label") or "Teljesítés-összesítő tétel"))
        label_cell = f"<b>{label}</b>"
        if note:
            label_cell += f"<br/><font color='#6b7a70'>{escape(note)}</font>"
        amount_rows.append([
            rich(label_cell, "tig_cell"),
            rich(f"<b>{escape(_money(_int_money(row.get('netHuf'))))}</b>", "tig_cell_bold"),
            rich(f"<b>{escape(_tig_pdf_vat_cell(row))}</b>", "tig_cell_bold"),
            rich(f"<b>{escape(_money(_int_money(row.get('grossHuf'))))}</b>", "tig_cell_bold"),
        ])
    story.append(_table(
        amount_rows,
        [76 * mm, 30 * mm, 24 * mm, 32 * mm],
        [
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#163326")),
            ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
            ("FONTNAME", (0, 0), (-1, 0), bold),
            ("FONTNAME", (0, 1), (-1, -1), regular),
            ("BOX", (0, 0), (-1, -1), 0.7, colors.HexColor("#c9ddcd")),
            ("INNERGRID", (0, 0), (-1, -1), 0.3, colors.HexColor("#dfe8df")),
            ("BACKGROUND", (0, 1), (-1, -1), colors.white),
            ("ALIGN", (1, 1), (-1, -1), "RIGHT"),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("TOPPADDING", (0, 0), (-1, -1), 8),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
            ("LEFTPADDING", (0, 0), (-1, -1), 8),
            ("RIGHTPADDING", (0, 0), (-1, -1), 8),
        ],
    ))
    story.append(Spacer(1, 5 * mm))

    if cash_breakdown_rows and sum(_int_money(row.get("grossHuf")) for row in cash_breakdown_rows) > KP_INVOICE_THRESHOLD_HUF:
        cash_total = sum(_int_money(row.get("grossHuf")) for row in cash_breakdown_rows)
        story.append(_table(
            [[
                [rich("<b>KÜLÖN KP SZÁMLA SZÜKSÉGES</b>"),
                 p(_money(cash_total), "tig_title"),
                 p("Készpénzes tétel. A KP tételt külön számlán kell kiállítani. Aznapi teljesítés, aznapi kifizetés, TAM.")],
            ]],
            [162 * mm],
            [
                ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#eef8ed")),
                ("BOX", (0, 0), (-1, -1), 1.0, colors.HexColor("#2b6f3a")),
                ("TOPPADDING", (0, 0), (-1, -1), 9),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 9),
                ("LEFTPADDING", (0, 0), (-1, -1), 9),
                ("RIGHTPADDING", (0, 0), (-1, -1), 9),
            ],
        ))
        story.append(Spacer(1, 5 * mm))
        story.append(_table(
            [
                [
                    rich(
                        "<b>VEVŐ - KP SZÁMLA</b><br/>"
                        "Just in Time Transport Hungary Kft.<br/>"
                        "1201 Budapest<br/>"
                        "Atléta utca 44.<br/>"
                        "Adószám: 32649460-2-43<br/>"
                        f"<b>Teljesítési időszak:</b> {escape(str(document_meta['periodLabel']))}<br/>"
                        f"<b>Teljesítés:</b> {escape(str(cash_document_meta['performanceDate']))}<br/>"
                        f"<b>Fizetési határidő:</b> {escape(str(cash_document_meta['paymentDueDate']))}<br/>"
                        f"<b>Megjegyzés:</b> {escape(str(document_meta['note']))}",
                        "tig_body",
                    ),
                    rich(
                        "<b>ELADÓ - KP SZÁMLA</b><br/>"
                        f"{escape(seller_name)}<br/>"
                        f"{escape(seller_address)}<br/><br/>"
                        f"<b>Adószám:</b> {escape(seller_tax)}",
                        "tig_body",
                    ),
                ],
            ],
            [81 * mm, 81 * mm],
            [
                ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#f9faf8")),
                ("BOX", (0, 0), (-1, -1), 0.7, colors.HexColor("#c9ddcd")),
                ("INNERGRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#c9ddcd")),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("TOPPADDING", (0, 0), (-1, -1), 9),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 9),
                ("LEFTPADDING", (0, 0), (-1, -1), 9),
                ("RIGHTPADDING", (0, 0), (-1, -1), 9),
            ],
        ))
        story.append(Spacer(1, 5 * mm))
        cash_amount_rows: list[list[Any]] = [["TÉTEL", "NETTÓ", "ÁFA", "BRUTTÓ"]]
        for row in cash_breakdown_rows:
            # Previously saved breakdowns can still carry the transfer due date.
            row = {**row, "performanceDate": cash_document_meta["performanceDate"],
                   "paymentDueDate": cash_document_meta["paymentDueDate"]}
            note_parts = [
                str(row.get("note") or ""),
                f"Teljesítés: {row.get('performanceDate')}" if row.get("performanceDate") else "",
                f"Kifizetés: {row.get('paymentDueDate')}" if row.get("paymentDueDate") else "",
            ]
            note = " - ".join(part.rstrip(" .") for part in note_parts if part)
            label = escape(str(row.get("label") or "Szállítási díj (494107) - készpénz"))
            label_cell = f"<b>{label}</b>"
            if note:
                label_cell += f"<br/><font color='#6b7a70'>{escape(note)}</font>"
            cash_amount_rows.append([
                rich(label_cell, "tig_cell"),
                rich(f"<b>{escape(_money(_int_money(row.get('netHuf'))))}</b>", "tig_cell_bold"),
                rich(f"<b>{escape(_tig_pdf_vat_cell(row))}</b>", "tig_cell_bold"),
                rich(f"<b>{escape(_money(_int_money(row.get('grossHuf'))))}</b>", "tig_cell_bold"),
            ])
        story.append(_table(
            cash_amount_rows,
            [76 * mm, 30 * mm, 24 * mm, 32 * mm],
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#163326")),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("FONTNAME", (0, 0), (-1, 0), bold),
                ("BOX", (0, 0), (-1, -1), 0.7, colors.HexColor("#c9ddcd")),
                ("INNERGRID", (0, 0), (-1, -1), 0.3, colors.HexColor("#dfe8df")),
                ("BACKGROUND", (0, 1), (-1, -1), colors.white),
                ("ALIGN", (1, 1), (-1, -1), "RIGHT"),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("TOPPADDING", (0, 0), (-1, -1), 8),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
                ("LEFTPADDING", (0, 0), (-1, -1), 8),
                ("RIGHTPADDING", (0, 0), (-1, -1), 8),
            ],
        ))
        story.append(Spacer(1, 5 * mm))

    accepted_text = (
        "Az összesítés a nyilvántartott díjakat, jóváírásokat és levonásokat részletezi. "
        "Eltérés esetén az összesítő tételeihez az alkalmazásban észrevétel rögzíthető."
    )
    story.append(_table(
        [[rich(f"<b>{escape(accepted_text)}</b>", "tig_body")]],
        [166 * mm],
        [
            ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#e8f7e4")),
            ("BOX", (0, 0), (-1, -1), 0.5, colors.HexColor("#e8f7e4")),
            ("LEFTPADDING", (0, 0), (-1, -1), 9),
            ("RIGHTPADDING", (0, 0), (-1, -1), 9),
            ("TOPPADDING", (0, 0), (-1, -1), 8),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
        ],
    ))
    doc.build(story)
    return buffer.getvalue()
