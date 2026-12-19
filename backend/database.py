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

            CREATE TABLE IF NOT EXISTS receipts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id TEXT NOT NULL DEFAULT 'demo',
                vendor TEXT NOT NULL,
                receipt_date TEXT NOT NULL,
                category TEXT NOT NULL,
                tax REAL NOT NULL DEFAULT 0.0,
                total REAL NOT NULL DEFAULT 0.0,
                file_hash TEXT DEFAULT '',
                image_filename TEXT DEFAULT '',
                raw_text TEXT DEFAULT '',
                notes TEXT DEFAULT '',
                source TEXT NOT NULL DEFAULT 'Receipt Scan',
                provider TEXT DEFAULT '',
                reference_id TEXT DEFAULT '',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            """
        )
        # Safe schema migration for existing SQLite databases created before Mobile Money sync / user_id isolation
        receipt_info = conn.execute("PRAGMA table_info(receipts)").fetchall()
        existing_cols = {row["name"]: (row["type"] or "").upper() for row in receipt_info}

        if "user_id" not in existing_cols:
            conn.execute(
                "ALTER TABLE receipts ADD COLUMN user_id TEXT NOT NULL DEFAULT 'demo'"
            )
            existing_cols["user_id"] = "TEXT"
        if "source" not in existing_cols:
            conn.execute(
                "ALTER TABLE receipts ADD COLUMN source TEXT NOT NULL DEFAULT 'Receipt Scan'"
            )
        if "provider" not in existing_cols:
            conn.execute("ALTER TABLE receipts ADD COLUMN provider TEXT DEFAULT ''")
        if "reference_id" not in existing_cols:
            conn.execute("ALTER TABLE receipts ADD COLUMN reference_id TEXT DEFAULT ''")

        # Migrate legacy INTEGER user_id (+ FK constraint) to TEXT so 'demo' and str(users.id) both work cleanly
        if existing_cols.get("user_id") != "TEXT":
            demo_row = conn.execute(
                "SELECT id FROM users WHERE is_demo = 1 OR email = 'demo@receiptlens.app' LIMIT 1"
            ).fetchone()
            demo_int_id = demo_row["id"] if demo_row is not None else -1

            conn.commit()
            conn.execute("PRAGMA foreign_keys = OFF")
            try:
                conn.executescript(
                    """
                    CREATE TABLE receipts_migrated (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        user_id TEXT NOT NULL DEFAULT 'demo',
                        vendor TEXT NOT NULL,
                        receipt_date TEXT NOT NULL,
                        category TEXT NOT NULL,
                        tax REAL NOT NULL DEFAULT 0.0,
                        total REAL NOT NULL DEFAULT 0.0,
                        file_hash TEXT DEFAULT '',
                        image_filename TEXT DEFAULT '',
                        raw_text TEXT DEFAULT '',
                        notes TEXT DEFAULT '',
                        source TEXT NOT NULL DEFAULT 'Receipt Scan',
                        provider TEXT DEFAULT '',
                        reference_id TEXT DEFAULT '',
                        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                    );
                    """
                )
                conn.execute(
                    """
                    INSERT INTO receipts_migrated (
                        id, user_id, vendor, receipt_date, category, tax, total,
                        file_hash, image_filename, raw_text, notes,
                        source, provider, reference_id, created_at
                    )
                    SELECT
                        id,
                        CASE
                            WHEN user_id IS NULL OR user_id = '' THEN 'demo'
                            WHEN CAST(user_id AS TEXT) = ? THEN 'demo'
                            ELSE CAST(user_id AS TEXT)
                        END,
                        vendor, receipt_date, category, tax, total,
                        file_hash, image_filename, raw_text, notes,
                        source, provider, reference_id, created_at
                    FROM receipts
                    """,
                    (str(demo_int_id),),
                )
                conn.execute("DROP TABLE receipts")
                conn.execute("ALTER TABLE receipts_migrated RENAME TO receipts")
                conn.commit()
            finally:
                conn.execute("PRAGMA foreign_keys = ON")

        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_receipts_user_date ON receipts (user_id, receipt_date)"
        )
        if "file_hash" in existing_cols:
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_receipts_user_hash ON receipts (user_id, file_hash)"
            )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_receipts_user_ref ON receipts (user_id, reference_id)"
        )

        # Safe schema migration for existing SQLite databases created before OTP verification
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
            28550.00,
            207000.00,
            "demo-hash-naivas-001",
            "NAIVAS SUPERMARKET\nTRM BRANCH\nFRESH PRODUCE & PANTRY\nTAX (16% VAT): TSh 28,550\nTOTAL: TSh 207,000",
            "Weekly household groceries",
        ),
        (
            "Java House Coffee",
            f"{year_month}-{days[1]:02d}",
            "Dining",
            9000.00,
            65250.00,
            "demo-hash-javahouse-002",
            "JAVA HOUSE AFRICA\nWESTGATE MALL\nLATTE & BREAKFAST BOWL\nVAT: TSh 9,000\nGRAND TOTAL: TSh 65,250",
            "Client coffee meeting",
        ),
        (
            "Uber Ride Services",
            f"{year_month}-{days[2]:02d}",
            "Transport",
            5375.00,
            46250.00,
            "demo-hash-uber-003",
            "UBER TRIP RECEIPT\nAIRPORT TRANSFER\nTAX: TSh 5,375\nAMOUNT DUE: TSh 46,250",
            "Downtown commuter ride",
        ),
        (
            "City Power & Electric",
            f"{year_month}-{days[3]:02d}",
            "Utilities",
            24500.00,
            177625.00,
            "demo-hash-power-004",
            "CITY POWER & ELECTRIC\nMONTHLY UTILITY BILL\nVAT: TSh 24,500\nTOTAL DUE: TSh 177,625",
            "Monthly home electricity",
        ),
        (
            "TechHub Electronics",
            f"{year_month}-{days[4]:02d}",
            "Office & Tech",
            48000.00,
            348000.00,
            "demo-hash-techhub-005",
            "TECHHUB ELECTRONICS\nUSB-C DOCK & CABLES\nVAT 16%: TSh 48,000\nTOTAL: TSh 348,000",
            "Home office workstation adapter",
        ),
        (
            "Goodlife Pharmacy",
            f"{year_month}-{days[5]:02d}",
            "Healthcare",
            6000.00,
            87250.00,
            "demo-hash-pharmacy-006",
            "GOODLIFE PHARMACY\nVITAMINS & FIRST AID\nTAX: TSh 6,000\nTOTAL: TSh 87,250",
            "Wellness & pharmacy supplies",
        ),
        (
            "Carrefour Hypermarket",
            f"{year_month}-{days[6]:02d}",
            "Groceries",
            18625.00,
            135000.00,
            "demo-hash-carrefour-007",
            "CARREFOUR HYPERMARKET\nHOUSEHOLD ESSENTIALS\nVAT: TSh 18,625\nTOTAL: TSh 135,000",
            "Pantry restock",
        ),
    ]
    return samples


def seed_demo_receipts_for_user(owner_id, conn=None):
    """Populate pre-seeded sample receipts if the given owner_id currently has none."""
    own_conn = conn is None
    if own_conn:
        conn = get_db_connection()

    owner_key = str(owner_id)
    try:
        existing_count = conn.execute(
            "SELECT COUNT(*) FROM receipts WHERE user_id = ?",
            (owner_key,),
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
            [(owner_key, *item) for item in samples],
        )
        conn.commit()
        return True
    finally:
        if own_conn:
            conn.close()


def seed_demo_data(conn=None):
    """Ensure the pre-seeded demo user exists and has sample receipts under user_id='demo'."""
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
                INSERT INTO users (name, email, password_hash, is_demo, is_verified)
                VALUES (?, ?, ?, 1, 1)
                """,
                ("Demo Explorer", demo_email, generate_password_hash("demo1234")),
            )
            conn.commit()
            demo_user_id = cursor.lastrowid
        else:
            demo_user_id = row["id"]
            conn.execute(
                "UPDATE users SET is_verified = 1 WHERE id = ?",
                (demo_user_id,),
            )
            conn.commit()

        seed_demo_receipts_for_user("demo", conn=conn)
        return demo_user_id
    finally:
        if own_conn:
            conn.close()

