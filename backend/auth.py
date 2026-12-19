"""Authentication routes, Werkzeug password hashing, Flask-Login sessions, and Demo login."""

from flask import Blueprint, jsonify, redirect, render_template, request, session, url_for
from flask_login import LoginManager, UserMixin, current_user, login_required, login_user, logout_user
from werkzeug.security import check_password_hash, generate_password_hash

from backend.database import get_db_connection, seed_demo_data, seed_demo_receipts_for_user

auth_bp = Blueprint("auth", __name__)
login_manager = LoginManager()
login_manager.login_view = "auth.login"


class User(UserMixin):
    """Authenticated user model backed by SQLite."""

    def __init__(self, user_id, name, email, is_demo=False, is_verified=False):
        self.id = user_id
        self.name = name
        self.email = email
        self.is_demo = bool(is_demo)
        self.is_verified = bool(is_verified)


def get_owner_user_id(user):
    """Return the stable string owner key stored in receipts.user_id and session['user_id']."""
    if user is None:
        return None
    if getattr(user, "is_demo", False):
        return "demo"
    return str(user.id)


@login_manager.user_loader
def load_user(user_id):
    """Reload a User instance from the user ID stored in the Flask session."""
    conn = get_db_connection()
    try:
        row = conn.execute(
            "SELECT id, name, email, is_demo, is_verified FROM users WHERE id = ?",
            (user_id,),
        ).fetchone()
        if row is None:
            return None
        return User(
            row["id"],
            row["name"],
            row["email"],
            row["is_demo"],
            row["is_verified"],
        )
    finally:
        conn.close()


@login_manager.unauthorized_handler
def unauthorized():
    """Return 401 JSON for API endpoints or redirect browser navigation to /login."""
    if request.path.startswith("/api/") or request.is_json:
        return jsonify({"success": False, "error": "Authentication required."}), 401
    return redirect(url_for("auth.login"))


def _wants_json_response():
    return request.is_json or "application/json" in request.headers.get("Accept", "")


def _extract_auth_payload():
    if request.is_json:
        return request.get_json(silent=True) or {}
    return request.form


@auth_bp.route("/login", methods=["GET", "POST"])
def login():
    """Render login page or authenticate an existing user."""
    if request.method == "GET":
        if current_user.is_authenticated:
            return redirect(url_for("dashboard"))
        return render_template("login.html")

    payload = _extract_auth_payload()
    email = (payload.get("email") or "").strip().lower()
    password = payload.get("password") or ""

    if not email or not password:
        message = "Email and password are required."
        if _wants_json_response():
            return jsonify({"success": False, "error": message}), 400
        return render_template("login.html", error=message), 400

    conn = get_db_connection()
    try:
        row = conn.execute(
            "SELECT id, name, email, password_hash, is_demo, is_verified FROM users WHERE email = ?",
            (email,),
        ).fetchone()
    finally:
        conn.close()

    if row is None or not check_password_hash(row["password_hash"], password):
        message = "Invalid email or password."
        if _wants_json_response():
            return jsonify({"success": False, "error": message}), 401
        return render_template("login.html", error=message), 401

    if not row["is_verified"] and not row["is_demo"]:
        message = "Please verify your email with the 6-digit code before signing in."
        if _wants_json_response():
            return (
                jsonify(
                    {
                        "success": False,
                        "requires_otp": True,
                        "email": email,
                        "error": message,
                    }
                ),
                403,
            )
        return render_template("login.html", error=message), 403

    user = User(
        row["id"],
        row["name"],
        row["email"],
        row["is_demo"],
        row["is_verified"],
    )
    owner_id = get_owner_user_id(user)
    login_user(user, remember=True)
    session["user_id"] = owner_id
    session["user_email"] = user.email
    session["is_verified"] = user.is_verified

    if _wants_json_response():
        return jsonify(
            {
                "success": True,
                "redirect": url_for("dashboard"),
                "user": {
                    "id": user.id,
                    "owner_id": owner_id,
                    "name": user.name,
                    "email": user.email,
                    "is_demo": user.is_demo,
                    "is_verified": user.is_verified,
                },
            }
        )
    return redirect(url_for("dashboard"))


@auth_bp.route("/signup", methods=["GET", "POST"])
def signup():
    """Render registration page or create a new user account."""
    if request.method == "GET":
        if current_user.is_authenticated:
            return redirect(url_for("dashboard"))
        return render_template("signup.html")

    payload = _extract_auth_payload()
    name = (payload.get("name") or "").strip()
    email = (payload.get("email") or "").strip().lower()
    password = payload.get("password") or ""

    if not name or not email or not password:
        message = "Name, email, and password are required."
        if _wants_json_response():
            return jsonify({"success": False, "error": message}), 400
        return render_template("signup.html", error=message), 400

    if len(password) < 6:
        message = "Password must be at least 6 characters long."
        if _wants_json_response():
            return jsonify({"success": False, "error": message}), 400
        return render_template("signup.html", error=message), 400

    conn = get_db_connection()
    try:
        existing = conn.execute(
            "SELECT id FROM users WHERE email = ?",
            (email,),
        ).fetchone()
        if existing is not None:
            message = "An account with this email already exists."
            if _wants_json_response():
                return jsonify({"success": False, "error": message}), 409
            return render_template("signup.html", error=message), 409

        cursor = conn.execute(
            """
            INSERT INTO users (name, email, password_hash, is_demo, is_verified)
            VALUES (?, ?, ?, 0, 0)
            """,
            (name, email, generate_password_hash(password)),
        )
        conn.commit()
        new_user_id = cursor.lastrowid
    finally:
        conn.close()

    user = User(new_user_id, name, email, is_demo=False, is_verified=False)
    owner_id = get_owner_user_id(user)
    login_user(user, remember=True)
    session["user_id"] = owner_id
    session["user_email"] = user.email
    session["is_verified"] = False

    if _wants_json_response():
        return jsonify(
            {
                "success": True,
                "redirect": url_for("dashboard"),
                "user": {
                    "id": user.id,
                    "owner_id": owner_id,
                    "name": user.name,
                    "email": user.email,
                    "is_demo": False,
                    "is_verified": False,
                },
            }
        ), 201
    return redirect(url_for("dashboard"))


@auth_bp.route("/auth/demo", methods=["GET", "POST"])
def demo_login():
    """1-click login into the pre-seeded demo account with sample receipts."""
    demo_user_id = seed_demo_data()
    seed_demo_receipts_for_user("demo")

    conn = get_db_connection()
    try:
        row = conn.execute(
            "SELECT id, name, email, is_demo, is_verified FROM users WHERE id = ?",
            (demo_user_id,),
        ).fetchone()
    finally:
        conn.close()

    if row is None:
        return jsonify({"success": False, "error": "Demo account could not be initialized."}), 500

    demo_user = User(
        row["id"],
        row["name"],
        row["email"],
        row["is_demo"],
        row["is_verified"],
    )
    login_user(demo_user, remember=True)
    session["user_id"] = "demo"
    session["user_email"] = demo_user.email
    session["is_verified"] = True

    if _wants_json_response():
        return jsonify(
            {
                "success": True,
                "redirect": url_for("dashboard"),
                "user": {
                    "id": demo_user.id,
                    "owner_id": "demo",
                    "name": demo_user.name,
                    "email": demo_user.email,
                    "is_demo": True,
                    "is_verified": True,
                },
            }
        )
    return redirect(url_for("dashboard"))


@auth_bp.route("/logout", methods=["GET", "POST"])
def logout():
    """Log out the current user and return to the login screen."""
    session.clear()
    logout_user()
    if _wants_json_response():
        return jsonify({"success": True, "redirect": url_for("auth.login")})
    return redirect(url_for("auth.login"))


@auth_bp.route("/api/user", methods=["GET"])
@login_required
def get_current_user():
    """Return profile metadata for the authenticated user."""
    return jsonify(
        {
            "success": True,
            "user": {
                "id": current_user.id,
                "owner_id": get_owner_user_id(current_user),
                "name": current_user.name,
                "email": current_user.email,
                "is_demo": current_user.is_demo,
                "is_verified": current_user.is_verified,
            },
        }
    )

