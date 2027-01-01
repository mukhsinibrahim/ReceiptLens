"""Main Flask server, page routes, receipt scanning API, analytics, and CSV export."""

import csv
import hashlib
import io
import json
import os
import re
import secrets
import smtplib
import sys
import threading
import time
import urllib.request
import uuid
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage

from flask import Flask, Response, abort, jsonify, render_template, request, send_from_directory, session, url_for
from flask_login import current_user, login_required, login_user
from PIL import Image, UnidentifiedImageError
from werkzeug.security import check_password_hash, generate_password_hash
from werkzeug.utils import secure_filename

# Ensure project root is on sys.path whether executed as `python backend/app.py` or `gunicorn backend.app:app`
BACKEND_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(BACKEND_DIR)
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

def _load_env_file(dotenv_path):
    """Load environment variables from .env via python-dotenv with a stdlib fallback."""
    try:
        from dotenv import load_dotenv  # type: ignore[import-not-found]

        load_dotenv(dotenv_path)
        load_dotenv()
        return
    except ImportError:
        pass

    if not os.path.isfile(dotenv_path):
        return
    with open(dotenv_path, "r", encoding="utf-8") as env_file:
        for raw_line in env_file:
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            key = key.strip()
            value = value.strip()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
                value = value[1:-1]
            if key:
                os.environ.setdefault(key, value)


_load_env_file(os.path.join(PROJECT_ROOT, ".env"))

from backend.auth import User, auth_bp, get_owner_user_id, login_manager  # noqa: E402
from backend.database import get_db_connection, init_db  # noqa: E402
from backend.ocr_engine import OCRError, extract_text_from_image  # noqa: E402
from backend.parser import (  # noqa: E402
    categorize_receipt,
    compute_file_hash,
    extract_date,
    parse_receipt,
)

FRONTEND_DIR = os.path.join(PROJECT_ROOT, "frontend")
STATIC_DIR = os.path.join(FRONTEND_DIR, "static")
UPLOAD_DIR = os.path.join(PROJECT_ROOT, "uploads")

ALLOWED_EXTENSIONS = {"png", "jpg", "jpeg", "webp"}
ALLOWED_IMAGE_FORMATS = {"PNG", "JPEG", "WEBP"}
MAX_UPLOAD_BYTES = 5 * 1024 * 1024  # 5 MB max upload size
VALID_CATEGORIES = [
    "Education",
    "Groceries",
    "Dining",
    "Transport",
    "Utilities",
    "Supplies",
    "Office & Tech",
    "Healthcare",
    "Other",
]

EXCHANGE_API_URL = "https://open.er-api.com/v6/latest/TZS"
EXCHANGE_CACHE_TTL_SECONDS = 3600

# Offline fallback multipliers relative to 1 TZS (used ONLY when internet is unavailable)
OFFLINE_FALLBACK_RATES = {
    "TZS": 1.0,
    "USD": 0.00038,
    "EUR": 0.00035,
    "KES": 0.049,
    "GBP": 0.00030,
    "UGX": 1.48,
    "ZAR": 0.0074,
    "NGN": 0.62,
    "INR": 0.0336,
}

ZERO_DECIMAL_CURRENCIES = {"TZS", "UGX"}

SECRET_KEY = "my_receiptlens_key"
WEBHOOK_SECRET_KEY = (
    os.getenv("WEBHOOK_SECRET_KEY")
    or os.getenv("MOBILE_MONEY_WEBHOOK_SECRET")
    or SECRET_KEY
)
MOBILE_MONEY_WEBHOOK_SECRET = WEBHOOK_SECRET_KEY
MOBILE_MONEY_PROVIDERS = ("M-Pesa", "Tigo Pesa", "Airtel Money", "AzamPesa")


def _get_webhook_secret_key():
    """Return active webhook secret from env (.env), defaulting to 'my_receiptlens_key'."""
    return (
        os.getenv("WEBHOOK_SECRET_KEY")
        or os.getenv("MOBILE_MONEY_WEBHOOK_SECRET")
        or SECRET_KEY
    ).strip()


def _get_active_session_user_id():
    """Return the authenticated user's isolated owner key ('demo' or str(users.id)), or None."""
    if current_user.is_authenticated:
        owner_id = get_owner_user_id(current_user)
        session["user_id"] = owner_id
        return owner_id
    raw_sid = session.get("user_id")
    if raw_sid is not None and str(raw_sid).strip():
        return str(raw_sid).strip()
    return None

OTP_EXPIRY_MINUTES = 5
OTP_MAX_ATTEMPTS = 5
OTP_RESEND_COOLDOWN_SECONDS = 60
EMAIL_REGEX = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")

# Lightweight in-memory brute-force protection keyed by (client_ip, email)
AUTH_RATE_LIMIT_MAX_FAILURES = 5
AUTH_RATE_LIMIT_BLOCK_SECONDS = 120
AUTH_RATE_LIMIT_MESSAGE = "Too many failed attempts. Try again in 2 minutes."
_auth_failure_tracker = {}
_auth_failure_lock = threading.Lock()


def _get_client_ip():
    """Return best-effort client IP, respecting X-Forwarded-For behind a proxy."""
    forwarded = request.headers.get("X-Forwarded-For", "")
    if forwarded:
        first_ip = forwarded.split(",", 1)[0].strip()
        if first_ip:
            return first_ip
    return (request.remote_addr or "unknown").strip() or "unknown"


def _auth_rate_limit_key(email):
    return (_get_client_ip(), (email or "").strip().lower())


def _prune_expired_rate_limits(now):
    expired_keys = [
        key
        for key, entry in _auth_failure_tracker.items()
        if entry.get("blocked_until", 0.0) and now >= entry["blocked_until"]
    ]
    for key in expired_keys:
        _auth_failure_tracker.pop(key, None)


def _check_auth_rate_limit(email):
    """Return (is_blocked, retry_after_seconds) for (client_ip, email)."""
    key = _auth_rate_limit_key(email)
    now = time.monotonic()
    with _auth_failure_lock:
        entry = _auth_failure_tracker.get(key)
        if not entry:
            return False, 0
        blocked_until = entry.get("blocked_until", 0.0)
        if blocked_until > now:
            return True, max(1, int(blocked_until - now))
        if blocked_until > 0.0 and now >= blocked_until:
            _auth_failure_tracker.pop(key, None)
        return False, 0


def _record_auth_failure(email):
    """Increment failure count for (client_ip, email); block for 120s on 5th failure."""
    key = _auth_rate_limit_key(email)
    now = time.monotonic()
    with _auth_failure_lock:
        if len(_auth_failure_tracker) > 5000:
            _prune_expired_rate_limits(now)
        entry = _auth_failure_tracker.get(key)
        if not entry or (entry.get("blocked_until", 0.0) and now >= entry["blocked_until"]):
            entry = {"failures": 0, "blocked_until": 0.0}
        entry["failures"] += 1
        if entry["failures"] >= AUTH_RATE_LIMIT_MAX_FAILURES:
            entry["blocked_until"] = now + AUTH_RATE_LIMIT_BLOCK_SECONDS
            _auth_failure_tracker[key] = entry
            return True, AUTH_RATE_LIMIT_BLOCK_SECONDS
        _auth_failure_tracker[key] = entry
        return False, 0


def _clear_auth_failures(email):
    """Clear tracked failed attempts for (client_ip, email) after successful auth."""
    key = _auth_rate_limit_key(email)
    with _auth_failure_lock:
        _auth_failure_tracker.pop(key, None)


def _rate_limit_response(retry_after=AUTH_RATE_LIMIT_BLOCK_SECONDS):
    response = jsonify(
        {
            "success": False,
            "locked": True,
            "error": AUTH_RATE_LIMIT_MESSAGE,
            "retry_after": retry_after,
        }
    )
    response.status_code = 429
    response.headers["Retry-After"] = str(retry_after)
    return response


def ensure_otp_tables(conn=None):
    """Ensure users (with is_verified) and email_otps tables exist in SQLite."""
    own_conn = conn is None
    if own_conn:
        conn = get_db_connection()
    try:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                email TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                is_demo INTEGER DEFAULT 0,
                is_verified INTEGER NOT NULL DEFAULT 0,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS email_otps (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                email TEXT NOT NULL,
                code TEXT NOT NULL,
                expires_at TEXT NOT NULL,
                attempts INTEGER NOT NULL DEFAULT 0,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            CREATE INDEX IF NOT EXISTS idx_email_otps_email
                ON email_otps (email);
            """
        )
        user_cols = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(users)").fetchall()
        }
        if "is_verified" not in user_cols:
            conn.execute(
                "ALTER TABLE users ADD COLUMN is_verified INTEGER NOT NULL DEFAULT 0"
            )
            conn.execute("UPDATE users SET is_verified = 1")
        conn.commit()
    finally:
        if own_conn:
            conn.close()


def generate_otp_code():
    """Generate a cryptographically secure 6-digit OTP code."""
    return str(secrets.randbelow(900000) + 100000)


def _get_smtp_credentials():
    """Return cleaned Gmail SMTP credentials stripped of spaces and surrounding quotes."""
    smtp_email = os.getenv("SMTP_EMAIL", "").strip().strip('"').strip("'")
    smtp_password = (
        os.getenv("SMTP_APP_PASSWORD", "")
        .replace(" ", "")
        .strip()
        .strip('"')
        .strip("'")
    )
    return smtp_email, smtp_password


def _is_smtp_configured():
    """Return True when real (non-placeholder) Gmail SMTP credentials are available."""
    smtp_email, smtp_password = _get_smtp_credentials()
    if smtp_email.lower() in {"", "your_email@gmail.com"}:
        return False
    if smtp_password.lower() in {"", "your_16_char_app_password"}:
        return False
    return True


def _print_dev_otp(recipient_email, code, is_reset=False):
    """Print the 6-digit OTP clearly to the Flask console for local offline testing."""
    print(f"[DEV OTP] Code for {recipient_email}: {code}", flush=True)
    if is_reset:
        print(f"[DEV RESET OTP] Code: {code}", flush=True)
    else:
        print(f"[DEV OTP] Code: {code}", flush=True)


def send_otp_email(recipient_email, code, purpose="verify"):
    """Send a 6-digit OTP via Gmail SMTP (465 -> 587 fallback) with graceful local dev fallback."""
    smtp_email, smtp_password = _get_smtp_credentials()
    is_reset = purpose == "reset"

    if not _is_smtp_configured():
        _print_dev_otp(recipient_email, code, is_reset=is_reset)
        return {"dev_mode": True, "smtp_fallback": False, "notice": ""}

    smtp_host = (os.getenv("SMTP_HOST") or "smtp.gmail.com").strip().strip('"').strip("'")
    raw_port = (os.getenv("SMTP_PORT") or "465").strip().strip('"').strip("'")
    try:
        preferred_port = int(raw_port)
    except ValueError:
        preferred_port = 465

    if is_reset:
        subject = "Reset Your ReceiptLens Password"
        lead_text = "Use the 6-digit reset code below to set a new password for your account:"
    else:
        subject = "Your ReceiptLens Verification Code"
        lead_text = "Use the 6-digit verification code below to finish signing in:"

    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = smtp_email
    msg["To"] = recipient_email
    msg.set_content(
        f"{lead_text}\n\n{code}\n\n"
        f"This code expires in {OTP_EXPIRY_MINUTES} minutes. "
        f"If you did not request this code, you can safely ignore this email."
    )
    msg.add_alternative(
        f"""\
<!DOCTYPE html>
<html>
  <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background:#f8fafc; padding:24px; color:#0f172a;">
    <div style="max-width:460px; margin:0 auto; background:#ffffff; border:1px solid #e2e8f0; border-radius:14px; padding:28px;">
      <h2 style="margin:0 0 8px; color:#059669;">ReceiptLens</h2>
      <p style="margin:0 0 18px; color:#475569; font-size:15px;">
        {lead_text}
      </p>
      <div style="font-size:32px; font-weight:800; letter-spacing:8px; text-align:center; padding:16px 12px; background:#ecfdf5; border:1px solid #a7f3d0; border-radius:10px; color:#065f46;">
        {code}
      </div>
      <p style="margin:18px 0 0; color:#64748b; font-size:13px;">
        This code expires in <strong>{OTP_EXPIRY_MINUTES} minutes</strong> (maximum {OTP_MAX_ATTEMPTS} attempts).
        If you didn't request this, you can safely ignore this message.
      </p>
    </div>
  </body>
</html>
""",
        subtype="html",
    )

    ports_to_try = [587, 465] if preferred_port == 587 else [465, 587]
    last_error = None
    for port in ports_to_try:
        try:
            if port == 465:
                with smtplib.SMTP_SSL(smtp_host, 465, timeout=10) as server:
                    server.login(smtp_email, smtp_password)
                    server.send_message(msg)
            else:
                with smtplib.SMTP(smtp_host, 587, timeout=10) as server:
                    server.ehlo()
                    server.starttls()
                    server.ehlo()
                    server.login(smtp_email, smtp_password)
                    server.send_message(msg)
            return {"dev_mode": False, "smtp_fallback": False, "notice": ""}
        except (
            smtplib.SMTPServerDisconnected,
            smtplib.SMTPConnectError,
            OSError,
            TimeoutError,
        ) as exc:
            last_error = exc
            print(f"[SMTP WARN] {smtp_host}:{port} failed ({exc}); trying fallback...", flush=True)
        except smtplib.SMTPException as exc:
            last_error = exc
            print(f"[SMTP WARN] {smtp_host}:{port} SMTP error ({exc})", flush=True)
            break

    print(
        f"[SMTP FALLBACK] Could not send email via {smtp_host} ({last_error}). "
        f"Falling back to local terminal OTP.",
        flush=True,
    )
    _print_dev_otp(recipient_email, code, is_reset=is_reset)
    return {
        "dev_mode": True,
        "smtp_fallback": True,
        "notice": "Local network blocked SMTP — check your terminal for the 6-digit code",
    }


def _detect_mm_provider(sms_text, provider_hint=""):
    """Normalize or detect mobile money provider name from SMS text or hint."""
    combined = f"{provider_hint or ''} {sms_text or ''}".lower()
    if re.search(r"\bazam\s*pesa\b|\bazam\b", combined):
        return "AzamPesa"
    if re.search(r"\btigo\s*pesa\b|\bmixx\b|\btigo\b", combined):
        return "Tigo Pesa"
    if re.search(r"\bairtel\s*money\b|\bairtel\b", combined):
        return "Airtel Money"
    if re.search(r"\bm-?pesa\b|\bvodacom\b", combined):
        return "M-Pesa"
    hint = (provider_hint or "").strip()
    return hint if hint else "M-Pesa"


def parse_mobile_money_sms(sms_text, provider_hint=""):
    """Extract amount (TZS), merchant/payee, reference_id, provider, date, and category from SMS."""
    text = (sms_text or "").strip()
    provider = _detect_mm_provider(text, provider_hint)

    # Strip balance/fee trailing segments so Salio/New balance is never read as transaction amount
    primary_segment = re.split(
        r"\b(?:new\s+(?:m-?pesa\s+)?balance|balance\s+is|salio(?:\s+jipya)?|"
        r"transaction\s+fee|fee\s+was|charges|makato)\b",
        text,
        maxsplit=1,
        flags=re.IGNORECASE,
    )[0]

    amount_tzs = 0.0
    amt_patterns = [
        r"(?:paid|sent|transferred|lipa|umelipa|umetoa|imetumwa|malipo)\s+(?:t\.?shs?|tzs)?\.?\s*([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)(?:\s*(?:/=|/-))?",
        r"\b(?:t\.?shs?|tzs)\.?\s*([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)(?:\s*(?:/=|/-))?",
        r"\b([0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)\s*(?:/=|/-)",
    ]
    for pattern in amt_patterns:
        match = re.search(pattern, primary_segment, re.IGNORECASE)
        if match:
            try:
                amount_tzs = round(float(match.group(1).replace(",", "")), 2)
                if amount_tzs > 0:
                    break
            except ValueError:
                pass

    # Extract Merchant / Payee after "paid to", "sent to", "Paid <amount> to", "lipa kwa", or "kwa"
    merchant = ""
    payee_match = re.search(
        r"(?:\b(?:paid\s+to|sent\s+to|transferred\s+to|lipa\s+kwa|umelipa\s+kwa|to\s+merchant|kwa)|"
        r"\b(?:paid|sent|transferred)\s+(?:t\.?shs?|tzs)?\.?\s*[0-9,]+(?:\.[0-9]{1,2})?(?:\s*(?:/=|/-))?\s+to)\s+"
        r"(?:lipa\s+namba\s+[0-9]+\s*[-:]?\s*)?"
        r"([A-Za-z0-9&'.,\-/\s]{2,60}?)"
        r"(?=\s*(?:\bon\s+\d|\bat\s+\d|\bref\b|\btxn\b|\bkumbukumbu\b|\btarehe\b|\bnew\s+balance\b|\bsalio\b|\bfee\b|\bmakato\b|\.\s|\.$|$))",
        text,
        re.IGNORECASE,
    )
    if payee_match:
        merchant = re.sub(r"\s+", " ", payee_match.group(1)).strip(" .,-:/")

    # Strip leading till/phone digits if a business name follows (e.g. "5543210 - Java House" -> "Java House")
    if merchant:
        till_split = re.match(r"^(?:\+?\d[\d\s\-]{4,14})\s*[-–:]\s*(.+)$", merchant)
        if till_split and any(ch.isalpha() for ch in till_split.group(1)):
            merchant = till_split.group(1).strip()

    if not merchant:
        merchant = f"{provider} Payment"

    # Extract Transaction Reference ID (explicit Ref/Txn ID labels take priority over leading code)
    reference_id = ""
    ref_patterns = [
        r"\b(?:ref(?:erence)?(?:\s*(?:no|id|#))?|txn(?:\s*id)?|receipt\s*(?:no|#)|kumbukumbu|trans(?:action)?\s*id)\s*[:#\-]?\s*([A-Z0-9\-]{5,24})\b",
        r"^\s*([A-Z0-9]{6,14})\s+(?:confirmed|imethibitishwa)\b",
        r"\bconfirmed\.?\s*(?:ref\s*[:#\-]?\s*)?([A-Z0-9]{6,16})\b",
    ]
    skip_ref_words = {
        "CONFIRMED",
        "IMETHIBITISHWA",
        "PAID",
        "SENT",
        "TZS",
        "TSH",
        "AZAMPESA",
        "MPESA",
        "TIGOPESA",
        "AIRTEL",
        "VODACOM",
    }
    for pattern in ref_patterns:
        ref_match = re.search(pattern, text, re.IGNORECASE)
        if ref_match:
            candidate = ref_match.group(1).strip(" .,-:")
            if candidate.upper() not in skip_ref_words:
                reference_id = candidate.upper()
                break

    receipt_date = extract_date(text)
    category = categorize_receipt(merchant, text)
    if category not in VALID_CATEGORIES:
        category = "Other"

    return {
        "provider": provider,
        "amount": amount_tzs,
        "merchant": merchant,
        "reference_id": reference_id,
        "receipt_date": receipt_date,
        "category": category,
    }

_exchange_cache_lock = threading.Lock()
_exchange_cache = {
    "rates": dict(OFFLINE_FALLBACK_RATES),
    "source": "offline_fallback",
    "fetched_at": 0.0,
    "updated_at": None,
}


def get_exchange_rates(force_refresh=False):
    """Fetch and cache real-time market exchange rates (base TZS) for 1 hour."""
    now = time.time()
    with _exchange_cache_lock:
        cache_fresh = (
            not force_refresh
            and _exchange_cache["source"] == "live"
            and (now - _exchange_cache["fetched_at"]) < EXCHANGE_CACHE_TTL_SECONDS
        )
        if cache_fresh:
            return {
                "rates": dict(_exchange_cache["rates"]),
                "source": _exchange_cache["source"],
                "updated_at": _exchange_cache["updated_at"],
                "cache_ttl_seconds": EXCHANGE_CACHE_TTL_SECONDS,
            }

    try:
        req = urllib.request.Request(
            EXCHANGE_API_URL,
            headers={"User-Agent": "ReceiptLens/1.0", "Accept": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=6) as resp:
            payload = json.loads(resp.read().decode("utf-8"))

        raw_rates = payload.get("rates") if isinstance(payload, dict) else None
        if isinstance(raw_rates, dict) and payload.get("result") == "success":
            merged = {"TZS": 1.0}
            for code, fallback_val in OFFLINE_FALLBACK_RATES.items():
                if code == "TZS":
                    continue
                val = raw_rates.get(code)
                merged[code] = float(val) if isinstance(val, (int, float)) and val > 0 else fallback_val

            updated_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            with _exchange_cache_lock:
                _exchange_cache["rates"] = merged
                _exchange_cache["source"] = "live"
                _exchange_cache["fetched_at"] = time.time()
                _exchange_cache["updated_at"] = updated_at
            return {
                "rates": dict(merged),
                "source": "live",
                "updated_at": updated_at,
                "cache_ttl_seconds": EXCHANGE_CACHE_TTL_SECONDS,
            }
    except Exception:
        pass

    with _exchange_cache_lock:
        # Keep any previously fetched live rates if temporarily offline, else offline fallback
        if _exchange_cache["source"] == "live" and _exchange_cache["rates"]:
            return {
                "rates": dict(_exchange_cache["rates"]),
                "source": "live",
                "updated_at": _exchange_cache["updated_at"],
                "cache_ttl_seconds": EXCHANGE_CACHE_TTL_SECONDS,
            }
        fallback_copy = dict(OFFLINE_FALLBACK_RATES)
        return {
            "rates": fallback_copy,
            "source": "offline_fallback",
            "updated_at": _exchange_cache["updated_at"],
            "cache_ttl_seconds": EXCHANGE_CACHE_TTL_SECONDS,
        }


def to_base_tzs(amount, currency_code="TZS"):
    """Convert an amount in currency_code to base TZS using active market rates."""
    code = (currency_code or "TZS").strip().upper()
    rates = get_exchange_rates()["rates"]
    rate = rates.get(code, 1.0)
    if rate <= 0:
        return round(float(amount or 0.0), 2)
    return round(float(amount or 0.0) / rate, 2)


def from_base_tzs(amount_tzs, currency_code="TZS"):
    """Convert an amount from base TZS into currency_code using active market rates."""
    code = (currency_code or "TZS").strip().upper()
    rates = get_exchange_rates()["rates"]
    rate = rates.get(code, 1.0)
    decimals = 0 if code in ZERO_DECIMAL_CURRENCIES else 2
    return round(float(amount_tzs or 0.0) * rate, decimals)


def _allowed_file(filename):
    if "." not in filename:
        return False
    ext = filename.rsplit(".", 1)[1].lower()
    return ext in ALLOWED_EXTENSIONS


def create_app():
    """Application factory creating and configuring the ReceiptLens Flask instance."""
    app = Flask(
        __name__,
        template_folder=FRONTEND_DIR,
        static_folder=STATIC_DIR,
        static_url_path="/static",
    )
    app.config["SECRET_KEY"] = os.environ.get(
        "SECRET_KEY", "receiptlens-prod-ready-secret-key-2026"
    )
    app.config["MAX_CONTENT_LENGTH"] = MAX_UPLOAD_BYTES  # 5 MB upload limit
    app.config["UPLOAD_FOLDER"] = UPLOAD_DIR

    is_secure_env = bool(
        os.environ.get("RAILWAY_ENVIRONMENT")
        or os.environ.get("RAILWAY_ENVIRONMENT_NAME")
        or str(os.environ.get("HTTPS", "")).strip().lower() in {"1", "true", "on", "yes"}
    )
    app.config["SESSION_COOKIE_HTTPONLY"] = True
    app.config["SESSION_COOKIE_SAMESITE"] = "Lax"
    app.config["SESSION_COOKIE_SECURE"] = is_secure_env
    app.config["REMEMBER_COOKIE_HTTPONLY"] = True
    app.config["REMEMBER_COOKIE_SAMESITE"] = "Lax"
    app.config["REMEMBER_COOKIE_SECURE"] = is_secure_env

    os.makedirs(UPLOAD_DIR, exist_ok=True)

    init_db()
    ensure_otp_tables()
    login_manager.init_app(app)
    app.register_blueprint(auth_bp)

    @app.errorhandler(413)
    def handle_request_entity_too_large(_error):
        return (
            jsonify(
                {
                    "success": False,
                    "error": "File is too large. Maximum allowed upload size is 5 MB.",
                }
            ),
            413,
        )

    @app.after_request
    def add_security_headers(response):
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        return response

    @app.route("/manifest.json")
    def pwa_manifest():
        return send_from_directory(
            STATIC_DIR, "manifest.json", mimetype="application/manifest+json"
        )

    @app.route("/sw.js")
    def service_worker():
        response = send_from_directory(
            STATIC_DIR, "sw.js", mimetype="application/javascript"
        )
        response.headers["Service-Worker-Allowed"] = "/"
        response.headers["Cache-Control"] = "no-cache"
        return response

    @app.route("/")
    @login_required
    def dashboard():
        return render_template("index.html", user=current_user)

    @app.route("/uploads/<path:filename>")
    @login_required
    def serve_upload(filename):
        safe_name = os.path.basename(filename)
        if not safe_name or safe_name.startswith("."):
            abort(404)
        return send_from_directory(app.config["UPLOAD_FOLDER"], safe_name)

    @app.route("/api/health", methods=["GET"])
    def health_check():
        return jsonify({"status": "ok", "service": "ReceiptLens"})

    def _issue_and_send_otp(email, is_new_user=False):
        """Generate a 5-minute 6-digit OTP, save it in SQLite, and send via SMTP or dev console."""
        code = generate_otp_code()
        expires_at = (
            datetime.now(timezone.utc) + timedelta(minutes=OTP_EXPIRY_MINUTES)
        ).isoformat()
        conn = get_db_connection()
        try:
            conn.execute("DELETE FROM email_otps WHERE email = ?", (email,))
            conn.execute(
                """
                INSERT INTO email_otps (email, code, expires_at, attempts)
                VALUES (?, ?, ?, 0)
                """,
                (email, code, expires_at),
            )
            conn.commit()
        finally:
            conn.close()

        try:
            delivery = send_otp_email(email, code)
        except (RuntimeError, smtplib.SMTPException, OSError) as exc:
            return (
                jsonify(
                    {
                        "success": False,
                        "error": f"Failed to send verification email: {exc}",
                    }
                ),
                502,
            )

        dev_mode = bool(delivery.get("dev_mode"))
        smtp_fallback = bool(delivery.get("smtp_fallback"))
        notice = delivery.get("notice") or ""
        return jsonify(
            {
                "success": True,
                "status": "otp_required",
                "is_new_user": is_new_user,
                "dev_mode": dev_mode,
                "smtp_fallback": smtp_fallback,
                "notice": notice,
                "email": email,
                "expires_in_seconds": OTP_EXPIRY_MINUTES * 60,
                "resend_cooldown_seconds": OTP_RESEND_COOLDOWN_SECONDS,
                "message": notice or "You received a 6-digit verification code in your email",
            }
        )

    def _handle_register_flow(email, password, name=""):
        """Create a new unverified account (or refresh an unverified pending one) and send a 6-digit OTP."""
        if not email or not EMAIL_REGEX.match(email):
            return (
                jsonify({"success": False, "error": "Please enter a valid email address."}),
                400,
            )
        if not password or len(password) < 6:
            return (
                jsonify(
                    {
                        "success": False,
                        "error": "Password must be at least 6 characters long.",
                    }
                ),
                400,
            )

        conn = get_db_connection()
        is_new_user = False
        try:
            user_row = conn.execute(
                "SELECT id, name, email, password_hash, is_demo, is_verified FROM users WHERE email = ?",
                (email,),
            ).fetchone()

            if user_row is not None and (user_row["is_verified"] or user_row["is_demo"]):
                return (
                    jsonify(
                        {
                            "success": False,
                            "error": "An account with this email already exists. Please log in instead.",
                        }
                    ),
                    409,
                )

            if user_row is not None:
                updated_name = name or user_row["name"] or email.split("@")[0].replace(".", " ").title()
                conn.execute(
                    "UPDATE users SET name = ?, password_hash = ? WHERE id = ?",
                    (updated_name, generate_password_hash(password), user_row["id"]),
                )
            else:
                display_name = name or email.split("@")[0].replace(".", " ").title()
                conn.execute(
                    """
                    INSERT INTO users (name, email, password_hash, is_demo, is_verified)
                    VALUES (?, ?, ?, 0, 0)
                    """,
                    (display_name, email, generate_password_hash(password)),
                )
                is_new_user = True
            conn.commit()
        finally:
            conn.close()

        return _issue_and_send_otp(email, is_new_user=is_new_user)

    @app.route("/api/auth/register", methods=["POST"])
    def register_account():
        """Create account with Email + Password and automatically send a 6-digit verification code."""
        payload = request.get_json(silent=True) or {}
        email = (payload.get("email") or "").strip().lower()
        password = payload.get("password") or ""
        name = (payload.get("name") or "").strip()
        return _handle_register_flow(email, password, name)

    @app.route("/api/auth/forgot-password", methods=["POST"])
    def forgot_password():
        """Issue a 6-digit reset OTP without revealing whether an email is registered."""
        payload = request.get_json(silent=True) or {}
        email = (payload.get("email") or "").strip().lower()

        if not email or not EMAIL_REGEX.match(email):
            return (
                jsonify({"success": False, "error": "Please enter a valid email address."}),
                400,
            )

        generic_message = "If an account exists for that email, a 6-digit reset code has been sent"
        conn = get_db_connection()
        target_exists = False
        code = None
        try:
            user_row = conn.execute(
                "SELECT id, email, is_demo FROM users WHERE email = ?",
                (email,),
            ).fetchone()
            if user_row is not None and not user_row["is_demo"]:
                target_exists = True
                code = generate_otp_code()
                expires_at = (
                    datetime.now(timezone.utc) + timedelta(minutes=OTP_EXPIRY_MINUTES)
                ).isoformat()
                conn.execute("DELETE FROM email_otps WHERE email = ?", (email,))
                conn.execute(
                    """
                    INSERT INTO email_otps (email, code, expires_at, attempts)
                    VALUES (?, ?, ?, 0)
                    """,
                    (email, code, expires_at),
                )
                conn.commit()
        finally:
            conn.close()

        dev_mode = not _is_smtp_configured()
        smtp_fallback = False
        notice = ""
        if target_exists and code:
            try:
                delivery = send_otp_email(email, code, purpose="reset")
                dev_mode = bool(delivery.get("dev_mode"))
                smtp_fallback = bool(delivery.get("smtp_fallback"))
                notice = delivery.get("notice") or ""
            except (RuntimeError, smtplib.SMTPException, OSError) as exc:
                return (
                    jsonify(
                        {
                            "success": False,
                            "error": f"Failed to send reset email: {exc}",
                        }
                    ),
                    502,
                )

        return jsonify(
            {
                "success": True,
                "dev_mode": dev_mode,
                "smtp_fallback": smtp_fallback,
                "notice": notice,
                "email": email,
                "expires_in_seconds": OTP_EXPIRY_MINUTES * 60,
                "resend_cooldown_seconds": OTP_RESEND_COOLDOWN_SECONDS,
                "message": generic_message,
            }
        )

    @app.route("/api/auth/reset-password", methods=["POST"])
    def reset_password():
        """Verify 6-digit reset OTP, update password hash, mark user verified, and log them in."""
        payload = request.get_json(silent=True) or {}
        email = (payload.get("email") or "").strip().lower()
        code = re.sub(r"\D", "", str(payload.get("code") or ""))
        new_password = payload.get("new_password") or ""

        if not email or not EMAIL_REGEX.match(email):
            return (
                jsonify({"success": False, "error": "Please enter a valid email address."}),
                400,
            )
        if len(code) != 6:
            return (
                jsonify(
                    {
                        "success": False,
                        "error": "Please enter the full 6-digit reset code.",
                    }
                ),
                400,
            )
        if len(new_password) < 6:
            return (
                jsonify(
                    {
                        "success": False,
                        "error": "New password must be at least 6 characters long.",
                    }
                ),
                400,
            )

        conn = get_db_connection()
        try:
            otp_row = conn.execute(
                """
                SELECT id, email, code, expires_at, attempts
                FROM email_otps
                WHERE email = ?
                ORDER BY id DESC
                LIMIT 1
                """,
                (email,),
            ).fetchone()

            if otp_row is None:
                return (
                    jsonify(
                        {
                            "success": False,
                            "error": "Invalid or expired reset code. Please request a new code.",
                        }
                    ),
                    400,
                )

            raw_expires = otp_row["expires_at"]
            try:
                expires_dt = datetime.fromisoformat(raw_expires)
                if expires_dt.tzinfo is None:
                    expires_dt = expires_dt.replace(tzinfo=timezone.utc)
            except (TypeError, ValueError):
                expires_dt = datetime.min.replace(tzinfo=timezone.utc)

            if datetime.now(timezone.utc) > expires_dt:
                conn.execute("DELETE FROM email_otps WHERE email = ?", (email,))
                conn.commit()
                return (
                    jsonify(
                        {
                            "success": False,
                            "expired": True,
                            "error": "Reset code has expired. Please request a new code.",
                        }
                    ),
                    400,
                )

            if int(otp_row["attempts"] or 0) >= OTP_MAX_ATTEMPTS:
                conn.execute("DELETE FROM email_otps WHERE email = ?", (email,))
                conn.commit()
                return (
                    jsonify(
                        {
                            "success": False,
                            "locked": True,
                            "attempts_remaining": 0,
                            "error": f"Too many failed attempts (max {OTP_MAX_ATTEMPTS}). Please request a new code.",
                        }
                    ),
                    429,
                )

            if not secrets.compare_digest(str(otp_row["code"]), code):
                new_attempts = int(otp_row["attempts"] or 0) + 1
                if new_attempts >= OTP_MAX_ATTEMPTS:
                    conn.execute("DELETE FROM email_otps WHERE email = ?", (email,))
                    conn.commit()
                    return (
                        jsonify(
                            {
                                "success": False,
                                "locked": True,
                                "attempts_remaining": 0,
                                "error": f"Too many failed attempts (max {OTP_MAX_ATTEMPTS}). Please request a new code.",
                            }
                        ),
                        429,
                    )
                conn.execute(
                    "UPDATE email_otps SET attempts = ? WHERE id = ?",
                    (new_attempts, otp_row["id"]),
                )
                conn.commit()
                remaining = OTP_MAX_ATTEMPTS - new_attempts
                return (
                    jsonify(
                        {
                            "success": False,
                            "attempts_remaining": remaining,
                            "error": f"Invalid reset code. {remaining} attempt{'s' if remaining != 1 else ''} remaining.",
                        }
                    ),
                    400,
                )

            user_row = conn.execute(
                "SELECT id, name, email, is_demo FROM users WHERE email = ?",
                (email,),
            ).fetchone()
            if user_row is None:
                conn.execute("DELETE FROM email_otps WHERE email = ?", (email,))
                conn.commit()
                return (
                    jsonify(
                        {
                            "success": False,
                            "error": "Account not found for this email address.",
                        }
                    ),
                    404,
                )

            conn.execute(
                "UPDATE users SET password_hash = ?, is_verified = 1 WHERE id = ?",
                (generate_password_hash(new_password), user_row["id"]),
            )
            conn.execute("DELETE FROM email_otps WHERE email = ?", (email,))
            conn.commit()
        finally:
            conn.close()

        user_obj = User(
            user_row["id"],
            user_row["name"],
            user_row["email"],
            user_row["is_demo"],
            is_verified=True,
        )
        login_user(user_obj, remember=True)
        owner_id = get_owner_user_id(user_obj)
        session["user_id"] = owner_id
        session["user_email"] = user_obj.email
        session["is_verified"] = True

        return jsonify(
            {
                "success": True,
                "status": "authenticated",
                "redirect": url_for("dashboard"),
                "message": "Password updated successfully.",
                "user": {
                    "id": user_obj.id,
                    "owner_id": owner_id,
                    "name": user_obj.name,
                    "email": user_obj.email,
                    "is_demo": user_obj.is_demo,
                    "is_verified": True,
                },
            }
        )

    @app.route("/api/auth/login", methods=["POST"])
    def unified_login():
        """Classic Log In endpoint (or Register when mode='register'): triggers OTP for new/unverified accounts."""
        payload = request.get_json(silent=True) or {}
        email = (payload.get("email") or "").strip().lower()
        password = payload.get("password") or ""
        name = (payload.get("name") or "").strip()
        mode = (payload.get("mode") or "").strip().lower()

        if mode == "register":
            return _handle_register_flow(email, password, name)

        if not email or not EMAIL_REGEX.match(email):
            return (
                jsonify({"success": False, "error": "Please enter a valid email address."}),
                400,
            )
        if not password:
            return (
                jsonify({"success": False, "error": "Password is required."}),
                400,
            )

        is_blocked, retry_after = _check_auth_rate_limit(email)
        if is_blocked:
            return _rate_limit_response(retry_after)

        conn = get_db_connection()
        try:
            user_row = conn.execute(
                "SELECT id, name, email, password_hash, is_demo, is_verified FROM users WHERE email = ?",
                (email,),
            ).fetchone()
        finally:
            conn.close()

        if user_row is None:
            if mode == "login":
                is_blocked, retry_after = _record_auth_failure(email)
                if is_blocked:
                    return _rate_limit_response(retry_after)
                return (
                    jsonify(
                        {
                            "success": False,
                            "error": "No account found with this email. Click Create account to sign up.",
                        }
                    ),
                    401,
                )
            return _handle_register_flow(email, password, name)

        if not check_password_hash(user_row["password_hash"], password):
            is_blocked, retry_after = _record_auth_failure(email)
            if is_blocked:
                return _rate_limit_response(retry_after)
            return (
                jsonify({"success": False, "error": "Invalid email or password."}),
                401,
            )

        _clear_auth_failures(email)

        if not user_row["is_verified"] and not user_row["is_demo"]:
            return _issue_and_send_otp(email, is_new_user=False)

        user_obj = User(
            user_row["id"],
            user_row["name"],
            user_row["email"],
            user_row["is_demo"],
            is_verified=True,
        )
        login_user(user_obj, remember=True)
        owner_id = get_owner_user_id(user_obj)
        session["user_id"] = owner_id
        session["user_email"] = user_obj.email
        session["is_verified"] = True

        return jsonify(
            {
                "success": True,
                "status": "authenticated",
                "redirect": url_for("dashboard"),
                "user": {
                    "id": user_obj.id,
                    "owner_id": owner_id,
                    "name": user_obj.name,
                    "email": user_obj.email,
                    "is_demo": user_obj.is_demo,
                    "is_verified": True,
                },
            }
        )

    @app.route("/api/auth/request-otp", methods=["POST"])
    def request_otp():
        payload = request.get_json(silent=True) or {}
        email = (payload.get("email") or "").strip().lower()
        password = payload.get("password") or ""
        name = (payload.get("name") or "").strip()
        mode = (payload.get("mode") or "otp").strip().lower()
        is_resend = bool(payload.get("resend"))

        if not email or not EMAIL_REGEX.match(email):
            return (
                jsonify({"success": False, "error": "Please enter a valid email address."}),
                400,
            )

        conn = get_db_connection()
        try:
            user = conn.execute(
                "SELECT id, name, email, password_hash, is_demo, is_verified FROM users WHERE email = ?",
                (email,),
            ).fetchone()

            if mode == "signup":
                if not is_resend and len(password) < 6:
                    return (
                        jsonify(
                            {
                                "success": False,
                                "error": "Password must be at least 6 characters long.",
                            }
                        ),
                        400,
                    )
                if user is not None and user["is_verified"]:
                    return (
                        jsonify(
                            {
                                "success": False,
                                "error": "An account with this email already exists.",
                            }
                        ),
                        409,
                    )
                if user is not None:
                    if not is_resend:
                        updated_name = name or user["name"] or email.split("@")[0]
                        conn.execute(
                            "UPDATE users SET name = ?, password_hash = ? WHERE id = ?",
                            (updated_name, generate_password_hash(password), user["id"]),
                        )
                else:
                    if len(password) < 6:
                        return (
                            jsonify(
                                {
                                    "success": False,
                                    "error": "Password must be at least 6 characters long.",
                                }
                            ),
                            400,
                        )
                    display_name = name or email.split("@")[0].replace(".", " ").title()
                    conn.execute(
                        """
                        INSERT INTO users (name, email, password_hash, is_demo, is_verified)
                        VALUES (?, ?, ?, 0, 0)
                        """,
                        (display_name, email, generate_password_hash(password)),
                    )
            elif user is None:
                if mode == "login" and password:
                    return (
                        jsonify({"success": False, "error": "Invalid email or password."}),
                        401,
                    )
                if password:
                    if len(password) < 6:
                        return (
                            jsonify(
                                {
                                    "success": False,
                                    "error": "Password must be at least 6 characters long.",
                                }
                            ),
                            400,
                        )
                    pw_hash = generate_password_hash(password)
                else:
                    pw_hash = generate_password_hash(secrets.token_urlsafe(24))
                display_name = name or email.split("@")[0].replace(".", " ").title()
                conn.execute(
                    """
                    INSERT INTO users (name, email, password_hash, is_demo, is_verified)
                    VALUES (?, ?, ?, 0, 0)
                    """,
                    (display_name, email, pw_hash),
                )
            else:
                if password and not is_resend:
                    if not check_password_hash(user["password_hash"], password):
                        return (
                            jsonify(
                                {"success": False, "error": "Invalid email or password."}
                            ),
                            401,
                        )

            code = generate_otp_code()
            expires_at = (
                datetime.now(timezone.utc) + timedelta(minutes=OTP_EXPIRY_MINUTES)
            ).isoformat()

            conn.execute("DELETE FROM email_otps WHERE email = ?", (email,))
            conn.execute(
                """
                INSERT INTO email_otps (email, code, expires_at, attempts)
                VALUES (?, ?, ?, 0)
                """,
                (email, code, expires_at),
            )
            conn.commit()
        finally:
            conn.close()

        try:
            delivery = send_otp_email(email, code)
        except (RuntimeError, smtplib.SMTPException, OSError) as exc:
            return (
                jsonify(
                    {
                        "success": False,
                        "error": f"Failed to send verification email: {exc}",
                    }
                ),
                502,
            )

        dev_mode = bool(delivery.get("dev_mode"))
        smtp_fallback = bool(delivery.get("smtp_fallback"))
        notice = delivery.get("notice") or ""
        message = (
            notice
            or (
                "Offline dev mode: 6-digit code printed in the Flask console."
                if dev_mode
                else f"A 6-digit verification code has been sent to {email}."
            )
        )
        return jsonify(
            {
                "success": True,
                "dev_mode": dev_mode,
                "smtp_fallback": smtp_fallback,
                "notice": notice,
                "email": email,
                "expires_in_seconds": OTP_EXPIRY_MINUTES * 60,
                "resend_cooldown_seconds": OTP_RESEND_COOLDOWN_SECONDS,
                "message": message,
            }
        )

    @app.route("/api/auth/verify-otp", methods=["POST"])
    def verify_otp():
        payload = request.get_json(silent=True) or {}
        email = (payload.get("email") or "").strip().lower()
        code = re.sub(r"\D", "", str(payload.get("code") or ""))

        if not email or not EMAIL_REGEX.match(email):
            return (
                jsonify({"success": False, "error": "Please enter a valid email address."}),
                400,
            )
        if len(code) != 6:
            return (
                jsonify(
                    {
                        "success": False,
                        "error": "Please enter the full 6-digit verification code.",
                    }
                ),
                400,
            )

        is_blocked, retry_after = _check_auth_rate_limit(email)
        if is_blocked:
            return _rate_limit_response(retry_after)

        conn = get_db_connection()
        try:
            otp_row = conn.execute(
                """
                SELECT id, email, code, expires_at, attempts
                FROM email_otps
                WHERE email = ?
                ORDER BY id DESC
                LIMIT 1
                """,
                (email,),
            ).fetchone()

            if otp_row is None:
                is_blocked, retry_after = _record_auth_failure(email)
                if is_blocked:
                    return _rate_limit_response(retry_after)
                return (
                    jsonify(
                        {
                            "success": False,
                            "error": "No active verification code found. Please request a new code.",
                        }
                    ),
                    400,
                )

            raw_expires = otp_row["expires_at"]
            try:
                expires_dt = datetime.fromisoformat(raw_expires)
                if expires_dt.tzinfo is None:
                    expires_dt = expires_dt.replace(tzinfo=timezone.utc)
            except (TypeError, ValueError):
                expires_dt = datetime.min.replace(tzinfo=timezone.utc)

            if datetime.now(timezone.utc) > expires_dt:
                conn.execute("DELETE FROM email_otps WHERE email = ?", (email,))
                conn.commit()
                return (
                    jsonify(
                        {
                            "success": False,
                            "expired": True,
                            "error": "Verification code has expired. Please request a new code.",
                        }
                    ),
                    400,
                )

            if int(otp_row["attempts"] or 0) >= OTP_MAX_ATTEMPTS:
                conn.execute("DELETE FROM email_otps WHERE email = ?", (email,))
                conn.commit()
                return (
                    jsonify(
                        {
                            "success": False,
                            "locked": True,
                            "attempts_remaining": 0,
                            "error": f"Too many failed attempts (max {OTP_MAX_ATTEMPTS}). Please request a new code.",
                        }
                    ),
                    429,
                )

            if not secrets.compare_digest(str(otp_row["code"]), code):
                is_blocked, retry_after = _record_auth_failure(email)
                new_attempts = int(otp_row["attempts"] or 0) + 1
                if new_attempts >= OTP_MAX_ATTEMPTS:
                    conn.execute("DELETE FROM email_otps WHERE email = ?", (email,))
                    conn.commit()
                    if is_blocked:
                        return _rate_limit_response(retry_after)
                    return (
                        jsonify(
                            {
                                "success": False,
                                "locked": True,
                                "attempts_remaining": 0,
                                "error": f"Too many failed attempts (max {OTP_MAX_ATTEMPTS}). Please request a new code.",
                            }
                        ),
                        429,
                    )
                conn.execute(
                    "UPDATE email_otps SET attempts = ? WHERE id = ?",
                    (new_attempts, otp_row["id"]),
                )
                conn.commit()
                if is_blocked:
                    return _rate_limit_response(retry_after)
                remaining = OTP_MAX_ATTEMPTS - new_attempts
                return (
                    jsonify(
                        {
                            "success": False,
                            "attempts_remaining": remaining,
                            "error": f"Invalid verification code. {remaining} attempt{'s' if remaining != 1 else ''} remaining.",
                        }
                    ),
                    400,
                )

            user_row = conn.execute(
                "SELECT id, name, email, is_demo, is_verified FROM users WHERE email = ?",
                (email,),
            ).fetchone()
            if user_row is None:
                conn.execute("DELETE FROM email_otps WHERE email = ?", (email,))
                conn.commit()
                return (
                    jsonify(
                        {
                            "success": False,
                            "error": "Account not found for this email address.",
                        }
                    ),
                    404,
                )

            conn.execute(
                "UPDATE users SET is_verified = 1 WHERE id = ?",
                (user_row["id"],),
            )
            conn.execute("DELETE FROM email_otps WHERE email = ?", (email,))
            conn.commit()
        finally:
            conn.close()

        user = User(
            user_row["id"],
            user_row["name"],
            user_row["email"],
            user_row["is_demo"],
            is_verified=True,
        )
        login_user(user, remember=True)
        _clear_auth_failures(email)
        owner_id = get_owner_user_id(user)
        session["user_id"] = owner_id
        session["user_email"] = user.email
        session["is_verified"] = True

        return jsonify(
            {
                "success": True,
                "status": "authenticated",
                "redirect": url_for("dashboard"),
                "user": {
                    "id": user.id,
                    "owner_id": owner_id,
                    "name": user.name,
                    "email": user.email,
                    "is_demo": user.is_demo,
                    "is_verified": True,
                },
            }
        )

    @app.route("/api/exchange-rates", methods=["GET"])
    def exchange_rates():
        force = request.args.get("refresh") == "1"
        result = get_exchange_rates(force_refresh=force)
        return jsonify(
            {
                "success": True,
                "base": "TZS",
                "source": result["source"],
                "updated_at": result["updated_at"],
                "cache_ttl_seconds": result["cache_ttl_seconds"],
                "rates": result["rates"],
            }
        )

    @app.route("/api/scan", methods=["POST"])
    @login_required
    def scan_receipt():
        active_user_id = _get_active_session_user_id()
        if not active_user_id:
            return jsonify({"success": False, "error": "Unauthorized."}), 401

        if "file" not in request.files:
            return jsonify({"success": False, "error": "No image file provided."}), 400

        uploaded = request.files["file"]
        if not uploaded or not uploaded.filename:
            return jsonify({"success": False, "error": "Empty filename."}), 400

        if not _allowed_file(uploaded.filename):
            return (
                jsonify(
                    {
                        "success": False,
                        "error": "Unsupported file format. Please upload a PNG, JPEG, or WEBP image.",
                    }
                ),
                400,
            )

        file_bytes = uploaded.read()
        if not file_bytes:
            return jsonify({"success": False, "error": "Uploaded file is empty."}), 400

        if len(file_bytes) > MAX_UPLOAD_BYTES:
            return (
                jsonify(
                    {
                        "success": False,
                        "error": "File is too large. Maximum allowed upload size is 5 MB.",
                    }
                ),
                413,
            )

        try:
            with Image.open(io.BytesIO(file_bytes)) as img:
                detected_format = (img.format or "").upper()
                img.verify()
        except (UnidentifiedImageError, OSError, ValueError):
            return (
                jsonify(
                    {
                        "success": False,
                        "error": "Invalid image file. Please upload a genuine PNG, JPEG, or WEBP image.",
                    }
                ),
                400,
            )

        if detected_format not in ALLOWED_IMAGE_FORMATS:
            return (
                jsonify(
                    {
                        "success": False,
                        "error": "Unsupported image format. Only PNG, JPEG, and WEBP images are allowed.",
                    }
                ),
                400,
            )

        file_hash = compute_file_hash(file_bytes)
        safe_original = secure_filename(uploaded.filename) or "receipt.png"
        saved_filename = f"u{active_user_id}_{uuid.uuid4().hex[:10]}_{safe_original}"
        saved_path = os.path.join(app.config["UPLOAD_FOLDER"], saved_filename)

        with open(saved_path, "wb") as out_f:
            out_f.write(file_bytes)

        try:
            raw_text, ocr_meta = extract_text_from_image(saved_path)
            raw_lines = ocr_meta.get("raw_lines") or raw_text.splitlines()
            parsed = parse_receipt(
                raw_text,
                file_hash=file_hash,
                user_id=active_user_id,
                filename=safe_original,
            )
            safe_lines = [
                str(ln).encode("ascii", "backslashreplace").decode("ascii")
                for ln in raw_lines
            ]
            safe_parsed = {
                k: (v.encode("ascii", "backslashreplace").decode("ascii") if isinstance(v, str) else v)
                for k, v in parsed.items()
                if k != "raw_text"
            }
            print("RAW OCR:", safe_lines, flush=True)
            print("PARSED RESULT:", safe_parsed, flush=True)
        except OCRError as exc:
            try:
                os.remove(saved_path)
            except OSError:
                pass
            return jsonify({"success": False, "error": str(exc)}), 422
        except Exception as exc:
            return jsonify({"success": False, "error": f"Failed to scan receipt: {exc}"}), 500

        parsed["image_filename"] = saved_filename
        parsed["image_url"] = f"/uploads/{saved_filename}"
        parsed["ocr_meta"] = ocr_meta

        return jsonify({"success": True, "data": parsed})

    @app.route("/api/receipts", methods=["GET"])
    @login_required
    def list_receipts():
        active_user_id = _get_active_session_user_id()
        if not active_user_id:
            return jsonify({"success": False, "error": "Unauthorized."}), 401

        search = (request.args.get("search") or "").strip().lower()
        category_filter = (request.args.get("category") or "").strip()

        conn = get_db_connection()
        try:
            all_rows = conn.execute(
                """
                SELECT id, vendor, receipt_date, category, tax, total,
                       file_hash, image_filename, raw_text, notes,
                       source, provider, reference_id, created_at
                FROM receipts
                WHERE user_id = ?
                ORDER BY receipt_date DESC, id DESC
                """,
                (active_user_id,),
            ).fetchall()
        finally:
            conn.close()

        all_receipts = []
        for row in all_rows:
            item = dict(row)
            item["image_url"] = (
                f"/uploads/{item['image_filename']}" if item.get("image_filename") else ""
            )
            all_receipts.append(item)

        current_month = datetime.now().strftime("%Y-%m")
        monthly_receipts = [
            r for r in all_receipts if (r.get("receipt_date") or "").startswith(current_month)
        ]

        monthly_total = round(sum(float(r["total"] or 0.0) for r in monthly_receipts), 2)
        all_time_total = round(sum(float(r["total"] or 0.0) for r in all_receipts), 2)
        total_tax = round(sum(float(r["tax"] or 0.0) for r in all_receipts), 2)

        current_month_daily_spend = {}
        for r in monthly_receipts:
            date_str = (r.get("receipt_date") or "").strip()
            parts = date_str.split("-")
            if len(parts) == 3 and parts[2].isdigit():
                day_key = str(int(parts[2]))
                current_month_daily_spend[day_key] = round(
                    current_month_daily_spend.get(day_key, 0.0) + float(r["total"] or 0.0), 2
                )

        category_totals = {}
        for r in all_receipts:
            cat = r.get("category") or "Other"
            category_totals[cat] = round(category_totals.get(cat, 0.0) + float(r["total"] or 0.0), 2)

        sorted_breakdown = dict(
            sorted(category_totals.items(), key=lambda pair: pair[1], reverse=True)
        )

        # Apply UI filters for the table list
        filtered = all_receipts
        if category_filter and category_filter.lower() != "all":
            filtered = [r for r in filtered if r["category"] == category_filter]
        if search:
            filtered = [
                r
                for r in filtered
                if search in (r["vendor"] or "").lower()
                or search in (r["category"] or "").lower()
                or search in (r["notes"] or "").lower()
                or search in (r.get("provider") or "").lower()
                or search in (r.get("reference_id") or "").lower()
            ]

        stats = {
            "current_month": current_month,
            "monthly_total": monthly_total,
            "monthly_receipt_count": len(monthly_receipts),
            "all_time_total": all_time_total,
            "receipt_count": len(all_receipts),
            "total_tax": total_tax,
            "category_breakdown": sorted_breakdown,
            "current_month_daily_spend": current_month_daily_spend,
        }

        return jsonify({"success": True, "receipts": filtered, "stats": stats})

    @app.route("/api/receipts", methods=["POST"])
    @login_required
    def create_receipt():
        active_user_id = _get_active_session_user_id()
        if not active_user_id:
            return jsonify({"success": False, "error": "Unauthorized."}), 401

        payload = request.get_json(silent=True) or {}
        vendor = (payload.get("vendor") or "").strip()
        receipt_date = (payload.get("receipt_date") or datetime.now().strftime("%Y-%m-%d")).strip()
        category = (payload.get("category") or "Other").strip()
        if category not in VALID_CATEGORIES:
            category = "Other"

        try:
            raw_tax = float(payload.get("tax") or 0.0)
            raw_total = float(payload.get("total") or 0.0)
        except (TypeError, ValueError):
            return jsonify({"success": False, "error": "Tax and Total must be valid numbers."}), 400

        if not vendor:
            return jsonify({"success": False, "error": "Vendor name is required."}), 400
        if raw_total < 0 or raw_tax < 0:
            return jsonify({"success": False, "error": "Amounts cannot be negative."}), 400

        source_currency = (payload.get("currency") or "TZS").strip().upper()
        tax = to_base_tzs(raw_tax, source_currency)
        total = to_base_tzs(raw_total, source_currency)

        file_hash = (payload.get("file_hash") or "").strip()
        image_filename = os.path.basename((payload.get("image_filename") or "").strip())
        raw_text = payload.get("raw_text") or ""
        notes = (payload.get("notes") or "").strip()
        source = (payload.get("source") or "Receipt Scan").strip()
        provider = (payload.get("provider") or "").strip()
        reference_id = (payload.get("reference_id") or "").strip()

        conn = get_db_connection()
        try:
            cursor = conn.execute(
                """
                INSERT INTO receipts (
                    user_id, vendor, receipt_date, category, tax, total,
                    file_hash, image_filename, raw_text, notes,
                    source, provider, reference_id
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    active_user_id,
                    vendor,
                    receipt_date,
                    category,
                    tax,
                    total,
                    file_hash,
                    image_filename,
                    raw_text,
                    notes,
                    source,
                    provider,
                    reference_id,
                ),
            )
            conn.commit()
            new_id = cursor.lastrowid
            row = conn.execute(
                """
                SELECT id, vendor, receipt_date, category, tax, total,
                       file_hash, image_filename, raw_text, notes,
                       source, provider, reference_id, created_at
                FROM receipts
                WHERE id = ? AND user_id = ?
                """,
                (new_id, active_user_id),
            ).fetchone()
        finally:
            conn.close()

        receipt = dict(row)
        receipt["image_url"] = (
            f"/uploads/{receipt['image_filename']}" if receipt.get("image_filename") else ""
        )
        return jsonify({"success": True, "receipt": receipt}), 201

    @app.route("/api/receipts/<int:receipt_id>", methods=["PUT"])
    @login_required
    def update_receipt(receipt_id):
        active_user_id = _get_active_session_user_id()
        if not active_user_id:
            return jsonify({"success": False, "error": "Unauthorized."}), 401

        payload = request.get_json(silent=True) or {}
        vendor = (payload.get("vendor") or "").strip()
        receipt_date = (payload.get("receipt_date") or "").strip()
        category = (payload.get("category") or "Other").strip()
        notes = (payload.get("notes") or "").strip()

        if category not in VALID_CATEGORIES:
            category = "Other"

        try:
            raw_tax = float(payload.get("tax") or 0.0)
            raw_total = float(payload.get("total") or 0.0)
        except (TypeError, ValueError):
            return jsonify({"success": False, "error": "Tax and Total must be valid numbers."}), 400

        if not vendor or not receipt_date:
            return jsonify({"success": False, "error": "Vendor and Date are required."}), 400

        source_currency = (payload.get("currency") or "TZS").strip().upper()
        tax = to_base_tzs(raw_tax, source_currency)
        total = to_base_tzs(raw_total, source_currency)

        conn = get_db_connection()
        try:
            existing = conn.execute(
                "SELECT id FROM receipts WHERE id = ? AND user_id = ?",
                (receipt_id, active_user_id),
            ).fetchone()
            if existing is None:
                return jsonify({"success": False, "error": "Receipt not found."}), 404

            conn.execute(
                """
                UPDATE receipts
                SET vendor = ?, receipt_date = ?, category = ?, tax = ?, total = ?, notes = ?
                WHERE id = ? AND user_id = ?
                """,
                (vendor, receipt_date, category, tax, total, notes, receipt_id, active_user_id),
            )
            conn.commit()
            updated = conn.execute(
                """
                SELECT id, vendor, receipt_date, category, tax, total,
                       file_hash, image_filename, raw_text, notes,
                       source, provider, reference_id, created_at
                FROM receipts
                WHERE id = ? AND user_id = ?
                """,
                (receipt_id, active_user_id),
            ).fetchone()
        finally:
            conn.close()

        return jsonify({"success": True, "receipt": dict(updated)})

    @app.route("/api/webhooks/status", methods=["GET"])
    @login_required
    def mobile_money_webhook_status():
        secret_key = _get_webhook_secret_key()
        base_url = request.url_root.rstrip("/")
        webhook_url = f"{base_url}/api/webhooks/mobile-money"
        sample_payload = {
            "provider": "M-Pesa",
            "secret_key": secret_key,
            "user_email": current_user.email,
            "sms_text": "BL98X72K Confirmed. You have paid Tsh 15,000.00 to Java House Coffee on 11/12/2026 at 1:15 PM. New balance is Tsh 120,000.00.",
        }
        instructions = [
            "Install MacroDroid or Tasker on your Android phone and create a trigger for incoming SMS from M-Pesa, Mixx/Tigo Pesa, Airtel Money, or AzamPesa.",
            f"Add an HTTP POST action targeting {webhook_url} with Content-Type: application/json.",
            "Include \"sms_text\", \"secret_key\", and your registered \"user_email\" so incoming SMS receipts route straight to your private account.",
        ]
        return jsonify(
            {
                "success": True,
                "webhook_url": webhook_url,
                "secret_key": secret_key,
                "user_email": current_user.email,
                "providers": list(MOBILE_MONEY_PROVIDERS),
                "sample_payload": sample_payload,
                "instructions": instructions,
            }
        )

    @app.route("/api/webhooks/mobile-money", methods=["POST"])
    def mobile_money_webhook():
        payload = request.get_json(silent=True) or {}
        active_user_id = _get_active_session_user_id()
        expected_secret = _get_webhook_secret_key()

        auth_header = (request.headers.get("Authorization") or "").strip()
        bearer_secret = (
            auth_header[7:].strip()
            if auth_header.lower().startswith("bearer ")
            else ""
        )
        provided_secret = str(
            payload.get("secret_key")
            or request.headers.get("X-Webhook-Secret")
            or request.headers.get("X-Secret-Key")
            or bearer_secret
            or ""
        ).strip()

        secret_matches = bool(provided_secret) and secrets.compare_digest(
            provided_secret, expected_secret
        )
        if (provided_secret and not secret_matches) or (
            not active_user_id and not secret_matches
        ):
            return (
                jsonify(
                    {
                        "success": False,
                        "error": "Unauthorized webhook request. Provide a valid secret_key.",
                    }
                ),
                401,
            )

        sms_text = (payload.get("sms_text") or "").strip()
        provider_hint = (payload.get("provider") or "").strip()

        parsed = (
            parse_mobile_money_sms(sms_text, provider_hint=provider_hint)
            if sms_text
            else {
                "provider": _detect_mm_provider("", provider_hint),
                "amount": 0.0,
                "merchant": "",
                "reference_id": "",
                "receipt_date": datetime.now().strftime("%Y-%m-%d"),
                "category": "Other",
            }
        )

        # Allow explicit structured overrides when sent directly or alongside sms_text
        if payload.get("amount") is not None:
            try:
                parsed["amount"] = round(float(payload.get("amount")), 2)
            except (TypeError, ValueError):
                return jsonify({"success": False, "error": "Invalid amount value."}), 400

        if payload.get("merchant"):
            parsed["merchant"] = str(payload.get("merchant")).strip()
        if payload.get("reference_id"):
            parsed["reference_id"] = str(payload.get("reference_id")).strip().upper()
        if payload.get("provider"):
            parsed["provider"] = _detect_mm_provider(sms_text, str(payload.get("provider")))
        if payload.get("category") and payload.get("category") in VALID_CATEGORIES:
            parsed["category"] = payload.get("category")
        if payload.get("receipt_date"):
            parsed["receipt_date"] = str(payload.get("receipt_date")).strip()

        if parsed["amount"] <= 0:
            return (
                jsonify(
                    {
                        "success": False,
                        "error": "Could not detect a valid TZS payment amount from the mobile money payload.",
                    }
                ),
                400,
            )
        if not parsed["merchant"]:
            return (
                jsonify({"success": False, "error": "Merchant or payee name is required."}),
                400,
            )

        if not parsed["reference_id"]:
            digest = hashlib.sha256(
                f"{parsed['provider']}|{parsed['merchant']}|{parsed['amount']}|{parsed['receipt_date']}|{sms_text}".encode(
                    "utf-8"
                )
            ).hexdigest()[:10].upper()
            parsed["reference_id"] = f"MM-{digest}"

        conn = get_db_connection()
        try:
            user_email = (payload.get("user_email") or "").strip().lower()
            if user_email:
                user_row = conn.execute(
                    "SELECT id, is_demo FROM users WHERE email = ?", (user_email,)
                ).fetchone()
                if user_row is None:
                    return (
                        jsonify(
                            {
                                "success": False,
                                "error": f"No registered user found for {user_email}.",
                            }
                        ),
                        404,
                    )
                target_user_id = "demo" if user_row["is_demo"] else str(user_row["id"])
            elif active_user_id:
                target_user_id = active_user_id
            else:
                target_user_id = "demo"

            duplicate = conn.execute(
                """
                SELECT id, vendor, receipt_date, category, tax, total, provider, reference_id
                FROM receipts
                WHERE user_id = ? AND reference_id = ?
                LIMIT 1
                """,
                (target_user_id, parsed["reference_id"]),
            ).fetchone()
            if duplicate is not None:
                return (
                    jsonify(
                        {
                            "success": False,
                            "is_duplicate": True,
                            "error": f"Duplicate transaction ignored: Ref {parsed['reference_id']} is already logged.",
                            "existing_receipt": dict(duplicate),
                        }
                    ),
                    409,
                )

            notes = (payload.get("notes") or "").strip() or (
                f"{parsed['provider']} Ref: {parsed['reference_id']}"
            )
            cursor = conn.execute(
                """
                INSERT INTO receipts (
                    user_id, vendor, receipt_date, category, tax, total,
                    file_hash, image_filename, raw_text, notes,
                    source, provider, reference_id
                )
                VALUES (?, ?, ?, ?, 0.0, ?, '', '', ?, ?, 'Mobile Money', ?, ?)
                """,
                (
                    target_user_id,
                    parsed["merchant"],
                    parsed["receipt_date"],
                    parsed["category"],
                    parsed["amount"],
                    sms_text,
                    notes,
                    parsed["provider"],
                    parsed["reference_id"],
                ),
            )
            conn.commit()
            new_id = cursor.lastrowid
            created = conn.execute(
                """
                SELECT id, vendor, receipt_date, category, tax, total,
                       file_hash, image_filename, raw_text, notes,
                       source, provider, reference_id, created_at
                FROM receipts
                WHERE id = ?
                """,
                (new_id,),
            ).fetchone()
        finally:
            conn.close()

        receipt = dict(created)
        receipt["image_url"] = ""
        return jsonify({"success": True, "receipt": receipt, "parsed": parsed}), 201

    @app.route("/api/receipts/<int:receipt_id>", methods=["DELETE"])
    @login_required
    def delete_receipt(receipt_id):
        active_user_id = _get_active_session_user_id()
        if not active_user_id:
            return jsonify({"success": False, "error": "Unauthorized."}), 401

        conn = get_db_connection()
        try:
            cursor = conn.execute(
                "DELETE FROM receipts WHERE id = ? AND user_id = ?",
                (receipt_id, active_user_id),
            )
            conn.commit()
            if cursor.rowcount == 0:
                return jsonify({"success": False, "error": "Receipt not found."}), 404
        finally:
            conn.close()

        return jsonify({"success": True, "deleted_id": receipt_id})

    @app.route("/api/export/csv", methods=["GET"])
    @login_required
    def export_csv():
        active_user_id = _get_active_session_user_id()
        if not active_user_id:
            return jsonify({"success": False, "error": "Unauthorized."}), 401

        rates_data = get_exchange_rates()
        active_rates = rates_data["rates"]
        currency = (request.args.get("currency") or "TZS").strip().upper()
        if currency not in active_rates:
            currency = "TZS"
        decimals = 0 if currency in ZERO_DECIMAL_CURRENCIES else 2

        conn = get_db_connection()
        try:
            rows = conn.execute(
                """
                SELECT id, vendor, receipt_date, category, tax, total, notes, created_at
                FROM receipts
                WHERE user_id = ?
                ORDER BY receipt_date DESC, id DESC
                """,
                (active_user_id,),
            ).fetchall()
        finally:
            conn.close()

        output = io.StringIO()
        writer = csv.writer(output)
        writer.writerow(["ID", "Vendor", "Date", "Category", "Currency", "Tax", "Total", "Notes", "Created At"])
        for row in rows:
            conv_tax = from_base_tzs(row["tax"] or 0.0, currency)
            conv_total = from_base_tzs(row["total"] or 0.0, currency)
            writer.writerow(
                [
                    row["id"],
                    row["vendor"],
                    row["receipt_date"],
                    row["category"],
                    currency,
                    f"{conv_tax:.{decimals}f}",
                    f"{conv_total:.{decimals}f}",
                    row["notes"] or "",
                    row["created_at"] or "",
                ]
            )

        csv_data = output.getvalue()
        return Response(
            csv_data,
            mimetype="text/csv",
            headers={
                "Content-Disposition": f"attachment; filename=receiptlens_receipts_{currency.lower()}.csv"
            },
        )

    return app


app = create_app()

if __name__ == "__main__":
    port = int(os.environ.get("PORT", 5000))
    app.run(host="0.0.0.0", port=port, debug=os.environ.get("FLASK_DEBUG") == "1")

