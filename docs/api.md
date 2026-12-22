# REST API v1

The companion plugin exposes `/wp-json/ls-product-grabber/v1`. Connect over HTTPS with a WordPress Application Password for a user allowed to edit products. Image import also requires permission to upload files. Use permalinks that expose the WordPress REST API.

| Method and route | Purpose |
| --- | --- |
| `GET /connection` | Read the store name, currency, schema version, and maximum batch size |
| `POST /preview` | Validate each product, check duplicates, and calculate prices for the submitted margin |
| `POST /jobs` | Accept an authorized batch of product drafts for background processing |
| `GET /jobs` | List recent jobs owned by the authenticated user |
| `GET /jobs/{id}` | Read the submitted job and its item results |
| `POST /jobs/{id}/cancel` | Cancel pending items in the job |
| `POST /jobs/{id}/retry` | Requeue eligible failed items |

The [JSON Schema](../contracts/v1.schema.json) defines the product and request shapes. The [TypeScript declarations](../contracts/v1.d.ts) describe the extension's exchange types.

Both write calls take an `items` array with 1 to 20 products and a decimal-string `margin` from `"0"` to `"99.99"`. Job creation also takes a UUID `requestId`. Reuse the same UUID and payload when recovering a submission whose response was lost. Generate a new UUID for a changed batch. The API reports a conflict when the same key is reused with changed content.

Include the preview response's `pricingContext` in the subsequent job request to bind the reviewed pricing to the store currency, rounding precision, tax setting, and rule version. If that context changes, the affected items need a new preview before they can create drafts.

Optional fields should be omitted when unknown. GTINs and supplier SKUs are strings to preserve leading zeroes. A product may have up to eight images and 50 variations. An image needs `authorized: true` to qualify for server download, along with store host approval and media upload permission. Variation options describe combinations the supplier actually offers.

The plugin validates import inputs against store settings and uses the store's currency precision for rounding. A priced item with a different currency requires the merchant to confirm and supply a store-currency cost. The server checks duplicates again at execution time to account for catalog changes since preview.
