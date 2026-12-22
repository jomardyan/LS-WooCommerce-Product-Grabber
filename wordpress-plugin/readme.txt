=== LS WooCommerce Product Grabber ===
Tags: woocommerce, product import, drafts
Requires at least: 6.5
Requires PHP: 8.2
Stable tag: 0.2.0

Receive reviewed supplier products from the Chrome extension and create WooCommerce drafts.

== Installation ==

1. Enable PHP mbstring and install WooCommerce 9.2 or newer, then upload and activate this plugin.
2. Serve WordPress and its REST routes over HTTPS. Use pretty permalinks.
3. Create an Application Password for a dedicated store account with product creation access. Grant media upload access only if images are needed.
4. In WooCommerce > Product Grabber, add the exact supplier or CDN hosts allowed to serve reusable product images. Each image also requires authorization in the extension.
5. Connect the extension to the WordPress site URL and preview the products, prices, variations and duplicate checks before submitting an import.

== Pricing and variations ==

Confirm that supplier costs are tax-exclusive and in the store currency. At 25% gross margin a cost of 36 gives a selling price of 48. At 25% markup it gives 45. The plugin rounds half up to the configured WooCommerce precision. Pricing requires 64-bit PHP, zero to four store price decimals, and WooCommerce prices entered exclusive of tax. Clear the cost to create an unpriced draft.

Products and variations can have separate supplier and WooCommerce SKUs. Supplier SKUs remain source metadata. Valid GTINs populate the WooCommerce Global Unique ID field. Variations can reference an authorized image from the product gallery. Stock defaults to unavailable unless confirmed in stock.

== Import jobs ==

WooCommerce Action Scheduler processes up to 20 items per job. Review progress in the extension. The store skips matching source URLs, supplier-scoped source SKUs and GTINs. The plugin creates draft parent products and never publishes them. Keep WP-Cron or an Action Scheduler runner working on low-traffic stores. To run due import and recovery actions with WP-CLI, use wp action-scheduler run --hooks=ls_product_grabber_process_job,ls_product_grabber_recover_jobs.

The extension can cancel queued items and retry recoverable failed items. WooCommerce SKU matches are skipped. Conflicting identifiers require review. Managers can inspect the 20 latest store jobs under WooCommerce > Product Grabber. Completed drafts remain in the catalog. Review image warnings, then use the WooCommerce Media Library to resolve any missing images.

== Media ==

Approved image hosts must be reachable over direct HTTPS on a public IPv4 address. The plugin accepts JPEG, PNG and WebP files up to 5 MB and 16 megapixels and requires PHP cURL and a compatible WordPress image editor. Images must use URLs without query strings, credentials, redirects or explicit ports. Source URLs and authorization dates are kept with the imported attachments.

== Data retention ==

Deactivation and uninstall preserve the products, attachments, job records and plugin settings. Revoke the dedicated Application Password in the WordPress user profile to disconnect the extension. Remove jobs and settings only with a reviewed database maintenance procedure and backup.

== Changelog ==

= 0.2.0 =
* Added markup, separate WooCommerce SKUs, simple product availability and variation images.
* Added recent import history and retry eligibility. Improved duplicate checks and authorization records.

= 0.1.0 =
* Added Application Password authentication, server-calculated gross margin pricing and source duplicate checks.
* Added simple and variable product drafts, approved image transfers, and durable batch jobs.
