import type { Job, Preview, PreviewRequest } from '../../../contracts/v1.js';
import { element, find, messageOf, t, translatePage } from '../shared/locale.js';
import {
  finalizeSubmission, held, releasePending, removeDraft, restoreJobs, savedEntries, saveDraft, saveJob, savePending,
  type Draft, type JobReference, type PendingSubmission,
} from '../shared/local.js';
import { importProduct, validMargin, validMarkup } from '../shared/product.js';
import { callWorker, type StoreSession } from '../shared/rpc.js';
import { draftLink, hostPattern, httpsUrl, sourceLabel } from '../shared/urls.js';
import { DraftEditor } from './editor.js';

type View = 'capture' | 'queue' | 'jobs';
interface ReviewedBatch {
  base: string;
  draftItems: Draft[];
  input: PreviewRequest;
  preview: Preview;
}

translatePage();

const notice = find('notice');
const captureButton = find<HTMLButtonElement>('capture-button');
const consent = find<HTMLInputElement>('capture-consent');
const margin = find<HTMLInputElement>('margin');
const rule = find<HTMLSelectElement>('pricing-rule');
const previewButton = find<HTMLFormElement>('preview-form').querySelector<HTMLButtonElement>('[type="submit"]')!;
const submitButton = find<HTMLButtonElement>('submit-job');
const views = [...document.querySelectorAll<HTMLButtonElement>('nav button[data-view]')];
const selected = new Set<string>();
let connection: StoreSession = { base: '', connection: null };
let activePage: { id: number; url: URL } | undefined;
let entries: Awaited<ReturnType<typeof savedEntries>> = { drafts: [], jobs: [], pending: [] };
let view: View = 'capture';
let preview: ReviewedBatch | undefined;
let previewRevision = 0;
let jobRefreshFailed = false;
let jobRefreshRunning = false;
let captureRunning = false;
let processingJob = false;
let readingPreview = false;

function report(message: string, error = false): void {
  notice.textContent = message;
  notice.dataset.tone = error ? 'error' : '';
  notice.hidden = !message;
}

function perform(task: () => Promise<void>): void {
  void task().catch(error => report(messageOf(error), true));
}

function show(next: View): void {
  view = next;
  for (const button of views) {
    const current = button.dataset.view === next;
    button.toggleAttribute('aria-current', current);
    if (current) {
      button.setAttribute('aria-current', 'page');
    }
    find(`${button.dataset.view}-view`).hidden = !current;
  }
  if (next === 'jobs') {
    perform(() => updateJobs(false));
  }
}

function button(label: string, action: () => void): HTMLButtonElement {
  const result = element('button', { text: label, className: 'plain' });
  result.type = 'button';
  result.addEventListener('click', action);
  return result;
}

function statusBadge(label: string, tone = ''): HTMLElement {
  const result = element('span', { text: label, className: 'badge' });
  result.dataset.tone = tone;
  return result;
}

function appendMessages(parent: HTMLElement, messages: unknown): void {
  if (!Array.isArray(messages)) {
    return;
  }
  const texts = messages.filter((value): value is string => typeof value === 'string').slice(0, 20);
  if (!texts.length) {
    return;
  }
  const list = element('ul', { className: 'small muted' });
  list.append(...texts.map(text => element('li', { text })));
  parent.append(list);
}

function displayPrice(price: string, currency: string): string {
  return `${price} ${currency}`;
}

function invalidPreview(): void {
  previewRevision += 1;
  preview = undefined;
  find('preview-section').hidden = true;
}

const editor = new DraftEditor(draft => {
  if (selected.size < (connection.connection?.maxBatch ?? 20)) selected.add(draft.id);
  invalidPreview();
  report(t('Product reviewed and saved to the queue.'));
  show('queue');
  find('queue-heading').focus();
  perform(refreshLocal);
}, report);

function fitsStore(record: { base: string; accountId?: number }): boolean {
  return record.base === connection.base && !!connection.connection
    && (record.accountId === undefined || record.accountId === connection.connection.accountId);
}

function selectedDrafts(): Draft[] {
  return entries.drafts.filter(draft => selected.has(draft.id) && draft.reviewed && !held(draft, entries));
}

function renderCaptureButton(): void {
  captureButton.disabled = captureRunning || !consent.checked || !activePage;
  captureButton.textContent = captureRunning ? t('Capturing…') : t('Capture current page');
}

async function refreshActive(): Promise<void> {
  if (view !== 'capture') {
    return;
  }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let next: typeof activePage;
  if (tab?.id !== undefined && tab.url) {
    try {
      next = { id: tab.id, url: httpsUrl(tab.url) };
    } catch {
      next = undefined;
    }
  }
  if (next?.id !== activePage?.id || next?.url.origin !== activePage?.url.origin) {
    consent.checked = false;
  }
  activePage = next;
  find('active-source').textContent = next ? sourceLabel(next.url.href) : t('No HTTPS supplier page');
  renderCaptureButton();
}

async function capture(): Promise<void> {
  const page = activePage;
  if (!page || !consent.checked || captureRunning) {
    return;
  }
  captureRunning = true;
  renderCaptureButton();
  report('');
  try {
    const allowed = await chrome.permissions.request({ origins: [hostPattern(page.url)] });
    if (!allowed) {
      throw new Error(t('Access was declined. Allow this supplier to capture the product.'));
    }
    const result = await callWorker('capture', { tabId: page.id, expectedUrl: page.url.href });
    if (!result.product) {
      throw new Error(result.warnings.join(' ') || t('No product information was found on this page.'));
    }
    const existing = entries.drafts.find(draft => draft.product.sourceUrl === result.product?.sourceUrl);
    if (existing) {
      report(t('This source is already in your queue.'));
      if (!held(existing, entries)) {
        editor.open(existing);
      }
      return;
    }
    const draft: Draft = {
      id: crypto.randomUUID(),
      revision: crypto.randomUUID(),
      savedAt: new Date().toISOString(),
      reviewed: false,
      product: result.product,
      descriptionAllowed: false,
      warnings: result.warnings,
      provenance: result.provenance,
    };
    await saveDraft(draft);
    editor.open(draft);
  } finally {
    captureRunning = false;
    renderCaptureButton();
  }
}

function renderQueue(): void {
  const count = find('queue-count');
  count.hidden = !entries.drafts.length;
  count.textContent = String(entries.drafts.length);
  const items = selectedDrafts();
  const available = entries.drafts.filter(item => item.reviewed && !held(item, entries));
  const limit = connection.connection?.maxBatch ?? 20;
  const selectReady = find<HTMLButtonElement>('select-ready');
  selectReady.hidden = available.length === 0;
  selectReady.textContent = items.length >= Math.min(available.length, limit) ? t('Clear selection') : t('Select reviewed');
  find('queue-summary').textContent = entries.drafts.length
    ? t('$1 of $2 selected for preview.', String(items.length), String(entries.drafts.length))
    : t('No captures yet. Capture a product to get started.');

  const rows = entries.drafts.map(draft => {
    const locked = held(draft, entries);
    const row = element('article', { className: 'row-card' });
    const checkbox = element('input');
    checkbox.type = 'checkbox';
    checkbox.disabled = !draft.reviewed || locked || (items.length >= limit && !selected.has(draft.id));
    checkbox.checked = !locked && selected.has(draft.id);
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) {
        selected.add(draft.id);
      } else {
        selected.delete(draft.id);
      }
      invalidPreview();
      renderQueue();
      find<HTMLInputElement>(`queue-${draft.id}`).focus();
    });
    checkbox.id = `queue-${draft.id}`;
    const label = element('label', { className: 'check' });
    label.append(checkbox, element('strong', { text: draft.product.title }));
    row.append(label, element('p', { text: sourceLabel(draft.product.sourceUrl), className: 'small muted' }));
    const actions = element('div', { className: 'actions' });
    actions.append(statusBadge(locked ? t('Import in progress') : draft.reviewed ? t('Reviewed') : t('Needs review')));
    if (!locked) {
      actions.append(button(t('Review'), () => {
        show('capture');
        perform(refreshActive);
        editor.open(draft);
      }), button(t('Remove'), () => {
        if (window.confirm(t('Remove this capture from the local queue?'))) {
          perform(async () => {
            await removeDraft(draft);
            selected.delete(draft.id);
            invalidPreview();
            await refreshLocal();
            find<HTMLButtonElement>('select-ready').focus();
          });
        }
      }));
    }
    row.append(actions);
    return row;
  });
  find('queue-list').replaceChildren(...rows);
  find('pricing-section').hidden = !entries.drafts.length;
  find('destination').textContent = connection.connection
    ? t('Drafts for $1 · $2', connection.connection.storeName, connection.connection.currency)
    : t('Connect your WooCommerce store in Store settings.');
  previewButton.disabled = readingPreview || !connection.connection || !items.length;
}

async function previewBatch(): Promise<void> {
  if (readingPreview) {
    return;
  }
  const info = connection.connection;
  if (!info) {
    throw new Error(t('Connect a WooCommerce store first.'));
  }
  const batch = selectedDrafts();
  const rate = margin.value.trim();
  const markup = rule.value === 'markup';
  if (markup ? !validMarkup(rate) : !validMargin(rate)) {
    margin.focus();
    throw new Error(markup ? t('Enter a markup from 0 to 999.99%.') : t('Enter a margin from 0 to 99.99%.'));
  }
  if (!batch.length || batch.length > info.maxBatch) {
    throw new Error(t('Select between 1 and $1 reviewed products.', String(info.maxBatch)));
  }

  invalidPreview();
  const turn = previewRevision;
  const base = connection.base;
  const items = batch.map(draft => importProduct(draft.product, draft.descriptionAllowed, draft.excludedVariants));
  if (items.some(item => item.inStock !== undefined) && !info.features?.includes('availability')) {
    throw new Error(t('Update the companion plugin and reconnect to import availability, or choose Unknown.'));
  }
  if (items.some(item => item.variants?.some(variant => variant.imageUrl)) && !info.features?.includes('variantImages')) {
    throw new Error(t('Update the companion plugin and reconnect to assign variation images.'));
  }
  if (items.some(item => item.merchantSku || item.variants?.some(variant => variant.merchantSku))
      && !info.features?.includes('merchantSku')) {
    throw new Error(t('Update the companion plugin and reconnect to import WooCommerce SKUs.'));
  }
  const input: PreviewRequest = markup ? { markup: rate, items } : { margin: rate, items };
  readingPreview = true;
  renderQueue();
  report(t('Checking prices and duplicates with your store…'));
  try {
    const result = await callWorker('preview', { base, input, accountId: info.accountId });
    if (previewRevision !== turn || base !== connection.base || margin.value.trim() !== rate
        || !batch.every(draft => selectedDrafts().some(item => item.revision === draft.revision))) {
      report(t('The selection changed. Preview the current batch again.'));
      return;
    }
    preview = { base, draftItems: batch, input, preview: result };
    renderPreview();
    find('preview-heading').focus();
    report('');
  } finally {
    readingPreview = false;
    renderQueue();
  }
}

function readyCount(batch: ReviewedBatch): number {
  return batch.preview.items.filter(item => item.status === 'ready').length;
}

function renderPreview(): void {
  const batch = preview;
  if (!batch) {
    return;
  }
  const ready = readyCount(batch);
  const duplicates = batch.preview.items.filter(item => item.status === 'duplicate').length;
  const invalid = batch.preview.items.length - ready - duplicates;
  const sources = [...new Set(batch.input.items.map(item => new URL(item.sourceUrl).hostname))];
  find('preview-summary').textContent = t(
    '$1 ready · $2 duplicates · $3 need changes. Sources $4.',
    String(ready), String(duplicates), String(invalid), sources.join(', '),
  );
  find('preview-list').replaceChildren(...batch.preview.items.flatMap(item => {
    const product = batch.input.items[item.index];
    if (!product) {
      return [];
    }
    const row = element('article', { className: 'row-card' });
    const heading = element('div', { className: 'section-head' });
    const label = item.status === 'ready' ? t('Ready') : item.status === 'duplicate' ? t('Duplicate') : t('Needs changes');
    heading.append(element('h3', { text: product.title }), statusBadge(label, item.status === 'ready' ? '' : 'warning'));
    row.append(heading);
    if (item.price !== undefined && item.currency) {
      row.append(element('p', { text: t('Selling price $1', displayPrice(item.price, item.currency)) }));
      if (product.cost && product.currency) {
        row.append(element('p', {
          className: 'small muted',
          text: batch.input.markup !== undefined
            ? t('Supplier cost $1 · Markup $2%', displayPrice(product.cost, product.currency), batch.input.markup)
            : t('Supplier cost $1 · Target gross margin $2%', displayPrice(product.cost, product.currency), batch.input.margin),
        }));
      }
    }
    if (product.merchantSku) {
      row.append(element('p', { className: 'small muted', text: t('WooCommerce SKU $1', product.merchantSku) }));
    }
    item.variants?.forEach((variant, index) => {
      const options = Object.values(product.variants?.[index]?.options ?? {}).join(' / ');
      const price = variant.price !== undefined && item.currency
        ? displayPrice(variant.price, item.currency)
        : t('Price missing');
      const original = product.variants?.[index];
      const code = original?.currency ?? product.currency;
      row.append(element('p', {
        className: 'small',
        text: original?.cost && code
          ? t('$1 · $2 from cost $3', options, price, displayPrice(original.cost, code))
          : t('$1 · $2', options, price),
      }));
    });
    if (item.duplicateId) {
      row.append(element('p', { text: t('Store product #$1', String(item.duplicateId)), className: 'small muted' }));
    }
    appendMessages(row, item.errors);
    appendMessages(row, item.warnings);
    return [row];
  }));
  submitButton.hidden = !ready;
  submitButton.disabled = processingJob;
  submitButton.textContent = ready === 1 ? t('Import 1 draft') : t('Import $1 drafts', String(ready));
  find('preview-section').hidden = false;
}

async function submitBatch(): Promise<void> {
  const batch = preview;
  if (!batch || processingJob || !readyCount(batch)) {
    return;
  }
  const ready = batch.preview.items.filter(item => item.status === 'ready');
  const drafts = ready.flatMap(item => batch.draftItems[item.index] ?? []);
  const items = ready.flatMap(item => batch.input.items[item.index] ?? []);
  const record: PendingSubmission = {
    base: batch.base,
    accountId: connection.connection?.accountId,
    startedAt: new Date().toISOString(),
    drafts: drafts.map(({ id, revision }) => ({ id, revision })),
    request: {
      ...batch.input,
      items,
      requestId: crypto.randomUUID(),
      pricingContext: batch.preview.pricingContext,
    },
  };
  if (new TextEncoder().encode(JSON.stringify(record.request)).byteLength > 1_000_000) {
    throw new Error(t('This batch is too large. Import fewer items at a time.'));
  }
  processingJob = true;
  renderPreview();
  try {
    await savePending(record);
    invalidPreview();
    await submitPending(record);
  } finally {
    processingJob = false;
    renderPreview();
    renderJobs();
  }
}

async function submitPending(record: PendingSubmission): Promise<void> {
  let job: Job;
  try {
    job = await callWorker('submit', { base: record.base, accountId: record.accountId, input: record.request });
  } catch (error) {
    await refreshLocal();
    show('jobs');
    find('jobs-heading').focus();
    throw new Error(t('Submission could not be confirmed. Retry it from Jobs. $1', messageOf(error)));
  }
  await finalizeSubmission(record, job);
  for (const draft of record.drafts) {
    selected.delete(draft.id);
  }
  report(t('WooCommerce accepted your import job.'));
  await refreshLocal();
  show('jobs');
  find('jobs-heading').focus();
}

function jobInProgress(job: Job): boolean {
  return job.status === 'queued' || job.status === 'running';
}

function renderJob(ref: JobReference): HTMLElement {
  const { job } = ref;
  const labels = {
    queued: t('Queued'),
    running: t('Running'),
    completed: t('Completed'),
    partially_completed: t('Partially completed'),
    failed: t('Failed'),
    cancelled: t('Cancelled'),
  };
  const labelsItem = {
    queued: t('Queued'),
    running: t('Running'),
    created: t('Draft created'),
    duplicate: t('Duplicate'),
    failed: t('Failed'),
    cancelled: t('Cancelled'),
  };
  const panel = element('article', { className: 'row-card' });
  const title = element('div', { className: 'section-head' });
  const count = job.items.length;
  title.append(
    element('h3', { text: count === 1 ? t('1 product') : t('$1 products', String(count)) }),
    statusBadge(ref.unavailable ? t('Unavailable') : labels[job.status], ref.unavailable || job.status === 'failed' ? 'error' : ''),
  );
  const date = new Date(ref.startedAt);
  const time = date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  panel.append(title, element('p', { className: 'small muted', text: t('$1 · $2', sourceLabel(ref.base), time) }));
  if (ref.unavailable) {
    panel.append(element('p', { text: t('This job is unavailable to this account. Check the store before submitting these products again.') }));
    return panel;
  }
  if (count > 0) {
    const progress = element('progress');
    const finished = job.items.filter(item => item.status !== 'queued' && item.status !== 'running').length;
    progress.max = count;
    progress.value = finished;
    progress.setAttribute('aria-label', t('Import progress'));
    panel.append(progress, element('p', { className: 'small muted', text: t('$1 of $2 finished', String(finished), String(count)) }));
  }
  for (const item of job.items) {
    const details = element('div', { className: 'job-item' });
    const label = ref.titles[item.index] || t('Product $1', String(item.index + 1));
    details.append(element('h3', { text: label }));
    const info = element('div', { className: 'actions' });
    info.append(statusBadge(labelsItem[item.status], item.status === 'failed' ? 'error' : ''));
    const edit = item.status === 'created' ? draftLink(item.editUrl, ref.base) : undefined;
    if (edit) {
      const link = element('a', { text: t('Open draft') });
      link.href = edit;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      info.append(link);
    }
    details.append(info);
    appendMessages(details, item.errors);
    appendMessages(details, item.warnings);
    panel.append(details);
  }
  const eligible = fitsStore(ref) && !processingJob && !jobRefreshRunning;
  const actions = element('div', { className: 'actions' });
  if (eligible && jobInProgress(job)) {
    actions.append(button(t('Cancel pending items'), () => {
      if (window.confirm(t('Cancel this job’s pending items? Completed products remain in WooCommerce.'))) {
        perform(() => updateJob(ref, 'cancel'));
      }
    }));
  }
  if (eligible && !jobInProgress(job) && job.items.some(item => item.status === 'failed' && item.retryable !== false)) {
    actions.append(button(t('Retry failed items'), () => perform(() => updateJob(ref, 'retry'))));
  }
  panel.append(actions);
  return panel;
}

function renderJobs(): void {
  const storeJobs = entries.jobs.filter(fitsStore).map(renderJob);
  const pending = entries.pending.filter(record => !connection.connection || fitsStore(record)).map(record => {
    const row = element('article', { className: 'row-card' });
    row.append(element('h3', { text: t('Submission not confirmed') }));
    row.append(element('p', { className: 'small muted', text: t('$1 products for $2', String(record.request.items.length), sourceLabel(record.base)) }));
    const retry = button(t('Retry submission'), () => perform(async () => {
      processingJob = true;
      renderJobs();
      try {
        await submitPending(record);
      } finally {
        processingJob = false;
        renderJobs();
      }
    }));
    retry.disabled = processingJob || !fitsStore(record);
    const release = button(t('Return to queue'), () => {
      if (window.confirm(t('Check the store for this job first. Returning to the queue removes this local retry reference. Any accepted job will continue.'))) {
        perform(async () => {
          await releasePending(record.request.requestId);
          await refreshLocal();
          show('queue');
        });
      }
    });
    release.disabled = processingJob;
    row.append(retry, release);
    return row;
  });

  find('jobs-summary').textContent = !connection.connection
    ? t('Connect to the destination store to refresh its imports.')
    : !storeJobs.length && !pending.length
      ? t('Select Refresh to load your 20 most recent store imports.')
      : t('Showing imports for this store account.');
  find('job-list').replaceChildren(...pending, ...storeJobs);
  find<HTMLButtonElement>('refresh-jobs').disabled = !connection.connection || jobRefreshRunning || processingJob;
}

async function updateJob(ref: JobReference, action: 'cancel' | 'retry'): Promise<void> {
  if (processingJob || jobRefreshRunning) {
    return;
  }
  processingJob = true;
  renderJobs();
  try {
    const job = await callWorker(action, { base: ref.base, id: ref.job.id, accountId: ref.accountId });
    await saveJob({ ...ref, job });
    jobRefreshFailed = false;
    await refreshLocal();
  } finally {
    processingJob = false;
    renderJobs();
  }
}

async function updateJobs(manual: boolean): Promise<void> {
  if (!connection.connection || jobRefreshRunning || processingJob || (!manual && jobRefreshFailed)) {
    return;
  }
  const matching = entries.jobs.filter(fitsStore);
  const running = matching.filter(ref => !ref.unavailable && jobInProgress(ref.job));
  if (!manual && !running.length) {
    return;
  }
  jobRefreshRunning = true;
  renderJobs();
  try {
    let changed = false;
    const { base, connection: store } = connection;
    const history = manual ? await callWorker('history', { base, accountId: store.accountId }) : [];
    if (connection.base !== base || connection.connection?.accountId !== store.accountId) return;
    if (history.length) {
      await restoreJobs(base, store.accountId, history);
      changed = true;
    }
    const recent = new Map(history.map(job => [job.id, job]));
    const refs = manual ? matching.filter(ref => recent.has(ref.job.id) || jobInProgress(ref.job)) : running.slice(0, 3);
    for (const ref of refs) {
      const job = recent.get(ref.job.id) ?? await callWorker('job', { base: ref.base, id: ref.job.id, accountId: ref.accountId });
      if (!job) {
        await saveJob({ ...ref, unavailable: true });
        changed = true;
      } else if (ref.unavailable || JSON.stringify(ref.job) !== JSON.stringify(job)) {
        await saveJob({ ...ref, unavailable: false, job });
        changed = true;
      }
    }
    if (changed) {
      await refreshLocal();
    }
    if (manual) {
      report(t('Store import statuses refreshed.'));
    }
    jobRefreshFailed = false;
  } catch (error) {
    jobRefreshFailed = true;
    throw error;
  } finally {
    jobRefreshRunning = false;
    renderJobs();
  }
}

async function refreshLocal(): Promise<void> {
  entries = await savedEntries();
  const validIds = new Set(entries.drafts.filter(item => !held(item, entries)).map(item => item.id));
  for (const id of selected) {
    if (!validIds.has(id)) {
      selected.delete(id);
    }
  }
  if (preview && !preview.draftItems.every(item => selectedDrafts().some(draft => draft.revision === item.revision))) {
    invalidPreview();
  }
  renderQueue();
  renderJobs();
}

async function refreshConnection(): Promise<void> {
  const previous = connection;
  connection = await callWorker('session', {});
  if (connection.base !== previous.base || connection.connection?.storeName !== previous.connection?.storeName
      || connection.connection?.accountId !== previous.connection?.accountId
      || connection.connection?.currency !== previous.connection?.currency) {
    invalidPreview();
    jobRefreshFailed = false;
  }
  const status = find('store-status');
  const markupOption = find<HTMLOptionElement>('markup-option');
  markupOption.disabled = !connection.connection?.features?.includes('markup');
  if (markupOption.disabled && rule.value === 'markup') {
    rule.value = 'margin';
    rule.dispatchEvent(new Event('change'));
  }
  status.classList.toggle('connected', !!connection.connection);
  status.textContent = connection.connection
    ? t('Connected · $1', connection.connection.storeName)
    : t('Store disconnected');
  renderQueue();
  renderJobs();
}

for (const tab of views) {
  tab.addEventListener('click', () => {
    report('');
    show(tab.dataset.view as View);
    perform(refreshActive);
  });
}
find('open-settings').addEventListener('click', () => perform(async () => {
  await chrome.runtime.openOptionsPage();
}));
consent.addEventListener('change', renderCaptureButton);
captureButton.addEventListener('click', () => perform(capture));
find('select-ready').addEventListener('click', () => {
  const available = entries.drafts.filter(item => item.reviewed && !held(item, entries));
  const limit = connection.connection?.maxBatch ?? 20;
  const all = selectedDrafts().length >= Math.min(available.length, limit);
  selected.clear();
  if (!all) {
    available.slice(0, limit).forEach(item => selected.add(item.id));
  }
  invalidPreview();
  renderQueue();
});
find('preview-form').addEventListener('submit', event => {
  event.preventDefault();
  perform(previewBatch);
});
margin.addEventListener('input', invalidPreview);
rule.addEventListener('change', () => {
  invalidPreview();
  find('pricing-explanation').textContent = rule.value === 'markup'
    ? t('Selling price = supplier cost × (1 + markup). Use tax-exclusive costs in your store currency.')
    : t('Selling price = supplier cost ÷ (1 − margin). Use tax-exclusive costs in your store currency.');
});
submitButton.addEventListener('click', () => perform(submitBatch));
find('refresh-jobs').addEventListener('click', () => perform(() => updateJobs(true)));
chrome.tabs.onActivated.addListener(() => perform(refreshActive));
chrome.tabs.onUpdated.addListener((_id, change, tab) => {
  if (tab.active && (change.url || change.status === 'complete')) {
    perform(refreshActive);
  }
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' || changes.storeBaseUrl) {
    perform(refreshConnection);
  } else if (area === 'local') {
    perform(refreshLocal);
  }
});
chrome.permissions.onRemoved.addListener(() => perform(refreshConnection));
window.setInterval(() => {
  if (view === 'jobs' && document.visibilityState === 'visible') {
    perform(() => updateJobs(false));
  }
}, 10_000);

perform(refreshConnection);
perform(refreshLocal);
perform(refreshActive);
