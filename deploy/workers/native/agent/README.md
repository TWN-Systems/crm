# CRM review tools for Telos and Codex

The local Rust bridge uses the pinned Telos conduit-mcp library for its stdio server and its Nexus HTTP client. Each process handles one fixed brand. The CRM Worker keeps the existing Access policy. It has no OpenAI or Nexus credentials.

## Managed harnesses

Stage the pinned release binary through your harness deployment. Register one stdio server per brand. Set each server's own NEXUS_<BRAND>_HOST, NEXUS_<BRAND>_PROJECT and NEXUS_<BRAND>_TOKEN_FILE. On Unix the last setting names an absolute path to a private regular file with a single short-lived bearer token. Rotate by atomic replacement. The bridge reopens it for each Nexus request. Never embed the token in harness configuration. A configured file takes precedence over TOKEN.

Run `crm-review crm.example.org webfold --check` and the equivalent for tascloud with their respective environment settings under the operator identity. This lists pending reviews and verifies visibility of the exact Nexus project through list_projects without printing records or writing proposals. It needs an active Access session. It does not prove task access. Test a linked review separately. A failed read or a restarted process requires a fresh successful read before proposal.

## Standalone Codex development

Install Rust, curl, cloudflared and Codex CLI. Run this command from this directory on the operator's computer. Replace the example hostname.

```sh
sh connect.sh crm.example.org crm.example.net
```

Complete GitHub Access for each host in your browser. Restart Codex to load both registrations. Use your normal Codex sign-in. A separate OpenAI API key is unnecessary for this workflow. Renew Access with cloudflared access login when the session expires.

## Connect Telos

Use the same installed executable in the Telos MCP configuration. Replace the path and host.

```toml
[mcp_servers.crm_webfold]
command = "/absolute/path/to/crm-review"
args = ["crm.example.org", "webfold"]

[mcp_servers.crm_tascloud]
command = "/absolute/path/to/crm-review"
args = ["crm.example.net", "tascloud"]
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


## Remote MCP (read-only defaults)

For the HTTPS endpoints use Python 3.11+ and Codex on the same machine as the browser. Run `python3 connect-oauth.py` here. The three consent flows run in sequence because the restricted localhost callback port is shared. This uses a separate audience per endpoint and no reusable Access token in the config file. Managed OAuth discovery derives the resource from the HTTPS endpoint; the helper must not also set oauth_resource because that led to duplicate resource query parameters. The helper safely migrates exact blocks it previously emitted; if it reports custom or conflicting configuration, use a separate CODEX_HOME rather than overwriting that profile. The user must personally authorize each client and resource on the consent screen. Configure-only tests never perform login. The command checks login state only. If the local VPN bridge is already registered, keep it and set CODEX_HOME to a separate profile before running. The remote tools cannot propose reviews. Ordinary record read/write tools are available only if the CRM deployment independently enables the reviewed CRM_MCP_RECORDS mode; a successful OAuth connection alone does not expand that tool set.

Verify each CRM with workspace_status, workspace_counts and pipeline_summary. A Tasmanian Cloud ready=false response can require opening its dashboard as an owner for migration. CapTable supports workspace_status, list_scenarios, read_scenario, preview_scenario, ownership_summary and company_records. Do not paste callback URLs or tokens into chat.
