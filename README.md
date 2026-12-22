![LS WooCommerce Product Grabber](docs/images/product-grabber.png)

# LS WooCommerce Product Grabber

Capture a supplier product in Chrome, review its details and selling price, then create a WooCommerce draft. You can queue products from several suppliers and submit up to **20 reviewed products per import**. You decide when to publish in WooCommerce.

[Install](#install) · [Import products](#import-products) · [Pricing](#pricing) · [Troubleshooting](#troubleshooting) · [Build and test](#build-and-test)

| 1. Review the capture | 2. Check the price | 3. Open the drafts |
| --- | --- | --- |
| [![Captured desk lamp with supplier and store SKUs](docs/images/review.png)](docs/images/review.png) | [![WooCommerce preview of a $48 sale price on a $36 cost](docs/images/preview.png)](docs/images/preview.png) | [![Completed import jobs with links to the WooCommerce drafts](docs/images/jobs.png)](docs/images/jobs.png) |

*The screenshots use sample supplier pages and a local WooCommerce store.*

## Install

Download the **ls-product-grabber-packages** artifact from a [successful main build](https://github.com/jomardyan/LS-WooCommerce-Product-Grabber/actions/workflows/checks.yml?query=branch%3Amain) while signed in to GitHub, or [build both packages](#build-and-test). Extract the artifact to get two ZIPs and `SHA256SUMS.txt`.

1. **Install the plugin.** Upload the WordPress ZIP under **Plugins → Add New → Upload Plugin** and activate it. To import images, add each approved supplier or CDN hostname under **WooCommerce → Product Grabber**, one per line.
2. **Load the extension.** Extract the Chrome ZIP. In `chrome://extensions`, enable **Developer mode**, click **Load unpacked** and select the folder containing `manifest.json`. Pin the extension for easy access.
3. **Connect your store.** Create an Application Password in the WordPress profile of a dedicated product editor. Grant media upload access only if needed. Open **Store settings** in the extension and enter the final HTTPS site address, username and Application Password. Select **Test and connect**.
4. **Reconnect after a browser restart.** Chrome keeps credentials for the current session. To revoke access, remove the Application Password in WordPress. [Privacy and data retention](PRIVACY.md)

### Compatibility

| Component | Requirements |
| --- | --- |
| Chrome extension 0.2.0 | Chrome 116 or later with side panel support |
| Companion plugin 0.2.0 | WordPress 6.5+, WooCommerce 9.2+, PHP 8.2+ with mbstring, HTTPS REST routes, pretty permalinks and Action Scheduler |
| Automatic pricing | 64-bit PHP, 0–4 price decimals and WooCommerce prices entered exclusive of tax |
| Image import | PHP cURL, a WordPress image editor, upload permission and approved hosts reachable over public IPv4 |

Use both 0.2.0 packages for all features. The v1 API still accepts earlier margin requests. Before upgrading, back up your database and uploads, drain active jobs and test on staging. Upgrade the plugin first, reload the extension and reconnect. Version 0.2.0 uses the existing job tables. For rollback, finish pending jobs and restore the matching previous builds and backup if needed. Deactivation and uninstall preserve store records.

## Import products

1. Open a product page you are authorized to use. In **Capture**, confirm permission, choose **Capture current page** and grant access to that supplier host. The extension reads the rendered page, including structured product data when available.
2. Review the name, description, supplier SKU, EAN or GTIN, availability, cost and currency. Enter a separate **WooCommerce SKU** if desired. Supplier codes stay in source metadata. Check the description permission box only if you can reuse the text.
3. Select authorized images and use **Move up** to order them. The first successfully imported selection becomes the main image. For each variation, check its options, identifiers, cost and stock. Authorize its assigned photo under **Product images**. You can reselect excluded variations by reopening the review.
4. Choose **Save to queue**. Repeat for more products, then open **Queue**, select reviewed captures and choose a pricing rule. **Preview selected products** asks the store to check prices and duplicates.
5. Inspect the results and choose **Import**. The store skips matches by source URL, supplier-specific SKU, WooCommerce SKU or GTIN. Identifiers pointing to different products require correction. Existing products stay unchanged.
6. In **Jobs**, open the new drafts. Review descriptions, images, tax treatment, stock and prices in WooCommerce before publishing.

The queue holds up to 50 captures locally. A product can include up to eight images and 50 explicitly listed variations. Unknown availability defaults to out of stock. Site layouts vary, so review every capture. Bulk imports use reviewed pages, with no automated supplier crawling.

## Pricing

A **25% gross margin** and a **25% markup** give different results for the same lamp.

| Pricing rule | Calculation | Selling price on a $36 cost |
| --- | --- | ---: |
| Gross margin | $36 ÷ (1 − 0.25) | **$48.00** |
| Markup | $36 × (1 + 0.25) | **$45.00** |

The plugin computes prices using exact decimal amounts and rounds half up to store precision. Gross margin accepts 0–99.99% and markup accepts 0–999.99%. Supply tax-exclusive costs in the store currency. If a cost needs conversion or your store enters tax-inclusive prices, clear the cost and price the draft manually.

## Troubleshooting

| Symptom | What to do |
| --- | --- |
| Connection fails | Check the final HTTPS address, REST permalinks, plugin activation and product edit permission. Confirm the server forwards the Authorization header. |
| Submission unconfirmed | Check **Jobs → Refresh** and the store first. **Retry submission** reuses the original request ID. **Return to queue** releases the local capture for edits. An accepted server job continues. |
| Job stays queued | Check **WooCommerce → Status → Scheduled Actions** and the site's cron runner. Jobs continue after closing Chrome. Cancel pending items or retry recoverable failures from **Jobs**. |
| Local history is missing | Connect the same store account and select **Jobs → Refresh** to reload its latest 20 imports. Managers can also inspect recent jobs in **WooCommerce → Product Grabber**. |
| Image skipped | Check the approved hostname, upload permission and warning. Use direct HTTPS JPEG, PNG or WebP URLs without credentials, redirects or query parameters. The limit is 5 MB, 16 megapixels and 6,000 pixels per side. Upload other authorized images manually. |
| Preview changed or a product needs edits | Reopen the queued capture, correct the flagged fields and preview again. A new review is required if store pricing settings change. |

## Build and test

Use Node.js 22+, Python 3, PHP 8.2+ and Chromium or Google Chrome. Run these commands from the repository root.

```sh
npm ci --prefix extension
npm run typecheck --prefix extension
npm test --prefix extension
npm audit --prefix extension --audit-level=high
php tests/contracts.php
python3 scripts/package.py
(cd artifacts && sha256sum --check SHA256SUMS.txt)
```

Set `CHROMIUM_BIN` to select a browser for the extraction fixtures. The unpacked extension is in `extension/dist/`. The ZIPs and checksums are in `artifacts/`. See [Contributing](CONTRIBUTING.md) for the disposable WooCommerce integration tests.

[API contract](docs/api.md) · [Implementation plan](IMPLEMENTATION_PLAN.md) · [Changelog](CHANGELOG.md) · [Security](SECURITY.md) · [Chrome Web Store listing draft](CHROMEWEBSTORE.md)
