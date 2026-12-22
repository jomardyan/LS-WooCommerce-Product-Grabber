import type { Job, JobRequest, Product } from '../../../contracts/v1.js';

export interface Draft {
  id: string;
  revision: string;
  savedAt: string;
  reviewed: boolean;
  product: Product;
  descriptionAllowed: boolean;
  warnings: string[];
  provenance?: Record<string, string>;
}

export interface PendingSubmission {
  base: string;
  startedAt: string;
  request: JobRequest;
  drafts: Array<{ id: string; revision: string }>;
}

export interface JobReference {
  base: string;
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

export async function saveDraft(draft: Draft): Promise<void> {
  await navigator.locks.request('draft-storage', async () => {
    await chrome.storage.local.set({ [draftPrefix + draft.id]: draft });
  });
}

export async function savePending(pending: PendingSubmission): Promise<void> {
  await navigator.locks.request('draft-storage', async () => {
    await chrome.storage.local.set({ [pendingPrefix + pending.request.requestId]: pending });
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
    startedAt: pending.startedAt,
    titles: pending.request.items.map(item => item.title),
    drafts: pending.drafts,
    job,
  }, pending.request.requestId);
}
