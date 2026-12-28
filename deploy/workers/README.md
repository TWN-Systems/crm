> Use [native](native/README.md) for the original CRM pages and Rust adapter. The instructions below build the legacy shell. Deploying that shell replaces the original interface.

# Workers CRM

This deployment runs a small shared CRM on Cloudflare Workers. It uses the repository's React controls, deal stages and activity types. The build renders the shell with the shared UI package. A browser module handles editing. The Worker validates Access tokens and sends requests to one SQLite Durable Object per brand.

The existing Next.js, NestJS, agent and PostgreSQL deployments remain separate. This edition has no mailbox, enrichment, agent dispatch, CRM sync, marketing automation, waitlist import, or external API-key login. It does not run the upstream PostgreSQL migrations.

## Build and test

Use Node 24 and the Bun version from the root manifest. From the repository root run the following commands. Prisma generates the enum module at install time. The build URL is a placeholder for generation only.

```sh
DATABASE_URL=postgresql://build:build@localhost:5432/crm bun install --frozen-lockfile
cd deploy/workers
npm ci
npm test
npx wrangler deploy --dry-run -c wrangler.example.jsonc
```

The tests use disposable keys and local storage. They check sign-in restrictions, same-origin requests, stale versions, associations, brand isolation, attachments and quotas.

## Deploy

1. Reserve a new hostname. Configure Cloudflare Access for the entire hostname first. Select only GitHub and permit individual verified email addresses. Use 15-minute application and policy sessions. Do not add a bypass rule.
2. Copy wrangler.example.jsonc to wrangler.jsonc. Set the Worker name, hostname, route, team HTTPS issuer without a trailing slash, and application audience. Keep preview URLs and workers.dev off. Use the original Worker name, namespace, migration tag and bucket for updates.
3. Use a dedicated R2 Standard bucket without public domains or direct client credentials. Remove the r2_buckets entry to disable attachments. Never remove the binding while users need existing files.
4. Run npm run deploy. The Worker rejects sign-in until the allow-list secret exists. Run npx wrangler secret put CRM_USERS and enter the same comma-separated addresses as the Access policy. Keep all identity values outside the repository. A secret change creates a deployment.
5. Check the anonymous redirect for the home page and both APIs. Sign in using GitHub. Save a fictional company in one workspace. Verify that it stays there after a reload and a workspace change. Test file download and removal. Remove access in both lists and revoke active Access sessions when a person leaves.

## Data boundaries

All allowed people have editing and export access to both workspaces. The workspace selector separates records. It does not grant different staff roles. The audience and exact address checks apply to all routes. Cloudflare Access manages the global session. The Worker stores no OAuth refresh tokens.

Each workspace holds up to 1,000 records including archived items. Sales amounts use AUD. Totals use base amounts. Empty amounts contribute no value. The last 100 audit events appear in the snapshot. Export JSON contains record data, recent history and file metadata. Store copies privately. Download attachments separately.

An attachment can contain up to 5,000,000 bytes. A workspace can hold up to 1,000 attachments and 1,000,000,000 bytes including reservations. The cap covers uploads through this app. Cloudflare account usage includes other buckets and requests. This app cannot set an account billing limit.

The Durable Object reserves bytes before writing to R2. Interrupted writes can leave pending reservations. Reconcile pending rows with their private object keys before removing reservations. Archiving keeps associated files. Remove a file only after checking the filename and record. Removing a file deletes the object.

## Recovery

Restore the previous Worker deployment without deleting the namespace or bucket. Use SQLite point-in-time recovery and a separate attachment backup for data recovery. Validate the snapshot and file references together. Never treat a code rollback as a data restore.

