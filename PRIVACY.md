# Privacy policy

LS WooCommerce Product Grabber uses product information from the supplier pages you choose to capture. Captured data can include a product page address, names and descriptions, images, identifiers, prices, and variations. The Chrome side panel reads the active tab address to identify the supplier host and asks for access before capturing page content.

The extension stores its queue, store address and import references in local Chrome storage. These include the WordPress account ID, product titles, job status, draft links and any unconfirmed requests needed for retry. It keeps WordPress credentials in session storage for the active Chrome session. The extension sends those credentials over HTTPS to the connected merchant store to authenticate requests. It sends reviewed product data to that same store when you request a preview or import.

The merchant's WordPress site stores accepted import jobs, results and created drafts. The store records reuse confirmations for descriptions and downloaded images. It can download selected images from approved supplier hosts to its media library. Chrome contacts the supplier when you ask to view available thumbnails. Your account can retrieve its 20 most recent imports. Users with WooCommerce management permission can inspect the 20 most recent store jobs.

The project includes no telemetry or advertising. Product and connection information is used to operate the supplier-to-store workflow. It is not sold or used for lending or creditworthiness decisions.

You can remove individual captures or use **Store settings → Clear local data** to remove browser captures, pending submissions and job references. Accepted store jobs continue. Disconnect in the extension and revoke the WordPress Application Password to end access. The store operator manages store records and media under its retention practices.

Contact the project through its [GitHub issue tracker](https://github.com/jomardyan/LS-WooCommerce-Product-Grabber/issues).
