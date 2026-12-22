import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { captureProduct } from '../../dist/extractors/capture.js';

const chrome = process.env.CHROMIUM_BIN ?? ['chromium', 'chromium-browser', 'google-chrome'].find(
  candidate => spawnSync(candidate, ['--version'], { stdio: 'ignore', timeout: 5000 }).status === 0,
);
const origin = 'https://fixtures.supplier.test';
const jsonLd = data => `<script type="application/ld+json">${JSON.stringify(data).replaceAll('<', '\\u003c')}</script>`;

async function openBrowser() {
  const profile = await mkdtemp(fileURLToPath(new URL('../.chromium-capture-', import.meta.url)));
  const flags = [
    '--headless=new', '--remote-debugging-pipe', '--disable-background-networking', '--no-first-run',
    `--user-data-dir=${profile}`, 'about:blank',
  ];
  if (process.getuid?.() === 0 || process.env.CHROMIUM_NO_SANDBOX === '1') flags.unshift('--no-sandbox');
  const browser = spawn(chrome, flags, { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
  const [send, receive] = browser.stdio.slice(3);
  const pending = new Map();
  const handlers = new Map();
  let lastId = 0;
  let fragment = '';
  let errors = '';
  let failure;

  function fail(error) {
    failure = error;
    for (const waiter of pending.values()) waiter.reject(error);
    pending.clear();
  }
  browser.on('error', fail);
  const ended = new Promise(resolve => browser.once('close', resolve));
  browser.on('exit', code => fail(new Error(`Chromium exited (${code}). ${errors.slice(-1200)}`)));
  browser.stderr.on('data', chunk => { errors = (errors + chunk).slice(-2000); });
  send.on('error', error => fail(new Error(`Chromium debugging pipe closed: ${error.message}. ${errors.slice(-1200)}`)));
  receive.setEncoding('utf8');
  receive.on('data', chunk => {
    const messages = (fragment + chunk).split('\0');
    fragment = messages.pop();
    for (const message of messages) {
      const data = JSON.parse(message);
      if (data.id !== undefined) {
        const waiter = pending.get(data.id);
        pending.delete(data.id);
        if (data.error) waiter?.reject(new Error(data.error.message));
        else waiter?.resolve(data.result);
      } else {
        handlers.get(data.method)?.(data.params, data.sessionId);
      }
    }
  });

  function command(method, params = {}, sessionId) {
    if (failure) return Promise.reject(failure);
    const id = ++lastId;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      send.write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
    });
  }

  const requests = new Map();
  handlers.set('Fetch.requestPaused', (event, sessionId) => {
    const html = requests.get(event.request.url);
    const response = html === undefined
      ? command('Fetch.failRequest', { requestId: event.requestId, errorReason: 'BlockedByClient' }, sessionId)
      : command('Fetch.fulfillRequest', {
        requestId: event.requestId,
        responseCode: 200,
        responseHeaders: [{ name: 'Content-Type', value: 'text/html; charset=utf-8' }],
        body: Buffer.from(html).toString('base64'),
      }, sessionId);
    response.catch(error => {
      if (html !== undefined) fail(error);
    });
  });

  return {
    async capture(path, html, expectedPath = path) {
      const url = `${origin}${path}`;
      requests.set(url, html);
      const { targetId } = await command('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await command('Target.attachToTarget', { targetId, flatten: true });
      const sendToPage = (method, params) => command(method, params, sessionId);
      await sendToPage('Page.enable');
      await sendToPage('Page.setLifecycleEventsEnabled', { enabled: true });
      await sendToPage('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
      const loadedIds = new Set();
      let markLoaded;
      handlers.set('Page.lifecycleEvent', (event, sender) => {
        if (sender !== sessionId || event.name !== 'load') return;
        loadedIds.add(event.loaderId);
        markLoaded?.(event.loaderId);
      });
      const nav = await sendToPage('Page.navigate', { url });
      assert.equal(nav.errorText, undefined);
      if (!loadedIds.has(nav.loaderId)) {
        await new Promise(resolve => {
          markLoaded = loaderId => {
            if (loaderId === nav.loaderId) resolve();
          };
        });
      }
      const { executionContextId } = await sendToPage('Page.createIsolatedWorld', { frameId: nav.frameId, worldName: 'extractor-test' });
      const evaluated = await sendToPage('Runtime.evaluate', {
        contextId: executionContextId,
        expression: `(${captureProduct.toString()})(${JSON.stringify(`${origin}${expectedPath}`)})`,
        awaitPromise: true,
        returnByValue: true,
      });
      assert.equal(evaluated.exceptionDetails, undefined, evaluated.result.description);
      await sendToPage('Fetch.disable');
      await command('Target.closeTarget', { targetId });
      return evaluated.result.value;
    },
    async close() {
      browser.kill();
      await ended;
      await rm(profile, { recursive: true, force: true, maxRetries: 3 });
    },
  };
}

test('supplier capture runs from serialized code in an isolated Chromium world', {
  skip: chrome ? false : 'Chromium is required. Set CHROMIUM_BIN to its executable.',
  timeout: 30_000,
}, async t => {
  const browser = await openBrowser();
  t.after(() => browser.close());

  await t.test('captures the main group, exact variations and only unsigned image addresses', async () => {
    const { product, warnings, provenance } = await browser.capture('/chair?utm_source=fixture', `
      <link rel="canonical" href="/chair"><h1>Field chair</h1>
      ${jsonLd({ '@graph': [
        { '@type': 'Product', name: 'Recommendation', url: '/lamp', sku: 'WRONG' },
        { '@type': 'WebPage', url: '/chair', mainEntity: { '@id': '#chair' } },
        { '@type': ['ProductGroup', 'Product'], '@id': '#chair', name: 'Field chair', url: '/chair',
          description: '<p>Weatherproof frame</p><script>hidden</script><p>Ash finish</p>',
          image: ['/chair.jpg?utm_source=fixture', '/signed.jpg?X-Amz-Signature=secret'],
          variesBy: ['https://schema.org/color', 'https://schema.org/size'],
          offers: { '@type': 'AggregateOffer', lowPrice: '27', highPrice: '38', priceCurrency: 'EUR' },
          hasVariant: [{ '@id': '#light' }, { '@id': '#dark' }, { '@id': '#incomplete' }, { '@id': '#conflict-a' }, { '@id': '#conflict-b' }] },
        { '@type': 'Product', '@id': '#light', sku: '0001', gtin13: '0123456789012', color: 'Light', size: 'Small',
          offers: { '@type': 'Offer', price: '27.1250', priceCurrency: 'EUR', availability: 'https://schema.org/InStock' } },
        { '@type': 'Product', '@id': '#dark', sku: '0002', gtin13: '0000000000000', color: 'Dark', size: 'Large',
          offers: { '@type': 'Offer', price: '38', priceCurrency: 'EUR', availability: 'https://schema.org/OutOfStock' } },
        { '@type': 'Product', '@id': '#incomplete', sku: '0003', color: 'Dark' },
        { '@type': 'Product', '@id': '#conflict-a', sku: '0004', color: 'Dark', size: 'Small' },
        { '@type': 'Product', '@id': '#conflict-b', sku: '0005', color: 'Dark', size: 'Small' },
      ] })}`);
    assert.equal(product.sourceUrl, `${origin}/chair`);
    assert.equal(product.title, 'Field chair');
    assert.equal(product.sku, undefined);
    assert.equal(product.cost, undefined);
    assert.equal(product.description, 'Weatherproof frame Ash finish');
    assert.deepEqual(product.images, [{ url: `${origin}/chair.jpg`, authorized: false }]);
    assert.deepEqual(product.variants, [
      { options: { Color: 'Light', Size: 'Small' }, sku: '0001', gtin: '0123456789012', cost: '27.1250', currency: 'EUR', inStock: true },
      { options: { Color: 'Dark', Size: 'Large' }, sku: '0002', cost: '38', currency: 'EUR', inStock: false },
    ]);
    assert.ok(warnings.some(warning => warning.includes('barcode')));
    assert.ok(warnings.some(warning => warning.includes('incomplete')));
    assert.ok(warnings.some(warning => warning.includes('Conflicting data')));
    assert.ok(warnings.some(warning => warning.includes('credential')));
    assert.equal(provenance.variants, 'JSON-LD');
  });

  await t.test('preserves a Product’s explicit variants and their shared or distinct image URLs', async () => {
    const { product } = await browser.capture('/mug', jsonLd({
      '@type': 'Product', name: 'Stoneware mug', image: '/sage.jpg', variesBy: 'https://schema.org/color',
      hasVariant: [
        { '@type': 'Product', color: 'Sage', image: '/sage.jpg' },
        { '@type': 'Product', color: 'Ochre', image: '/ochre.jpg' },
      ],
    }));
    assert.deepEqual(product.images.map(item => item.authorized), [false, false]);
    assert.deepEqual(product.variants.map(item => item.imageUrl), [origin + '/sage.jpg', origin + '/ochre.jpg']);
  });

  await t.test('reads stock on simple products and separates sale prices from struck-through prices', async () => {
    const simple = await browser.capture('/tea', jsonLd({
      '@type': 'Product', name: 'Tea', image: '/tea.jpg',
      offers: { '@type': 'Offer', price: '12', priceCurrency: 'EUR', availability: 'https://schema.org/InStock' },
    }));
    assert.equal(simple.product.inStock, true);
    const sale = await browser.capture('/sale', '<html lang="en-US"><main class="product"><h1>Saucer</h1><p class="product-price"><del>USD 22.00</del> <ins>USD 14.00</ins></p><form class="cart"></form></main></html>');
    assert.equal(sale.product.cost, '14.00');
    const ambiguous = await browser.capture('/sale-pair', '<main class="product"><h1>Saucer</h1><p class="product-price">$22 $14</p><form class="cart"></form></main>');
    assert.equal(ambiguous.product.cost, undefined);
  });

  await t.test('captures localized prices and preserves only safe source identity parameters', async () => {
    const { product, provenance } = await browser.capture('/item?sku=0007&session=private', `
      <html lang="de-DE"><head><link rel="canonical" href="/item"></head><body>
      <main><article class="product"><h1>Winterstiefel</h1>
        <p class="product-description">Winter edition</p><p class="product-price">1.234,56 €</p>
        <p class="sku">0007</p><p class="product-ean">4006381333931</p><form class="cart"></form>
      </article></main></body></html>`);
    assert.equal(product.sourceUrl, `${origin}/item?sku=0007`);
    assert.equal(product.cost, '1234.56');
    assert.equal(product.currency, 'EUR');
    assert.equal(product.gtin, '4006381333931');
    assert.equal(product.sku, '0007');
    assert.equal(provenance.cost, 'Visible page');
  });

  await t.test('reads product Microdata when supplier JSON-LD is malformed', async () => {
    const { product, warnings, provenance } = await browser.capture('/lamp', `
      <script type="application/ld+json">{ invalid }</script>
      <main itemscope itemtype="https://schema.org/Product">
        <h1 itemprop="name">Reading lamp</h1><p itemprop="description">Warm light</p>
        <meta itemprop="sku" content="0123">
        <div itemprop="offers" itemscope itemtype="https://schema.org/Offer">
          <meta itemprop="price" content="12.30"><meta itemprop="priceCurrency" content="USD">
        </div>
      </main>`);
    assert.equal(product.cost, '12.30');
    assert.equal(product.currency, 'USD');
    assert.equal(product.description, 'Warm light');
    assert.equal(product.sku, '0123');
    assert.equal(provenance.cost, 'Microdata');
    assert.ok(warnings.some(warning => warning.includes('could not be read')));
  });

  await t.test('rejects ambiguous products and protects against navigation races', async () => {
    const listing = `<h1>Search results</h1>${jsonLd([
      { '@type': 'Product', name: 'Gloves' }, { '@type': 'Product', name: 'Boots' },
    ])}`;
    const ambiguous = await browser.capture('/search', listing);
    assert.equal(ambiguous.product, null);
    assert.ok(ambiguous.warnings.some(warning => warning.includes('Multiple')));
    const changed = await browser.capture('/different', listing, '/selected');
    assert.equal(changed.product, null);
    assert.match(changed.warnings[0], /tab changed/u);
  });

  await t.test('captures JSON-LD inserted by a client-rendered page', async () => {
    const { product } = await browser.capture('/client-rendered', `<main id="content"></main><script>
      setTimeout(() => {
        const entry = document.createElement('script');
        entry.type = 'application/ld+json';
        entry.textContent = JSON.stringify({ '@type': 'Product', name: 'Late product', url: '/client-rendered',
          image: '/late.jpg', offers: { '@type': 'Offer', price: '12', priceCurrency: 'EUR' } });
        document.head.append(entry);
      }, 250);
    </script>`);
    assert.equal(product.title, 'Late product');
    assert.equal(product.cost, '12');
  });
});
