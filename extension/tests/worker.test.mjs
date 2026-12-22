import assert from 'node:assert/strict';
import test from 'node:test';

const listeners = {};
const event = name => ({ addListener(handler) { listeners[name] = handler; } });
const extension = 'chrome-extension://fake-test-extension/';
const makeStorage = () => {
  const values = {};
  return {
    async get(key) {
      return { [key]: values[key] };
    },
    async set(entries) {
      Object.assign(values, entries);
    },
    async remove(key) {
      delete values[key];
    },
    async setAccessLevel() {},
  };
};

let granted = true;
let scriptExecuted = false;
globalThis.chrome = {
  runtime: {
    id: 'fake-test-extension',
    getURL: path => extension + path,
    onInstalled: event('installed'),
    onStartup: event('startup'),
    onMessage: event('message'),
  },
  sidePanel: { async setPanelBehavior() {} },
  storage: { local: makeStorage(), session: makeStorage() },
  permissions: { async contains() { return granted; }, onRemoved: event('permission-removed') },
  tabs: {
    async get(tabId) {
      return { id: tabId, active: true, url: 'https://supplier.example/current-product' };
    },
  },
  scripting: {
    async executeScript() {
      scriptExecuted = true;
      throw new Error('Unexpected injection in test');
    },
  },
};

await import('../dist/background/worker.js');

const sender = { id: chrome.runtime.id, url: extension + 'sidepanel.html', frameId: 0 };

function deliver(operation, data) {
  return new Promise(resolve => {
    assert.equal(listeners.message({ operation, data }, sender, resolve), true);
  });
}

test('rejects messages from page contexts even when the extension ID matches', () => {
  for (const invalid of [
    { ...sender, url: 'https://supplier.example/sidepanel.html' },
    { ...sender, url: extension + 'untrusted.html' },
    { ...sender, frameId: 1 },
  ]) {
    assert.equal(listeners.message({ operation: 'session', data: {} }, invalid, assert.fail), false);
  }
});

test('rejects a stale or revoked capture before injecting into the page', async () => {
  const stale = await deliver('capture', { tabId: 10, expectedUrl: 'https://supplier.example/previous-product' });
  assert.equal(stale.ok, false);
  assert.match(stale.error, /changed/);
  granted = false;
  try {
    const revoked = await deliver('capture', { tabId: 10, expectedUrl: 'https://supplier.example/current-product' });
    assert.equal(revoked.ok, false);
    assert.match(revoked.error, /Allow access/);
    assert.equal(scriptExecuted, false);
  } finally {
    granted = true;
  }
});

test('connects through a fixed HTTPS route and restricts credentials to that store session', async () => {
  const requests = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options });
    return new Response(JSON.stringify({
      schemaVersion: 1,
      storeName: 'Fixture Shop',
      currency: 'USD',
      maxBatch: 20,
    }));
  };

  try {
    const response = await deliver('connect', {
      base: 'https://shop.example/shop/',
      username: 'test-retailer',
      password: 'synthetic fixture',
    });
    assert.equal(response.ok, true);
    assert.deepEqual(response.value, {
      base: 'https://shop.example/shop',
      connection: { schemaVersion: 1, storeName: 'Fixture Shop', currency: 'USD', maxBatch: 20 },
    });
    assert.equal(requests[0].url, 'https://shop.example/shop/wp-json/ls-product-grabber/v1/connection');
    assert.equal(requests[0].options.redirect, 'error');
    assert.equal(requests[0].options.credentials, 'omit');
    assert.match(requests[0].options.headers.Authorization, /^Basic /);
    assert.equal(response.value.credentials, undefined);
    assert.equal((await chrome.storage.local.get('storeSession')).storeSession, undefined);

    const otherStore = await deliver('preview', { base: 'https://supplier.example', input: {} });
    assert.equal(otherStore.ok, false);
    assert.equal(requests.length, 1);

    await deliver('disconnect', {});
    assert.equal((await deliver('session', {})).value.connection, null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('rejects stale store accounts and conflicting price rules before sending job data', async () => {
  const base = 'https://shop.example';
  const originalFetch = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async () => {
    requests++;
    return Response.json({ schemaVersion: 1, storeName: 'Fixture Shop', currency: 'USD', maxBatch: 20,
      accountId: 31, features: ['markup', 'merchantSku'] });
  };
  try {
    const connected = await deliver('connect', { base, username: 'test-retailer', password: 'synthetic fixture' });
    assert.equal(connected.value.connection.accountId, 31);
    for (const operation of ['history', 'cancel', 'retry', 'job', 'preview', 'submit']) {
      const stale = await deliver(operation, { base, accountId: 32 });
      assert.match(stale.error, /Connect to the WooCommerce store/);
    }
    const conflict = await deliver('preview', { base, accountId: 31, input: { items: [{ schemaVersion: 1 }], markup: '25', margin: '25' } });
    assert.match(conflict.error, /one pricing rule/);
    assert.equal(requests, 1);
  } finally {
    await deliver('disconnect', {});
    globalThis.fetch = originalFetch;
  }
});

test('distinguishes a missing job from an unavailable REST route', async () => {
  const base = 'https://shop.example';
  const originalFetch = globalThis.fetch;
  const id = 'c3013435-cc54-42e5-bd2c-38e8607fcbfd';
  let code = 'ls_grabber_not_found';
  globalThis.fetch = async url => url.endsWith('/connection')
    ? Response.json({ schemaVersion: 1, storeName: 'Fixture Shop', currency: 'USD', maxBatch: 20 })
    : Response.json({ code }, { status: 404 });
  try {
    await deliver('connect', { base, username: 'test-retailer', password: 'synthetic fixture' });
    assert.deepEqual(await deliver('job', { base, id }), { ok: true, value: null });
    code = 'rest_no_route';
    assert.match((await deliver('job', { base, id })).error, /route/);
  } finally {
    await deliver('disconnect', {});
    globalThis.fetch = originalFetch;
  }
});

test('rejects malformed item results before the panel can display or store them', async () => {
  const base = 'https://shop.example';
  const requestId = 'c3013435-cc54-42e5-bd2c-38e8607fcbfd';
  const item = { schemaVersion: 1, sourceUrl: 'https://supplier.example/item', title: 'Fixture product' };
  const input = { items: [item], margin: '25' };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => new Response(JSON.stringify(
    url.endsWith('/connection')
      ? { schemaVersion: 1, storeName: 'Fixture Shop', currency: 'USD', maxBatch: 20 }
      : url.endsWith('/preview')
        ? { items: [{ index: 0, status: 'ready', variants: { price: '10.00' } }] }
        : { id: requestId, status: 'queued', items: [null] },
  ));

  try {
    const connection = await deliver('connect', { base, username: 'test-retailer', password: 'synthetic fixture' });
    assert.equal(connection.ok, true);
    const preview = await deliver('preview', { base, input });
    const job = await deliver('submit', { base, input: { ...input, requestId } });
    assert.equal(preview.ok, false);
    assert.equal(job.ok, false);
  } finally {
    await deliver('disconnect', {});
    globalThis.fetch = originalFetch;
  }
});
