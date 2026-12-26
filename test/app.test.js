'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../budget-core.js');
const { makeAppHarness } = require('./fake-dom.js');

const h = (raw) => makeAppHarness(C, raw);

function yesterdayISO() {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return C.todayISO(d);
}

test('render() returns yesterday\'s unused pocket to the pot on a new day', () => {
  const today = C.todayISO();
  const yesterday = yesterdayISO();
  const app = h({
    'budget.offline.v1': JSON.stringify({
      rate: 100,
      entries: [
        { id: 't1', type: 'topup', amount: 100, note: 'Salary', date: yesterday, createdAt: 1 },
        { id: 'p1', type: 'to_pocket', amount: 60, note: 'Daily pocket', date: yesterday, createdAt: 2 },
        { id: 'e1', type: 'expense', amount: 25, note: 'Lunch', date: yesterday, createdAt: 3 }
      ]
    })
  });
  assert.equal(C.getPocketForDate(app.api.state, today), null);
  assert.equal(app.el('leftMur').textContent, '75 MUR', '100 - 25 spent; unused 35 returns');
  assert.equal(app.el('todayMur').textContent, '0 MUR');
  assert.equal(app.el('todayPocketHint').textContent, 'Pocket for today: not set');
});

test('render() paints totals from stored state using the configured rate', () => {
  const app = h({
    'budget.offline.v1': JSON.stringify({
      rate: 50,
      entries: [{
        id: 'seed', type: 'topup', amount: 20, note: '', date: C.todayISO(), createdAt: 1
      }]
    })
  });
  assert.equal(app.el('leftMur').textContent, '20 MUR');
  assert.equal(app.el('leftAr').textContent, '1,000 Ar');
  assert.equal(app.el('todayMur').textContent, '0 MUR');
  assert.equal(app.el('savingsMur').textContent, '0 MUR');
  assert.equal(app.el('rateLabel').textContent, '1 MUR = 50 Ar');
  assert.equal(app.el('entryCount').textContent, '1 entry');
});

test('render() can be called again after state changes', () => {
  const app = h();
  app.addEntry('topup', 10, 'Cash', C.todayISO());
  app.api.render();
  assert.equal(app.el('leftMur').textContent, '10 MUR');
});

test('renderEntries() shows an empty state when there are no entries', () => {
  const app = h();
  assert.match(app.el('entryList').innerHTML, /No activity yet/);
  assert.equal(app.el('entryCount').textContent, '0 entries');
});

test('renderEntries() lists entries newest-first and escapes user notes', () => {
  const app = h();
  app.addEntry('topup', 10, '<script>alert(1)</script>', '2026-12-18');
  app.setPocket(3);
  app.addEntry('expense', 3, 'Lunch', C.todayISO());
  const html = app.el('entryList').innerHTML;
  assert.match(html, /Lunch/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>/);
  assert.ok(html.indexOf('Lunch') < html.indexOf('&lt;script&gt;'), 'today sorts first');
  assert.equal(app.el('entryCount').textContent, '3 entries');
});

test('openDialog() uses showModal and closeDialog() closes', () => {
  const app = h();
  const dialog = app.el('entryDialog');
  app.api.openDialog(dialog);
  assert.equal(dialog.open, true);
  assert.equal(dialog.modalCalls, 1);
  app.api.closeDialog(dialog);
  assert.equal(dialog.open, false);
  assert.equal(dialog.closeCalls, 1);
});

test('wireBackdropClose() closes only on a backdrop click', () => {
  const app = h();
  const dialog = app.el('freshDialogForBackdropTest');
  let closed = 0;
  dialog.close = () => { closed += 1; dialog.open = false; };
  app.api.wireBackdropClose(dialog);

  dialog.dispatch('click', { target: { notTheDialog: true } });
  assert.equal(closed, 0);
  dialog.dispatch('click', { target: dialog });
  assert.equal(closed, 1);
});

test('openEntryDialog() prepares both expense and top-up modes', () => {
  const app = h();
  app.el('entryAmount').value = '99';
  app.el('entryNote').value = 'old';

  app.api.openEntryDialog('expense');
  assert.equal(app.el('entryDialogTitle').textContent, 'Add expense');
  assert.equal(app.el('entryNote').placeholder, 'e.g. Lunch');
  assert.equal(app.el('entryAmount').value, '');
  assert.equal(app.el('entryNote').value, '');
  assert.equal(app.el('entryDate').value, C.todayISO());
  assert.equal(app.el('entryError').textContent, '');
  assert.equal(app.el('entryArPreview').textContent, '= 0 Ar');
  assert.equal(app.el('entryDialog').open, true);
  assert.equal(app.el('entryAmount').focused, true);

  app.api.openEntryDialog('topup');
  assert.equal(app.el('entryDialogTitle').textContent, 'Add top up');
  assert.equal(app.el('entryNote').placeholder, 'e.g. Salary, gift, refund');
});

test('updateEntryPreview() converts the entered MUR amount', () => {
  const app = h();
  app.el('entryAmount').value = '25';
  app.input('entryAmount');
  assert.equal(app.el('entryArPreview').textContent, '= 2,500 Ar');

  app.el('entryAmount').value = 'abc';
  app.input('entryAmount');
  assert.equal(app.el('entryArPreview').textContent, '= 0 Ar');
});

test('openTransferDialog() resets, defaults direction to Pot -> Savings, and focuses', () => {
  const app = h();
  app.el('transferAmount').value = '50';
  app.el('transferNote').value = 'old';
  app.el('transferDialog').open = false;

  app.api.openTransferDialog();
  assert.equal(app.el('transferAmount').value, '');
  assert.equal(app.el('transferNote').value, '');
  assert.equal(app.radios.to.checked, true);
  assert.equal(app.radios.from.checked, false);
  assert.equal(app.el('transferArPreview').textContent, '= 0 Ar');
  assert.equal(app.el('transferDialog').open, true);
  assert.equal(app.el('transferAmount').focused, true);
});

test('updateTransferPreview() converts the transfer amount', () => {
  const app = h();
  app.el('transferAmount').value = '3.5';
  app.input('transferAmount');
  assert.equal(app.el('transferArPreview').textContent, '= 350 Ar');
});

test('openSettingsDialog() loads the current rate and selects it', () => {
  const app = h({
    'budget.offline.v1': JSON.stringify({ rate: 250, entries: [] })
  });
  app.api.openSettingsDialog();
  assert.equal(app.el('rateInput').value, '250');
  assert.equal(app.el('settingsDialog').open, true);
  assert.equal(app.el('rateInput').focused, true);
  assert.equal(app.el('rateInput').selected, true);
  assert.equal(app.el('settingsError').textContent, '');
});

test('registerServiceWorker() registers ./sw.js on load over localhost', async () => {
  const app = h();
  app.api.registerServiceWorker();
  const listeners = app.winListeners.load || [];
  assert.ok(listeners.length >= 2, 'one registration from init, one from the explicit call');
  listeners.forEach((fn) => fn());
  await Promise.resolve();
  assert.ok(app.swRegistrations.includes('./sw.js'));
});

test('api.saveState() persists current state under the storage key', () => {
  const app = h();
  app.addEntry('topup', 7, '', C.todayISO());
  app.api.saveState();
  const stored = JSON.parse(app.storage.getItem('budget.offline.v1'));
  assert.equal(stored.entries.length, 1);
  assert.equal(stored.entries[0].amount, 7);
});

test('api.computeTotals() reflects the live state', () => {
  const app = h();
  app.addEntry('topup', 100, '', C.todayISO());
  app.setPocket(40);
  app.addEntry('expense', 40, '', C.todayISO());
  const t = app.api.computeTotals();
  assert.equal(t.pot, 60, 'pocket funding left the big pot once');
  assert.equal(t.spentToday, 40);
});

test('api.formatAr() uses the live rate', () => {
  const app = h();
  app.el('rateInput').value = '300';
  app.submit(app.el('settingsForm'));
  assert.equal(app.api.formatAr(2), '600 Ar');
});

test('entry submit: top up funds the big pot, pocket funding leaves it once, expense stays in pocket', () => {
  const app = h();
  app.addEntry('topup', 100, 'Salary', C.todayISO());
  assert.equal(app.el('leftMur').textContent, '100 MUR');
  assert.equal(app.el('todayMur').textContent, '0 MUR');

  app.setPocket(30);
  assert.equal(app.el('leftMur').textContent, '100 MUR');
  assert.equal(app.el('todayMur').textContent, '0 MUR');

  app.addEntry('expense', 30, 'Lunch', C.todayISO());
  assert.equal(app.el('leftMur').textContent, '100 MUR');
  assert.equal(app.el('todayMur').textContent, '30 MUR');
  assert.equal(app.el('todayAr').textContent, '3,000 Ar');
});

test('entry submit: rejects zero, negative and missing dates without changing state', () => {
  const app = h();
  app.api.openEntryDialog('expense');

  app.el('entryAmount').value = '0';
  app.el('entryDate').value = C.todayISO();
  app.submit(app.el('entryForm'));
  assert.equal(app.el('entryError').textContent, 'Enter an amount greater than 0.');
  assert.equal(app.api.state.entries.length, 0);

  app.el('entryAmount').value = '-5';
  app.submit(app.el('entryForm'));
  assert.equal(app.el('entryError').textContent, 'Enter an amount greater than 0.');

  app.el('entryAmount').value = '5';
  app.el('entryDate').value = '';
  app.submit(app.el('entryForm'));
  assert.equal(app.el('entryError').textContent, 'Choose a date.');
  assert.equal(app.api.state.entries.length, 0);
});

test('transfer submit: moves money both ways and blocks over-transfers', () => {
  const app = h();
  app.addEntry('topup', 100, '', C.todayISO());

  app.api.openTransferDialog();
  app.el('transferAmount').value = '40';
  app.submit(app.el('transferForm'));
  assert.equal(app.el('leftMur').textContent, '60 MUR');
  assert.equal(app.el('savingsMur').textContent, '40 MUR');

  app.api.openTransferDialog();
  app.setDirection('from_savings');
  app.el('transferAmount').value = '15';
  app.submit(app.el('transferForm'));
  assert.equal(app.el('leftMur').textContent, '75 MUR');
  assert.equal(app.el('savingsMur').textContent, '25 MUR');

  app.api.openTransferDialog();
  app.el('transferAmount').value = '10000';
  app.submit(app.el('transferForm'));
  assert.equal(app.el('transferError').textContent, 'Not enough in your pot for this transfer.');

  app.setDirection('from_savings');
  app.el('transferAmount').value = '10000';
  app.submit(app.el('transferForm'));
  assert.equal(app.el('transferError').textContent, 'Not enough in savings for this transfer.');
  assert.equal(app.el('leftMur').textContent, '75 MUR');
  assert.equal(app.el('savingsMur').textContent, '25 MUR');
});

test('transfer submit: rejects zero/negative amounts', () => {
  const app = h();
  app.api.openTransferDialog();
  app.el('transferAmount').value = '0';
  app.submit(app.el('transferForm'));
  assert.equal(app.el('transferError').textContent, 'Enter an amount greater than 0.');
  assert.equal(app.api.state.entries.length, 0);
});

test('settings submit: updates the rate and all displayed conversions', () => {
  const app = h();
  app.addEntry('topup', 10, '', C.todayISO());
  app.el('rateInput').value = '200';
  app.submit(app.el('settingsForm'));

  assert.equal(app.el('leftAr').textContent, '2,000 Ar');
  assert.equal(app.el('rateLabel').textContent, '1 MUR = 200 Ar');
  assert.equal(app.el('settingsDialog').open, false);
  assert.equal(JSON.parse(app.storage.getItem('budget.offline.v1')).rate, 200);
});

test('settings submit: changes both currency labels everywhere', () => {
  const app = h({
    'budget.offline.v1': JSON.stringify({
      rate: 280, entries: [{
        id: 'seed', type: 'topup', amount: 10, note: '', date: C.todayISO(), createdAt: 1
      }]
    })
  });
  app.api.openSettingsDialog();
  // simulate a previously-saved/custom value being present
  app.el('mainCurrencySelect').appendChild(Object.assign(app.document.createElement('option'), { value: 'USD', textContent: 'USD' }));
  app.el('altCurrencySelect').appendChild(Object.assign(app.document.createElement('option'), { value: 'FMG', textContent: 'FMG' }));
  app.el('mainCurrencySelect').value = 'USD';
  app.el('altCurrencySelect').value = 'FMG';
  app.el('rateInput').value = '300';
  app.submit(app.el('settingsForm'));

  assert.equal(app.api.state.mainCurrency, 'USD');
  assert.equal(app.api.state.altCurrency, 'FMG');
  assert.equal(app.el('leftMur').textContent, '10 USD');
  assert.equal(app.el('leftAr').textContent, '3,000 FMG');
  assert.equal(app.el('rateLabel').textContent, '1 USD = 300 FMG');
  assert.equal(app.el('entryAmountLabel').textContent, 'Amount (USD)');
  assert.equal(app.el('transferAmountLabel').textContent, 'Amount (USD)');
  assert.equal(app.el('rateFromLabel').textContent, 'USD');
  assert.equal(app.el('rateToLabel').textContent, 'FMG');
  assert.equal(app.el('entryArPreview').textContent, '= 0 FMG');

  const saved = JSON.parse(app.storage.getItem('budget.offline.v1'));
  assert.equal(saved.mainCurrency, 'USD');
  assert.equal(saved.altCurrency, 'FMG');

  app.api.openEntryDialog('expense');
  app.el('entryAmount').value = '2';
  app.el('entryAmount').dispatch('input');
  assert.equal(app.el('entryArPreview').textContent, '= 600 FMG');

  const statement = app.api.exportStatement('xlsx');
  assert.equal(statement.mainCurrency, 'USD');
  assert.equal(statement.altCurrency, 'FMG');
});

test('settings submit: rejects invalid rates', () => {
  const app = h();
  app.api.openSettingsDialog();
  app.el('rateInput').value = '-10';
  app.submit(app.el('settingsForm'));
  assert.equal(app.el('settingsError').textContent, 'Enter a valid rate (0 or more).');
  assert.equal(app.api.state.rate, 100);
});

test('export buttons download an all-time Excel and PDF statement', () => {
  const app = h();
  app.addEntry('topup', 100, 'Salary', C.todayISO());
  app.addEntry('expense', 30, 'Lunch', C.todayISO());

  app.click('exportXlsxBtn');
  app.click('exportPdfBtn');

  assert.equal(app.downloads.length, 2);
  assert.equal(app.downloads[0].download, 'budget-statement-' + C.todayISO() + '.xlsx');
  assert.equal(app.downloads[0].href, 'blob:fake');
  assert.match(app.downloads[0].download, /\.xlsx$/);
  assert.match(app.downloads[1].download, /\.pdf$/);
  assert.equal(app.downloads[0].clicks, 1);
  assert.equal(app.downloads[0].removed, true);
});

test('autoDailyReport() generates and downloads both files for the last unreported day once', () => {
  const day = yesterdayISO();
  const app = h({
    'budget.offline.v1': JSON.stringify({
      rate: 100,
      entries: [{
        id: 'daily', type: 'expense', amount: 12, note: 'Taxi', date: day, createdAt: 1
      }],
      reportedDates: []
    })
  });

  assert.equal(app.downloads.length, 2, 'automatically downloaded on app load');
  assert.equal(app.downloads[0].download, `budget-statement-${day}.xlsx`);
  assert.equal(app.downloads[1].download, `budget-statement-${day}.pdf`);
  assert.deepEqual(app.api.state.reportedDates, [day]);
  assert.match(app.el('reportStatus').textContent, new RegExp(day));

  const before = app.downloads.length;
  app.api.autoDailyReport();
  assert.equal(app.downloads.length, before, 'no duplicate download on reopen');
});

test('autoDailyReport() skips a day already reported', () => {
  const day = yesterdayISO();
  const app = h({
    'budget.offline.v1': JSON.stringify({
      rate: 100,
      entries: [{
        id: 'daily', type: 'topup', amount: 12, note: '', date: day, createdAt: 1
      }],
      reportedDates: [day]
    })
  });
  assert.equal(app.downloads.length, 0);
  assert.equal(app.el('reportStatus').textContent, `Last daily report: ${day}`);
});

test('entryList delete: removes an entry after confirmation', () => {
  const app = h();
  app.addEntry('topup', 50, 'Cash', C.todayISO());
  const id = app.api.state.entries[0].id;

  app.deleteEntryById(id);
  assert.equal(app.api.state.entries.length, 0);
  assert.equal(app.el('leftMur').textContent, '100 MUR');
  assert.match(app.confirms[0], /Delete "Cash" \(50 MUR\)/);
});

test('entryList delete: keeps the entry when confirmation is declined', () => {
  const app = h();
  app.addEntry('topup', 50, 'Cash', C.todayISO());
  const id = app.api.state.entries[0].id;
  app.win.confirmResult = false;

  app.deleteEntryById(id);
  assert.equal(app.api.state.entries.length, 1);
  assert.equal(app.el('leftMur').textContent, '50 MUR');
});

test('renderSpendAlert() shows pocket and hides alert when below 60%', () => {
  const today = C.todayISO();
  const app = h({
    'budget.offline.v1': JSON.stringify({
      rate: 100,
      entries: [
        { id: 'p1', type: 'to_pocket', amount: 100, note: 'Daily pocket', date: today, createdAt: 1 },
        { id: 't1', type: 'expense', amount: 50, note: '', date: today, createdAt: 2 }
      ]
    })
  });
  assert.equal(app.el('todayPocketHint').textContent, 'Pocket for today: 100 MUR');
  assert.equal(app.el('todayPocketLeft').textContent, 'Left in pocket: 50 MUR');
  assert.equal(app.el('spendAlert').classList.contains('is-hidden'), true);
});

test('renderSpendAlert() shows warning at 60% of today pocket', () => {
  const today = C.todayISO();
  const app = h({
    'budget.offline.v1': JSON.stringify({
      rate: 100,
      entries: [
        { id: 'p1', type: 'to_pocket', amount: 100, note: 'Daily pocket', date: today, createdAt: 1 },
        { id: 't1', type: 'expense', amount: 60, note: '', date: today, createdAt: 2 }
      ]
    })
  });
  assert.equal(app.el('spendAlert').classList.contains('is-hidden'), false);
  assert.equal(app.el('spendAlert').classList.contains('high'), false);
  assert.equal(app.el('spendAlertTitle').textContent, 'Pocket spending alert');
  assert.match(app.el('spendAlertText').textContent, /60 MUR today/);
  assert.match(app.el('spendAlertText').textContent, /60%/);
  assert.match(app.el('spendAlertText').textContent, /100 MUR pocket/);
});

test('renderSpendAlert() says pocket used for today when spending reaches or passes today pocket', () => {
  const today = C.todayISO();
  const app = h({
    'budget.offline.v1': JSON.stringify({
      rate: 100,
      entries: [
        { id: 'p1', type: 'to_pocket', amount: 100, note: 'Daily pocket', date: today, createdAt: 1 },
        { id: 't1', type: 'expense', amount: 120, note: '', date: today, createdAt: 2 }
      ]
    })
  });
  assert.equal(app.el('spendAlert').classList.contains('is-hidden'), false);
  assert.equal(app.el('spendAlert').classList.contains('high'), true);
  assert.equal(app.el('spendAlertTitle').textContent, 'Pocket used for today');
  assert.equal(app.el('spendAlertText').textContent, 'You have used your pocket for today.');
  assert.equal(app.el('todayPocketLeft').textContent, 'No money left in pocket');
  assert.equal(app.el('todayPocketLeft').classList.contains('empty'), true);
});

test('renderSpendAlert() shows not-set message when there is no pocket for today', () => {
  const today = C.todayISO();
  const app = h({
    'budget.offline.v1': JSON.stringify({
      rate: 100,
      entries: [
        { id: 't1', type: 'expense', amount: 50, note: '', date: today, createdAt: 2 }
      ]
    })
  });
  assert.equal(app.el('todayPocketHint').textContent, 'Pocket for today: not set');
  assert.equal(app.el('todayPocketLeft').textContent, 'Set what you brought outside to track spending easily.');
  assert.equal(app.el('spendAlert').classList.contains('is-hidden'), true);
});

test('pocket dialog adds tranches, shows the total, and clears today pocket', () => {
  const today = C.todayISO();
  const app = h();
  app.addEntry('topup', 1000, 'Salary', today);

  app.click('setPocketBtn');
  assert.equal(app.el('pocketDialog').open, true);
  assert.equal(app.el('pocketAmount').value, '');
  assert.equal(app.el('pocketAmount').focused, true);

  app.el('pocketAmount').value = '500';
  app.submit(app.el('pocketForm'));
  assert.equal(app.el('pocketDialog').open, false);
  assert.equal(C.getPocketForDate(app.api.state, today), 500);
  assert.equal(app.el('todayPocketHint').textContent, 'Pocket for today: 500 MUR');
  assert.equal(app.el('todayPocketLeft').textContent, 'Left in pocket: 500 MUR');
  const saved = JSON.parse(app.storage.getItem('budget.offline.v1'));
  assert.ok(saved.entries.some((e) => e.type === 'to_pocket' && e.date === today && e.amount === 500));

  app.click('setPocketBtn');
  assert.equal(app.el('pocketAmount').value, '', 'each save adds a new tranche');
  app.el('pocketAmount').value = '250';
  app.submit(app.el('pocketForm'));
  assert.equal(C.getPocketForDate(app.api.state, today), 750);
  assert.equal(app.el('todayPocketHint').textContent, 'Pocket for today: 750 MUR');

  app.click('setPocketBtn');
  app.click('clearPocket');
  assert.equal(C.getPocketForDate(app.api.state, today), null);
  assert.equal(app.api.state.entries.some((e) => e.type === 'to_pocket' && e.date === today), false);
  assert.equal(app.el('todayPocketHint').textContent, 'Pocket for today: not set');
});

test('settings changes apply live while typing and cancel restores previous values', () => {
  const app = h({
    'budget.offline.v1': JSON.stringify({
      rate: 100, mainCurrency: 'MUR', altCurrency: 'Ar', entries: [], reportedDates: []
    })
  });
  app.api.openSettingsDialog();
  app.el('mainCurrencySelect').value = 'USD';
  app.el('mainCurrencySelect').dispatch('change');
  app.el('altCurrencySelect').value = 'EUR';
  app.el('altCurrencySelect').dispatch('change');
  app.el('rateInput').value = '2';
  app.el('rateInput').dispatch('input');

  assert.equal(app.el('rateLabel').textContent, '1 USD = 2 EUR');
  assert.equal(app.el('entryAmountLabel').textContent, 'Amount (USD)');
  assert.equal(app.el('ratePreview').textContent, 'Preview: 1 USD = 2 EUR');

  app.click('cancelSettings');
  assert.equal(app.el('settingsDialog').open, false);
  assert.equal(app.api.state.mainCurrency, 'MUR');
  assert.equal(app.api.state.altCurrency, 'Ar');
  assert.equal(app.api.state.rate, 100);
  assert.equal(app.el('rateLabel').textContent, '1 MUR = 100 Ar');
});

test('currency dropdowns contain common currencies and update conversion immediately on selection', () => {
  const app = h({
    'budget.offline.v1': JSON.stringify({
      rate: 100, mainCurrency: 'MUR', altCurrency: 'Ar',
      entries: [{ id: '1', type: 'topup', amount: 10, note: '', date: C.todayISO(), createdAt: 1 }],
      reportedDates: []
    })
  });
  app.api.openSettingsDialog();

  const main = app.el('mainCurrencySelect');
  const alt = app.el('altCurrencySelect');
  const mainValues = (main.options || []).map((o) => o.value);
  const altValues = (alt.options || []).map((o) => o.value);
  assert.ok(mainValues.includes('MUR'));
  assert.ok(mainValues.includes('USD'));
  assert.ok(mainValues.includes('EUR'));
  assert.ok(altValues.includes('Ar'));
  assert.ok(altValues.includes('Ar'));

  main.value = 'USD';
  main.dispatch('change');
  alt.value = 'EUR';
  alt.dispatch('change');
  app.el('rateInput').value = '0.92';
  app.el('rateInput').dispatch('input');

  assert.equal(app.el('rateLabel').textContent, '1 USD = 0.92 EUR');
  assert.equal(app.el('leftMur').textContent, '10 USD');
  assert.equal(app.el('leftAr').textContent, '9.2 EUR');
  assert.equal(app.el('ratePreview').textContent, 'Preview: 1 USD = 0.92 EUR');
});

test('expense submit is blocked until a new pocket is set', () => {
  const app = h();
  app.addEntry('topup', 1000, 'Salary', C.todayISO());

  app.api.openEntryDialog('expense');
  app.el('entryAmount').value = '10';
  app.el('entryDate').value = C.todayISO();
  app.submit(app.el('entryForm'));
  assert.match(app.el('entryError').textContent, /Set a pocket/i);
  assert.equal(app.el('entryDialog').open, true, 'dialog stays open with the error');
  assert.equal(app.api.state.entries.length, 1, 'top up only');

  app.setPocket(100);
  assert.equal(app.el('leftMur').textContent, '1000 MUR');

  app.addEntry('expense', 100, 'Lunch', C.todayISO());
  assert.equal(app.el('todayMur').textContent, '100 MUR');
  assert.equal(app.el('leftMur').textContent, '900 MUR', 'expense does not touch the big pot');

  const entriesBefore = app.api.state.entries.length;
  app.api.openEntryDialog('expense');
  app.el('entryAmount').value = '10';
  app.el('entryNote').value = 'Taxi';
  app.el('entryDate').value = C.todayISO();
  app.submit(app.el('entryForm'));
  assert.match(app.el('entryError').textContent, /new pocket/i);
  assert.equal(app.api.state.entries.length, entriesBefore);

  app.setPocket(100);
  app.addEntry('expense', 10, 'Taxi', C.todayISO());
  assert.equal(app.el('todayMur').textContent, '110 MUR');
  assert.equal(app.el('leftMur').textContent, '800 MUR', 'new pocket is funded from the big pot once');
});

test('renderReport() shows the weekly report chart, totals and category breakdown', () => {
  const today = C.todayISO();
  const app = h({
    'budget.offline.v1': JSON.stringify({
      rate: 100,
      entries: [
        { id: 't1', type: 'topup', amount: 200, note: 'Salary', date: today, createdAt: 1 },
        { id: 'e1', type: 'expense', amount: 40, note: 'Lunch', date: today, createdAt: 2 },
        { id: 'e2', type: 'expense', amount: 60, note: 'Taxi', date: today, createdAt: 3 },
        { id: 'e3', type: 'expense', amount: 25, note: 'Medicine', date: today, createdAt: 4 },
        { id: 's1', type: 'to_savings', amount: 30, note: 'Save', date: today, createdAt: 5 }
      ]
    })
  });

  assert.equal(app.el('reportSpent').textContent, '125 MUR');
  assert.equal(app.el('reportSpentAr').textContent, '12,500 Ar');
  assert.equal(app.el('reportTopups').textContent, '200 MUR');
  assert.equal(app.el('reportSaved').textContent, '30 MUR');
  const range = C.weekRange(today);
  assert.equal(app.el('reportPeriodLabel').textContent,
    `${C.formatDate(range.start)} – ${C.formatDate(range.end)}`);
  assert.equal(app.el('reportWeekBtn').getAttribute('aria-pressed'), 'true');
  assert.equal(app.el('reportMonthBtn').getAttribute('aria-pressed'), 'false');

  const chart = app.el('reportChart').innerHTML;
  assert.match(chart, /<svg/);
  assert.match(chart, /class="report-bar"/);
  assert.equal((chart.match(/class="report-bar"/g) || []).length, 7);
  assert.match(chart, /125 MUR/);

  const categories = app.el('reportCategories').innerHTML;
  assert.match(categories, /Transport/);
  assert.match(categories, /60 MUR/);
  assert.match(categories, /48%/);
  assert.ok(categories.indexOf('Transport') < categories.indexOf('Food'), 'largest category first');
  assert.match(categories, /Health/);
  assert.match(app.el('entryList').innerHTML, /Food/, 'activity list shows the automatic category');
});

test('report tabs and navigation switch period while disabling future periods', () => {
  const today = C.todayISO();
  const now = new Date();
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const monthNames = ['January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'];
  const app = h({
    'budget.offline.v1': JSON.stringify({
      rate: 100,
      entries: [
        { id: 't1', type: 'topup', amount: 100, note: 'Salary', date: today, createdAt: 1 },
        { id: 'e1', type: 'expense', amount: 40, note: 'Lunch', date: today, createdAt: 2 }
      ]
    })
  });

  assert.equal(app.el('reportNextBtn').disabled, true, 'already on current week');

  app.click('reportMonthBtn');
  assert.equal(app.el('reportMonthBtn').getAttribute('aria-pressed'), 'true');
  assert.match(app.el('reportPeriodLabel').textContent,
    new RegExp(monthNames[now.getMonth()] + '\\s+' + now.getFullYear()));
  assert.equal((app.el('reportChart').innerHTML.match(/class="report-bar"/g) || []).length, daysInMonth);
  assert.equal(app.el('reportNextBtn').disabled, true);

  app.click('reportPrevBtn');
  assert.equal(app.el('reportSpent').textContent, '0 MUR');
  assert.match(app.el('reportChart').innerHTML, /No expenses in this period/);
  assert.match(app.el('reportCategories').innerHTML, /No expenses in this period/);
  assert.equal(app.el('reportNextBtn').disabled, false);

  app.click('reportNextBtn');
  assert.equal(app.el('reportSpent').textContent, '40 MUR');
  assert.equal(app.el('reportNextBtn').disabled, true);

  app.click('reportWeekBtn');
  assert.equal(app.el('reportSpent').textContent, '40 MUR');
  assert.equal((app.el('reportChart').innerHTML.match(/class="report-bar"/g) || []).length, 7);
});

test('expense dialog previews the automatic category from the note', () => {
  const app = h();
  app.api.openEntryDialog('expense');
  app.el('entryNote').value = 'Lunch with team';
  app.input('entryNote');
  assert.equal(app.el('entryCategoryPreview').textContent, 'Category: Food');

  app.el('entryNote').value = 'Taxi home';
  app.input('entryNote');
  assert.equal(app.el('entryCategoryPreview').textContent, 'Category: Transport');

  app.el('entryNote').value = 'Random thing';
  app.input('entryNote');
  assert.equal(app.el('entryCategoryPreview').textContent, 'Category: Other');

  app.api.openEntryDialog('topup');
  assert.equal(app.el('entryCategoryPreview').textContent, '');
});

test('pocket submit refuses an amount larger than the pot', () => {
  const today = C.todayISO();
  const app = h();
  app.addEntry('topup', 100, 'Salary', today);
  assert.equal(app.el('leftMur').textContent, '100 MUR');

  app.setPocket(101);
  assert.match(app.el('pocketError').textContent, /Not enough in your pot/);
  assert.equal(app.el('pocketDialog').open, true, 'dialog stays open with the error');
  assert.equal(C.getPocketForDate(app.api.state, today), null, 'no pocket created');
  assert.equal(app.el('leftMur').textContent, '100 MUR', 'big pot unchanged');

  app.setPocket(100);
  assert.equal(app.el('pocketDialog').open, false);
  assert.equal(C.getPocketForDate(app.api.state, today), 100);
  assert.equal(app.el('leftMur').textContent, '100 MUR');
});
