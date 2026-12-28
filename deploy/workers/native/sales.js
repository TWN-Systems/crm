import { incoming } from "./mailbox.js";
import { syncState, validSnapshot, validOrg } from "./project-sync.js";
export { github } from "./project-sync.js";
import { handoff, initSync } from "./build/crm_workfold.js";
import wasm from "./build/crm_workfold_bg.wasm";
import { isClosedStage } from "../model.js";
initSync({ module: wasm });
const json = Response.json.bind(Response);
const fail = (status = 400) =>
	json({ error: "Request unavailable" }, { status });
const iso = () => new Date().toISOString();
const ident = (s) => /^[a-zA-Z0-9.-]{1,90}$/.test(s) && s !== "." && s !== "..";
const parse = (r) => JSON.parse(r.data);
export function sales(store, brand, input, actor) {
	const db = store.db,
		rows = (...args) => store.rows(...args);
	const env = store.env;
	db.exec(
		"CREATE TABLE IF NOT EXISTS inbox(id TEXT PRIMARY KEY,data TEXT,archived INTEGER,draft TEXT,rev INTEGER,updated TEXT); CREATE TABLE IF NOT EXISTS project_metrics(project TEXT, day TEXT, payload TEXT, PRIMARY KEY(project,day)); CREATE TABLE IF NOT EXISTS project_days(day TEXT PRIMARY KEY,data TEXT); CREATE TABLE IF NOT EXISTS sales_orders(ref TEXT PRIMARY KEY, data TEXT,actor TEXT);",
	);
	const { op } = input;
	if (op === "snapshot") {
		if (actor !== "scheduler" || !validSnapshot(input.data, env.SALES_ORG)) return fail();
		store.store.transactionSync(() => {
			db.exec(
				"INSERT OR REPLACE INTO project_days VALUES(?,?)",
				new Date(input.data.at).toISOString().slice(0, 10),
				JSON.stringify(input.data),
			);
			db.exec("DELETE FROM project_days WHERE day < date('now','-370 days')");
		});
		return json({ ok: true });
	}
	if (op === "metrics") {
		if (
			!Array.isArray(input.rows) ||
			!input.rows.length ||
			input.rows.length > 90 ||
			input.brand !== brand
		)
			return fail();
		const fields = [
			"visits",
			"search_clicks",
			"downloads",
			"page_speed",
			"uptime",
			"revenue_aud",
		];
		const list = [];
		for (const m of input.rows) {
			if (
				!m ||
				typeof m.project !== "string" ||
				!ident(m.project) ||
				!/^\d{4}-\d{2}-\d{2}$/.test(m.day) ||
				!Number.isFinite(Date.parse(m.day)) ||
				new Date(m.day).toISOString().slice(0, 10) !== m.day ||
				m.day > iso().slice(0, 10)
			)
				return fail();
			const v = {};
			for (const k of fields) {
				if (m[k] === undefined) continue;
				if (
					!Number.isFinite(m[k]) ||
					m[k] < 0 ||
					m[k] > 1e12 ||
					(["uptime", "page_speed"].includes(k) && m[k] > 100)
				)
					return fail();
				v[k] = m[k];
			}
			if (!Object.keys(v).length) return fail();
			list.push([m.project, m.day, JSON.stringify(v)]);
		}
		store.store.transactionSync(() => {
			for (const args of list)
				db.exec(
					"INSERT INTO project_metrics VALUES(?,?,?) ON CONFLICT(project,day) DO UPDATE SET payload=json_patch(payload,excluded.payload)",
					...args,
				);
		});
		return json({ ok: true });
	}
	if (op === "view") {
		const source = validOrg(env.SALES_ORG) ? env.SALES_ORG : "";
		const current = rows("SELECT * FROM project_days WHERE lower(json_extract(data,'$.org'))=lower(?) ORDER BY day DESC LIMIT 1",source).map(parse)[0] || null;
		const trends = rows(
			"SELECT day,json_array_length(data,'$.projects') AS projects, coalesce((SELECT sum(json_extract(value,'$.stars')) FROM json_each(project_days.data,'$.projects')),0) AS stars, coalesce((SELECT sum(json_extract(value,'$.open')) FROM json_each(project_days.data,'$.projects')),0) AS issues FROM project_days WHERE lower(json_extract(data,'$.org'))=lower(?) ORDER BY day DESC LIMIT 90",
			source,
		).reverse();
		const inbox = rows(
			"SELECT * FROM inbox ORDER BY updated DESC LIMIT 150",
		).map((r) => ({
			...parse(r),
			rev: r.rev,
			archived: !!r.archived,
			draft: r.draft,
		}));
		const deals = rows(
			"SELECT id,data FROM records WHERE archived=0 AND kind='deal'",
		)
			.map((r) => ({ id: r.id, ...parse(r) }))
			.map((d) => ({
				id: d.id,
				name: d.name,
				stage: d.stage,
				amount: d.amount,
				closed: isClosedStage(d.stage),
				due: d.expectedCloseDate,
			}));
		const metrics = rows(
			"SELECT * FROM project_metrics ORDER BY day DESC LIMIT 900",
		).map((r) => ({
			project: r.project,
			day: r.day,
			...JSON.parse(r.payload),
		}));
		return json({
			brand,
			metrics,
			reviewer: env.BUGDROP_HOME,
			org: source || null,
			sync: syncState(store, env.SALES_ORG),
			current,
			trends,
			inbox,
			deals,
			orders: rows(
				"SELECT data FROM sales_orders ORDER BY rowid DESC LIMIT 100",
			).map(parse),
		});
	}
	if (op === "import") {
		if (
			!Array.isArray(input.rows) ||
			!input.rows.length ||
			input.rows.length > 50 ||
			input.brand !== brand
		)
			return fail();
		let messages;
		try {
			messages = input.rows.map((row) => incoming(row, env.MAIL_DOMAIN));
		} catch {
			return fail(422);
		}
		let added = 0;
		store.store.transactionSync(() => {
			for (const m of messages) {
				const r = db.exec(
					"INSERT OR IGNORE INTO inbox VALUES(?,?,0,'',1,?) RETURNING id",
					m.id,
					JSON.stringify({ ...m, ref: crypto.randomUUID() }),
					iso(),
				);
				added += r.toArray().length;
			}
		});
		return json({ added });
	}
	if (
		op === "update" &&
		typeof input.id === "string" &&
		typeof input.draft === "string" &&
		input.draft.length <= 4000 &&
		typeof input.archived === "boolean" &&
		Number.isInteger(input.rev)
	) {
		const r = db.exec(
			"UPDATE inbox SET draft=?,archived=?,rev=rev+1,updated=? WHERE id=? AND rev=?",
			input.draft,
			+input.archived,
			iso(),
			input.id,
			input.rev,
		);
		return r.rowsWritten ? json({ ok: true }) : fail(409);
	}
	if (op === "handoff") {
		const { kind, id } = input;
		if (typeof id !== "string" || typeof kind !== "string") return fail();
		const ref = kind + ":" + id;
		const prev = rows("SELECT data FROM sales_orders WHERE ref=?", ref)[0];
		if (prev) return json(parse(prev));
		const encoded = handoff(brand, kind, id);
		if (!encoded) return fail();
		db.exec("INSERT INTO sales_orders VALUES(?,?,?)", ref, encoded, actor);
		return json(JSON.parse(encoded));
	}
	return fail();
}
