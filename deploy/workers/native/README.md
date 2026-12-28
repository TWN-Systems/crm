# CRM Workers preview

Use this directory for isolated tests. The existing Worker entry point stays in service.

The build takes the Overview, Companies, Contacts and Deals pages from apps/app. It keeps the shared components, styles, navigation, quick switcher and record sheets. It replaces server prefetch with browser queries. Cloudflare Access supplies the header identity. The sign-out action opens the Access logout route.

The JavaScript module verifies Access and invokes a Rust WebAssembly module for the supported tRPC procedures. The shared Workspace Durable Object validates and stores each write. The preview configuration creates a separate namespace. It has no production route or R2 binding.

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

## Limits

Use synthetic records. The API supports creation, lists, lookups and detail reads for the three record types. It supports AUD only. The creator owns new records. Updates, deletion, attachments, agent actions, custom fields, saved views and settings need additional adapters. The four routes do not cover every navigation link. Unsupported mutations return an error. The preview sends no email and imports no leads.

The dashboard uses UTC dates. It uses the last record update as the stage date. Historical metrics need a stage history before production use. The Worker reads a workspace snapshot per batch. Test larger workloads before rollout.
