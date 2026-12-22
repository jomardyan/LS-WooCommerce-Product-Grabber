export interface ProductImage {
  url: string;
  alt?: string;
  authorized: boolean;
}

export interface ProductVariant {
  options: Record<string, string>;
  sku?: string;
  gtin?: string;
  cost?: string;
  currency?: string;
  inStock?: boolean;
}

export interface Product {
  schemaVersion: 1;
  sourceUrl: string;
  title: string;
  description?: string;
  sku?: string;
  gtin?: string;
  cost?: string;
  currency?: string;
  images?: ProductImage[];
  variants?: ProductVariant[];
  capturedAt?: string;
}

export interface Connection {
  schemaVersion: 1;
  storeName: string;
  currency: string;
  maxBatch: number;
}

export interface PreviewRequest {
  items: Product[];
  margin: string;
}

export interface PreviewItem {
  index: number;
  status: "ready" | "duplicate" | "invalid";
  price?: string;
  currency?: string;
  duplicateId?: number;
  errors?: string[];
  warnings?: string[];
  variants?: Array<{ price?: string }>;
}

export interface Preview {
  items: PreviewItem[];
  pricingContext?: string;
}

export interface JobRequest extends PreviewRequest {
  requestId: string;
  pricingContext?: string;
}

export interface JobItem {
  index: number;
  status: "queued" | "running" | "created" | "duplicate" | "failed" | "cancelled";
  productId?: number;
  editUrl?: string;
  errors?: string[];
  warnings?: string[];
}

export interface Job {
  id: string;
  status: "queued" | "running" | "completed" | "partially_completed" | "failed" | "cancelled";
  items: JobItem[];
}
