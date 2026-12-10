"""Main Flask server, page routes, receipt scanning API, analytics, and CSV export."""

import csv
import io
import json
import os
import sys
import threading
import time
import urllib.request
import uuid
from datetime import datetime, timezone

from flask import Flask, Response, abort, jsonify, render_template, request, send_from_directory
from flask_login import current_user, login_required
from werkzeug.utils import secure_filename

# Ensure project root is on sys.path whether executed as `python backend/app.py` or `gunicorn backend.app:app`
BACKEND_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(BACKEND_DIR)
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

from backend.auth import auth_bp, login_manager  # noqa: E402
from backend.database import get_db_connection, init_db  # noqa: E402
from backend.ocr_engine import OCRError, extract_text_from_image  # noqa: E402
from backend.parser import compute_file_hash, parse_receipt  # noqa: E402

FRONTEND_DIR = os.path.join(PROJECT_ROOT, "frontend")
STATIC_DIR = os.path.join(FRONTEND_DIR, "static")
UPLOAD_DIR = os.path.join(PROJECT_ROOT, "uploads")

ALLOWED_EXTENSIONS = {"png", "jpg", "jpeg", "webp", "bmp", "tif", "tiff"}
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
    app.config["MAX_CONTENT_LENGTH"] = 16 * 1024 * 1024  # 16 MB upload limit
    app.config["UPLOAD_FOLDER"] = UPLOAD_DIR

    os.makedirs(UPLOAD_DIR, exist_ok=True)

    init_db()
    login_manager.init_app(app)
    app.register_blueprint(auth_bp)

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
                        "error": "Unsupported file format. Please upload PNG, JPG, WEBP, BMP, or TIFF.",
                    }
                ),
                400,
            )

        file_bytes = uploaded.read()
        if not file_bytes:
            return jsonify({"success": False, "error": "Uploaded file is empty."}), 400

        file_hash = compute_file_hash(file_bytes)
        safe_original = secure_filename(uploaded.filename) or "receipt.png"
        saved_filename = f"u{current_user.id}_{uuid.uuid4().hex[:10]}_{safe_original}"
        saved_path = os.path.join(app.config["UPLOAD_FOLDER"], saved_filename)

        with open(saved_path, "wb") as out_f:
            out_f.write(file_bytes)

        try:
            raw_text, ocr_meta = extract_text_from_image(saved_path)
            raw_lines = ocr_meta.get("raw_lines") or raw_text.splitlines()
            parsed = parse_receipt(
                raw_text,
                file_hash=file_hash,
                user_id=current_user.id,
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
        search = (request.args.get("search") or "").strip().lower()
        category_filter = (request.args.get("category") or "").strip()

        conn = get_db_connection()
        try:
            all_rows = conn.execute(
                """
                SELECT id, vendor, receipt_date, category, tax, total,
                       file_hash, image_filename, raw_text, notes, created_at
                FROM receipts
                WHERE user_id = ?
                ORDER BY receipt_date DESC, id DESC
                """,
                (current_user.id,),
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
            ]

        stats = {
            "current_month": current_month,
            "monthly_total": monthly_total,
            "monthly_receipt_count": len(monthly_receipts),
            "all_time_total": all_time_total,
            "receipt_count": len(all_receipts),
            "total_tax": total_tax,
            "category_breakdown": sorted_breakdown,
        }

        return jsonify({"success": True, "receipts": filtered, "stats": stats})

    @app.route("/api/receipts", methods=["POST"])
    @login_required
    def create_receipt():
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

        conn = get_db_connection()
        try:
            cursor = conn.execute(
                """
                INSERT INTO receipts (
                    user_id, vendor, receipt_date, category, tax, total,
                    file_hash, image_filename, raw_text, notes
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    current_user.id,
                    vendor,
                    receipt_date,
                    category,
                    tax,
                    total,
                    file_hash,
                    image_filename,
                    raw_text,
                    notes,
                ),
            )
            conn.commit()
            new_id = cursor.lastrowid
            row = conn.execute(
                """
                SELECT id, vendor, receipt_date, category, tax, total,
                       file_hash, image_filename, raw_text, notes, created_at
                FROM receipts
                WHERE id = ? AND user_id = ?
                """,
                (new_id, current_user.id),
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
                (receipt_id, current_user.id),
            ).fetchone()
            if existing is None:
                return jsonify({"success": False, "error": "Receipt not found."}), 404

            conn.execute(
                """
                UPDATE receipts
                SET vendor = ?, receipt_date = ?, category = ?, tax = ?, total = ?, notes = ?
                WHERE id = ? AND user_id = ?
                """,
                (vendor, receipt_date, category, tax, total, notes, receipt_id, current_user.id),
            )
            conn.commit()
            updated = conn.execute(
                """
                SELECT id, vendor, receipt_date, category, tax, total,
                       file_hash, image_filename, raw_text, notes, created_at
                FROM receipts
                WHERE id = ? AND user_id = ?
                """,
                (receipt_id, current_user.id),
            ).fetchone()
        finally:
            conn.close()

        return jsonify({"success": True, "receipt": dict(updated)})

    @app.route("/api/receipts/<int:receipt_id>", methods=["DELETE"])
    @login_required
    def delete_receipt(receipt_id):
        conn = get_db_connection()
        try:
            cursor = conn.execute(
                "DELETE FROM receipts WHERE id = ? AND user_id = ?",
                (receipt_id, current_user.id),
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
                (current_user.id,),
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

