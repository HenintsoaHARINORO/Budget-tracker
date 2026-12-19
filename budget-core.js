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
  const DEFAULT_RATE = 100; // 1 MUR = 100 Ar
  const VALID_TYPES = ['expense', 'topup', 'to_savings', 'from_savings'];

  function defaultState() {
    return { rate: DEFAULT_RATE, entries: [], reportedDates: [] };
  }

  function normalizeRate(value) {
    const n = Number(value);
    if (!isFinite(n) || n < 0) return DEFAULT_RATE;
    return n;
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

  function loadState(storage) {
    try {
      const raw = storage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return defaultState();
      return {
        rate: normalizeRate(parsed.rate),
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

  function formatMur(amount) {
    return formatNumber(amount) + ' MUR';
  }

  function formatAr(murAmount, rate) {
    const mur = Number(murAmount);
    const safeMur = isFinite(mur) ? mur : 0;
    const r = Number(rate);
    const safeRate = isFinite(r) ? r : 0;
    return formatNumber(safeMur * safeRate) + ' Ar';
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
    let spentToday = 0;

    for (const e of entries || []) {
      const amt = Number(e.amount) || 0;
      if (e.type === 'topup') topups += amt;
      else if (e.type === 'expense') {
        expenses += amt;
        if (e.date === today) spentToday += amt;
      } else if (e.type === 'to_savings') toSavings += amt;
      else if (e.type === 'from_savings') fromSavings += amt;
    }

    return {
      topups,
      expenses,
      toSavings,
      fromSavings,
      spentToday,
      pot: topups - expenses - toSavings + fromSavings,
      savings: toSavings - fromSavings
    };
  }

  function typeLabel(type) {
    switch (type) {
      case 'expense': return 'Expense';
      case 'topup': return 'Top up';
      case 'to_savings': return 'To savings';
      case 'from_savings': return 'From savings';
      default: return 'Entry';
    }
  }

  function amountPrefix(type) {
    return (type === 'expense' || type === 'to_savings') ? '− ' : '+ ';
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
    isValidEntry,
    loadState,
    saveState,
    uid,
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
