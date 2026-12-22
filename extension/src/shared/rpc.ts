import type { Connection, Job, JobRequest, Preview, PreviewRequest, Product } from '../../../contracts/v1.js';

export interface Credentials {
  base: string;
  username: string;
  password: string;
}

export interface StoreSession {
  base: string;
  connection: Connection | null;
}

export interface Capture {
  product: Product | null;
  warnings: string[];
  provenance?: Record<string, string>;
}

export interface Requests {
  session: Record<string, never>;
  connect: Credentials;
  disconnect: Record<string, never>;
  capture: { tabId: number; expectedUrl: string };
  preview: { base: string; input: PreviewRequest; accountId?: number };
  submit: { base: string; input: JobRequest; accountId?: number };
  history: { base: string; accountId?: number };
  job: { base: string; id: string; accountId?: number };
  cancel: { base: string; id: string; accountId?: number };
  retry: { base: string; id: string; accountId?: number };
}

export interface Responses {
  session: StoreSession;
  connect: StoreSession;
  disconnect: null;
  capture: Capture;
  preview: Preview;
  submit: Job;
  history: Job[];
  job: Job | null;
  cancel: Job;
  retry: Job;
}

export async function callWorker<Operation extends keyof Requests>(
  operation: Operation,
  data: Requests[Operation],
): Promise<Responses[Operation]> {
  const response = await chrome.runtime.sendMessage({ operation, data });
  if (response?.ok !== true) {
    throw new Error(typeof response?.error === 'string' ? response.error : 'The extension could not finish this action.');
  }
  return response.value;
}
