/**
 * Pure logic for the offline budget app.
 *
 * No DOM, no storage, no side effects: every function takes what it needs as
 * arguments so it can be tested in isolation. The browser loads this as a
 * global (`window.BudgetCore`); Node loads it via `require`.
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

  function defaultState() {
    return {
      rate: DEFAULT_RATE,
      mainCurrency: DEFAULT_CURRENCY,
      altCurrency: DEFAULT_ALT_CURRENCY,
      entries: [],
      reportedDates: []
    };
  }

  function normalizeRate(value) {
    const n = Number(value);
    if (!isFinite(n) || n < 0) return DEFAULT_RATE;
    return n;
  }

  // Currency labels are short, user-facing text (e.g. MUR, USD, $, Ar).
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

  // A pocket is funded by moving money out of the big pot into a dated
  // `to_pocket` entry. Expenses never reduce the big pot directly: they only
  // consume that day's pocket.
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
    const pocket = getPocketForDate(state, date);
    if (pocket === null) return 'Set a pocket for this date before adding an expense.';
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
    // Each save adds another tranche to that day's pocket. Use `null` to clear.
    state.entries.push(makeEntry('to_pocket', n, 'Daily pocket', date, uid(), Date.now()));
    return null;
  }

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

  function todayISO(date) {
    const d = date instanceof Date ? date : new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function parseAmount(value) {
    const n = Number(value);
    if (!isFinite(n)) return NaN;
    return Math.round((n + Number.EPSILON) * 100) / 100;
  }

  function formatNumber(n) {
    const safe = isFinite(n) ? n : 0;
    const rounded = Math.round((safe + Number.EPSILON) * 100) / 100;
    const abs = Math.abs(rounded);
    const opts = Number.isInteger(abs)
      ? { maximumFractionDigits: 0 }
      : { minimumFractionDigits: 0, maximumFractionDigits: 2 };
    return abs.toLocaleString('en-US', opts);
  }

  function formatMur(amount, currency) {
    return formatNumber(amount) + ' ' + normalizeCurrency(currency, DEFAULT_CURRENCY);
  }

  function formatAr(murAmount, rate, currency) {
    const mur = Number(murAmount);
    const safeMur = isFinite(mur) ? mur : 0;
    const r = Number(rate);
    const safeRate = isFinite(r) ? r : 0;
    return formatNumber(safeMur * safeRate) + ' ' + normalizeCurrency(currency, DEFAULT_ALT_CURRENCY);
  }

  function formatRateNumber(rate) {
    const n = Number(rate);
    if (!isFinite(n)) return String(DEFAULT_RATE);
    return formatNumber(n);
  }

  function formatDate(iso, locale) {
    if (!iso || typeof iso !== 'string') return '';
    const parts = iso.split('-');
    if (parts.length !== 3) return iso;
    const y = Number(parts[0]);
    const m = Number(parts[1]);
    const d = Number(parts[2]);
    if (!y || !m || !d || m < 1 || m > 12 || d < 1 || d > 31) return iso;
    const dt = new Date(y, m - 1, d);
    if (isNaN(dt.getTime())) return iso;
    return dt.toLocaleDateString(locale || 'en-GB', {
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

  function computeTotals(entries, today) {
    let topups = 0;
    let expenses = 0;
    let toSavings = 0;
    let fromSavings = 0;
    let toPocket = 0;
    let spentToday = 0;
    const spentByDate = Object.create(null);
    const pocketByDate = Object.create(null);

    for (const e of entries || []) {
      const amt = Number(e.amount) || 0;
      if (e.type === 'topup') topups += amt;
      else if (e.type === 'expense') {
        expenses += amt;
        if (e.date === today) spentToday += amt;
        if (typeof e.date === 'string' && e.date) {
          spentByDate[e.date] = (spentByDate[e.date] || 0) + amt;
        }
      } else if (e.type === 'to_savings') toSavings += amt;
      else if (e.type === 'from_savings') fromSavings += amt;
      else if (e.type === 'to_pocket') {
        toPocket += amt;
        if (typeof e.date === 'string' && e.date) {
          pocketByDate[e.date] = (pocketByDate[e.date] || 0) + amt;
        }
      }
    }

    // Backward compat: before pockets existed, expenses reduced the pot directly.
    // After pockets, money leaves the pot when the pocket is funded (`to_pocket`).
    // For legacy/unfunded spending (no pocket for that day, or overspend beyond the
    // pocket), deduct only the unfunded excess so we never double-deduct funded expenses.
    let unfundedExpenses = 0;
    let returnedUnused = 0;
    const dates = new Set(Object.keys(spentByDate).concat(Object.keys(pocketByDate)));
    for (const date of dates) {
      const spent = spentByDate[date] || 0;
      const pocket = pocketByDate[date] || 0;
      unfundedExpenses += Math.max(0, spent - pocket);
      if (typeof today === 'string' && date < today) {
        returnedUnused += Math.max(0, pocket - spent);
      }
    }

    return {
      topups,
      expenses,
      toSavings,
      fromSavings,
      toPocket,
      spentToday,
      pot: round2(topups - toPocket - toSavings + fromSavings - unfundedExpenses + returnedUnused),
      savings: round2(toSavings - fromSavings)
    };
  }

  // Average daily expense spending across days that have at least one expense.
  // Excludes `excludeDate` (typically today) so today's spending is compared
  // against prior spending habits, not against itself.
  function averageDailySpending(entries, excludeDate) {
    const totals = Object.create(null);
    for (const e of entries || []) {
      if (!e || e.type !== 'expense') continue;
      if (typeof e.date !== 'string' || !e.date) continue;
      if (excludeDate && e.date === excludeDate) continue;
      const amt = Number(e.amount) || 0;
      totals[e.date] = (totals[e.date] || 0) + amt;
    }
    const days = Object.keys(totals);
    if (days.length === 0) return 0;
    let sum = 0;
    for (const day of days) sum += totals[day];
    return round2(sum / days.length);
  }

  function round2(n) {
    return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  }

  // Returns an alert object when today's spending reaches the threshold
  // (default 60%) of the pocket (preferred) or average daily spending.
  // Returns null when there is no meaningful baseline or spending is below
  // the threshold.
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
    return e.note && e.note.trim()
      ? `${typeLabel(e.type)} · ${date}`
      : date;
  }

  function latestPastDateWithEntries(entries, today) {
    const dates = (entries || [])
      .map((e) => e && e.date)
      .filter((d) => typeof d === 'string' && d < today);
    if (dates.length === 0) return null;
    dates.sort();
    return dates[dates.length - 1];
  }

  function markReportedState(state, date) {
    if (!Array.isArray(state.reportedDates)) state.reportedDates = [];
    if (date && state.reportedDates.indexOf(date) === -1) {
      state.reportedDates.push(date);
    }
    return state;
  }

  function makeEntry(type, amount, note, date, id, createdAt) {
    return {
      id: id || uid(),
      type: type,
      amount: amount,
      note: note || '',
      date: date,
      createdAt: typeof createdAt === 'number' ? createdAt : Date.now()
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
    markReportedState
  };
});
