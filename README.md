# ReceiptLens — Smart Receipt & Invoice Detector

**ReceiptLens** is a full-stack web application and installable Progressive Web App (PWA) built with **Python (Flask)**, **SQLite3**, **OpenCV**, **EasyOCR** (with **Pytesseract** fallback), **HTML5**, **CSS3**, **Vanilla JavaScript**, and **Chart.js**.

It scans printed receipts, tax invoices, and handwritten bank deposit slips, extracts key fields (`Vendor`, `Date`, `Category`, `Tax`, `Total`, `Currency`), checks for duplicate uploads via SHA-256 hashing, and provides side-by-side verification, spending analytics, and 1-click CSV export.

---

## Tech Stack

- **Backend:** Python, Flask, Flask-Login, Werkzeug, Gunicorn
- **OCR & Computer Vision:** OpenCV (`opencv-python-headless`), Pillow, EasyOCR (`easyocr`), Pytesseract (`pytesseract` secondary fallback)
- **Database:** SQLite3 (`backend/receiptlens.db`)
- **Frontend & PWA:** HTML5, CSS3, Vanilla JavaScript, Chart.js, Web App Manifest (`manifest.json`), Service Worker (`sw.js`)
- **Containerization:** Docker (`python:3.10-slim` with `tesseract-ocr`, `libglib2.0-0`, `libgl1`, and `gunicorn`)

---

## Core Features

- **OCR Receipt & Slip Scanner:** Uploads or captures receipt images (`accept="image/*" capture="environment"`), corrects EXIF rotation, resizes toward ~1200px width, applies grayscale CLAHE contrast enhancement, and extracts text via EasyOCR (falling back to Otsu/adaptive thresholded Pytesseract if needed).
- **Dynamic Field Parsing & Duplicate Detection:** Extracts vendor/payee name, normalized `YYYY-MM-DD` date, tax/VAT, total amount (handling commas, decimals, `/=` / `/-` suffixes, and currency markers while filtering out bank account numbers, phone numbers, dates, and `%` rates), auto-tags categories (`Education`, `Groceries`, `Dining`, `Transport`, `Utilities`, `Supplies`, `Office & Tech`, `Healthcare`, `Other`), and flags identical re-uploads using SHA-256 file hashes.
- **Split-Screen Verification:** Displays the uploaded image preview and raw OCR output alongside an editable form to review, adjust, or update values before saving.
- **Multi-Currency Switcher:** Supports `USD ($)`, `GBP (£)`, `EUR (€)`, `TZS (TSh)`, `KES (KSh)`, `UGX (USh)`, `ZAR (R)`, `NGN (₦)`, and `INR (₹)` with `localStorage` persistence and auto-detection from scanned documents.
- **Bilingual & Theme Support:** Top navbar toggles for **English / Kiswahili (`EN / SW`)** via `data-i18n` attributes and **Light / Dark mode** via CSS variables, both saved in `localStorage`.
- **Startup Splash Screen & PWA:** 1.2-second animated splash screen on page load, standalone PWA manifest (`#059669`), and network-first Service Worker (`receiptlens-v3`) for offline shell access.
- **Authentication & Demo Mode:** Sign up, sign in, log out, and a 1-click **Try Demo Account** button (`demo@receiptlens.app` / `demo1234`) pre-seeded with sample receipts.
- **Analytics & CSV Export:** Monthly total spend, saved receipt count, total tax tracked, top spending category, Chart.js doughnut breakdown, search/category filtering, and 1-click CSV export (`/api/export/csv`).

---

## Project Structure

```text
ReceiptLens/
├── backend/
│   ├── app.py              # Flask app, routes, /api/scan, /api/receipts, & /api/export/csv
│   ├── auth.py             # Werkzeug password hashing, Flask-Login sessions, & Demo login
│   ├── database.py         # SQLite3 setup (users & receipts tables) + pre-seeded demo data
│   ├── ocr_engine.py       # OpenCV preprocessing + EasyOCR (with Pytesseract fallback)
│   └── parser.py           # Dynamic regex extraction, noise filtering, duplicate hash, & categorization
├── frontend/
│   ├── static/
│   │   ├── images/         # logo.svg, icon-192.png, icon-512.png
│   │   ├── manifest.json   # PWA manifest (standalone, theme_color #059669)
│   │   ├── sw.js           # Service worker (receiptlens-v3)
│   │   ├── style.css       # Light/Dark themes, splash animation, & responsive split-screen UI
│   │   └── script.js       # Splash fade-out, EN/SW i18n, currency formatting, Fetch API, & Chart.js
│   ├── index.html          # Protected dashboard, split-screen verification, chart, & CSV export
│   ├── login.html          # Sign-in page with "Try Demo Account" button
│   └── signup.html         # Account registration page
├── uploads/
│   └── .gitkeep            # Keeps uploads/ tracked while ignoring uploaded receipt files
├── Dockerfile              # Production container image with Tesseract, OpenCV libs, & Gunicorn
├── requirements.txt        # Python dependencies
├── .gitignore
└── README.md
```

---

## How to Open & Run This Project

### 1. How to Open `README.md` and the Project Files
- **In VS Code / Antigravity IDE:**
  1. Open the `ReceiptLens` project folder (`File -> Open Folder...` -> `c:\Users\Desktop\ReceiptLens`).
  2. Click `README.md` in the Explorer sidebar to view or edit it.
  3. Press **`Ctrl + Shift + V`** (Windows/Linux) or **`Cmd + Shift + V`** (macOS) to open the formatted Markdown preview side-by-side or in a preview tab.
- **From Terminal / File Explorer:**
  - Open directly in Notepad/default viewer on Windows:
    ```powershell
    notepad README.md
    ```
  - Or view in any Markdown viewer or Git repository web interface.

### 2. Run Locally with Python (Windows / macOS / Linux)

1. **Navigate into the project folder:**
   ```powershell
   cd c:\Users\Desktop\ReceiptLens
   ```

2. **(Optional) Create and activate a virtual environment:**
   ```powershell
   python -m venv .venv
   .\.venv\Scripts\Activate.ps1
   ```

3. **Install Python dependencies:**
   ```powershell
   pip install -r requirements.txt
   ```

4. **Start the Flask server:**
   ```powershell
   python backend/app.py
   ```
   > **Note:** On the very first startup, EasyOCR loads PyTorch and downloads the English OCR model weights (subsequent startups use the cached weights locally). Wait until you see `Running on http://127.0.0.1:5000` in the terminal.

5. **Open the app in your browser:**
   - Visit **`http://127.0.0.1:5000`**
   - Click **Try Demo Account** (or create an account at `/signup`) to start scanning receipts, switching currencies/languages/themes, and exporting CSV reports.
   - To install as a **PWA**, click the install icon in your browser's address bar (Chrome/Edge) or choose **Add to Home Screen** on mobile.

### 3. Run with Docker

```powershell
docker build -t receiptlens .
docker run -p 5000:5000 receiptlens
```
Then open **`http://127.0.0.1:5000`** in your browser.

---

## API Endpoints

| Method | Endpoint | Auth Required | Description |
| :--- | :--- | :--- | :--- |
| `GET` / `POST` | `/login` | No | Render login page or authenticate user |
| `GET` / `POST` | `/signup` | No | Render registration page or create account |
| `GET` / `POST` | `/auth/demo` | No | 1-click login into the pre-seeded demo account |
| `GET` / `POST` | `/logout` | No | End current session and redirect to `/login` |
| `GET` | `/api/health` | No | Health check (`{"status": "ok", "service": "ReceiptLens"}`) |
| `GET` | `/api/user` | Yes | Current authenticated user profile |
| `POST` | `/api/scan` | Yes | Upload receipt image, run OpenCV + OCR + parser, check duplicate hash |
| `GET` | `/api/receipts` | Yes | List receipts (supports `?search=` and `?category=`) + analytics stats |
| `POST` | `/api/receipts` | Yes | Save a verified receipt record |
| `PUT` | `/api/receipts/<id>` | Yes | Update an existing receipt |
| `DELETE` | `/api/receipts/<id>` | Yes | Delete a receipt |
| `GET` | `/api/export/csv` | Yes | Download receipts as CSV (supports `?currency=USD\|TZS\|KES\|...`) |

---

## Environment Variables

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `PORT` | `5000` | HTTP port for Flask / Gunicorn |
| `SECRET_KEY` | Built-in dev key | Flask session signing key (override in production) |
| `RECEIPTLENS_DB` | `backend/receiptlens.db` | Path to SQLite3 database file |
| `FLASK_DEBUG` | unset | Set to `1` to enable Flask debug mode locally |

---

## Troubleshooting

- **`OSError: [WinError 126] ... c10.dll` / `Microsoft Visual C++ Redistributable is not installed`:** ReceiptLens automatically logs a warning and falls back to **Tesseract OCR** so the server still starts and scans receipts. To re-enable **EasyOCR**, install the official 64-bit [Microsoft Visual C++ Redistributable](https://aka.ms/vs/17/release/vc_redist.x64.exe) and restart `python backend/app.py`.
- **"Network error starting demo session" in browser:** Make sure `python backend/app.py` is running and listening on `http://127.0.0.1:5000`, then press **`Ctrl + F5`** to clear cached Service Worker assets.
- **Slow first scan or startup:** PyTorch and EasyOCR take ~15–30 seconds to initialize the CPU reader at startup; subsequent `/api/scan` calls reuse the global `reader` instance.
- **Secondary OCR fallback on Windows:** `backend/ocr_engine.py` uses EasyOCR first and falls back to Tesseract at `C:\Program Files\Tesseract-OCR\tesseract.exe` (or `PATH`). Installing Tesseract OCR is optional unless EasyOCR fails.
