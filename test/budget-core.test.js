'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../budget-core.js');

const entry = (overrides) => Object.assign({
  id: 'e1',
  type: 'topup',
  amount: 10,
  note: '',
  date: '2026-12-19',
  createdAt: 1
}, overrides);

const storageWith = (raw) => ({
  getItem() { return raw; },
  setItem() {}
});

test('defaultState() returns an empty local-only state with the default rate', () => {
  const s = C.defaultState();
  assert.deepEqual(s, {
    rate: 100, mainCurrency: 'MUR', altCurrency: 'Ar', entries: [], reportedDates: []
  });
  assert.notEqual(s.entries, C.defaultState().entries, 'fresh array each call');
});

test('normalizeRate() accepts valid rates and falls back for invalid ones', () => {
  assert.equal(C.normalizeRate(0), 0);
  assert.equal(C.normalizeRate(100), 100);
  assert.equal(C.normalizeRate('250.5'), 250.5);
  assert.equal(C.normalizeRate(-1), 100);
  assert.equal(C.normalizeRate('abc'), 100);
  assert.equal(C.normalizeRate(undefined), 100);
  assert.equal(C.normalizeRate(Infinity), 100);
});

test('normalizeCurrency() trims, limits length and falls back for invalid labels', () => {
  assert.equal(C.normalizeCurrency(' USD ', 'MUR'), 'USD');
  assert.equal(C.normalizeCurrency('Malagasy Ariary', 'Ar'), 'Malagasy');
  assert.equal(C.normalizeCurrency('', 'MUR'), 'MUR');
  assert.equal(C.normalizeCurrency('   ', 'MUR'), 'MUR');
  assert.equal(C.normalizeCurrency(null, 'Ar'), 'Ar');
  assert.equal(C.normalizeCurrency(42, 'Ar'), 'Ar');
});

test('isValidEntry() validates every required field and allowed type', () => {
  assert.equal(C.isValidEntry(entry()), true);
  for (const type of C.VALID_TYPES) {
    assert.equal(C.isValidEntry(entry({ type })), true, type);
  }
  assert.equal(C.isValidEntry(null), false);
  assert.equal(C.isValidEntry({}), false);
  assert.equal(C.isValidEntry(entry({ id: undefined })), false);
  assert.equal(C.isValidEntry(entry({ id: 1 })), false);
  assert.equal(C.isValidEntry(entry({ type: 'refund' })), false);
  assert.equal(C.isValidEntry(entry({ amount: -1 })), false);
  assert.equal(C.isValidEntry(entry({ amount: NaN })), false);
  assert.equal(C.isValidEntry(entry({ amount: '10' })), false);
  assert.equal(C.isValidEntry(entry({ date: undefined })), false);
  assert.equal(C.isValidEntry(entry({ note: undefined })), false);
});

test('loadState() returns defaults for empty/corrupt storage', () => {
  assert.deepEqual(C.loadState(storageWith(null)), C.defaultState());
  assert.deepEqual(C.loadState(storageWith('')), C.defaultState());
  assert.deepEqual(C.loadState(storageWith('not json')), C.defaultState());
  assert.deepEqual(C.loadState(storageWith('null')), C.defaultState());
  assert.deepEqual(C.loadState({ getItem() { throw new Error('blocked'); } }), C.defaultState());
});

test('loadState() reads rate and filters invalid entries', () => {
  const raw = JSON.stringify({
    rate: '200',
    entries: [entry(), entry({ id: 'bad', amount: -5 }), null, 'x']
  });
  const loaded = C.loadState(storageWith(raw));
  assert.equal(loaded.rate, 200);
  assert.deepEqual(loaded.entries, [entry()]);
  assert.deepEqual(loaded.reportedDates, []);
});

test('loadState() defaults entries when the field is not an array', () => {
  const loaded = C.loadState(storageWith(JSON.stringify({ rate: 50, entries: {} })));
  assert.deepEqual(loaded, {
    rate: 50, mainCurrency: 'MUR', altCurrency: 'Ar', entries: [], reportedDates: []
  });
});

test('loadState() reads configured currencies and defaults missing ones', () => {
  const loaded = C.loadState(storageWith(JSON.stringify({
    rate: 280, mainCurrency: ' USD ', altCurrency: '', entries: []
  })));
  assert.equal(loaded.mainCurrency, 'USD');
  assert.equal(loaded.altCurrency, 'Ar');

  const old = C.loadState(storageWith(JSON.stringify({ rate: 100, entries: [] })));
  assert.equal(old.mainCurrency, 'MUR');
  assert.equal(old.altCurrency, 'Ar');
});

test('loadState() keeps valid reported daily dates', () => {
  const loaded = C.loadState(storageWith(JSON.stringify({
    rate: 100, entries: [], reportedDates: ['2026-12-18', 5, null, '2026-12-19']
  })));
  assert.deepEqual(loaded.reportedDates, ['2026-12-18', '2026-12-19']);
});

test('saveState() writes the exact JSON state under the storage key', () => {
  let written;
  const storage = { setItem(k, v) { written = { k, v }; } };
  const state = { rate: 123, entries: [entry()] };
  C.saveState(storage, state);
  assert.equal(written.k, C.STORAGE_KEY);
  assert.deepEqual(JSON.parse(written.v), state);
});

test('uid() returns a unique id, using randomUUID when supplied', () => {
  const a = C.uid(1, 0.123456789, null);
  const b = C.uid(1, 0.987654321, null);
  assert.match(a, /^e_/);
  assert.notEqual(a, b);

  assert.equal(C.uid(1, 0.1, () => 'uuid-123'), 'uuid-123');
  assert.ok(typeof C.uid() === 'string');
});

test('todayISO() formats local dates as YYYY-MM-DD', () => {
  assert.equal(C.todayISO(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
  assert.equal(C.todayISO(new Date(2026, 11, 19, 0, 1)), '2026-12-19');
  assert.match(C.todayISO(), /^\d{4}-\d{2}-\d{2}$/);
});

test('parseAmount() rounds to cents and returns NaN for non-numbers', () => {
  assert.equal(C.parseAmount('10'), 10);
  assert.equal(C.parseAmount('10.126'), 10.13);
  assert.equal(C.parseAmount(10.005), 10.01);
  assert.equal(C.parseAmount(''), 0);
  assert.ok(Number.isNaN(C.parseAmount('abc')));
  assert.ok(Number.isNaN(C.parseAmount(Infinity)));
});

test('formatNumber() formats integers and cents with grouped digits', () => {
  assert.equal(C.formatNumber(1000), '1,000');
  assert.equal(C.formatNumber(1234.5), '1,234.5');
  assert.equal(C.formatNumber(1234.567), '1,234.57');
  assert.equal(C.formatNumber(-5), '5', 'sign handled by callers');
  assert.equal(C.formatNumber(NaN), '0');
});

test('formatMur() renders a MUR string with sign handled outside', () => {
  assert.equal(C.formatMur(0), '0 MUR');
  assert.equal(C.formatMur(1500), '1,500 MUR');
  assert.equal(C.formatMur(12.34), '12.34 MUR');
  assert.ok(Number.isNaN(C.parseAmount('x')) && C.formatMur(NaN) === '0 MUR');
  assert.equal(C.formatMur(1500, 'USD'), '1,500 USD');
  assert.equal(C.formatMur(12.34, '$'), '12.34 $');
});

test('formatAr() multiplies MUR by the configured rate', () => {
  assert.equal(C.formatAr(1, 100), '100 Ar');
  assert.equal(C.formatAr(50, 100), '5,000 Ar');
  assert.equal(C.formatAr(2.5, 100), '250 Ar');
  assert.equal(C.formatAr(10, 0), '0 Ar');
  assert.equal(C.formatAr(10, undefined), '0 Ar');
  assert.equal(C.formatAr(10, 12.5), '125 Ar');
  assert.equal(C.formatAr(10, 280, 'FMG'), '2,800 FMG');
  assert.equal(C.formatAr(10, 100, ''), '1,000 Ar', 'blank label falls back');
});

test('formatRateNumber() shows the rate without a currency symbol', () => {
  assert.equal(C.formatRateNumber(100), '100');
  assert.equal(C.formatRateNumber(12.5), '12.5');
  assert.equal(C.formatRateNumber('1000'), '1,000');
  assert.equal(C.formatRateNumber('bad'), '100');
});

test('formatDate() parses ISO dates and falls back on junk', () => {
  assert.equal(C.formatDate('2026-12-19'), '19 Dec 2026');
  assert.equal(C.formatDate('2026-12-19', 'en-US'), 'Dec 19, 2026');
  assert.equal(C.formatDate(''), '');
  assert.equal(C.formatDate('junk'), 'junk');
  assert.equal(C.formatDate('2026-13-01'), '2026-13-01');
});

test('escapeHtml() neutralises user-entered notes', () => {
  assert.equal(C.escapeHtml('a<b>&"\'z'), 'a&lt;b&gt;&amp;&quot;&#39;z');
  assert.equal(C.escapeHtml('<img src=x onerror=alert(1)>'), '&lt;img src=x onerror=alert(1)&gt;');
  assert.equal(C.escapeHtml(123), '123');
});

test('computeTotals() derives pot, savings and spent-today correctly', () => {
  const entries = [
    entry({ id: '1', type: 'topup', amount: 100 }),
    entry({ id: '2', type: 'expense', amount: 20, date: '2026-12-19' }),
    entry({ id: '3', type: 'expense', amount: 5, date: '2026-12-18' }),
    entry({ id: '4', type: 'to_savings', amount: 30 }),
    entry({ id: '5', type: 'from_savings', amount: 10 })
  ];
  const t = C.computeTotals(entries, '2026-12-19');
  assert.deepEqual(t, {
    topups: 100,
    expenses: 25,
    toSavings: 30,
    fromSavings: 10,
    toPocket: 0,
    spentToday: 20,
    pot: 55,   // legacy (no to_pocket): 100 - 25 (unfunded expenses) - 30 + 10
    savings: 20 // 30 - 10
  });
});

test('computeTotals() handles an empty list', () => {
  assert.deepEqual(C.computeTotals([], '2026-12-19'), {
    topups: 0, expenses: 0, toSavings: 0, fromSavings: 0, toPocket: 0,
    spentToday: 0, pot: 0, savings: 0
  });
});

test('typeLabel() maps each internal type to a human label', () => {
  assert.equal(C.typeLabel('expense'), 'Expense');
  assert.equal(C.typeLabel('topup'), 'Top up');
  assert.equal(C.typeLabel('to_savings'), 'To savings');
  assert.equal(C.typeLabel('from_savings'), 'From savings');
  assert.equal(C.typeLabel('to_pocket'), 'To pocket');
  assert.equal(C.typeLabel('unknown'), 'Entry');
});

test('amountPrefix() uses minus for money leaving a pot', () => {
  assert.equal(C.amountPrefix('expense'), '− ');
  assert.equal(C.amountPrefix('to_savings'), '− ');
  assert.equal(C.amountPrefix('to_pocket'), '− ');
  assert.equal(C.amountPrefix('topup'), '+ ');
  assert.equal(C.amountPrefix('from_savings'), '+ ');
});

test('sortEntries() orders by date then createdAt, newest first', () => {
  const input = [
    entry({ id: 'a', date: '2026-12-17', createdAt: 5 }),
    entry({ id: 'b', date: '2026-12-19', createdAt: 1 }),
    entry({ id: 'c', date: '2026-12-19', createdAt: 3 })
  ];
  assert.deepEqual(C.sortEntries(input).map((e) => e.id), ['c', 'b', 'a']);
  assert.deepEqual(input.map((e) => e.id), ['a', 'b', 'c'], 'does not mutate input');
});

test('entryTitle() uses the note or falls back to the type label', () => {
  assert.equal(C.entryTitle(entry({ note: '  Lunch  ' })), 'Lunch');
  assert.equal(C.entryTitle(entry({ note: '  ' })), 'Top up');
  assert.equal(C.entryTitle(entry({ note: '' })), 'Top up');
});

test('entryMeta() includes the type only for custom notes', () => {
  assert.equal(C.entryMeta(entry({ type: 'expense', note: 'Lunch', date: '2026-12-19' })), 'Expense · 19 Dec 2026');
  assert.equal(C.entryMeta(entry({ note: '', date: '2026-12-19' })), '19 Dec 2026');
});

test('latestPastDateWithEntries() finds the most recent day needing a report', () => {
  const entries = [
    entry({ date: '2026-12-19' }),
    entry({ date: '2026-12-17' }),
    entry({ date: '2026-12-18' })
  ];
  assert.equal(C.latestPastDateWithEntries(entries, '2026-12-19'), '2026-12-18');
  assert.equal(C.latestPastDateWithEntries([entry({ date: '2026-12-19' })], '2026-12-19'), null);
  assert.equal(C.latestPastDateWithEntries([], '2026-12-19'), null);
});

test('markReportedState() records a date once', () => {
  const state = C.defaultState();
  C.markReportedState(state, '2026-12-18');
  C.markReportedState(state, '2026-12-18');
  assert.deepEqual(state.reportedDates, ['2026-12-18']);
  assert.equal(C.markReportedState(state, null), state);
});

test('makeEntry() builds a complete entry with injectable id/time', () => {
  const e = C.makeEntry('expense', 12.5, 'Taxi', '2026-12-19', 'fixed-id', 42);
  assert.deepEqual(e, {
    id: 'fixed-id', type: 'expense', amount: 12.5, note: 'Taxi', date: '2026-12-19', createdAt: 42
  });
  const auto = C.makeEntry('topup', 5, '', '2026-12-19');
  assert.ok(auto.id);
  assert.equal(typeof auto.createdAt, 'number');
  assert.equal(auto.note, '');
});

test('classifyExpense() categorises expenses from note keywords', () => {
  assert.equal(C.classifyExpense('Lunch with team'), 'Food');
  assert.equal(C.classifyExpense('Taxi to office'), 'Transport');
  assert.equal(C.classifyExpense('Electricity bill'), 'Bills');
  assert.equal(C.classifyExpense('New shoes at mall'), 'Shopping');
  assert.equal(C.classifyExpense('Pharmacy medicine'), 'Health');
  assert.equal(C.classifyExpense('Cinema movie'), 'Entertainment');
  assert.equal(C.classifyExpense('School books'), 'Education');
  assert.equal(C.classifyExpense('CAFÉ'), 'Food');
  assert.equal(C.classifyExpense({ note: 'Bus fare' }), 'Transport');
  assert.equal(C.classifyExpense(''), 'Other');
  assert.equal(C.classifyExpense('Miscellaneous'), 'Other');
  assert.equal(C.classifyExpense(null), 'Other');
});

test('weekRange() returns Monday through Sunday for any day in the week', () => {
  assert.deepEqual(C.weekRange('2026-12-23'), { start: '2026-12-21', end: '2026-12-27' });
  assert.deepEqual(C.weekRange('2026-12-21'), { start: '2026-12-21', end: '2026-12-27' });
  assert.deepEqual(C.weekRange('2026-12-27'), { start: '2026-12-21', end: '2026-12-27' });
  assert.deepEqual(C.weekRange('2026-12-28'), { start: '2026-12-28', end: '2027-01-03' });
  assert.equal(C.weekRange('bad'), null);
  assert.equal(C.weekRange(''), null);
});

test('monthRange() returns the full calendar month including leap years', () => {
  assert.deepEqual(C.monthRange('2026-12-23'), { start: '2026-12-01', end: '2026-12-31' });
  assert.deepEqual(C.monthRange('2024-02-10'), { start: '2024-02-01', end: '2024-02-29' });
  assert.deepEqual(C.monthRange('2026-02-01'), { start: '2026-02-01', end: '2026-02-28' });
  assert.equal(C.monthRange('2026-13-01'), null);
  assert.equal(C.monthRange(null), null);
});

test('shiftPeriod() moves by whole weeks or calendar months', () => {
  assert.equal(C.shiftPeriod('week', '2026-12-23', 1), '2026-12-30');
  assert.equal(C.shiftPeriod('week', '2026-12-30', -1), '2026-12-23');
  assert.equal(C.shiftPeriod('month', '2026-12-23', 1), '2027-01-01');
  assert.equal(C.shiftPeriod('month', '2026-01-31', -1), '2025-12-01');
  assert.equal(C.shiftPeriod('month', '2026-03-15', 0), '2026-03-01');
  assert.equal(C.shiftPeriod('week', 'bad', 1), null);
});

test('buildPeriodReport() aggregates a week into daily spending and category totals', () => {
  const entries = [
    entry({ id: '1', type: 'topup', amount: 1000, date: '2026-12-20' }),
    entry({ id: '2', type: 'expense', amount: 40, note: 'Lunch', date: '2026-12-21' }),
    entry({ id: '3', type: 'expense', amount: 60, note: 'Taxi', date: '2026-12-21' }),
    entry({ id: '4', type: 'expense', amount: 25, note: 'Medicine', date: '2026-12-23' }),
    entry({ id: '5', type: 'expense', amount: 20, note: 'Lunch', date: '2026-12-20' }),
    entry({ id: '6', type: 'topup', amount: 200, date: '2026-12-22' }),
    entry({ id: '7', type: 'to_savings', amount: 100, date: '2026-12-22' }),
    entry({ id: '8', type: 'from_savings', amount: 30, date: '2026-12-24' }),
    entry({ id: '9', type: 'expense', amount: 15, note: 'Misc', date: '2026-12-27' }),
    entry({ id: '10', type: 'expense', amount: 10, note: 'Lunch', date: '2026-12-28' })
  ];
  const report = C.buildPeriodReport(entries, 'week', '2026-12-23');
  assert.equal(report.type, 'week');
  assert.equal(report.start, '2026-12-21');
  assert.equal(report.end, '2026-12-27');
  assert.equal(report.spent, 140);
  assert.equal(report.topups, 200);
  assert.equal(report.saved, 70);
  assert.equal(report.transactions, 4);
  assert.deepEqual(report.daily.map((d) => d.date), [
    '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24',
    '2026-12-25', '2026-12-26', '2026-12-27'
  ]);
  assert.deepEqual(report.daily.map((d) => d.spent), [100, 0, 25, 0, 0, 0, 15]);
  assert.deepEqual(report.categories, [
    { category: 'Transport', amount: 60, percent: 43 },
    { category: 'Food', amount: 40, percent: 29 },
    { category: 'Health', amount: 25, percent: 18 },
    { category: 'Other', amount: 15, percent: 11 }
  ]);
});

test('buildPeriodReport() aggregates a calendar month across year boundaries', () => {
  const entries = [
    entry({ id: '1', type: 'expense', amount: 100, note: 'Lunch', date: '2026-11-30' }),
    entry({ id: '2', type: 'expense', amount: 50, note: 'Lunch', date: '2026-12-01' }),
    entry({ id: '3', type: 'expense', amount: 25, note: 'Taxi', date: '2026-12-31' }),
    entry({ id: '4', type: 'expense', amount: 75, note: 'Lunch', date: '2027-01-01' })
  ];
  const report = C.buildPeriodReport(entries, 'month', '2026-12-23');
  assert.equal(report.type, 'month');
  assert.equal(report.start, '2026-12-01');
  assert.equal(report.end, '2026-12-31');
  assert.equal(report.spent, 75);
  assert.equal(report.daily.length, 31);
  assert.equal(report.daily[0].spent, 50);
  assert.equal(report.daily[30].spent, 25);
  assert.deepEqual(report.categories, [
    { category: 'Food', amount: 50, percent: 67 },
    { category: 'Transport', amount: 25, percent: 33 }
  ]);
});

test('buildPeriodReport() returns an empty report for an empty period or bad input', () => {
  const empty = C.buildPeriodReport([], 'week', '2026-12-23');
  assert.equal(empty.spent, 0);
  assert.equal(empty.topups, 0);
  assert.equal(empty.saved, 0);
  assert.equal(empty.transactions, 0);
  assert.equal(empty.daily.length, 7);
  assert.ok(empty.daily.every((d) => d.spent === 0));
  assert.deepEqual(empty.categories, []);
  assert.equal(C.buildPeriodReport([], 'week', 'bad'), null);
});

test('averageDailySpending() averages expense totals per past day, excluding the given day', () => {
  const entries = [
    entry({ id: '1', type: 'expense', amount: 100, date: '2026-12-17' }),
    entry({ id: '2', type: 'expense', amount: 50, date: '2026-12-17' }), // same day sums
    entry({ id: '3', type: 'expense', amount: 30, date: '2026-12-18' }),
    entry({ id: '4', type: 'expense', amount: 999, date: '2026-12-19' }), // excluded (today)
    entry({ id: '5', type: 'topup', amount: 500, date: '2026-12-18' }), // not an expense
    entry({ id: '6', type: 'to_savings', amount: 20, date: '2026-12-18' })
  ];
  // days counted: 2026-12-17 => 150, 2026-12-18 => 30, average = 90
  assert.equal(C.averageDailySpending(entries, '2026-12-19'), 90);
});

test('averageDailySpending() returns 0 when there is no past expense baseline', () => {
  assert.equal(C.averageDailySpending([], '2026-12-19'), 0);
  assert.equal(C.averageDailySpending([
    entry({ type: 'expense', amount: 20, date: '2026-12-19' })
  ], '2026-12-19'), 0);
  assert.equal(C.averageDailySpending([
    entry({ type: 'topup', amount: 20, date: '2026-12-18' })
  ], '2026-12-19'), 0);
});

test('dailySpendAlert() returns null below 60% and an alert at or above 60%', () => {
  assert.equal(C.dailySpendAlert(59, 100, 0.6), null);
  assert.equal(C.dailySpendAlert(0, 100, 0.6), null);
  assert.equal(C.dailySpendAlert(50, 0, 0.6), null);

  const warn = C.dailySpendAlert(60, 100, 0.6);
  assert.deepEqual(warn, { ratio: 0.6, percent: 60, thresholdPercent: 60, level: 'warning', mode: 'average' });

  const high = C.dailySpendAlert(150, 100, 0.6);
  assert.equal(high.percent, 150);
  assert.equal(high.level, 'high');
});

test('dailySpendAlert() defaults threshold to 60% and can report pocket mode', () => {
  const warn = C.dailySpendAlert(6, 10);
  assert.equal(warn.percent, 60);
  assert.equal(warn.thresholdPercent, 60);
  assert.equal(warn.mode, 'average');

  const pocket = C.dailySpendAlert(6, 10, 0.6, 'pocket');
  assert.equal(pocket.mode, 'pocket');
});

test('getPocketForDate() and setPocketForDate() add tranches to a day and clear them all', () => {
  const state = C.defaultState();
  state.entries.push(C.makeEntry('topup', 2000, 'Seed', '2026-12-01', 'seed', 1));
  assert.equal(C.getPocketForDate(state, '2026-12-19'), null);

  C.setPocketForDate(state, '2026-12-19', 500);
  C.setPocketForDate(state, '2026-12-20', '300.126');
  assert.equal(C.getPocketForDate(state, '2026-12-19'), 500);
  assert.equal(C.getPocketForDate(state, '2026-12-20'), 300.13);
  assert.equal(C.getPocketForDate(state, '2026-12-21'), null);
  assert.equal(C.computeTotals(state.entries, '2026-12-19').pot, 1699.87);
  assert.equal(state.entries.filter((e) => e.type === 'to_pocket').length, 2);

  C.setPocketForDate(state, '2026-12-19', 250);
  assert.equal(C.getPocketForDate(state, '2026-12-19'), 750, "a new pocket adds to today's total");
  assert.equal(state.entries.filter((e) => e.type === 'to_pocket').length, 3);

  C.setPocketForDate(state, '2026-12-19', null);
  assert.equal(C.getPocketForDate(state, '2026-12-19'), null);
  assert.equal(state.entries.filter((e) => e.type === 'to_pocket').length, 1);
});

test('loadState() reads saved to_pocket entries and drops invalid ones', () => {
  const loaded = C.loadState(storageWith(JSON.stringify({
    rate: 100,
    entries: [
      entry({ id: 'p1', type: 'to_pocket', amount: 500, date: '2026-12-19' }),
      entry({ id: 'bad', type: 'to_pocket', amount: -5, date: '2026-12-20' })
    ]
  })));
  assert.equal(C.getPocketForDate(loaded, '2026-12-19'), 500);
  assert.equal(C.getPocketForDate(loaded, '2026-12-20'), null);
});

test('setting a pocket funds it from the big pot once; expenses only reduce the pocket', () => {
  const date = '2026-12-21';
  const state = C.defaultState();
  state.entries.push(C.makeEntry('topup', 1000, 'Salary', date, 'top1', 1));

  C.setPocketForDate(state, date, 500);
  assert.equal(C.getPocketForDate(state, date), 500);
  assert.equal(C.computeTotals(state.entries, date).pot, 1000);
  assert.equal(C.computeTotals(state.entries, date).spentToday, 0);

  state.entries.push(C.makeEntry('expense', 200, 'Lunch', date, 'exp1', 2));
  const t = C.computeTotals(state.entries, date);
  assert.equal(t.pot, 500, 'expense must not reduce the big pot again');
  assert.equal(t.spentToday, 200);
  assert.equal(C.pocketRemainingForDate(state, date), 300);
});

test('expenseBlockReason() blocks expenses without a pocket or once it is used up', () => {
  const date = '2026-12-21';
  const state = C.defaultState();
  state.entries.push(C.makeEntry('topup', 1000, 'Salary', date, 'top1', 1));

  assert.match(C.expenseBlockReason(state, date), /Set a pocket/);

  C.setPocketForDate(state, date, 100);
  assert.equal(C.expenseBlockReason(state, date), null);

  state.entries.push(C.makeEntry('expense', 100, 'Lunch', date, 'exp1', 2));
  assert.match(C.expenseBlockReason(state, date), /already used|new pocket/i);

  C.setPocketForDate(state, date, 200);
  assert.equal(C.expenseBlockReason(state, date), null);
});

test('pocketFundError() and setPocketForDate() refuse a pocket larger than the pot', () => {
  const date = '2026-12-21';
  const state = C.defaultState();
  state.entries.push(C.makeEntry('topup', 100, 'Salary', date, 'top1', 1));

  assert.equal(C.pocketFundError(state, 100), null);
  assert.match(C.pocketFundError(state, 101), /Not enough in your pot/);

  assert.match(C.setPocketForDate(state, date, 101), /Not enough in your pot/);
  assert.equal(C.getPocketForDate(state, date), null, 'no pocket created');
  assert.equal(state.entries.filter((e) => e.type === 'to_pocket').length, 0);

  assert.equal(C.setPocketForDate(state, date, 100), null);
  assert.equal(C.getPocketForDate(state, date), 100);
});

test('pocket funding limit uses current available pot (after other pockets/savings)', () => {
  const date = C.todayISO();
  const state = C.defaultState();
  state.entries.push(C.makeEntry('topup', 1000, 'Salary', date, 'top1', 1));
  state.entries.push(C.makeEntry('to_savings', 200, '', date, 'sav1', 2));
  state.entries.push(C.makeEntry('to_pocket', 300, 'Daily pocket', date, 'p1', 3));
  // pot left = 1000 - 200 - 300 = 500
  assert.equal(C.computeTotals(state.entries, date).pot, 1000);
  assert.match(C.pocketFundError(state, 501), /Not enough in your pot/);
  assert.equal(C.pocketFundError(state, 500), null);

  assert.match(C.setPocketForDate(state, date, 501), /Not enough in your pot/);
  assert.equal(C.getPocketForDate(state, date), 300, 'existing pocket unchanged');
  assert.equal(C.setPocketForDate(state, date, 500), null);
  assert.equal(C.getPocketForDate(state, date), 800);
  assert.equal(C.computeTotals(state.entries, date).pot, 0);
});

test('legacy entries without to_pocket keep pot deducted by expenses (regression)', () => {
  // Pre-26019ec data: expenses reduced the pot directly; there were no to_pocket entries.
  const entries = [
    entry({ id: '1', type: 'topup', amount: 1000, date: '2026-12-01' }),
    entry({ id: '2', type: 'expense', amount: 200, date: '2026-12-01' }),
    entry({ id: '3', type: 'expense', amount: 150, date: '2026-12-02' }),
    entry({ id: '4', type: 'to_savings', amount: 100, date: '2026-12-02' })
  ];
  const t = C.computeTotals(entries, '2026-12-02');
  assert.equal(t.pot, 550, 'legacy pot = topups - expenses - toSavings + fromSavings');
  assert.equal(t.savings, 100);
  assert.equal(t.spentToday, 150);
  assert.equal(t.toPocket, 0);
});

test('legacy storage shape (old dailyPockets field, no to_pocket entries) loads with correct pot', () => {
  const raw = JSON.stringify({
    rate: 100,
    mainCurrency: 'MUR',
    altCurrency: 'Ar',
    entries: [
      { id: '1', type: 'topup', amount: 1000, note: 'Salary', date: '2026-12-01', createdAt: 1 },
      { id: '2', type: 'expense', amount: 200, note: 'Lunch', date: '2026-12-01', createdAt: 2 },
      { id: '3', type: 'expense', amount: 150, note: 'Taxi', date: '2026-12-02', createdAt: 3 },
      { id: '4', type: 'to_savings', amount: 100, note: '', date: '2026-12-02', createdAt: 4 }
    ],
    reportedDates: ['2026-12-01'],
    dailyPockets: { '2026-12-01': 300 }
  });
  const loaded = C.loadState(storageWith(raw));
  assert.equal(loaded.dailyPockets, undefined, 'old field is not carried into state');
  const t = C.computeTotals(loaded.entries, '2026-12-02');
  assert.equal(t.pot, 550);
  assert.deepEqual(loaded.reportedDates, ['2026-12-01']);
});

test('mixed legacy and pocket-funded entries do not double-deduct funded expenses', () => {
  const entries = [
    // legacy day (no pocket funding)
    entry({ id: 'l1', type: 'topup', amount: 1000, date: '2026-12-01' }),
    entry({ id: 'l2', type: 'expense', amount: 200, date: '2026-12-01' }),
    // new-model day (pocket funded, then spent within pocket)
    entry({ id: 'n1', type: 'to_pocket', amount: 300, date: '2026-12-02' }),
    entry({ id: 'n2', type: 'expense', amount: 120, date: '2026-12-02' })
  ];
  const t = C.computeTotals(entries, '2026-12-02');
  // 1000 - 200 (legacy unfunded) - 300 (funded pocket) = 500; the 120 expense must NOT deduct again
  assert.equal(t.pot, 680);
  assert.equal(t.spentToday, 120);
  assert.equal(t.toPocket, 300);
  assert.equal(t.expenses, 320);
});

test('pocket-funded day: expenses within pocket never reduce pot (new model)', () => {
  const entries = [
    entry({ id: '1', type: 'topup', amount: 1000, date: '2026-12-01' }),
    entry({ id: '2', type: 'to_pocket', amount: 400, date: '2026-12-01' }),
    entry({ id: '3', type: 'expense', amount: 150, date: '2026-12-01' }),
    entry({ id: '4', type: 'expense', amount: 50, date: '2026-12-01' })
  ];
  const t = C.computeTotals(entries, '2026-12-01');
  assert.equal(t.pot, 600, 'only pocket funding leaves the pot');
  assert.equal(t.spentToday, 200);
});

test('over-spent day (defensive) only deducts unfunded excess once', () => {
  // Should not happen via UI, but data may be inconsistent.
  const entries = [
    entry({ id: '1', type: 'topup', amount: 1000, date: '2026-12-01' }),
    entry({ id: '2', type: 'to_pocket', amount: 100, date: '2026-12-01' }),
    entry({ id: '3', type: 'expense', amount: 200, date: '2026-12-01' })
  ];
  const t = C.computeTotals(entries, '2026-12-01');
  // funded 100, spent 200 => unfunded excess 100; pot = 1000 - 100(pocket) - 100(excess) = 800
  assert.equal(t.pot, 800);
  assert.equal(t.spentToday, 200);
});

test('clearing a pocket refunds unused reserved money while keeping spent amount deducted (hybrid compat)', () => {
  const state = C.defaultState();
  const date = '2026-12-01';
  state.entries.push(C.makeEntry('topup', 1000, 'Salary', date, 't1', 1));
  C.setPocketForDate(state, date, 300);
  state.entries.push(C.makeEntry('expense', 200, 'Lunch', date, 'e1', 2));
  assert.equal(C.computeTotals(state.entries, date).pot, 700);

  C.setPocketForDate(state, date, null); // clear
  const t = C.computeTotals(state.entries, date);
  assert.equal(t.toPocket, 0);
  assert.equal(t.pot, 800, 'unused 100 returns to pot; spent 200 stays deducted');
  assert.equal(t.spentToday, 200);
});

test('unused pocket from past days returns to the pot, while today\'s pocket stays reserved', () => {
  const entries = [
    entry({ id: 't1', type: 'topup', amount: 1000, date: '2026-12-01' }),
    entry({ id: 'p1', type: 'to_pocket', amount: 300, date: '2026-12-01' }),
    entry({ id: 'e1', type: 'expense', amount: 120, date: '2026-12-01' }),
    entry({ id: 'p2', type: 'to_pocket', amount: 200, date: '2026-12-02' }),
    entry({ id: 'e2', type: 'expense', amount: 50, date: '2026-12-02' })
  ];
  const nextDay = C.computeTotals(entries, '2026-12-02');
  // 1000 - 120 spent on 12-01 - 200 reserved for today's pocket
  assert.equal(nextDay.pot, 830);
  assert.equal(nextDay.spentToday, 50);
  assert.equal(nextDay.toPocket, 500);
});

test('multiple pocket tranches across days and same day accumulate correctly', () => {
  const state = C.defaultState();
  state.entries.push(C.makeEntry('topup', 2000, 'Salary', '2026-12-01', 't1', 1));
  C.setPocketForDate(state, '2026-12-01', 200);
  C.setPocketForDate(state, '2026-12-01', 100); // second tranche same day
  C.setPocketForDate(state, '2026-12-02', 150);
  state.entries.push(C.makeEntry('expense', 250, 'Food', '2026-12-01', 'e1', 2));
  state.entries.push(C.makeEntry('expense', 50, 'Taxi', '2026-12-02', 'e2', 3));

  assert.equal(C.getPocketForDate(state, '2026-12-01'), 300);
  assert.equal(C.getPocketForDate(state, '2026-12-02'), 150);
  const t1 = C.computeTotals(state.entries, '2026-12-01');
  assert.equal(t1.pot, 1550, '2000 - 300 - 150');
  assert.equal(t1.spentToday, 250);
  const t2 = C.computeTotals(state.entries, '2026-12-02');
  assert.equal(t2.pot, 1600, 'unused 50 from 12-01 returns; 12-02 pocket stays reserved');
  assert.equal(t2.spentToday, 50);
});
