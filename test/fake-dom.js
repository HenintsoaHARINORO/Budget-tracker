'use strict';

// Minimal DOM/storage fakes, just enough to run app.js in Node with no packages.

class FakeElement {
  constructor(id) {
    this.id = id;
    this.tagName = String(id || '').toUpperCase();
    this.listeners = {};
    this.textContent = '';
    this.innerHTML = '';
    this.value = '';
    this.checked = false;
    this.attributes = {};
    this.open = false;
    this.focused = false;
    this.selected = false;
    this.options = [];
    this.children = [];
    const classes = new Set();
    this.classList = {
      add(...names) { names.forEach((n) => classes.add(n)); },
      remove(...names) { names.forEach((n) => classes.delete(n)); },
      toggle(name, force) {
        if (force === undefined) {
          if (classes.has(name)) { classes.delete(name); return false; }
          classes.add(name); return true;
        }
        if (force) { classes.add(name); return true; }
        classes.delete(name); return false;
      },
      contains(name) { return classes.has(name); },
      toArray() { return Array.from(classes); }
    };
  }

  addEventListener(type, fn) {
    (this.listeners[type] || (this.listeners[type] = [])).push(fn);
  }

  dispatch(type, event) {
    (this.listeners[type] || []).forEach((fn) => fn(event || { target: this }));
  }

  focus() { this.focused = true; }
  select() { this.selected = true; }
  click() { this.clicks = (this.clicks || 0) + 1; }
  remove() { this.removed = true; }
  appendChild(child) {
    this.children.push(child);
    this.options.push(child);
    if (this.value === '' && child && child.value !== undefined) {
      this.value = child.value;
    }
    return child;
  }

  reset() {
    this.value = '';
    this.checked = false;
  }

  setAttribute(key, value) {
    this.attributes[key] = String(value);
    if (key === 'open') this.open = true;
  }

  removeAttribute(key) {
    delete this.attributes[key];
    if (key === 'open') this.open = false;
  }

  getAttribute(key) {
    return Object.prototype.hasOwnProperty.call(this.attributes, key)
      ? this.attributes[key]
      : null;
  }

  showModal() {
    this.open = true;
    this.modalCalls = (this.modalCalls || 0) + 1;
  }

  close() {
    this.open = false;
    this.closeCalls = (this.closeCalls || 0) + 1;
  }
}

class FakeDocument {
  constructor() {
    this.elements = {};
    this.body = new FakeElement('body');
    this.body.children = [];
  }

  getElementById(id) {
    return this.elements[id] || (this.elements[id] = new FakeElement(id));
  }

  createElement(tag) {
    return new FakeElement(tag);
  }

  appendChild(child) {
    this.body.children.push(child);
  }
}

class FakeStorage {
  constructor(initial) {
    this.data = Object.assign({}, initial);
  }

  getItem(key) {
    return Object.prototype.hasOwnProperty.call(this.data, key) ? this.data[key] : null;
  }

  setItem(key, value) {
    this.data[key] = String(value);
  }
}

function makeAppHarness(Core, initialStorage) {
  const fs = require('fs');
  const path = require('path');
  const vm = require('vm');
  const Export = require('../export.js');
  const document = new FakeDocument();
  const storage = new FakeStorage(initialStorage);
  const confirms = [];

  const winListeners = {};
  const win = {
    BudgetCore: Core,
    BudgetExport: Export,
    confirm(message) {
      confirms.push(message);
      return this.confirmResult !== false;
    },
    addEventListener(type, fn) {
      (winListeners[type] || (winListeners[type] = [])).push(fn);
    }
  };

  const radios = {
    to: Object.assign(new FakeElement('to_savings_radio'), { value: 'to_savings' }),
    from: Object.assign(new FakeElement('from_savings_radio'), { value: 'from_savings' })
  };

  // Emulate native radio-group behaviour: checking one unchecks the other.
  let toChecked = true;
  let fromChecked = false;
  Object.defineProperty(radios.to, 'checked', {
    get() { return toChecked; },
    set(v) { toChecked = !!v; if (toChecked) fromChecked = false; }
  });
  Object.defineProperty(radios.from, 'checked', {
    get() { return fromChecked; },
    set(v) { fromChecked = !!v; if (fromChecked) toChecked = false; }
  });

  // A real <form>.reset() clears its child inputs; the fake form must too.
  document.getElementById('entryForm').reset = () => {
    ['entryAmount', 'entryNote', 'entryDate'].forEach((id) => el(id).reset());
  };
  document.getElementById('transferForm').reset = () => {
    ['transferAmount', 'transferNote'].forEach((id) => el(id).reset());
    radios.to.checked = true;
  };
  document.getElementById('pocketForm').reset = () => {
    ['pocketAmount'].forEach((id) => el(id).reset());
  };

  const transferForm = document.getElementById('transferForm');
  transferForm.querySelector = (selector) => {
    if (selector.includes(':checked')) return radios.from.checked ? radios.from : radios.to;
    if (selector.includes('value="from_savings"')) return radios.from;
    if (selector.includes('value="to_savings"')) return radios.to;
    return null;
  };

  const entryList = document.getElementById('entryList');
  const swRegistrations = [];

  class FakeBlob {
    constructor(parts, options) {
      this.parts = parts;
      this.type = options && options.type;
      this.size = parts.reduce((sum, p) => sum + (p.length || 0), 0);
    }
  }

  const context = {
    window: win,
    document,
    localStorage: storage,
    Blob: FakeBlob,
    URL: {
      createObjectURL(blob) { return 'blob:fake'; },
      revokeObjectURL() {}
    },
    setTimeout() {},
    navigator: {
      serviceWorker: {
        register(url) {
          swRegistrations.push(url);
          return Promise.resolve({});
        }
      }
    },
    location: { protocol: 'http:', hostname: 'localhost' },
    crypto: undefined,
    console
  };
  context.globalThis = context;

  const code = fs.readFileSync(
    path.join(__dirname, '..', 'app.js'),
    'utf8'
  );
  vm.runInNewContext(code, context, { filename: 'app.js' });

  const el = (id) => document.getElementById(id);

  // Seed currency selects with the same options as index.html (fake DOM has no HTML parser).
  const currencyOptions = [
    ['MUR', 'MUR — Mauritian Rupee'],
    ['Ar', 'Ar — Ariary (MGA)'],
    ['USD', 'USD — US Dollar'],
    ['EUR', 'EUR — Euro'],
    ['GBP', 'GBP — British Pound'],
    ['ZAR', 'ZAR — South African Rand'],
    ['INR', 'INR — Indian Rupee'],
    ['SCR', 'SCR — Seychellois Rupee'],
    ['KES', 'KES — Kenyan Shilling'],
    ['CAD', 'CAD — Canadian Dollar'],
    ['AUD', 'AUD — Australian Dollar']
  ];
  ['mainCurrencySelect', 'altCurrencySelect'].forEach((id) => {
    const sel = el(id);
    sel.tagName = 'SELECT';
    currencyOptions.forEach(([value, label]) => {
      const opt = new FakeElement('option');
      opt.tagName = 'OPTION';
      opt.value = value;
      opt.textContent = label;
      sel.appendChild(opt);
    });
    sel.value = id === 'mainCurrencySelect' ? 'MUR' : 'Ar';
  });

  const submit = (form) => form.dispatch('submit', { preventDefault() {} });
  const click = (id) => el(id).dispatch('click', { target: el(id) });
  const input = (id) => el(id).dispatch('input', { target: el(id) });

  const addEntry = (type, amount, note, date) => {
    click(type === 'topup' ? 'addTopupBtn' : 'addExpenseBtn');
    el('entryAmount').value = String(amount);
    el('entryNote').value = note || '';
    el('entryDate').value = date || Core.todayISO();
    submit(el('entryForm'));
  };

  const setPocket = (amount, date) => {
    click('setPocketBtn');
    el('pocketAmount').value = String(amount);
    submit(el('pocketForm'));
  };

  const setDirection = (value) => {
    radios.to.checked = value === 'to_savings';
    radios.from.checked = value === 'from_savings';
  };

  const deleteEntryById = (id) => {
    const button = new FakeElement('delete_' + id);
    button.attributes['data-delete'] = id;
    entryList.dispatch('click', {
      target: { closest: () => button }
    });
  };

  return {
    Core,
    context,
    win,
    document,
    el,
    storage,
    radios,
    confirms,
    swRegistrations,
    get downloads() { return document.body.children.filter((c) => c.download); },
    winListeners,
    submit,
    click,
    input,
    addEntry,
    setPocket,
    setDirection,
    deleteEntryById,
    api: win.__budgetTest
  };
}

module.exports = { FakeElement, FakeDocument, FakeStorage, makeAppHarness };
