import assert from "node:assert/strict";

const companies = [
	"00000000-0000-4000-8000-000000000001",
	"00000000-0000-4000-8000-000000000002",
];
const contact = "00000000-0000-4000-8000-000000000003";
const deal = "00000000-0000-4000-8000-000000000004";
const task = "00000000-0000-4000-8000-000000000005";
const note = "00000000-0000-4000-8000-000000000006";
const readonlyCompany = "00000000-0000-4000-8000-000000000007";
const baseTools = [
	"workspace_status",
	"pipeline_summary",
	"list_reviews",
	"read_review",
	"workspace_counts",
];

export async function exerciseRecordTools(send, seedReadOnly, browserWrite) {
	const request = (method, params = {}) => ({
		jsonrpc: "2.0",
		id: 1,
		method,
		params,
	});
	const call = (tool, args) =>
		request("tools/call", { name: tool, arguments: args });
	const rpc = async (instance, method, params = {}) => {
		const response = await send(instance, request(method, params));
		assert.equal(response.status, 200);
		return response.json();
	};
	const invoke = async (instance, tool, args) => {
		const response = await rpc(instance, "tools/call", {
			name: tool,
			arguments: args,
		});
		if (response.error) return { code: response.error.code };
		return {
			...JSON.parse(response.result.content[0].text),
			isError: response.result.isError,
		};
	};
	const tools = async (instance) =>
		(await rpc(instance, "tools/list")).result.tools.map((t) => t.name);
	assert.deepEqual(await tools("disabled"), baseTools);
	assert.deepEqual(await tools("readonly"), [
		...baseTools,
		"list_records",
		"get_record",
		"project_status",
		"list_workorders",
	]);
	assert.deepEqual(await tools("webfold"), [
		...baseTools,
		"list_records",
		"get_record",
		"project_status",
		"list_workorders",
		"create_record",
		"update_record",
	]);
	assert.equal(
		(await rpc("webfold", "initialize", { protocolVersion: "2025-06-18" }))
			.result.serverInfo.name,
		"crm-webfold",
	);
	assert.equal((await invoke("disabled", "workspace_status", {})).ready, true);
	assert.equal(
		(await send("webfold", call("workspace_counts", {}), { aud: "webfold" }))
			.status,
		403,
	);
	assert.equal(
		(
			await send("webfold", call("workspace_counts", {}), {
				aud: "tascloud-mcp",
			})
		).status,
		403,
	);
	assert.equal(
		(await send("webfold", call("workspace_counts", {}), { anonymous: true }))
			.status,
		403,
	);
	assert.equal(
		(
			await send("webfold", call("workspace_counts", {}), {
				email: "other@example.org",
			})
		).status,
		403,
	);
	assert.equal(
		(
			await send("webfold", call("workspace_counts", {}), {
				origin: "https://foreign.example.org",
			})
		).status,
		403,
	);
	assert.equal(
		(await invoke("disabled", "list_records", { kind: "company" })).code,
		-32602,
	);
	assert.equal(
		(
			await invoke("readonly", "create_record", {
				id: companies[0],
				kind: "company",
				data: { name: "Fixture" },
			})
		).code,
		-32602,
	);
	await seedReadOnly(readonlyCompany);
	assert.equal(
		(
			await invoke("readonly", "get_record", {
				id: readonlyCompany,
				kind: "company",
			})
		).record.data.name,
		"Read-only fixture",
	);
	assert.equal(
		(
			await invoke("readonly", "update_record", {
				id: readonlyCompany,
				kind: "company",
				expected_revision: 1,
				patch: { name: "Changed" },
			})
		).code,
		-32602,
	);
	assert.equal((await invoke("webfold", "list_records", null)).code, -32602);

	const create = (kind, id, data) =>
		invoke("webfold", "create_record", { kind, id, data });
	assert.equal(
		(
			await create("company", companies[1], {
				name: "Second synthetic company",
				domain: "second.example.org",
				country: "AU",
			})
		).revision,
		1,
	);
	assert.equal(
		(
			await create("company", companies[0], {
				name: "First synthetic company",
				domain: "First.Example.ORG.",
				country: "AU",
				description: "Fixture",
			})
		).revision,
		1,
	);
	assert.equal(
		(await create("company", companies[0], { name: "Duplicate" })).code,
		"conflict",
	);
	assert.equal(
		(
			await invoke("tascloud", "get_record", {
				kind: "company",
				id: companies[0],
			})
		).code,
		"not_found",
	);
	// Same UUID may exist independently in the other brand. It is not the first brand's record.
	assert.equal(
		(
			await invoke("tascloud", "create_record", {
				kind: "company",
				id: companies[0],
				data: { name: "Other brand synthetic", domain: "first.example.org" },
			})
		).revision,
		1,
	);
	assert.equal(
		(
			await invoke("tascloud", "get_record", {
				kind: "company",
				id: companies[0],
			})
		).record.data.name,
		"Other brand synthetic",
	);
	const page1 = await invoke("webfold", "list_records", {
		kind: "company",
		limit: 1,
	});
	assert.equal(page1.records[0].id, companies[0]);
	assert.equal(page1.next_after_id, companies[0]);
	const page2 = await invoke("webfold", "list_records", {
		kind: "company",
		limit: 1,
		after_id: page1.next_after_id,
	});
	assert.equal(page2.records[0].id, companies[1]);
	assert.equal(page2.next_after_id, null);
	assert.equal(
		(
			await create("contact", contact, {
				firstName: "Synthetic",
				email: "fixture@example.org",
				companyId: companies[0],
			})
		).revision,
		1,
	);
	assert.equal(
		(
			await create("deal", deal, {
				name: "Synthetic deal",
				companyId: companies[0],
				contactId: contact,
				stage: "DEMO_BOOKED",
				amount: "12.00",
			})
		).revision,
		1,
	);
	assert.equal(
		(
			await create("activity", task, {
				name: "Review local fixture",
				type: "TASK",
				relatedId: companies[0],
			})
		).revision,
		1,
	);
	assert.equal(
		(
			await create("activity", note, {
				name: "Internal note",
				type: "NOTE",
				relatedId: companies[0],
				description: "Synthetic note",
			})
		).revision,
		1,
	);
	assert.equal(
		(await invoke("webfold", "list_records", { kind: "activity" })).records
			.length,
		2,
	);
	assert.equal(
		(await invoke("webfold", "list_records", { kind: "contact" })).records[0]
			.id,
		contact,
	);
	assert.equal(
		(await invoke("webfold", "list_records", { kind: "deal" })).records[0].id,
		deal,
	);
	assert.equal(
		(
			await invoke("webfold", "update_record", {
				id: companies[0],
				kind: "company",
				expected_revision: 1,
				patch: { description: "Changed" },
			})
		).revision,
		2,
	);
	assert.equal(
		(
			await invoke("webfold", "update_record", {
				id: companies[0],
				kind: "company",
				expected_revision: 1,
				patch: { description: "Stale" },
			})
		).code,
		"conflict",
	);
	assert.equal(
		(
			await invoke("webfold", "update_record", {
				id: companies[0],
				kind: "contact",
				expected_revision: 2,
				patch: { firstName: "Wrong kind" },
			})
		).code,
		"not_found",
	);
	assert.equal(
		(
			await invoke("webfold", "update_record", {
				id: companies[0],
				kind: "company",
				expected_revision: 2,
				patch: { owner: "not allowed" },
			})
		).code,
		-32602,
	);
	assert.equal(
		(
			await invoke("webfold", "create_record", {
				id: companies[0],
				kind: "company",
				brand: "tascloud",
				data: { name: "Wrong brand" },
			})
		).code,
		-32602,
	);
	const record = (
		await invoke("webfold", "get_record", { id: companies[0], kind: "company" })
	).record;
	assert.equal(record.data.description, "Changed");
	assert.equal(record.data.country, "AU");
	assert.equal(record.data.name, "First synthetic company");
	assert.equal(record.data.domain, "first.example.org");
	assert.equal(record.revision, 2);
	assert.ok(
		!Object.hasOwn(record, "owner") &&
			!Object.hasOwn(record, "history") &&
			!Object.hasOwn(record, "actor"),
	);
	assert.equal(
		(
			await invoke("webfold", "update_record", {
				id: task,
				kind: "activity",
				expected_revision: 1,
				patch: { done: "yes" },
			})
		).revision,
		2,
	);
	assert.equal(
		(await invoke("webfold", "get_record", { id: task, kind: "activity" }))
			.record.data.done,
		"yes",
	);
	assert.equal(
		(await invoke("webfold", "project_status", {})).available,
		false,
	);
	assert.deepEqual((await invoke("webfold", "list_workorders", {})).orders, []);
	assert.equal(
		(await invoke("webfold", "archive_record", { id: companies[0] })).code,
		-32602,
	);
	assert.equal((await invoke("webfold", "send", {})).code, -32602);
	assert.equal(
		(await invoke("webfold", "workspace_counts", {})).counts.company,
		2,
	);
	const summary = await invoke("webfold", "pipeline_summary", {});
	assert.deepEqual(summary.stages, [{ stage: "DEMO_BOOKED", count: 1 }]);
	assert.equal(summary.pendingActivities, 1);

	// Different IDs cannot race to create the same company domain. Missing
	// identity is invalid, and identical display names do not deduplicate.
	const race = [
		"00000000-0000-4000-8000-000000000008",
		"00000000-0000-4000-8000-000000000009",
	];
	assert.equal((await create("company", race[0], { name: "Missing" })).code, "invalid_record");
	assert.equal((await create("company", race[0], { name: "Invalid", domain: "-bad.example.org" })).code, "invalid_record");
	assert.equal((await create("company", race[0], { name: "Existing", domain: "FIRST.example.org." })).code, "conflict");
	const outcomes = await Promise.all(race.map((id, n) => create("company", id, {
		name: "First synthetic company",
		domain: n ? "RACE.EXAMPLE.ORG." : "race.example.org",
	})));
	assert.equal(outcomes.filter(x => x.revision === 1).length, 1);
	assert.equal(outcomes.filter(x => x.code === "conflict").length, 1);
	assert.equal((await invoke("webfold", "workspace_counts", {})).counts.company, 3);
	assert.equal((await invoke("tascloud", "workspace_counts", {})).counts.company, 1);

	// Existing browser records may contain duplicates, archived domains or
	// no domain at all. The narrower MCP admission does not migrate or merge them.
	const legacy = [
		"00000000-0000-4000-8000-000000000010",
		"00000000-0000-4000-8000-000000000011",
	];
	for (const id of legacy) {
		assert.equal((await browserWrite({action:"save", kind:"company", id, rev:0,
			data:{name:"Legacy", domain:"legacy.example.org"}})).status, 200);
	}
	const newId="00000000-0000-4000-8000-000000000012";
	assert.equal((await create("company", newId, {name:"New",domain:"legacy.example.org"})).code, "conflict");
	for (const id of legacy) assert.equal((await browserWrite({action:"archive",kind:"company",id,rev:1})).status, 200);
	assert.equal((await create("company", newId, {name:"New",domain:"legacy.example.org"})).code, "conflict");
	// A public header cannot select the internal MCP domain admission.
	assert.equal((await browserWrite({action:"save",kind:"company",id:newId,rev:0,
		data:{name:"Browser without domain"}})).status, 200);
}
