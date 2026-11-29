const DB_NAME = "MyExpensesDB";
const DB_VERSION = 1;
const STORE_NAME = "expenses";
const SETTINGS_KEY = "myExpensesSettings";
const CUSTOM_CATS_KEY = "myExpensesCustomCategories";
const TEMPLATES_KEY = "myExpensesTemplates";

let db;
let expenses = [];
let activePeriod = "all";
let customRange = null;
let activeCurrency = "IQD";
let exchangeRate = 1500;
let toastTimer;
let lastDeletedExpenses = [];

const $ = (id) => document.getElementById(id);

const DEFAULT_CATEGORIES = {
    "عام": "🧾",
    "طعام ومشروبات": "🍔",
    "مواصلات": "🚕",
    "تسوق": "🛍️",
    "إلكترونيات": "🎧",
    "فواتير": "💡",
    "صحة": "💊",
    "ترفيه": "🎮",
    "منزل": "🏠",
    "أخرى": "📦"
};

const CHART_COLORS = [
    "#3d8bf7", "#3dd598", "#ffb84d", "#ff7a85", "#a78bfa",
    "#38bdf8", "#fb7185", "#34d399", "#f59e0b", "#818cf8"
];

const money = (value) =>
    `${Math.round(Number(value) || 0).toLocaleString("en-US")} د.ع`;

const moneyUsd = (iqdValue) => {
    const usd = (Number(iqdValue) || 0) / (exchangeRate || 1500);
    return `≈ $${usd.toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    })}`;
};

const localDateTimeValue = (date = new Date()) => {
    const pad = (n) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const dateKey = (date) =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

const parseDate = (value) => new Date(value);

const startOfDay = (d) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate());

const startOfWeek = (d) => {
    const x = startOfDay(d);
    const day = x.getDay();
    x.setDate(x.getDate() - ((day + 1) % 7));
    return x;
};

// =========================================================
// قاعدة البيانات المحلية (IndexedDB)
// =========================================================

function openDatabase() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);

        request.onupgradeneeded = () => {
            const database = request.result;
            if (!database.objectStoreNames.contains(STORE_NAME)) {
                database.createObjectStore(STORE_NAME, {
                    keyPath: "id",
                    autoIncrement: true
                });
            }
        };

        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

function store(mode = "readonly") {
    return db.transaction(STORE_NAME, mode).objectStore(STORE_NAME);
}

function getAllExpenses() {
    return new Promise((resolve, reject) => {
        const request = store().getAll();
        request.onsuccess = () => resolve(request.result || []);
        request.onerror = () => reject(request.error);
    });
}

function saveExpense(record) {
    return new Promise((resolve, reject) => {
        const request = store("readwrite").put(record);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

function saveMultipleExpenses(records) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const os = tx.objectStore(STORE_NAME);
        records.forEach((rec) => os.put(rec));
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
}

function deleteExpense(id) {
    return new Promise((resolve, reject) => {
        const request = store("readwrite").delete(Number(id));
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
    });
}

function deleteMultipleExpenses(ids) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const os = tx.objectStore(STORE_NAME);
        ids.forEach((id) => os.delete(Number(id)));
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
}

// =========================================================
// الإعدادات والتصنيفات المخصصة والقوالب
// =========================================================

function getSettings() {
    try {
        return JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {};
    } catch {
        return {};
    }
}

function saveSettings(changes) {
    const settings = { ...getSettings(), ...changes };
    delete settings.budget;
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

function getCustomCategories() {
    try {
        return JSON.parse(localStorage.getItem(CUSTOM_CATS_KEY)) || {};
    } catch {
        return {};
    }
}

function saveCustomCategories(cats) {
    localStorage.setItem(CUSTOM_CATS_KEY, JSON.stringify(cats));
}

function getAllCategories() {
    return { ...DEFAULT_CATEGORIES, ...getCustomCategories() };
}

function getCategoryIcon(name) {
    return getAllCategories()[name] || "📦";
}

function getTemplates() {
    try {
        return JSON.parse(localStorage.getItem(TEMPLATES_KEY)) || [];
    } catch {
        return [];
    }
}

function saveTemplates(list) {
    localStorage.setItem(TEMPLATES_KEY, JSON.stringify(list));
}

// =========================================================
// الرسائل والتنبيهات + زر التراجع (Undo)
// =========================================================

function showToast(message, type = "success", allowUndo = false) {
    const toast = $("toast");
    const msgEl = $("toastMessage");
    const undoBtn = $("toastUndoBtn");
    if (!toast || !msgEl) return;

    msgEl.textContent = message;
    undoBtn.hidden = !allowUndo;

    toast.classList.remove("toast-success", "toast-error", "toast-warning");
    toast.classList.add(`toast-${type}`, "show");

    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
        toast.classList.remove("show");
        undoBtn.hidden = true;
        if (allowUndo) {
            lastDeletedExpenses = [];
        }
    }, allowUndo ? 6000 : 2800);
}

// =========================================================
// تنسيق التواريخ والنصوص
// =========================================================

function formatDateTime(value) {
    return new Intl.DateTimeFormat("ar-IQ", {
        dateStyle: "medium",
        timeStyle: "short"
    }).format(parseDate(value));
}

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, (c) => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    }[c]));
}

// =========================================================
// المظهر وسعر الصرف والتاريخ
// =========================================================

function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    $("themeIcon").textContent = theme === "dark" ? "☀" : "☾";

    const themeColor = document.querySelector('meta[name="theme-color"]');
    if (themeColor) {
        themeColor.content = theme === "dark" ? "#101827" : "#f3f6fb";
    }
    saveSettings({ theme });
}

function initThemeAndRate() {
    const settings = getSettings();
    applyTheme(settings.theme || "dark");

    exchangeRate = Number(settings.exchangeRate) || 1500;
    updateRateChip();
}

function updateRateChip() {
    $("rateChipText").textContent = `1$ = ${exchangeRate.toLocaleString("en-US")} د.ع`;
}

function initDateLabels() {
    const now = new Date();
    $("dateChip").textContent = new Intl.DateTimeFormat("ar-IQ", {
        dateStyle: "full"
    }).format(now);

    $("todayLabel").textContent = new Intl.DateTimeFormat("ar-IQ", {
        month: "long",
        year: "numeric"
    }).format(now);
}

// =========================================================
// تحديث قوائم التصنيفات
// =========================================================

function populateCategorySelects() {
    const allCats = getAllCategories();
    const names = Object.keys(allCats);

    const catSelect = $("category");
    const tplCatSelect = $("tplCategory");
    const filterCatSelect = $("categoryFilter");

    const prevCat = catSelect.value;
    const prevFilter = filterCatSelect.value;

    const optionsHtml = names
        .map((name) => `<option value="${escapeHTML(name)}">${allCats[name]} ${escapeHTML(name)}</option>`)
        .join("");

    catSelect.innerHTML = optionsHtml;
    tplCatSelect.innerHTML = optionsHtml;
    filterCatSelect.innerHTML = '<option value="all">كل التصنيفات</option>' + optionsHtml;

    if (names.includes(prevCat)) catSelect.value = prevCat;
    if (prevFilter === "all" || names.includes(prevFilter)) filterCatSelect.value = prevFilter;
}

function renderCustomCategoriesList() {
    const custom = getCustomCategories();
    const entries = Object.entries(custom);
    const listEl = $("customCategoriesList");

    if (entries.length === 0) {
        listEl.innerHTML = '<p class="muted small-copy" style="text-align:center;margin:0;">لا توجد تصنيفات مخصصة بعد.</p>';
        return;
    }

    listEl.innerHTML = entries.map(([name, icon]) => `
        <div class="modal-list-item">
            <span>${escapeHTML(icon)} ${escapeHTML(name)}</span>
            <button type="button" class="mini-action delete" data-del-cat="${escapeHTML(name)}">حذف</button>
        </div>
    `).join("");
}

// =========================================================
// القوالب السريعة (المصاريف المتكررة)
// =========================================================

function renderTemplates() {
    const list = getTemplates();
    const container = $("templatesList");
    const emptyEl = $("templatesEmpty");

    emptyEl.hidden = list.length > 0;

    container.innerHTML = list.map((tpl) => `
        <div class="template-chip">
            <button type="button" class="template-chip-main" data-use-tpl="${tpl.id}">
                <span>${getCategoryIcon(tpl.category)}</span>
                <span>${escapeHTML(tpl.reason)}</span>
                <span class="template-chip-amount">${money(tpl.amount)}</span>
            </button>
            <button type="button" class="template-chip-del" data-del-tpl="${tpl.id}" title="حذف القالب">✕</button>
        </div>
    `).join("");
}

async function applyTemplate(id) {
    const tpl = getTemplates().find((t) => String(t.id) === String(id));
    if (!tpl) return;

    const record = {
        amount: Math.round(Number(tpl.amount)),
        reason: tpl.reason,
        category: tpl.category || "عام",
        paymentMethod: tpl.paymentMethod || "كاش",
        date: new Date().toISOString(),
        note: "مضاف عبر القالب السريع",
        updatedAt: new Date().toISOString()
    };

    try {
        await saveExpense(record);
        expenses = await getAllExpenses();
        renderAll();
        showToast(`تمت إضافة "${tpl.reason}" بنجاح.`);
    } catch (error) {
        console.error(error);
        showToast("تعذر إضافة المصروف من القالب.", "error");
    }
}

// =========================================================
// لوحة التحكم ومقارنة الشهر السابق
// =========================================================

function getMonthExpenses(year, month) {
    return expenses.filter((e) => {
        const d = parseDate(e.date);
        return d.getFullYear() === year && d.getMonth() === month;
    });
}

function renderDashboard() {
    const now = new Date();
    const monthItems = getMonthExpenses(now.getFullYear(), now.getMonth());

    const prevDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const prevMonthItems = getMonthExpenses(prevDate.getFullYear(), prevDate.getMonth());

    const todayItems = expenses.filter(
        (e) => dateKey(parseDate(e.date)) === dateKey(now)
    );

    const weekStart = startOfWeek(now);
    const weekItems = expenses.filter(
        (e) => parseDate(e.date) >= weekStart && parseDate(e.date) <= now
    );

    const sum = (list) => list.reduce((total, item) => total + Number(item.amount), 0);

    const monthSum = sum(monthItems);
    const prevMonthSum = sum(prevMonthItems);

    $("monthTotal").textContent = money(monthSum);
    $("monthTotalUsd").textContent = moneyUsd(monthSum);
    $("monthCount").textContent = `${monthItems.length.toLocaleString("en-US")} عملية`;
    $("todayTotal").textContent = money(sum(todayItems));
    $("weekTotal").textContent = money(sum(weekItems));

    const daysElapsed = now.getDate();
    $("dailyAverage").textContent = money(daysElapsed ? monthSum / daysElapsed : 0);

    const compareEl = $("monthCompare");
    if (prevMonthSum > 0) {
        const diffPercent = Math.round(((monthSum - prevMonthSum) / prevMonthSum) * 100);
        compareEl.hidden = false;
        compareEl.classList.remove("up", "down", "same");

        if (diffPercent > 0) {
            compareEl.classList.add("up");
            compareEl.textContent = `▲ +${diffPercent}% عن الشهر الماضي`;
        } else if (diffPercent < 0) {
            compareEl.classList.add("down");
            compareEl.textContent = `▼ ${diffPercent}% عن الشهر الماضي`;
        } else {
            compareEl.classList.add("same");
            compareEl.textContent = `= مطابق للشهر الماضي`;
        }
    } else {
        compareEl.hidden = true;
    }
}

// =========================================================
// التحليلات: الرسم البياني الدائري + أعلى مصروف وأكثر تصنيف
// =========================================================

function renderAnalytics() {
    const now = new Date();
    const monthItems = getMonthExpenses(now.getFullYear(), now.getMonth());
    const donutWrap = $("donutChartWrap");
    const legendEl = $("chartLegend");

    if (monthItems.length === 0) {
        $("highestExpenseValue").textContent = "لا يوجد";
        $("highestExpenseMeta").textContent = "—";
        $("topCategoryValue").textContent = "لا يوجد";
        $("topCategoryMeta").textContent = "—";
        donutWrap.innerHTML = `<div class="chart-empty">لا توجد بيانات لهذا الشهر</div>`;
        legendEl.innerHTML = "";
        return;
    }

    const highest = [...monthItems].sort((a, b) => Number(b.amount) - Number(a.amount))[0];
    $("highestExpenseValue").textContent = money(highest.amount);
    $("highestExpenseMeta").textContent = `${highest.reason} (${highest.category || "عام"})`;

    const byCategory = {};
    let total = 0;
    monthItems.forEach((item) => {
        const cat = item.category || "عام";
        const amt = Number(item.amount) || 0;
        byCategory[cat] = (byCategory[cat] || 0) + amt;
        total += amt;
    });

    const sortedCats = Object.entries(byCategory).sort((a, b) => b[1] - a[1]);

    const [topCatName, topCatAmt] = sortedCats[0];
    const topPct = Math.round((topCatAmt / total) * 100);
    $("topCategoryValue").textContent = `${getCategoryIcon(topCatName)} ${topCatName}`;
    $("topCategoryMeta").textContent = `${money(topCatAmt)} (${topPct}%)`;

    const radius = 64;
    const circumference = 2 * Math.PI * radius;
    let offset = 0;

    const slices = sortedCats.map(([cat, amt], idx) => {
        const pct = amt / total;
        const dash = pct * circumference;
        const color = CHART_COLORS[idx % CHART_COLORS.length];
        const circle = `
            <circle
                cx="88" cy="88" r="${radius}"
                fill="transparent"
                stroke="${color}"
                stroke-width="22"
                stroke-dasharray="${dash} ${circumference - dash}"
                stroke-dashoffset="${-offset}"
            />
        `;
        offset += dash;
        return circle;
    }).join("");

    donutWrap.innerHTML = `
        <svg viewBox="0 0 176 176" aria-hidden="true">
            <circle cx="88" cy="88" r="${radius}" fill="transparent" stroke="var(--surface-3)" stroke-width="22" />
            ${slices}
        </svg>
        <div class="donut-center">
            <span>إجمالي الشهر</span>
            <strong>${money(total)}</strong>
        </div>
    `;

    legendEl.innerHTML = sortedCats.slice(0, 6).map(([cat, amt], idx) => {
        const pct = Math.round((amt / total) * 100);
        const color = CHART_COLORS[idx % CHART_COLORS.length];
        return `
            <div class="legend-item">
                <div class="legend-top">
                    <span class="legend-name">
                        <span class="legend-dot" style="background:${color}"></span>
                        ${getCategoryIcon(cat)} ${escapeHTML(cat)}
                    </span>
                    <span class="legend-val">${money(amt)} (${pct}%)</span>
                </div>
                <div class="legend-bar-track">
                    <div class="legend-bar-fill" style="width:${pct}%; background:${color}"></div>
                </div>
            </div>
        `;
    }).join("");
}

// =========================================================
// قائمة الأشهر + تصفية وترتيب المصاريف
// =========================================================

function populateMonthFilter() {
    const select = $("monthFilter");
    const current = select.value;

    const months = [
        ...new Set(
            expenses.map((e) => {
                const d = parseDate(e.date);
                return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
            })
        )
    ].sort().reverse();

    select.innerHTML =
        '<option value="all">كل الأشهر</option>' +
        months.map((key) => {
            const [year, month] = key.split("-");
            const label = new Intl.DateTimeFormat("ar-IQ", {
                month: "long",
                year: "numeric"
            }).format(new Date(Number(year), Number(month) - 1, 1));
            return `<option value="${key}">${label}</option>`;
        }).join("");

    if ([...select.options].some((o) => o.value === current)) {
        select.value = current;
    }
}

function getFilteredExpenses() {
    const now = new Date();
    let list = [...expenses];

    if (customRange) {
        const from = customRange.from ? new Date(`${customRange.from}T00:00:00`) : null;
        const to = customRange.to ? new Date(`${customRange.to}T23:59:59.999`) : null;
        list = list.filter((e) => {
            const date = parseDate(e.date);
            return (!from || date >= from) && (!to || date <= to);
        });
    } else if (activePeriod === "today") {
        list = list.filter((e) => dateKey(parseDate(e.date)) === dateKey(now));
    } else if (activePeriod === "week") {
        const start = startOfWeek(now);
        list = list.filter((e) => parseDate(e.date) >= start && parseDate(e.date) <= now);
    } else if (activePeriod === "month") {
        list = list.filter((e) => {
            const d = parseDate(e.date);
            return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
        });
    }

    const month = $("monthFilter").value;
    if (month !== "all") {
        list = list.filter((e) => {
            const d = parseDate(e.date);
            return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}` === month;
        });
    }

    const catFilter = $("categoryFilter").value;
    if (catFilter !== "all") {
        list = list.filter((e) => (e.category || "عام") === catFilter);
    }

    const payFilter = $("paymentFilter").value;
    if (payFilter !== "all") {
        list = list.filter((e) => (e.paymentMethod || "كاش") === payFilter);
    }

    const search = $("searchInput").value.trim().toLowerCase();
    if (search) {
        list = list.filter((e) =>
            `${e.reason} ${e.category} ${e.paymentMethod || ""} ${e.note || ""}`
                .toLowerCase()
                .includes(search)
        );
    }

    const sortMode = $("sortFilter").value;
    if (sortMode === "oldest") {
        list.sort((a, b) => parseDate(a.date) - parseDate(b.date));
    } else if (sortMode === "highest") {
        list.sort((a, b) => Number(b.amount) - Number(a.amount));
    } else if (sortMode === "lowest") {
        list.sort((a, b) => Number(a.amount) - Number(b.amount));
    } else {
        list.sort((a, b) => parseDate(b.date) - parseDate(a.date));
    }

    return list;
}

function renderExpenses() {
    const list = getFilteredExpenses();
    const total = list.reduce((s, e) => s + Number(e.amount), 0);

    $("visibleCount").textContent = `${list.length.toLocaleString("en-US")} عملية`;
    $("filteredTotal").textContent = money(total);
    $("filteredTotalUsd").textContent = moneyUsd(total);

    const deleteAllBtn = $("deleteAllBtn");
    if (deleteAllBtn) {
        deleteAllBtn.hidden = list.length === 0;
        deleteAllBtn.textContent = `🗑️ حذف الكل (${list.length.toLocaleString("en-US")})`;
    }

    $("expenseList").innerHTML = list.map((item) => `
        <article class="expense-item">
            <div class="category-icon">
                ${getCategoryIcon(item.category)}
            </div>
            <div class="expense-info">
                <strong>${escapeHTML(item.reason)}</strong>
                <small>
                    ${escapeHTML(item.category || "عام")} · ${escapeHTML(formatDateTime(item.date))}
                    <span class="payment-badge">${escapeHTML(item.paymentMethod || "كاش")}</span>
                </small>
                ${item.note ? `<small>${escapeHTML(item.note)}</small>` : ""}
            </div>
            <div class="expense-amount">
                <div>${money(item.amount)}</div>
                ${
                    item.originalCurrency === "USD" && item.originalAmount
                        ? `<div class="expense-orig-usd">$${Number(item.originalAmount).toLocaleString("en-US")}</div>`
                        : ""
                }
                <div class="item-actions">
                    <button class="mini-action" data-edit="${item.id}">تعديل</button>
                    <button class="mini-action delete" data-delete="${item.id}">حذف</button>
                </div>
            </div>
        </article>
    `).join("");

    $("emptyState").classList.toggle("show", list.length === 0);
}

function renderAll() {
    renderDashboard();
    renderAnalytics();
    populateMonthFilter();
    renderExpenses();
}

// =========================================================
// العملة وتحويل الدولار في النموذج
// =========================================================

function setFormCurrency(curr) {
    activeCurrency = curr;
    document.querySelectorAll(".currency-btn").forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.currency === curr);
    });

    $("amountCurrencyLabel").textContent = curr === "USD" ? "دولار $" : "د.ع";
    $("amount").placeholder = curr === "USD" ? "مثلاً 15" : "مثلاً 25000";
    updateConversionHint();
}

function updateConversionHint() {
    const hintEl = $("conversionHint");
    const val = Number($("amount").value);

    if (activeCurrency === "USD" && val > 0) {
        const iqd = Math.round(val * exchangeRate);
        hintEl.hidden = false;
        hintEl.textContent = `سيتم حفظه بقيمة: ${money(iqd)} (بسعر صرف ${exchangeRate.toLocaleString("en-US")} د.ع)`;
    } else {
        hintEl.hidden = true;
    }
}

// =========================================================
// إضافة وتعديل وحذف المصاريف (فردي وجماعي) + التراجع
// =========================================================

function resetExpenseForm() {
    $("expenseForm").reset();
    $("expenseId").value = "";
    $("expenseDate").value = localDateTimeValue();
    $("formTitle").textContent = "إضافة مصروف";
    $("saveExpenseBtn").textContent = "حفظ المصروف";
    $("cancelEditBtn").hidden = true;
    setFormCurrency("IQD");
}

async function handleExpenseSubmit(event) {
    event.preventDefault();

    const rawAmount = Number($("amount").value);
    const reason = $("reason").value.trim();
    const date = $("expenseDate").value;

    if (!Number.isFinite(rawAmount) || rawAmount <= 0 || !reason || !date) {
        showToast("يرجى إدخال مبلغ وسبب وتاريخ صحيح.", "warning");
        return;
    }

    const finalIqdAmount = activeCurrency === "USD"
        ? Math.round(rawAmount * exchangeRate)
        : Math.round(rawAmount);

    const id = $("expenseId").value;
    const record = {
        amount: finalIqdAmount,
        originalCurrency: activeCurrency,
        originalAmount: activeCurrency === "USD" ? rawAmount : null,
        reason,
        category: $("category").value,
        paymentMethod: $("paymentMethod").value || "كاش",
        date: new Date(date).toISOString(),
        note: $("note").value.trim(),
        updatedAt: new Date().toISOString()
    };

    if (id) {
        record.id = Number(id);
    }

    try {
        await saveExpense(record);
        expenses = await getAllExpenses();
        resetExpenseForm();
        renderAll();
        showToast(id ? "تم تعديل المصروف بنجاح." : "تم حفظ المصروف بنجاح.");
    } catch (error) {
        console.error(error);
        showToast("حدث خطأ أثناء حفظ المصروف.", "error");
    }
}

function startEdit(id) {
    const item = expenses.find((e) => Number(e.id) === Number(id));
    if (!item) return;

    $("expenseId").value = item.id;
    if (item.originalCurrency === "USD" && item.originalAmount) {
        setFormCurrency("USD");
        $("amount").value = item.originalAmount;
    } else {
        setFormCurrency("IQD");
        $("amount").value = item.amount;
    }
    updateConversionHint();

    $("reason").value = item.reason;
    $("category").value = item.category || "عام";
    $("paymentMethod").value = item.paymentMethod || "كاش";
    $("expenseDate").value = localDateTimeValue(parseDate(item.date));
    $("note").value = item.note || "";
    $("formTitle").textContent = "تعديل المصروف";
    $("saveExpenseBtn").textContent = "حفظ التعديلات";
    $("cancelEditBtn").hidden = false;

    $("addExpenseSection").scrollIntoView({ behavior: "smooth", block: "start" });
    $("amount").focus();
}

async function removeExpense(id) {
    const item = expenses.find((e) => Number(e.id) === Number(id));
    if (!item) return;

    try {
        lastDeletedExpenses = [{ ...item }];
        await deleteExpense(id);
        expenses = await getAllExpenses();
        renderAll();
        showToast(`تم حذف "${item.reason}".`, "warning", true);
    } catch (error) {
        console.error(error);
        showToast("حدث خطأ أثناء حذف المصروف.", "error");
    }
}

async function removeAllFilteredExpenses() {
    const list = getFilteredExpenses();
    if (list.length === 0) return;

    const scopeText = getReportFilterDescription();
    const confirmed = confirm(
        `هل أنت متأكد من حذف ${list.length.toLocaleString("en-US")} عملية؟\nالنطاق المحدد: ${scopeText}`
    );
    if (!confirmed) return;

    try {
        lastDeletedExpenses = list.map((item) => ({ ...item }));
        const ids = list.map((item) => item.id);
        await deleteMultipleExpenses(ids);
        expenses = await getAllExpenses();
        renderAll();
        showToast(`تم حذف ${list.length.toLocaleString("en-US")} عملية بنجاح.`, "warning", true);
    } catch (error) {
        console.error(error);
        showToast("حدث خطأ أثناء حذف المصاريف.", "error");
    }
}

async function undoDelete() {
    if (!lastDeletedExpenses || lastDeletedExpenses.length === 0) return;
    const records = lastDeletedExpenses.map((item) => ({ ...item }));
    lastDeletedExpenses = [];

    try {
        await saveMultipleExpenses(records);
        expenses = await getAllExpenses();
        renderAll();
        showToast(
            records.length === 1
                ? "تم استرجاع المصروف بنجاح."
                : `تم استرجاع ${records.length.toLocaleString("en-US")} عملية بنجاح.`
        );
    } catch (error) {
        console.error(error);
        showToast("تعذر استرجاع المصاريف.", "error");
    }
}

// =========================================================
// وصف الفلاتر وتصدير تقرير PDF فعلي للهاتف والكمبيوتر
// =========================================================

function getReportFilterDescription() {
    const descriptions = [];

    if (customRange) {
        if (customRange.from && customRange.to) {
            descriptions.push(`من ${customRange.from} إلى ${customRange.to}`);
        } else if (customRange.from) {
            descriptions.push(`ابتداءً من ${customRange.from}`);
        } else if (customRange.to) {
            descriptions.push(`لغاية ${customRange.to}`);
        }
    } else {
        const periods = {
            all: "جميع الفترات",
            today: "مصاريف اليوم",
            week: "مصاريف هذا الأسبوع",
            month: "مصاريف هذا الشهر"
        };
        descriptions.push(periods[activePeriod] || "جميع الفترات");
    }

    const month = $("monthFilter").value;
    if (month !== "all") {
        const [year, monthNumber] = month.split("-");
        const monthName = new Intl.DateTimeFormat("ar-IQ", {
            month: "long",
            year: "numeric"
        }).format(new Date(Number(year), Number(monthNumber) - 1, 1));
        descriptions.push(`الشهر: ${monthName}`);
    }

    const cat = $("categoryFilter").value;
    if (cat !== "all") descriptions.push(`التصنيف: ${cat}`);

    const pay = $("paymentFilter").value;
    if (pay !== "all") descriptions.push(`الدفع: ${pay}`);

    const search = $("searchInput").value.trim();
    if (search) descriptions.push(`البحث: ${search}`);

    return descriptions.join(" — ");
}

async function exportPDF() {
    const exportBtn = $("exportBtn");
    const filteredExpenses = getFilteredExpenses();

    if (filteredExpenses.length === 0) {
        showToast("لا توجد مصاريف لتصديرها حسب الفلاتر الحالية.", "warning");
        return;
    }

    if (typeof html2pdf === "undefined") {
        showToast("تعذر تحميل مكتبة PDF، تأكد من اتصالك بالإنترنت.", "error");
        return;
    }

    const originalText = exportBtn.textContent;
    exportBtn.disabled = true;
    exportBtn.textContent = "جاري تجهيز ملف PDF...";

    let wrapper = null;

    try {
        const total = filteredExpenses.reduce((sum, item) => sum + Number(item.amount), 0);
        const average = total / filteredExpenses.length;
        const now = new Date();

        const reportDate = new Intl.DateTimeFormat("ar-IQ", {
            dateStyle: "full",
            timeStyle: "short"
        }).format(now);

        const filterDescription = getReportFilterDescription();

        const catTotals = {};
        filteredExpenses.forEach((item) => {
            const c = item.category || "عام";
            if (!catTotals[c]) catTotals[c] = { count: 0, amount: 0 };
            catTotals[c].count += 1;
            catTotals[c].amount += Number(item.amount) || 0;
        });

        const categorySummaryRows = Object.entries(catTotals)
            .sort((a, b) => b[1].amount - a[1].amount)
            .map(([cat, info], idx) => {
                const pct = Math.round((info.amount / total) * 100);
                const bg = idx % 2 === 1 ? "#f8fafd" : "#ffffff";
                return `
                    <tr style="background:${bg};">
                        <td style="padding:7px 8px; border:1px solid #e2e8f0; font-weight:700; color:#0f172a;">${escapeHTML(cat)}</td>
                        <td style="padding:7px 8px; border:1px solid #e2e8f0; text-align:center; color:#475569;">${info.count}</td>
                        <td style="padding:7px 8px; border:1px solid #e2e8f0; font-weight:700; color:#1768d0; direction:ltr; text-align:right;">${money(info.amount)}</td>
                        <td style="padding:7px 8px; border:1px solid #e2e8f0; text-align:center; color:#475569;">${pct}%</td>
                    </tr>
                `;
            }).join("");

        const rowsHTML = filteredExpenses.map((item, index) => {
            const d = parseDate(item.date);
            const dateText = new Intl.DateTimeFormat("ar-IQ", { dateStyle: "medium" }).format(d);
            const timeText = new Intl.DateTimeFormat("ar-IQ", { timeStyle: "short" }).format(d);
            const rowBg = index % 2 === 1 ? "#f8fafd" : "#ffffff";

            return `
                <tr style="background:${rowBg}; page-break-inside:avoid; break-inside:avoid;">
                    <td style="padding:8px 5px; border:1px solid #e2e8f0; text-align:center; color:#64748b; font-weight:600;">
                        ${index + 1}
                    </td>
                    <td style="padding:8px 7px; border:1px solid #e2e8f0; font-weight:700; color:#0f172a;">
                        ${escapeHTML(item.reason)}
                    </td>
                    <td style="padding:8px 7px; border:1px solid #e2e8f0; color:#334155;">
                        ${escapeHTML(item.category || "عام")}
                    </td>
                    <td style="padding:8px 7px; border:1px solid #e2e8f0; color:#334155;">
                        ${escapeHTML(item.paymentMethod || "كاش")}
                    </td>
                    <td style="padding:8px 7px; border:1px solid #e2e8f0; font-weight:700; color:#1768d0; white-space:nowrap; direction:ltr; text-align:right;">
                        ${money(item.amount)}
                    </td>
                    <td style="padding:8px 7px; border:1px solid #e2e8f0; color:#334155;">
                        <div>${escapeHTML(dateText)}</div>
                        <div style="font-size:9px; color:#64748b;">${escapeHTML(timeText)}</div>
                    </td>
                    <td style="padding:8px 7px; border:1px solid #e2e8f0; color:#475569;">
                        ${escapeHTML(item.note || "—")}
                    </td>
                </tr>
            `;
        }).join("");

        // إبعاد العنصر خارج الشاشة تماماً حتى لا يظهر للمستخدم
        wrapper = document.createElement("div");
        wrapper.style.cssText = `
            position: fixed;
            top: 0;
            left: -10000px;
            width: 740px;
            background: #ffffff;
            pointer-events: none;
            z-index: -1;
        `;

        const container = document.createElement("div");
        container.setAttribute("dir", "rtl");
        container.style.cssText = `
            width: 740px;
            padding: 22px 24px;
            background: #ffffff;
            color: #0f172a;
            font-family: "IBM Plex Sans Arabic", Tahoma, Arial, sans-serif;
            direction: rtl;
            text-align: right;
            line-height: 1.55;
        `;

        container.innerHTML = `
            <div style="display:flex; justify-content:space-between; align-items:center; padding-bottom:14px; border-bottom:2px solid #1768d0;">
                <div style="display:flex; align-items:center; gap:12px;">
                    <div style="width:46px; height:46px; border-radius:12px; background:#1768d0; color:#ffffff; display:flex; align-items:center; justify-content:center; font-size:17px; font-weight:700;">
                        د.ع
                    </div>
                    <div>
                        <div style="font-size:20px; font-weight:700; color:#0f172a;">مصاريفي</div>
                        <div style="font-size:11px; color:#64748b;">تقرير المصاريف الشخصية</div>
                    </div>
                </div>
                <div style="text-align:left;">
                    <div style="font-size:14px; font-weight:700; color:#1768d0;">تقرير مالي مفصل</div>
                    <div style="font-size:10px; color:#64748b; margin-top:3px;">${escapeHTML(reportDate)}</div>
                </div>
            </div>

            <div style="margin:12px 0 16px; padding:9px 12px; background:#f1f5f9; border-radius:10px; font-size:11px; color:#334155;">
                <strong style="color:#0f172a;">نطاق التقرير:</strong> ${escapeHTML(filterDescription)}
            </div>

            <div style="display:flex; gap:10px; margin-bottom:18px;">
                <div style="flex:1; padding:12px; border-radius:12px; background:#eaf2ff; border:1px solid #bfdbfe;">
                    <div style="font-size:11px; color:#1e40af; font-weight:600;">إجمالي المصاريف</div>
                    <div style="font-size:17px; font-weight:700; color:#1768d0; margin-top:4px;">${money(total)}</div>
                    <div style="font-size:10px; color:#3b82f6; direction:ltr; text-align:right;">${moneyUsd(total)}</div>
                </div>
                <div style="flex:1; padding:12px; border-radius:12px; background:#f8fafc; border:1px solid #e2e8f0;">
                    <div style="font-size:11px; color:#475569; font-weight:600;">عدد العمليات</div>
                    <div style="font-size:17px; font-weight:700; color:#0f172a; margin-top:4px;">${filteredExpenses.length.toLocaleString("en-US")} عملية</div>
                </div>
                <div style="flex:1; padding:12px; border-radius:12px; background:#f8fafc; border:1px solid #e2e8f0;">
                    <div style="font-size:11px; color:#475569; font-weight:600;">متوسط العملية</div>
                    <div style="font-size:17px; font-weight:700; color:#0f172a; margin-top:4px;">${money(average)}</div>
                </div>
            </div>

            <div style="font-size:13px; font-weight:700; color:#0f172a; margin-bottom:8px;">
                ملخص المصاريف حسب التصنيف
            </div>
            <table style="width:100%; border-collapse:collapse; font-size:10.5px; margin-bottom:18px;">
                <thead>
                    <tr style="background:#334155; color:#ffffff;">
                        <th style="padding:8px; border:1px solid #334155; text-align:right;">التصنيف</th>
                        <th style="width:16%; padding:8px; border:1px solid #334155; text-align:center;">عدد العمليات</th>
                        <th style="width:28%; padding:8px; border:1px solid #334155; text-align:right;">الإجمالي</th>
                        <th style="width:14%; padding:8px; border:1px solid #334155; text-align:center;">النسبة</th>
                    </tr>
                </thead>
                <tbody>
                    ${categorySummaryRows}
                </tbody>
            </table>

            <div style="font-size:13px; font-weight:700; color:#0f172a; margin-bottom:8px;">
                جدول تفاصيل العمليات
            </div>
            <table style="width:100%; border-collapse:collapse; table-layout:fixed; font-size:10px;">
                <thead>
                    <tr style="background:#1768d0; color:#ffffff;">
                        <th style="width:5%; padding:9px 4px; border:1px solid #1768d0; text-align:center;">#</th>
                        <th style="width:20%; padding:9px 6px; border:1px solid #1768d0; text-align:right;">سبب الصرف</th>
                        <th style="width:14%; padding:9px 6px; border:1px solid #1768d0; text-align:right;">التصنيف</th>
                        <th style="width:12%; padding:9px 6px; border:1px solid #1768d0; text-align:right;">الدفع</th>
                        <th style="width:15%; padding:9px 6px; border:1px solid #1768d0; text-align:right;">المبلغ</th>
                        <th style="width:16%; padding:9px 6px; border:1px solid #1768d0; text-align:right;">التاريخ</th>
                        <th style="width:18%; padding:9px 6px; border:1px solid #1768d0; text-align:right;">ملاحظات</th>
                    </tr>
                </thead>
                <tbody>
                    ${rowsHTML}
                </tbody>
            </table>

            <div style="display:flex; justify-content:space-between; margin-top:18px; padding-top:10px; border-top:1px solid #e2e8f0; font-size:10px; color:#64748b;">
                <span>تم إنشاء التقرير بواسطة تطبيق <strong style="color:#1768d0;">مصاريفي</strong></span>
                <span>سعر الصرف المعتمد: 1$ = ${exchangeRate.toLocaleString("en-US")} د.ع</span>
            </div>
        `;

        wrapper.appendChild(container);
        document.body.appendChild(wrapper);

        if (document.fonts && document.fonts.ready) {
            await document.fonts.ready;
        }
        await new Promise((resolve) => setTimeout(resolve, 150));

        const fileName = `تقرير-مصاريفي-${dateKey(now)}.pdf`;

        const options = {
            margin: [10, 8, 10, 8],
            filename: fileName,
            image: { type: "jpeg", quality: 0.98 },
            html2canvas: {
                scale: 2,
                useCORS: true,
                scrollX: 0,
                scrollY: 0,
                backgroundColor: "#ffffff"
            },
            jsPDF: {
                unit: "mm",
                format: "a4",
                orientation: "portrait"
            },
            pagebreak: { mode: ["avoid-all", "css", "legacy"] }
        };

        const pdfBlob = await html2pdf().set(options).from(container).outputPdf("blob");

        const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
            (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

        const pdfFile = new File([pdfBlob], fileName, { type: "application/pdf" });

        if (isIOS && navigator.canShare && navigator.canShare({ files: [pdfFile] })) {
            await navigator.share({
                files: [pdfFile],
                title: "تقرير مصاريفي",
                text: `تقرير المصاريف (${filterDescription})`
            });
            showToast("تم تجهيز ملف PDF بنجاح.");
        } else {
            const blobUrl = URL.createObjectURL(pdfBlob);
            const link = document.createElement("a");
            link.href = blobUrl;
            link.download = fileName;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
            showToast("تم تحميل تقرير PDF بنجاح.");
        }
    } catch (error) {
        if (error && error.name === "AbortError") {
            return;
        }
        console.error(error);
        showToast("حدث خطأ أثناء إنشاء ملف PDF.", "error");
    } finally {
        if (wrapper && wrapper.parentNode) {
            wrapper.parentNode.removeChild(wrapper);
        }
        exportBtn.disabled = false;
        exportBtn.textContent = originalText;
    }
}

// =========================================================
// إعداد الأحداث
// =========================================================

function setupEvents() {
    $("themeToggle").addEventListener("click", () => {
        const currentTheme = document.documentElement.dataset.theme;
        applyTheme(currentTheme === "dark" ? "light" : "dark");
    });

    document.querySelectorAll("[data-close-dialog]").forEach((btn) => {
        btn.addEventListener("click", () => {
            $(btn.dataset.closeDialog)?.close();
        });
    });

    $("openRateBtn").addEventListener("click", () => {
        $("exchangeRateInput").value = exchangeRate;
        $("rateDialog").showModal();
    });

    $("rateForm").addEventListener("submit", (e) => {
        e.preventDefault();
        const val = Number($("exchangeRateInput").value);
        if (!Number.isFinite(val) || val < 100) {
            showToast("يرجى إدخال سعر صرف صحيح.", "warning");
            return;
        }
        exchangeRate = Math.round(val);
        saveSettings({ exchangeRate });
        updateRateChip();
        updateConversionHint();
        renderAll();
        $("rateDialog").close();
        showToast("تم تحديث سعر صرف الدولار.");
    });

    document.querySelectorAll(".currency-btn").forEach((btn) => {
        btn.addEventListener("click", () => setFormCurrency(btn.dataset.currency));
    });
    $("amount").addEventListener("input", updateConversionHint);

    $("openCategoriesBtn").addEventListener("click", () => {
        renderCustomCategoriesList();
        $("categoriesDialog").showModal();
    });

    $("categoryForm").addEventListener("submit", (e) => {
        e.preventDefault();
        const name = $("newCategoryName").value.trim();
        const icon = $("newCategoryIcon").value.trim() || "📌";
        if (!name) return;

        const custom = getCustomCategories();
        custom[name] = icon;
        saveCustomCategories(custom);
        populateCategorySelects();
        renderCustomCategoriesList();
        $("category").value = name;
        $("newCategoryName").value = "";
        showToast(`تمت إضافة تصنيف "${name}".`);
    });

    $("customCategoriesList").addEventListener("click", (e) => {
        const btn = e.target.closest("[data-del-cat]");
        if (!btn) return;
        const name = btn.dataset.delCat;
        const custom = getCustomCategories();
        delete custom[name];
        saveCustomCategories(custom);
        populateCategorySelects();
        renderCustomCategoriesList();
        showToast(`تم حذف تصنيف "${name}".`);
    });

    $("openTemplateDialogBtn").addEventListener("click", () => {
        $("templateForm").reset();
        $("templateDialog").showModal();
    });

    $("templateForm").addEventListener("submit", (e) => {
        e.preventDefault();
        const reason = $("tplReason").value.trim();
        const amount = Number($("tplAmount").value);
        if (!reason || !amount || amount <= 0) return;

        const list = getTemplates();
        list.push({
            id: Date.now(),
            reason,
            amount: Math.round(amount),
            category: $("tplCategory").value,
            paymentMethod: $("tplPayment").value
        });
        saveTemplates(list);
        renderTemplates();
        $("templateDialog").close();
        showToast("تم حفظ القالب السريع.");
    });

    $("templatesList").addEventListener("click", (e) => {
        const useBtn = e.target.closest("[data-use-tpl]");
        const delBtn = e.target.closest("[data-del-tpl]");

        if (useBtn) applyTemplate(useBtn.dataset.useTpl);
        if (delBtn) {
            const id = delBtn.dataset.delTpl;
            saveTemplates(getTemplates().filter((t) => String(t.id) !== String(id)));
            renderTemplates();
            showToast("تم حذف القالب.");
        }
    });

    $("expenseForm").addEventListener("submit", handleExpenseSubmit);
    $("cancelEditBtn").addEventListener("click", resetExpenseForm);
    $("exportBtn")?.addEventListener("click", exportPDF);
    $("toastUndoBtn")?.addEventListener("click", undoDelete);
    $("deleteAllBtn")?.addEventListener("click", removeAllFilteredExpenses);

    $("expenseList").addEventListener("click", (e) => {
        const edit = e.target.closest("[data-edit]");
        const del = e.target.closest("[data-delete]");
        if (edit) startEdit(edit.dataset.edit);
        if (del) removeExpense(del.dataset.delete);
    });

    document.querySelectorAll(".filter-tab").forEach((button) => {
        button.addEventListener("click", () => {
            document.querySelectorAll(".filter-tab").forEach((b) =>
                b.classList.remove("active")
            );
            button.classList.add("active");
            activePeriod = button.dataset.period;
            customRange = null;
            $("fromDate").value = "";
            $("toDate").value = "";
            renderExpenses();
        });
    });

    $("searchInput").addEventListener("input", renderExpenses);
    $("monthFilter").addEventListener("change", renderExpenses);
    $("categoryFilter").addEventListener("change", renderExpenses);
    $("paymentFilter").addEventListener("change", renderExpenses);
    $("sortFilter").addEventListener("change", renderExpenses);

    $("applyRangeBtn").addEventListener("click", () => {
        const from = $("fromDate").value;
        const to = $("toDate").value;
        if (from && to && from > to) {
            showToast("تاريخ البداية يجب أن يسبق تاريخ النهاية.", "warning");
            return;
        }
        customRange = from || to ? { from, to } : null;
        document.querySelectorAll(".filter-tab").forEach((b) =>
            b.classList.remove("active")
        );
        renderExpenses();
    });

    $("clearRangeBtn").addEventListener("click", () => {
        $("fromDate").value = "";
        $("toDate").value = "";
        customRange = null;
        activePeriod = "all";
        document.querySelectorAll(".filter-tab").forEach((b) => {
            b.classList.toggle("active", b.dataset.period === "all");
        });
        renderExpenses();
    });
}

// =========================================================
// تشغيل التطبيق
// =========================================================

async function init() {
    initThemeAndRate();
    initDateLabels();
    populateCategorySelects();
    renderTemplates();
    $("expenseDate").value = localDateTimeValue();
    setupEvents();

    try {
        db = await openDatabase();
        expenses = await getAllExpenses();
        renderAll();
    } catch (error) {
        console.error(error);
        showToast("تعذر تشغيل قاعدة البيانات المحلية في هذا المتصفح.", "error");
    }

    if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
        navigator.serviceWorker
            .register("./sw.js")
            .catch((err) => console.warn("Service worker:", err));
    }
}

document.addEventListener("DOMContentLoaded", init);