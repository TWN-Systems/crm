import { prepare, review, visible } from "./audit-evidence.mjs";
import { incoming } from "./mailbox.js";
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
export async function github(org) {
	if (!ident(org)) throw Error("organisation");
	async function get(path) {
		const r = await fetch("https://api.github.com/" + path, {
			redirect: "manual",
			headers: {
				"User-Agent": "sales-project-index",
				Accept: "application/vnd.github+json",
			},
			signal: AbortSignal.timeout(9000),
		});
		if (!r.ok) throw Error("provider");
		return r.json();
	}
	const repos = await get(
		"orgs/" + org + "/repos?type=public&sort=pushed&per_page=30",
	);
	const projects = repos
		.filter(
			(r) =>
				r.private === false &&
				r.owner.login.toLowerCase() === org.toLowerCase() &&
				ident(r.name),
		)
		.map((r) => ({
			repo: r.name,
			language: r.language,
			stars: r.stargazers_count,
			open: r.open_issues_count,
			updated: r.pushed_at,
		}));
	const details = await Promise.all(
		projects.slice(0, 3).map(async (p) => {
			try {
				const base = "repos/" + org + "/" + p.repo;
				const [issues, releases, commits, runs] = await Promise.allSettled(
					[
						"/issues?state=open&per_page=30",
						"/releases?per_page=10",
						"/commits?per_page=30",
						"/actions/runs?per_page=5",
					].map((path) => get(base + path)),
				);
				p.downloads = releases.value
					?.flatMap((r) => r.assets)
					.reduce((n, a) => n + a.download_count, 0);
				p.commits = commits.value
					?.map((c) => c.commit?.author?.date)
					.filter(Boolean);
				p.runs = runs.value?.workflow_runs?.map((v) => ({
					id: v.id,
					status: v.conclusion || v.status,
					name: v.name?.slice(0, 90),
				}));
				p.issueFeed = issues.status === "fulfilled";
				return (issues.value || []).map((i) => ({
					repo: p.repo,
					ref: String(i.id),
					num: i.number,
					kind: i.pull_request ? "pull" : "issue",
					title: i.title.slice(0, 140),
					updated: i.updated_at,
				}));
			} catch {
				return [];
			}
		}),
	);
	if (!projects.length) throw Error("no project data");
	return { projects, items: details.flat(), at: iso() };
}
export function sales(store, brand, input, actor) {
	const db = store.db,
		rows = (...args) => store.rows(...args);
	const env = store.env;
	db.exec(
		"CREATE TABLE IF NOT EXISTS inbox(id TEXT PRIMARY KEY,data TEXT,archived INTEGER,draft TEXT,rev INTEGER,updated TEXT); CREATE TABLE IF NOT EXISTS project_metrics(project TEXT, day TEXT, payload TEXT, PRIMARY KEY(project,day)); CREATE TABLE IF NOT EXISTS project_days(day TEXT PRIMARY KEY,data TEXT); CREATE TABLE IF NOT EXISTS sales_orders(ref TEXT PRIMARY KEY, data TEXT,actor TEXT);",
	);
	const { op } = input;
	if (op === "auditPreview" || op === "auditAttach") {
		prepare(store);
		return review(store, brand, input, actor);
	}
	if (op === "snapshot") {
		if (actor !== "scheduler" || !input.data?.projects?.length) return fail();
		db.exec(
			"INSERT OR REPLACE INTO project_days VALUES(?,?)",
			iso().slice(0, 10),
			JSON.stringify(input.data),
		);
		db.exec("DELETE FROM project_days WHERE day < date('now','-370 days')");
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
		prepare(store);
		const current =
			rows("SELECT * FROM project_days ORDER BY day DESC LIMIT 1").map(
				parse,
			)[0] || null;
		const trends = rows(
			"SELECT day,json_array_length(data,'$.projects') AS projects, (SELECT sum(json_extract(value,'$.stars')) FROM json_each(project_days.data,'$.projects')) AS stars, (SELECT sum(json_extract(value,'$.open')) FROM json_each(project_days.data,'$.projects')) AS issues FROM project_days ORDER BY day DESC LIMIT 90",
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
			audits: visible(store),
			reviewer: env.BUGDROP_HOME,
			org: env.SALES_ORG,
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
