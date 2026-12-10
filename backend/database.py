"""SQLite3 database setup, schema management, and pre-seeded demo data for ReceiptLens."""

import os
import sqlite3
from datetime import datetime
from werkzeug.security import generate_password_hash

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DEFAULT_DB_PATH = os.path.join(BASE_DIR, "receiptlens.db")


def get_db_path():
    """Return the configured SQLite database file path."""
    return os.environ.get("RECEIPTLENS_DB", DEFAULT_DB_PATH)


def get_db_connection():
    """Create and return a configured SQLite3 database connection."""
    db_path = get_db_path()
    os.makedirs(os.path.dirname(os.path.abspath(db_path)), exist_ok=True)
    conn = sqlite3.connect(db_path, timeout=15)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db():
    """Initialize SQLite tables and seed the demo account and sample receipts."""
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
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS receipts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                vendor TEXT NOT NULL,
                receipt_date TEXT NOT NULL,
                category TEXT NOT NULL,
                tax REAL NOT NULL DEFAULT 0.0,
                total REAL NOT NULL DEFAULT 0.0,
                file_hash TEXT DEFAULT '',
                image_filename TEXT DEFAULT '',
                raw_text TEXT DEFAULT '',
                notes TEXT DEFAULT '',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_receipts_user_date
                ON receipts (user_id, receipt_date);
            CREATE INDEX IF NOT EXISTS idx_receipts_user_hash
                ON receipts (user_id, file_hash);
            """
        )
        conn.commit()
        seed_demo_data(conn)
    finally:
        conn.close()


def _build_demo_receipts():
    """Build 7 realistic sample receipts dated within the current month."""
    now = datetime.now()
    year_month = now.strftime("%Y-%m")
    if now.day >= 7:
        days = [max(1, now.day - offset) for offset in (0, 1, 2, 3, 4, 5, 6)]
    else:
        days = [1, 2, 3, 4, 5, 6, 7]

    samples = [
        (
            "Naivas Supermarket",
            f"{year_month}-{days[0]:02d}",
            "Groceries",
            11.42,
            82.80,
            "demo-hash-naivas-001",
            "NAIVAS SUPERMARKET\nTRM BRANCH\nFRESH PRODUCE & PANTRY\nTAX (16% VAT): 11.42\nTOTAL: $82.80",
            "Weekly household groceries",
        ),
        (
            "Java House Coffee",
            f"{year_month}-{days[1]:02d}",
            "Dining",
            3.60,
            26.10,
            "demo-hash-javahouse-002",
            "JAVA HOUSE AFRICA\nWESTGATE MALL\nLATTE & BREAKFAST BOWL\nVAT: 3.60\nGRAND TOTAL: $26.10",
            "Client coffee meeting",
        ),
        (
            "Uber Ride Services",
            f"{year_month}-{days[2]:02d}",
            "Transport",
            2.15,
            18.50,
            "demo-hash-uber-003",
            "UBER TRIP RECEIPT\nAIRPORT TRANSFER\nTAX: 2.15\nAMOUNT DUE: $18.50",
            "Downtown commuter ride",
        ),
        (
            "City Power & Electric",
            f"{year_month}-{days[3]:02d}",
            "Utilities",
            9.80,
            71.05,
            "demo-hash-power-004",
            "CITY POWER & ELECTRIC\nMONTHLY UTILITY BILL\nVAT: 9.80\nTOTAL DUE: $71.05",
            "Monthly home electricity",
        ),
        (
            "TechHub Electronics",
            f"{year_month}-{days[4]:02d}",
            "Office & Tech",
            19.20,
            139.20,
            "demo-hash-techhub-005",
            "TECHHUB ELECTRONICS\nUSB-C DOCK & CABLES\nVAT 16%: 19.20\nTOTAL: $139.20",
            "Home office workstation adapter",
        ),
        (
            "Goodlife Pharmacy",
            f"{year_month}-{days[5]:02d}",
            "Healthcare",
            2.40,
            34.90,
            "demo-hash-pharmacy-006",
            "GOODLIFE PHARMACY\nVITAMINS & FIRST AID\nTAX: 2.40\nTOTAL: $34.90",
            "Wellness & pharmacy supplies",
        ),
        (
            "Carrefour Hypermarket",
            f"{year_month}-{days[6]:02d}",
            "Groceries",
            7.45,
            54.00,
            "demo-hash-carrefour-007",
            "CARREFOUR HYPERMARKET\nHOUSEHOLD ESSENTIALS\nVAT: 7.45\nTOTAL: $54.00",
            "Pantry restock",
        ),
    ]
    return samples


def seed_demo_receipts_for_user(user_id, conn=None):
    """Populate pre-seeded sample receipts if the given user currently has none."""
    own_conn = conn is None
    if own_conn:
        conn = get_db_connection()

    try:
        existing_count = conn.execute(
            "SELECT COUNT(*) FROM receipts WHERE user_id = ?",
            (user_id,),
        ).fetchone()[0]
        if existing_count > 0:
            return False

        samples = _build_demo_receipts()
        conn.executemany(
            """
            INSERT INTO receipts (
                user_id, vendor, receipt_date, category, tax, total,
                file_hash, image_filename, raw_text, notes
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, '', ?, ?)
            """,
            [(user_id, *item) for item in samples],
        )
        conn.commit()
        return True
    finally:
        if own_conn:
            conn.close()


def seed_demo_data(conn=None):
    """Ensure the pre-seeded demo user exists and has sample receipts."""
    own_conn = conn is None
    if own_conn:
        conn = get_db_connection()

    try:
        demo_email = "demo@receiptlens.app"
        row = conn.execute(
            "SELECT id FROM users WHERE email = ?",
            (demo_email,),
        ).fetchone()

        if row is None:
            cursor = conn.execute(
                """
                INSERT INTO users (name, email, password_hash, is_demo)
                VALUES (?, ?, ?, 1)
                """,
                ("Demo Explorer", demo_email, generate_password_hash("demo1234")),
            )
            conn.commit()
            demo_user_id = cursor.lastrowid
        else:
            demo_user_id = row["id"]

        seed_demo_receipts_for_user(demo_user_id, conn=conn)
        return demo_user_id
    finally:
        if own_conn:
            conn.close()

