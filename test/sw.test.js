'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const CODE = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');

function makeSW(options) {
  options = options || {};
  const listeners = {};
  const added = [];
  const deleted = [];
  const puts = [];
  const fetched = [];
  const claimed = [];
  let skipped = 0;

  const stores = Object.assign({}, options.stores);
  const cache = {
    addAll(urls) { added.push(urls.slice()); },
    match(request) {
      let key = typeof request === 'string' ? request : request.url;
      // Browsers resolve relative cache keys against the service worker scope.
      if (typeof key === 'string' && key.startsWith('./')) {
        key = self.location.origin + '/' + key.slice(2);
      }
      return stores[key] || undefined;
    },
    put(request, response) {
      puts.push({ key: typeof request === 'string' ? request : request.url, response });
    }
  };

  const caches = {
    open(name) { return Promise.resolve(cache); },
    match(request) { return Promise.resolve(cache.match(request)); },
    keys() { return Promise.resolve(options.cacheNames || ['budget-offline-v12', 'budget-offline-v11', 'budget-offline-v10', 'old-cache']); },
    delete(name) { deleted.push(name); return Promise.resolve(true); }
  };

  const self = {
    location: { origin: 'http://localhost:8000' },
    addEventListener(type, fn) { (listeners[type] || (listeners[type] = [])).push(fn); },
    skipWaiting() { skipped += 1; },
    clients: { claim() { claimed.push(true); } }
  };

  const fakeFetch = (request) => {
    fetched.push(request.url);
    if (options.fetchFails) return Promise.reject(new Error('offline'));
    return Promise.resolve({
      status: 200,
      type: 'basic',
      clone() { return { cloned: true }; }
    });
  };

  const context = {
    self,
    caches,
    URL,
    fetch: fakeFetch,
    Promise,
    console
  };
  context.globalThis = context;
  vm.runInNewContext(CODE, context, { filename: 'sw.js' });

  return {
    listeners,
    added,
    deleted,
    puts,
    fetched,
    claimed,
    get skipped() { return skipped; },
    dispatch(type, event) {
      (listeners[type] || []).forEach((fn) => fn(event));
    }
  };
}

function fetchEvent(request) {
  return {
    request,
    respondWith(promise) { this.response = promise; }
  };
}

test('install caches every app asset and skips waiting', async () => {
  const sw = makeSW();
  let done;
  sw.dispatch('install', { waitUntil(p) { done = p; } });
  await done;

  assert.equal(sw.added.length, 1);
  assert.deepEqual(Array.from(sw.added[0]), [
    './', './index.html', './styles.css', './budget-core.js',
    './export.js', './app.js', './manifest.webmanifest', './icon.svg'
  ]);
  assert.equal(sw.skipped, 1);
});

test('activate deletes stale caches and claims clients', async () => {
  const sw = makeSW();
  let done;
  sw.dispatch('activate', { waitUntil(p) { done = p; } });
  await done;

  const current = CODE.match(/CACHE_NAME = '([^']+)'/)[1];
  assert.deepEqual(Array.from(sw.deleted),
    ['budget-offline-v12', 'budget-offline-v11', 'budget-offline-v10', 'old-cache']
      .filter((name) => name !== current));
  assert.equal(sw.claimed.length, 1);
});

test('fetch serves a cached hit without going to the network', async () => {
  const cached = { fromCache: true };
  const sw = makeSW({
    stores: { 'http://localhost:8000/index.html': cached }
  });
  const event = fetchEvent({ method: 'GET', url: 'http://localhost:8000/index.html' });
  sw.dispatch('fetch', event);
  const response = await event.response;

  assert.equal(response, cached);
  assert.deepEqual(sw.fetched, []);
});

test('fetch caches a successful network response', async () => {
  const sw = makeSW();
  const event = fetchEvent({ method: 'GET', url: 'http://localhost:8000/styles.css' });
  sw.dispatch('fetch', event);
  const response = await event.response;

  assert.equal(response.status, 200);
  assert.deepEqual(sw.fetched, ['http://localhost:8000/styles.css']);
  assert.equal(sw.puts.length, 1);
  assert.deepEqual(sw.puts[0].response, { cloned: true });
});

test('fetch ignores non-GET requests and cross-origin URLs', () => {
  const sw = makeSW();
  const post = fetchEvent({ method: 'POST', url: 'http://localhost:8000/x' });
  sw.dispatch('fetch', post);
  assert.equal(post.response, undefined);

  const external = fetchEvent({ method: 'GET', url: 'https://example.com/x' });
  sw.dispatch('fetch', external);
  assert.equal(external.response, undefined);
  assert.deepEqual(sw.fetched, []);
});

test('fetch falls back to the cached app shell when the network fails', async () => {
  const shell = { shell: true };
  const sw = makeSW({
    fetchFails: true,
    stores: { 'http://localhost:8000/index.html': shell }
  });
  const event = fetchEvent({ method: 'GET', url: 'http://localhost:8000/missing.js' });
  sw.dispatch('fetch', event);
  const response = await event.response;

  assert.equal(response, shell);
});
