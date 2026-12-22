import type { Product, ProductVariant } from '../../../contracts/v1.js';

export function validGtin(value: string): boolean {
  if (!/[1-9]/.test(value) || !/^(?:\d{8}|\d{12,14})$/.test(value)) {
    return false;
  }
  const digits = [...value].reverse().map(Number);
  return digits.reduce((sum, digit, index) => sum + digit * (index % 2 ? 3 : 1), 0) % 10 === 0;
}

export function validCost(value: string): boolean {
  return /^(?:0|[1-9]\d{0,6})(?:\.\d{1,4})?$/.test(value);
}

export function validMargin(value: string): boolean {
  return /^(?:0|[1-9]\d?)(?:\.\d{1,2})?$/.test(value);
}

export function validMarkup(value: string): boolean {
  return /^(?:0|[1-9]\d{0,2})(?:\.\d{1,2})?$/.test(value);
}

export function optionSignature(variant: ProductVariant): string {
  return JSON.stringify(Object.entries(variant.options)
    .map(([name, value]) => [name.trim().toLowerCase(), value.trim().toLowerCase()])
    .sort(([a], [b]) => (a ?? '').localeCompare(b ?? '')));
}

export function importProduct(product: Product, descriptionAllowed: boolean, excludedVariants: number[] = []): Product {
  const { description, descriptionAuthorized: _consent, images, variants, ...retained } = product;
  const selected = images?.filter(image => image.authorized);
  const permitted = new Set(selected?.map(image => image.url));
  const variations = variants?.filter((_, index) => !excludedVariants.includes(index)).map(({ imageUrl, ...variant }) =>
    imageUrl && permitted.has(imageUrl) ? { ...variant, imageUrl } : variant,
  );
  return {
    ...retained,
    ...(descriptionAllowed && description ? { description, descriptionAuthorized: true } : {}),
    ...(selected ? { images: selected } : {}),
    ...(variations ? { variants: variations } : {}),
  };
}
