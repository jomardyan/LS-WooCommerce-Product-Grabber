# Implementation plan

## Architecture decisions

- The Chrome side panel captures the rendered supplier page after a user action and a host-specific permission grant. Packaged extraction code runs in the isolated world. The extension service worker sends versioned requests only to the connected merchant store. [Chrome Extensions guidance](https://github.com/GoogleChrome/modern-web-guidance/tree/main/skills/chrome-extensions)
- WooCommerce owns draft creation, decimal pricing, duplicate decisions, and job execution. The browser sends supplier identifiers as strings and displays store-calculated prices. The plugin uses WooCommerce CRUD and Action Scheduler. [WooCommerce CRUD](https://developer.woocommerce.com/docs/best-practices/data-management/crud-objects/) · [Action Scheduler](https://actionscheduler.org/)
- The extension and plugin ship separately. The [v1 contract](contracts/v1.schema.json) defines the exchange shape. Runtime validation also covers store settings, GTIN check digits, and the availability of variation combinations.
- The first bulk workflow uses individually reviewed captures. Supplier URLs come from pages the merchant chose to open.

## Requirements and verification

| Requirement | Implementation | Verification |
| --- | --- | --- |
| Capture titles, descriptions, prices, SKUs and GTINs | Structured product data and semantic page fields with an editable review | Isolated Chromium extraction fixtures and side-panel workflow with Chrome APIs stubbed |
| Import explicit variations | Per-variation options, source identifiers, price and availability; local WooCommerce attributes | Product-group fixture and disposable WooCommerce variable draft test |
| Import authorized images | Per-image approval and store-side host policy; local WooCommerce media attachments | Unauthorized, unapproved, and eligible image handling checks |
| Calculate selling prices | Authoritative target gross margin applied at preview and import | Decimal and REST preview/import equality checks |
| Detect existing and repeated products | Store-side identity checks and persisted import requests | Duplicate, replay and conflicting-request checks |
| Create draft products in bulk | Browser queue to WooCommerce background job with per-item results | Batch REST test and fixture capture submitted through the compiled extension worker to a disposable store |
| Validate distribution | Pinned build dependencies and package checks | CI builds, manifest asset validation and independent ZIPs |

## Follow-up milestones

- Supplier profiles, feed/API capture, and pasted URL lists with supplier-specific pacing.
- Merchant SKU entry, catalog taxonomy mapping, and explicit updates to existing products.
- Store-managed pricing profiles with tax and currency conversion settings, additional costs, markup, and configurable rounding.
- Job history administration, failed-item repair workflows, retention policy automation, and confirmed rollback.
- Broader compatibility, accessibility and performance testing, Polish translations, and Chrome Web Store submission assets.
