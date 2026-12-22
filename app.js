(() => {
  'use strict';

  const C = window.BudgetCore;
  const E = window.BudgetExport;

  // ---------- State ----------
  let state = C.loadState(localStorage);

  function saveState() {
    C.saveState(localStorage, state);
  }

  function computeTotals() {
    return C.computeTotals(state.entries, C.todayISO());
  }

  function formatAr(amount) {
    return C.formatAr(amount, state.rate, state.altCurrency);
  }

  // ---------- DOM ----------
  const $ = (id) => document.getElementById(id);

  const leftMur = $('leftMur');
  const leftAr = $('leftAr');
  const todayMur = $('todayMur');
  const todayAr = $('todayAr');
  const savingsMur = $('savingsMur');
  const savingsAr = $('savingsAr');
  const rateLabel = $('rateLabel');
  const entryList = $('entryList');
  const entryCount = $('entryCount');
  const todayPocketHint = $('todayPocketHint');
  const todayPocketLeft = $('todayPocketLeft');
  const spendAlert = $('spendAlert');
  const spendAlertTitle = $('spendAlertTitle');
  const spendAlertText = $('spendAlertText');
  const ratePreview = $('ratePreview');

  const entryDialog = $('entryDialog');
  const entryForm = $('entryForm');
  const entryDialogTitle = $('entryDialogTitle');
  const entryAmount = $('entryAmount');
  const entryAmountLabel = $('entryAmountLabel');
  const entryNote = $('entryNote');
  const entryDate = $('entryDate');
  const entryError = $('entryError');
  const entryArPreview = $('entryArPreview');
  const saveEntryBtn = $('saveEntry');

  const transferDialog = $('transferDialog');
  const transferForm = $('transferForm');
  const transferAmount = $('transferAmount');
  const transferAmountLabel = $('transferAmountLabel');
  const transferNote = $('transferNote');
  const transferError = $('transferError');
  const transferArPreview = $('transferArPreview');

  const settingsDialog = $('settingsDialog');
  const settingsForm = $('settingsForm');
  const rateInput = $('rateInput');
  const mainCurrencySelect = $('mainCurrencySelect');
  const altCurrencySelect = $('altCurrencySelect');
  const rateFromLabel = $('rateFromLabel');
  const rateToLabel = $('rateToLabel');
  const rateHint = $('rateHint');
  const settingsError = $('settingsError');
  const reportStatus = $('reportStatus');

  const pocketDialog = $('pocketDialog');
  const pocketForm = $('pocketForm');
  const pocketAmount = $('pocketAmount');
  const pocketAmountLabel = $('pocketAmountLabel');
  const pocketArPreview = $('pocketArPreview');
  const pocketError = $('pocketError');

  let currentEntryType = 'expense';

  // ---------- Render ----------
  function computeSpendAlert() {
    const today = C.todayISO();
    const spentToday = C.computeTotals(state.entries, today).spentToday;
    const pocket = C.getPocketForDate(state, today);
    return {
      spentToday,
      pocket,
      alert: pocket !== null ? C.dailySpendAlert(spentToday, pocket, 0.6, 'pocket') : null
    };
  }

  function renderSpendAlert(info) {
    const data = info || computeSpendAlert();

    if (todayPocketHint) {
      todayPocketHint.textContent = data.pocket !== null
        ? `Pocket for today: ${C.formatMur(data.pocket, state.mainCurrency)}`
        : 'Pocket for today: not set';
    }

    if (todayPocketLeft) {
      if (data.pocket === null) {
        todayPocketLeft.textContent = 'Set what you brought outside to track spending easily.';
        todayPocketLeft.classList.remove('empty');
      } else {
        const left = Math.max(0, C.round2(data.pocket - data.spentToday));
        if (left === 0) {
          todayPocketLeft.textContent = 'No money left in pocket';
          todayPocketLeft.classList.add('empty');
        } else {
          todayPocketLeft.textContent = `Left in pocket: ${C.formatMur(left, state.mainCurrency)}`;
          todayPocketLeft.classList.remove('empty');
        }
      }
    }

    if (!spendAlert || !spendAlertText || !spendAlertTitle) return;
    if (!data.alert) {
      spendAlert.classList.add('is-hidden');
      spendAlert.classList.remove('high');
      spendAlertText.textContent = '';
      return;
    }

    const a = data.alert;
    spendAlert.classList.remove('is-hidden');
    spendAlert.classList.toggle('high', a.level === 'high');
    spendAlertTitle.textContent = a.level === 'high'
      ? 'Pocket used for today'
      : 'Pocket spending alert';
    spendAlertText.textContent = a.level === 'high'
      ? 'You have used your pocket for today.'
      : `You spent ${C.formatMur(data.spentToday, state.mainCurrency)} today, which is ${a.percent}% of your ${C.formatMur(data.pocket, state.mainCurrency)} pocket. That has reached the ${a.thresholdPercent}% alert level.`;
  }

  function render() {
    const t = computeTotals();
    const alertInfo = computeSpendAlert();

    leftMur.textContent = C.formatMur(t.pot, state.mainCurrency);
    leftAr.textContent = formatAr(t.pot);
    todayMur.textContent = C.formatMur(t.spentToday, state.mainCurrency);
    todayAr.textContent = formatAr(t.spentToday);
    savingsMur.textContent = C.formatMur(t.savings, state.mainCurrency);
    savingsAr.textContent = formatAr(t.savings);
    rateLabel.textContent = `1 ${state.mainCurrency} = ${C.formatRateNumber(state.rate)} ${state.altCurrency}`;
    renderSpendAlert(alertInfo);
    renderCurrencyLabels();
    renderEntries();
  }

  function renderCurrencyLabels() {
    entryAmountLabel.textContent = `Amount (${state.mainCurrency})`;
    transferAmountLabel.textContent = `Amount (${state.mainCurrency})`;
    if (pocketAmountLabel) pocketAmountLabel.textContent = `Pocket to add (${state.mainCurrency})`;
    rateFromLabel.textContent = state.mainCurrency;
    rateToLabel.textContent = state.altCurrency;
    rateHint.textContent = `${state.altCurrency} equivalent shown below and in statements.`;
    updateRatePreview();
    updateEntryPreview();
    updateTransferPreview();
    updatePocketPreview();
  }

  function updatePocketPreview() {
    if (!pocketArPreview) return;
    const amount = C.parseAmount(pocketAmount.value);
    if (!isFinite(amount) || amount < 0) {
      pocketArPreview.textContent = `= 0 ${state.altCurrency}`;
      return;
    }
    pocketArPreview.textContent = '= ' + formatAr(amount);
  }

  function settingsValues() {
    const parsedRate = C.parseAmount(rateInput.value);
    return {
      mainCurrency: C.normalizeCurrency(mainCurrencySelect.value, state.mainCurrency),
      altCurrency: C.normalizeCurrency(altCurrencySelect.value, state.altCurrency),
      rate: isFinite(parsedRate) && parsedRate >= 0 ? parsedRate : state.rate
    };
  }

  function updateRatePreview() {
    if (!ratePreview) return;
    const v = settingsValues();
    ratePreview.textContent = `Preview: 1 ${v.mainCurrency} = ${C.formatRateNumber(v.rate)} ${v.altCurrency}`;
  }

  function applySettingsLive() {
    settingsError.textContent = '';
    const v = settingsValues();
    state.rate = v.rate;
    state.mainCurrency = v.mainCurrency;
    state.altCurrency = v.altCurrency;
    render();
  }

  function renderEntries() {
    const entries = C.sortEntries(state.entries);
    entryCount.textContent = entries.length === 1 ? '1 entry' : `${entries.length} entries`;

    if (entries.length === 0) {
      entryList.innerHTML = '<li class="empty" id="emptyState"><p class="empty-title">No activity yet</p><p class="muted">Add a top up or an expense to get started.</p></li>';
      return;
    }

    entryList.innerHTML = entries.map((e) => {
      const title = C.entryTitle(e);
      const meta = C.entryMeta(e);
      const sign = C.amountPrefix(e.type);
      return `
        <li class="entry-item" data-id="${C.escapeHtml(e.id)}">
          <div class="entry-left">
            <span class="entry-dot ${C.escapeHtml(e.type)}" aria-hidden="true"></span>
            <div class="entry-main">
              <p class="entry-title">${C.escapeHtml(title)}</p>
              <p class="entry-meta">${C.escapeHtml(meta)}</p>
            </div>
          </div>
          <div class="entry-right">
            <div class="entry-amounts">
              <p class="entry-mur ${C.escapeHtml(e.type)}">${sign}${C.escapeHtml(C.formatMur(e.amount))}</p>
              <p class="entry-ar">${sign}${C.escapeHtml(formatAr(e.amount))}</p>
            </div>
            <button type="button" class="entry-delete" data-delete="${C.escapeHtml(e.id)}" aria-label="Delete entry" title="Delete">✕</button>
          </div>
        </li>
      `;
    }).join('');
  }

  // ---------- Dialog helpers ----------
  function openDialog(dialog) {
    if (typeof dialog.showModal === 'function') {
      dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  function closeDialog(dialog) {
    if (typeof dialog.close === 'function') {
      dialog.close();
    } else {
      dialog.removeAttribute('open');
    }
  }

  function wireBackdropClose(dialog) {
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) closeDialog(dialog);
    });
  }

  // ---------- Entry (expense / topup) ----------
  function openEntryDialog(type) {
    currentEntryType = type;
    entryDialogTitle.textContent = type === 'expense' ? 'Add expense' : 'Add top up';
    entryNote.placeholder = type === 'expense' ? 'e.g. Lunch' : 'e.g. Salary, gift, refund';
    saveEntryBtn.textContent = 'Save';
    entryForm.reset();
    entryDate.value = C.todayISO();
    entryError.textContent = '';
    updateEntryPreview();
    openDialog(entryDialog);
    entryAmount.focus();
  }

  function updateEntryPreview() {
    const amount = C.parseAmount(entryAmount.value);
    if (!isFinite(amount) || amount < 0) {
      entryArPreview.textContent = `= 0 ${state.altCurrency}`;
      return;
    }
    entryArPreview.textContent = '= ' + formatAr(amount);
  }

  entryAmount.addEventListener('input', updateEntryPreview);
  $('addExpenseBtn').addEventListener('click', () => openEntryDialog('expense'));
  $('addTopupBtn').addEventListener('click', () => openEntryDialog('topup'));
  $('closeEntryDialog').addEventListener('click', () => closeDialog(entryDialog));
  $('cancelEntry').addEventListener('click', () => closeDialog(entryDialog));
  wireBackdropClose(entryDialog);

  entryForm.addEventListener('submit', (event) => {
    event.preventDefault();
    entryError.textContent = '';

    const amount = C.parseAmount(entryAmount.value);
    const note = entryNote.value.trim();
    const date = entryDate.value;

    if (!isFinite(amount) || amount <= 0) {
      entryError.textContent = 'Enter an amount greater than 0.';
      entryAmount.focus();
      return;
    }
    if (!date) {
      entryError.textContent = 'Choose a date.';
      entryDate.focus();
      return;
    }
    if (currentEntryType === 'expense') {
      const reason = C.expenseBlockReason(state, date);
      if (reason) {
        entryError.textContent = reason;
        entryAmount.focus();
        return;
      }
    }

    state.entries.push(C.makeEntry(currentEntryType, amount, note, date, C.uid()));
    saveState();
    render();
    closeDialog(entryDialog);
  });

  // ---------- Daily pocket ----------
  function openPocketDialog() {
    if (!pocketDialog) return;
    pocketAmount.value = '';
    pocketError.textContent = '';
    updatePocketPreview();
    openDialog(pocketDialog);
    pocketAmount.focus();
  }

  $('setPocketBtn').addEventListener('click', openPocketDialog);
  $('closePocketDialog').addEventListener('click', () => closeDialog(pocketDialog));
  $('cancelPocket').addEventListener('click', () => closeDialog(pocketDialog));
  wireBackdropClose(pocketDialog);
  pocketAmount.addEventListener('input', updatePocketPreview);

  $('clearPocket').addEventListener('click', () => {
    const err = C.setPocketForDate(state, C.todayISO(), null);
    if (err) {
      pocketError.textContent = err;
      return;
    }
    saveState();
    render();
    closeDialog(pocketDialog);
  });

  pocketForm.addEventListener('submit', (event) => {
    event.preventDefault();
    pocketError.textContent = '';
    const raw = pocketAmount.value.trim();
    if (raw === '') {
      const err = C.setPocketForDate(state, C.todayISO(), null);
      if (err) { pocketError.textContent = err; return; }
      saveState();
      render();
      closeDialog(pocketDialog);
      return;
    }
    const amount = C.parseAmount(raw);
    if (!isFinite(amount) || amount < 0) {
      pocketError.textContent = 'Enter a valid amount (0 or more).';
      pocketAmount.focus();
      return;
    }
    const fundError = C.pocketFundError(state, amount);
    if (fundError) {
      pocketError.textContent = fundError;
      pocketAmount.focus();
      return;
    }
    const err = C.setPocketForDate(state, C.todayISO(), amount);
    if (err) {
      pocketError.textContent = err;
      pocketAmount.focus();
      return;
    }
    saveState();
    render();
    closeDialog(pocketDialog);
  });

  // ---------- Transfer ----------
  function openTransferDialog() {
    transferForm.reset();
    transferError.textContent = '';
    const defaultRadio = transferForm.querySelector('input[name="transferDirection"][value="to_savings"]');
    if (defaultRadio) defaultRadio.checked = true;
    updateTransferPreview();
    openDialog(transferDialog);
    transferAmount.focus();
  }

  function updateTransferPreview() {
    const amount = C.parseAmount(transferAmount.value);
    if (!isFinite(amount) || amount < 0) {
      transferArPreview.textContent = `= 0 ${state.altCurrency}`;
      return;
    }
    transferArPreview.textContent = '= ' + formatAr(amount);
  }

  transferAmount.addEventListener('input', updateTransferPreview);
  $('transferBtn').addEventListener('click', openTransferDialog);
  $('closeTransferDialog').addEventListener('click', () => closeDialog(transferDialog));
  $('cancelTransfer').addEventListener('click', () => closeDialog(transferDialog));
  wireBackdropClose(transferDialog);

  transferForm.addEventListener('submit', (event) => {
    event.preventDefault();
    transferError.textContent = '';

    const amount = C.parseAmount(transferAmount.value);
    const note = transferNote.value.trim();
    const direction = transferForm.querySelector('input[name="transferDirection"]:checked');
    const type = direction ? direction.value : 'to_savings';
    const totals = computeTotals();

    if (!isFinite(amount) || amount <= 0) {
      transferError.textContent = 'Enter an amount greater than 0.';
      transferAmount.focus();
      return;
    }
    if (type === 'to_savings' && amount > totals.pot + 0.0001) {
      transferError.textContent = 'Not enough in your pot for this transfer.';
      transferAmount.focus();
      return;
    }
    if (type === 'from_savings' && amount > totals.savings + 0.0001) {
      transferError.textContent = 'Not enough in savings for this transfer.';
      transferAmount.focus();
      return;
    }

    state.entries.push(C.makeEntry(type, amount, note, C.todayISO(), C.uid()));
    saveState();
    render();
    closeDialog(transferDialog);
  });

  // ---------- Settings ----------
  let settingsSnapshot = null;

  function snapshotSettings() {
    settingsSnapshot = {
      rate: state.rate,
      mainCurrency: state.mainCurrency,
      altCurrency: state.altCurrency
    };
  }

  function restoreSettingsSnapshot() {
    if (!settingsSnapshot) return;
    state.rate = settingsSnapshot.rate;
    state.mainCurrency = settingsSnapshot.mainCurrency;
    state.altCurrency = settingsSnapshot.altCurrency;
    render();
  }

  function ensureCurrencyOption(select, value) {
    if (!select || !select.options) return;
    const exists = Array.from(select.options).some((o) => o.value === value);
    if (exists) return;
    const opt = document.createElement('option');
    opt.value = value;
    opt.textContent = value;
    select.appendChild(opt);
  }

  function openSettingsDialog() {
    snapshotSettings();
    rateInput.value = String(state.rate);
    ensureCurrencyOption(mainCurrencySelect, state.mainCurrency);
    ensureCurrencyOption(altCurrencySelect, state.altCurrency);
    mainCurrencySelect.value = state.mainCurrency;
    altCurrencySelect.value = state.altCurrency;
    settingsError.textContent = '';
    openDialog(settingsDialog);
    updateRatePreview();
    rateInput.focus();
    rateInput.select();
  }

  function cancelSettingsDialog() {
    restoreSettingsSnapshot();
    closeDialog(settingsDialog);
  }

  $('settingsBtn').addEventListener('click', openSettingsDialog);
  $('closeSettingsDialog').addEventListener('click', cancelSettingsDialog);
  $('cancelSettings').addEventListener('click', cancelSettingsDialog);
  settingsDialog.addEventListener('click', (event) => {
    if (event.target === settingsDialog) cancelSettingsDialog();
  });
  settingsDialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    cancelSettingsDialog();
  });

  rateInput.addEventListener('input', applySettingsLive);
  mainCurrencySelect.addEventListener('change', applySettingsLive);
  altCurrencySelect.addEventListener('change', applySettingsLive);

  settingsForm.addEventListener('submit', (event) => {
    event.preventDefault();
    settingsError.textContent = '';

    const rate = C.parseAmount(rateInput.value);
    if (!isFinite(rate) || rate < 0) {
      settingsError.textContent = 'Enter a valid rate (0 or more).';
      rateInput.focus();
      return;
    }

    applySettingsLive();
    saveState();
    settingsSnapshot = null;
    closeDialog(settingsDialog);
  });

  // ---------- Delete ----------
  entryList.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-delete]');
    if (!btn) return;
    const id = btn.getAttribute('data-delete');
    if (!id) return;

    const entry = state.entries.find((e) => e.id === id);
    if (!entry) return;

    const ok = window.confirm(`Delete "${C.entryTitle(entry)}" (${C.formatMur(entry.amount)})?`);
    if (!ok) return;

    state.entries = state.entries.filter((e) => e.id !== id);
    saveState();
    render();
  });

  // ---------- Statements / exports ----------
  function renderReportStatus() {
    const dates = Array.isArray(state.reportedDates) ? state.reportedDates : [];
    reportStatus.textContent = dates.length
      ? `Last daily report: ${dates.slice().sort().pop()}`
      : 'No daily report generated yet';
  }

  function downloadBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  function exportStatement(kind, options) {
    const settings = {
      mainCurrency: state.mainCurrency,
      altCurrency: state.altCurrency
    };
    const statement = E.buildStatement(state.entries, state.rate, Object.assign({}, options, settings));
    const isXlsx = kind === 'xlsx';
    const data = isXlsx ? E.buildXlsx(statement) : E.buildPdf(statement);
    const blob = new Blob([data], {
      type: isXlsx
        ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        : 'application/pdf'
    });
    downloadBlob(blob, E.filename(statement, kind));
    return statement;
  }

  function autoDailyReport() {
    const today = C.todayISO();
    const date = C.latestPastDateWithEntries(state.entries, today);
    if (!date || (state.reportedDates || []).indexOf(date) !== -1) return null;

    const statement = exportStatement('xlsx', { from: date, to: date });
    exportStatement('pdf', { from: date, to: date });
    C.markReportedState(state, date);
    saveState();
    renderReportStatus();
    reportStatus.textContent += ' (downloaded)';
    return statement;
  }

  $('exportXlsxBtn').addEventListener('click', () => exportStatement('xlsx'));
  $('exportPdfBtn').addEventListener('click', () => exportStatement('pdf'));

  // ---------- Service worker ----------
  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    const isLocalhost = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    const isSecure = location.protocol === 'https:' || isLocalhost;
    if (!isSecure) return;

    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }

  // ---------- Init ----------
  render();
  renderReportStatus();
  autoDailyReport();
  registerServiceWorker();

  // Expose a tiny testing seam (only used by the headless test harness).
  window.__budgetTest = {
    get state() { return state; },
    render,
    renderEntries,
    renderCurrencyLabels,
    openDialog,
    closeDialog,
    wireBackdropClose,
    openEntryDialog,
    updateEntryPreview,
    openTransferDialog,
    updateTransferPreview,
    openPocketDialog,
    updatePocketPreview,
    openSettingsDialog,
    registerServiceWorker,
    saveState,
    computeTotals,
    formatAr,
    renderReportStatus,
    downloadBlob,
    exportStatement,
    autoDailyReport
  };
})();
