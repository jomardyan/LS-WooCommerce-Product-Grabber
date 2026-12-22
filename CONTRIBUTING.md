# Contributing

Start with [the project guidance](AGENTS.md) and [the implementation plan](IMPLEMENTATION_PLAN.md). Reproduce the issue with a synthetic supplier page or disposable store. Keep real supplier data, credentials and merchant URLs out of fixtures and reports. Report security issues [privately](SECURITY.md).

Run the [build and test commands](README.md#build-and-test). Chromium must be available to execute the isolated extraction fixtures. Use a test profile to check the unpacked extension, optional host permission prompts, side panel, settings and queue across a browser restart. Update the shared v1 contract, tests and affected documentation when fields change.

## Unpacked extension check

After building the extension, run these commands from the `extension/` directory on a machine that permits unpacked development extensions. The pinned development dependency installs Chrome for Testing for this check.

```sh
npx --no-install playwright-core install chromium --no-shell
npm run test:unpacked
```

The test opens a disposable Chrome profile, contacts the actual extension worker, reviews a local sample product, changes image order and variation selection, and checks storage after a reload. Supplier and store grants still need an interactive check.

## Disposable WooCommerce tests

Use a fresh local WordPress installation with WooCommerce, Action Scheduler, a store currency configured for tax-exclusive prices and a user who can create products and upload files. Set `WP_ENVIRONMENT_TYPE` to `local` in that test installation. Mount `wordpress-plugin/` as `wp-content/plugins/ls-woocommerce-product-grabber/` and activate it. Integration tests are excluded from the distribution ZIP.

From the WordPress root, replace `test-importer` with the disposable user's login.

```sh
wp eval-file wp-content/plugins/ls-woocommerce-product-grabber/tests/jobs-integration.php --user=test-importer
wp eval-file wp-content/plugins/ls-woocommerce-product-grabber/tests/media-integration.php --user=test-importer
```

The jobs test uses in-process REST requests with a simulated HTTPS request context. It creates and revokes temporary Application Passwords, checks preview, cancellation, retry and request replay, then deletes its fixtures. For the media test, enable GD and cURL. The test substitutes DNS and transfer responses with a synthetic PNG while using WordPress image processing, WooCommerce products and real media attachments. It temporarily changes the approved host setting and restores it on exit.

Also check a real HTTPS connection on the local test store. Verify separate SKU fields, price previews, access revocation, unconfirmed submission recovery and links to saved drafts. Review package contents and verify the checksums before sharing builds.
