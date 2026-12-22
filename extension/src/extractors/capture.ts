import type { Product, ProductImage, ProductVariant } from '../../../contracts/v1.js';

type Method = 'JSON-LD' | 'Microdata' | 'Page metadata' | 'Visible page';

export interface CaptureResult {
  product: Product | null;
  warnings: string[];
  provenance?: Record<string, Method>;
}

// Chrome serializes this function for isolated-world injection. Keep its runtime dependencies inside it.
export async function captureProduct(expectedUrl: string): Promise<CaptureResult> {
  type Data = Record<string, unknown>;
  type Offer = Pick<ProductVariant, 'cost' | 'currency' | 'inStock'> & { conflicting?: boolean };
  type Snapshot = CaptureResult & { settled?: boolean };

  const page = new URL(location.href);
  const invalidPage = (): CaptureResult => ({
    product: null,
    warnings: ['The tab changed or does not show the selected HTTPS supplier page.'],
  });
  if (page.protocol !== 'https:' || page.username || page.password || page.href !== expectedUrl) return invalidPage();

  const identityParameters = new Set([
    'id', 'product', 'productid', 'product_id', 'pid', 'item', 'itemid', 'item_id', 'sku', 'variant', 'variation',
  ]);
  const currencies = new Set(Intl.supportedValuesOf('currency'));
  const optionNames = new Map([
    ['color', 'Color'], ['size', 'Size'], ['material', 'Material'], ['pattern', 'Pattern'],
    ['suggestedgender', 'Gender'], ['suggestedage', 'Age group'],
  ]);

  function clean(value: unknown, limit: number): string | undefined {
    if (typeof value !== 'string' && !(typeof value === 'number' && Number.isSafeInteger(value))) return undefined;
    return String(value).slice(0, limit * 3).replace(/\s+/gu, ' ').trim().slice(0, limit).replace(/[\uD800-\uDBFF]$/u, '') || undefined;
  }

  function description(value: unknown): string | undefined {
    const text = clean(value, 24_000);
    if (!text || !/[<&]/u.test(text)) return clean(text, 12_000);
    // A template's inert content does not embed supplier markup or load its resources.
    const template = document.createElement('template');
    try {
      template.innerHTML = text;
    } catch {
      return clean(text.replace(/<[^>]*>/gu, ' '), 12_000);
    }
    for (const element of template.content.querySelectorAll('script,style,svg,iframe,object,template,[hidden]')) element.remove();
    for (const block of template.content.querySelectorAll('p,li,div,br,h1,h2,h3,h4,h5,h6')) block.after(document.createTextNode(' '));
    return clean(template.content.textContent, 12_000);
  }

  function safeUrl(value: unknown): URL | undefined {
    if (typeof value !== 'string' || !value.trim() || value.length > 4096 || /[\u0000-\u001F\u007F\\]/u.test(value)) return undefined;
    try {
      const url = new URL(value, page.href);
      if (url.protocol === 'https:' && !url.username && !url.password) return url;
    } catch {
      return undefined;
    }
    return undefined;
  }

  function identity(url: URL): string {
    const normalized = new URL(url.origin + url.pathname);
    for (const [name, value] of url.searchParams) {
      const key = name.toLowerCase();
      if (identityParameters.has(key) && /^[\p{L}\p{N}_.~-]{1,80}$/u.test(value)) {
        normalized.searchParams.append(key, value);
      }
    }
    normalized.searchParams.sort();
    return normalized.href;
  }

  function sourceUrl(): string {
    const canonical = safeUrl(document.querySelector<HTMLLinkElement>('link[rel~="canonical"]')?.getAttribute('href'));
    const actual = identity(page);
    if (canonical?.origin !== page.origin) return actual;
    const declared = identity(canonical);
    // Query-only product routes often declare a generic canonical page without the product identifier.
    return new URL(actual).search && !new URL(declared).search && page.pathname === canonical.pathname ? actual : declared;
  }

  function gtin(value: unknown, requiredLength?: number): string | undefined {
    const normalized = clean(value, 64)?.replace(/[\s-]/gu, '');
    if (!normalized || !/^\d+$/u.test(normalized) || /^0+$/u.test(normalized) || ![8, 12, 13, 14].includes(normalized.length)) return undefined;
    if (requiredLength && normalized.length !== requiredLength) return undefined;
    const total = [...normalized].reverse().reduce((sum, digit, index) => sum + Number(digit) * (index % 2 === 0 ? 1 : 3), 0);
    return total % 10 === 0 ? normalized : undefined;
  }

  function currency(value: unknown): string | undefined {
    const code = clean(value, 20)?.toUpperCase();
    return code && currencies.has(code) ? code : undefined;
  }

  function decimal(value: unknown, structured: boolean): string | undefined {
    if (typeof value !== 'string' && typeof value !== 'number') return undefined;
    let normalized = String(value).trim();
    if (normalized.length > 64) return undefined;
    if (!structured) {
      // Remove only currency labels at the edges. Joining two prices would invent a cost.
      normalized = normalized.replace(/^(?:\p{Sc}|[A-Z]{3})\s*|\s*(?:\p{Sc}|[A-Z]{3})$/gu, '').trim();
      const locale = document.documentElement.lang;
      let decimalMark: string | undefined;
      let groupMark: string | undefined;
      if (locale) {
        try {
          const format = new Intl.NumberFormat(locale);
          const parts = format.formatToParts(12345.6);
          decimalMark = parts.find((part) => part.type === 'decimal')?.value;
          groupMark = parts.find((part) => part.type === 'group')?.value;
          for (let digit = 0; digit <= 9; digit += 1) normalized = normalized.replaceAll(format.format(digit), String(digit));
        } catch {
          // An invalid language tag carries no evidence about separators.
        }
      }
      if (groupMark?.trim() === '') normalized = normalized.replace(/[ \u00a0\u202f]/gu, groupMark);
      if (groupMark && groupMark !== decimalMark && normalized.includes(groupMark)) {
        const whole = (decimalMark ? normalized.split(decimalMark)[0] : normalized) ?? '';
        if (normalized.slice(whole.length).includes(groupMark)) return undefined;
        const [leading, ...groups] = whole.split(groupMark);
        if (!/^\d{1,3}$/u.test(leading ?? '') || groups.some((group) => !/^\d{3}$/u.test(group))) return undefined;
        normalized = normalized.replaceAll(groupMark, '');
      }
      if (decimalMark && decimalMark !== '.') {
        if (normalized.includes('.')) return undefined;
        normalized = normalized.replaceAll(decimalMark, '.');
      } else if (!decimalMark && /[.,]\d{3}$/u.test(normalized)) {
        return undefined;
      } else if (!decimalMark && /^\d+,\d{1,2}$/u.test(normalized)) {
        normalized = normalized.replace(',', '.');
      }
    }
    if (!/^\d{1,7}(?:\.\d{1,4})?$/u.test(normalized)) return undefined;
    return normalized.replace(/^0+(?=\d)/u, '');
  }

  function list(value: unknown, max = 80): unknown[] {
    return Array.isArray(value) ? value.slice(0, max) : value == null ? [] : [value];
  }

  function record(value: unknown): Data | undefined {
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Data : undefined;
  }

  function schemaName(value: unknown): string | undefined {
    return typeof value === 'string'
      ? /^(?:(?:https?:\/\/schema\.org\/)|schema:)?([A-Za-z][A-Za-z0-9]*)$/u.exec(value)?.[1]
      : undefined;
  }

  function typed(entry: Data, type: string): boolean {
    return list(entry['@type'], 8).some((value) => schemaName(value) === type);
  }

  function attribute(selector: string, name = 'content', scope: ParentNode = document): string | undefined {
    return scope.querySelector(selector)?.getAttribute(name) ?? undefined;
  }

  function visible(element: Element | null): string | undefined {
    if (!(element instanceof HTMLElement) || !element.getClientRects().length || getComputedStyle(element).visibility !== 'visible') return undefined;
    return element.innerText;
  }

  function optionKey(raw: unknown): string | undefined {
    if (typeof raw !== 'string') return undefined;
    const key = clean(raw.replace(/^https?:\/\/schema\.org\//u, '').replace(/^schema:/u, ''), 60);
    if (!key || !/^[\p{L}\p{N}][\p{L}\p{N} _-]*$/u.test(key)) return undefined;
    return optionNames.get(key.toLowerCase()) ?? key;
  }

  function snapshot(): Snapshot {
    const warnings = new Set<string>();
    const canonical = sourceUrl();
    const pageIdentity = identity(page);
    if (canonical.length > 2048) return { product: null, warnings: ['The product URL is too long to save.'], settled: true };
    const headingElement = document.querySelector('main h1, [role="main"] h1') ?? document.querySelector('h1');
    const heading = clean(visible(headingElement), 200);
    const metaTitle = clean(attribute('meta[property="og:title"]'), 200);
    const productMeta = attribute('meta[property="og:type"]') === 'product';
    const entries = new Set<Data>();
    const queue: unknown[] = [];
    const ids = new Map<string, Data>();
    let parsedBytes = 0;

    for (const script of [...document.querySelectorAll('script[type="application/ld+json"]')].slice(0, 24)) {
      const raw = script.textContent?.trim();
      if (!raw) continue;
      if (raw.length > 180_000 || parsedBytes + raw.length > 450_000) {
        warnings.add('Some structured data exceeded the capture limit.');
        continue;
      }
      parsedBytes += raw.length;
      try {
        queue.push(...list(JSON.parse(raw)));
      } catch {
        warnings.add('Some supplier structured data could not be read.');
      }
    }

    for (let index = 0; index < queue.length && index < 400; index += 1) {
      const entry = record(queue[index]);
      if (!entry || entries.has(entry)) continue;
      entries.add(entry);
      const id = safeUrl(entry['@id'])?.href;
      if (id && (!ids.has(id) || Object.keys(entry).length > Object.keys(ids.get(id) ?? {}).length)) ids.set(id, entry);
      for (const relationship of ['@graph', 'mainEntity', 'hasVariant', 'isVariantOf', 'offers', 'itemOffered']) {
        queue.push(...list(entry[relationship]));
      }
    }

    function resolve(value: unknown): Data | undefined {
      const entry = record(value);
      const reference = safeUrl(entry?.['@id'] ?? (typeof value === 'string' ? value : null))?.href;
      return (reference ? ids.get(reference) : undefined) ?? entry;
    }

    function locationMatch(value: unknown): boolean {
      const url = safeUrl(record(value)?.['@id'] ?? value);
      const candidate = url && identity(url);
      return candidate === pageIdentity || candidate === canonical;
    }

    const structured = [...new Set([...entries].map(resolve).filter((entry): entry is Data => Boolean(entry)))];
    const groups = structured.filter((entry) => typed(entry, 'ProductGroup') || (typed(entry, 'Product') && entry.hasVariant));
    const products = structured.filter((entry) => typed(entry, 'Product') && !groups.includes(entry));
    const groupVariants = new Map<Data, Data[]>();
    for (const group of groups) {
      const variants = new Set(list(group.hasVariant).map(resolve).filter((entry): entry is Data => Boolean(entry && typed(entry, 'Product'))));
      for (const product of products) {
        if (list(product.isVariantOf).some((value) => resolve(value) === group)) variants.add(product);
      }
      groupVariants.set(group, [...variants]);
    }
    const allVariants = new Set([...groupVariants.values()].flat());
    const mainEntities = new Set(structured
      .filter((entry) => {
        const address = entry.url ?? entry['@id'];
        return (typed(entry, 'WebPage') || typed(entry, 'ItemPage')) && (!address || locationMatch(address));
      })
      .flatMap((entry) => list(entry.mainEntity).map(resolve)));
    const independent = [...new Set([...groups, ...products.filter((entry) => !allVariants.has(entry))])];
    const ranked = independent.flatMap((entry) => {
      const name = clean(entry.name, 200)?.toLocaleLowerCase();
      const explicitUrl = safeUrl(entry.url);
      const nameMatches = name && (name === heading?.toLocaleLowerCase() || name === metaTitle?.toLocaleLowerCase());
      const childMatches = groupVariants.get(entry)?.some((child) => locationMatch(child.url));
      const mainEntity = mainEntities.has(entry) || groupVariants.get(entry)?.some((child) => mainEntities.has(child));
      if (explicitUrl && !locationMatch(entry.url) && !childMatches && !mainEntity) return [];
      let score = independent.length === 1 && (!heading || !name || productMeta) ? 1 : 0;
      if (nameMatches) score += 4;
      if (locationMatch(entry['@id']) && !String(entry['@id']).startsWith('#')) score += 2;
      if (locationMatch(entry.url) || childMatches) score += 8;
      if (mainEntity || locationMatch(entry.mainEntityOfPage)) score += 16;
      return score ? [{ entry, score }] : [];
    }).sort((left, right) => right.score - left.score);
    const principal = ranked[0]?.score !== ranked[1]?.score ? ranked[0]?.entry : undefined;
    if (independent.length > 1 && !principal) warnings.add('Multiple structured products were found. No unrelated product data was used.');

    function microValue(root: Element | undefined, names: string[], offer = false): string | undefined {
      if (!root) return undefined;
      for (const name of names) {
        const values = new Set<string>();
        for (const match of [...root.querySelectorAll(`[itemprop~="${name}"]`)].slice(0, 20)) {
          const scope = match.parentElement?.closest('[itemscope]');
          const offerScope = offer && scope?.matches('[itemprop~="offers"][itemtype$="/Offer"]') && scope.parentElement?.closest('[itemscope]') === root;
          if (scope !== root && !offerScope) continue;
          const structured = match.getAttribute('content') ?? match.getAttribute('href') ?? match.getAttribute('src');
          const text = structured ?? visible(match);
          const value = name === 'price' ? decimal(text, structured !== null) : text;
          if (value) values.add(value);
        }
        if (values.size > 1) return undefined;
        if (values.size === 1) return values.values().next().value;
      }
      return undefined;
    }

    const microCandidates = [...document.querySelectorAll('[itemscope][itemtype~="https://schema.org/Product"], [itemscope][itemtype~="http://schema.org/Product"]')].slice(0, 30);
    const matchingMicro = microCandidates.filter((candidate) => locationMatch(microValue(candidate, ['url']))
      || (heading && clean(microValue(candidate, ['name']), 200)?.toLocaleLowerCase() === heading.toLocaleLowerCase()));
    const loneMicro = microCandidates.length === 1 ? microCandidates[0] : undefined;
    const loneMicroUrl = microValue(loneMicro, ['url']);
    const micro = matchingMicro.length === 1 ? matchingMicro[0] : !loneMicroUrl && (!heading || productMeta) ? loneMicro : undefined;
    const section = headingElement?.closest('.product, [data-product], [itemscope][itemtype$="/Product"]')
      ?? document.querySelector('main, [role="main"]') ?? document;
    const hasProductControl = Boolean(section.querySelector('form.cart, [name="add-to-cart"], [data-add-to-cart]'));
    const priceElement = section.querySelector('.summary .price, .product-price, [data-product-price]')
      ?? (hasProductControl ? section.querySelector('.price') : null);
    const visiblePrice = visible(priceElement?.querySelector('ins') ?? priceElement);
    const visibleFallback = Boolean(heading && visiblePrice && hasProductControl);
    const structuredTitle = clean(principal?.name, 200);
    const microTitle = clean(microValue(micro, ['name']), 200);
    const title = structuredTitle ?? microTitle ?? (productMeta || visibleFallback ? heading ?? metaTitle : undefined);

    if (!title) return { product: null, warnings: [...warnings, 'A product could not be identified on this page. Open a supplier product page and try again.'] };
    const product: Product = { schemaVersion: 1, sourceUrl: canonical, title, capturedAt: new Date().toISOString() };
    const provenance: Record<string, Method> = {
      title: structuredTitle ? 'JSON-LD' : microTitle ? 'Microdata' : heading ? 'Visible page' : 'Page metadata',
    };

    function assign(field: 'description' | 'sku' | 'gtin' | 'cost' | 'currency', candidates: Array<[string | undefined, Method]>): void {
      const found = candidates.find(([value]) => value !== undefined);
      if (found?.[0] === undefined) return;
      product[field] = found[0];
      provenance[field] = found[1];
    }

    function readGtin(entry: Data): string | undefined {
      for (const key of ['gtin', 'gtin13', 'gtin14', 'gtin12', 'gtin8', 'ean', 'upc']) {
        if (entry[key] === undefined) continue;
        const length = /^gtin\d+$/u.test(key) ? Number(key.slice(4)) : undefined;
        const value = gtin(entry[key], length);
        if (value) return value;
        warnings.add('An invalid barcode was omitted. Check the supplier GTIN or EAN.');
      }
      return undefined;
    }

    function getOffer(entry: Data): Offer {
      const offered = list(entry.offers).map(resolve).filter((offer): offer is Data => Boolean(offer));
      const exact = offered.filter((offer) => !typed(offer, 'AggregateOffer') && (typed(offer, 'Offer') || (!offer['@type'] && offer.price !== undefined)));
      const values = exact.map((offer) => {
        const cost = decimal(offer.price, true);
        if (offer.price !== undefined && cost === undefined) warnings.add('A supplier price could not be read as an exact decimal.');
        const availability = schemaName(offer.availability);
        const inStock = availability === 'InStock' ? true : ['OutOfStock', 'SoldOut', 'Discontinued'].includes(availability ?? '') ? false : undefined;
        return { cost, currency: currency(offer.priceCurrency), inStock };
      });
      const first = values[0];
      if (!first) return { conflicting: offered.some((offer) => typed(offer, 'AggregateOffer')) };
      if (values.every((offer) => offer.cost === first.cost && offer.currency === first.currency)) {
        return { ...first, inStock: values.every((offer) => offer.inStock === first.inStock) ? first.inStock : undefined };
      }
      warnings.add('Different supplier offers were found. Confirm the price before importing.');
      return { conflicting: true };
    }

    const variants = (principal && groupVariants.get(principal)) ?? [];
    const grouped = Boolean(principal && groupVariants.has(principal));
    const offer = principal ? getOffer(principal) : {};
    if (!grouped && offer.inStock !== undefined) product.inStock = offer.inStock;
    const microBarcode = grouped ? undefined : microValue(micro, ['gtin', 'gtin13', 'gtin14', 'gtin12', 'gtin8']);
    const visibleBarcode = grouped ? undefined : visible(section.querySelector('.product-ean, [data-product-ean], [data-product-gtin]'));
    const metadataPrice = attribute('meta[property="product:price:amount"], meta[property="og:price:amount"]');
    const allowPriceFallback = !(grouped || offer.conflicting);
    const microPrice = allowPriceFallback ? microValue(micro, ['price'], true) : undefined;
    if ((microBarcode && !gtin(microBarcode)) || (visibleBarcode && !gtin(visibleBarcode))) {
      warnings.add('An invalid barcode was omitted. Check the supplier GTIN or EAN.');
    }

    assign('description', [
      [description(principal?.description), 'JSON-LD'],
      [description(microValue(micro, ['description'])), 'Microdata'],
      [description(attribute('meta[property="og:description"]') ?? attribute('meta[name="description"]')), 'Page metadata'],
      [description(visible(section.querySelector('.woocommerce-product-details__short-description, .product-description, [data-product-description]'))), 'Visible page'],
    ]);
    assign('sku', [
      [clean(principal?.sku, 100), 'JSON-LD'],
      [grouped ? undefined : clean(microValue(micro, ['sku']), 100), 'Microdata'],
      [grouped ? undefined : clean(visible(section.querySelector('.sku, [data-product-sku]')), 100), 'Visible page'],
    ]);
    assign('gtin', [
      [principal && readGtin(principal), 'JSON-LD'], [gtin(microBarcode), 'Microdata'], [gtin(visibleBarcode), 'Visible page'],
    ]);
    assign('cost', [
      [offer.cost, 'JSON-LD'],
      [microPrice, 'Microdata'],
      [allowPriceFallback ? decimal(metadataPrice, true) : undefined, 'Page metadata'],
      [allowPriceFallback ? decimal(visiblePrice, false) : undefined, 'Visible page'],
    ]);
    assign('currency', [
      [offer.currency, 'JSON-LD'],
      [currency(microValue(micro, ['priceCurrency'], true)), 'Microdata'],
      [currency(attribute('meta[property="product:price:currency"], meta[property="og:price:currency"]')), 'Page metadata'],
      [currency(visiblePrice?.match(/\b[A-Z]{3}\b/u)?.[0] ?? (visiblePrice?.includes('€') ? 'EUR' : undefined)), 'Visible page'],
    ]);
    if (!product.cost && allowPriceFallback && (microPrice || metadataPrice || visiblePrice)) warnings.add('The supplier price could not be read as an exact decimal.');
    if (product.cost && !product.currency) warnings.add('The supplier currency could not be confirmed.');

    const imageCandidates: Array<{ value: unknown; alt?: string; method: Method; variant?: ProductVariant }> = [];
    const addStructuredImages = (value: unknown, variant?: ProductVariant) => {
      for (const item of list(value, 16)) {
        const entry = resolve(item);
        imageCandidates.push({
          value: entry?.contentUrl ?? entry?.url ?? item,
          alt: clean(entry?.caption ?? entry?.name, 200),
          method: 'JSON-LD',
          variant,
        });
      }
    };
    addStructuredImages(principal?.image);
    const microImage = microValue(micro, ['image']);
    if (microImage) imageCandidates.push({ value: microImage, method: 'Microdata' });
    for (const image of [...document.querySelectorAll('meta[property="og:image"], meta[property="og:image:secure_url"]')].slice(0, 12)) {
      imageCandidates.push({ value: image.getAttribute('content'), method: 'Page metadata' });
    }
    for (const image of [...section.querySelectorAll<HTMLImageElement>('.woocommerce-product-gallery img, img[data-product-image], img.product-image')].slice(0, 12)) {
      imageCandidates.push({ value: image.getAttribute('data-src') ?? (image.currentSrc || image.getAttribute('src')), alt: clean(image.alt, 200), method: 'Visible page' });
    }

    if (variants.length) {
      const declared = new Set(list(principal?.variesBy, 12).map(optionKey).filter((name): name is string => Boolean(name)));
      const variantOptions = variants.slice(0, 50).map((variant) => {
        const attributes = new Map<string, string>();
        for (const [property, name] of optionNames) {
          const original = Object.keys(variant).find((key) => key.toLowerCase() === property);
          const supplied = original ? variant[original] : undefined;
          const value = clean(record(supplied)?.name ?? supplied, 100);
          if (value) attributes.set(name, value);
        }
        for (const entry of list(variant.additionalProperty, 20).map(resolve)) {
          const name = optionKey(entry?.propertyID) ?? optionKey(entry?.name);
          const value = clean(entry?.value, 100);
          if (name && value) attributes.set(name, value);
        }
        for (const name of declared) {
          const key = Object.keys(variant).find((property) => optionKey(property) === name);
          const value = key && clean(variant[key], 100);
          if (value) attributes.set(name, value);
        }
        return attributes;
      });
      const first = variantOptions[0];
      const names = declared.size ? [...declared] : [...(first?.keys() ?? [])].filter((name) =>
        variantOptions.every((options) => options.has(name)) && (variants.length === 1 || new Set(variantOptions.map((options) => options.get(name))).size > 1),
      );
      const combinations = new Map<string, { variant: ProductVariant; images: unknown } | null>();
      for (const [index, attributes] of variantOptions.entries()) {
        if (!names.length || names.length > 8 || !names.every((name) => attributes.has(name))) continue;
        const options = Object.fromEntries(names.map((name) => [name, attributes.get(name) as string]));
        const signature = JSON.stringify(Object.values(options).map((value) => value.toLocaleLowerCase()));
        const variant = variants[index];
        if (!variant) continue;
        const sku = clean(variant.sku, 100);
        const barcode = readGtin(variant);
        const variantOffer = getOffer(variant);
        const result: ProductVariant = { options };
        if (sku !== undefined) result.sku = sku;
        if (barcode !== undefined) result.gtin = barcode;
        if (variantOffer.cost !== undefined) result.cost = variantOffer.cost;
        if (variantOffer.currency !== undefined) result.currency = variantOffer.currency;
        if (variantOffer.inStock !== undefined) result.inStock = variantOffer.inStock;
        if (result.cost && !result.currency) warnings.add('At least one variation has a price without a confirmed currency.');
        const previous = combinations.get(signature);
        if (previous === null) continue;
        if (!previous) {
          combinations.set(signature, { variant: result, images: variant.image });
        } else if ((['sku', 'gtin', 'cost', 'currency', 'inStock'] as const).some((field) => previous.variant[field] !== result[field])) {
          combinations.set(signature, null);
          warnings.add('Conflicting data was found for a variation combination. The combination was omitted.');
        }
      }
      const accepted = [...combinations.values()].flatMap((entry) => {
        if (!entry) return [];
        addStructuredImages(entry.images, entry.variant);
        return [entry.variant];
      });
      if (accepted.length) {
        product.variants = accepted;
        provenance.variants = 'JSON-LD';
      }
      if (accepted.length < variants.length) warnings.add('Some supplier variations were incomplete, duplicated, or above the capture limit. Review explicit combinations before importing.');
    } else if (grouped) {
      warnings.add('The supplier describes a product group without explicit variations.');
    }

    const images = new Map<string, ProductImage>();
    for (const { value, alt, method, variant } of imageCandidates) {
      if (typeof value !== 'string' || value.startsWith('#')) continue;
      const address = safeUrl(value);
      if (!address) continue;
      if ([...address.searchParams.keys()].some((key) => /(?:^x-amz-|^x-goog-|^sig$|^jwt$|hmac|token|sign|key|auth|credential|secret|expire|policy|session)/iu.test(key))) {
        warnings.add('An image URL that appeared to require a credential was omitted.');
        continue;
      }
      address.search = '';
      address.hash = '';
      if (address.href.length > 2048 || address.port) continue;
      if (!images.has(address.href) && images.size >= 8) {
        warnings.add('Only the first eight product images were captured.');
        continue;
      }
      if (variant) variant.imageUrl ??= address.href;
      if (images.has(address.href)) continue;
      images.set(address.href, { url: address.href, ...(alt ? { alt } : {}), authorized: false });
      provenance.images ??= method;
    }
    if (images.size) product.images = [...images.values()];

    return { product, warnings: [...warnings], provenance, settled: Boolean(principal && product.images?.length && (product.cost || product.variants?.length)) };
  }

  let captured = snapshot();
  if (!captured.settled) {
    captured = await new Promise<Snapshot>((resolve) => {
      let debounce: ReturnType<typeof setTimeout> | undefined;
      const observer = new MutationObserver(() => {
        clearTimeout(debounce);
        debounce = setTimeout(() => {
          if (location.href !== page.href) return finish();
          captured = snapshot();
          if (captured.settled) finish();
        }, 180);
      });
      const timeout = setTimeout(() => {
        if (debounce && location.href === page.href) captured = snapshot();
        finish();
      }, 1200);
      function finish(): void {
        observer.disconnect();
        clearTimeout(debounce);
        clearTimeout(timeout);
        resolve(captured);
      }
      observer.observe(document.documentElement, {
        subtree: true, childList: true, characterData: true,
        attributes: true, attributeFilter: ['src', 'srcset', 'data-src', 'content', 'href', 'lang'],
      });
    });
  }
  if (location.href !== page.href) return invalidPage();
  return { product: captured.product, warnings: captured.warnings, provenance: captured.provenance };
}
