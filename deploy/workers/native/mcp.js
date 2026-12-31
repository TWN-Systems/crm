import { read, route } from "../storage.js";

const fields = {
	workspace_status: [
		"Check OAuth identity and whether the isolated workspace is ready",
		{},
	],
	pipeline_summary: [
		"Count active deals by sales stage and unfinished activities without customer details",
		{},
	],
	list_reviews: ["List your pending review IDs", {}],
	read_review: [
		"Read anonymised fields for one pending review",
		{ job: { type: "string", format: "uuid" } },
	],
	workspace_counts: ["Count active records without customer details", {}],
};

export async function serveMcp(req, env, email, bugdropHealth) {
	if (req.method !== "POST") return new Response(null, { status: 405 });
	if (
		req.headers.has("origin") &&
		req.headers.get("origin") !== new URL(req.url).origin
	)
		return new Response(null, { status: 403 });
	if (req.headers.get("content-type")?.split(";")[0] !== "application/json")
		return new Response(null, { status: 415 });
	let call;
	try {
		call = JSON.parse(await (await read(req, 16384)).text());
	} catch {
		return new Response(null, { status: 400 });
	}
	if (call?.jsonrpc !== "2.0" || typeof call.method !== "string")
		return new Response(null, { status: 400 });
	if (call.id === undefined) return new Response(null, { status: 202 });
	const reply = (result, error) =>
		Response.json(
			{ jsonrpc: "2.0", id: call.id, result, error },
			{ headers: { "Cache-Control": "private, no-store" } },
		);
	const brand = env.CRM_BRAND;
	const availableFields = env.BUGDROP && typeof bugdropHealth === "function"
		? { ...fields, bugdrop_queue_health: ["Read retained feedback counts and triage state; origin unknown, no report content", {}] }
		: fields;
	if (call.method === "initialize") {
		const requested = call.params?.protocolVersion;
		return reply({
			protocolVersion: ["2025-03-26", "2025-06-18", "2025-11-25"].includes(
				requested,
			)
				? requested
				: "2025-06-18",
			capabilities: { tools: {} },
			serverInfo: { name: "crm-" + brand, version: "1.0.0" },
		});
	}
	if (call.method === "ping") return reply({});
	if (call.method === "tools/list")
		return reply({
			tools: Object.entries(availableFields).map(
				([name, [description, properties]]) => ({
					name,
					description: brand + " " + description,
					inputSchema: {
						type: "object",
						properties,
						required: Object.keys(properties),
						additionalProperties: false,
					},
					annotations: {
						readOnlyHint: true,
						destructiveHint: false,
						openWorldHint: false,
					},
				}),
			),
		});
	if (call.method !== "tools/call")
		return reply(undefined, { code: -32601, message: "Method not found" });
	const name = call.params?.name;
	const args = call.params?.arguments ?? {};
	if (
		typeof name !== "string" ||
		!Object.hasOwn(availableFields, name) ||
		typeof args !== "object" ||
		Array.isArray(args) ||
		Object.keys(args).some((k) => !Object.hasOwn(availableFields[name][1], k)) ||
		(name === "read_review" &&
			(typeof args.job !== "string" || !/^[0-9a-f-]{36}$/.test(args.job)))
	)
		return reply(undefined, {
			code: -32602,
			message: "Invalid tool or arguments",
		});
	const origin = new URL(req.url).origin;
	const base = origin + "/api/" + brand;
	const summary = [
		"workspace_counts",
		"workspace_status",
		"pipeline_summary",
	].includes(name);
	const request = summary
		? new Request(base)
		: new Request(base + "/reviews", {
				method: "POST",
				headers: {
					origin,
					"x-crm-action": "write",
					"content-type": "application/json",
				},
				body: JSON.stringify({
					op: name === "list_reviews" ? "list" : "read",
					job: args.job,
				}),
			});
	const result = (text, isError = false) =>
		reply({ content: [{ type: "text", text }], isError });
	if (name === "bugdrop_queue_health") {
		try {
			const response = await bugdropHealth();
			if (!response.ok) return result("Bugdrop queue health unavailable; counts unknown.", true);
			return result(JSON.stringify(await response.json()));
		} catch { return result("Bugdrop queue health unavailable; counts unknown.", true); }
	}
	const res = await route(request, env, email);
	if (name === "workspace_status") {
		const pending = brand === "tascloud" && env.LEGACY && res.status === 503;
		return result(
			JSON.stringify({
				brand,
				ready: res.ok,
				authenticated: true,
				...(pending
					? {
							next: "Open the Tasmanian Cloud CRM dashboard with an owner account to verify migration, then retry.",
							url: origin + "/tascloud",
						}
					: {}),
			}),
		);
	}
	if (!res.ok)
		return result(
			"Open your workspace first or check review availability.",
			true,
		);
	const value = await res.json();
	if (name === "pipeline_summary") {
		const stages = new Map();
		let pendingActivities = 0;
		for (const row of value.records) {
			if (row.archived) continue;
			if (row.kind === "deal") {
				const stage = row.data.stage || "unassigned";
				stages.set(stage, (stages.get(stage) || 0) + 1);
			}
			if (row.kind === "activity" && row.data.done !== "yes")
				pendingActivities++;
		}
		return result(
			JSON.stringify({
				brand,
				stages: Array.from(stages, ([stage, count]) => ({ stage, count })),
				pendingActivities,
			}),
		);
	}
	if (summary) {
		const counts = { company: 0, contact: 0, deal: 0, activity: 0 };
		for (const row of value.records)
			if (!row.archived && Object.hasOwn(counts, row.kind)) counts[row.kind]++;
		return result(
			JSON.stringify({ brand, counts, migration: value.migration }),
		);
	}
	if (value.nexusTask)
		return result("Use the VPN harness for linked reviews.", true);
	delete value.nexusTask;
	return result(JSON.stringify(value));
}
