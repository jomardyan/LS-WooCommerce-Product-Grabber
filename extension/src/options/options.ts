import { callWorker } from '../shared/rpc.js';
import { draftPrefix, jobPrefix, pendingPrefix } from '../shared/local.js';
import { find, messageOf, t, translatePage } from '../shared/locale.js';
import { hostPattern, httpsUrl, storeBase } from '../shared/urls.js';

translatePage();

const form = find<HTMLFormElement>('connection-form');
const base = find<HTMLInputElement>('store-base');
const user = find<HTMLInputElement>('store-user');
const password = find<HTMLInputElement>('store-password');
const disconnect = find<HTMLButtonElement>('disconnect');
const info = find('connection-info');
const notice = find('notice');

function report(message: string, error = false): void {
  notice.hidden = false;
  notice.dataset.tone = error ? 'error' : '';
  notice.textContent = message;
}

async function refresh(): Promise<void> {
  const current = await callWorker('session', {});
  base.value = current.base;
  disconnect.hidden = !current.connection;
  info.textContent = current.connection
    ? t('Connected to $1 ($2).', current.connection.storeName, current.connection.currency)
    : t('Store disconnected');
}

async function withForm(action: () => Promise<void>): Promise<void> {
  for (const input of form.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input,button')) {
    input.disabled = true;
  }
  notice.hidden = true;
  try {
    await action();
  } catch (error) {
    report(messageOf(error), true);
  } finally {
    for (const input of form.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input,button')) {
      input.disabled = false;
    }
  }
}

form.addEventListener('submit', event => {
  event.preventDefault();
  void withForm(async () => {
    const destination = storeBase(base.value);
    const allowed = await chrome.permissions.request({ origins: [hostPattern(httpsUrl(destination))] });
    if (!allowed) {
      throw new Error(t('Access was declined. Allow the store address to test the connection.'));
    }
    await callWorker('connect', { base: destination, username: user.value, password: password.value });
    password.value = '';
    await refresh();
    report(t('Store connection verified. You can return to the side panel.'));
  });
});

disconnect.addEventListener('click', () => {
  void withForm(async () => {
    await callWorker('disconnect', {});
    user.value = '';
    password.value = '';
    await refresh();
    report(t('Session credentials removed.'));
  });
});

find<HTMLButtonElement>('clear-local').addEventListener('click', () => {
  const confirmed = window.confirm(t('Clear local captures, pending submissions, and job references? Existing store jobs will continue.'));
  if (!confirmed) {
    return;
  }
  void (async () => {
    await navigator.locks.request('draft-storage', async () => {
      const values = await chrome.storage.local.get(null);
      const keys = Object.keys(values).filter(key => [draftPrefix, jobPrefix, pendingPrefix].some(prefix => key.startsWith(prefix)));
      await chrome.storage.local.remove(keys);
    });
    report(t('Local captures and job references cleared.'));
  })().catch(error => report(messageOf(error), true));
});

void refresh().catch(error => report(messageOf(error), true));
