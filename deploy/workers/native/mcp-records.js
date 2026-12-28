// MCP admission for ordinary CRM records. No raw workspace, ownership, archive,
// mailbox, attachment, or action-execution interface is exposed here.
import { fields, kinds } from "../model.js";
import { route } from "../storage.js";

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const isUuid = (value) => typeof value === "string" && uuid.test(value);
const object = (value) =>
	!!value && typeof value === "object" && !Array.isArray(value);
const kind = { type: "string", enum: kinds };
const id = { type: "string", format: "uuid" };
const revision = {
	type: "integer",
	minimum: 1,
	maximum: Number.MAX_SAFE_INTEGER - 1,
};
const limit = { type: "integer", minimum: 1, maximum: 25 };
const after = { type: "string", format: "uuid" };
const allFields = [...new Set(Object.values(fields).flat())];
const values = {
	type: "object",
	description:
		"Only the selected kind's CRM fields; an update changes only supplied fields.",
	properties: Object.fromEntries(
		allFields.map((k) => [
			k,
			{ type: "string", maxLength: k === "description" ? 4000 : 180 },
		]),
	),
	additionalProperties: false,
};
function spec(
	description,
	properties,
	required,
	write = false,
	destructive = false,
) {
	return {
		description,
		inputSchema: {
			type: "object",
			properties,
			required,
			additionalProperties: false,
		},
		annotations: {
			readOnlyHint: !write,
			destructiveHint: destructive,
			openWorldHint: false,
		},
	};
}
const readers = {
	list_records: spec(
		"List active CRM records of the selected kind in ID order; use next_after_id for more.",
		{ kind, limit, after_id: after },
		["kind"],
	),
	get_record: spec(
		"Read the exact active CRM record and current revision.",
		{ kind, id },
		["kind", "id"],
	),
	project_status: spec(
		"Read the existing public-project snapshot status; never syncs or returns mailbox data.",
		{},
		[],
	),
	list_workorders: spec(
		"Read local internal work-order references only; no Nexus execution or delivery claim.",
		{},
		[],
	),
};
const writers = {
	create_record: spec(
		"Create one internal CRM record with a caller-generated stable UUID. Companies require an explicit DNS domain; duplicate UUID or company domain conflicts without merging.",
		{ kind, id, data: values },
		["kind", "id", "data"],
		true,
	),
	update_record: spec(
		"Patch one active CRM record at the explicitly supplied current revision. Existing fields not supplied remain unchanged.",
		{ kind, id, expected_revision: revision, patch: values },
		["kind", "id", "expected_revision", "patch"],
		true,
		true,
	),
};

export function recordTools(mode) {
	// Existing MCP deployments retain the original three tools unless an
	// operator sets a reviewed per-brand capability. No default write grant.
	if (mode === "read-write") return { ...readers, ...writers };
	if (mode === "read") return { ...readers };
	return {};
}
function validValues(recordKind, value) {
	return (
		object(value) &&
		Object.keys(value).length > 0 &&
		Object.entries(value).every(
			([key, v]) =>
				fields[recordKind].includes(key) &&
				typeof v === "string" &&
				v.length <= (key === "description" ? 4000 : 180) &&
				!v.includes("\0"),
		)
	);
}
export function validRecordArgs(tool, args, tools) {
	if (!Object.hasOwn(tools, tool) || !object(args)) return false;
	const { properties, required } = tools[tool].inputSchema;
	if (
		Object.keys(args).some((k) => !Object.hasOwn(properties, k)) ||
		required.some((k) => !Object.hasOwn(args, k))
	)
		return false;
	if (tool === "project_status" || tool === "list_workorders") return true;
	if (!kinds.includes(args.kind)) return false;
	if (tool === "list_records")
		return (
			(args.limit === undefined ||
				(Number.isSafeInteger(args.limit) &&
					args.limit >= 1 &&
					args.limit <= 25)) &&
			(args.after_id === undefined || isUuid(args.after_id))
		);
	if (!isUuid(args.id)) return false;
	if (tool === "get_record") return true;
	if (tool === "create_record") return validValues(args.kind, args.data);
	return (
		Number.isSafeInteger(args.expected_revision) &&
		args.expected_revision > 0 &&
		args.expected_revision < Number.MAX_SAFE_INTEGER &&
		validValues(args.kind, args.patch)
	);
}
const ok = (value) => ({ value, isError: false });
const fail = (code, message) => ({ value: { code, message }, isError: true });
const unavailable = () => fail("unavailable", "Workspace data unavailable.");
const missing = () => fail("not_found", "Active record not found.");
const conflict = () =>
	fail(
		"conflict",
		"Record changed, UUID or company domain already exists. Review current records before retrying.",
	);
function projection(row) {
	// Only the canonical editable fields. Never expose owner, actor, audit
	// history, internal review state, files, or derived ledger fields.
	return {
		id: row.id,
		kind: row.kind,
		revision: row.rev,
		updated: row.updated,
		data: Object.fromEntries(
			fields[row.kind]
				.filter((k) => typeof row.data[k] === "string")
				.map((k) => [k, row.data[k]]),
		),
	};
}
function admitted(row, recordKind) {
	return (
		object(row) &&
		row.kind === recordKind &&
		row.archived === 0 &&
		isUuid(row.id) &&
		Number.isSafeInteger(row.rev) &&
		row.rev > 0 &&
		object(row.data)
	);
}
function safeProjectSnapshot(value, brand) {
	if (!value.current)
		return ok({ brand, available: false, projects: [], items: [] });
	const current = value.current;
	if (
		!object(current) ||
		!Array.isArray(current.projects) ||
		!Array.isArray(current.items)
	)
		return unavailable();
	const take = (row, keys) =>
		Object.fromEntries(
			keys
				.filter((key) =>
					["string", "number", "boolean"].includes(typeof row?.[key]),
				)
				.map((key) => [key, row[key]]),
		);
	return ok({
		brand,
		available: true,
		at: typeof current.at === "string" ? current.at : null,
		projects: current.projects
			.slice(0, 30)
			.map((row) =>
				take(row, [
					"repo",
					"language",
					"stars",
					"open",
					"updated",
					"downloads",
					"issueFeed",
				]),
			),
		items: current.items
			.slice(0, 90)
			.map((row) =>
				take(row, ["repo", "ref", "num", "kind", "title", "updated"]),
			),
	});
}

export async function executeRecordTool(tool, args, req, env, email) {
	// This is called only after the existing Access audience/owner check in
	// worker.mjs. Repeat exact capability and brand admission for defense in depth.
	const tools = recordTools(env.CRM_MCP_RECORDS);
	const brand = env.CRM_BRAND;
	const origin = "https://" + env.CRM_HOST;
	if (
		!email ||
		!["webfold", "tascloud"].includes(brand) ||
		new URL(req.url).origin !== origin ||
		!validRecordArgs(tool, args, tools)
	)
		return fail("refused", "Record tool unavailable.");
	const base = origin + "/api/" + brand;
	try {
		if (tool === "project_status" || tool === "list_workorders") {
			const res = await route(new Request(base + "/sales"), env, email);
			if (!res.ok) return unavailable();
			const value = await res.json();
			if (value?.brand !== brand) return unavailable();
			if (tool === "project_status") return safeProjectSnapshot(value, brand);
			if (!Array.isArray(value.orders)) return unavailable();
			const orders = value.orders
				.filter(
					(o) =>
						typeof o?.id === "string" &&
						typeof o.venture_ref === "string" &&
						o.venture_ref.startsWith("crm:" + brand + ":"),
				)
				.slice(0, 25)
				.map((o) => ({
					id: o.id,
					venture_ref: o.venture_ref,
					state: "local_export_only",
				}));
			return ok({
				brand,
				orders,
				scope:
					"local internal references; does not prove Nexus ingestion or completion",
				truncated: value.orders.length > 25,
			});
		}
		let data = args.data,
			rev = 0;
		if (tool !== "create_record") {
			const res = await route(new Request(base), env, email);
			if (!res.ok) return unavailable();
			const snapshot = await res.json();
			if (snapshot?.brand !== brand || !Array.isArray(snapshot.records))
				return unavailable();
			const rows = snapshot.records.filter((row) => admitted(row, args.kind));
			if (tool === "list_records") {
				const page = rows
					.filter(
						(row) => args.after_id === undefined || row.id > args.after_id,
					)
					.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
				const n = args.limit ?? 25;
				const records = page.slice(0, n).map(projection);
				return ok({
					brand,
					records,
					next_after_id: page.length > n ? records.at(-1).id : null,
				});
			}
			const row = rows.find((r) => r.id === args.id);
			if (!row) return missing();
			if (tool === "get_record") return ok({ brand, record: projection(row) });
			if (row.rev !== args.expected_revision) return conflict();
			rev = row.rev;
			// The DO accepts full canonical input; preserve every unmodified field
			// instead of filling a partial patch with empty strings.
			data = { ...projection(row).data, ...args.patch };
		}
		// The original DO owns validation, unique constraints, record linkage,
		// revision CAS, transaction and actor. No ownership or tenant selector
		// is present in the tool schema or in this write envelope.
		const saved = await route(
			new Request(base, {
				method: "POST",
				headers: {
					origin,
					"x-crm-action": "write",
					"content-type": "application/json",
				},
				body: JSON.stringify({
					action: "save",
					kind: args.kind,
					id: args.id,
					rev,
					data,
				}),
			}),
			env,
			email,
			tool === "create_record" && args.kind === "company",
		);
		if (saved.status === 409) return conflict();
		if (saved.status === 400)
			return fail("invalid_record", "CRM validation refused this record.");
		if (!saved.ok) return unavailable();
		const receipt = await saved.json();
		if (receipt?.id !== args.id || receipt.rev !== rev + 1)
			return fail(
				"unverified_receipt",
				"Write response could not be verified; read the record before retrying.",
			);
		return ok({
			brand,
			id: receipt.id,
			kind: args.kind,
			revision: receipt.rev,
		});
	} catch {
		return unavailable();
	}
}
