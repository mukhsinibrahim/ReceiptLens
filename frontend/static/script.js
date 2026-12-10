/* ==========================================================================
   ReceiptLens — Frontend Logic (Splash, i18n EN/SW, Theme, OCR, Chart.js)
   ========================================================================== */

(function () {
  "use strict";

  const THEME_KEY = "receiptlens_theme";
  const LANG_KEY = "receiptlens_lang";
  const CURRENCY_KEY = "receiptlens_currency";

  const CURRENCIES = {
    TZS: { code: "TZS", symbol: "TSh", prefix: "TSh ", decimals: 0 },
    USD: { code: "USD", symbol: "$", prefix: "$", decimals: 2 },
    EUR: { code: "EUR", symbol: "€", prefix: "€", decimals: 2 },
    KES: { code: "KES", symbol: "KSh", prefix: "KSh ", decimals: 2 },
    GBP: { code: "GBP", symbol: "£", prefix: "£", decimals: 2 },
    UGX: { code: "UGX", symbol: "USh", prefix: "USh ", decimals: 0 },
    ZAR: { code: "ZAR", symbol: "R", prefix: "R ", decimals: 2 },
    NGN: { code: "NGN", symbol: "₦", prefix: "₦", decimals: 2 },
    INR: { code: "INR", symbol: "₹", prefix: "₹", decimals: 2 }
  };

  let liveRates = {
    TZS: 1,
    USD: 0.00038,
    EUR: 0.00035,
    KES: 0.049,
    GBP: 0.00030,
    UGX: 1.48,
    ZAR: 0.0074,
    NGN: 0.62,
    INR: 0.0336
  };
  let rateSource = "offline_fallback";
  const CATEGORY_COLORS = {
    Education: "#6366f1",
    Groceries: "#059669",
    Dining: "#f59e0b",
    Transport: "#0284c7",
    Utilities: "#8b5cf6",
    Supplies: "#ec4899",
    "Office & Tech": "#ec4899",
    Healthcare: "#14b8a6",
    Other: "#64748b"
  };

  const I18N = {
    en: {
      brand_subtitle: "Smart Receipt & Invoice Detector",
      splash_subtitle: "Smart Receipt & Invoice Detector",
      lang_label: "EN / SW",
      theme_light: "Light",
      theme_dark: "Dark",
      demo_badge: "Demo",
      logout_btn: "Log Out",
      login_title: "Welcome back",
      login_subtitle: "Sign in to scan receipts and monitor expenses",
      email_label: "Email Address",
      email_placeholder: "you@example.com",
      password_label: "Password",
      password_placeholder: "Enter your password",
      login_btn: "Sign In",
      or_divider: "or",
      try_demo_btn: "Try Demo Account",
      no_account: "New to ReceiptLens?",
      create_account_link: "Create an account",
      signup_title: "Create your account",
      signup_subtitle: "Start organizing receipts with OpenCV + OCR",
      name_label: "Full Name",
      name_placeholder: "Amina Hassan",
      signup_password_placeholder: "At least 6 characters",
      signup_btn: "Create Account",
      have_account: "Already have an account?",
      signin_link: "Sign in",
      stat_monthly_spend: "Monthly Total Spend",
      stat_monthly_sub: "This month",
      stat_receipt_count: "Saved Receipts",
      stat_all_time: "All-time total",
      stat_total_tax: "Total Tax / VAT",
      stat_tax_sub: "Tracked across receipts",
      stat_top_category: "Top Category",
      stat_top_sub: "Highest spend share",
      scanner_title: "Smart Receipt Scanner",
      scanner_subtitle: "Upload or snap a receipt photo for OpenCV + Tesseract extraction",
      dropzone_title: "Drop receipt image here or tap to scan",
      dropzone_hint: "Supports PNG, JPG, WEBP, or mobile camera capture",
      choose_camera_btn: "Scan / Upload Image",
      sample_receipt_btn: "Generate Sample Receipt",
      preview_label: "Receipt Preview",
      raw_ocr_label: "View Extracted OCR Text",
      duplicate_title: "Duplicate Receipt Detected:",
      duplicate_hint: "An identical image hash is already saved in your records.",
      verify_title: "Verify & Save Details",
      verify_subtitle: "Review extracted fields side-by-side before saving",
      vendor_label: "Vendor / Merchant",
      vendor_placeholder: "e.g. Naivas Supermarket",
      date_label: "Receipt Date",
      category_label: "Category",
      currency_label: "Receipt Currency",
      conversion_display_label: "Dashboard Preview",
      conversion_stored_label: "Stored Base (TZS)",
      rate_live_label: "Live Market Rate",
      rate_offline_label: "Offline Fallback",
      tax_label: "Tax / VAT",
      total_label: "Total Amount",
      notes_label: "Notes (Optional)",
      notes_placeholder: "Project code, payment method, or description",
      save_receipt_btn: "Save Verified Receipt",
      update_receipt_btn: "Update Receipt",
      reset_form_btn: "Clear Form",
      chart_title: "Spending by Category",
      chart_subtitle: "Category distribution across saved receipts",
      receipts_title: "Recent Receipts",
      receipts_subtitle: "Search, filter, inspect, or export your records",
      search_placeholder: "Search vendor or notes...",
      all_categories: "All Categories",
      export_csv_btn: "Export CSV",
      th_vendor: "Vendor",
      th_date: "Date",
      th_category: "Category",
      th_tax: "Tax",
      th_total: "Total",
      th_actions: "Actions",
      edit_btn: "Edit",
      delete_btn: "Delete",
      empty_receipts: "No receipts found. Upload or scan a receipt above to get started.",
      scanning_status: "Processing image with OpenCV & OCR...",
      scan_complete: "Receipt scanned! Review and save on the right.",
      saved_toast: "Receipt saved to database.",
      updated_toast: "Receipt updated.",
      deleted_toast: "Receipt removed.",
      cat_education: "Education",
      cat_groceries: "Groceries",
      cat_dining: "Dining",
      cat_transport: "Transport",
      cat_utilities: "Utilities",
      cat_supplies: "Supplies",
      cat_office: "Office & Tech",
      cat_healthcare: "Healthcare",
      cat_other: "Other",
      network_auth_error: "Cannot reach the ReceiptLens server. Ensure python backend/app.py is running at http://127.0.0.1:5000.",
      network_demo_error: "Cannot reach the ReceiptLens server to start the demo session. Ensure python backend/app.py is running at http://127.0.0.1:5000."
    },
    sw: {
      brand_subtitle: "Kitambuzi Mahiri cha Risiti na Ankara",
      splash_subtitle: "Kitambuzi Mahiri cha Risiti na Ankara",
      lang_label: "SW / EN",
      theme_light: "Mwanga",
      theme_dark: "Giza",
      demo_badge: "Majaribio",
      logout_btn: "Ondoka",
      login_title: "Karibu tena",
      login_subtitle: "Ingia ili kuchanganua risiti na kufuatilia matumizi",
      email_label: "Barua Pepe",
      email_placeholder: "jina@mfano.com",
      password_label: "Nenosiri",
      password_placeholder: "Weka nenosiri lako",
      login_btn: "Ingia",
      or_divider: "au",
      try_demo_btn: "Jaribu Akaunti ya Majaribio",
      no_account: "Huna akaunti ya ReceiptLens?",
      create_account_link: "Fungua akaunti",
      signup_title: "Fungua akaunti yako",
      signup_subtitle: "Anza kupanga risiti kwa OpenCV + OCR",
      name_label: "Jina Kamili",
      name_placeholder: "Amina Hassan",
      signup_password_placeholder: "Angalau herufi 6",
      signup_btn: "Sajili Akaunti",
      have_account: "Tayari una akaunti?",
      signin_link: "Ingia",
      stat_monthly_spend: "Matumizi ya Mwezi Huu",
      stat_monthly_sub: "Mwezi huu",
      stat_receipt_count: "Risiti Zilizohifadhiwa",
      stat_all_time: "Jumla yote",
      stat_total_tax: "Jumla ya Ushuru / VAT",
      stat_tax_sub: "Kutoka kwenye risiti zote",
      stat_top_category: "Kundi Kuu",
      stat_top_sub: "Sehemu kubwa ya matumizi",
      scanner_title: "Kichanganuzi cha Risiti",
      scanner_subtitle: "Pakia au piga picha ya risiti kwa uchambuzi wa OpenCV + Tesseract",
      dropzone_title: "Dondosha picha ya risiti hapa au gusa kuchanganua",
      dropzone_hint: "Inapokea PNG, JPG, WEBP, au kamera ya simu",
      choose_camera_btn: "Changanua / Pakia Picha",
      sample_receipt_btn: "Tengeneza Risiti ya Mfano",
      preview_label: "Hakikisho la Risiti",
      raw_ocr_label: "Onyesha Maandishi ya OCR",
      duplicate_title: "Risiti Rudufu Imegunduliwa:",
      duplicate_hint: "Picha yenye alama sawa tayari imehifadhiwa.",
      verify_title: "Hakiki na Uhifadhi Maelezo",
      verify_subtitle: "Kagua taarifa zilizonaswa upande kwa upande kabla ya kuhifadhi",
      vendor_label: "Muuzaji / Duka",
      vendor_placeholder: "mf. Naivas Supermarket",
      date_label: "Tarehe ya Risiti",
      category_label: "Kundi",
      currency_label: "Sarafu ya Risiti",
      conversion_display_label: "Mwonekano wa Dashibodi",
      conversion_stored_label: "Msingi (TZS)",
      rate_live_label: "Kiwango cha Soko",
      rate_offline_label: "Nje ya Mtandao",
      tax_label: "Ushuru / VAT",
      total_label: "Jumla",
      notes_label: "Maelezo (Hiari)",
      notes_placeholder: "Maelezo ya ziada au njia ya malipo",
      save_receipt_btn: "Hifadhi Risiti",
      update_receipt_btn: "Sasisha Risiti",
      reset_form_btn: "Futa Fomu",
      chart_title: "Matumizi kwa Kundi",
      chart_subtitle: "Mgawanyo wa matumizi kwenye risiti zako",
      receipts_title: "Risiti za Hivi Karibuni",
      receipts_subtitle: "Tafuta, chuja, hariri, au pakua rekodi zako",
      search_placeholder: "Tafuta muuzaji au maelezo...",
      all_categories: "Makundi Yote",
      export_csv_btn: "Pakua CSV",
      th_vendor: "Muuzaji",
      th_date: "Tarehe",
      th_category: "Kundi",
      th_tax: "Ushuru",
      th_total: "Jumla",
      th_actions: "Vitendo",
      edit_btn: "Hariri",
      delete_btn: "Futa",
      empty_receipts: "Hakuna risiti bado. Pakia au changanua risiti hapo juu kuanza.",
      scanning_status: "Inachakata picha kwa OpenCV & OCR...",
      scan_complete: "Risiti imechanganuliwa! Kagua na uhifadhi kulia.",
      saved_toast: "Risiti imehifadhiwa.",
      updated_toast: "Risiti imesasishwa.",
      deleted_toast: "Risiti imefutwa.",
      cat_education: "Elimu",
      cat_groceries: "Vyakula & Duka",
      cat_dining: "Chakula & Kahawa",
      cat_transport: "Usafiri",
      cat_utilities: "Huduma & Bili",
      cat_supplies: "Vifaa & Matumizi",
      cat_office: "Ofisi & Teknolojia",
      cat_healthcare: "Afya",
      cat_other: "Mengineyo",
      network_auth_error: "Imeshindwa kuwasiliana na seva ya ReceiptLens. Hakikisha python backend/app.py inafanya kazi kwenye http://127.0.0.1:5000.",
      network_demo_error: "Imeshindwa kuwasiliana na seva ya ReceiptLens kuanza akaunti ya majaribio. Hakikisha python backend/app.py inafanya kazi kwenye http://127.0.0.1:5000."
    }
  };

  let currentLang = localStorage.getItem(LANG_KEY) || "en";
  if (!I18N[currentLang]) currentLang = "en";
  let currentTheme = localStorage.getItem(THEME_KEY) || "light";
  let currentCurrency = localStorage.getItem(CURRENCY_KEY) || "TZS";
  if (!CURRENCIES[currentCurrency]) currentCurrency = "TZS";
  let chartInstance = null;
  let lastStats = null;
  let currentReceipts = [];
  let editingReceiptId = null;
  let lastDuplicateReceipt = null;

  function t(key) {
    return (I18N[currentLang] && I18N[currentLang][key]) || I18N.en[key] || key;
  }

  function translateCategory(cat) {
    const map = {
      Education: "cat_education",
      Groceries: "cat_groceries",
      Dining: "cat_dining",
      Transport: "cat_transport",
      Utilities: "cat_utilities",
      Supplies: "cat_supplies",
      "Office & Tech": "cat_office",
      Healthcare: "cat_healthcare",
      Other: "cat_other"
    };
    return map[cat] ? t(map[cat]) : cat;
  }

  function applyTheme(theme) {
    currentTheme = theme === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", currentTheme);
    localStorage.setItem(THEME_KEY, currentTheme);

    const themeBtn = document.getElementById("theme-toggle");
    if (themeBtn) {
      const iconSpan = themeBtn.querySelector(".theme-icon");
      const labelSpan = themeBtn.querySelector(".theme-label");
      if (iconSpan) iconSpan.textContent = currentTheme === "dark" ? "☀️" : "🌙";
      if (labelSpan) {
        labelSpan.textContent = currentTheme === "dark" ? t("theme_light") : t("theme_dark");
      }
    }

    if (lastStats) {
      renderCategoryChart(lastStats.category_breakdown || {});
    }
  }

  function applyLanguage(lang) {
    currentLang = lang === "sw" ? "sw" : "en";
    localStorage.setItem(LANG_KEY, currentLang);
    document.documentElement.setAttribute("lang", currentLang);

    document.querySelectorAll("[data-i18n]").forEach((el) => {
      const key = el.getAttribute("data-i18n");
      if (key) el.textContent = t(key);
    });

    document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
      const key = el.getAttribute("data-i18n-placeholder");
      if (key) el.setAttribute("placeholder", t(key));
    });

    const langBtn = document.getElementById("lang-toggle");
    if (langBtn) {
      const codeEl = langBtn.querySelector(".lang-code");
      if (codeEl) codeEl.textContent = currentLang.toUpperCase();
    }

    applyTheme(currentTheme);
    updateCurrencyLabels();
    updateConversionPreview();
    updateRateBadge();

    const saveBtn = document.getElementById("save-receipt-btn");
    if (saveBtn) {
      saveBtn.textContent = editingReceiptId ? t("update_receipt_btn") : t("save_receipt_btn");
    }

    if (currentReceipts.length > 0 || document.getElementById("receipts-tbody")) {
      renderReceiptsTable(currentReceipts);
    }
    if (lastStats) {
      renderCategoryChart(lastStats.category_breakdown || {});
    }
  }

  function getCurrencyMeta(code = currentCurrency) {
    return CURRENCIES[code] || CURRENCIES.TZS;
  }

  function getRate(code = currentCurrency) {
    const val = liveRates[code];
    return typeof val === "number" && val > 0 ? val : 1;
  }

  function convertFromTZS(amountInTZS, code = currentCurrency) {
    return Number(amountInTZS || 0) * getRate(code);
  }

  function convertToTZS(amount, sourceCode = currentCurrency) {
    const rate = getRate(sourceCode);
    if (!rate) return Number(amount || 0);
    return Number(amount || 0) / rate;
  }

  function formatConvertedAmount(convertedAmount, code = currentCurrency) {
    const meta = getCurrencyMeta(code);
    const num = Number(convertedAmount || 0);
    const digits = meta.decimals;
    return (
      meta.prefix +
      num.toLocaleString(undefined, {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits
      })
    );
  }

  function formatMoney(amountInTZS, code = currentCurrency) {
    return formatConvertedAmount(convertFromTZS(amountInTZS, code), code);
  }

  function updateCurrencyLabels() {
    const verifyCurrencyEl = document.getElementById("verify-currency");
    const formCode = verifyCurrencyEl ? verifyCurrencyEl.value : currentCurrency;
    const meta = getCurrencyMeta(formCode);
    const taxLabel = document.getElementById("verify-tax-label");
    const totalLabel = document.getElementById("verify-total-label");
    if (taxLabel) taxLabel.textContent = `${t("tax_label")} (${meta.symbol})`;
    if (totalLabel) totalLabel.textContent = `${t("total_label")} (${meta.symbol})`;
  }

  function updateConversionPreview() {
    const previewEl = document.getElementById("verify-conversion-preview");
    const verifyCurrencyEl = document.getElementById("verify-currency");
    const taxEl = document.getElementById("verify-tax");
    const totalEl = document.getElementById("verify-total");
    if (!previewEl || !verifyCurrencyEl || !totalEl) return;

    const formCode = verifyCurrencyEl.value || currentCurrency;
    const rawTotal = parseFloat(totalEl.value || "0") || 0;
    const rawTax = parseFloat((taxEl && taxEl.value) || "0") || 0;

    if (rawTotal <= 0 && rawTax <= 0) {
      previewEl.classList.add("hidden");
      previewEl.innerHTML = "";
      return;
    }

    const totalInTZS = convertToTZS(rawTotal, formCode);
    const displayFormatted = formatMoney(totalInTZS, currentCurrency);
    const baseFormatted = formatMoney(totalInTZS, "TZS");

    previewEl.classList.remove("hidden");
    previewEl.innerHTML =
      `<span>${escapeHtml(t("conversion_display_label"))} (${escapeHtml(currentCurrency)}): <strong>${escapeHtml(
        displayFormatted
      )}</strong></span>` +
      `<span>${escapeHtml(t("conversion_stored_label"))}: <strong>${escapeHtml(baseFormatted)}</strong></span>`;
  }

  function updateDuplicateBanner() {
    const dupDetails = document.getElementById("duplicate-details");
    if (!dupDetails || !lastDuplicateReceipt) return;
    dupDetails.textContent = `${lastDuplicateReceipt.vendor} (${lastDuplicateReceipt.receipt_date} — ${formatMoney(
      lastDuplicateReceipt.total
    )})`;
  }

  function updateRateBadge() {
    const badge = document.getElementById("exchange-rate-badge");
    if (!badge) return;

    const displayCode = currentCurrency === "TZS" ? "USD" : currentCurrency;
    const rate = getRate(displayCode);
    const tzsPerUnit = rate > 0 ? 1 / rate : 0;
    const formattedTzs = tzsPerUnit.toLocaleString(undefined, {
      minimumFractionDigits: tzsPerUnit >= 100 ? 0 : 2,
      maximumFractionDigits: tzsPerUnit >= 100 ? 0 : 2
    });
    const isLive = rateSource === "live";
    const statusText = isLive ? t("rate_live_label") : t("rate_offline_label");
    const dotClass = isLive ? "rate-dot" : "rate-dot offline";

    badge.title = `${statusText} (1 ${displayCode} = ${formattedTzs} TZS)`;
    badge.innerHTML =
      `<span class="${dotClass}"></span>` +
      `<span>1 ${escapeHtml(displayCode)} = ${escapeHtml(formattedTzs)} TZS • ${escapeHtml(
        isLive ? "Live" : "Offline"
      )}</span>`;
  }

  function applyCurrency(code) {
    currentCurrency = CURRENCIES[code] ? code : "TZS";
    localStorage.setItem(CURRENCY_KEY, currentCurrency);

    const navSelect = document.getElementById("currency-select");
    if (navSelect) navSelect.value = currentCurrency;

    const verifySelect = document.getElementById("verify-currency");
    const totalInput = document.getElementById("verify-total");
    const taxInput = document.getElementById("verify-tax");
    const hashInput = document.getElementById("verify-file-hash");
    const formIsEmpty =
      !editingReceiptId &&
      !(hashInput && hashInput.value) &&
      (!totalInput || Number(totalInput.value || 0) === 0) &&
      (!taxInput || Number(taxInput.value || 0) === 0);
    if (verifySelect && formIsEmpty) {
      verifySelect.value = currentCurrency;
    }

    updateCurrencyLabels();
    updateConversionPreview();
    updateDuplicateBanner();
    updateRateBadge();

    if (lastStats) {
      renderStats(lastStats);
    }
    if (currentReceipts.length > 0 || document.getElementById("receipts-tbody")) {
      renderReceiptsTable(currentReceipts);
    }
  }

  async function fetchLiveExchangeRates() {
    try {
      const res = await fetch("/api/exchange-rates");
      if (!res.ok) return;
      const payload = await res.json();
      if (!payload || !payload.rates) return;

      Object.keys(CURRENCIES).forEach((code) => {
        const val = payload.rates[code];
        if (typeof val === "number" && val > 0) {
          liveRates[code] = val;
        }
      });
      rateSource = payload.source || "offline_fallback";
      applyCurrency(currentCurrency);
    } catch (_err) {
      rateSource = "offline_fallback";
      updateRateBadge();
    }
  }

  function showToast(message) {
    const toast = document.getElementById("toast");
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => toast.classList.remove("show"), 3200);
  }

  function initSplashScreen() {
    const splash = document.getElementById("splash-screen");
    if (!splash) return;
    setTimeout(() => {
      splash.classList.add("splash-hidden");
    }, 1200);
  }

  function registerServiceWorker() {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  /* ========================================================================
     Auth Pages (Login, Signup, 1-Click Demo Account)
     ======================================================================== */
  function initAuthPages() {
    const loginForm = document.getElementById("login-form");
    const signupForm = document.getElementById("signup-form");
    const demoBtn = document.getElementById("demo-login-btn");
    const errorBox = document.getElementById("auth-error");

    function showAuthError(msg) {
      if (!errorBox) return;
      errorBox.textContent = msg;
      errorBox.classList.remove("hidden");
    }

    async function postAuthJson(url, payload, fallbackError, networkErrorMsg) {
      const res = await fetch(url, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(payload || {})
      });
      const contentType = res.headers.get("Content-Type") || "";
      let data = null;
      if (contentType.includes("application/json")) {
        data = await res.json();
      } else {
        const text = await res.text();
        throw new Error(`HTTP ${res.status}: ${text.slice(0, 120) || fallbackError}`);
      }
      if (!res.ok || !data || !data.success) {
        showAuthError((data && data.error) || `${fallbackError} (HTTP ${res.status})`);
        return null;
      }
      return data;
    }

    if (loginForm) {
      loginForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (errorBox) errorBox.classList.add("hidden");
        const email = document.getElementById("email").value.trim();
        const password = document.getElementById("password").value;

        try {
          const data = await postAuthJson("/login", { email, password }, "Sign in failed.", t("network_auth_error"));
          if (data) window.location.href = data.redirect || "/";
        } catch (err) {
          const isNetworkFailure = err instanceof TypeError;
          showAuthError(isNetworkFailure ? t("network_auth_error") : err.message || t("network_auth_error"));
        }
      });
    }

    if (signupForm) {
      signupForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (errorBox) errorBox.classList.add("hidden");
        const name = document.getElementById("name").value.trim();
        const email = document.getElementById("email").value.trim();
        const password = document.getElementById("password").value;

        try {
          const data = await postAuthJson("/signup", { name, email, password }, "Could not create account.", t("network_auth_error"));
          if (data) window.location.href = data.redirect || "/";
        } catch (err) {
          const isNetworkFailure = err instanceof TypeError;
          showAuthError(isNetworkFailure ? t("network_auth_error") : err.message || t("network_auth_error"));
        }
      });
    }

    if (demoBtn) {
      demoBtn.addEventListener("click", async () => {
        demoBtn.disabled = true;
        if (errorBox) errorBox.classList.add("hidden");
        try {
          const data = await postAuthJson("/auth/demo", {}, "Demo login failed.", t("network_demo_error"));
          if (data) {
            window.location.href = data.redirect || "/";
            return;
          }
          demoBtn.disabled = false;
        } catch (err) {
          const isNetworkFailure = err instanceof TypeError;
          showAuthError(isNetworkFailure ? t("network_demo_error") : err.message || t("network_demo_error"));
          demoBtn.disabled = false;
        }
      });
    }
  }

  /* ========================================================================
     Dashboard: Analytics, Chart.js, Scanner, Split-Screen Verification, CSV
     ======================================================================== */
  function renderCategoryChart(breakdown) {
    const canvas = document.getElementById("category-chart");
    const legendEl = document.getElementById("category-legend");
    if (!canvas) return;

    const entries = Object.entries(breakdown || {}).filter(([, val]) => Number(val) > 0);
    const meta = getCurrencyMeta(currentCurrency);
    const labels = entries.map(([cat]) => translateCategory(cat));
    const values = entries.map(([, val]) => Number(convertFromTZS(val, currentCurrency).toFixed(meta.decimals)));
    const colors = entries.map(([cat]) => CATEGORY_COLORS[cat] || "#059669");

    if (legendEl) {
      legendEl.innerHTML = entries
        .map(
          ([cat, val], idx) =>
            `<span class="legend-pill"><span class="legend-dot" style="background:${colors[idx]}"></span>${escapeHtml(
              translateCategory(cat)
            )}: ${formatMoney(val)}</span>`
        )
        .join("");
    }

    if (typeof window.Chart !== "undefined") {
      if (chartInstance) {
        chartInstance.destroy();
      }
      const textColor = currentTheme === "dark" ? "#e2e8f0" : "#1e293b";
      const borderColor = currentTheme === "dark" ? "#111827" : "#ffffff";

      chartInstance = new window.Chart(canvas.getContext("2d"), {
        type: "doughnut",
        data: {
          labels: labels.length ? labels : [t("cat_other")],
          datasets: [
            {
              data: values.length ? values : [1],
              backgroundColor: colors.length ? colors : ["#cbd5e1"],
              borderColor: borderColor,
              borderWidth: 3,
              hoverOffset: 6
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: "64%",
          plugins: {
            legend: {
              display: false
            },
            tooltip: {
              callbacks: {
                label: (ctx) => `${ctx.label}: ${formatConvertedAmount(ctx.raw)}`
              }
            }
          },
          color: textColor
        }
      });
      return;
    }

    // Canvas fallback if Chart.js CDN is unreachable offline
    const ctx = canvas.getContext("2d");
    const w = (canvas.width = canvas.parentElement.clientWidth || 260);
    const h = (canvas.height = 240);
    ctx.clearRect(0, 0, w, h);
    const total = values.reduce((a, b) => a + b, 0) || 1;
    let startAngle = -Math.PI / 2;
    const cx = w / 2;
    const cy = h / 2;
    const radius = Math.min(w, h) / 2 - 20;

    (values.length ? values : [1]).forEach((val, idx) => {
      const slice = (val / total) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, radius, startAngle, startAngle + slice);
      ctx.closePath();
      ctx.fillStyle = colors[idx] || "#cbd5e1";
      ctx.fill();
      startAngle += slice;
    });

    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.58, 0, Math.PI * 2);
    ctx.fillStyle = currentTheme === "dark" ? "#111827" : "#ffffff";
    ctx.fill();
  }

  function renderStats(stats) {
    lastStats = stats;
    const monthlyEl = document.getElementById("stat-monthly-spend");
    const monthlySubEl = document.getElementById("stat-monthly-sub-count");
    const countEl = document.getElementById("stat-receipt-count");
    const allTimeEl = document.getElementById("stat-all-time");
    const taxEl = document.getElementById("stat-total-tax");
    const topCatEl = document.getElementById("stat-top-category");
    const topSubEl = document.getElementById("stat-top-share");

    if (monthlyEl) monthlyEl.textContent = formatMoney(stats.monthly_total);
    if (monthlySubEl) {
      monthlySubEl.textContent = `${stats.current_month || ""} (${stats.monthly_receipt_count || 0})`;
    }
    if (countEl) countEl.textContent = String(stats.receipt_count || 0);
    if (allTimeEl) allTimeEl.textContent = formatMoney(stats.all_time_total);
    if (taxEl) taxEl.textContent = formatMoney(stats.total_tax);

    const breakdownEntries = Object.entries(stats.category_breakdown || {});
    if (topCatEl) {
      if (breakdownEntries.length > 0) {
        const [topName, topAmount] = breakdownEntries[0];
        topCatEl.textContent = translateCategory(topName);
        if (topSubEl) topSubEl.textContent = formatMoney(topAmount);
      } else {
        topCatEl.textContent = "—";
        if (topSubEl) topSubEl.textContent = formatMoney(0);
      }
    }

    renderCategoryChart(stats.category_breakdown || {});
  }

  function renderReceiptsTable(receipts) {
    const tbody = document.getElementById("receipts-tbody");
    if (!tbody) return;

    if (!receipts || receipts.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" class="empty-state">${escapeHtml(t("empty_receipts"))}</td></tr>`;
      return;
    }

    tbody.innerHTML = receipts
      .map(
        (r) => `
      <tr>
        <td>
          <strong>${escapeHtml(r.vendor)}</strong>
          ${r.notes ? `<div style="font-size:0.78rem;color:var(--text-subtle)">${escapeHtml(r.notes)}</div>` : ""}
        </td>
        <td>${escapeHtml(r.receipt_date)}</td>
        <td><span class="cat-badge">${escapeHtml(translateCategory(r.category))}</span></td>
        <td class="amount-cell">${formatMoney(r.tax)}</td>
        <td class="amount-cell">${formatMoney(r.total)}</td>
        <td>
          <button type="button" class="btn btn-secondary btn-sm" data-action="edit" data-id="${r.id}">
            ${escapeHtml(t("edit_btn"))}
          </button>
          <button type="button" class="btn btn-danger-ghost btn-sm" data-action="delete" data-id="${r.id}">
            ${escapeHtml(t("delete_btn"))}
          </button>
        </td>
      </tr>`
      )
      .join("");
  }

  async function loadReceipts() {
    const searchEl = document.getElementById("search-input");
    const catEl = document.getElementById("filter-category");
    const params = new URLSearchParams();
    if (searchEl && searchEl.value.trim()) params.set("search", searchEl.value.trim());
    if (catEl && catEl.value && catEl.value !== "All") params.set("category", catEl.value);

    const res = await fetch(`/api/receipts?${params.toString()}`);
    if (res.status === 401) {
      window.location.href = "/login";
      return;
    }
    const data = await res.json();
    if (!data.success) return;

    currentReceipts = data.receipts || [];
    renderStats(data.stats || {});
    renderReceiptsTable(currentReceipts);
  }

  function setVerificationForm(data, previewDataUrl, isSavedRecord = false) {
    const vendorInput = document.getElementById("verify-vendor");
    const dateInput = document.getElementById("verify-date");
    const categoryInput = document.getElementById("verify-category");
    const verifyCurrencyInput = document.getElementById("verify-currency");
    const taxInput = document.getElementById("verify-tax");
    const totalInput = document.getElementById("verify-total");
    const notesInput = document.getElementById("verify-notes");
    const hashInput = document.getElementById("verify-file-hash");
    const imgNameInput = document.getElementById("verify-image-filename");
    const rawTextHidden = document.getElementById("verify-raw-text");

    const previewWrapper = document.getElementById("preview-wrapper");
    const previewImg = document.getElementById("receipt-preview-img");
    const rawPre = document.getElementById("ocr-raw-pre");
    const ocrBadge = document.getElementById("ocr-mode-badge");
    const dupAlert = document.getElementById("duplicate-alert");

    let targetFormCode = currentCurrency;
    if (!isSavedRecord && data.detected_currency && CURRENCIES[data.detected_currency]) {
      targetFormCode = data.detected_currency;
    }
    const formMeta = getCurrencyMeta(targetFormCode);

    if (verifyCurrencyInput) verifyCurrencyInput.value = targetFormCode;
    if (vendorInput) vendorInput.value = data.vendor || "";
    if (dateInput) dateInput.value = data.receipt_date || new Date().toISOString().slice(0, 10);
    if (categoryInput) categoryInput.value = data.category || "Other";

    const taxVal = isSavedRecord ? convertFromTZS(data.tax || 0, targetFormCode) : Number(data.tax || 0);
    const totalVal = isSavedRecord ? convertFromTZS(data.total || 0, targetFormCode) : Number(data.total || 0);

    if (taxInput) taxInput.value = taxVal.toFixed(formMeta.decimals);
    if (totalInput) totalInput.value = totalVal.toFixed(formMeta.decimals);
    if (notesInput) notesInput.value = data.notes || "";
    if (hashInput) hashInput.value = data.file_hash || "";
    if (imgNameInput) imgNameInput.value = data.image_filename || "";
    if (rawTextHidden) rawTextHidden.value = data.raw_text || "";

    updateCurrencyLabels();
    updateConversionPreview();

    if (previewWrapper && previewImg) {
      const imgSrc = previewDataUrl || data.image_url;
      if (imgSrc) {
        previewImg.src = imgSrc;
        previewWrapper.classList.remove("hidden");
      } else {
        previewWrapper.classList.add("hidden");
      }
    }

    if (rawPre) {
      rawPre.textContent = data.raw_text || "";
    }

    if (ocrBadge && data.ocr_meta) {
      let mode = "OpenCV + OCR";
      if (data.ocr_meta.ocr_mode === "easyocr") {
        mode = "EasyOCR + OpenCV";
      } else if (data.ocr_meta.ocr_mode === "tesseract_fallback") {
        mode = "Tesseract (Fallback)";
      }
      ocrBadge.textContent = mode;
    }

    if (dupAlert) {
      if (data.is_duplicate && data.existing_receipt) {
        lastDuplicateReceipt = data.existing_receipt;
        dupAlert.classList.remove("hidden");
        updateDuplicateBanner();
      } else {
        lastDuplicateReceipt = null;
        dupAlert.classList.add("hidden");
      }
    }
  }

  function resetVerificationForm() {
    editingReceiptId = null;
    lastDuplicateReceipt = null;
    const form = document.getElementById("verify-form");
    if (form) form.reset();
    document.getElementById("verify-date").value = new Date().toISOString().slice(0, 10);
    const verifyCurrency = document.getElementById("verify-currency");
    if (verifyCurrency) verifyCurrency.value = currentCurrency;
    document.getElementById("verify-file-hash").value = "";
    document.getElementById("verify-image-filename").value = "";
    document.getElementById("verify-raw-text").value = "";
    document.getElementById("duplicate-alert")?.classList.add("hidden");
    document.getElementById("preview-wrapper")?.classList.add("hidden");
    updateCurrencyLabels();
    updateConversionPreview();
    const saveBtn = document.getElementById("save-receipt-btn");
    if (saveBtn) saveBtn.textContent = t("save_receipt_btn");
  }

  async function scanReceiptFile(file) {
    const statusBox = document.getElementById("scan-status");
    const errorBox = document.getElementById("scan-error");
    if (errorBox) errorBox.classList.add("hidden");
    if (statusBox) {
      statusBox.textContent = t("scanning_status");
      statusBox.classList.remove("hidden");
    }

    const localPreviewUrl = URL.createObjectURL(file);
    const formData = new FormData();
    formData.append("file", file);

    try {
      const res = await fetch("/api/scan", {
        method: "POST",
        body: formData
      });
      const payload = await res.json();
      if (!res.ok || !payload.success) {
        if (errorBox) {
          errorBox.textContent = payload.error || "Scan failed.";
          errorBox.classList.remove("hidden");
        }
        return;
      }

      editingReceiptId = null;
      const saveBtn = document.getElementById("save-receipt-btn");
      if (saveBtn) saveBtn.textContent = t("save_receipt_btn");

      setVerificationForm(payload.data, localPreviewUrl);
      showToast(t("scan_complete"));
    } catch (err) {
      if (errorBox) {
        errorBox.textContent = "Failed to upload receipt image.";
        errorBox.classList.remove("hidden");
      }
    } finally {
      if (statusBox) statusBox.classList.add("hidden");
    }
  }

  function generateAndScanSampleReceipt() {
    const canvas = document.createElement("canvas");
    canvas.width = 560;
    canvas.height = 700;
    const ctx = canvas.getContext("2d");

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = "#111827";
    ctx.font = "bold 28px monospace";
    ctx.fillText("GREENLEAF ORGANIC MARKET", 42, 72);

    ctx.font = "20px monospace";
    const today = new Date().toISOString().slice(0, 10);
    const meta = getCurrencyMeta(currentCurrency);
    const fmtSample = (tzsVal) =>
      convertFromTZS(tzsVal, currentCurrency).toFixed(meta.decimals);
    const lines = [
      "45 RIVERSIDE DRIVE",
      `DATE: ${today}`,
      "RECEIPT #88421",
      "----------------------------------",
      `AVOCADO PACK (4)        ${meta.prefix}${fmtSample(30000)}`,
      `ARTISAN SOURDOUGH       ${meta.prefix}${fmtSample(20000)}`,
      `ARABICA COFFEE BEANS    ${meta.prefix}${fmtSample(45000)}`,
      `ALMOND MILK             ${meta.prefix}${fmtSample(25000)}`,
      "----------------------------------",
      `SUBTOTAL                ${meta.prefix}${fmtSample(120000)}`,
      `VAT (16%)               ${meta.prefix}${fmtSample(19200)}`,
      `GRAND TOTAL             ${meta.prefix}${fmtSample(139200)}`,
      "----------------------------------",
      "THANK YOU FOR SHOPPING!"
    ];

    lines.forEach((line, idx) => {
      ctx.fillText(line, 42, 128 + idx * 36);
    });

    canvas.toBlob((blob) => {
      if (!blob) return;
      const sampleFile = new File([blob], "greenleaf_sample_receipt.png", { type: "image/png" });
      scanReceiptFile(sampleFile);
    }, "image/png");
  }

  function initDashboard() {
    const dropzone = document.getElementById("dropzone");
    const fileInput = document.getElementById("receipt-file-input");
    const chooseBtn = document.getElementById("choose-file-btn");
    const sampleBtn = document.getElementById("sample-receipt-btn");
    const verifyForm = document.getElementById("verify-form");
    const resetBtn = document.getElementById("reset-form-btn");
    const searchInput = document.getElementById("search-input");
    const filterSelect = document.getElementById("filter-category");
    const exportBtn = document.getElementById("export-csv-btn");
    const tbody = document.getElementById("receipts-tbody");

    if (!verifyForm) return;

    document.getElementById("verify-date").value = new Date().toISOString().slice(0, 10);

    if (chooseBtn && fileInput) {
      chooseBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        fileInput.click();
      });
    }

    if (sampleBtn) {
      sampleBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        generateAndScanSampleReceipt();
      });
    }

    if (dropzone && fileInput) {
      dropzone.addEventListener("click", () => fileInput.click());
      dropzone.addEventListener("dragover", (e) => {
        e.preventDefault();
        dropzone.classList.add("drag-over");
      });
      dropzone.addEventListener("dragleave", () => dropzone.classList.remove("drag-over"));
      dropzone.addEventListener("drop", (e) => {
        e.preventDefault();
        dropzone.classList.remove("drag-over");
        if (e.dataTransfer.files && e.dataTransfer.files[0]) {
          scanReceiptFile(e.dataTransfer.files[0]);
        }
      });
    }

    if (fileInput) {
      fileInput.addEventListener("change", () => {
        if (fileInput.files && fileInput.files[0]) {
          scanReceiptFile(fileInput.files[0]);
          fileInput.value = "";
        }
      });
    }

    if (resetBtn) {
      resetBtn.addEventListener("click", resetVerificationForm);
    }

    verifyForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const errorBox = document.getElementById("scan-error");
      if (errorBox) errorBox.classList.add("hidden");

      const payload = {
        vendor: document.getElementById("verify-vendor").value.trim(),
        receipt_date: document.getElementById("verify-date").value,
        category: document.getElementById("verify-category").value,
        currency: document.getElementById("verify-currency")?.value || currentCurrency,
        tax: parseFloat(document.getElementById("verify-tax").value || "0"),
        total: parseFloat(document.getElementById("verify-total").value || "0"),
        notes: document.getElementById("verify-notes").value.trim(),
        file_hash: document.getElementById("verify-file-hash").value,
        image_filename: document.getElementById("verify-image-filename").value,
        raw_text: document.getElementById("verify-raw-text").value
      };

      const url = editingReceiptId ? `/api/receipts/${editingReceiptId}` : "/api/receipts";
      const method = editingReceiptId ? "PUT" : "POST";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        if (errorBox) {
          errorBox.textContent = data.error || "Could not save receipt.";
          errorBox.classList.remove("hidden");
        }
        return;
      }

      const wasEditing = Boolean(editingReceiptId);
      resetVerificationForm();
      await loadReceipts();
      showToast(wasEditing ? t("updated_toast") : t("saved_toast"));
    });

    if (searchInput) {
      let debounceTimer = null;
      searchInput.addEventListener("input", () => {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(loadReceipts, 220);
      });
    }

    if (filterSelect) {
      filterSelect.addEventListener("change", loadReceipts);
    }

    if (exportBtn) {
      exportBtn.addEventListener("click", () => {
        window.location.href = `/api/export/csv?currency=${encodeURIComponent(currentCurrency)}`;
      });
    }

    if (tbody) {
      tbody.addEventListener("click", async (e) => {
        const btn = e.target.closest("button[data-action]");
        if (!btn) return;
        const action = btn.getAttribute("data-action");
        const id = Number(btn.getAttribute("data-id"));

        if (action === "delete") {
          const res = await fetch(`/api/receipts/${id}`, { method: "DELETE" });
          const data = await res.json();
          if (res.ok && data.success) {
            if (editingReceiptId === id) resetVerificationForm();
            await loadReceipts();
            showToast(t("deleted_toast"));
          }
        } else if (action === "edit") {
          const found = currentReceipts.find((r) => r.id === id);
          if (found) {
            editingReceiptId = id;
            setVerificationForm(found, found.image_url || "", true);
            const saveBtn = document.getElementById("save-receipt-btn");
            if (saveBtn) saveBtn.textContent = t("update_receipt_btn");
            verifyForm.scrollIntoView({ behavior: "smooth", block: "center" });
          }
        }
      });
    }

    loadReceipts();
  }

  /* ========================================================================
     Bootstrap
     ======================================================================== */
  document.addEventListener("DOMContentLoaded", () => {
    initSplashScreen();
    registerServiceWorker();
    applyLanguage(currentLang);
    applyCurrency(currentCurrency);

    const navCurrencySelect = document.getElementById("currency-select");
    if (navCurrencySelect) {
      navCurrencySelect.addEventListener("change", (e) => {
        applyCurrency(e.target.value);
      });
    }

    const verifyCurrencySelect = document.getElementById("verify-currency");
    if (verifyCurrencySelect) {
      verifyCurrencySelect.addEventListener("change", () => {
        updateCurrencyLabels();
        updateConversionPreview();
      });
    }

    const verifyTaxInput = document.getElementById("verify-tax");
    if (verifyTaxInput) {
      verifyTaxInput.addEventListener("input", updateConversionPreview);
    }

    const verifyTotalInput = document.getElementById("verify-total");
    if (verifyTotalInput) {
      verifyTotalInput.addEventListener("input", updateConversionPreview);
    }

    fetchLiveExchangeRates();

    const themeBtn = document.getElementById("theme-toggle");
    if (themeBtn) {
      themeBtn.addEventListener("click", () => {
        applyTheme(currentTheme === "dark" ? "light" : "dark");
      });
    }

    const langBtn = document.getElementById("lang-toggle");
    if (langBtn) {
      langBtn.addEventListener("click", () => {
        applyLanguage(currentLang === "en" ? "sw" : "en");
      });
    }

    initAuthPages();
    initDashboard();
  });
})();

