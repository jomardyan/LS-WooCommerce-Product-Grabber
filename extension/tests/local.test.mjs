import assert from 'node:assert/strict';
import test from 'node:test';
import { finalizeSubmission, releasePending, removeDraft, restoreJobs, saveDraft, savedEntries, saveJob, savePending } from '../dist/shared/local.js';

const storage = {};
globalThis.chrome = {
  storage: {
    local: {
      async get(keys) {
        const selected = typeof keys === 'string' ? [keys] : keys ?? Object.keys(storage);
        return Object.fromEntries(selected.map(key => [key, storage[key]]));
      },
      async set(items) {
        Object.assign(storage, structuredClone(items));
      },
      async remove(keys) {
        for (const key of [keys].flat()) delete storage[key];
      },
    },
  },
};
if (!navigator.locks) {
  Object.defineProperty(navigator, 'locks', { value: { request: async (_name, callback) => callback() } });
}

function draft(id) {
  return {
    id,
    revision: 'original',
    savedAt: '2026-01-01T10:00:00Z',
    reviewed: true,
    product: { schemaVersion: 1, title: `Fixture ${id}`, sourceUrl: `https://supplier.example/${id}` },
    descriptionAllowed: false,
    warnings: [],
  };
}

test('reconciles an accepted submission and preserves failed, cancelled, and revised captures', async () => {
  const originals = ['created', 'failed', 'cancelled', 'revised'].map(draft);
  for (const original of originals) {
    await saveDraft(original);
  }
  const submission = {
    base: 'https://store.example',
    startedAt: '2026-01-01T11:00:00Z',
    drafts: originals.map(({ id, revision }) => ({ id, revision })),
    request: { items: originals.map(value => value.product), margin: '25', requestId: 'original-request' },
  };
  await savePending(submission);
  assert.equal((await savedEntries()).pending.length, 1);

  await finalizeSubmission(submission, {
    id: 'accepted-job',
    status: 'queued',
    items: originals.map((_, index) => ({ index, status: 'queued' })),
  });
  const queued = await savedEntries();
  assert.equal(queued.pending.length, 0);
  assert.equal(queued.drafts.length, 4);
  assert.equal(queued.jobs[0].base, submission.base);
  // Simulate a change from a legacy client that did not check locks.
  await chrome.storage.local.set({ 'draft:revised': { ...originals[3], revision: 'modified-in-other-window' } });

  await saveJob({
    ...queued.jobs[0],
    job: {
      id: 'accepted-job',
      status: 'partially_completed',
      items: [
        { index: 0, status: 'created', productId: 11 },
        { index: 1, status: 'failed' },
        { index: 2, status: 'cancelled' },
        { index: 3, status: 'created', productId: 14 },
      ],
    },
  });
  const completed = await savedEntries();
  assert.deepEqual(completed.drafts.map(item => item.id).sort(), ['cancelled', 'failed', 'revised']);
});

test('prevents stale edits, removals and double submission, then recovers an uncertain import', async () => {
  const first = draft('concurrent');
  await saveDraft(first);
  const edited = { ...first, revision: 'edited' };
  await saveDraft(edited, first.revision);
  await assert.rejects(saveDraft(first, first.revision), /changed/);
  await assert.rejects(removeDraft(first), /changed/);
  const request = { requestId: 'uncertain', items: [first.product], markup: '25' };
  const record = { request, drafts: [first] };
  await assert.rejects(savePending(record), /changed/);
  record.drafts = [edited];
  await savePending(record);
  await assert.rejects(savePending(record), /import/);
  await assert.rejects(removeDraft(edited), /import/);
  await releasePending(request.requestId);
  await removeDraft(edited);
  assert.equal((await savedEntries()).pending.length, 0);
});

test('restores job history with account and title, preserving existing local draft references', async () => {
  const remote = { id: 'from-store', createdAt: '2026-02-01T10:00:00Z', status: 'completed',
    items: [{ index: 0, status: 'created', title: 'Desk lamp' }] };
  const existing = { ...remote, id: 'local-reference' };
  await chrome.storage.local.set({ 'job:local-reference': {
    base: 'https://store.example', accountId: 42, job: existing, startedAt: remote.createdAt,
    drafts: [{ id: 'preserved', revision: 'original' }], titles: ['Desk lamp'],
  } });
  await restoreJobs('https://store.example', 42, [remote, existing]);
  const { jobs } = await savedEntries();
  const recovered = jobs.find(ref => ref.job.id === remote.id);
  assert.equal(recovered.accountId, 42);
  assert.equal(recovered.startedAt, remote.createdAt);
  assert.deepEqual(recovered.titles, ['Desk lamp']);
  assert.equal(jobs.find(ref => ref.job.id === existing.id).drafts[0].id, 'preserved');
});
