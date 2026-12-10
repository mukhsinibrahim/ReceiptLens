"""General, dynamic parsing of OCR text from receipts, invoices, and bank deposit slips.

Extracts vendor/organization, date, tax, total, currency, and category with zero
hardcoded document values, plus SHA-256 duplicate detection.
"""

import hashlib
import re
from datetime import datetime

from backend.database import get_db_connection

# --------------------------------------------------------------------------
# Hashing / duplicates
# --------------------------------------------------------------------------


def compute_file_hash(file_bytes):
    """Return the SHA-256 hex digest for uploaded file bytes."""
    return hashlib.sha256(file_bytes).hexdigest()


def check_duplicate_hash(user_id, file_hash):
    """Check whether the user already saved a receipt with the same file hash."""
    if not user_id or not file_hash:
        return False, None

    conn = get_db_connection()
    try:
        row = conn.execute(
            """
            SELECT id, vendor, receipt_date, category, tax, total, created_at
            FROM receipts
            WHERE user_id = ? AND file_hash = ?
            ORDER BY id DESC
            LIMIT 1
            """,
            (user_id, file_hash),
        ).fetchone()
        if row is None:
            return False, None
        return True, dict(row)
    finally:
        conn.close()


# --------------------------------------------------------------------------
# Noise filtering & monetary amount extraction
# --------------------------------------------------------------------------

CURRENCY_MARKERS = r"(?:TZS|TSHS?|T\.?SHS?|KES|KSHS?|K\.?SHS?|UGX|USHS?|U\.?SHS?|USD|EUR|GBP|ZAR|NGN|INR|\$|€|£|₦|₹|/=|/-)"
_CURRENCY_RE = re.compile(CURRENCY_MARKERS, re.IGNORECASE)

# Relaxed monetary regex (handles comma-grouped & imperfect comma amounts after noise cleanup)
AMOUNT_RE = re.compile(r"(?<![\d.,])(\d[\d,]*(?:\.\d{1,2})?)(?!\d)(?!\s*%)")

_DATE_LIKE_RE = re.compile(
    r"\b\d{1,4}[-/]\d{1,2}[-/]\d{2,4}\b"
    r"|\b\d{1,2}\.\d{1,2}\.(?:19|20)\d{2}\b"
    r"|\b(?:19|20)\d{2}\.\d{1,2}\.\d{1,2}\b"
    r"|\b\d{1,2}:\d{2}(?::\d{2})?\b"
)
_PERCENT_RE = re.compile(r"\(?\d+(?:[.,]\d+)?\s*%\)?")
_PHONE_RE = re.compile(
    r"(?<!\d)(?:\+?255[\s\-]*\d[\d\s\-]{7,11}\d|0[67]\d[\d\s\-]{6,10}\d|(?<!\.)0[67]\d{4,}|\+\d{1,3}[\s\-]?\(?\d{2,4}\)?[\s\-]?\d{3,4}[\s\-]?\d{3,4})(?!\d)"
)
_LONG_ACCOUNT_OR_ID_RE = re.compile(
    r"\b\d{10,16}\b"
    r"|\b\d{3,6}(?:[\-\s]\d{3,6}){2,4}\b"
)
_ID_LABEL_VALUE_RE = re.compile(
    r"\b(?:A/C|ACC(?:OUNT)?\s*(?:NO|NUM|NUMBER|#)?|TIN|VRN|ZRB|PIN|TAX\s*(?:ID|NO)|"
    r"CONTROL\s*(?:NO|NUM|NUMBER)|REF(?:ERENCE)?\s*(?:NO|#)?|SLIP\s*(?:NO|#)?|"
    r"RECEIPT\s*(?:NO|#)|INVOICE\s*(?:NO|#)|TRAN(?:SACTION)?\s*ID|SERIAL\s*(?:NO|#)|"
    r"PHONE|TEL|MOBILE|CELL)\b\s*[:#\-]?\s*[A-Z0-9\-/\s]{4,24}",
    re.IGNORECASE,
)
_PRECEDING_ID_LABEL_RE = re.compile(
    r"^(?:TIN|VRN|ZRB|PIN|UIN|ZNO|SERIAL\s*NUMBER|RECEIPT\s*NUMBER|ACCOUNT\s*NUMBER|"
    r"AGENT\s*NUMBER|ID\s*NUMBER|CUSTOMER\s*PHONE|RECEIPT\s*VERIFICATION\s*CODE)\b",
    re.IGNORECASE,
)
_DENOMINATION_RE = re.compile(r"\b\d[\d,oOlI]*\s*[xX×]\b")
_LEGAL_LIMIT_RE = re.compile(r"(?:and\s+above|valid\s+only)", re.IGNORECASE)
_MIXED_GROUPS_RE = re.compile(r"^\d{1,3}(?:[.,]\d{3})+[.,]\d{2}$")


def _parse_amount(token):
    """Strip /=, commas, spaces, and currency tokens, then convert to float."""
    s = (token or "").strip()
    s = re.sub(r"\s*(?:[1lI|]?=|/-|/)$", "", s).strip()
    s = _CURRENCY_RE.sub("", s).replace(" ", "").strip()
    if not s:
        return 0.0

    if _MIXED_GROUPS_RE.match(s) and s.count(",") + s.count(".") >= 2:
        digits = re.sub(r"[.,]", "", s)
        s = f"{digits[:-2]}.{digits[-2:]}"
    elif "," in s and "." in s:
        if s.rfind(",") > s.rfind("."):
            s = s.replace(".", "").replace(",", ".")
        else:
            s = s.replace(",", "")
    elif "," in s:
        head, _, tail = s.rpartition(",")
        if s.count(",") > 1 or len(tail) != 2:
            s = s.replace(",", "")
        else:
            s = f"{head}.{tail}"
    elif s.count(".") > 1:
        s = s.replace(".", "")

    try:
        return round(float(s.replace(",", "").replace(" ", "")), 2)
    except ValueError:
        return 0.0


def _clean_handwriting_and_separators(text):
    """Normalize EasyOCR /= misreads, decimal spacing, and space/dot thousand separators."""
    s = text or ""
    # Clean /= and common EasyOCR handwriting misreads at the end of numbers (250,0001=, 250,000l=, 250,000I=, 250,000/-, 15,000=)
    s = re.sub(r"(?<=\d)\s*(?:[/1lI|]?\s*=|/\s*-|/(?=\s|$))", "", s)
    # Repair spaced decimal dots like "18,500 . 00" -> "18,500.00"
    s = re.sub(r"(?<=\d)\s*\.\s*(?=\d{2}(?!\d))", ".", s)
    # Repair space or dot thousand separators followed by 3-digit groups ("250 000" / "250.000" -> "250000")
    s = re.sub(r"(?<!\d)(\d{1,3}(?:[\s.]\d{3})+)(?!\d|[.,]\d)", lambda m: re.sub(r"[\s.]", "", m.group(1)), s)
    s = re.sub(r"(?<=\d)\s+(?=\d{3}(?:\.\d{1,2}|(?=\D|$)))", "", s)
    # Remove spaces around commas inside numbers ("250 , 000" -> "250,000")
    s = re.sub(r"(?<=\d)\s*,\s*(?=\d)", ",", s)
    return s


def _strip_non_monetary_noise(text):
    """Remove account numbers, phone numbers, tax IDs, dates, denominations, and percentages."""
    cleaned = text or ""
    cleaned = _DATE_LIKE_RE.sub(" ", cleaned)
    cleaned = _PERCENT_RE.sub(" ", cleaned)
    cleaned = _DENOMINATION_RE.sub(" ", cleaned)
    cleaned = _ID_LABEL_VALUE_RE.sub(" ", cleaned)
    cleaned = _LONG_ACCOUNT_OR_ID_RE.sub(" ", cleaned)
    cleaned = _PHONE_RE.sub(" ", cleaned)
    cleaned = re.sub(r"(?:\b(?:TEL|PHONE|MOB|MOBILE|FAX)\b[:\s]*)\+?[0-9\s\-().]{7,}", " ", cleaned, flags=re.I)
    cleaned = _clean_handwriting_and_separators(cleaned)
    return cleaned


def _amounts_in(text):
    """Return a list of (value, token, has_currency_hint) monetary amounts in text."""
    cleaned = _strip_non_monetary_noise(text)
    found = []
    for m in AMOUNT_RE.finditer(cleaned):
        token = m.group(1)
        # Skip raw unformatted integers >= 9 digits (bank accounts / phone numbers / control numbers)
        digits_only = token.replace(",", "")
        if "." not in token and len(digits_only) >= 9:
            continue
        value = _parse_amount(token)
        if value <= 0 or value >= 100_000_000:
            continue
        window_before = cleaned[max(0, m.start() - 8) : m.start()]
        window_after = cleaned[m.end() : min(len(cleaned), m.end() + 8)]
        raw_after = (text or "")[max(0, len(text or "") - 10) :]
        has_currency_hint = bool(
            _CURRENCY_RE.search(window_before)
            or _CURRENCY_RE.search(window_after)
            or re.search(r"\d\s*(?:[/1lI|]=|/-)", raw_after)
        )
        found.append((value, token, has_currency_hint))
    return found


def _normalize_lines(raw_text):
    """Accept either newline-joined OCR text or a list of OCR strings."""
    if isinstance(raw_text, (list, tuple)):
        return [str(ln).strip() for ln in raw_text if str(ln).strip()]
    return [ln.strip() for ln in (raw_text or "").splitlines() if ln.strip()]


# --------------------------------------------------------------------------
# Dynamic Vendor / Bank / Organization Extraction
# --------------------------------------------------------------------------

_HEADER_NOISE_RES = [
    re.compile(p, re.IGNORECASE)
    for p in (
        r"\bRECEIPT\b",
        r"TAX\s+INVOICE",
        r"^\W*INVOICE\b",
        r"START\s+OF",
        r"^\W*START\b",
        r"^\W*OF\s+LEGAL\b",
        r"END\s+OF",
        r"\bLEGAL\b",
        r"DEPOSIT\s+SLIP",
        r"PAYING[\-\s]?IN\s+SLIP",
        r"CASH\s+DEPOSIT",
        r"CHEQUE\s+DEPOSIT",
        r"JINA\s+LA\s+AKAUNT",
        r"NAMBARI\s+YA\s+AKAUNTI",
        r"BANK\s+COPY|CUSTOMER\s+COPY|DEPOSITOR\s+COPY|MERCHANT\s+COPY",
        r"\bWELCOME\b",
        r"\bTHANK\b",
        r"\bDUPLICATE\b",
        r"\bTEL\b|\bPHONE\b|\bMOBILE\b|\bCELL\b|\bFAX\b|\bPIN\b|\bTIN\b|\bVRN\b|\bZRB\b|VAT\s*(?:NO|REG)|P\.?\s?O\.?\s?BOX",
        r"WWW\.|HTTPS?:|@",
        r"^\W*(?:ORDER|TABLE|CASHIER|SERVER|DATE|TIME|TERMINAL|INV|SLIP\s*NO|A/C\s*NO|ACCOUNT\s*NO|BRANCH)\b",
    )
]
_PAYEE_LABEL_RE = re.compile(
    r"^(?:ACCOUNT\s*NAME|ACC\.?\s*NAME|PAYEE|BENEFICIARY|PAID\s*TO|INSTITUTION|MERCHANT|VENDOR|TO)\b[:\-\s]*(.*)$",
    re.IGNORECASE,
)


def _clean_entity_name(line):
    cleaned = re.sub(r"[^A-Za-z0-9&'.,\-/\s]", " ", line or "")
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" .,-/:")
    compact = re.sub(r"\s+", "", cleaned)
    if len(cleaned) < 3 or not compact:
        return None
    letters = sum(ch.isalpha() for ch in compact)
    digits = sum(ch.isdigit() for ch in compact)
    if letters < 3 or digits > 0.35 * len(compact) or letters < 0.45 * len(compact):
        return None
    return cleaned.title() if cleaned.isupper() else cleaned


def extract_vendor(raw_text, filename=""):
    """Extract the merchant, organization, or payee/bank name from top clean lines."""
    lines = _normalize_lines(raw_text)

    # First check explicit payee/account-name labels common on bank deposit slips
    for idx, line in enumerate(lines[:18]):
        m = _PAYEE_LABEL_RE.match(line)
        if m:
            candidate_raw = m.group(1).strip()
            if not candidate_raw and idx + 1 < len(lines):
                candidate_raw = lines[idx + 1]
            if candidate_raw and not any(rx.search(candidate_raw) for rx in _HEADER_NOISE_RES):
                cleaned = _clean_entity_name(candidate_raw)
                if cleaned:
                    return cleaned

    for line in lines[:15]:
        if any(rx.search(line) for rx in _HEADER_NOISE_RES):
            continue
        if _PHONE_RE.search(line) or _DATE_LIKE_RE.search(line) or _LONG_ACCOUNT_OR_ID_RE.search(line):
            continue
        if _CURRENCY_RE.search(line) and any(ch.isdigit() for ch in line):
            continue
        cleaned = _clean_entity_name(line)
        if cleaned:
            return cleaned

    return "Unknown Merchant"


# --------------------------------------------------------------------------
# Date Extraction
# --------------------------------------------------------------------------

_MONTHS = {
    "jan": 1, "january": 1, "feb": 2, "february": 2, "mar": 3, "march": 3,
    "apr": 4, "april": 4, "may": 5, "jun": 6, "june": 6, "jul": 7, "july": 7,
    "aug": 8, "august": 8, "sep": 9, "sept": 9, "september": 9, "oct": 10,
    "october": 10, "nov": 11, "november": 11, "dec": 12, "december": 12,
}


def _year(y):
    if y < 100:
        return 2000 + y if y <= 69 else 1900 + y
    return y


def _try_date(y, m, d):
    try:
        return datetime(y, m, d).strftime("%Y-%m-%d")
    except ValueError:
        return None


def extract_date(raw_text):
    """Detect a date across common formats and normalize to YYYY-MM-DD."""
    text = "\n".join(_normalize_lines(raw_text))

    for m in re.finditer(r"\b((?:19|20)\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b", text):
        res = _try_date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
        if res:
            return res

    for m in re.finditer(r"\b(\d{1,2})[-/.](\d{1,2})[-/.]((?:19|20)\d{2}|\d{2})\b", text):
        p1, p2, yr = int(m.group(1)), int(m.group(2)), _year(int(m.group(3)))
        if p1 > 12:
            day, month = p1, p2
        elif p2 > 12:
            month, day = p1, p2
        else:
            day, month = p1, p2
        res = _try_date(yr, month, day)
        if res:
            return res

    for m in re.finditer(
        r"\b(\d{1,2})(?:st|nd|rd|th)?[\s\-]+([A-Za-z]{3,9})\.?,?[\s\-]+((?:19|20)?\d{2})\b", text
    ):
        month = _MONTHS.get(m.group(2).lower())
        if month:
            res = _try_date(_year(int(m.group(3))), month, int(m.group(1)))
            if res:
                return res

    for m in re.finditer(
        r"\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+((?:19|20)\d{2})\b", text
    ):
        month = _MONTHS.get(m.group(1).lower())
        if month:
            res = _try_date(int(m.group(3)), month, int(m.group(2)))
            if res:
                return res

    return datetime.now().strftime("%Y-%m-%d")


# --------------------------------------------------------------------------
# Currency Detection
# --------------------------------------------------------------------------


def extract_currency(raw_text):
    """Detect an explicit currency marker from OCR text and return its ISO code."""
    text = "\n".join(_normalize_lines(raw_text))
    checks = [
        ("TZS", r"\bTZS\b|\bT\.?SHS?\b"),
        ("KES", r"\bKES\b|\bK\.?SHS?\b"),
        ("UGX", r"\bUGX\b|\bU\.?SHS?\b"),
        ("GBP", r"\bGBP\b|£(?![0-9])"),
        ("EUR", r"\bEUR\b|€(?![0-9])"),
        ("NGN", r"\bNGN\b|₦"),
        ("INR", r"\bINR\b|₹"),
        ("ZAR", r"\bZAR\b"),
        ("USD", r"\bUSD\b|\$"),
    ]
    for code, pattern in checks:
        if re.search(pattern, text, re.IGNORECASE):
            return code
    return None


# --------------------------------------------------------------------------
# Smart Total Selection
# --------------------------------------------------------------------------

_TOTAL_ANCHORS = [
    (re.compile(r"AMOUNT\s+IN\s+FIGURES|TOTAL\s+INCL(?:USIVE)?", re.I), 100),
    (re.compile(r"GRAND\s+TOTAL", re.I), 95),
    (
        re.compile(
            r"AMOUNT\s+DUE|BALANCE\s+DUE|TOTAL\s+DUE|AMOUNT\s+DEPOSITED|TOTAL\s+DEPOSIT|"
            r"AMOUNT\s+PAYABLE|TOTAL\s+PAYABLE|NET\s+PAYABLE|TOTAL\s+AMOUNT|AMOUNT\s+TO\s+PAY",
            re.I,
        ),
        90,
    ),
    (re.compile(r"\bTOTAL\b|\bJUMLA\b", re.I), 70),
    (re.compile(r"AMOUNT\s+PAID|TOTAL\s+PAID|\bPAID\b", re.I), 45),
    (re.compile(r"\bCASH\b|\bCARD\b|\bVISA\b|\bMASTERCARD\b|\bM-?PESA\b", re.I), 35),
    (re.compile(r"\b(?:TZS|TSHS?|KES|KSHS?|UGX|USHS?|USD|EUR|GBP)\b|\$|€|£|/=", re.I), 30),
]

_DEPRIORITIZED_RE = re.compile(
    r"SUB[\s\-]?TOTAL|EXCLUSIVE(?:\s+OF\s+TAX)?|\bEXCL\b|NET\s+AMOUNT|BEFORE\s+TAX|PRE[\s\-]?TAX|TAXABLE",
    re.I,
)
_EXCLUDED_TOTAL_RE = re.compile(
    r"TOTAL\s+(?:TAX|VAT|GST|ITEMS?|QTY|QUANTITY|DISCOUNT|SAVINGS?)|"
    r"\bCHANGE\b|\bTENDERED\b|\bACCOUNT\s*(?:NO|NUMBER)\b|\bA/C\b|\bTIN\b|\bVRN\b|"
    r"\bCONTROL\s*NO\b|\bTEL\b|\bPHONE\b",
    re.I,
)
_TAX_WORD_RE = re.compile(r"\bTAX\b|\bVAT\b|\bGST\b|USHURU", re.I)


_SECTION_STOP_RE = re.compile(
    r"AMOUNT\s+IN\s+WORDS|KIASI\s+KWA\s+MANENO|PURPOSE|DEPOSITOR|SIGNATURE|CUSTOMER\s+PHONE",
    re.I,
)


def _is_id_value_line(lines, idx):
    """Return True if line idx is the value line right after an ID/Account/Phone label."""
    if _LEGAL_LIMIT_RE.search(lines[idx]):
        return True
    if idx > 0 and _PRECEDING_ID_LABEL_RE.search(lines[idx - 1]):
        return True
    return False


def extract_total(raw_text):
    """Select the final monetary total via anchor priority scoring with non-zero fallback."""
    lines = _normalize_lines(raw_text)
    n = max(len(lines), 1)
    candidates = []  # (score, value)

    for i, line in enumerate(lines):
        if _EXCLUDED_TOTAL_RE.search(line) or _is_id_value_line(lines, i):
            continue

        weight = 0
        for rx, w in _TOTAL_ANCHORS:
            if rx.search(line):
                weight = max(weight, w)
        if not weight:
            continue

        if _DEPRIORITIZED_RE.search(line):
            weight = 5

        amounts = _amounts_in(line)
        # EasyOCR (detail=0) frequently puts anchor label and value across adjacent lines
        if not amounts and weight >= 30:
            for offset in range(1, 5):
                if i + offset >= len(lines):
                    break
                nxt = lines[i + offset]
                if (
                    _EXCLUDED_TOTAL_RE.search(nxt)
                    or _DEPRIORITIZED_RE.search(nxt)
                    or _SECTION_STOP_RE.search(nxt)
                    or _is_id_value_line(lines, i + offset)
                ):
                    break
                nxt_amounts = _amounts_in(nxt)
                if nxt_amounts:
                    amounts = nxt_amounts
                    break

        if amounts:
            candidates.append((weight + 5.0 * i / n, amounts[-1][0]))

    if candidates:
        candidates.sort(key=lambda item: item[0])
        return candidates[-1][1]

    # Fallback: scan ALL extracted lines, filtering account/phone/date/percentage noise,
    # and pick the largest realistic monetary amount between 100 and 100,000,000.
    realistic_range = []
    any_positive = []
    for i, line in enumerate(lines):
        if _EXCLUDED_TOTAL_RE.search(line) or _TAX_WORD_RE.search(line) or _is_id_value_line(lines, i):
            continue
        for value, token, has_currency_hint in _amounts_in(line):
            if not has_currency_hint and "." not in token and "," not in token and 1990 <= value <= 2099:
                continue
            any_positive.append(value)
            if 100.0 <= value <= 100_000_000.0:
                realistic_range.append(value)

    if realistic_range:
        return max(realistic_range)
    return max(any_positive) if any_positive else 0.0


# --------------------------------------------------------------------------
# Tax Extraction
# --------------------------------------------------------------------------

_TAX_KEY_RE = re.compile(r"TOTAL\s+TAX|SALES\s+TAX|\bV\.?A\.?T\.?\b|\bG\.?S\.?T\.?\b|\bTAX\b|USHURU", re.I)
_TAX_EXCLUDE_RE = re.compile(
    r"TAX\s+INVOICE|(?:TAX|VAT|GST)\s+(?:ID|NO|NUMBER|PIN|REG\w*)\b|\bPIN\b|\bTIN\b|\bVRN\b|"
    r"GRAND\s+TOTAL|TOTAL\s+INCL|EXCLUSIVE|INCLUSIVE|BEFORE\s+TAX|PRE[\s\-]?TAX|TAXABLE|SUB[\s\-]?TOTAL|"
    r"\bTOTAL\b(?!\s+TAX)",
    re.I,
)
_TOTAL_TAX_RE = re.compile(r"TOTAL\s+TAX", re.I)


def extract_tax(raw_text, total=0.0):
    """Find tax/VAT/GST amount; defaults to 0.0 if none is listed."""
    lines = _normalize_lines(raw_text)
    explicit_total_tax = None
    others = []

    for i, line in enumerate(lines):
        m = _TAX_KEY_RE.search(line)
        if not m or _TAX_EXCLUDE_RE.search(line):
            continue

        amounts = _amounts_in(line[m.end():])
        if not amounts and i + 1 < len(lines):
            nxt = lines[i + 1]
            if not _TAX_EXCLUDE_RE.search(nxt):
                amounts = _amounts_in(nxt)
        if not amounts:
            continue

        value = amounts[-1][0]
        if total > 0 and value >= total:
            continue
        if _TOTAL_TAX_RE.search(line):
            explicit_total_tax = value
        else:
            others.append(value)

    if explicit_total_tax is not None:
        return explicit_total_tax
    return max(others) if others else 0.0


# --------------------------------------------------------------------------
# Dynamic Category Tagging
# --------------------------------------------------------------------------

CATEGORY_KEYWORDS = {
    "Education": [
        "university", "college", "school", "academy", "institute", "tuition", "fees",
        "school fees", "exam", "semester", "student", "registration fee", "library",
        "hostel", "scholarship", "bursar", "faculty", "campus", "udsm", "dit", "cbe",
    ],
    "Groceries": [
        "supermarket", "hypermarket", "grocery", "groceries", "market", "mart", "minimart",
        "butchery", "butcher", "produce", "vegetables", "fruits", "milk", "bread", "eggs",
        "rice", "sugar", "flour", "wholesale", "provisions", "fresh", "shoppers",
    ],
    "Dining": [
        "restaurant", "cafe", "coffee", "bistro", "grill", "pizza", "burger", "kitchen",
        "diner", "eatery", "lounge", "pub", "bakery", "juice", "chicken", "tea", "lunch",
        "dinner", "breakfast", "takeaway", "dine in", "waiter", "tip", "meal", "latte",
        "cappuccino", "sandwich", "menu",
    ],
    "Transport": [
        "fuel", "petrol", "diesel", "unleaded", "gasoline", "litres", "liters", "pump",
        "gas station", "petro", "taxi", "uber", "bolt", "ride", "fare", "parking", "toll",
        "bus", "train", "airline", "flight", "ticket", "car wash", "lubricant", "shell",
        "totalenergies", "oryx", "puma", "lake oil",
    ],
    "Utilities": [
        "electricity", "electric", "power", "water", "sewer", "internet", "broadband",
        "wifi", "airtime", "data bundle", "telecom", "kwh", "meter", "token", "utility",
        "utilities", "bill", "luku", "tanesco", "dawasco", "kplc",
    ],
    "Supplies": [
        "stationery", "office", "supplies", "printer", "paper", "toner", "ink", "hardware",
        "computer", "laptop", "electronics", "software", "cable", "usb", "tools", "paint",
        "cement", "tech", "cartridge", "pens", "notebooks", "books", "pharmacy", "chemist",
        "clinic", "hospital", "medical", "supplies store",
    ],
}

_CATEGORY_RES = {
    cat: [re.compile(r"(?<![a-z])" + re.escape(k) + r"(?![a-z])") for k in kws]
    for cat, kws in CATEGORY_KEYWORDS.items()
}


def categorize_receipt(vendor, raw_text):
    """Score categories dynamically from vendor/organization name (x3) and body text (x1)."""
    vendor_l = (vendor or "").lower()
    text_l = "\n".join(_normalize_lines(raw_text)).lower()
    best_cat, best_score = "Other", 0
    for cat, rxs in _CATEGORY_RES.items():
        score = sum(3 for rx in rxs if rx.search(vendor_l)) + sum(1 for rx in rxs if rx.search(text_l))
        if score > best_score:
            best_cat, best_score = cat, score
    return best_cat


# --------------------------------------------------------------------------
# Orchestration
# --------------------------------------------------------------------------


def parse_receipt(raw_text, file_hash="", user_id=None, filename=""):
    """Parse OCR text into structured receipt/slip metadata and check for duplicates."""
    vendor = extract_vendor(raw_text, filename=filename)
    receipt_date = extract_date(raw_text)
    total = extract_total(raw_text)
    tax = extract_tax(raw_text, total=total)
    category = categorize_receipt(vendor, raw_text)
    detected_currency = extract_currency(raw_text)
    is_duplicate, existing_receipt = check_duplicate_hash(user_id, file_hash)

    return {
        "vendor": vendor,
        "receipt_date": receipt_date,
        "category": category,
        "tax": round(tax, 2),
        "total": round(total, 2),
        "detected_currency": detected_currency,
        "raw_text": "\n".join(_normalize_lines(raw_text)),
        "file_hash": file_hash or "",
        "is_duplicate": is_duplicate,
        "existing_receipt": existing_receipt,
    }
