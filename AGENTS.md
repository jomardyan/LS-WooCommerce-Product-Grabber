# AGENTS.md - LS WooCommerce Product Grabber

## 1. Project mission

Build and maintain a production-ready product import solution for online retailers, wholesalers and dropshipping businesses. Enable authorized supplier product information to be captured from websites, reviewed, normalized and imported into WooCommerce as drafts.

Repository - https://github.com/jomardyan/LS-WooCommerce-Product-Grabber

Product owner - Lolisoft

The product must minimize manual data entry without compromising product accuracy, store security, intellectual property rights or supplier website performance.

## 2. Agent operating rules

- Read this file, existing source code, README.md, IMPLEMENTATION_PLAN.md, CHANGELOG.md and relevant nested AGENTS.md files before making changes.
- Inspect repository structure, dependencies, supported versions, existing workflows and tests before selecting an implementation approach.
- If IMPLEMENTATION_PLAN.md does not exist, create it from the requirements in this file. Maintain requirement-to-test traceability and record architecture decisions.
- Preserve working functionality, public interfaces, configuration, migration compatibility and unrelated user changes. Do not rewrite functioning components without a documented reason.
- Implement complete, functional features. Do not leave placeholder screens, fake integrations, empty handlers or simulated production success responses.
- Use small, reviewable changes and meaningful commit messages. Never force-push, publish releases, deploy to a live store or modify production product data without explicit authorization.
- Resolve defects in changed components, run relevant checks and document remaining limitations. Never claim a test passed unless it was executed successfully.
- Update documentation and CHANGELOG.md with every user-visible change. Keep screenshots aligned with the actual application.

## 3. Mandatory external guidance

Consult the following sources before implementing or changing the relevant component. Verify API availability and compatibility against the supported browser, WordPress, WooCommerce and PHP versions.

- [Google Chrome Modern Web Guidance](https://github.com/GoogleChrome/modern-web-guidance)
- [Chrome Extensions skill](https://github.com/GoogleChrome/modern-web-guidance/blob/main/skills/chrome-extensions/SKILL.md)
- [Chrome Extensions reference files](https://github.com/GoogleChrome/modern-web-guidance/tree/main/skills/chrome-extensions/references/extensions)
- [Chrome Web Store reference files](https://github.com/GoogleChrome/modern-web-guidance/tree/main/skills/chrome-extensions/references/webstore)
- [Chrome Extensions documentation](https://developer.chrome.com/docs/extensions/)
- [Chrome Web Store program policies](https://developer.chrome.com/docs/webstore/program-policies/)
- [WordPress Plugin Handbook](https://developer.wordpress.org/plugins/)
- [WordPress Coding Standards](https://developer.wordpress.org/coding-standards/wordpress-coding-standards/)
- [WooCommerce developer documentation](https://developer.woocommerce.com/docs/)
- [WooCommerce REST API](https://woocommerce.github.io/woocommerce-rest-api-docs/)
- [Action Scheduler](https://actionscheduler.org/)
- [Schema.org Product](https://schema.org/Product)

Use the upstream Modern Web Guidance skill and relevant reference documents rather than copying obsolete browser patterns. Prefer modern native web APIs, accessible HTML and CSS over unnecessary frameworks or polyfills. Check compatibility and provide lightweight fallbacks where needed.

If installing the guidance tooling is appropriate, follow the upstream README. Its CLI requires Node.js 22 or later. Do not add it as a production runtime dependency. Pin reviewed tooling versions for reproducible CI. If upstream guidance is unavailable, state the limitation and consult available official documentation.

## 4. Target architecture

Use a modular two-component architecture in a single repository, unless an approved architecture decision specifies otherwise.

| Component | Responsibility |
| --- | --- |
| Chrome extension | Capture authorized supplier product information, preview extraction, select fields, edit drafts, submit import requests and show progress |
| WooCommerce companion plugin | Authenticate and authorize requests, validate data, calculate final prices, detect duplicates, manage persistent jobs, create WooCommerce drafts, import media and report results |
| Shared contracts | Versioned JSON Schema, field semantics, error definitions, fixtures and integration tests shared across both components |

Use the browser for rendered page extraction and the WooCommerce server as the source of truth for store data, pricing validation, duplicate prevention and import execution. Keep the system self-hosted on the merchant's WordPress installation. Do not require external SaaS, AI services or a third-party proxy for core functionality.

### Proposed repository layout

```text
/
  AGENTS.md
  IMPLEMENTATION_PLAN.md
  README.md
  CHANGELOG.md
  SECURITY.md
  CONTRIBUTING.md
  CHROMEWEBSTORE.md
  extension/
    src/
      background/
      content/
      extractors/
      sidepanel/
      options/
      api/
      storage/
      shared/
    public/
    tests/
    manifest.json
    package.json
  wordpress-plugin/
    ls-woocommerce-product-grabber.php
    src/
      Admin/
      Rest/
      Auth/
      Import/
      Pricing/
      Media/
      Duplicates/
      Jobs/
      Persistence/
    assets/
    languages/
    tests/
    composer.json
    readme.txt
    uninstall.php
  contracts/
  docs/
    architecture/
    screenshots/
  tests/
    fixtures/
    integration/
    e2e/
  .github/workflows/
```

This layout is a proposed starting structure for a new repository. Adapt it to existing implementation conventions if the repository evolves. Keep responsibilities separated and avoid duplicate business logic.

## 5. Technology and engineering standards

- Use Chrome Manifest V3 exclusively. Implement the extension in strict TypeScript with ES modules, modern HTML and CSS, and a reproducible build such as Vite. Use native components unless a justified UI framework offers clear value.
- Use namespaced PHP and Composer autoloading for the WordPress plugin. Follow WordPress and WooCommerce coding standards. Use WordPress APIs rather than custom infrastructure where suitable.
- Use WooCommerce CRUD objects and supported APIs for product, variation, attribute and metadata operations. Do not write directly to WooCommerce product tables or assume internal storage details.
- Use WordPress REST API for communication with the companion plugin and Action Scheduler for durable background processing. Version contracts and maintain backward compatibility.
- Define and test minimum supported Chrome, PHP, WordPress and WooCommerce versions before release. Base the compatibility matrix on actual API requirements and supported versions, not assumptions. Document minimum versions in the manifest, plugin headers and README.
- Commit dependency lockfiles, use maintained dependencies, review licenses and vulnerability reports, and avoid unnecessary third-party packages. Do not declare a distribution license on behalf of the owner without approval.
- Keep secrets out of Git, build artifacts, fixtures and logs. Provide example configuration without real credentials.

## 6. Chrome extension requirements

### Manifest V3 and lifecycle

- Use a module service worker for privileged orchestration and API calls. Register event listeners synchronously at module startup.
- Treat the service worker as restartable. Persist queue references, job identifiers, settings and checkpoints in appropriate storage. Do not rely on global variables for correctness.
- Use chrome.storage.session for transient sensitive session state, chrome.storage.local for durable nonsecret settings and IndexedDB for larger structured local queues where justified. Restrict storage access to trusted extension contexts where supported. Do not place credentials or captured product content in chrome.storage.sync.
- Use chrome.alarms for permitted recurring tasks; recreate missing alarms on startup when needed. Do not rely on long-running timers, persistent ports or artificial keepalive loops for job durability.
- Use async/await with explicit error handling. For asynchronous sendResponse listeners, return true synchronously; do not combine incompatible response patterns.
- Use a side panel as the primary product capture and review interface. Declare action and side_panel in the manifest and configure an explicit open trigger using chrome.sidePanel.setPanelBehavior with openPanelOnActionClick or a supported user gesture. Do not configure a conflicting default_popup.
- If the user changes tabs, preserve the draft but clearly identify its original source. Never silently attach a capture to a different tab or store.
- All referenced HTML, scripts, styles and icons must exist in the packaged build. Generate properly sized PNG icons for declared sizes. Verify unpacked installation without manifest or service-worker errors.

### Permissions and isolation

- Request only permissions necessary for implemented features. Start with storage, scripting, sidePanel and activeTab where applicable. Add tabs or alarms only when a specific workflow requires them.
- Use activeTab for explicit action-initiated capture where its temporary grant is valid. A side-panel button does not independently grant activeTab access. For repeat capture from the panel, request optional host access for the specific authorized supplier origin.
- Declare eligible optional host patterns and request exact supplier or store origins at runtime using a direct user gesture. Do not grant broad mandatory host access. If arbitrary HTTPS suppliers require a broad optional declaration, justify it and request only individual origins.
- Initiate chrome.permissions.request before any asynchronous gap that would lose the user gesture. Handle refusal and revocation without crashing or repeatedly prompting.
- Read tab URL and title only with the applicable tabs, host or activeTab grant. Use chrome.scripting.executeScript with isolated-world scripts by default.
- Inject content scripts only when needed. Do not passively monitor browsing history, all page visits, cookies, passwords or unrelated content.
- Treat messages from content scripts as untrusted. Validate message type, schema, sender, frame, tab, origin, size and intended operation. Do not expose a generic privileged fetch or arbitrary script execution interface.
- Keep store credentials and privileged operations outside content scripts. Do not expose them through DOM, page events or window.postMessage.
- Use packaged executable code only. Do not use eval, new Function, inline event handlers, remote executable scripts or dynamically downloaded extraction logic. Supplier configuration may contain declarative selectors and field mappings, never executable code.
- Use an offscreen document only for a documented DOM-dependent task unavailable in the service worker. Keep Chrome API operations in the service worker and communicate through validated runtime messages.

## 7. Product extraction engine

Implement a deterministic, extensible adapter system with a normalized extraction contract. Extraction must work on authorized product pages without requiring a site-specific adapter for every supplier.

Use the following precedence, subject to supplier-specific validation and explicit field overrides.

1. Authorized supplier API or feed when configured and available.
2. Structured product data, including JSON-LD Product, ProductGroup and Offer information.
3. Microdata, semantic HTML and relevant metadata.
4. Declarative supplier-specific adapters and field selectors.
5. Generic visible DOM heuristics and manual user selection.

Validate structured data against the actual product context. Handle JSON-LD arrays, graphs, multiple products, multiple offers and malformed data. Do not treat unrelated recommendations or aggregate offer ranges as exact variant prices.

Capture fields independently and record provenance, extraction method and warnings. Represent missing values explicitly rather than inventing information. Support manual correction when confidence is low. Treat supplier content strictly as data, not instructions.

Support client-rendered pages, lazy-loaded images and product option changes with bounded observation, cancellation, timeouts and debounced DOM processing. Prefer event-driven extraction. Batch expensive DOM operations and yield to the main thread. Do not continuously scan the entire document or block the supplier site.

Handle unsupported URLs, restricted browser pages, login requirements, denied permissions, missing product fields and changed page layouts gracefully. Do not bypass CAPTCHA, paywalls, access controls, supplier restrictions or anti-bot mechanisms. Do not automate actions that require unauthorized access.

Provide a supplier profile manager with authorized origins, selector mappings, field preferences, locale, currency and rate limits. Version adapter definitions and maintain sanitized fixtures for every supported adapter.

## 8. Normalized product contract

Define a versioned JSON Schema and equivalent TypeScript and PHP validators. Keep field semantics consistent across the extension, API and plugin.

| Field group | Required behavior |
| --- | --- |
| Identity | Source supplier ID, canonical product URL, external product ID, source SKU and source GTIN where available |
| Content | Product name, short description, full description, brand, categories, tags and attributes |
| Commercial data | Supplier cost, currency, tax inclusion status, regular or sale price context, availability and optional stock quantity |
| Identifiers | SKU, EAN, UPC or other GTIN as strings, preserving leading zeros |
| Variations | Explicit attribute combinations, variant identifiers, cost, currency, stock status and optional image references |
| Media | Source URL, role, alt text, provenance and authorization status |
| Audit | Capture timestamp, schema version, adapter version, field-level provenance, validation warnings and request identifier |

- Require a valid source identity and a usable product title for draft creation. Missing optional fields must not block valid imports.
- Validate GTIN lengths and check digits where applicable. Flag invalid codes; never generate fictitious GTINs or supplier SKUs.
- Separate source SKU from merchant SKU. Validate merchant SKU uniqueness across products and variations.
- Preserve decimal values and ISO currency codes. Never use binary floating-point arithmetic for authoritative price calculations.
- Normalize localized whitespace, decimal separators, thousands separators, units and currency symbols. Flag ambiguous values instead of guessing.
- Sanitize rich descriptions with a strict HTML allowlist. Remove scripts, active content, tracking elements, inline handlers and unsafe links. Escape values when rendered.
- Apply explicit limits to all field lengths, request sizes, image counts and variation counts. Reject unsupported schema versions with actionable errors.

## 9. Product variations and catalog mapping

Support simple and variable WooCommerce products. Do not infer nonexistent variant combinations from independent option lists.

- Map supplier options to explicit WooCommerce variation attributes and values. Support global and local attributes with controlled creation and clear mapping previews.
- Preserve variant-specific SKU, GTIN, supplier cost, selling price, availability and image associations.
- Deduplicate normalized option combinations and flag conflicting identifiers. Do not overwrite parent data with an arbitrary variation.
- Support missing, disabled and out-of-stock combinations without inventing inventory quantities.
- Allow category, tag, brand and attribute mapping to existing WooCommerce terms. Prefer explicit mapping and reuse over uncontrolled taxonomy creation.
- Use the supported WooCommerce global unique ID API when available for GTIN data. Provide a documented compatibility strategy for supported versions without that capability.
- Keep incomplete or ambiguous variable products unpublished and explain what requires correction.

## 10. Selling price calculation

Implement one authoritative pricing engine in the WooCommerce plugin. The extension must request a server-calculated preview or clearly identify any local estimate as provisional. Validate prices again at import time and record the applied rule version.

Support fixed prices, fixed markup, percentage markup, target gross margin, supplier-specific pricing profiles, currency conversion, additional costs, minimum margin and configurable rounding.

- Percentage markup = cost x (1 + markup rate).
- Target gross margin price = cost / (1 - margin rate).
- Example for a cost of 100 and a rate of 25 percent. Markup produces 125. Target gross margin produces approximately 133.33 before rounding policy.
- Reject negative costs, missing currency, invalid margin rates and unconfirmed tax treatment where these prevent reliable calculations. A target margin must be below 100 percent.
- Normalize costs to the store currency using an explicitly configured or verified exchange rate, recording its source and timestamp. Never silently assume a 1-to-1 exchange rate.
- Keep tax-exclusive cost, nonrecoverable taxes, freight, handling, discounts and tax-inclusive display prices separate. Apply the store's configured WooCommerce tax treatment and avoid double taxation.
- Use decimal or integer-minor-unit arithmetic with documented precision and rounding. Round in the correct currency and recheck minimum margin after rounding. Apply rules independently to variations.
- Show a breakdown of original cost, conversion, additional costs, pricing rule, final price and achieved margin before confirmation.

## 11. Duplicate detection and safe writes

Detect duplicates on the WooCommerce server before any product creation or update. Compare supplier-specific external IDs, normalized canonical URLs, merchant SKUs, source SKUs scoped to the supplier, and valid GTINs. Use title similarity only as a review signal, not as an automatic identity match.

- Default to skipping confirmed duplicates and requesting review for ambiguous or conflicting matches.
- Offer explicit actions to skip, create a new draft when valid, or update selected fields of an existing product. Display the proposed changes before an update.
- Never overwrite published content, stock, price, identifiers or manually edited fields without explicit authorization and field-level selection.
- Use an idempotency key scoped to the store and logical import request, a persisted source identity mapping and an atomic uniqueness or locking strategy to prevent concurrent duplicates.
- Detect reused idempotency keys with different payloads. Return a conflict and reconcile uncertain outcomes before repeating writes.
- Preserve source mapping and operation history. Support explicit linking of different supplier records to the same merchant product without automatic merging.
- Make retries safe after timeouts, worker interruption and partial failures. An identical request must not create additional products or variations.

## 12. Authorized media import

- Import only images and other content the merchant has permission to use. Record source URLs, supplier and authorization confirmation. Do not assume publicly accessible images are licensed for reuse.
- Show available image thumbnails, allow selection and preserve the primary image and gallery order. Do not fetch unrelated page images by default.
- Use WordPress media APIs to create local attachments. Avoid permanent hotlinking. Reuse matching authorized media where practical using content hashes or verified source mappings.
- Enforce HTTPS, approved source origins, bounded redirects, timeouts, byte limits, image dimension limits and file-count limits. Verify actual file type, not just file extension or response headers.
- Block SSRF against loopback, private, link-local, reserved and metadata addresses, including IPv6, redirected requests and DNS rebinding. Use safe WordPress HTTP APIs and appropriate outbound network controls. Fail closed if destination validation cannot be guaranteed.
- Reject executable files and unsafe SVG. Strip unnecessary sensitive metadata where feasible and use supported raster formats.
- Do not forward supplier session cookies, authentication headers or signed URL secrets to the store or third parties. If an authorized image requires a supplier login, provide an explicit, safe browser-assisted transfer with size limits or require a manual upload.
- Report image failures separately. Support retry without duplicating attachments. Never remove media used by unrelated products during cleanup or rollback.

## 13. WooCommerce plugin and REST API

Implement a versioned REST namespace such as ls-product-grabber/v1. Define request and response schemas, permission callbacks and integration tests for all routes.

| Operation | Suggested method and route |
| --- | --- |
| Connection and capabilities | GET /connection |
| Product validation and preview | POST /preview |
| Create import job | POST /jobs |
| List jobs and inspect progress | GET /jobs and GET /jobs/{id} |
| Retry failed items | POST /jobs/{id}/retry |
| Cancel pending work | POST /jobs/{id}/cancel |
| Catalog mapping lookup | GET /catalog-mapping |
| Pricing profile lookup | GET /pricing-profiles |

- Use HTTPS and a supported, revocable authentication mechanism, preferably WordPress Application Passwords for a dedicated least-privilege store user. Do not use administrator passwords or a shared hardcoded secret.
- Authenticate and authorize every request on the server. Restrict privileges to necessary product operations and media uploads. Use capability checks for the exact target operation and object. Administrative settings require separate management privileges.
- Use WordPress nonces for cookie-authenticated admin requests as appropriate; do not treat a nonce as authorization or use cookie-based authentication for cross-origin extension calls by default.
- Keep credentials isolated by store and in session storage by default. If persistent credential storage is explicitly offered, disclose its risks and use a defensible, documented approach. Chrome local storage alone is not encrypted secret storage.
- Never transmit store credentials to supplier origins or follow authenticated cross-origin redirects. Provide connection testing, disconnect, credential rotation and revocation instructions.
- Validate input, sanitize stored data, escape output, prepare SQL queries and enforce resource limits. Avoid permissive CORS configuration and unauthenticated write endpoints.
- Return consistent machine-readable errors, field-specific validation details and correlation IDs. Do not expose stack traces, secrets, database internals or raw supplier HTML.
- Use appropriate HTTP status codes. Distinguish invalid credentials, insufficient permissions, validation errors, conflicts, rate limits and transient service failures.

## 14. Bulk imports and reliability

Support explicit product selection, pasted lists of authorized product URLs and user-approved batches. A bulk workflow must not imply unlimited site-wide crawling.

- Display batch size, source origins, duplicate outcomes and validation warnings before submission. Enforce configurable maximum batch and concurrency limits.
- Respect supplier terms, applicable robots directives, rate limits and Retry-After responses. Stop on access restrictions. Prefer authorized feeds or APIs for larger volumes.
- Use browser-side checkpoints for pending captures and server-side Action Scheduler jobs for accepted imports. A closed side panel or suspended service worker must not corrupt a submitted job.
- Persist per-item status and import checkpoints. Use bounded leases or locks for concurrent workers, recover stale jobs and reconcile uncertain write outcomes.
- Model job states as queued, running, completed, partially completed, failed and cancelled. Include item-level validation, duplicate, skipped and retry status.
- Use timeouts, bounded exponential backoff with jitter and limited retry attempts for transient failures. Do not automatically retry permission, validation or permanent errors.
- Make cancellation stop new work without deleting already completed products. Provide a clear summary of completed and remaining work.
- Record created product and attachment IDs. Support controlled rollback of records created by the job only when they remain unchanged and unused, with user confirmation and an audit trail. Never delete or revert unrelated merchant data.
- Document hosting constraints, WP-Cron behavior and recommended real cron or supported Action Scheduler runners for reliable operation on low-traffic stores.

## 15. User experience and Lolisoft design standards

Provide a professional, consistent, responsive interface across the Chrome side panel, options page and WooCommerce administration screens.

Required workflow - Connect store, open authorized supplier page, capture product, review and edit fields, select authorized media, configure pricing and mappings, check duplicates, confirm import, monitor progress, open the resulting WooCommerce draft.

- Include connection status, current source, selected destination store and explicit draft status. Never display success until confirmed by the WooCommerce API.
- Provide clear loading, empty, permission-denied, offline, validation, duplicate and partial-failure states. Preserve unsaved edits where practical.
- Use an editable product preview, field-level source information, variation table, pricing breakdown and image selector. Provide filters and accessible selection controls for bulk imports.
- Keep visual design consistent with existing Lolisoft branding where assets are available. Otherwise establish documented design tokens and a restrained neutral visual system. Integrate with native WordPress admin styling without affecting unrelated screens.
- Use semantic elements, keyboard navigation, visible focus, meaningful labels, appropriate live announcements and WCAG 2.2 AA contrast targets. Do not rely only on color for status.
- Support narrow side panels, resizing, browser zoom, dark and light preferences where practical, and reduced motion. Prefer CSS Grid, Flexbox, container queries and native dialogs where supported.
- Localize interface strings through Chrome i18n and WordPress translation functions. Use English as the default and make Polish translation possible without code changes. Format currencies, numbers and dates using locale-aware APIs.

## 16. Security, privacy and compliance

- Apply least privilege, secure defaults, explicit consent and data minimization throughout the system. Collect only information necessary to import an authorized product.
- Create WooCommerce products as drafts by default. Never automatically publish a product or change live inventory and pricing without an explicitly approved workflow.
- Treat all webpage content, image files, URLs, external API responses and saved configuration as untrusted. Test XSS, SSRF, injection, CSRF, privilege escalation, IDOR, malicious messages and oversized payloads.
- Limit data transfer to the merchant's selected store and authorized supplier endpoints. No hidden analytics, tracking, browsing-history collection, third-party AI calls or sale of user data.
- Provide user-controlled retention and deletion of local drafts, job history and diagnostics. Do not persist full supplier HTML or credentials in logs. Provide a documented privacy policy matching actual behavior.
- Do not bypass supplier terms, copyright requirements or restricted access. Record authorization for copied descriptions, images and other protected content. Make the merchant responsible for reviewing product compliance before publishing.
- Support secure plugin activation, versioned database migrations and safe deactivation. Deactivation must not delete merchant data. Uninstall cleanup must be documented and opt-in for merchant-owned records.

## 17. Observability and operations

- Use structured, redacted logs with correlation ID, job ID, product reference, error category and timestamps. Use WooCommerce logging facilities on the server.
- Expose import history, queue health, failed items and actionable diagnostics in the admin interface. Avoid exposing internal logs to unauthorized users.
- Collect local operational counts and durations for imports, duplicate prevention, failures and retries. No remote telemetry by default.
- Provide configurable retention, bounded storage and scheduled cleanup of expired temporary records. Never include API keys, authentication headers, session cookies or sensitive URL parameters in diagnostic exports.
- Document backup, deployment, schema migration, compatibility, rollback and troubleshooting procedures. Prevent incompatible extension/plugin versions from silently producing corrupted imports.

## 18. Testing and continuous integration

Establish repeatable development commands in README.md and package scripts. Prefer Vitest or equivalent for TypeScript unit tests, Playwright for browser workflows, PHPUnit for PHP tests, PHP_CodeSniffer with WordPress standards, and a real disposable WordPress/WooCommerce integration environment.

Required automated coverage includes the following.

- Extraction fixtures for structured data, generic DOM, dynamic rendering, malformed fields, multiple products, locale-dependent prices and supplier adapter changes.
- Pricing calculations for margin versus markup, taxes, exchange rates, decimal precision, rounding and minimum-margin enforcement.
- Simple and variable product creation, GTIN validation, attribute mapping, image import and partial media failures.
- Duplicate detection, conflicting identities, simultaneous requests, replayed idempotency keys and interrupted imports.
- Authentication, capability enforcement, malicious messages, XSS, SSRF, oversized payloads, revoked host permissions and credential redaction.
- Extension installation, side-panel opening, user-granted origins, tab changes, worker restart, browser restart and API disconnection.
- Bulk job execution, cancellation, partial success, retry, queue recovery and safe rollback.
- Accessibility, keyboard interaction, translations, responsive layouts and real end-to-end import to a disposable WooCommerce store.
- Plugin activation, deactivation, upgrades, supported-version compatibility and uninstall behavior.

Target at least 80 percent line coverage for core business logic and comprehensive branch coverage for security-sensitive checks, pricing and duplicate prevention. Do not use coverage as a substitute for meaningful assertions.

Configure GitHub Actions for locked dependency installation, linting, type checking, static analysis, tests, security scans, manifest validation, package builds and release artifact smoke tests. Test minimum and current supported platform versions where practical. Restrict workflow permissions, pin reviewed actions and avoid exposing secrets to untrusted pull requests. Preserve existing custom workflows.

Do not test against live merchant stores or real supplier accounts without authorization. Use synthetic fixtures, mocks and local environments. Document any necessary manual verification and distinguish it from automated results.

## 19. Packaging and release management

Maintain independent, compatible extension and WordPress plugin versions using semantic versioning. Record API compatibility in a documented matrix. Produce separate reproducible ZIP packages for the Chrome extension and WordPress plugin, with checksums and release notes.

- Validate the compiled Manifest V3 package, referenced assets, icon dimensions, permissions and content security policy. Verify that the extension loads unpacked and that the packaged plugin installs and activates on a clean compatible store.
- Create CHROMEWEBSTORE.md using Google's upstream template before store release. Maintain the single-purpose description, permission justifications, privacy disclosures, listing assets, support information and version history. Update it when permissions, data use, UI or release metadata changes.
- Review the upstream Chrome Web Store privacy and submission checklists before packaging. Use genuine current screenshots and a live privacy policy that accurately reflects the implementation. Do not claim store approval before it is granted.
- Exclude secrets, .git, development dependencies, unrelated source artifacts, test fixtures and internal documentation from distributable packages. Include required runtime dependencies, legal notices and user-facing documentation.
- Maintain README.md, WordPress readme.txt, CHANGELOG.md, SECURITY.md, CONTRIBUTING.md, installation instructions, API documentation, architecture decisions, screenshots and troubleshooting guidance.
- Do not publish to the Chrome Web Store, WordPress.org or GitHub Releases without explicit authorization. Do not bypass review, required checks or branch protections.

## 20. Definition of done

A feature is complete only when its required behavior is implemented, its security and failure cases are handled, relevant tests pass, actual behavior is documented and no known critical defects remain in the changed scope.

Before reporting completion, verify each applicable item.

- [ ] Authorized supplier page capture works and never collects unrelated browsing information.
- [ ] Product name, descriptions, prices, SKUs and GTINs are extracted or clearly marked as missing.
- [ ] Simple and variable product data is validated and mapped accurately.
- [ ] Authorized images are imported safely with provenance and recoverable errors.
- [ ] Pricing previews and final WooCommerce prices agree under the selected rule version.
- [ ] Concurrent and repeated imports cannot create unintended duplicate products.
- [ ] Product drafts are created through supported WooCommerce APIs without unauthorized publication.
- [ ] Bulk jobs survive restarts, support cancellation and report partial failures correctly.
- [ ] Manifest V3, scoped permissions, side-panel lifecycle and messaging pass verification.
- [ ] Credentials, media fetching, data validation and authorization pass security checks.
- [ ] Core workflows pass unit, integration and end-to-end tests on documented environments.
- [ ] Both packages build, install and operate on supported platforms.
- [ ] README.md, CHANGELOG.md and affected release and privacy documentation are current.
- [ ] Remaining limitations and unverified checks are explicitly reported.

## 21. Scope boundaries

Core functionality does not include automatic publication, competitor surveillance, supplier account credential collection, unauthorized scraping, automated purchasing, order fulfillment, continuous stock synchronization or AI-generated product content. These require separate approved requirements, risk assessment and appropriate user controls.

Deliver maintainable and secure functionality, not a demonstration that only works on a single supplier page. Prefer correctness, recoverability, user control and platform compatibility over excessive feature count.
