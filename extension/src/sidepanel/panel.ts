import type { Job, Preview, PreviewRequest } from '../../../contracts/v1.js';
import { element, find, messageOf, t, translatePage } from '../shared/locale.js';
import {
  draftPrefix, finalizeSubmission, savedEntries, saveDraft, saveJob, savePending,
  type Draft, type JobReference, type PendingSubmission,
} from '../shared/local.js';
import { importProduct, validMargin } from '../shared/product.js';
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
  selected.add(draft.id);
  invalidPreview();
  report(t('Product reviewed and saved to the queue.'));
  show('queue');
  find('queue-heading').focus();
  perform(refreshLocal);
}, report);

function held(draft: Draft): boolean {
  const matches = (item: { id: string; revision: string }) => item.id === draft.id && item.revision === draft.revision;
  return entries.pending.some(item => item.drafts.some(matches))
    || entries.jobs.some(ref => ref.drafts.some((item, index) => matches(item)
      && ref.job.items.some(row => row.index === index && ['queued', 'running'].includes(row.status))));
}

function selectedDrafts(): Draft[] {
  return entries.drafts.filter(draft => selected.has(draft.id) && draft.reviewed && !held(draft));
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
    if (entries.drafts.length >= 50) {
      throw new Error(t('The local queue is full. Import or remove a capture before adding another.'));
    }
    const result = await callWorker('capture', { tabId: page.id, expectedUrl: page.url.href });
    if (!result.product) {
      throw new Error(result.warnings.join(' ') || t('No product information was found on this page.'));
    }
    const existing = entries.drafts.find(draft => draft.product.sourceUrl === result.product?.sourceUrl);
    if (existing) {
      report(t('This source is already in your queue.'));
      if (!held(existing)) {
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
  const available = entries.drafts.filter(item => item.reviewed && !held(item));
  const selectReady = find<HTMLButtonElement>('select-ready');
  selectReady.hidden = available.length === 0;
  selectReady.textContent = items.length === available.length ? t('Clear selection') : t('Select reviewed');
  find('queue-summary').textContent = entries.drafts.length
    ? t('$1 of $2 selected for preview.', String(items.length), String(entries.drafts.length))
    : t('No captures yet. Capture a product to get started.');

  const rows = entries.drafts.map(draft => {
    const locked = held(draft);
    const row = element('article', { className: 'row-card' });
    const checkbox = element('input');
    checkbox.type = 'checkbox';
    checkbox.disabled = !draft.reviewed || locked;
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
            await navigator.locks.request('draft-storage', async () => {
              await chrome.storage.local.remove(draftPrefix + draft.id);
            });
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
  if (!validMargin(rate)) {
    margin.focus();
    throw new Error(t('Enter a margin from 0 to 99.99%.'));
  }
  if (!batch.length || batch.length > info.maxBatch) {
    throw new Error(t('Select between 1 and $1 reviewed products.', String(info.maxBatch)));
  }

  invalidPreview();
  const turn = previewRevision;
  const base = connection.base;
  const input = {
    margin: rate,
    items: batch.map(draft => importProduct(draft.product, draft.descriptionAllowed)),
  };
  readingPreview = true;
  renderQueue();
  report(t('Checking prices and duplicates with your store…'));
  try {
    const result = await callWorker('preview', { base, input });
    if (previewRevision !== turn || base !== connection.base || margin.value.trim() !== rate
        || !batch.every(draft => selectedDrafts().some(item => item.revision === draft.revision))) {
      report(t('The selection changed. Preview the current batch again.'));
      return;
    }
    preview = { base, draftItems: batch, input, preview: result };
    renderPreview();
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
          text: t('Supplier cost $1 · Target gross margin $2%', displayPrice(product.cost, product.currency), batch.input.margin),
        }));
      }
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
    startedAt: new Date().toISOString(),
    drafts: drafts.map(({ id, revision }) => ({ id, revision })),
    request: {
      items,
      margin: batch.input.margin,
      requestId: crypto.randomUUID(),
      pricingContext: batch.preview.pricingContext,
    },
  };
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
    job = await callWorker('submit', { base: record.base, input: record.request });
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
    statusBadge(labels[job.status], job.status === 'failed' ? 'error' : ''),
  );
  panel.append(title, element('p', { className: 'small muted', text: sourceLabel(ref.base) }));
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
    const label = ref.titles[item.index] ?? t('Product $1', String(item.index + 1));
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
  const eligible = connection.base === ref.base && !!connection.connection && !processingJob;
  const actions = element('div', { className: 'actions' });
  if (eligible && jobInProgress(job)) {
    actions.append(button(t('Cancel pending items'), () => {
      if (window.confirm(t('Cancel this job’s pending items? Completed products remain in WooCommerce.'))) {
        perform(() => updateJob(ref, 'cancel'));
      }
    }));
  }
  if (eligible && !jobInProgress(job) && job.items.some(item => item.status === 'failed')) {
    actions.append(button(t('Retry failed items'), () => perform(() => updateJob(ref, 'retry'))));
  }
  panel.append(actions);
  return panel;
}

function renderJobs(): void {
  const storeJobs = entries.jobs.map(renderJob);
  const pending = entries.pending.map(record => {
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
    retry.disabled = processingJob || !connection.connection || connection.base !== record.base;
    row.append(retry);
    return row;
  });

  find('jobs-summary').textContent = !storeJobs.length && !pending.length
    ? t('Submitted imports and their WooCommerce draft links appear here.')
    : connection.connection
      ? t('Showing imports saved by this browser.')
      : t('Connect to the destination store to refresh its imports.');
  find('job-list').replaceChildren(...pending, ...storeJobs);
  find<HTMLButtonElement>('refresh-jobs').disabled = !connection.connection || jobRefreshRunning || !storeJobs.length;
}

async function updateJob(ref: JobReference, action: 'cancel' | 'retry'): Promise<void> {
  if (processingJob || jobRefreshRunning) {
    return;
  }
  processingJob = true;
  renderJobs();
  try {
    const job = await callWorker(action, { base: ref.base, id: ref.job.id });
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
  const matching = entries.jobs.filter(ref => ref.base === connection.base);
  const refs = manual ? matching.slice(0, 10) : matching.filter(ref => jobInProgress(ref.job)).slice(-3);
  if (!refs.length) {
    return;
  }
  jobRefreshRunning = true;
  find<HTMLButtonElement>('refresh-jobs').disabled = true;
  try {
    let changed = false;
    for (const ref of refs) {
      const job = await callWorker('job', { base: ref.base, id: ref.job.id });
      if (JSON.stringify(ref.job) !== JSON.stringify(job)) {
        await saveJob({ ...ref, job });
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
    find<HTMLButtonElement>('refresh-jobs').disabled = !connection.connection || !entries.jobs.length;
  }
}

async function refreshLocal(): Promise<void> {
  entries = await savedEntries();
  const validIds = new Set(entries.drafts.map(item => item.id));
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
      || connection.connection?.currency !== previous.connection?.currency) {
    invalidPreview();
    jobRefreshFailed = false;
  }
  const status = find('store-status');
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
  const available = entries.drafts.filter(item => item.reviewed && !held(item));
  const all = available.every(item => selected.has(item.id));
  selected.clear();
  if (!all) {
    available.forEach(item => selected.add(item.id));
  }
  invalidPreview();
  renderQueue();
});
find('preview-form').addEventListener('submit', event => {
  event.preventDefault();
  perform(previewBatch);
});
margin.addEventListener('input', invalidPreview);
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
