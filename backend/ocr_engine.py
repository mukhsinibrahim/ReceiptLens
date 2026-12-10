"""General-purpose OpenCV preprocessing + EasyOCR extraction (with Pytesseract fallback).

Supports printed receipts, invoices, and handwritten bank deposit slips with zero
hardcoded document values.
"""

import os
import shutil

import cv2
import numpy as np
import pytesseract
from PIL import Image, ImageOps

try:
    import easyocr  # type: ignore[import-not-found]
    _easyocr_import_error = None
except Exception as exc:  # pragma: no cover - fallback when easyocr or torch DLLs fail
    easyocr = None  # type: ignore[assignment]
    _easyocr_import_error = str(exc)
    print(
        f"[ReceiptLens] EasyOCR unavailable ({exc}). "
        "Falling back to Tesseract OCR. To enable EasyOCR on Windows, install "
        "Microsoft Visual C++ Redistributable (x64): https://aka.ms/vs/17/release/vc_redist.x64.exe",
        flush=True,
    )

# Pillow 10+ removed Image.ANTIALIAS; shim it after imports so EasyOCR's resize
# helper stays compatible with Pillow 13 without triggering lint/import-order errors.
if not hasattr(Image, "ANTIALIAS"):
    setattr(Image, "ANTIALIAS", Image.Resampling.LANCZOS)

WINDOWS_TESSERACT_PATH = r"C:\Program Files\Tesseract-OCR\tesseract.exe"

if os.name == "nt":
    pytesseract.pytesseract.tesseract_cmd = WINDOWS_TESSERACT_PATH

TARGET_WIDTH = 1200
MIN_WIDTH = 900
MIN_WORD_CONFIDENCE = 40

reader = None
_easyocr_init_error = _easyocr_import_error
if easyocr is not None:
    try:
        # verbose=False avoids cp1252 Unicode progress-bar crashes on Windows consoles
        reader = easyocr.Reader(["en"], gpu=False, verbose=False)
    except Exception as exc:  # pragma: no cover - runtime safety fallback
        _easyocr_init_error = str(exc)


class OCRError(Exception):
    """Raised when both EasyOCR and Pytesseract fail to extract readable text."""


def _load_image(image_path):
    """Load an image upright (respecting EXIF orientation) as BGR."""
    try:
        with Image.open(image_path) as pil_img:
            pil_img = ImageOps.exif_transpose(pil_img)
            return cv2.cvtColor(np.array(pil_img.convert("RGB")), cv2.COLOR_RGB2BGR)
    except Exception:
        data = np.fromfile(image_path, dtype=np.uint8)
        image = cv2.imdecode(data, cv2.IMREAD_COLOR)
        if image is None:
            raise OCRError("The uploaded file is not a readable image.")
        return image


def preprocess_for_easyocr(image_path):
    """Resize images toward ~1200px width and apply grayscale CLAHE contrast enhancement."""
    image = _load_image(image_path)
    orig_h, orig_w = image.shape[:2]

    scale = 1.0
    if orig_w > TARGET_WIDTH:
        scale = TARGET_WIDTH / float(orig_w)
        interp = cv2.INTER_AREA
    elif orig_w < MIN_WIDTH:
        scale = MIN_WIDTH / float(orig_w)
        interp = cv2.INTER_CUBIC
    else:
        interp = None

    if interp is not None:
        new_size = (max(1, int(orig_w * scale)), max(1, int(orig_h * scale)))
        resized = cv2.resize(image, new_size, interpolation=interp)
    else:
        resized = image

    # Grayscale + CLAHE preserves faint handwritten ink and thermal receipt text cleanly
    gray = cv2.cvtColor(resized, cv2.COLOR_BGR2GRAY)
    clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
    enhanced = clahe.apply(gray)

    meta = {
        "original_width": int(orig_w),
        "original_height": int(orig_h),
        "processed_width": int(enhanced.shape[1]),
        "processed_height": int(enhanced.shape[0]),
        "scale_factor": round(scale, 2),
        "preprocessing": ["exif_transpose", "dynamic_resize_1200px", "grayscale", "clahe_contrast"],
    }
    return enhanced, meta


def _preprocess_for_tesseract(image_path):
    """Prepare Otsu and adaptive-threshold grayscale variants for Tesseract fallback."""
    image = _load_image(image_path)
    orig_h, orig_w = image.shape[:2]
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)

    scale = 1.0
    if orig_w < 1000:
        scale = 1000.0 / float(orig_w)
        gray = cv2.resize(gray, (int(orig_w * scale), int(orig_h * scale)), interpolation=cv2.INTER_CUBIC)
    elif orig_w > 2200:
        scale = 2200.0 / float(orig_w)
        gray = cv2.resize(gray, (int(orig_w * scale), int(orig_h * scale)), interpolation=cv2.INTER_AREA)

    denoised = cv2.fastNlMeansDenoising(gray, None, h=8, templateWindowSize=7, searchWindowSize=21)
    blurred = cv2.GaussianBlur(denoised, (3, 3), 0)
    background = cv2.medianBlur(blurred, 31)
    normalised = cv2.divide(blurred, background, scale=255)

    _, otsu = cv2.threshold(normalised, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    adaptive = cv2.adaptiveThreshold(
        normalised, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, 31, 15
    )
    return [("otsu", otsu), ("adaptive", adaptive)]


def _run_tesseract_fallback(image_path):
    """Secondary OCR fallback using Pytesseract if EasyOCR fails or yields no text."""
    cmd = pytesseract.pytesseract.tesseract_cmd
    if not (os.path.isfile(cmd) or shutil.which(cmd)):
        on_path = shutil.which("tesseract")
        if not on_path:
            raise OCRError(
                "EasyOCR failed and Tesseract OCR binary was not found as a secondary fallback."
            )
        pytesseract.pytesseract.tesseract_cmd = on_path

    best_lines = []
    best_score = -1.0
    best_name = ""

    for name, binary_img in _preprocess_for_tesseract(image_path):
        data = pytesseract.image_to_data(
            Image.fromarray(binary_img),
            config="--oem 3 --psm 6",
            output_type=pytesseract.Output.DICT,
        )
        grouped = {}
        order = []
        score = 0.0
        for i, word in enumerate(data["text"]):
            word = (word or "").strip()
            if not word:
                continue
            try:
                conf = float(data["conf"][i])
            except (TypeError, ValueError):
                conf = -1.0
            if conf < 0:
                continue
            key = (data["block_num"][i], data["par_num"][i], data["line_num"][i])
            if key not in grouped:
                grouped[key] = []
                order.append(key)
            grouped[key].append(word)
            if conf >= MIN_WORD_CONFIDENCE:
                score += conf

        candidate_lines = [" ".join(grouped[k]).strip() for k in order if grouped[k]]
        if candidate_lines and score > best_score:
            best_lines = candidate_lines
            best_score = score
            best_name = name

    return best_lines, best_name


def extract_text_from_image(image_path):
    """Preprocess an image and extract text using EasyOCR, falling back to Pytesseract."""
    enhanced_img, meta = preprocess_for_easyocr(image_path)
    raw_lines = []
    easyocr_error = _easyocr_init_error

    if reader is not None:
        try:
            extracted = reader.readtext(
                enhanced_img,
                detail=0,
                contrast_ths=0.1,
                adjust_contrast=0.5,
                low_text=0.3,
            )
            raw_lines = [str(item).strip() for item in extracted if str(item).strip()]
        except Exception as exc:
            easyocr_error = str(exc)

    if raw_lines:
        meta["ocr_mode"] = "easyocr"
        meta["raw_lines"] = raw_lines
        return "\n".join(raw_lines), meta

    # Secondary fallback: Pytesseract
    try:
        fallback_lines, threshold_used = _run_tesseract_fallback(image_path)
    except OCRError as exc:
        detail = f"EasyOCR error: {easyocr_error}. " if easyocr_error else ""
        raise OCRError(f"{detail}{exc}".strip()) from exc
    except Exception as exc:
        detail = f"EasyOCR error: {easyocr_error}. " if easyocr_error else ""
        raise OCRError(f"{detail}Tesseract fallback failed: {exc}".strip()) from exc

    if not fallback_lines:
        raise OCRError(
            "No readable text was detected by EasyOCR or Tesseract. "
            "Try a clearer, well-lit photo of the receipt or deposit slip."
        )

    meta["ocr_mode"] = "tesseract_fallback"
    meta["threshold_used"] = threshold_used
    meta["raw_lines"] = fallback_lines
    if easyocr_error:
        meta["easyocr_warning"] = easyocr_error
    return "\n".join(fallback_lines), meta
