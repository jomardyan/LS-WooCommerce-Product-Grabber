// Look up translations by a stable key derived from the English UI copy.
function key(message: string): string {
  return 'ui_' + message.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 160);
}

export function t(message: string, ...args: string[]): string {
  return chrome.i18n.getMessage(key(message), args)
    || message.replace(/\$([1-9])/g, (token, index: string) => args[Number(index) - 1] ?? token);
}

export function translatePage(): void {
  for (const element of document.querySelectorAll<HTMLElement>('[data-i18n]')) {
    if (element.textContent) {
      element.textContent = t(element.textContent.trim());
    }
  }
}

export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K, options: { text?: string; className?: string } = {},
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (options.text) {
    node.textContent = options.text;
  }
  if (options.className) {
    node.className = options.className;
  }
  return node;
}

export function find<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) {
    throw new Error(`Required element missing: ${id}`);
  }
  return node as T;
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : t('An unexpected error occurred.');
}
