/**
 * Pure logic for the offline budget app.
 *
 * No DOM, no storage, no side effects. The browser loads this as
 * `window.BudgetCore`; Node loads it via `require`.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.BudgetCore = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const STORAGE_KEY = 'budget.offline.v1';
  const DEFAULT_RATE = 100; // 1 MUR = 100 Ar by default
  const DEFAULT_CURRENCY = 'MUR';
  const DEFAULT_ALT_CURRENCY = 'Ar';
  const VALID_TYPES = ['expense', 'topup', 'to_savings', 'from_savings', 'to_pocket'];

  // First matching rule wins. Edit the keywords to suit your notes.
  const CATEGORY_RULES = [
    ['Transport', /\b(metro|fare|bus|taxi|frais|port louis|quatre born\w*|rose hill|fuel|petrol)\b/i],
    ['Food', /\b(lunch|dinner|breakfast|food|fruits?|pommes?|bananas?|garlic|citron|tomato\w*|kotomila|croquette|cheddar|chicken|tagliatelle|crevette|creme|coffee|cafe|groceries)\b/i],
    ['Bills', /\b(rent|electricity|water|internet|phone|bill)\b/i],
    ['Health', /\b(pharmacy|doctor|medicine)\b/i],
    ['Shopping', /\b(shoes?|clothes|mall|shopping)\b/i],
    ['Entertainment', /\b(cinema|movie|concert|games?)\b/i],
    ['Education', /\b(school|books?|course|tuition)\b/i],
    ['Family', /\b(dada|neny|family)\b/i]
  ];

  function defaultState() {
    return {
      rate: DEFAULT_RATE,
      mainCurrency: DEFAULT_CURRENCY,
      altCurrency: DEFAULT_ALT_CURRENCY,
      entries: [],
      reportedDates: []
    };
  }

  function round2(n) {
    return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  }

  function normalizeRate(value) {
    const n = Number(value);
    if (!isFinite(n) || n < 0) return DEFAULT_RATE;
    return n;
  }

  function normalizeCurrency(value, fallback) {
    if (typeof value !== 'string') return fallback;
    const label = value.trim().slice(0, 8);
    return label || fallback;
  }

  function isValidEntry(e) {
    return !!e
      && typeof e === 'object'
      && typeof e.id === 'string'
      && VALID_TYPES.indexOf(e.type) !== -1
      && typeof e.amount === 'number'
      && isFinite(e.amount)
      && e.amount >= 0
      && typeof e.date === 'string'
      && typeof e.note === 'string';
  }

  // ---------- Totals and pocket ----------

  // Money leaves the pot when a pocket is funded. Expenses use up that day's
  // pocket; only spending beyond it comes out of the pot. Unused pocket money
  // from days before `today` returns to the pot.
  function computeTotals(entries, today) {
    let topups = 0, expenses = 0, toSavings = 0, fromSavings = 0, toPocket = 0, spentToday = 0;
    const days = Object.create(null);
    const dayOf = (date) => days[date] || (days[date] = { spent: 0, pocket: 0 });

    for (const e of entries || []) {
      const amt = Number(e.amount) || 0;
      if (e.type === 'topup') topups += amt;
      else if (e.type === 'to_savings') toSavings += amt;
      else if (e.type === 'from_savings') fromSavings += amt;
      else if (e.type === 'to_pocket') {
        toPocket += amt;
        dayOf(e.date).pocket += amt;
      } else if (e.type === 'expense') {
        expenses += amt;
        if (e.date === today) spentToday += amt;
        dayOf(e.date).spent += amt;
      }
    }

    let unfunded = 0;
    let returned = 0;
    for (const date of Object.keys(days)) {
      const d = days[date];
      unfunded += Math.max(0, d.spent - d.pocket);
      if (typeof today === 'string' && date < today) {
        returned += Math.max(0, d.pocket - d.spent);
      }
    }

    return {
      topups,
      expenses,
      toSavings,
      fromSavings,
      toPocket,
      spentToday,
      pot: round2(topups - toPocket - toSavings + fromSavings - unfunded + returned),
      savings: round2(toSavings - fromSavings)
    };
  }

  function getPocketForDate(state, date) {
    if (!state || !date || typeof date !== 'string') return null;
    let total = 0;
    let found = false;
    for (const e of state.entries || []) {
      if (!e || e.type !== 'to_pocket' || e.date !== date) continue;
      const n = Number(e.amount);
      if (!isFinite(n) || n < 0) continue;
      total += n;
      found = true;
    }
    return found ? round2(total) : null;
  }

  function pocketRemainingForDate(state, date) {
    const pocket = getPocketForDate(state, date);
    if (pocket === null) return null;
    const spent = computeTotals(state.entries, date).spentToday;
    return Math.max(0, round2(pocket - spent));
  }

  function expenseBlockReason(state, date) {
    if (getPocketForDate(state, date) === null) {
      return 'Set a pocket for this date before adding an expense.';
    }
    if (pocketRemainingForDate(state, date) === 0) {
      return 'Pocket already used for today. Set a new pocket to add more expenses.';
    }
    return null;
  }

  function pocketFundError(state, amount) {
    if (amount === null || amount === undefined || amount === '') return null;
    const n = Number(amount);
    if (!isFinite(n) || n < 0) return null;
    const pot = computeTotals(state.entries, todayISO()).pot;
    if (n > pot) return 'Not enough in your pot for this pocket.';
    return null;
  }

  function setPocketForDate(state, date, amount) {
    if (!state || !date || typeof date !== 'string') return 'Invalid pocket date.';
    if (!Array.isArray(state.entries)) state.entries = [];

    let n = null;
    if (amount !== null && amount !== undefined && amount !== '') {
      const parsed = Number(amount);
      if (isFinite(parsed) && parsed >= 0) n = round2(parsed);
    }
    if (n === null) {
      state.entries = state.entries.filter((e) => !e || e.type !== 'to_pocket' || e.date !== date);
      return null;
    }
    const fundError = pocketFundError(state, n);
    if (fundError) return fundError;
    state.entries.push(makeEntry('to_pocket', n, 'Daily pocket', date, uid(), Date.now()));
    return null;
  }

  // ---------- Storage ----------

  function loadState(storage) {
    try {
      const raw = storage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return defaultState();
      return {
        rate: normalizeRate(parsed.rate),
        mainCurrency: normalizeCurrency(parsed.mainCurrency, DEFAULT_CURRENCY),
        altCurrency: normalizeCurrency(parsed.altCurrency, DEFAULT_ALT_CURRENCY),
        entries: Array.isArray(parsed.entries) ? parsed.entries.filter(isValidEntry) : [],
        reportedDates: Array.isArray(parsed.reportedDates)
          ? parsed.reportedDates.filter((d) => typeof d === 'string')
          : []
      };
    } catch {
      return defaultState();
    }
  }

  function saveState(storage, state) {
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  function uid(now, random, randomUUID) {
    const uuid = randomUUID !== undefined
      ? (typeof randomUUID === 'function' ? randomUUID : null)
      : (typeof crypto !== 'undefined' && crypto && typeof crypto.randomUUID === 'function'
        ? () => crypto.randomUUID()
        : null);
    if (uuid) return uuid();
    const n = typeof now === 'number' ? now : Date.now();
    const r = typeof random === 'number' ? random : Math.random();
    return 'e_' + n.toString(36) + '_' + r.toString(36).slice(2, 9);
  }

  // ---------- Dates and formatting ----------

  function todayISO(date) {
    const d = date instanceof Date ? date : new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function parseISO(iso) {
    if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
    const [y, m, d] = iso.split('-').map(Number);
    const date = new Date(y, m - 1, d);
    return todayISO(date) === iso ? date : null;
  }

  function parseAmount(value) {
    const n = Number(value);
    if (!isFinite(n)) return NaN;
    return round2(n);
  }

  function formatNumber(n) {
    const safe = isFinite(n) ? n : 0;
    const abs = Math.abs(round2(safe));
    return abs.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  }

  function formatMur(amount, currency) {
    return formatNumber(amount) + ' ' + normalizeCurrency(currency, DEFAULT_CURRENCY);
  }

  function formatAr(murAmount, rate, currency) {
    const mur = Number(murAmount);
    const r = Number(rate);
    const value = (isFinite(mur) ? mur : 0) * (isFinite(r) ? r : 0);
    return formatNumber(value) + ' ' + normalizeCurrency(currency, DEFAULT_ALT_CURRENCY);
  }

  function formatRateNumber(rate) {
    const n = Number(rate);
    if (!isFinite(n)) return String(DEFAULT_RATE);
    return formatNumber(n);
  }

  function formatDate(iso, locale) {
    if (!iso || typeof iso !== 'string') return '';
    const date = parseISO(iso);
    if (!date) return iso;
    return date.toLocaleDateString(locale || 'en-GB', {
      day: 'numeric', month: 'short', year: 'numeric'
    });
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // ---------- Alerts ----------

  function averageDailySpending(entries, excludeDate) {
    const totals = Object.create(null);
    for (const e of entries || []) {
      if (!e || e.type !== 'expense') continue;
      if (typeof e.date !== 'string' || !e.date) continue;
      if (excludeDate && e.date === excludeDate) continue;
      totals[e.date] = (totals[e.date] || 0) + (Number(e.amount) || 0);
    }
    const days = Object.keys(totals);
    if (days.length === 0) return 0;
    let sum = 0;
    for (const day of days) sum += totals[day];
    return round2(sum / days.length);
  }

  function dailySpendAlert(spentToday, baselineAmount, thresholdRatio, mode) {
    const spent = Number(spentToday) || 0;
    const baseline = Number(baselineAmount) || 0;
    const threshold = typeof thresholdRatio === 'number' ? thresholdRatio : 0.6;
    if (baseline <= 0 || spent <= 0) return null;
    const ratio = spent / baseline;
    if (ratio < threshold) return null;
    return {
      ratio,
      percent: Math.round(ratio * 100),
      thresholdPercent: Math.round(threshold * 100),
      level: ratio >= 1 ? 'high' : 'warning',
      mode: mode === 'pocket' ? 'pocket' : 'average'
    };
  }

  // ---------- Entries ----------

  function typeLabel(type) {
    switch (type) {
      case 'expense': return 'Expense';
      case 'topup': return 'Top up';
      case 'to_savings': return 'To savings';
      case 'from_savings': return 'From savings';
      case 'to_pocket': return 'To pocket';
      default: return 'Entry';
    }
  }

  function amountPrefix(type) {
    return (type === 'expense' || type === 'to_savings' || type === 'to_pocket') ? '− ' : '+ ';
  }

  function sortEntries(entries) {
    return (entries || []).slice().sort((a, b) => {
      const byDate = String(b.date || '').localeCompare(String(a.date || ''));
      if (byDate !== 0) return byDate;
      return (b.createdAt || 0) - (a.createdAt || 0);
    });
  }

  function entryTitle(e) {
    return e.note && e.note.trim() ? e.note.trim() : typeLabel(e.type);
  }

  function entryMeta(e, locale) {
    const date = formatDate(e.date, locale);
    return e.note && e.note.trim() ? `${typeLabel(e.type)} · ${date}` : date;
  }

  function latestPastDateWithEntries(entries, today) {
    const dates = (entries || [])
      .map((e) => e && e.date)
      .filter((d) => typeof d === 'string' && d < today)
      .sort();
    return dates.length ? dates[dates.length - 1] : null;
  }

  function markReportedState(state, date) {
    if (!Array.isArray(state.reportedDates)) state.reportedDates = [];
    if (date && state.reportedDates.indexOf(date) === -1) state.reportedDates.push(date);
    return state;
  }

  function makeEntry(type, amount, note, date, id, createdAt) {
    return {
      id: id || uid(),
      type,
      amount,
      note: note || '',
      date,
      createdAt: typeof createdAt === 'number' ? createdAt : Date.now()
    };
  }

  // ---------- Reports ----------

  function classifyExpense(entryOrNote) {
    const note = typeof entryOrNote === 'string'
      ? entryOrNote
      : (entryOrNote && entryOrNote.note) || '';
    const rule = CATEGORY_RULES.find((r) => r[1].test(note.normalize('NFD').replace(/[\u0300-\u036f]/g, '')));
    return rule ? rule[0] : 'Other';
  }

  // Monday to Sunday.
  function weekRange(anchor) {
    const date = parseISO(anchor);
    if (!date) return null;
    const y = date.getFullYear();
    const m = date.getMonth();
    const monday = date.getDate() - ((date.getDay() + 6) % 7);
    return {
      start: todayISO(new Date(y, m, monday)),
      end: todayISO(new Date(y, m, monday + 6))
    };
  }

  function monthRange(anchor) {
    const date = parseISO(anchor);
    if (!date) return null;
    const y = date.getFullYear();
    const m = date.getMonth();
    return {
      start: todayISO(new Date(y, m, 1)),
      end: todayISO(new Date(y, m + 1, 0))
    };
  }

  function shiftPeriod(type, anchor, delta) {
    const date = parseISO(anchor);
    if (!date || (type !== 'week' && type !== 'month')) return null;
    const y = date.getFullYear();
    const m = date.getMonth();
    return todayISO(type === 'week'
      ? new Date(y, m, date.getDate() + 7 * delta)
      : new Date(y, m + delta, 1));
  }

  function buildPeriodReport(entries, type, anchor) {
    if (type !== 'week' && type !== 'month') return null;
    const range = type === 'week' ? weekRange(anchor) : monthRange(anchor);
    if (!range) return null;

    const daily = [];
    const byDate = Object.create(null);
    const cursor = parseISO(range.start);
    while (todayISO(cursor) <= range.end) {
      const day = { date: todayISO(cursor), spent: 0 };
      daily.push(day);
      byDate[day.date] = day;
      cursor.setDate(cursor.getDate() + 1);
    }

    let spent = 0, topups = 0, saved = 0, transactions = 0;
    const totals = Object.create(null);
    for (const e of entries || []) {
      if (!e || !byDate[e.date]) continue;
      const amt = Number(e.amount) || 0;
      if (e.type === 'topup') topups += amt;
      else if (e.type === 'to_savings') saved += amt;
      else if (e.type === 'from_savings') saved -= amt;
      else if (e.type === 'expense') {
        spent += amt;
        transactions += 1;
        byDate[e.date].spent = round2(byDate[e.date].spent + amt);
        const category = classifyExpense(e);
        totals[category] = (totals[category] || 0) + amt;
      }
    }

    const categories = Object.keys(totals)
      .map((category) => ({
        category,
        amount: round2(totals[category]),
        percent: spent > 0 ? Math.round((totals[category] / spent) * 100) : 0
      }))
      .sort((a, b) => b.amount - a.amount);

    return {
      type,
      start: range.start,
      end: range.end,
      spent: round2(spent),
      topups: round2(topups),
      saved: round2(saved),
      transactions,
      daily,
      categories
    };
  }

  return {
    STORAGE_KEY,
    DEFAULT_RATE,
    VALID_TYPES,
    defaultState,
    normalizeRate,
    normalizeCurrency,
    isValidEntry,
    getPocketForDate,
    pocketRemainingForDate,
    expenseBlockReason,
    pocketFundError,
    setPocketForDate,
    loadState,
    saveState,
    uid,
    averageDailySpending,
    dailySpendAlert,
    round2,
    todayISO,
    parseAmount,
    formatNumber,
    formatMur,
    formatAr,
    formatRateNumber,
    formatDate,
    escapeHtml,
    computeTotals,
    typeLabel,
    amountPrefix,
    sortEntries,
    entryTitle,
    entryMeta,
    makeEntry,
    latestPastDateWithEntries,
    markReportedState,
    classifyExpense,
    weekRange,
    monthRange,
    shiftPeriod,
    buildPeriodReport
  };
});