# CRM on Workers

Use this directory for the original CRM interface. The parent directory contains the legacy shell and shared storage.

The build takes the Overview, Companies, Contacts Deals and General settings pages from apps/app. It keeps the shared components, styles, navigation, quick switcher and record sheets. It replaces server prefetch with browser queries. Cloudflare Access supplies the header identity. The sign-out action opens the Access logout route.

The JavaScript module verifies Access and invokes a Rust WebAssembly module for the supported tRPC procedures. The shared Workspace Durable Object validates and stores each write. The preview configuration creates a separate namespace. It has no production route. Bind FILES to a separate private R2 bucket for preview uploads.

## Build and test

Install the root dependencies and generate the database client as specified in the repository setup guide. Install Node 24, Rust with the wasm32-unknown-unknown target, and wasm-bindgen-cli 0.2.131. Run these commands from deploy/workers on Linux.

```sh
npm ci
npm test
cd native
cargo test --locked
sh build.sh
node build-ui.mjs
node --test test.mjs
../node_modules/.bin/wrangler deploy --dry-run --config wrangler.example.jsonc
```

For a separate preview use a dedicated Access application and hostname. Configure the audience and issuer. Set CRM_USERS as a secret with the approved comma-separated email addresses. Each approved operator can access both workspaces. Keep run_worker_first enabled. Open /tascloud or /webfold.

## Features and limits

Use synthetic records in tests. Production must keep the existing WORKSPACES namespace, FILES bucket, Access bindings and secret allowlist. Compare the new version bindings before moving traffic. Keep the prior version for rollback. Do not deploy the legacy shell from the parent directory.

The record sheets support edits, private files, internal tasks and notes. The Agent tab offers local Rust checks and an optional [Telos and Codex review queue](agent/README.md). Only an operator can approve a task. No email delivery or waitlist import runs. General settings update the workspace name and website. CRM currency remains AUD. The active operator owns new records.

The dashboard uses UTC and the stored stage entry timestamp. Ordinary edits preserve this timestamp. SQLite records each new transition in the same transaction as the deal. For an existing deal, the first update preserves its last known stage and timestamp. Earlier transitions cannot be recovered from generic save events.

The Worker reads a workspace snapshot per batch. The CRM does not provide the upstream model catalogue, external research, custom field configuration or saved views. Test larger workloads before increasing the record limits.

## Separate deployments

Use one Worker per brand. Set CRM_BRAND to webfold or tascloud, CRM_HOST to the matching host, and ACCESS_AUD to its unique GitHub Access audience. Use separate static manifests, SQLite namespaces, and owner allowlists. Keep run_worker_first enabled and workers.dev disabled. R2 files retain brand-specific keys in the existing private bucket.

For the initial cutover, bind LEGACY on the new Tasmanian Cloud deployment to the previous Worker’s Workspace class. Set SNAPSHOT_AUD on the previous Worker to the new Tasmanian Cloud browser audience. Only an authenticated browser data request can import the old records. The destination commits all tables and its completion marker atomically. Pending reviews are excluded. Remove LEGACY and SNAPSHOT_AUD together after comparing records. Keep the original copy until separately approved for removal.

The optional read-only /mcp route requires a distinct MCP_AUD from a separate path-specific Access application. It provides workspace_counts, list_reviews and read_review. Linked reviews and proposals stay on the operator’s local bridge. Never enable anonymous fallback.

Run node --test native/split.test.mjs from deploy/workers after building the native bundle.

## Nexus sales desk

Open /sales in a single-brand deployment. It redirects to /{brand}/sales in the original Comp AI workspace. Set NEXUS_HOME to the private Nexus HTTPS origin, MAIL_DOMAIN to the operator's mail domain, SALES_ORG to the public GitHub organisation and BUGDROP_HOME to the separate protected reviewer. Bind BUGDROP to the review service. Its CRM_WEBFOLD_AUD and CRM_TASCLOUD_AUD must match the respective browser Access audiences. The service checks the existing reviewer allowlist. The Bugdrop tab lists pending metadata, inspects only the selected report and archives only after an explicit decision. The archive response must match the current report, revision and disposition. Failed or unknown responses do not confirm archive. The Bugdrop tab stays available when the separate sales data service fails. MCP has no mailbox or report body tools.

Configure a daily Worker cron to refresh the GitHub index. Each run reads up to 30 recently pushed public projects and fetches open issues, PRs, Actions, commits and release totals for the most recent three. Pinned repos are browser preferences. The trend compares snapshots of a changing set. Sync manually at most once per 15 minutes. Metrics accepts an array of up to 90 daily records. The key is project and day. A later import updates supplied fields.

Inbox accepts a JSON array or an emails wrapper of inbound Agentic Inbox rows and the inbound data array of an existing Nexus mail log. Select only the current workspace. Agentic Inbox recipient must match MAIL_DOMAIN. Nexus log records may have no original recipient or body. In that case the operator must verify the selected source workspace. The view shows up to 150 latest messages. Subject-based routing offers a private reply template on sales enquiries. No SMTP, DNS changes, outbound API, auto-send or live mailbox sync is configured.

Work orders are internal review exports using the upstream WorkOrder constructor. The reference is brand-scoped. No Nexus request, execution or model action is triggered. File exports cannot prove Nexus ingestion. The Tasmanian Cloud browser-only /api/migration response reports counts verified in the copy transaction while the legacy binding is present.

### Sources

The WorkOrder module is compiled from webfold-ai/workorder-types revision cab2e52cab79bb036d557589c4e28fd853403e83 with a build-time digest check and its MIT license in workfold/LICENSE. The narrow module avoids unrelated native dependencies.

mailbox.js adapts the HTML-to-text helper and mailbox conventions of cloudflare/agentic-inbox revision 48039bb6785af34e592c2966f87cde2b255c4c80, Copyright 2026 Cloudflare, Inc., under AGENTIC-INBOX-LICENSE. The adapter uses JavaScript, plain text only and CRM-specific validation. Project snapshots and repository views are independent implementations informed by the features of worbee/metribay and dmaurelc/gitcontrol.

### Browser regression

The source-bound browser fixture mounts the actual sales client and styles with synthetic route responses. It is not a substitute for the full generated Next.js application or real Access review. Install Playwright Core 1.55.0 in a separate test directory and set PLAYWRIGHT_PACKAGE to its index.mjs and CHROMIUM_EXECUTABLE_PATH to a local Chromium executable. Run node sales-review.browser.mjs from this directory. The test covers an unavailable sales API with a working Bugdrop list, stale report inspection, cancel without write, conflict or malformed archive receipt, exact confirmed archive, and navigation while inspection is pending. It uses no external requests or records. The full protected Next asset test includes /{brand}/sales as a separate gate.
