import type { Connection, Job, JobRequest, Preview, PreviewRequest } from '../../../contracts/v1.js';
import { captureProduct } from '../extractors/capture.js';
import type { Capture, Credentials, Requests, StoreSession } from '../shared/rpc.js';
import { hostPattern, httpsUrl, storeBase } from '../shared/urls.js';
import { validMargin, validMarkup } from '../shared/product.js';

const namespace = '/wp-json/ls-product-grabber/v1';
const maxBytes = 1_000_000;
const allowedPages = new Set([chrome.runtime.getURL('sidepanel.html'), chrome.runtime.getURL('options.html')]);
const jobStates = new Set(['queued', 'running', 'completed', 'partially_completed', 'failed', 'cancelled']);
const jobItemStates = new Set(['queued', 'running', 'created', 'duplicate', 'failed', 'cancelled']);

interface SavedStoreSession {
  credentials: Credentials;
  connection: Connection;
}

async function configureExtension(): Promise<void> {
  await Promise.all([
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }),
    chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }),
    chrome.storage.session.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }),
  ]);
}

chrome.runtime.onInstalled.addListener(() => {
  void configureExtension().catch(() => console.warn('Product Grabber setup could not finish.'));
});
chrome.runtime.onStartup.addListener(() => {
  void configureExtension().catch(() => console.warn('Product Grabber setup could not finish.'));
});

chrome.permissions.onRemoved.addListener(() => {
  void (async () => {
    const { storeSession } = await chrome.storage.session.get<{ storeSession?: { credentials: Credentials } }>('storeSession');
    if (storeSession && !await granted(storeSession.credentials.base)) {
      const current = await chrome.storage.session.get<{ storeSession?: { credentials: Credentials } }>('storeSession');
      if (current.storeSession?.credentials.base === storeSession.credentials.base) {
        await chrome.storage.session.remove('storeSession');
      }
    }
  })().catch(() => console.warn('Product Grabber could not clear the revoked connection.'));
});

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('The store or extension returned an invalid response.');
  }
  return value as Record<string, unknown>;
}

function validSender(sender: chrome.runtime.MessageSender): boolean {
  if (sender.id !== chrome.runtime.id || !sender.url || (sender.frameId ?? 0) !== 0) {
    return false;
  }
  return allowedPages.has(sender.url);
}

chrome.runtime.onMessage.addListener((message: unknown, sender, respond) => {
  if (!validSender(sender)) {
    return false;
  }
  void (async () => {
    try {
      respond({ ok: true, value: await handle(message) });
    } catch (error) {
      respond({ ok: false, error: error instanceof Error ? error.message : 'The extension could not finish this action.' });
    }
  })();
  return true;
});

async function session(): Promise<StoreSession> {
  const { storeBaseUrl } = await chrome.storage.local.get('storeBaseUrl');
  const { storeSession: current } = await chrome.storage.session.get<{ storeSession?: SavedStoreSession }>('storeSession');
  const savedBase = typeof storeBaseUrl === 'string' ? storeBaseUrl : '';
  if (!current || current.credentials.base !== savedBase || !await granted(savedBase)) {
    return { base: savedBase, connection: null };
  }
  return { base: savedBase, connection: current.connection };
}

async function granted(base: string): Promise<boolean> {
  return chrome.permissions.contains({ origins: [hostPattern(httpsUrl(base))] });
}

async function connect(data: Record<string, unknown>): Promise<StoreSession> {
  if (typeof data.base !== 'string' || typeof data.username !== 'string' || typeof data.password !== 'string') {
    throw new Error('Enter the WordPress site address, username, and Application Password.');
  }
  const credentials: Credentials = {
    base: storeBase(data.base),
    username: data.username.trim(),
    password: data.password.replace(/\s/g, ''),
  };
  if (!credentials.username || credentials.username.includes(':') || credentials.username.length > 200
      || !credentials.password || credentials.password.length > 100) {
    throw new Error('Check the WordPress username and Application Password.');
  }
  const connection = record(await request(credentials, '/connection'));
  if (connection.schemaVersion !== 1 || typeof connection.storeName !== 'string'
      || typeof connection.currency !== 'string' || !/^[A-Z]{3}$/.test(connection.currency)
      || typeof connection.maxBatch !== 'number' || !Number.isInteger(connection.maxBatch)
      || connection.maxBatch < 1 || connection.maxBatch > 20) {
    throw new Error('The store is using an incompatible Product Grabber API.');
  }
  const info: Connection = {
    schemaVersion: 1,
    storeName: connection.storeName.slice(0, 200),
    currency: connection.currency,
    maxBatch: connection.maxBatch,
  };
  if (typeof connection.accountId === 'number' && Number.isSafeInteger(connection.accountId) && connection.accountId > 0) {
    info.accountId = connection.accountId;
  }
  if (Array.isArray(connection.features)) {
    info.features = connection.features.filter((value): value is string => typeof value === 'string').slice(0, 20);
  }
  await chrome.storage.local.set({ storeBaseUrl: credentials.base });
  await chrome.storage.session.set({ storeSession: { credentials, connection: info } });
  return { base: credentials.base, connection: info };
}

async function activeCredentials(value: unknown, accountId?: unknown): Promise<Credentials> {
  const { storeBaseUrl } = await chrome.storage.local.get('storeBaseUrl');
  const { storeSession } = await chrome.storage.session.get<{ storeSession?: SavedStoreSession }>('storeSession');
  if (!storeSession || value !== storeBaseUrl || value !== storeSession.credentials.base
      || (accountId !== undefined && accountId !== storeSession.connection.accountId)) {
    throw new Error('Connect to the WooCommerce store selected for this import.');
  }
  return storeSession.credentials;
}

async function capture(data: Record<string, unknown>): Promise<Capture> {
  if (typeof data.tabId !== 'number' || !Number.isInteger(data.tabId) || typeof data.expectedUrl !== 'string') {
    throw new Error('Open an authorized HTTPS supplier product page first.');
  }
  const page = httpsUrl(data.expectedUrl);
  const tab = await chrome.tabs.get(data.tabId);
  if (!tab.active || tab.url !== page.href || tab.pendingUrl && tab.pendingUrl !== page.href) {
    throw new Error('The active page changed. Review the current supplier and try again.');
  }
  if (!await granted(page.href)) {
    throw new Error('Allow access to this supplier before capturing its product.');
  }
  let results: chrome.scripting.InjectionResult<Capture>[];
  try {
    results = await chrome.scripting.executeScript({
      target: { tabId: data.tabId },
      world: 'ISOLATED',
      func: captureProduct,
      args: [page.href] as [string],
    });
  } catch {
    throw new Error('This page could not be captured. Reopen an authorized HTTPS product page and try again.');
  }
  const result = results.find(entry => entry.frameId === 0)?.result;
  if (!result || !Array.isArray(result.warnings) || JSON.stringify(result).length > maxBytes) {
    throw new Error('The supplier page returned no usable product data.');
  }
  const after = await chrome.tabs.get(data.tabId);
  if (after.url !== page.href || !after.active || (after.pendingUrl && after.pendingUrl !== page.href)) {
    throw new Error('The source page changed during capture. Capture the intended page again.');
  }
  if (result.product && httpsUrl(result.product.sourceUrl).origin !== page.origin) {
    throw new Error('The supplier product points to a different source. Review it on its original page.');
  }
  return result;
}

function safeInput(value: unknown, requireId = false): PreviewRequest | JobRequest {
  const data = record(value);
  if (!Array.isArray(data.items) || data.items.length < 1 || data.items.length > 20
      || !data.items.every(product => product && typeof product === 'object' && product.schemaVersion === 1)
      || ('markup' in data) === ('margin' in data)) {
    throw new Error('Review the selected products and choose one pricing rule.');
  }
  let input: PreviewRequest;
  if (typeof data.markup === 'string' && validMarkup(data.markup)) {
    input = { items: data.items, markup: data.markup };
  } else if (typeof data.margin === 'string' && validMargin(data.margin)) {
    input = { items: data.items, margin: data.margin };
  } else {
    throw new Error('Enter a margin from 0 to 99.99% or markup from 0 to 999.99%.');
  }
  if (!requireId) {
    return input;
  }
  const pricingContext = data.pricingContext;
  if (pricingContext !== undefined && (typeof pricingContext !== 'string' || !pricingContext || pricingContext.length > 80)) {
    throw new Error('Refresh the store pricing preview before importing.');
  }
  return { ...input, requestId: requestId(data.requestId), pricingContext };
}

function requestId(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) {
    throw new Error('The import has an invalid reference.');
  }
  return value;
}

async function handle(message: unknown): Promise<unknown> {
  const envelope = record(message);
  const data = record(envelope.data);
  switch (envelope.operation as keyof Requests) {
    case 'session':
      return session();
    case 'connect':
      return connect(data);
    case 'disconnect':
      await chrome.storage.session.remove('storeSession');
      return null;
    case 'capture':
      return capture(data);
    case 'preview': {
      const credentials = await activeCredentials(data.base, data.accountId);
      const input = safeInput(data.input);
      const preview = record(await request(credentials, '/preview', input));
      if ((preview.pricingContext !== undefined && (typeof preview.pricingContext !== 'string'
          || !preview.pricingContext || preview.pricingContext.length > 80))
          || !Array.isArray(preview.items) || preview.items.length !== input.items.length
          || !preview.items.every((item, index) => item?.index === index
            && ['ready', 'duplicate', 'invalid'].includes(item.status)
            && (item.variants === undefined || (Array.isArray(item.variants)
              && item.variants.every((variant: unknown) => variant && typeof variant === 'object' && !Array.isArray(variant)))))) {
        throw new Error('The store did not return a usable import preview.');
      }
      return preview as unknown as Preview;
    }
    case 'submit': {
      const credentials = await activeCredentials(data.base, data.accountId);
      const input = safeInput(data.input, true);
      return checkJob(await request(credentials, '/jobs', input), undefined, input.items.length);
    }
    case 'history': {
      const credentials = await activeCredentials(data.base, data.accountId);
      const history = record(await request(credentials, '/jobs'));
      if (!Array.isArray(history.jobs) || history.jobs.length > 20) {
        throw new Error('The store did not return usable import history.');
      }
      return history.jobs.map(job => checkJob(job));
    }
    case 'job':
    case 'cancel':
    case 'retry': {
      const credentials = await activeCredentials(data.base, data.accountId);
      const id = requestId(data.id);
      if (envelope.operation === 'job') {
        const status = await request(credentials, `/jobs/${id}`);
        return status === missingJob ? null : checkJob(status, id);
      }
      return checkJob(await request(credentials, `/jobs/${id}/${envelope.operation}`, {}), id);
    }
    default:
      throw new Error('Unknown extension operation.');
  }
}

function checkJob(value: unknown, expectedId?: string, expectedCount?: number): Job {
  const job = record(value);
  const id = requestId(job.id);
  if ((expectedId && expectedId !== id) || typeof job.status !== 'string' || !jobStates.has(job.status)
      || (job.createdAt !== undefined && (typeof job.createdAt !== 'string' || !Number.isFinite(Date.parse(job.createdAt))))
      || !Array.isArray(job.items) || job.items.length < 1 || job.items.length > 20
      || (expectedCount !== undefined && job.items.length !== expectedCount)
      || !job.items.every((item, index) => item?.index === index && jobItemStates.has(item.status)
        && (item.title === undefined || typeof item.title === 'string')
        && (item.retryable === undefined || typeof item.retryable === 'boolean')
        && (item.editUrl === undefined || typeof item.editUrl === 'string'))) {
    throw new Error('The store did not return a usable import status.');
  }
  return job as unknown as Job;
}

async function jsonResponse(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) {
    return null;
  }
  const decoder = new TextDecoder();
  let bytes = 0;
  let content = '';
  try {
    let next = await reader.read();
    while (!next.done) {
      bytes += next.value.byteLength;
      if (bytes > maxBytes) {
        throw new Error('The store response was too large.');
      }
      content += decoder.decode(next.value, { stream: true });
      next = await reader.read();
    }
    content += decoder.decode();
    return JSON.parse(content);
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

const missingJob = Symbol('missingJob');

async function request(credentials: Credentials, route: string, payload?: object): Promise<unknown> {
  if (!await granted(credentials.base)) {
    throw new Error('Allow this extension to connect to the selected store.');
  }
  const encoder = new TextEncoder();
  const body = payload ? JSON.stringify(payload) : undefined;
  if (body && encoder.encode(body).byteLength > maxBytes) {
    throw new Error('This batch is too large. Import fewer items at a time.');
  }

  const bytes = encoder.encode(`${credentials.username}:${credentials.password}`);
  const authorization = 'Basic ' + btoa(String.fromCharCode(...bytes));
  let response: Response;
  try {
    response = await fetch(credentials.base + namespace + route, {
      method: payload ? 'POST' : 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: authorization,
        ...(payload ? { 'Content-Type': 'application/json' } : {}),
      },
      body,
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(18_000),
    });
  } catch {
    throw new Error('Could not reach the store. Check the HTTPS address and connection. Redirects require the final store address.');
  }
  if (!response.ok) {
    if (response.status === 401) {
      throw new Error('The store did not accept these credentials. Check the WordPress username and Application Password.');
    }
    if (response.status === 403) {
      throw new Error('The store user lacks permission for this action.');
    }
    if (response.status === 404) {
      const error = record(await jsonResponse(response).catch(() => ({})) || {});
      if (!payload && route.startsWith('/jobs/') && error.code === 'ls_grabber_not_found') return missingJob;
      throw new Error('The Product Grabber route could not be found. Check the store address and companion plugin.');
    }
    if (response.status === 429) {
      throw new Error('The store is rate limiting requests. Try again shortly.');
    }
    const error = record(await jsonResponse(response).catch(() => ({})) || {});
    throw new Error(typeof error.message === 'string'
      ? error.message.slice(0, 350)
      : `The store rejected the request (HTTP ${response.status}).`);
  }
  try {
    return await jsonResponse(response);
  } catch {
    throw new Error('The store returned an unreadable response. Verify that the companion plugin is active.');
  }
}
