export function httpsUrl(value: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('Enter a complete HTTPS URL.');
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || value.length > 2048) {
    throw new Error('Use an HTTPS URL without embedded credentials.');
  }
  return parsed;
}

export function storeBase(value: string): string {
  const url = httpsUrl(value.trim());
  if (url.search || url.hash) {
    throw new Error('Enter the WordPress site address without a query or fragment.');
  }
  return url.href.replace(/\/+$/, '');
}

export function hostPattern(url: URL): string {
  return `${url.protocol}//${url.hostname}/*`;
}

export function draftLink(value: string | undefined, destination: string): string | undefined {
  if (!value) {
    return undefined;
  }
  try {
    const url = httpsUrl(value);
    return url.origin === httpsUrl(destination).origin ? url.href : undefined;
  } catch {
    return undefined;
  }
}

export function sourceLabel(value: string): string {
  const url = httpsUrl(value);
  const identity = new URLSearchParams();
  for (const [key, entry] of url.searchParams) {
    if (/^(?:id|product|product_?id|pid|item|item_?id|sku|variant|variation)$/i.test(key)
        && /^[\p{L}\p{N}_.~-]{1,80}$/u.test(entry)) {
      identity.append(key, entry);
    }
  }
  return url.host + (url.pathname === '/' ? '' : url.pathname) + (identity.size ? '?' + identity : '');
}
