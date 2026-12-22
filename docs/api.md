# REST API v1

The companion plugin exposes `/wp-json/ls-product-grabber/v1`. Connect over HTTPS with a WordPress Application Password for a user allowed to create and edit products. Importing media also requires upload permission. Use pretty permalinks that expose the WordPress REST API. Send JSON bodies with `Content-Type: application/json`. The plugin limits requests to 1 MiB.

| Method and route | Purpose |
| --- | --- |
| `GET /connection` | Return store name, currency, schema version, maximum batch size, account ID and supported features |
| `POST /preview` | Validate items, check duplicates and calculate prices for one pricing rule |
| `POST /jobs` | Return the accepted job with HTTP 202 and schedule eligible items |
| `GET /jobs` | Return a `jobs` array with the authenticated user's 20 most recent jobs |
| `GET /jobs/{id}` | Read one owned job and its item results |
| `POST /jobs/{id}/cancel` | Cancel pending items and preserve completed drafts |
| `POST /jobs/{id}/retry` | Requeue eligible failures using the current Application Password |

## Preview and submit

The [JSON Schema](../contracts/v1.schema.json) defines the product and request shapes. The [TypeScript declarations](../contracts/v1.d.ts) describe the extension's exchange types. A sample preview request follows.

```json
{
  "margin": "25",
  "items": [{
    "schemaVersion": 1,
    "sourceUrl": "https://supplier.example/studio-lamp",
    "title": "Studio desk lamp",
    "sku": "LMP-8439",
    "merchantSku": "WH-8439",
    "cost": "36.00",
    "currency": "USD",
    "inStock": true
  }]
}
```

Send 1–20 products and exactly one decimal-string rate. A `margin` from `"0"` to `"99.99"` specifies target gross margin. A `markup` from `"0"` to `"999.99"` adds that percentage to cost. The example gives `"48.00"` in a tax-exclusive USD store with two price decimals. Using `"markup": "25"` gives `"45.00"`. Automatic pricing requires costs in the store currency. The store rounds half up and checks pricing again during execution.

Preview returns `items` indexed from zero with `ready`, `duplicate` or `invalid` status. Check prices, variation prices, warnings and errors. For job creation send the ready products, the same pricing rule and rate, the preview's `pricingContext`, and a new UUID `requestId`. The context binds the rule version, currency, precision and tax setting. Changed settings require another preview.

If a response is lost, resend the same UUID and payload under the same store account. The server returns the original job. A reused key with a changed payload yields HTTP 409. A new review requires a new key. Poll the returned job `id` for progress.

## Product fields

- Omit unknown optional fields. Supply supplier `sku`, store `merchantSku` and `gtin` as strings to preserve leading zeroes. The store checks GTIN digits and rejects conflicting product identities.
- Include `descriptionAuthorized: true` with approved description text. The extension omits unapproved descriptions. Explicitly denied descriptions are rejected. The plugin accepts legacy v1 submissions that omitted the flag.
- A product may have up to eight images and 50 variations. An image needs `authorized: true`, a direct HTTPS URL, store host approval and media upload permission. A variation's `imageUrl` must be in the authorized image list.
- Variation `options` describe actual combinations. Each variation may have its own SKUs, GTIN, price inputs and `inStock` flag. Unknown availability defaults to out of stock.

## Job responses and compatibility

Job responses include `id`, `createdAt`, `status` and `items`. Items include their original index, status and available title, notices and authorized draft links. For a failed item, `retryable: false` means it needs review. A missing or unowned job returns HTTP 404 with `ls_grabber_not_found`. The plugin returns 401 for missing authentication, 403 for insufficient permission and 503 when prerequisites are unavailable.

Version 0.2.0 adds `accountId` and `features` to the connection response. Check for `markup`, `merchantSku`, `variantImages` and `availability` before using those additions. Earlier v1 margin submissions and stored pricing snapshots remain supported.
