/* ==========================================================================
   ReceiptLens — Frontend Logic (Splash, i18n EN/SW, Theme, OCR, Chart.js)
   ========================================================================== */

(function () {
  "use strict";

  const THEME_KEY = "receiptlens_theme";
  const LANG_KEY = "receiptlens_lang";
  const CURRENCY_KEY = "receiptlens_currency";
  const LEGACY_BUDGET_KEY = "receiptlens_monthly_budget_tzs";
  const ACTIVE_USER_SESSION_KEY = "receiptlens_active_user_id";
  const DEFAULT_BUDGET_TZS = 300000;

  let activeUserId = (document.body && document.body.dataset && document.body.dataset.userId) || "";

  function getBudgetStorageKey(userId = activeUserId) {
    const safeId = String(userId || "").trim() || "demo";
    return `budget_${safeId}`;
  }

  function loadBudgetForUser(userId = activeUserId) {
    const saved = Number(localStorage.getItem(getBudgetStorageKey(userId)));
    if (Number.isFinite(saved) && saved >= 0 && localStorage.getItem(getBudgetStorageKey(userId)) !== null) {
      return saved;
    }
    return DEFAULT_BUDGET_TZS;
  }

  function resetDashboardState(clearUserBudget = false) {
    currentReceipts = [];
    lastStats = null;
    editingReceiptId = null;
    lastDuplicateReceipt = null;

    if (chartInstance) {
      chartInstance.destroy();
      chartInstance = null;
    }
    if (budgetChartInstance) {
      budgetChartInstance.destroy();
      budgetChartInstance = null;
    }

    localStorage.removeItem(LEGACY_BUDGET_KEY);
    if (clearUserBudget && activeUserId) {
      localStorage.removeItem(getBudgetStorageKey(activeUserId));
    }

    const zeroIds = ["stat-monthly-spend", "stat-all-time", "stat-total-tax", "stat-top-share", "burn-spent-so-far", "burn-daily-avg", "burn-projected-end"];
    zeroIds.forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.textContent = formatMoney(0);
    });
    const countEl = document.getElementById("stat-receipt-count");
    if (countEl) countEl.textContent = "0";
    const subCountEl = document.getElementById("stat-monthly-sub-count");
    if (subCountEl) subCountEl.textContent = "—";
    const topCatEl = document.getElementById("stat-top-category");
    if (topCatEl) topCatEl.textContent = "—";
    const legendEl = document.getElementById("category-legend");
    if (legendEl) legendEl.innerHTML = "";
    const tbody = document.getElementById("receipts-tbody");
    if (tbody) tbody.innerHTML = "";

    monthlyBudgetTZS = loadBudgetForUser(activeUserId);
    syncBudgetInputDisplay();
  }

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
    Groceries: "#2563EB",
    Dining: "#F59E0B",
    Transport: "#10B981",
    Utilities: "#8B5CF6",
    Healthcare: "#EF4444",
    "Office & Tech": "#06B6D4",
    Supplies: "#EC4899",
    Education: "#6366F1",
    Other: "#6A89A7"
  };

  const CATEGORY_FALLBACK_COLORS = [
    "#2563EB",
    "#F59E0B",
    "#10B981",
    "#8B5CF6",
    "#EF4444",
    "#06B6D4",
    "#EC4899",
    "#6A89A7"
  ];

  function getCategoryColor(category, fallbackIndex = 0) {
    if (category && Object.prototype.hasOwnProperty.call(CATEGORY_COLORS, category)) {
      return CATEGORY_COLORS[category];
    }
    const lower = String(category || "").trim().toLowerCase();
    const matchedKey = Object.keys(CATEGORY_COLORS).find((key) => key.toLowerCase() === lower);
    if (matchedKey) {
      return CATEGORY_COLORS[matchedKey];
    }
    const safeIndex = Math.abs(Number(fallbackIndex) || 0) % CATEGORY_FALLBACK_COLORS.length;
    return CATEGORY_FALLBACK_COLORS[safeIndex];
  }

  const I18N = {
    en: {
      brand_subtitle: "Smart Receipt & Invoice Detector",
      splash_subtitle: "Smart Receipt & Invoice Detector",
      nav_dashboard: "Dashboard",
      nav_scan: "Scan Receipt",
      nav_analytics: "Analytics",
      nav_history: "History",
      nav_scan_cta: "+ Scan Receipt",
      lang_label: "EN / SW",
      theme_light: "Light",
      theme_dark: "Dark",
      demo_badge: "Demo",
      logout_btn: "Log Out",
      login_title: "Welcome to ReceiptLens",
      login_subtitle: "Log in or create an account to manage your receipts smartly.",
      showcase_slide1_badge: "AI OCR Scanner",
      showcase_slide1_title: "Instant Receipt & Camera Scanning",
      showcase_slide1_sub: "Snap a photo or upload any receipt to extract items, tax, and totals automatically.",
      showcase_slide2_badge: "Live FX Engine",
      showcase_slide2_title: "Live Multi-Currency Conversion",
      showcase_slide2_sub: "Track expenses in Tanzanian Shillings or switch to live global market rates anytime.",
      showcase_slide3_badge: "Mobile Money & Forecast",
      showcase_slide3_title: "Mobile Money & Budget Forecast",
      showcase_slide3_sub: "Sync mobile money payments automatically and predict your month-end spending.",
      email_label: "Email Address",
      email_placeholder: "you@example.com",
      password_label: "Password",
      password_placeholder: "Enter your password",
      login_btn: "Log In",
      auth_continue_btn: "Continue",
      signup_title: "Create your account",
      signup_subtitle: "Sign up to start tracking your receipts",
      no_account: "Don't have an account?",
      create_account_link: "Create account",
      have_account: "Already have an account?",
      signin_link: "Log in",
      or_divider: "or",
      try_demo_btn: "Continue as Demo Explorer",
      otp_received_msg: "You received a 6-digit verification code in your email",
      otp_dev_title: "Offline Dev Mode:",
      otp_dev_hint: "SMTP is not configured. Check the Flask console for [DEV OTP] Code.",
      otp_verify_continue_btn: "Verify & Continue",
      otp_change_email: "Back",
      otp_resend_btn: "Resend Code",
      otp_resend_in: "Resend code in",
      otp_verified_badge: "✓ Verified",
      otp_menu_btn: "Log In / Switch Account",
      otp_modal_title: "Welcome back",
      otp_code_incomplete: "Please enter all 6 digits of your verification code.",
      otp_resent_msg: "A fresh 6-digit code has been sent to your email.",
      forgot_password_link: "Forgot password?",
      reset_title: "Reset your password",
      reset_subtitle_step1: "Enter your email to receive a 6-digit reset code",
      reset_subtitle_step2: "Enter the code from your email and choose a new password",
      reset_send_btn: "Send Reset Code",
      reset_code_sent_to: "Enter the 6-digit reset code sent to",
      reset_dev_hint: "SMTP is not configured. Check the Flask console for [DEV RESET OTP] Code.",
      reset_new_password_label: "New Password",
      reset_submit_btn: "Update Password & Log In",
      back_to_login_link: "Back to Log In",
      name_label: "Full Name",
      name_placeholder: "Amina Hassan",
      signup_password_placeholder: "At least 6 characters",
      signup_btn: "Create Account",
      have_account: "Already have an account?",
      signin_link: "Log in",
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
      scan_camera_btn: "Scan Receipt",
      upload_image_btn: "Upload Image",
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
      burn_title: "Budget Burn + Month-End Forecast",
      burn_subtitle: "Cumulative daily spend vs. projected month-end trajectory",
      budget_goal_label: "Monthly Budget",
      burn_spent_label: "Spent So Far",
      burn_daily_avg_label: "Daily Average",
      burn_projected_label: "Projected Month-End",
      burn_actual_line: "Actual Cumulative Spend",
      burn_forecast_line: "Projected Month-End",
      burn_ceiling_line: "Monthly Budget",
      burn_on_track: "On Track",
      burn_overrun: "Projected Overrun",
      burn_day_prefix: "Day",
      mm_sync_btn: "Mobile Money Sync",
      mm_auto_tag: "Auto",
      mm_modal_title: "Mobile Money Auto-Sync",
      mm_modal_subtitle: "Automatically log M-Pesa, Tigo Pesa, Airtel Money, and AzamPesa payments",
      mm_tab_test: "Live Test / Paste SMS",
      mm_tab_setup: "Connect Real Phone",
      mm_presets_label: "Quick Presets:",
      mm_provider_label: "Mobile Money Provider",
      mm_sms_label: "Payment Confirmation SMS",
      mm_send_btn: "Send Payment Event",
      mm_refresh_sample: "New Sample Ref",
      mm_webhook_label: "Webhook Endpoint (POST)",
      mm_secret_label: "Webhook Secret Key",
      mm_payload_label: "Sample JSON Payload",
      mm_steps_heading: "3-Step Android SMS Forwarder Setup (MacroDroid / Tasker)",
      mm_privacy_title: "Authorized Personal Use Only:",
      mm_privacy_body: "Only connect your own personal mobile device to sync your own payment receipts. ReceiptLens only parses payment confirmation alerts and never reads personal chats.",
      mm_consent_checkbox: "I confirm I am connecting my own authorized device",
      mm_credentials_locked_hint: "Confirm device authorization above to reveal your personal webhook URL and secret key.",
      mm_copy_btn: "Copy",
      mm_copied_toast: "Copied to clipboard.",
      mm_synced_toast: "Mobile money payment synced!",
      paper_scan_badge: "Receipt Scan",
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
      nav_dashboard: "Dashibodi",
      nav_scan: "Changanua Risiti",
      nav_analytics: "Takwimu",
      nav_history: "Historia",
      nav_scan_cta: "+ Changanua Risiti",
      lang_label: "SW / EN",
      theme_light: "Mwanga",
      theme_dark: "Giza",
      demo_badge: "Majaribio",
      logout_btn: "Ondoka",
      login_title: "Karibu ReceiptLens",
      login_subtitle: "Ingia au fungua akaunti ili kusimamia risiti zako kwa umakini.",
      showcase_slide1_badge: "Kichanganuzi cha AI OCR",
      showcase_slide1_title: "Uchanganuzi wa Haraka wa Risiti na Kamera",
      showcase_slide1_sub: "Piga picha au pakia risiti yoyote ili kunasa bidhaa, ushuru na jumla moja kwa moja.",
      showcase_slide2_badge: "Sarafu ya Moja kwa Moja",
      showcase_slide2_title: "Ubadilishaji wa Sarafu kwa Wakati Halisi",
      showcase_slide2_sub: "Fuatilia matumizi kwa Shilingi ya Tanzania au badili kwenda viwango vya soko la dunia wakati wowote.",
      showcase_slide3_badge: "Pesa kwa Simu & Utabiri",
      showcase_slide3_title: "Pesa kwa Simu na Utabiri wa Bajeti",
      showcase_slide3_sub: "Sawazisha malipo ya simu moja kwa moja na utabiri matumizi yako ya mwisho wa mwezi.",
      email_label: "Barua Pepe",
      email_placeholder: "jina@mfano.com",
      password_label: "Nenosiri",
      password_placeholder: "Weka nenosiri lako",
      login_btn: "Ingia",
      auth_continue_btn: "Endelea",
      signup_title: "Fungua akaunti yako",
      signup_subtitle: "Jisajili ili kuanza kufuatilia risiti zako",
      no_account: "Huna akaunti?",
      create_account_link: "Fungua akaunti",
      have_account: "Tayari una akaunti?",
      signin_link: "Ingia",
      or_divider: "au",
      try_demo_btn: "Continue as Demo Explorer",
      otp_received_msg: "Umepokea namba ya uthibitisho ya tarakimu 6 kwenye barua pepe yako",
      otp_dev_title: "Hali ya Majaribio (Offline):",
      otp_dev_hint: "SMTP haijasanidiwa. Angalia console ya Flask kwa [DEV OTP] Code.",
      otp_verify_continue_btn: "Hakiki na Uendelee",
      otp_change_email: "Rudi",
      otp_resend_btn: "Tuma Tena",
      otp_resend_in: "Tuma tena baada ya",
      otp_verified_badge: "✓ Imethibitishwa",
      otp_menu_btn: "Ingia / Badilisha Akaunti",
      otp_modal_title: "Karibu tena",
      otp_code_incomplete: "Tafadhali weka tarakimu zote 6 za namba ya uthibitisho.",
      otp_resent_msg: "Namba mpya ya tarakimu 6 imetumwa kwenye barua pepe yako.",
      forgot_password_link: "Umesahau nenosiri?",
      reset_title: "Weka upya nenosiri lako",
      reset_subtitle_step1: "Weka barua pepe yako kupokea namba ya tarakimu 6",
      reset_subtitle_step2: "Weka namba kutoka barua pepe na chagua nenosiri jipya",
      reset_send_btn: "Tuma Namba ya Kuweka Upya",
      reset_code_sent_to: "Weka namba ya tarakimu 6 iliyotumwa kwenda",
      reset_dev_hint: "SMTP haijasanidiwa. Angalia console ya Flask kwa [DEV RESET OTP] Code.",
      reset_new_password_label: "Nenosiri Jipya",
      reset_submit_btn: "Sasisha Nenosiri na Uingie",
      back_to_login_link: "Rudi Kwenye Kuingia",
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
      scan_camera_btn: "Piga Picha Risiti",
      upload_image_btn: "Pakia Picha",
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
      burn_title: "Matumizi ya Bajeti + Utabiri wa Mwisho wa Mwezi",
      burn_subtitle: "Jumla ya matumizi ya kila siku dhidi ya makadirio ya mwisho wa mwezi",
      budget_goal_label: "Bajeti ya Mwezi",
      burn_spent_label: "Matumizi Hadi Sasa",
      burn_daily_avg_label: "Wastani kwa Siku",
      burn_projected_label: "Makadirio Mwisho wa Mwezi",
      burn_actual_line: "Matumizi Halisi",
      burn_forecast_line: "Makadirio ya Mwisho wa Mwezi",
      burn_ceiling_line: "Kikomo cha Bajeti",
      burn_on_track: "Ndani ya Bajeti",
      burn_overrun: "Inavuka Bajeti",
      burn_day_prefix: "Siku",
      mm_sync_btn: "Usawazishaji wa Simu",
      mm_auto_tag: "Moja kwa moja",
      mm_modal_title: "Usawazishaji wa Pesa kwa Simu",
      mm_modal_subtitle: "Rekodi malipo ya M-Pesa, Tigo Pesa, Airtel Money, na AzamPesa moja kwa moja",
      mm_tab_test: "Jaribu Moja kwa Moja / Bandika SMS",
      mm_tab_setup: "Unganisha Simu Halisi",
      mm_presets_label: "Mifano ya Haraka:",
      mm_provider_label: "Mtandao wa Malipo",
      mm_sms_label: "Ujumbe wa Uthibitisho (SMS)",
      mm_send_btn: "Tuma Tukio la Malipo",
      mm_refresh_sample: "Namba Mpya ya Mfano",
      mm_webhook_label: "Anwani ya Webhook (POST)",
      mm_secret_label: "Ufunguo wa Siri wa Webhook",
      mm_payload_label: "Mfano wa JSON Payload",
      mm_steps_heading: "Hatua 3 za Kuunganisha Simu ya Android (MacroDroid / Tasker)",
      mm_privacy_title: "Matumizi Binafsi Yaliyoidhinishwa Pekee:",
      mm_privacy_body: "Unganisha simu yako binafsi pekee ili kusawazisha risiti zako za malipo. ReceiptLens inasoma ujumbe wa uthibitisho wa malipo pekee na kamwe haisomi mazungumzo yako binafsi.",
      mm_consent_checkbox: "Nathibitisha kuwa ninaunganisha kifaa changu binafsi kilichoidhinishwa",
      mm_credentials_locked_hint: "Thibitisha idhini ya kifaa hapo juu ili kuona anwani yako ya webhook na ufunguo wa siri.",
      mm_copy_btn: "Nakili",
      mm_copied_toast: "Imenakiliwa.",
      mm_synced_toast: "Malipo ya simu yamehifadhiwa!",
      paper_scan_badge: "Picha ya Risiti",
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
  let monthlyBudgetTZS = loadBudgetForUser(activeUserId);
  let chartInstance = null;
  let budgetChartInstance = null;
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
      themeBtn.title = currentTheme === "dark" ? "Switch to Light Mode" : "Toggle Dark Mode";
    }

    if (lastStats) {
      renderCategoryChart(lastStats.category_breakdown || {});
      renderBudgetBurnChart();
    }
    document.dispatchEvent(new CustomEvent("receiptlens:langchange"));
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
      renderBudgetBurnChart();
    }
    document.dispatchEvent(new CustomEvent("receiptlens:langchange"));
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
    syncBudgetInputDisplay();

    if (lastStats) {
      renderStats(lastStats);
    } else {
      renderBudgetBurnChart();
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
     Reusable 6-Box OTP Digit Input Controller
     ======================================================================== */
  function createOtpBoxesController(boxesWrap, onEnterReady, focusAfterPasteEl) {
    const digitInputs = boxesWrap ? Array.from(boxesWrap.querySelectorAll(".otp-digit-input")) : [];

    function getValue() {
      return digitInputs.map((inp) => (inp.value || "").replace(/\D/g, "")).join("");
    }

    function syncFilledClasses() {
      digitInputs.forEach((inp) => {
        inp.classList.toggle("filled", Boolean(inp.value));
      });
    }

    function clear(focusFirst = true) {
      digitInputs.forEach((inp) => {
        inp.value = "";
        inp.classList.remove("filled");
      });
      if (focusFirst && digitInputs[0]) {
        digitInputs[0].focus();
      }
    }

    function triggerShake() {
      if (!boxesWrap) return;
      boxesWrap.classList.remove("otp-shake");
      void boxesWrap.offsetWidth;
      boxesWrap.classList.add("otp-shake");
    }

    digitInputs.forEach((input, idx) => {
      input.addEventListener("input", (e) => {
        const rawDigits = (e.target.value || "").replace(/\D/g, "");
        if (!rawDigits) {
          input.value = "";
          syncFilledClasses();
          return;
        }
        if (rawDigits.length > 1) {
          const chars = rawDigits.slice(0, 6).split("");
          const start = rawDigits.length >= 6 ? 0 : idx;
          chars.forEach((ch, offset) => {
            if (digitInputs[start + offset]) {
              digitInputs[start + offset].value = ch;
            }
          });
          syncFilledClasses();
          const nextIdx = Math.min(start + chars.length, digitInputs.length - 1);
          digitInputs[nextIdx].focus();
          return;
        }
        input.value = rawDigits;
        syncFilledClasses();
        if (idx < digitInputs.length - 1) {
          digitInputs[idx + 1].focus();
          digitInputs[idx + 1].select();
        }
      });

      input.addEventListener("focus", () => {
        input.select();
      });

      input.addEventListener("keydown", (e) => {
        if (e.key === "Backspace") {
          if (input.value) {
            input.value = "";
            syncFilledClasses();
            e.preventDefault();
          } else if (idx > 0) {
            digitInputs[idx - 1].value = "";
            syncFilledClasses();
            digitInputs[idx - 1].focus();
            e.preventDefault();
          }
        } else if (e.key === "ArrowLeft" && idx > 0) {
          digitInputs[idx - 1].focus();
          e.preventDefault();
        } else if (e.key === "ArrowRight" && idx < digitInputs.length - 1) {
          digitInputs[idx + 1].focus();
          e.preventDefault();
        } else if (e.key === "Enter" && getValue().length === 6 && typeof onEnterReady === "function") {
          e.preventDefault();
          onEnterReady();
        }
      });

      input.addEventListener("paste", (e) => {
        e.preventDefault();
        const clipboard = (e.clipboardData || window.clipboardData)?.getData("text") || "";
        const digits = clipboard.replace(/\D/g, "").slice(0, 6);
        if (!digits) return;
        const start = digits.length >= 6 ? 0 : idx;
        digits.split("").forEach((ch, offset) => {
          if (digitInputs[start + offset]) {
            digitInputs[start + offset].value = ch;
          }
        });
        syncFilledClasses();
        const focusIdx = start + digits.length;
        if (focusIdx < digitInputs.length) {
          digitInputs[focusIdx].focus();
        } else if (focusAfterPasteEl) {
          focusAfterPasteEl.focus();
        }
      });
    });

    return { getValue, clear, triggerShake };
  }

  /* ========================================================================
     Auth Pages & Classic Log In / Create Account / Reset Password + 6-Box OTP
     ======================================================================== */
  function initOtpAuthWidget(widgetEl) {
    if (!widgetEl) return;

    const headingEl = widgetEl.querySelector("[data-auth-heading]");
    const subtitleEl = widgetEl.querySelector("[data-auth-subtitle]");
    const loginForm = widgetEl.querySelector("[data-otp-login-form]");
    const verifyForm = widgetEl.querySelector("[data-otp-verify-form]");
    const resetRequestForm = widgetEl.querySelector("[data-reset-request-form]");
    const resetConfirmForm = widgetEl.querySelector("[data-reset-confirm-form]");
    const dividerEl = widgetEl.querySelector("[data-auth-divider]");
    const demoBtnEl = widgetEl.querySelector("[data-demo-explorer-btn]");
    const switchFooter = widgetEl.querySelector("[data-auth-switch-footer]");
    const switchPromptEl = widgetEl.querySelector("[data-auth-switch-prompt]");
    const switchBtn = widgetEl.querySelector("[data-auth-switch-btn]");
    const resetFooter = widgetEl.querySelector("[data-reset-footer]");
    const resetBackBtn = widgetEl.querySelector("[data-reset-back-btn]");
    const forgotBtn = widgetEl.querySelector("[data-forgot-password-btn]");
    const errorBox = widgetEl.querySelector("[data-otp-error]");
    const successBox = widgetEl.querySelector("[data-otp-success]");
    const devBanner = widgetEl.querySelector("[data-otp-dev-banner]");
    const targetEmailEl = widgetEl.querySelector("[data-otp-target-email]");
    const boxesWrap = widgetEl.querySelector("[data-otp-boxes]");
    const continueBtn = widgetEl.querySelector("[data-otp-continue-btn]");
    const verifyBtn = widgetEl.querySelector("[data-otp-verify-btn]");
    const resendBtn = widgetEl.querySelector("[data-otp-resend-btn]");
    const changeBtn = widgetEl.querySelector("[data-otp-change-btn]");
    const emailInput = widgetEl.querySelector("[data-otp-email]");
    const passwordInput = widgetEl.querySelector("[data-otp-password]");

    // Forgot Password elements
    const resetEmailInput = widgetEl.querySelector("[data-reset-email]");
    const resetSendBtn = widgetEl.querySelector("[data-reset-send-btn]");
    const resetTargetEmailEl = widgetEl.querySelector("[data-reset-target-email]");
    const resetDevBanner = widgetEl.querySelector("[data-reset-dev-banner]");
    const resetBoxesWrap = widgetEl.querySelector("[data-reset-boxes]");
    const resetNewPasswordInput = widgetEl.querySelector("[data-reset-new-password]");
    const resetSubmitBtn = widgetEl.querySelector("[data-reset-submit-btn]");
    const resetChangeBtn = widgetEl.querySelector("[data-reset-change-btn]");
    const resetResendBtn = widgetEl.querySelector("[data-reset-resend-btn]");

    let authMode = widgetEl.getAttribute("data-auth-initial-mode") === "register" ? "register" : "login";
    let screenState = "auth"; // "auth" | "verify" | "reset_step1" | "reset_step2"
    let pendingEmail = "";
    let pendingPassword = "";
    let resetEmail = "";
    let resendTimerId = null;
    let resendSecondsLeft = 0;
    let resetTimerId = null;
    let resetSecondsLeft = 0;

    function clearMessages() {
      if (errorBox) {
        errorBox.textContent = "";
        errorBox.classList.add("hidden");
      }
      if (successBox) {
        successBox.textContent = "";
        successBox.classList.add("hidden");
      }
    }

    function showError(msg) {
      if (successBox) successBox.classList.add("hidden");
      if (!errorBox) return;
      errorBox.textContent = msg;
      errorBox.classList.remove("hidden");
    }

    function showSuccess(msg) {
      if (!successBox) return;
      successBox.textContent = msg;
      successBox.classList.remove("hidden");
    }

    function applyAuthMode(mode) {
      authMode = mode === "register" ? "register" : "login";
      const isRegister = authMode === "register";

      if (headingEl) {
        headingEl.textContent = isRegister ? t("signup_title") : t("login_title");
      }
      if (subtitleEl) {
        subtitleEl.textContent = isRegister ? t("signup_subtitle") : t("login_subtitle");
      }
      if (continueBtn) {
        continueBtn.textContent = isRegister ? t("auth_continue_btn") : t("login_btn");
      }
      if (forgotBtn) {
        forgotBtn.classList.toggle("hidden", isRegister);
      }
      if (passwordInput) {
        passwordInput.setAttribute("autocomplete", isRegister ? "new-password" : "current-password");
        passwordInput.setAttribute(
          "placeholder",
          isRegister ? t("signup_password_placeholder") : t("password_placeholder")
        );
      }
      if (switchPromptEl) {
        switchPromptEl.textContent = isRegister ? t("have_account") : t("no_account");
      }
      if (switchBtn) {
        switchBtn.textContent = isRegister ? t("signin_link") : t("create_account_link");
      }
    }

    function stopResendTimer() {
      if (resendTimerId !== null) {
        clearInterval(resendTimerId);
        resendTimerId = null;
      }
    }

    function updateResendLabel() {
      if (!resendBtn) return;
      if (resendSecondsLeft > 0) {
        resendBtn.disabled = true;
        resendBtn.textContent = `${t("otp_resend_in")} ${resendSecondsLeft}s`;
      } else {
        resendBtn.disabled = false;
        resendBtn.textContent = t("otp_resend_btn");
      }
    }

    function startResendTimer(seconds = 60) {
      stopResendTimer();
      resendSecondsLeft = Math.max(0, Number(seconds) || 60);
      updateResendLabel();
      resendTimerId = setInterval(() => {
        resendSecondsLeft -= 1;
        if (resendSecondsLeft <= 0) {
          resendSecondsLeft = 0;
          stopResendTimer();
        }
        updateResendLabel();
      }, 1000);
    }

    function stopResetTimer() {
      if (resetTimerId !== null) {
        clearInterval(resetTimerId);
        resetTimerId = null;
      }
    }

    function updateResetResendLabel() {
      if (!resetResendBtn) return;
      if (resetSecondsLeft > 0) {
        resetResendBtn.disabled = true;
        resetResendBtn.textContent = `${t("otp_resend_in")} ${resetSecondsLeft}s`;
      } else {
        resetResendBtn.disabled = false;
        resetResendBtn.textContent = t("otp_resend_btn");
      }
    }

    function startResetTimer(seconds = 60) {
      stopResetTimer();
      resetSecondsLeft = Math.max(0, Number(seconds) || 60);
      updateResetResendLabel();
      resetTimerId = setInterval(() => {
        resetSecondsLeft -= 1;
        if (resetSecondsLeft <= 0) {
          resetSecondsLeft = 0;
          stopResetTimer();
        }
        updateResetResendLabel();
      }, 1000);
    }

    const verifyOtpBoxes = createOtpBoxesController(
      boxesWrap,
      () => verifyForm && verifyForm.requestSubmit(),
      verifyBtn
    );
    const resetOtpBoxes = createOtpBoxesController(
      resetBoxesWrap,
      () => resetConfirmForm && resetConfirmForm.requestSubmit(),
      resetNewPasswordInput || resetSubmitBtn
    );

    function setDevBannerText(bannerEl, defaultKey, customNotice) {
      if (!bannerEl) return;
      const hintSpan = bannerEl.querySelector("span");
      if (hintSpan) {
        hintSpan.textContent = customNotice || t(defaultKey);
      }
    }

    function showVerifyStep(email, devMode, cooldownSeconds = 60, devNotice = "") {
      screenState = "verify";
      pendingEmail = email;
      stopResetTimer();
      if (targetEmailEl) targetEmailEl.textContent = email;
      if (loginForm) loginForm.classList.add("hidden");
      if (resetRequestForm) resetRequestForm.classList.add("hidden");
      if (resetConfirmForm) resetConfirmForm.classList.add("hidden");
      if (switchFooter) switchFooter.classList.add("hidden");
      if (resetFooter) resetFooter.classList.add("hidden");
      if (dividerEl) dividerEl.classList.remove("hidden");
      if (demoBtnEl) demoBtnEl.classList.remove("hidden");
      if (verifyForm) verifyForm.classList.remove("hidden");
      if (devBanner) {
        setDevBannerText(devBanner, "otp_dev_hint", devNotice);
        devBanner.classList.toggle("hidden", !devMode);
      }
      verifyOtpBoxes.clear(true);
      startResendTimer(cooldownSeconds);
    }

    function showAuthFormStep(targetMode = authMode) {
      screenState = "auth";
      stopResendTimer();
      stopResetTimer();
      clearMessages();
      pendingPassword = "";
      if (verifyForm) verifyForm.classList.add("hidden");
      if (devBanner) devBanner.classList.add("hidden");
      if (resetRequestForm) resetRequestForm.classList.add("hidden");
      if (resetConfirmForm) resetConfirmForm.classList.add("hidden");
      if (resetDevBanner) resetDevBanner.classList.add("hidden");
      if (resetFooter) resetFooter.classList.add("hidden");
      if (loginForm) loginForm.classList.remove("hidden");
      if (dividerEl) dividerEl.classList.remove("hidden");
      if (demoBtnEl) demoBtnEl.classList.remove("hidden");
      if (switchFooter) switchFooter.classList.remove("hidden");
      applyAuthMode(targetMode);
      if (emailInput) emailInput.focus();
    }

    function showResetStep1(prefillEmail = "") {
      screenState = "reset_step1";
      stopResendTimer();
      stopResetTimer();
      clearMessages();
      if (headingEl) headingEl.textContent = t("reset_title");
      if (subtitleEl) subtitleEl.textContent = t("reset_subtitle_step1");
      if (loginForm) loginForm.classList.add("hidden");
      if (verifyForm) verifyForm.classList.add("hidden");
      if (resetConfirmForm) resetConfirmForm.classList.add("hidden");
      if (dividerEl) dividerEl.classList.add("hidden");
      if (demoBtnEl) demoBtnEl.classList.add("hidden");
      if (switchFooter) switchFooter.classList.add("hidden");
      if (resetRequestForm) resetRequestForm.classList.remove("hidden");
      if (resetFooter) resetFooter.classList.remove("hidden");
      if (resetEmailInput) {
        if (prefillEmail) resetEmailInput.value = prefillEmail;
        resetEmailInput.focus();
      }
    }

    function showResetStep2(email, devMode, cooldownSeconds = 60, statusMessage = "", devNotice = "") {
      screenState = "reset_step2";
      resetEmail = email;
      if (headingEl) headingEl.textContent = t("reset_title");
      if (subtitleEl) subtitleEl.textContent = t("reset_subtitle_step2");
      if (resetTargetEmailEl) resetTargetEmailEl.textContent = email;
      if (loginForm) loginForm.classList.add("hidden");
      if (verifyForm) verifyForm.classList.add("hidden");
      if (resetRequestForm) resetRequestForm.classList.add("hidden");
      if (dividerEl) dividerEl.classList.add("hidden");
      if (demoBtnEl) demoBtnEl.classList.add("hidden");
      if (switchFooter) switchFooter.classList.add("hidden");
      if (resetConfirmForm) resetConfirmForm.classList.remove("hidden");
      if (resetFooter) resetFooter.classList.remove("hidden");
      if (resetDevBanner) {
        setDevBannerText(resetDevBanner, "reset_dev_hint", devNotice);
        resetDevBanner.classList.toggle("hidden", !devMode);
      }
      if (resetNewPasswordInput) resetNewPasswordInput.value = "";
      if (statusMessage) showSuccess(statusMessage);
      resetOtpBoxes.clear(true);
      startResetTimer(cooldownSeconds);
    }

    async function postJson(url, payload, fallbackError) {
      const response = await fetch(url, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(payload || {})
      });
      const contentType = response.headers.get("Content-Type") || "";
      let resData = null;
      if (contentType.includes("application/json")) {
        resData = await response.json();
      } else {
        const text = await response.text();
        throw new Error(`HTTP ${response.status}: ${text.slice(0, 120) || fallbackError}`);
      }
      return { ok: response.ok, httpStatus: response.status, data: resData };
    }

    async function submitAuth(endpoint, payload) {
      const result = await postJson(endpoint, payload, "Authentication failed.");
      const ok = result.ok;
      const httpStatus = result.httpStatus;
      const resData = result.data;
      if (!ok || !resData || !resData.success) {
        showError((resData && resData.error) || `Authentication failed (HTTP ${httpStatus}).`);
        return null;
      }
      return resData;
    }

    // Bottom link toggle between Log In mode and Create Account mode
    if (switchBtn) {
      switchBtn.addEventListener("click", () => {
        clearMessages();
        applyAuthMode(authMode === "login" ? "register" : "login");
        if (emailInput) emailInput.focus();
      });
    }

    // Forgot Password? trigger and Back to Log In link
    if (forgotBtn) {
      forgotBtn.addEventListener("click", () => {
        const currentEmail = emailInput ? emailInput.value.trim().toLowerCase() : "";
        showResetStep1(currentEmail);
      });
    }

    if (resetBackBtn) {
      resetBackBtn.addEventListener("click", () => showAuthFormStep("login"));
    }

    document.addEventListener("receiptlens:langchange", () => {
      if (screenState === "reset_step1") {
        if (headingEl) headingEl.textContent = t("reset_title");
        if (subtitleEl) subtitleEl.textContent = t("reset_subtitle_step1");
      } else if (screenState === "reset_step2") {
        if (headingEl) headingEl.textContent = t("reset_title");
        if (subtitleEl) subtitleEl.textContent = t("reset_subtitle_step2");
      } else {
        applyAuthMode(authMode);
      }
      updateResendLabel();
      updateResetResendLabel();
    });

    // Step 1: Log In or Create Account form submit
    if (loginForm) {
      loginForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        clearMessages();
        const email = emailInput ? emailInput.value.trim().toLowerCase() : "";
        const password = passwordInput ? passwordInput.value : "";

        if (!email) {
          showError("Please enter a valid email address.");
          return;
        }
        if (!password) {
          showError("Password is required.");
          return;
        }
        if (authMode === "register" && password.length < 6) {
          showError("Password must be at least 6 characters long.");
          return;
        }

        if (continueBtn) continueBtn.disabled = true;
        try {
          const endpoint = authMode === "register" ? "/api/auth/register" : "/api/auth/login";
          const payload =
            authMode === "register"
              ? { email, password, mode: "register" }
              : { email, password, mode: "login" };

          const resData = await submitAuth(endpoint, payload);
          if (!resData) return;

          const authStatus = resData.status;
          if (authStatus === "authenticated") {
            window.location.href = resData.redirect || "/";
            return;
          }
          if (authStatus === "otp_required") {
            pendingPassword = password;
            showVerifyStep(
              resData.email || email,
              Boolean(resData.dev_mode),
              resData.resend_cooldown_seconds || 60,
              resData.notice || ""
            );
          }
        } catch (err) {
          const isNetworkFailure = err instanceof TypeError;
          showError(isNetworkFailure ? t("network_auth_error") : err.message || t("network_auth_error"));
        } finally {
          if (continueBtn) continueBtn.disabled = false;
        }
      });
    }

    // Step 2: Verify 6-digit OTP form submit
    if (verifyForm) {
      verifyForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        clearMessages();
        const code = verifyOtpBoxes.getValue();
        if (code.length !== 6) {
          showError(t("otp_code_incomplete"));
          verifyOtpBoxes.triggerShake();
          return;
        }

        if (verifyBtn) verifyBtn.disabled = true;
        try {
          const result = await postJson(
            "/api/auth/verify-otp",
            { email: pendingEmail, code },
            "Verification failed."
          );
          const ok = result.ok;
          const httpStatus = result.httpStatus;
          const resData = result.data;
          if (!ok || !resData || !resData.success) {
            showError((resData && resData.error) || `Verification failed (HTTP ${httpStatus}).`);
            verifyOtpBoxes.triggerShake();
            if (resData && (resData.locked || resData.expired)) {
              verifyOtpBoxes.clear(true);
            }
            return;
          }
          stopResendTimer();
          window.location.href = resData.redirect || "/";
        } catch (err) {
          const isNetworkFailure = err instanceof TypeError;
          showError(isNetworkFailure ? t("network_auth_error") : err.message || t("network_auth_error"));
        } finally {
          if (verifyBtn) verifyBtn.disabled = false;
        }
      });
    }

    if (changeBtn) {
      changeBtn.addEventListener("click", () => showAuthFormStep(authMode));
    }

    if (resendBtn) {
      resendBtn.addEventListener("click", async () => {
        if (!pendingEmail || !pendingPassword || resendSecondsLeft > 0) return;
        clearMessages();
        resendBtn.disabled = true;
        try {
          const resData = await submitAuth("/api/auth/login", {
            email: pendingEmail,
            password: pendingPassword,
            mode: "login"
          });
          if (resData && resData.status === "otp_required") {
            verifyOtpBoxes.clear(true);
            if (devBanner) {
              setDevBannerText(devBanner, "otp_dev_hint", resData.notice || "");
              devBanner.classList.toggle("hidden", !resData.dev_mode);
            }
            showSuccess(resData.notice || t("otp_resent_msg"));
            startResendTimer(resData.resend_cooldown_seconds || 60);
          } else if (resData && resData.status === "authenticated") {
            window.location.href = resData.redirect || "/";
          } else {
            updateResendLabel();
          }
        } catch (err) {
          const isNetworkFailure = err instanceof TypeError;
          showError(isNetworkFailure ? t("network_auth_error") : err.message || t("network_auth_error"));
          updateResendLabel();
        }
      });
    }

    // Reset Password Step 1: Request 6-digit reset code
    if (resetRequestForm) {
      resetRequestForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        clearMessages();
        const email = resetEmailInput ? resetEmailInput.value.trim().toLowerCase() : "";
        if (!email) {
          showError("Please enter a valid email address.");
          return;
        }

        if (resetSendBtn) resetSendBtn.disabled = true;
        try {
          const resData = await submitAuth("/api/auth/forgot-password", { email });
          if (resData) {
            showResetStep2(
              resData.email || email,
              Boolean(resData.dev_mode),
              resData.resend_cooldown_seconds || 60,
              resData.message || "",
              resData.notice || ""
            );
          }
        } catch (err) {
          const isNetworkFailure = err instanceof TypeError;
          showError(isNetworkFailure ? t("network_auth_error") : err.message || t("network_auth_error"));
        } finally {
          if (resetSendBtn) resetSendBtn.disabled = false;
        }
      });
    }

    // Reset Password Step 2: Verify 6-digit code & update password
    if (resetConfirmForm) {
      resetConfirmForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        clearMessages();
        const code = resetOtpBoxes.getValue();
        const newPassword = resetNewPasswordInput ? resetNewPasswordInput.value : "";

        if (code.length !== 6) {
          showError(t("otp_code_incomplete"));
          resetOtpBoxes.triggerShake();
          return;
        }
        if (newPassword.length < 6) {
          showError("New password must be at least 6 characters long.");
          return;
        }

        if (resetSubmitBtn) resetSubmitBtn.disabled = true;
        try {
          const result = await postJson(
            "/api/auth/reset-password",
            { email: resetEmail, code, new_password: newPassword },
            "Password reset failed."
          );
          const ok = result.ok;
          const httpStatus = result.httpStatus;
          const resData = result.data;
          if (!ok || !resData || !resData.success) {
            showError((resData && resData.error) || `Password reset failed (HTTP ${httpStatus}).`);
            resetOtpBoxes.triggerShake();
            if (resData && (resData.locked || resData.expired)) {
              resetOtpBoxes.clear(true);
            }
            return;
          }
          stopResetTimer();
          window.location.href = resData.redirect || "/";
        } catch (err) {
          const isNetworkFailure = err instanceof TypeError;
          showError(isNetworkFailure ? t("network_auth_error") : err.message || t("network_auth_error"));
        } finally {
          if (resetSubmitBtn) resetSubmitBtn.disabled = false;
        }
      });
    }

    if (resetChangeBtn) {
      resetChangeBtn.addEventListener("click", () => showResetStep1(resetEmail));
    }

    if (resetResendBtn) {
      resetResendBtn.addEventListener("click", async () => {
        if (!resetEmail || resetSecondsLeft > 0) return;
        clearMessages();
        resetResendBtn.disabled = true;
        try {
          const resData = await submitAuth("/api/auth/forgot-password", { email: resetEmail });
          if (resData) {
            resetOtpBoxes.clear(true);
            if (resetDevBanner) {
              setDevBannerText(resetDevBanner, "reset_dev_hint", resData.notice || "");
              resetDevBanner.classList.toggle("hidden", !resData.dev_mode);
            }
            showSuccess(resData.message || t("otp_resent_msg"));
            startResetTimer(resData.resend_cooldown_seconds || 60);
          } else {
            updateResetResendLabel();
          }
        } catch (err) {
          const isNetworkFailure = err instanceof TypeError;
          showError(isNetworkFailure ? t("network_auth_error") : err.message || t("network_auth_error"));
          updateResetResendLabel();
        }
      });
    }

    applyAuthMode(authMode);
  }

  function initAuthPages() {
    document.querySelectorAll("[data-otp-widget]").forEach((widgetEl) => {
      initOtpAuthWidget(widgetEl);
    });

    // Wire all 1-click "Continue as Demo Explorer" buttons
    document.querySelectorAll("[data-demo-explorer-btn], #demo-login-btn").forEach((demoBtn) => {
      if (demoBtn.dataset.demoWired === "true") return;
      demoBtn.dataset.demoWired = "true";
      demoBtn.addEventListener("click", async () => {
        demoBtn.disabled = true;
        const container = demoBtn.closest("[data-otp-widget]") || document;
        const errorBox = container.querySelector("[data-otp-error]") || document.getElementById("auth-error");
        if (errorBox) errorBox.classList.add("hidden");
        try {
          const res = await fetch("/auth/demo", {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({})
          });
          const data = await res.json();
          if (res.ok && data && data.success) {
            window.location.href = data.redirect || "/";
            return;
          }
          if (errorBox) {
            errorBox.textContent = (data && data.error) || "Demo login failed.";
            errorBox.classList.remove("hidden");
          }
          demoBtn.disabled = false;
        } catch (err) {
          if (errorBox) {
            errorBox.textContent = err instanceof TypeError ? t("network_demo_error") : err.message || t("network_demo_error");
            errorBox.classList.remove("hidden");
          }
          demoBtn.disabled = false;
        }
      });
    });

    // Wire Dashboard Email OTP Verification / Account Switch Modal
    const otpModal = document.getElementById("otp-auth-modal");
    const openOtpModalBtn = document.getElementById("open-otp-modal-btn");
    const closeOtpModalBtn = document.getElementById("close-otp-modal-btn");
    const userDropdown = document.getElementById("user-dropdown-menu");
    const userMenuBtn = document.getElementById("user-menu-btn");

    if (otpModal) {
      const openOtpModal = () => {
        if (userDropdown) userDropdown.classList.add("hidden");
        if (userMenuBtn) userMenuBtn.setAttribute("aria-expanded", "false");
        otpModal.classList.remove("hidden");
      };
      const closeOtpModal = () => {
        otpModal.classList.add("hidden");
      };

      if (openOtpModalBtn) openOtpModalBtn.addEventListener("click", openOtpModal);
      if (closeOtpModalBtn) closeOtpModalBtn.addEventListener("click", closeOtpModal);
      otpModal.addEventListener("click", (e) => {
        if (e.target === otpModal) closeOtpModal();
      });
      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && !otpModal.classList.contains("hidden")) closeOtpModal();
      });

      if (document.body.dataset.userVerified === "false") {
        openOtpModal();
      }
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
    const colors = entries.map(([cat], idx) => getCategoryColor(cat, idx));

    if (legendEl) {
      legendEl.innerHTML = entries
        .map(
          ([cat, val], idx) =>
            `<span class="legend-pill"><span class="legend-dot" style="background-color:${colors[idx]};"></span>${escapeHtml(
              translateCategory(cat)
            )}: ${formatMoney(val)}</span>`
        )
        .join("");
    }

    if (typeof window.Chart !== "undefined") {
      if (chartInstance) {
        chartInstance.destroy();
      }
      const isDark = currentTheme === "dark";
      const textColor = isDark ? "#BDDDFC" : "#384959";

      chartInstance = new window.Chart(canvas.getContext("2d"), {
        type: "doughnut",
        data: {
          labels: labels.length ? labels : [t("cat_other")],
          datasets: [
            {
              data: values.length ? values : [1],
              backgroundColor: colors.length ? colors : ["#6A89A7"],
              borderColor: "#ffffff",
              borderWidth: 2,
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
      ctx.fillStyle = colors[idx] || "#6A89A7";
      ctx.fill();
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2;
      ctx.stroke();
      startAngle += slice;
    });

    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.58, 0, Math.PI * 2);
    ctx.fillStyle = currentTheme === "dark" ? "#384959" : "#ffffff";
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
    renderBudgetBurnChart();
  }

  function syncBudgetInputDisplay() {
    const budgetInput = document.getElementById("monthly-budget-input");
    const prefixEl = document.getElementById("monthly-budget-symbol");
    const meta = getCurrencyMeta(currentCurrency);
    if (prefixEl) prefixEl.textContent = meta.symbol;
    if (budgetInput && document.activeElement !== budgetInput) {
      const converted = convertFromTZS(monthlyBudgetTZS, currentCurrency);
      budgetInput.step = meta.decimals === 0 ? "1" : "0.01";
      budgetInput.value = meta.decimals === 0 ? String(Math.round(converted)) : converted.toFixed(2);
    }
  }

  function buildDailySpendSeries() {
    const now = new Date();
    const year = now.getFullYear();
    const monthIndex = now.getMonth();
    const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
    const currentDay = Math.min(Math.max(1, now.getDate()), daysInMonth);
    const currentMonthPrefix = `${year}-${String(monthIndex + 1).padStart(2, "0")}`;

    const dailyMap = {};
    if (lastStats && lastStats.current_month_daily_spend) {
      Object.entries(lastStats.current_month_daily_spend).forEach(([d, val]) => {
        const dayNum = parseInt(d, 10);
        if (dayNum >= 1 && dayNum <= daysInMonth) {
          dailyMap[dayNum] = Number(val || 0);
        }
      });
    } else {
      currentReceipts.forEach((r) => {
        if ((r.receipt_date || "").startsWith(currentMonthPrefix)) {
          const dayNum = parseInt((r.receipt_date || "").split("-")[2], 10);
          if (dayNum >= 1 && dayNum <= daysInMonth) {
            dailyMap[dayNum] = (dailyMap[dayNum] || 0) + Number(r.total || 0);
          }
        }
      });
    }

    const labels = [];
    const actualTZS = [];
    let runningTZS = 0;
    for (let day = 1; day <= daysInMonth; day++) {
      labels.push(`${t("burn_day_prefix")} ${day}`);
      if (day <= currentDay) {
        runningTZS += dailyMap[day] || 0;
        actualTZS.push(runningTZS);
      } else {
        actualTZS.push(null);
      }
    }

    const spentSoFarTZS = runningTZS;
    const dailyAvgTZS = spentSoFarTZS / currentDay;
    const projectedTZS = [];
    for (let day = 1; day <= daysInMonth; day++) {
      if (day < currentDay) {
        projectedTZS.push(null);
      } else if (day === currentDay) {
        projectedTZS.push(spentSoFarTZS);
      } else {
        projectedTZS.push(spentSoFarTZS + dailyAvgTZS * (day - currentDay));
      }
    }

    const projectedEndTZS = spentSoFarTZS + dailyAvgTZS * (daysInMonth - currentDay);
    const budgetSeriesTZS = Array.from({ length: daysInMonth }, () => monthlyBudgetTZS);

    let crossingDay = null;
    if (monthlyBudgetTZS > 0) {
      for (let idx = 0; idx < daysInMonth; idx++) {
        const val = actualTZS[idx] !== null ? actualTZS[idx] : projectedTZS[idx];
        if (val !== null && val > monthlyBudgetTZS) {
          crossingDay = idx + 1;
          break;
        }
      }
    }

    return {
      daysInMonth,
      currentDay,
      labels,
      actualTZS,
      projectedTZS,
      budgetSeriesTZS,
      spentSoFarTZS,
      dailyAvgTZS,
      projectedEndTZS,
      crossingDay
    };
  }

  function renderBudgetBurnChart() {
    const canvas = document.getElementById("budget-burn-chart");
    if (!canvas) return;

    const model = buildDailySpendSeries();
    const meta = getCurrencyMeta(currentCurrency);
    const toDisplay = (tzs) => (tzs === null ? null : Number(convertFromTZS(tzs, currentCurrency).toFixed(meta.decimals)));

    const actualData = model.actualTZS.map(toDisplay);
    const forecastData = model.projectedTZS.map(toDisplay);
    const budgetData = model.budgetSeriesTZS.map(toDisplay);

    const spentEl = document.getElementById("burn-spent-so-far");
    const avgEl = document.getElementById("burn-daily-avg");
    const projEl = document.getElementById("burn-projected-end");
    if (spentEl) spentEl.textContent = formatMoney(model.spentSoFarTZS);
    if (avgEl) avgEl.textContent = formatMoney(model.dailyAvgTZS);
    if (projEl) projEl.textContent = formatMoney(model.projectedEndTZS);

    const pillEl = document.getElementById("budget-status-pill");
    if (pillEl) {
      const isOverrun = monthlyBudgetTZS > 0 && model.projectedEndTZS > monthlyBudgetTZS;
      pillEl.classList.toggle("status-overrun", isOverrun);
      pillEl.classList.toggle("status-on-track", !isOverrun);
      if (isOverrun) {
        const estText = formatMoney(model.projectedEndTZS);
        const dayHint = model.crossingDay ? ` • ${t("burn_day_prefix")} ${model.crossingDay}` : "";
        pillEl.textContent = `${t("burn_overrun")} (${estText}${dayHint})`;
      } else {
        pillEl.textContent = `${t("burn_on_track")} • ${formatMoney(model.projectedEndTZS)}`;
      }
    }

    if (typeof window.Chart !== "undefined") {
      if (budgetChartInstance) {
        budgetChartInstance.destroy();
      }

      const isDark = currentTheme === "dark";
      const tickColor = isDark ? "#BDDDFC" : "#6A89A7";
      const gridColor = isDark ? "rgba(189, 221, 252, 0.14)" : "rgba(106, 137, 167, 0.14)";
      const ceilingColor = "#6A89A7";
      const forecastColor = isDark ? "#BDDDFC" : "#384959";

      budgetChartInstance = new window.Chart(canvas.getContext("2d"), {
        type: "line",
        data: {
          labels: model.labels,
          datasets: [
            {
              label: t("burn_actual_line"),
              data: actualData,
              borderColor: "#88BDF2",
              backgroundColor: isDark ? "rgba(136, 189, 242, 0.22)" : "rgba(189, 221, 252, 0.38)",
              pointBackgroundColor: isDark ? "#BDDDFC" : "#384959",
              pointBorderColor: "#88BDF2",
              borderWidth: 2.5,
              pointRadius: 2.5,
              pointHoverRadius: 5,
              fill: true,
              tension: 0.28,
              spanGaps: false
            },
            {
              label: t("burn_forecast_line"),
              data: forecastData,
              borderColor: forecastColor,
              backgroundColor: isDark ? "rgba(189, 221, 252, 0.10)" : "rgba(56, 73, 89, 0.08)",
              borderWidth: 2.25,
              borderDash: [6, 5],
              pointRadius: 0,
              pointHoverRadius: 4,
              fill: false,
              tension: 0.1,
              spanGaps: false
            },
            {
              label: t("burn_ceiling_line"),
              data: budgetData,
              borderColor: ceilingColor,
              borderWidth: 1.5,
              borderDash: [4, 4],
              pointRadius: 0,
              pointHoverRadius: 0,
              fill: false
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: {
            mode: "index",
            intersect: false
          },
          plugins: {
            legend: {
              position: "bottom",
              labels: {
                color: tickColor,
                usePointStyle: true,
                boxWidth: 8,
                font: { size: 11, weight: "600" }
              }
            },
            tooltip: {
              callbacks: {
                label: (ctx) =>
                  ctx.raw === null ? null : `${ctx.dataset.label}: ${formatConvertedAmount(ctx.raw)}`
              }
            }
          },
          scales: {
            x: {
              grid: { display: false },
              ticks: {
                color: tickColor,
                maxTicksLimit: 7,
                font: { size: 11 }
              }
            },
            y: {
              beginAtZero: true,
              grid: { color: gridColor },
              ticks: {
                color: tickColor,
                font: { size: 11 },
                callback: (val) => formatConvertedAmount(val)
              }
            }
          }
        }
      });
      return;
    }

    // Minimal Canvas 2D fallback if Chart.js is unreachable offline
    const ctx = canvas.getContext("2d");
    const w = (canvas.width = canvas.parentElement.clientWidth || 360);
    const h = (canvas.height = 240);
    ctx.clearRect(0, 0, w, h);
    const pad = 28;
    const allVals = [...actualData, ...forecastData, ...budgetData].filter((v) => v !== null);
    const maxVal = Math.max(1, ...allVals);
    const toX = (idx) => pad + (idx / Math.max(1, model.daysInMonth - 1)) * (w - pad * 2);
    const toY = (val) => h - pad - (val / maxVal) * (h - pad * 2);

    const drawSeries = (series, color, dashed) => {
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      if (dashed) ctx.setLineDash([5, 4]);
      ctx.beginPath();
      let started = false;
      series.forEach((v, i) => {
        if (v === null) return;
        const x = toX(i);
        const y = toY(v);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      });
      ctx.stroke();
      ctx.restore();
    };

    const isDarkFallback = currentTheme === "dark";
    drawSeries(budgetData, "#6A89A7", true);
    drawSeries(forecastData, isDarkFallback ? "#BDDDFC" : "#384959", true);
    drawSeries(actualData, "#88BDF2", false);
  }

  function getProviderBadgeHtml(receipt) {
    if (receipt.source === "Mobile Money" || receipt.provider) {
      const prov = receipt.provider || "M-Pesa";
      const lower = prov.toLowerCase();
      let cls = "provider-mpesa";
      if (lower.includes("tigo") || lower.includes("mixx")) cls = "provider-tigo";
      else if (lower.includes("airtel")) cls = "provider-airtel";
      else if (lower.includes("azam")) cls = "provider-azam";
      return `<span class="provider-badge ${cls}">${escapeHtml(prov)}</span>`;
    }
    return `<span class="provider-badge provider-scan">${escapeHtml(t("paper_scan_badge"))}</span>`;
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
          <div class="vendor-cell-top">
            <strong>${escapeHtml(r.vendor)}</strong>
            ${getProviderBadgeHtml(r)}
          </div>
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
    const cameraInput = document.getElementById("cameraInput");
    const uploadInput = document.getElementById("uploadInput");
    const scanCameraBtn = document.getElementById("scan-camera-btn");
    const uploadImageBtn = document.getElementById("upload-image-btn");
    const sampleBtn = document.getElementById("sample-receipt-btn");
    const verifyForm = document.getElementById("verify-form");
    const resetBtn = document.getElementById("reset-form-btn");
    const searchInput = document.getElementById("search-input");
    const filterSelect = document.getElementById("filter-category");
    const exportBtn = document.getElementById("export-csv-btn");
    const tbody = document.getElementById("receipts-tbody");

    if (!verifyForm) return;

    document.getElementById("verify-date").value = new Date().toISOString().slice(0, 10);

    function handleReceiptFileChange(event) {
      const target = event.target;
      if (target && target.files && target.files[0]) {
        scanReceiptFile(target.files[0]);
      }
      if (target) {
        target.value = "";
      }
    }

    if (scanCameraBtn && cameraInput) {
      scanCameraBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        cameraInput.click();
      });
    }

    if (uploadImageBtn && uploadInput) {
      uploadImageBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        uploadInput.click();
      });
    }

    if (sampleBtn) {
      sampleBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        generateAndScanSampleReceipt();
      });
    }

    if (dropzone) {
      dropzone.addEventListener("click", () => {
        if (uploadInput) uploadInput.click();
      });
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

    if (cameraInput) {
      cameraInput.addEventListener("change", handleReceiptFileChange);
    }

    if (uploadInput) {
      uploadInput.addEventListener("change", handleReceiptFileChange);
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
    syncBudgetInputDisplay();

    const budgetInput = document.getElementById("monthly-budget-input");
    if (budgetInput) {
      budgetInput.addEventListener("input", () => {
        const entered = parseFloat(budgetInput.value);
        if (!Number.isFinite(entered) || entered < 0) return;
        monthlyBudgetTZS = convertToTZS(entered, currentCurrency);
        localStorage.setItem(getBudgetStorageKey(activeUserId), String(Math.round(monthlyBudgetTZS * 100) / 100));
        renderBudgetBurnChart();
      });
    }

    // Floating capsule navigation active-tab & "+ Scan Receipt" CTA behavior
    const navLinks = Array.from(document.querySelectorAll(".nav-link[data-section]"));
    const navScanBtn = document.getElementById("nav-scan-btn");

    function setActiveNavTab(sectionId) {
      navLinks.forEach((link) => {
        link.classList.toggle("active", link.getAttribute("data-section") === sectionId);
      });
    }

    navLinks.forEach((link) => {
      link.addEventListener("click", () => {
        const targetId = link.getAttribute("data-section");
        if (targetId) setActiveNavTab(targetId);
      });
    });

    if (navScanBtn) {
      navScanBtn.addEventListener("click", () => {
        const scannerSection = document.getElementById("section-scanner");
        if (scannerSection) {
          scannerSection.scrollIntoView({ behavior: "smooth", block: "start" });
          setActiveNavTab("section-scanner");
        }
        if (dropzone) {
          dropzone.focus({ preventScroll: true });
        }
      });
    }

    if (typeof IntersectionObserver !== "undefined" && navLinks.length > 0) {
      const observer = new IntersectionObserver(
        (entries) => {
          const visible = entries
            .filter((entry) => entry.isIntersecting)
            .sort((a, b) => b.intersectionRatio - a.intersectionRatio);
          if (visible.length > 0) {
            setActiveNavTab(visible[0].target.id);
          }
        },
        { rootMargin: "-25% 0px -55% 0px", threshold: [0.15, 0.4] }
      );

      navLinks.forEach((link) => {
        const sec = document.getElementById(link.getAttribute("data-section"));
        if (sec) observer.observe(sec);
      });
    }
  }

  /* ========================================================================
     Bootstrap
     ======================================================================== */
  function syncAuthHeaderVisibility() {
    const isAuthenticated = Boolean(document.body && document.body.dataset.authenticated === "true");
    document.querySelectorAll("[data-auth-only]").forEach((el) => {
      el.classList.toggle("hidden", !isAuthenticated);
    });
    return isAuthenticated;
  }

  document.addEventListener("DOMContentLoaded", () => {
    const isAuthenticated = syncAuthHeaderVisibility();
    activeUserId = (document.body && document.body.dataset && document.body.dataset.userId) || "";
    const previousUserId = sessionStorage.getItem(ACTIVE_USER_SESSION_KEY) || "";
    localStorage.removeItem(LEGACY_BUDGET_KEY);
    if (activeUserId) {
      if (previousUserId && previousUserId !== activeUserId) {
        resetDashboardState(false);
      } else {
        monthlyBudgetTZS = loadBudgetForUser(activeUserId);
      }
      sessionStorage.setItem(ACTIVE_USER_SESSION_KEY, activeUserId);
    }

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

    if (isAuthenticated) {
      fetchLiveExchangeRates();
    }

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

    const userMenuBtn = document.getElementById("user-menu-btn");
    const userDropdown = document.getElementById("user-dropdown-menu");
    if (userMenuBtn && userDropdown) {
      userMenuBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const isOpen = !userDropdown.classList.contains("hidden");
        userDropdown.classList.toggle("hidden", isOpen);
        userMenuBtn.setAttribute("aria-expanded", String(!isOpen));
      });

      document.addEventListener("click", (e) => {
        if (!userDropdown.contains(e.target) && !userMenuBtn.contains(e.target)) {
          userDropdown.classList.add("hidden");
          userMenuBtn.setAttribute("aria-expanded", "false");
        }
      });

      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          userDropdown.classList.add("hidden");
          userMenuBtn.setAttribute("aria-expanded", "false");
        }
      });
    }

    document.querySelectorAll('a[href="/logout"]').forEach((logoutLink) => {
      logoutLink.addEventListener("click", () => {
        resetDashboardState(activeUserId === "demo");
        sessionStorage.removeItem(ACTIVE_USER_SESSION_KEY);
      });
    });

    initPasswordToggles();
    initAuthShowcaseCarousel();
    initAuthPages();
    initDashboard();
    initMobileMoneyModal();
  });

  function initAuthShowcaseCarousel() {
    const showcase = document.querySelector("[data-auth-showcase]");
    if (!showcase) return;

    const slides = Array.from(showcase.querySelectorAll(".showcase-slide"));
    const pills = Array.from(showcase.querySelectorAll(".showcase-pill-btn"));
    const controls = showcase.querySelector(".showcase-controls");
    if (!slides.length || !pills.length) return;

    const AUTO_ADVANCE_MS = 4000;
    let currentIndex = 0;
    let timerId = null;

    function setActiveSlide(index) {
      currentIndex = ((index % slides.length) + slides.length) % slides.length;
      slides.forEach((slide, idx) => {
        const isActive = idx === currentIndex;
        slide.classList.toggle("active", isActive);
        slide.setAttribute("aria-hidden", String(!isActive));
      });
      pills.forEach((pill, idx) => {
        const isActive = idx === currentIndex;
        pill.classList.remove("active");
        pill.setAttribute("aria-selected", String(isActive));
        if (isActive) {
          const fill = pill.querySelector(".showcase-pill-fill");
          if (fill) void fill.offsetWidth;
          pill.classList.add("active");
        }
      });
    }

    function restartTimer() {
      if (timerId !== null) {
        clearInterval(timerId);
      }
      timerId = setInterval(() => {
        setActiveSlide(currentIndex + 1);
      }, AUTO_ADVANCE_MS);
    }

    pills.forEach((pill) => {
      pill.addEventListener("click", () => {
        const target = Number(pill.getAttribute("data-slide-index"));
        if (Number.isNaN(target)) return;
        setActiveSlide(target);
        restartTimer();
      });
    });

    if (controls) {
      controls.addEventListener("keydown", (e) => {
        if (e.key === "ArrowRight") {
          e.preventDefault();
          setActiveSlide(currentIndex + 1);
          restartTimer();
        } else if (e.key === "ArrowLeft") {
          e.preventDefault();
          setActiveSlide(currentIndex - 1);
          restartTimer();
        }
      });
    }

    setActiveSlide(0);
    restartTimer();
  }

  function initPasswordToggles() {
    document.querySelectorAll("[data-password-toggle]").forEach((btn) => {
      if (btn.dataset.pwToggleWired === "true") return;
      btn.dataset.pwToggleWired = "true";
      btn.addEventListener("click", () => {
        const wrap = btn.closest(".password-input-wrap");
        const input = wrap ? wrap.querySelector("input") : null;
        if (!input) return;
        const isHidden = input.type === "password";
        input.type = isHidden ? "text" : "password";
        const eyeOpen = btn.querySelector(".icon-eye-open");
        const eyeOff = btn.querySelector(".icon-eye-off");
        if (eyeOpen) eyeOpen.classList.toggle("hidden", isHidden);
        if (eyeOff) eyeOff.classList.toggle("hidden", !isHidden);
        btn.setAttribute("aria-pressed", String(isHidden));
        btn.setAttribute("aria-label", isHidden ? "Hide password" : "Show password");
        btn.title = isHidden ? "Hide password" : "Show password";
      });
    });
  }

  function initMobileMoneyModal() {
    const openBtn = document.getElementById("open-mm-modal-btn");
    const closeBtn = document.getElementById("close-mm-modal-btn");
    const modal = document.getElementById("mm-modal");
    if (!openBtn || !modal) return;

    const tabBtns = Array.from(modal.querySelectorAll(".mm-tab-btn"));
    const testPanel = document.getElementById("mm-tab-test");
    const setupPanel = document.getElementById("mm-tab-setup");
    const presetBtns = Array.from(modal.querySelectorAll(".mm-preset-btn"));
    const providerSelect = document.getElementById("mm-provider-select");
    const smsInput = document.getElementById("mm-sms-input");
    const testForm = document.getElementById("mm-test-form");
    const newRefBtn = document.getElementById("mm-new-ref-btn");
    const resultBox = document.getElementById("mm-result-box");
    const webhookUrlEl = document.getElementById("mm-webhook-url");
    const secretKeyEl = document.getElementById("mm-secret-key");
    const sampleJsonEl = document.getElementById("mm-sample-json");
    const stepsEl = document.getElementById("mm-setup-steps");
    const copyUrlBtn = document.getElementById("mm-copy-url-btn");
    const copySecretBtn = document.getElementById("mm-copy-secret-btn");
    const copyJsonBtn = document.getElementById("mm-copy-json-btn");
    const consentCheckbox = document.getElementById("mm-device-consent");
    const credentialsLockedEl = document.getElementById("mm-credentials-locked");
    const credentialsSectionEl = document.getElementById("mm-credentials-section");

    const webhookInfo = {
      webhook_url: `${window.location.origin}/api/webhooks/mobile-money`,
      secret_key: "my_receiptlens_key",
      sample_payload: {
        provider: "M-Pesa",
        secret_key: "my_receiptlens_key",
        sms_text:
          "BL98X72K Confirmed. You have paid Tsh 15,000.00 to Java House Coffee on 11/12/2026 at 1:15 PM. New balance is Tsh 120,000.00."
      }
    };

    const syncConsentReveal = () => {
      const isConsented = Boolean(consentCheckbox && consentCheckbox.checked);
      if (credentialsSectionEl) {
        credentialsSectionEl.classList.toggle("hidden", !isConsented);
        credentialsSectionEl.setAttribute("aria-hidden", String(!isConsented));
      }
      if (credentialsLockedEl) {
        credentialsLockedEl.classList.toggle("hidden", isConsented);
      }
      if (isConsented) {
        if (webhookUrlEl) webhookUrlEl.textContent = webhookInfo.webhook_url;
        if (secretKeyEl) secretKeyEl.textContent = webhookInfo.secret_key;
        if (sampleJsonEl) {
          sampleJsonEl.textContent = JSON.stringify(webhookInfo.sample_payload, null, 2);
        }
      } else {
        if (webhookUrlEl) webhookUrlEl.textContent = "••••••••••••••••";
        if (secretKeyEl) secretKeyEl.textContent = "••••••••••••••••";
        if (sampleJsonEl) sampleJsonEl.textContent = "";
      }
    };

    const randomRef = (prefix) =>
      `${prefix}${Math.random().toString(36).substring(2, 8).toUpperCase()}`;

    const buildSampleSms = (provider) => {
      const today = new Date();
      const dd = String(today.getDate()).padStart(2, "0");
      const mm = String(today.getMonth() + 1).padStart(2, "0");
      const yyyy = today.getFullYear();
      const dateSlash = `${dd}/${mm}/${yyyy}`;

      if (provider === "Tigo Pesa") {
        const ref = randomRef("TP");
        return `Umefanikiwa kulipa TZS 25,000 kwa Lipa Namba 660192 - Naivas Supermarket tarehe ${dateSlash}. Ref: ${ref}. Salio jipya ni TZS 94,500.`;
      }
      if (provider === "Airtel Money") {
        const ref = randomRef("AM");
        return `Txn ID: ${ref} Confirmed. You have paid 18,500/= to Shell Station Westlands on ${dateSlash}. Fee: 500/=. New balance is 72,000/=.`;
      }
      if (provider === "AzamPesa") {
        const ref = randomRef("AZ");
        return `AzamPesa Confirmed. Ref: ${ref}. Paid Tsh 32,000 to City Power & Electric LUKU on ${dateSlash}. New balance is Tsh 68,000.`;
      }
      const ref = randomRef("BL");
      return `${ref} Confirmed. You have paid Tsh 15,000.00 to Lipa Namba 5543210 - Java House Coffee on ${dateSlash} at 1:15 PM. New M-Pesa balance is Tsh 120,000.00.`;
    };

    const setPreset = (provider) => {
      presetBtns.forEach((btn) =>
        btn.classList.toggle("active", btn.getAttribute("data-mm-preset") === provider)
      );
      if (providerSelect) providerSelect.value = provider;
      if (smsInput) smsInput.value = buildSampleSms(provider);
      if (resultBox) resultBox.classList.add("hidden");
    };

    const loadWebhookInfo = async () => {
      try {
        const res = await fetch("/api/webhooks/status");
        if (!res.ok) return;
        const data = await res.json();
        if (!data.success) return;
        if (data.webhook_url) webhookInfo.webhook_url = data.webhook_url;
        if (data.secret_key) webhookInfo.secret_key = data.secret_key;
        if (data.sample_payload) webhookInfo.sample_payload = data.sample_payload;
        if (stepsEl && Array.isArray(data.instructions)) {
          stepsEl.innerHTML = data.instructions
            .map((step) => `<li>${escapeHtml(step)}</li>`)
            .join("");
        }
        syncConsentReveal();
      } catch (_err) {
        // Keep static defaults if offline
      }
    };

    const openModal = () => {
      if (consentCheckbox) consentCheckbox.checked = false;
      syncConsentReveal();
      modal.classList.remove("hidden");
      loadWebhookInfo();
    };

    const closeModal = () => {
      modal.classList.add("hidden");
    };

    openBtn.addEventListener("click", openModal);
    if (closeBtn) closeBtn.addEventListener("click", closeModal);
    modal.addEventListener("click", (e) => {
      if (e.target === modal) closeModal();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !modal.classList.contains("hidden")) closeModal();
    });

    tabBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.getAttribute("data-mm-tab");
        tabBtns.forEach((b) => b.classList.toggle("active", b === btn));
        if (testPanel) testPanel.classList.toggle("hidden", target !== "test");
        if (setupPanel) setupPanel.classList.toggle("hidden", target !== "setup");
      });
    });

    presetBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        setPreset(btn.getAttribute("data-mm-preset") || "M-Pesa");
      });
    });

    if (providerSelect) {
      providerSelect.addEventListener("change", () => {
        setPreset(providerSelect.value);
      });
    }

    if (newRefBtn) {
      newRefBtn.addEventListener("click", () => {
        setPreset((providerSelect && providerSelect.value) || "M-Pesa");
      });
    }

    if (testForm) {
      testForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (resultBox) resultBox.classList.add("hidden");
        const sendBtn = document.getElementById("mm-send-btn");
        if (sendBtn) sendBtn.disabled = true;

        try {
          const res = await fetch("/api/webhooks/mobile-money", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              provider: providerSelect ? providerSelect.value : "M-Pesa",
              sms_text: smsInput ? smsInput.value.trim() : ""
            })
          });
          const data = await res.json();
          if (!res.ok || !data.success) {
            if (resultBox) {
              resultBox.className = res.status === 409 ? "alert alert-warning" : "alert alert-error";
              resultBox.textContent = data.error || "Could not process mobile money SMS.";
            }
            return;
          }

          if (resultBox) {
            resultBox.className = "alert alert-success";
            resultBox.textContent = `${data.receipt.provider}: ${data.receipt.vendor} • ${formatMoney(
              data.receipt.total
            )} (Ref: ${data.receipt.reference_id})`;
          }
          await loadReceipts();
          showToast(t("mm_synced_toast"));
        } catch (_err) {
          if (resultBox) {
            resultBox.className = "alert alert-error";
            resultBox.textContent = "Network error sending payment event.";
          }
        } finally {
          if (sendBtn) sendBtn.disabled = false;
        }
      });
    }

    const wireCopy = (btn, getText) => {
      if (!btn) return;
      btn.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(getText());
          showToast(t("mm_copied_toast"));
        } catch (_err) {
          // Fallback ignored if clipboard blocked
        }
      });
    };

    if (consentCheckbox) {
      consentCheckbox.addEventListener("change", syncConsentReveal);
    }

    wireCopy(copyUrlBtn, () => (webhookUrlEl ? webhookUrlEl.textContent : ""));
    wireCopy(copySecretBtn, () => (secretKeyEl ? secretKeyEl.textContent : ""));
    wireCopy(copyJsonBtn, () => (sampleJsonEl ? sampleJsonEl.textContent : ""));

    syncConsentReveal();
    setPreset("M-Pesa");
  }
})();

