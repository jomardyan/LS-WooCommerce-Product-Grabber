import type { Product, ProductVariant } from '../../../contracts/v1.js';
import { element, find, messageOf, t } from '../shared/locale.js';
import { saveDraft, type Draft } from '../shared/local.js';
import { optionSignature, validCost, validGtin } from '../shared/product.js';
import { httpsUrl, sourceLabel } from '../shared/urls.js';

const editor = find('editor');
const form = find<HTMLFormElement>('product-form');
const title = find<HTMLInputElement>('product-title');
const description = find<HTMLTextAreaElement>('product-description');
const descriptionConsent = find<HTMLInputElement>('description-consent');
const sku = find<HTMLInputElement>('product-sku');
const gtin = find<HTMLInputElement>('product-gtin');
const cost = find<HTMLInputElement>('product-cost');
const currency = find<HTMLInputElement>('product-currency');
const imageList = find('image-list');
const variantList = find('variant-list');
const submit = form.querySelector<HTMLButtonElement>('[type="submit"]')!;

function field(label: string, value: string | undefined, length: number, inputMode?: string): HTMLInputElement {
  const wrapper = element('label');
  const input = element('input');
  input.value = value ?? '';
  input.maxLength = length;
  if (inputMode) {
    input.inputMode = inputMode;
  }
  wrapper.append(element('span', { text: label }), input);
  return input;
}

function readIdentifier(input: HTMLInputElement): string | undefined {
  const value = input.value.trim();
  if (value && !validGtin(value)) {
    input.focus();
    throw new Error(t('Use a valid EAN or GTIN check digit, or leave the field blank.'));
  }
  return value || undefined;
}

function readPrice(price: HTMLInputElement, code: HTMLInputElement): { cost?: string; currency?: string } {
  const amount = price.value.trim();
  const iso = code.value.trim().toUpperCase();
  if (amount && !validCost(amount)) {
    price.focus();
    throw new Error(t('Enter a nonnegative decimal cost using a period and up to four decimal places.'));
  }
  if (amount && !iso || iso && !/^[A-Z]{3}$/.test(iso)) {
    code.focus();
    throw new Error(t('Enter a three-letter currency code for each cost.'));
  }
  return { ...(amount ? { cost: amount } : {}), ...(iso ? { currency: iso } : {}) };
}

export class DraftEditor {
  private draft: Draft | undefined;
  private imageChecks: HTMLInputElement[] = [];
  private imageLabels: HTMLLabelElement[] = [];
  private variants: Array<() => ProductVariant | undefined> = [];

  constructor(
    private readonly saved: (draft: Draft) => void,
    private readonly report: (message: string, error?: boolean) => void,
  ) {
    find('close-editor').addEventListener('click', () => this.close());
    find('show-images').addEventListener('click', () => this.showImages());
    description.addEventListener('input', () => this.updateDescriptionConsent());
    form.addEventListener('submit', event => {
      event.preventDefault();
      void this.save();
    });
  }

  open(draft: Draft): void {
    this.draft = draft;
    const product = draft.product;
    find('editing-source').textContent = sourceLabel(product.sourceUrl);
    const warnings = find('capture-warnings');
    warnings.replaceChildren(...draft.warnings.map(text => element('li', { text })));
    warnings.hidden = draft.warnings.length === 0;
    title.value = product.title;
    description.value = product.description ?? '';
    descriptionConsent.checked = draft.descriptionAllowed;
    sku.value = product.sku ?? '';
    gtin.value = product.gtin ?? '';
    cost.value = product.cost ?? '';
    currency.value = product.currency ?? '';
    this.updateDescriptionConsent();
    this.renderProvenance(draft);
    this.renderImages(product);
    this.renderVariants(product.variants ?? []);
    editor.hidden = false;
    find('editor-heading').focus();
  }

  close(): void {
    this.draft = undefined;
    editor.hidden = true;
    find('capture-heading').focus();
  }

  private renderProvenance(draft: Draft): void {
    form.querySelectorAll('.field-source').forEach(node => node.remove());
    const inputs = { title, description, sku, gtin, cost, currency };
    for (const [fieldName, input] of Object.entries(inputs)) {
      const method = draft.provenance?.[fieldName];
      if (method) {
        input.after(element('span', { className: 'small muted field-source', text: t('Captured from $1', method) }));
      }
    }
  }

  private updateDescriptionConsent(): void {
    find('description-consent-row').hidden = !description.value.trim();
    if (!description.value.trim()) {
      descriptionConsent.checked = false;
    }
  }

  private renderImages(product: Product): void {
    const images = product.images ?? [];
    this.imageChecks = [];
    this.imageLabels = [];
    imageList.replaceChildren();
    find('image-count').textContent = String(images.length);
    find('media-section').hidden = images.length === 0;
    find('show-images').hidden = images.length === 0;
    for (const image of images) {
      const label = element('label', { className: 'check media-item' });
      const checkbox = element('input');
      checkbox.type = 'checkbox';
      checkbox.checked = image.authorized;
      const caption = element('span');
      if (image.alt) {
        caption.append(element('strong', { text: image.alt }));
      }
      caption.append(element('span', { text: sourceLabel(image.url), className: 'small muted image-source' }));
      label.append(checkbox, caption);
      imageList.append(label);
      this.imageChecks.push(checkbox);
      this.imageLabels.push(label);
    }
  }

  private showImages(): void {
    const product = this.draft?.product;
    if (!product) {
      return;
    }
    const source = httpsUrl(product.sourceUrl).origin;
    for (const [index, image] of (product.images ?? []).entries()) {
      const label = this.imageLabels[index];
      const url = httpsUrl(image.url);
      if (!label || url.search || url.hash || url.origin !== source) {
        continue;
      }
      const thumb = element('img');
      thumb.alt = '';
      thumb.loading = 'lazy';
      thumb.crossOrigin = 'anonymous';
      thumb.referrerPolicy = 'no-referrer';
      thumb.addEventListener('error', () => thumb.remove(), { once: true });
      thumb.src = url.href;
      label.insertBefore(thumb, label.lastChild);
    }
    find('show-images').hidden = true;
  }

  private renderVariants(variants: ProductVariant[]): void {
    this.variants = [];
    variantList.replaceChildren();
    find('variant-count').textContent = String(variants.length);
    find('variants-section').hidden = variants.length === 0;
    for (const variant of variants) {
      const section = element('section', { className: 'row-card stack' });
      const summary = Object.entries(variant.options).map(([name, value]) => `${name} · ${value}`).join(', ');
      section.append(element('h3', { text: summary }));
      const include = element('input');
      include.type = 'checkbox';
      include.checked = true;
      const select = element('label', { className: 'check' });
      select.append(include, element('span', { text: t('Include this variation') }));
      section.append(select);

      const fields = element('div', { className: 'field-grid' });
      const variantSku = field(t('Supplier SKU'), variant.sku, 100);
      const variantGtin = field(t('EAN / GTIN'), variant.gtin, 14, 'numeric');
      const variantCost = field(t('Supplier cost'), variant.cost, 12, 'decimal');
      const variantCurrency = field(t('Currency code'), variant.currency, 3);
      for (const input of [variantSku, variantGtin, variantCost, variantCurrency]) {
        fields.append(input.parentElement!);
      }
      const availability = element('select');
      for (const [value, text] of [['', 'Unknown'], ['in', 'In stock'], ['out', 'Out of stock']] as const) {
        const option = element('option', { text: t(text) });
        option.value = value;
        availability.append(option);
      }
      availability.value = variant.inStock === undefined ? '' : variant.inStock ? 'in' : 'out';
      const stock = element('label');
      stock.append(element('span', { text: t('Availability') }), availability);
      section.append(fields, stock);
      variantList.append(section);
      this.variants.push(() => {
        if (!include.checked) {
          return undefined;
        }
        const identifier = readIdentifier(variantGtin);
        const code = variantSku.value.trim();
        return {
          options: variant.options,
          ...(code ? { sku: code } : {}),
          ...(identifier ? { gtin: identifier } : {}),
          ...readPrice(variantCost, variantCurrency),
          ...(availability.value ? { inStock: availability.value === 'in' } : {}),
        };
      });
    }
  }

  private async save(): Promise<void> {
    const draft = this.draft;
    if (!draft) {
      return;
    }
    submit.disabled = true;
    try {
      const name = title.value.trim();
      if (!name) {
        title.focus();
        throw new Error(t('Enter a product name.'));
      }
      const identifier = readIdentifier(gtin);
      const variants = this.variants.flatMap(read => read() ?? []);
      if (this.variants.length > 0 && !variants.length) {
        throw new Error(t('Include at least one variation for this variable product.'));
      }
      if (new Set(variants.map(optionSignature)).size !== variants.length) {
        throw new Error(t('Select only one variation for each option combination.'));
      }
      const product: Product = {
        schemaVersion: 1,
        sourceUrl: draft.product.sourceUrl,
        title: name,
        ...(draft.product.capturedAt ? { capturedAt: draft.product.capturedAt } : {}),
        ...(description.value.trim() ? { description: description.value.trim() } : {}),
        ...(sku.value.trim() ? { sku: sku.value.trim() } : {}),
        ...(identifier ? { gtin: identifier } : {}),
        ...readPrice(cost, currency),
        ...(draft.product.images ? {
          images: draft.product.images.map((image, index) => ({
            ...image,
            authorized: this.imageChecks[index]?.checked === true,
          })),
        } : {}),
        ...(variants.length ? { variants } : {}),
      };
      const next: Draft = {
        ...draft,
        product,
        reviewed: true,
        descriptionAllowed: descriptionConsent.checked,
        revision: crypto.randomUUID(),
        savedAt: new Date().toISOString(),
      };
      await saveDraft(next);
      this.close();
      this.saved(next);
    } catch (error) {
      this.report(messageOf(error), true);
    } finally {
      submit.disabled = false;
    }
  }
}
