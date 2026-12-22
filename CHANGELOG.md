# Changelog

## 0.2.0

- Added percentage markup alongside gross margin. The server verifies the selected rule, tax treatment, currency and precision again when importing.
- Separated WooCommerce SKUs from supplier identifiers and flag conflicting matches across products and variations.
- Improved sale price and availability capture. Preserved variation images, gallery order and excluded combinations when reopening a review.
- Added authorization records for approved descriptions, checks for variation photo permissions and feedback for unavailable thumbnails.
- Protected local captures from stale edits, accidental overwrites and simultaneous submission. Added a way back to the queue after an unconfirmed request.
- Scoped import actions to the connected account, restored recent import history, and limited retries to eligible failures. Store managers can inspect recent jobs from the plugin settings.
- Added illustrated setup and workflow documentation, extraction fixtures, queue regression tests and disposable WooCommerce integration tests.

## 0.1.0

- Added the Manifest V3 side panel for capturing supplier product pages and reviewing titles, descriptions, identifiers, costs, images, and explicit variations.
- Added a persistent browser queue, store-calculated price and duplicate previews, and batch submission with per-product progress and WooCommerce draft links.
- Added the WooCommerce companion plugin for authenticated draft imports, target gross margins, duplicate prevention, and local copies of eligible authorized images.
- Added the versioned import contract, build checks, and separate Chrome and WordPress packages.
