'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../budget-core.js');
const X = require('../export.js');

const decoder = new TextDecoder();

function unzipStored(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const files = {};
  let offset = 0;
  while (view.getUint32(offset, true) === 0x04034b50) {
    const nameLength = view.getUint16(offset + 26, true);
    const extraLength = view.getUint16(offset + 28, true);
    const size = view.getUint32(offset + 18, true);
    const nameStart = offset + 30;
    const name = decoder.decode(bytes.subarray(nameStart, nameStart + nameLength));
    const dataStart = nameStart + nameLength + extraLength;
    files[name] = decoder.decode(bytes.subarray(dataStart, dataStart + size));
    offset = dataStart + size;
  }
  return files;
}

const entry = (overrides) => Object.assign({
  id: 'e1', type: 'topup', amount: 10, note: '', date: '2026-12-18', createdAt: 1000
}, overrides);

const entries = () => [
  entry({ id: '1', type: 'topup', amount: 100, note: 'Salary', date: '2026-12-18', createdAt: 1 }),
  entry({ id: '2', type: 'to_pocket', amount: 30, note: 'Daily pocket', date: '2026-12-19', createdAt: 2 }),
  entry({ id: '3', type: 'expense', amount: 30, note: 'Lunch', date: '2026-12-19', createdAt: 3 }),
  entry({ id: '4', type: 'to_savings', amount: 20, note: 'Set aside', date: '2026-12-19', createdAt: 4 }),
  entry({ id: '5', type: 'from_savings', amount: 5, date: '2026-12-20', createdAt: 5 })
];

test('potDelta() and savingsDelta() classify all entry types', () => {
  assert.equal(X.potDelta('topup'), 1);
  assert.equal(X.potDelta('from_savings'), 1);
  assert.equal(X.potDelta('to_pocket'), -1);
  assert.equal(X.potDelta('to_savings'), -1);
  assert.equal(X.potDelta('expense'), 0, 'expenses leave the big pot when the pocket is funded');
  assert.equal(X.potDelta('other'), 0);
  assert.equal(X.savingsDelta('to_savings'), 1);
  assert.equal(X.savingsDelta('from_savings'), -1);
  assert.equal(X.savingsDelta('expense'), 0);
  assert.equal(X.savingsDelta('topup'), 0);
});

test('sumsFor() totals pot and savings movements', () => {
  assert.deepEqual(X.sumsFor(entries()), { pot: 55, savings: 15 });
  assert.deepEqual(X.sumsFor([]), { pot: 0, savings: 0 });
});

test('buildStatement() groups by day with bank-style opening/closing balances', () => {
  const s = X.buildStatement(entries(), 100, { generatedAt: '2026-12-20T10:00:00.000Z' });
  assert.equal(s.days.length, 3);
  assert.deepEqual(s.days.map((d) => d.date), ['2026-12-18', '2026-12-19', '2026-12-20']);

  const d1 = s.days[0];
  assert.equal(d1.openingPot, 0);
  assert.equal(d1.closingPot, 100);
  assert.equal(d1.net, 100);
  assert.equal(d1.rows[0].mur, 100);
  assert.equal(d1.rows[0].ar, 10000);

  const d2 = s.days[1];
  assert.equal(d2.openingPot, 100);
  assert.equal(d2.closingPot, 50); // -30 expense -20 to savings
  assert.equal(d2.closingSavings, 20);
  assert.equal(d2.expenses, 30);
  assert.equal(d2.saved, 20);
  assert.equal(d2.net, -50);

  const d3 = s.days[2];
  assert.equal(d3.openingPot, 50);
  assert.equal(d3.closingPot, 55);
  assert.equal(d3.openingSavings, 20);
  assert.equal(d3.closingSavings, 15);

  assert.equal(s.openingPot, 0);
  assert.equal(s.closingPot, 55);
  assert.equal(s.closingSavings, 15);
  assert.equal(s.entryCount, 5);
  assert.deepEqual(s.totals, { inflow: 105, outflow: 50, expenses: 30, saved: 20, net: 55 });
});

test('buildStatement() applies from/to filters and carries in the opening balance', () => {
  const s = X.buildStatement(entries(), 100, { from: '2026-12-19', to: '2026-12-19' });
  assert.equal(s.days.length, 1);
  assert.equal(s.days[0].date, '2026-12-19');
  assert.equal(s.days[0].openingPot, 100, 'salary before the range becomes opening balance');
  assert.equal(s.days[0].closingPot, 50);
  assert.equal(s.entryCount, 3);
});

test('buildStatement() uses configured currency labels', () => {
  const s = X.buildStatement(entries(), 280, {
    mainCurrency: 'USD', altCurrency: 'FMG', generatedAt: '2026-12-20T10:00:00.000Z'
  });
  assert.equal(s.mainCurrency, 'USD');
  assert.equal(s.altCurrency, 'FMG');
  assert.equal(s.days[0].rows[0].ar, 28000);

  const sheet = unzipStored(X.buildXlsx(s))['xl/worksheets/sheet1.xml'];
  assert.match(sheet, /1 USD = 280 FMG/);
  assert.match(sheet, />USD</);
  assert.match(sheet, />FMG</);
  assert.match(sheet, /Pot after \(USD\)/);

  const pdf = decoder.decode(X.buildPdf(s));
  assert.match(pdf, /1 USD = 280 FMG/);
  assert.match(pdf, /Closing pot: 55\.00 USD/);
});

test('buildStatement() handles an empty period', () => {
  const s = X.buildStatement([], 100);
  assert.deepEqual(s.days, []);
  assert.equal(s.closingPot, 0);
  assert.equal(s.entryCount, 0);
});

test('crc32() matches the standard checksum', () => {
  assert.equal(X.crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

test('zipStore() writes a readable stored ZIP', () => {
  const bytes = X.zipStore([
    { name: 'a.txt', content: 'hello' },
    { name: 'b.txt', content: 'world' }
  ]);
  assert.equal(bytes[0], 0x50);
  assert.equal(bytes[1], 0x4b);
  assert.deepEqual(unzipStored(bytes), { 'a.txt': 'hello', 'b.txt': 'world' });
});

test('xmlEscape() and pdfEscape() escape user text for their formats', () => {
  assert.equal(X.xmlEscape(`a<b>&"'z`), 'a&lt;b&gt;&amp;&quot;&apos;z');
  assert.equal(X.pdfEscape('a(b)\\c'), 'a\\(b\\)\\\\c');
  assert.equal(X.pdfEscape('café'), 'cafe?', 'non-ASCII becomes safe PDF text');
});

test('money() and ascii() produce PDF-safe strings', () => {
  assert.equal(X.money(1234.5, 'MUR'), '1,234.50 MUR');
  assert.equal(X.money(-30, 'MUR'), '-30.00 MUR');
  assert.equal(X.ascii('A − B -> C'), 'A - B -> C');
});

test('buildXlsx() creates a valid XLSX with formulas and cached values', () => {
  const statement = X.buildStatement(entries(), 100, { generatedAt: '2026-12-20T10:00:00.000Z' });
  const bytes = X.buildXlsx(statement);
  const files = unzipStored(bytes);

  assert.deepEqual(Object.keys(files).sort(), [
    '[Content_Types].xml',
    '_rels/.rels',
    'xl/_rels/workbook.xml.rels',
    'xl/styles.xml',
    'xl/workbook.xml',
    'xl/worksheets/sheet1.xml'
  ].sort());
  assert.match(files['xl/workbook.xml'], /name="Daily Statement"/);
  assert.match(files['xl/styles.xml'], /Arial/);
  assert.match(files['xl/worksheets/sheet1.xml'], /<f>SUM\(E\d+:E\d+\)<\/f>/);
  assert.match(files['xl/worksheets/sheet1.xml'], /<f>E\d+\*100<\/f>/);
  assert.match(files['xl/worksheets/sheet1.xml'], /<f>SUM\(E\d+,E\d+,E\d+\)<\/f>/, 'all-time total references each day');
  assert.match(files['xl/worksheets/sheet1.xml'], /Salary/);
  assert.match(files['xl/worksheets/sheet1.xml'], /DAY NET/);
  assert.match(files['xl/worksheets/sheet1.xml'], /ALL-TIME NET/);
});

test('buildXlsx() writes an empty statement without broken formulas', () => {
  const statement = X.buildStatement([], 100);
  const files = unzipStored(X.buildXlsx(statement));
  assert.match(files['xl/worksheets/sheet1.xml'], /No transactions in this period\./);
  assert.match(files['xl/worksheets/sheet1.xml'], /<f>0<\/f>/);
});

test('buildPdf() creates a readable multi-page PDF statement', () => {
  const many = [];
  for (let i = 0; i < 120; i++) {
    many.push(entry({
      id: 'x' + i,
      type: i % 2 ? 'expense' : 'topup',
      amount: 1,
      note: 'Entry ' + i,
      date: '2026-12-' + String((i % 28) + 1).padStart(2, '0'),
      createdAt: i
    }));
  }
  const statement = X.buildStatement(many, 100, { generatedAt: '2026-12-30T10:00:00.000Z' });
  const bytes = X.buildPdf(statement);
  const pdf = decoder.decode(bytes);

  assert.equal(pdf.slice(0, 8), '%PDF-1.4');
  assert.match(pdf, /\/Count \d+/);
  const count = Number(pdf.match(/\/Count (\d+)/)[1]);
  assert.ok(count >= 2, 'long statements paginate');
  assert.match(pdf, /Budget daily statement/);
  assert.match(pdf, /ALL-TIME NET/);
  assert.match(pdf, /Page 1 of /);
  assert.match(pdf, /startxref\n\d+\n%%EOF/);
  assert.ok(!/[^\x00-\x7F]/.test(pdf), 'PDF bytes are ASCII-safe');
});

test('filename() uses one date for daily reports and a range for all-time', () => {
  const statement = X.buildStatement(entries(), 100);
  assert.equal(X.filename(statement, 'xlsx'), 'budget-statement-2026-12-18_to_2026-12-20.xlsx');
  const daily = X.buildStatement(entries(), 100, { from: '2026-12-19', to: '2026-12-19' });
  assert.equal(X.filename(daily, 'pdf'), 'budget-statement-2026-12-19.pdf');
  assert.equal(X.filename(X.buildStatement([], 100), 'pdf'), 'budget-statement-all.pdf');
});

test('C.todayISO() drives daily report selection', () => {
  assert.equal(C.latestPastDateWithEntries(entries(), '2026-12-19'), '2026-12-18');
});
