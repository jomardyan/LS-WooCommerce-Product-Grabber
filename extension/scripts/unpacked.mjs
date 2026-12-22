import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

// Use the full Chrome for Testing build. Headless Shell cannot load extensions.
const dir = fileURLToPath(new URL('../dist', import.meta.url));
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: true,
  viewport: { width: 360, height: 900 },
  args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
});
try {
  const worker = context.serviceWorkers().find(entry => entry.url().endsWith('/background/worker.js'))
    ?? await context.waitForEvent('serviceworker', {
      predicate: entry => entry.url().endsWith('/background/worker.js'), timeout: 20000,
    });
  const panel = await context.newPage();
  const errors = [];
  panel.on('pageerror', error => errors.push(error.message));
  const extension = new URL(worker.url()).host;
  await panel.goto(`chrome-extension://${extension}/sidepanel.html`);
  await panel.waitForFunction(async () => (await chrome.sidePanel.getPanelBehavior()).openPanelOnActionClick);
  const session = await panel.evaluate(() => chrome.runtime.sendMessage({ operation: 'session', data: {} }));
  assert.deepEqual(session, { ok: true, value: { base: '', connection: null } });
  assert.equal(await panel.evaluate(() => chrome.i18n.getMessage('extension_name')), 'LS WooCommerce Product Grabber');
  await panel.evaluate(async () => {
    await chrome.storage.local.set({
      'draft:sample': {
        id: 'sample', revision: 'original', reviewed: false, warnings: [], descriptionAllowed: false,
        savedAt: new Date().toISOString(),
        product: {
          schemaVersion: 1, sourceUrl: 'https://supplier.example/lamp', title: 'Desk lamp',
          images: ['green', 'blue'].map(color => ({ url: 'https://supplier.example/' + color + '.jpg', authorized: false })),
          variants: ['Green', 'Blue'].map(Color => ({ options: { Color } })),
        },
      },
    });
  });
  await panel.locator('[data-view="queue"]').click();
  await panel.getByRole('button', { name: 'Review', exact: true }).click();
  await panel.locator('#merchant-sku').fill('TEST-01');
  await panel.locator('#media-section summary').click();
  await panel.locator('.media-row button').last().click();
  await panel.locator('.media-row input').first().check();
  await panel.locator('#variants-section summary').click();
  await panel.locator('#variant-list input[type=checkbox]').first().uncheck();
  await panel.getByRole('button', { name: 'Save to queue' }).click();
  await panel.locator('#queue-list').getByText('Reviewed', { exact: true }).waitFor();
  const saved = await panel.evaluate(async () => (await chrome.storage.local.get('draft:sample'))['draft:sample']);
  assert.equal(saved.product.merchantSku, 'TEST-01');
  assert.equal(saved.product.images[0].url, 'https://supplier.example/blue.jpg');
  assert.equal(saved.product.images[0].authorized, true);
  assert.equal(saved.product.variants.length, 2);
  assert.deepEqual(saved.excludedVariants, [0]);
  assert.ok(await panel.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await panel.reload();
  await panel.locator('[data-view="queue"]').click();
  await panel.getByRole('button', { name: 'Review', exact: true }).click();
  assert.equal(await panel.locator('#variant-list input[type=checkbox]').first().isChecked(), false);
  await panel.goto(`chrome-extension://${extension}/options.html`);
  await panel.locator('#connection-info').filter({ hasText: 'Store disconnected' }).waitFor();
  assert.deepEqual(errors, []);
  console.log('Unpacked extension passed worker, side panel, storage, variation, image ordering and options checks.');
} finally {
  await context.close();
}
