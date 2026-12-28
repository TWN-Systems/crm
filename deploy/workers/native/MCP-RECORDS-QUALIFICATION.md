# CRM MCP record utility review — 2026-12-28

Scope: source-only candidate on PR #1's exact head b951ed56a97b7f43d19ce4a854f8043e0b04e0ee (not a replacement PR); previous worker branch 4a9f0d419a6a57a1ece26dcbb8a4ef9b4c60c061. Existing separate project-sync patch df5a74068f383b38d6eaef24a3de7f8fb7ad7231 is not included or overwritten. No database import or real customer data was used. No production route, binding, identity policy, secrets, consent or deployment was changed.

## Executed

- Node 24.24.0 source-bound actual `authorize`, `route`, `Workspace`, MCP modules and the shared `mcp-records.contract.mjs` passed using real SQLite in-memory DBs and original field rules. Signed synthetic RSA assertions use the lock-pinned jose 6.3.1 (npm SHA512 checked), with synthetic JWKS only. The harness substitutes local SQL host interfaces, recreates just the generated enums from the source Prisma schema, and stubs the unrelated unavailable WorkOrder WASM handoff (throws if called); no handoff call was exercised. Nonempty synthetic stored project and work-order data exercised actual sales-view readback and projection; private-field canaries and foreign-brand refs did not leak.
- Existing Workerd 2026-06-03, compatibilityDate 2026-06-01 (not the production date 2026-08-01), local source-bound bundle built via esbuild 0.27.7. Four separate actual SQLite Durable Object namespaces for each test worker, original Workspace source, same shared contract test, same actual jose signature/issuer/audience/email verification, an internal synthetic JWKS service with outbound internet disabled. The wrapper uses the unchanged Worker origin/Access/MCP admission subset; other UI/WASM paths not bundled. Final fresh-storage test 1/1 PASS. All shared contract assertions passed, including exact default five-tool inventory, aggregate readiness and pipeline, independent read/read-write modes, anonymous/wrong audience/owner/origin rejection, cross-brand isolation at identical IDs, create replay conflict, revision CAS, preservation of untouched fields, internal note/task and linked records, unknown/archive/send rejection.
- Four configure-only synthetic Python tests passed; no real profile or credential read and no login initiated by those tests. Exact old generated resource fields are removed while unrelated settings and comments remain unchanged; custom/conflicting TOML is refused without overwrite. The fixed registered callback and endpoint URLs are unchanged.
- Parent's separate owner-authorized OAuth investigation reproduced duplicate resource parameters and Cloudflare's invalid_target error. Removing the explicit oauth_resource produces a single parameter and reaches the genuine client-authorize screen. Consent/token exchange/live tool call was not completed; user must grant the client through the ordinary OAuth flow.

## Not executed / next gate

The full built original native Worker and current Miniflare combination (including generated Prisma/WASM/front-end artifacts, actual configured compatibility date) is not qualified by the source-bound Workerd fixture. The committed `mcp-records.test.mjs` uses the existing full Worker bundle, the shared actual contract and synthetic local JWKS. On the authorized build box:

```sh
# Follow native/README.md build steps first; then from deploy/workers:
node --test native/split.test.mjs native/mcp-records.test.mjs
python3 -B -m unittest discover -s native/agent -p test_connect_oauth.py -v
```

Keep default tools unless the operator reviews an independent brand-specific
CRM_MCP_RECORDS mode. Confirm exact Worker version/bindings and existing managed
OAuth on each protected /mcp endpoint, then the owner separately consents via
the suitable installed MCP client. An OAuth sign-in alone does not grant the
new record capabilities. No action is needed on real finance, mail, project
deployment, ownership or authentication configuration for these source tests.

## Company creation identity follow-up

On the two-parent integrated source a46c53f9dbbadfb33bfb0ff91d6054cadb2e62c2, the new create-only company DNS identity gate ran inside the real Workspace SQLite transaction and source-bound MCP route. One actual Workerd test (2026-06-03, compatibility date 2026-06-01) passed in 152.462 ms using actual pinned jose 6.3.1 and synthetic RS256/JWKS; outbound internet was disabled. The fixture used generated enum equivalents from the pinned schema and an unused WorkOrder handoff stub; the complete production bundle was not built. It covers distinct UUIDs racing to create canonical equivalent domains (one revision 1, one conflict), case/root-dot normalization, missing/invalid domain refusal, independent brand records, pre-existing duplicate and archived domain refusal, and unchanged browser behavior (including ignoring a caller-supplied internal marker). No production data, consent, secrets, or deployment. The gate is deliberately create-only; browser writes, domain updates and imports are not globally unique and require review if they produce duplicates.
