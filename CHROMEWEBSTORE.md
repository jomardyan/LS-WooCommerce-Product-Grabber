# Chrome Web Store listing

Last updated on 2026-12-22.

## Store listing

**Name**

LS WooCommerce Product Grabber

**Short description**

Capture authorized supplier products, review details and prices, and send selected products to WooCommerce as drafts.

**Detailed description**

Import product information from authorized supplier websites into WooCommerce drafts.

Capture product names, descriptions, prices, SKUs, barcodes, images and available variants. Review and edit details before sharing them with your store. Assign WooCommerce SKUs, choose authorized photos, preview selling prices with gross margin or markup, and see which products are already in your catalog.

Install the companion plugin on your WooCommerce store and connect it in the extension. Open a supplier's product page and capture it from the side panel. Queue the products you want, preview the batch, and submit it. Follow the results and open the saved drafts in WooCommerce.

Product data is sent to the WooCommerce store you connect when you request a preview or import. The extension asks for host access as you use the workflow.

For help, see the [project repository](https://github.com/jomardyan/LS-WooCommerce-Product-Grabber).

**Category**

Productivity

**Single purpose**

Capture authorized supplier product information and import reviewed selections as WooCommerce drafts.

**Primary language**

English

## Graphics and assets

| Asset | Dimensions | Status |
| --- | --- | --- |
| Store icon | 128 × 128 PNG | Built as `icons/icon-128.png` |
| Listing screenshot | 1280 × 800 or 640 × 400 | Pending submission review |
| Small promotional tile | 440 × 280 | Optional |

The [README](README.md) shows the side panel using sample supplier data. Prepare the separate landscape listing screenshot with a synthetic supplier page alongside the panel before submission.

## Permissions justification

| Permission | Type | Justification |
| --- | --- | --- |
| `sidePanel` | Required | Opens the review, queue, and import workflow beside the supplier page |
| `scripting` | Required | Runs packaged code to read product details after the user captures a permitted page |
| `storage` | Required | Saves queued products, import references, and store settings, and holds credentials for the browser session |
| `tabs` | Required | Identifies the active supplier tab while the panel is in use so the extension can ask for access to that host |
| `https://*/*` | Optional host permissions | Accommodates arbitrary supplier and merchant hosts. The user grants access to individual HTTPS hosts when capturing products or connecting a store. |

## Privacy and data use

| Data | Use and destination |
| --- | --- |
| Authentication information | The username and Application Password authenticate requests to the user-selected merchant store |
| Website content and page addresses | Captured product information and supplier URLs are used for review and sent to the store during preview or import |
| Import activity | WordPress account IDs, product titles, job references and statuses support progress and recovery in the browser and store |
| Financial information | Catalog costs and prices are used for selling-price calculations. The workflow handles no payment details. |

The extension uses data for this workflow. It includes no advertising or analytics and does not sell data or use it for creditworthiness or lending.

[Privacy policy source](PRIVACY.md)

## Distribution and publisher

Publisher name in the project guidance is Lolisoft. Distribution visibility, regions, a monitored contact email, and a public privacy policy URL are pending publisher confirmation.

Support is available through the [project issue tracker](https://github.com/jomardyan/LS-WooCommerce-Product-Grabber/issues).

## Version history

| Version | Date | Changes | Status |
| --- | --- | --- | --- |
| 0.2.0 | 2026-12-22 | Markup, separate store SKUs, gallery order, variation photos and account-specific job recovery | Draft |
| 0.1.0 | 2026-12-22 | Supplier capture, review, price and duplicate previews, batch drafting, and job status | Draft |
