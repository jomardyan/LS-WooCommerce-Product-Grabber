export interface ProductImage {
  url: string;
  alt?: string;
  authorized: boolean;
}

export interface ProductVariant {
  options: Record<string, string>;
  sku?: string;
  merchantSku?: string;
  imageUrl?: string;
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
  descriptionAuthorized?: boolean;
  sku?: string;
  merchantSku?: string;
  inStock?: boolean;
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
  accountId?: number;
  currency: string;
  maxBatch: number;
  features?: string[];
}

export type PreviewRequest = { items: Product[] } & (
  | { margin: string; markup?: never }
  | { markup: string; margin?: never }
);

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

export type JobRequest = PreviewRequest & {
  requestId: string;
  pricingContext?: string;
};

export interface JobItem {
  index: number;
  title?: string;
  status: "queued" | "running" | "created" | "duplicate" | "failed" | "cancelled";
  productId?: number;
  editUrl?: string;
  retryable?: boolean;
  errors?: string[];
  warnings?: string[];
}

export interface Job {
  id: string;
  createdAt?: string;
  status: "queued" | "running" | "completed" | "partially_completed" | "failed" | "cancelled";
  items: JobItem[];
}
