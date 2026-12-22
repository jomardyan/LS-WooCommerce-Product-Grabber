import type { Job, JobRequest, Product } from '../../../contracts/v1.js';

export interface Draft {
  id: string;
  revision: string;
  savedAt: string;
  reviewed: boolean;
  product: Product;
  descriptionAllowed: boolean;
  excludedVariants?: number[];
  warnings: string[];
  provenance?: Record<string, string>;
}

export interface PendingSubmission {
  base: string;
  accountId?: number;
  startedAt: string;
  request: JobRequest;
  drafts: Array<{ id: string; revision: string }>;
}

export interface JobReference {
  base: string;
  unavailable?: boolean;
  accountId?: number;
  startedAt: string;
  titles: string[];
  drafts: PendingSubmission['drafts'];
  job: Job;
}

export const draftPrefix = 'draft:';
export const pendingPrefix = 'pending:';
export const jobPrefix = 'job:';

export async function savedEntries(): Promise<{
  drafts: Draft[];
  pending: PendingSubmission[];
  jobs: JobReference[];
}> {
  const values = await chrome.storage.local.get(null);
  const drafts: Draft[] = [];
  const pending: PendingSubmission[] = [];
  const jobs: JobReference[] = [];
  for (const [key, value] of Object.entries(values)) {
    if (key.startsWith(draftPrefix)) {
      drafts.push(value as Draft);
    } else if (key.startsWith(pendingPrefix)) {
      pending.push(value as PendingSubmission);
    } else if (key.startsWith(jobPrefix)) {
      jobs.push(value as JobReference);
    }
  }
  drafts.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  pending.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  jobs.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  return { drafts, pending, jobs };
}

type Entries = Awaited<ReturnType<typeof savedEntries>>;

export function held(draft: Draft, entries: Entries): boolean {
  const matches = (item: { id: string; revision: string }) => item.id === draft.id && item.revision === draft.revision;
  return entries.pending.some(item => item.drafts.some(matches))
    || entries.jobs.some(ref => !ref.unavailable && ref.drafts.some((item, index) => matches(item)
      && ref.job.items.some(row => row.index === index && ['queued', 'running'].includes(row.status))));
}

function requireCurrent(entries: Entries, id: string, revision: string): void {
  const draft = entries.drafts.find(item => item.id === id);
  if (!draft || draft.revision !== revision || held(draft, entries)) {
    throw new Error('This capture changed or entered an import. Open its latest version in Queue.');
  }
}

export async function saveDraft(draft: Draft, expectedRevision?: string): Promise<void> {
  await navigator.locks.request('draft-storage', async () => {
    const entries = await savedEntries();
    if (expectedRevision) {
      requireCurrent(entries, draft.id, expectedRevision);
    } else {
      if (entries.drafts.length >= 50) throw new Error('The local queue is full. Import or remove a capture first.');
      if (entries.drafts.some(item => item.id === draft.id || item.product.sourceUrl === draft.product.sourceUrl)) {
        throw new Error('This source is already in your queue.');
      }
    }
    await chrome.storage.local.set({ [draftPrefix + draft.id]: draft });
  });
}

export async function removeDraft(draft: Draft): Promise<void> {
  await navigator.locks.request('draft-storage', async () => {
    requireCurrent(await savedEntries(), draft.id, draft.revision);
    await chrome.storage.local.remove(draftPrefix + draft.id);
  });
}

export async function savePending(pending: PendingSubmission): Promise<void> {
  await navigator.locks.request('draft-storage', async () => {
    const entries = await savedEntries();
    for (const draft of pending.drafts) requireCurrent(entries, draft.id, draft.revision);
    await chrome.storage.local.set({ [pendingPrefix + pending.request.requestId]: pending });
  });
}

export async function releasePending(requestId: string): Promise<void> {
  await navigator.locks.request('draft-storage', async () => {
    await chrome.storage.local.remove(pendingPrefix + requestId);
  });
}

export async function restoreJobs(base: string, accountId: number | undefined, jobs: Job[]): Promise<void> {
  await navigator.locks.request('draft-storage', async () => {
    const known = await chrome.storage.local.get(jobs.map(job => jobPrefix + job.id));
    const additions: Record<string, JobReference> = {};
    for (const job of jobs) {
      const key = jobPrefix + job.id;
      if (!known[key]) {
        additions[key] = {
          base, accountId, job, drafts: [],
          titles: job.items.map(item => item.title || ''),
          startedAt: job.createdAt || new Date().toISOString(),
        };
      }
    }
    if (Object.keys(additions).length) await chrome.storage.local.set(additions);
  });
}

export async function saveJob(job: JobReference, requestId?: string): Promise<void> {
  await navigator.locks.request('draft-storage', async () => {
    const jobKey = jobPrefix + job.job.id;
    const pendingKey = requestId ? pendingPrefix + requestId : undefined;
    const priorKey = pendingKey ?? jobKey;
    const prior = await chrome.storage.local.get(priorKey);
    if (!prior[priorKey]) {
      return;
    }
    await chrome.storage.local.set({ [jobKey]: job });
    const successful = job.job.items.flatMap(item => {
      const draft = job.drafts[item.index];
      return item.status === 'created' && draft ? [draft] : [];
    });
    const keys = successful.map(item => draftPrefix + item.id);
    const current = keys.length ? await chrome.storage.local.get<Record<string, Draft>>(keys) : {};
    const completed = successful.filter(item => current[draftPrefix + item.id]?.revision === item.revision);
    const consumed = completed.map(item => draftPrefix + item.id);
    if (pendingKey) {
      consumed.push(pendingKey);
    }
    if (consumed.length) {
      await chrome.storage.local.remove(consumed);
    }
  });
}

export async function finalizeSubmission(pending: PendingSubmission, job: Job): Promise<void> {
  await saveJob({
    base: pending.base,
    accountId: pending.accountId,
    startedAt: pending.startedAt,
    titles: pending.request.items.map(item => item.title),
    drafts: pending.drafts,
    job,
  }, pending.request.requestId);
}
