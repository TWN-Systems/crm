import { github } from "./sales.js";
import { client } from "./sales-ui.js";
import { serveMcp } from "./mcp.js";
import { authorize, route, read } from "../storage.js";
import { OPEN_DEAL_STAGES } from "../../../packages/db/src/deal-stage.ts";
import { dispatch, initSync } from "./build/crm_edge.js";
import wasm from "./build/crm_edge_bg.wasm";
export { Workspace } from "../storage.js";
initSync({ module: wasm });

const deny = (status = 403) => new Response(null, { status });
const failure = (path, message) => ({
	error: {
		message,
		code: -32600,
		data: { code: "BAD_REQUEST", httpStatus: 400, path },
	},
});
async function rpc(req, env, email, url, brand, procedures) {
	const write = req.method === "POST";
	if (
		write &&
		(req.headers.get("origin") !== url.origin ||
			req.headers.get("content-type")?.split(";")[0] !== "application/json")
	)
		return deny();
	const paths = procedures.split(",");
	if (paths.length > 24 || url.searchParams.get("batch") !== "1")
		return deny(400);
	let input;
	try {
		input = JSON.parse(
			write
				? await (await read(req, 24576)).text()
				: url.searchParams.get("input") || "{}",
		);
	} catch (e) {
		return deny(e.status === 413 ? 413 : 400);
	}
	const target = url.origin + "/api/" + brand;
	const response = await route(new Request(target), env, email);
	if (!response.ok) return deny(503);
	const db = await response.json();
	const results = [];
	for (const [index, path] of paths.entries()) {
		const { error, value } = JSON.parse(
			dispatch(
				JSON.stringify({
					db,
					path,
					write,
					input: input?.[index],
					id: crypto.randomUUID(),
					stages: OPEN_DEAL_STAGES,
					since: new Date(Date.now() - 90 * 86400000).toISOString(),
					today: new Date().toISOString().slice(0, 10),
					months: Array.from({ length: 6 }, (_, n) => {
						const d = new Date();
						return new Date(
							Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 5 + n, 1),
						)
							.toISOString()
							.slice(0, 7);
					}),
				}),
			),
		);
		if (error) {
			results.push(failure(path, error));
			continue;
		}
		if (!write) {
			results.push({ result: { data: value } });
			continue;
		}
		const saved = await route(
			new Request(target, {
				method: "POST",
				headers: {
					origin: url.origin,
					"content-type": "application/json",
					"x-crm-action": "write",
				},
				body: JSON.stringify(value),
			}),
			env,
			email,
		);
		const result = await saved.json();
		results.push(
			saved.ok
				? {
						result: {
							data: {
								...value.data,
								...result,
								revision: result.rev,
								slug: brand,
							},
						},
					}
				: failure(path, result.error || "Save failed"),
		);
	}
	return Response.json(results);
}
async function bugdropHealth(req, env, own, mcp) {
	if (!env.BUGDROP) return deny(503);
	try {
		const response = await env.BUGDROP.fetch(
			"https://crm-review.internal/" + own + (mcp ? "/mcp-health" : "/health"),
			{ method: "GET", headers: { "X-CRM-Assertion": req.headers.get("cf-access-jwt-assertion") } },
		);
		if (response.status !== 200) return deny(response.status === 429 ? 429 : response.status === 403 ? 403 : 503);
		const d = JSON.parse(await (await read(response, 4096)).text());
		const count = (n, max = 256) => Number.isSafeInteger(n) && n >= 0 && n <= max;
		const states = ["attention", "delivered", "disabled", "retry", "scheduled"];
		if (!d || Object.keys(d).sort().join(",") !== "archived,attempts,origin,pending,schemaVersion,site,triage,triageEnabled,window" ||
			d.site !== own || d.schemaVersion !== 1 || d.origin !== "unknown" || d.window !== "retained-inventory" ||
			typeof d.triageEnabled !== "boolean" || !count(d.pending) || !count(d.archived) || !count(d.attempts, 1280) ||
			!d.triage || Object.keys(d.triage).sort().join(",") !== states.join(",") ||
			!states.every(k => count(d.triage[k])) || states.reduce((sum, k) => sum + d.triage[k], 0) !== d.pending)
			return deny(503);
		const { delivered, retry, attention, disabled, scheduled } = d.triage;
		if (d.attempts < delivered + retry + 5 * attention || d.attempts > 5 * (delivered + attention) + 4 * retry ||
			(d.triageEnabled ? disabled !== 0 : scheduled !== 0)) return deny(503);
		return Response.json(d);
	} catch { return deny(503); }
}
async function serve(req, env) {
	const url = new URL(req.url);
	if (url.origin !== "https://" + env.CRM_HOST) return deny();
	const own = env.CRM_BRAND;
	if (own && !["webfold", "tascloud"].includes(own)) return deny();
	const mcp = url.pathname === "/mcp";
	if (env.MCP_AUD && env.MCP_AUD === env.ACCESS_AUD) return deny(503);
	if (mcp && (!own || !env.MCP_AUD)) return deny(404);
	const email = await authorize(
		req,
		mcp ? { ...env, ACCESS_AUD: env.MCP_AUD } : env,
	);
	if (!email) return deny();
	if (mcp) return serveMcp(req, env, email, () => bugdropHealth(req, env, own, true));
	if (env.LEGACY)
		env = { ...env, snapshotProof: req.headers.get("cf-access-jwt-assertion") };
	if (
		own === "tascloud" &&
		env.LEGACY &&
		url.pathname === "/api/migration" &&
		req.method === "GET"
	) {
		const r = await route(
			new Request(url.origin + "/api/tascloud"),
			env,
			email,
		);
		if (!r.ok) return deny(r.status);
		return Response.json((await r.json()).migration ?? { verified: false });
	}
	if (own && req.method === "GET" && url.pathname === "/sales")
		return Response.redirect(url.origin + "/" + own + "/sales", 302);
	if (own && req.method === "GET" && url.pathname === "/sales.js")
		return new Response(client, {
			headers: { "content-type": "text/javascript; charset=utf-8" },
		});
	if (own && url.pathname === "/api/sales") {
		const target = url.origin + "/api/" + own + "/sales";
		return route(new Request(target, req), env, email);
	}
	if (own && url.pathname === "/api/bugdrop/health") {
		if (url.search) return deny(400);
		if (req.method !== "GET") return deny(405);
		return bugdropHealth(req, env, own, false);
	}
    const bug = url.pathname.match(/^\/api\/bugdrop(?:\/([a-f0-9]{64})(?:\/(archive))?)?$/);
    if (own && bug) {
        if(!env.BUGDROP)return deny(503);
        const [,id,action]=bug;
        if(url.search&&(id||!/^\?cursor=[a-f0-9]{64}$/.test(url.search)))return deny(400);
        let body;
        if(action){
            if(req.method!=="POST"||req.headers.get("origin")!==url.origin||req.headers.get("x-crm-action")!=="write"||req.headers.get("content-type")!=="application/json")return deny();
            try{body=await (await read(req,1024)).text();JSON.parse(body)}catch{return deny(400)}
        }else if(req.method!=="GET")return deny(405);
        const response=await env.BUGDROP.fetch("https://crm-review.internal/"+own+(id?"/"+id:"")+(action?"/"+action:"")+url.search,{
            method:action?"POST":"GET",headers:{"X-CRM-Assertion":req.headers.get("cf-access-jwt-assertion"),...(action?{"Content-Type":"application/json","X-CRM-Action":"write","Origin":url.origin}:{})},body
        });
        if(!response.ok)return deny(response.status);
        return Response.json(await response.json());
    }
	if (own) {
		const pathBrand = url.pathname.match(
			/^\/(?:api\/(?:trpc\/)?)?(webfold|tascloud)(?:[./]|$)/,
		)?.[1];
		if (pathBrand && pathBrand !== own) return deny(404);
		if (
			!pathBrand &&
			!/^\/(?:api\/|_next\/|[a-zA-Z0-9.-]*$)/.test(url.pathname)
		)
			return deny(404);
	}
	if (!["GET", "POST"].includes(req.method)) return deny(405);
	const record = url.pathname.match(
		/^\/api\/(webfold|tascloud)\/record\/([0-9a-f-]{36})$/,
	);
	if (record && req.method === "GET") {
		const [, brand, id] = record;
		const response = await route(
			new Request(url.origin + "/api/" + brand),
			env,
			email,
		);
		if (!response.ok) return deny(response.status);
		const db = await response.json();
		const row = db.records.find((r) => r.id === id);
		if (!row) return deny(404);
		const review = JSON.parse(
			dispatch(
				JSON.stringify({
					db,
					path: "agent.review",
					stages: OPEN_DEAL_STAGES,
					input: { id },
					today: new Date().toISOString().slice(0, 10),
				}),
			),
		);
		const stages = db.stages.filter((s) => s.record === id);
		if (!stages.length && row.kind === "deal" && row.data.stageChangedAt)
			stages.push({
				rev: 0,
				stage: row.data.stage,
				at: row.data.stageChangedAt,
			});
		return Response.json({
			items: review.value || [],
			stages,
			files: db.files.filter((f) => f.record === id),
			tasks: db.records.filter(
				(t) => t.kind === "activity" && !t.archived && t.data.relatedId === id,
			),
		});
	}
	if (
		/^\/api\/(webfold|tascloud)(?:\/reviews|\/files(?:\/[0-9a-f-]{36})?)?$/.test(
			url.pathname,
		)
	)
		return route(req, env, email);
	const match = url.pathname.match(
		/^\/api\/trpc\/(webfold|tascloud)\/([a-zA-Z.,]+)$/,
	);
	if (match) return rpc(req, env, email, url, match[1], match[2]);
	if (req.method !== "GET") return deny(405);
	if (url.pathname === "/api/me")
		return Response.json({ email, name: email, image: null });
	if (url.pathname === "/")
		return Response.redirect(url.origin + "/" + (own || "webfold"), 302);
	if (url.pathname.startsWith("/api/")) return deny(404);
	return env.ASSETS.fetch(req);
}
export default {
	async scheduled(_event, env) {
		if (!["webfold", "tascloud"].includes(env.CRM_BRAND))
			throw Error("Missing brand");
		const data = await github(env.SALES_ORG);
		const ns = env.WORKSPACES;
		const obj = ns.get(ns.idFromName("crm-v1:" + env.CRM_BRAND), {
			locationHint: "oc",
		});
		const res = await obj.fetch(
			"https://scheduled.invalid/api/" + env.CRM_BRAND + "/sales",
			{
				method: "POST",
				headers: { "x-crm-actor": "scheduler" },
				body: JSON.stringify({ op: "snapshot", data }),
			},
		);
		if (!res.ok) throw Error("Project snapshot failed");
	},
	async fetch(req, env) {
		const r = await serve(req, env);
		const headers = new Headers(r.headers);
		headers.set("cache-control", "private, no-store");
		headers.set("x-content-type-options", "nosniff");
		headers.set("referrer-policy", "no-referrer");
		let body = r.body;
		let scripts = "";
		if (headers.get("content-type")?.startsWith("text/html")) {
			const nonce = crypto.randomUUID();
			scripts = " 'nonce-" + nonce + "'";
			let html = await r.text();

			body = html.replaceAll("<script", '<script nonce="' + nonce + '"');
			for (const name of ["content-length", "etag", "content-encoding"])
				headers.delete(name);
		}
		headers.set(
			"content-security-policy",
			"default-src 'self'; script-src 'self'" +
				scripts +
				"; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
		);
		return new Response(body, { status: r.status, headers });
	},
};

