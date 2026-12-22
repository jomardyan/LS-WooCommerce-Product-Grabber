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
const merchantSku = find<HTMLInputElement>('merchant-sku');
const availability = find<HTMLSelectElement>('product-stock');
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
  private dirty = false;
  private imageChecks: HTMLInputElement[] = [];
  private imageLabels: HTMLLabelElement[] = [];
  private variants: Array<() => ProductVariant | undefined> = [];

  constructor(
    private readonly saved: (draft: Draft) => void,
    private readonly report: (message: string, error?: boolean) => void,
  ) {
    form.addEventListener('input', () => { this.dirty = true; });
    find('close-editor').addEventListener('click', () => {
      if (this.canReplace()) this.close();
    });
    find('show-images').addEventListener('click', () => this.showImages());
    description.addEventListener('input', () => this.updateDescriptionConsent());
    form.addEventListener('submit', event => {
      event.preventDefault();
      void this.save();
    });
  }

  private canReplace(): boolean {
    return !this.dirty || window.confirm(t('Discard your unsaved edits?'));
  }

  open(draft: Draft): void {
    if (this.draft?.id === draft.id && this.draft.revision === draft.revision) {
      find('editor-heading').focus();
      return;
    }
    if (!this.canReplace()) return;
    this.dirty = false;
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
    merchantSku.value = product.merchantSku ?? '';
    availability.value = product.inStock === undefined ? '' : product.inStock ? 'in' : 'out';
    find('stock-field').hidden = !!product.variants?.length;
    gtin.value = product.gtin ?? '';
    cost.value = product.cost ?? '';
    currency.value = product.currency ?? '';
    this.updateDescriptionConsent();
    this.renderProvenance(draft);
    this.renderImages(product);
    this.renderVariants(product.variants ?? []);
    find('capture-card').hidden = true;
    editor.hidden = false;
    find('editor-heading').focus();
  }

  close(): void {
    this.dirty = false;
    this.draft = undefined;
    editor.hidden = true;
    find('capture-card').hidden = false;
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
    find('image-feedback').hidden = true;
    for (const [index, image] of images.entries()) {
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
      const row = element('div', { className: 'media-row' });
      row.dataset.index = String(index);
      row.append(label);
      const up = element('button', { text: t('Move up'), className: 'plain' });
      up.type = 'button';
      up.setAttribute('aria-label', t('Move up $1', image.alt || sourceLabel(image.url)));
      up.addEventListener('click', () => {
        const previous = row.previousElementSibling;
        if (previous) {
          this.dirty = true;
          imageList.insertBefore(row, previous);
          if (row.previousElementSibling) up.focus();
          else checkbox.focus();
        }
      });
      row.append(up);
      imageList.append(row);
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
    const feedback = find('image-feedback');
    const reportUnavailable = () => {
      if (product !== this.draft?.product) return;
      feedback.textContent = t('Some thumbnails are unavailable. Review their image addresses before selecting them.');
      feedback.hidden = false;
    };
    for (const [index, image] of (product.images ?? []).entries()) {
      const label = this.imageLabels[index];
      const url = httpsUrl(image.url);
      if (!label || url.search || url.hash || url.origin !== source) {
        reportUnavailable();
        continue;
      }
      const thumb = element('img');
      thumb.alt = '';
      thumb.loading = 'lazy';
      thumb.crossOrigin = 'anonymous';
      thumb.referrerPolicy = 'no-referrer';
      thumb.addEventListener('error', () => {
        thumb.remove();
        reportUnavailable();
      }, { once: true });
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
    for (const [index, variant] of variants.entries()) {
      const section = element('section', { className: 'row-card stack' });
      const summary = Object.entries(variant.options).map(([name, value]) => `${name} · ${value}`).join(', ');
      section.append(element('h3', { text: summary }));
      const include = element('input');
      include.type = 'checkbox';
      include.checked = !this.draft?.excludedVariants?.includes(index);
      const select = element('label', { className: 'check' });
      select.append(include, element('span', { text: t('Include this variation') }));
      section.append(select);

      const fields = element('div', { className: 'field-grid' });
      const variantSku = field(t('Supplier SKU'), variant.sku, 100);
      const storeSku = field(t('WooCommerce SKU'), variant.merchantSku, 100);
      const variantGtin = field(t('EAN / GTIN'), variant.gtin, 14, 'numeric');
      const variantCost = field(t('Supplier cost'), variant.cost, 12, 'decimal');
      const variantCurrency = field(t('Currency code'), variant.currency, 3);
      for (const input of [variantSku, storeSku, variantGtin, variantCost, variantCurrency]) {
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
      const photo = element('select');
      const images = this.draft?.product.images ?? [];
      if (images.length) {
        photo.add(new Option(t('Use main image'), ''));
        for (const image of images) {
          photo.add(new Option(image.alt || sourceLabel(image.url), image.url));
        }
        photo.value = variant.imageUrl ?? '';
        const wrapper = element('label');
        wrapper.append(element('span', { text: t('Variation image') }), photo);
        section.append(wrapper, element('p', {
          text: t('Select the same image under Product images to authorize it.'),
          className: 'small muted',
        }));
      }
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
          ...(storeSku.value.trim() ? { merchantSku: storeSku.value.trim() } : {}),
          ...(photo.value ? { imageUrl: photo.value } : {}),
          ...(identifier ? { gtin: identifier } : {}),
          ...readPrice(variantCost, variantCurrency),
          ...(availability.value ? { inStock: availability.value === 'in' } : {}),
        };
      });
    }
  }

  private async save(): Promise<void> {
    const draft = this.draft;
    if (!draft || submit.disabled) {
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
      const reviewed = this.variants.map(read => read());
      const excludedVariants = reviewed.flatMap((variant, index) => variant ? [] : [index]);
      const variants = reviewed.filter(variant => variant !== undefined);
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
        ...(merchantSku.value.trim() ? { merchantSku: merchantSku.value.trim() } : {}),
        ...(!variants.length && availability.value ? { inStock: availability.value === 'in' } : {}),
        ...(identifier ? { gtin: identifier } : {}),
        ...readPrice(cost, currency),
        ...(variants.length ? { variants: reviewed.map((entry, index) => entry ?? draft.product.variants![index]!) } : {}),
      };
      if (draft.product.images) {
        const images = draft.product.images;
        product.images = [...imageList.querySelectorAll<HTMLElement>('.media-row')].map(row => {
          const index = Number(row.dataset.index);
          return { ...images[index]!, authorized: this.imageChecks[index]?.checked === true };
        });
      }
      const storeCodes = [product, ...variants].flatMap(item => item.merchantSku?.toLowerCase() ?? []);
      if (new Set(storeCodes).size !== storeCodes.length) {
        throw new Error(t('Give each product and variation a distinct WooCommerce SKU.'));
      }
      const next: Draft = {
        ...draft,
        product,
        excludedVariants,
        reviewed: true,
        descriptionAllowed: descriptionConsent.checked,
        revision: crypto.randomUUID(),
        savedAt: new Date().toISOString(),
      };
      await saveDraft(next, draft.revision);
      this.close();
      this.saved(next);
    } catch (error) {
      this.report(messageOf(error), true);
    } finally {
      submit.disabled = false;
    }
  }
}
