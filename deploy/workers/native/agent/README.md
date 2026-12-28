# CRM review tools for Telos and Codex

The local Rust bridge uses the pinned Telos conduit-mcp library for its stdio server and its Nexus HTTP client. Each process handles one fixed brand. The CRM Worker keeps the existing Access policy. It has no OpenAI or Nexus credentials.

## Connect Codex

Install Rust, curl, cloudflared and Codex CLI. Run this command from this directory on the operator's computer. Replace the example hostname.

```sh
sh connect.sh crm.example.org
```

Complete GitHub Access in your browser. Restart Codex to load both registrations. Use your normal Codex sign-in. A separate OpenAI API key is unnecessary for this workflow. Renew Access with cloudflared access login when the session expires.

## Connect Telos

Use the same installed executable in the Telos MCP configuration. Replace the path and host.

```toml
[mcp_servers.crm_webfold]
command = "/absolute/path/to/crm-review"
args = ["crm.example.org", "webfold"]

[mcp_servers.crm_tascloud]
command = "/absolute/path/to/crm-review"
args = ["crm.example.org", "tascloud"]
```

## Optional Nexus context

An operator can specify one task ID when queueing a review. The bridge uses Nexus MCP get_task and checks the returned projectId and task ID. The agent gets a limited status, numeric priority and assignment and deadline flags. It receives no title, description, person ID or task ID.

For Webfold, provide NEXUS_WEBFOLD_HOST, NEXUS_WEBFOLD_PROJECT and NEXUS_WEBFOLD_TOKEN to the bridge process. For Tasmanian Cloud, use NEXUS_TASCLOUD_HOST, NEXUS_TASCLOUD_PROJECT and NEXUS_TASCLOUD_TOKEN. The host is a bare DNS name. Use a read-only Nexus OAuth token for that workspace. Supply it through a local secret manager to the bridge process only. Keep credentials out of source, CLI arguments and model prompts. Leave the task ID empty for CRM-only review.

## Review

Open a record and select Agent. Choose Queue agent review. Ask the connected agent to run this instruction for the selected brand.

> List my pending reviews. Read each one before proposing a single internal next step. Prioritise missing evidence, delivery blockers and scope risks. Use hold for insufficient evidence. Skip failed reads. Never contact anyone or use other tools.

The MCP actions are list_reviews, read_review and propose_review. They cannot create tasks, read attachments, send messages or perform outreach. The proposal is one of six internal categories. The operator approves an internal task separately in the CRM. Only one proposal is accepted per job. A record revision, cancellation or 30-minute expiry invalidates the job. The Worker removes expired rows on subsequent review requests. A model does not run automatically when a review enters the queue.

## Disconnect

```sh
codex mcp remove crm-webfold
codex mcp remove crm-tascloud
```

Remove the corresponding Telos entries. Clear any remaining review in its record sheet.
