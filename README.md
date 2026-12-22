# LS WooCommerce Product Grabber

Capture product information from authorized supplier websites, review it in Chrome, and send selected products to WooCommerce as drafts. The workflow is designed for online retailers, wholesalers, and dropshipping businesses.

## Install

1. Install the WordPress ZIP under **Plugins → Add New → Upload Plugin**, then activate it on a WooCommerce store served over HTTPS. If importing images, have a store administrator approve the supplier or CDN hosts under **WooCommerce → Product Grabber**.
2. Extract the Chrome ZIP. In `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select the extracted directory containing `manifest.json`.
3. Create a WordPress Application Password under the store user's profile. Use a user with product editing permission and add media upload permission if the user will import images.
4. Open the extension and connect it with the store's HTTPS URL, WordPress username, and Application Password. Reconnect after restarting Chrome. To revoke access, remove that Application Password in the WordPress profile.

The extension targets Chrome 116 or later. The plugin targets WordPress 6.5 or later, PHP 8.2 or later, and WooCommerce 9.2 or later. Stores need working WordPress REST routes and WooCommerce Action Scheduler.

## Import

1. Open a supplier product page you are authorized to use. Open the extension side panel, grant access to that supplier host, and capture the page.
2. Review the title, description, source SKU and GTIN, supplier cost, and any detected variations. Grant permission only for images you have rights to reuse. Missing optional fields can be left blank.
3. Add the capture to the queue. Repeat for other products, select up to 20 queued products, and enter a target gross margin.
4. Preview the batch on the connected store. For a cost of 100 at a 25% margin, the selling price is about 133.33 in a two-decimal currency. Inspect duplicate and validation messages before submitting.
5. Follow the job and open created drafts from the results. Review the draft, tax treatment, and product details in WooCommerce before publishing.

Automatic pricing uses tax-exclusive costs in the store currency. If WooCommerce is configured to enter prices inclusive of tax, clear the captured costs and set prices manually on the drafts. Duplicate matches are skipped. Supplier SKUs remain source identifiers. Only explicit variation combinations are imported.

Image downloads require HTTPS, an approved public image host, and an eligible JPEG, PNG, or WebP file. Use a manual WooCommerce media upload for images requiring supplier authentication, URL signatures, or unsupported formats.

Submitted jobs run through WooCommerce Action Scheduler even after the panel closes. On low-traffic stores, configure a reliable WordPress cron runner. See **WooCommerce → Status → Scheduled Actions** if a job stays queued.

## Build and check

From the repository root with Node.js 22+ and Python 3 installed:

```sh
npm ci --prefix extension
npm run typecheck --prefix extension
npm test --prefix extension
php tests/contracts.php
python3 scripts/package.py
```

The Chrome build is in `extension/dist/`. The two ZIPs and their checksums are written to `artifacts/`. The extraction fixtures use Chromium when available. Set `CHROMIUM_BIN` to use a specific executable. The WordPress plugin can also be installed from the `wordpress-plugin/` directory during development.

- [REST API and data contract](docs/api.md)
- [Privacy policy](PRIVACY.md)
- [Implementation plan and follow-up scope](IMPLEMENTATION_PLAN.md)
- [Changelog](CHANGELOG.md)
- [Chrome Web Store listing draft](CHROMEWEBSTORE.md)
