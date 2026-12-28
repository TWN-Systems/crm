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
				? { result: { data: { ...value.data, ...result } } }
				: failure(path, result.error || "Save failed"),
		);
	}
	return Response.json(results);
}
async function serve(req, env) {
	const url = new URL(req.url);
	if (url.origin !== "https://" + env.CRM_HOST) return deny();
	const email = await authorize(req, env);
	if (!email) return deny();
	if (!["GET", "POST"].includes(req.method)) return deny(405);
	const match = url.pathname.match(
		/^\/api\/trpc\/(webfold|tascloud)\/([a-zA-Z.,]+)$/,
	);
	if (match) return rpc(req, env, email, url, match[1], match[2]);
	if (req.method !== "GET") return deny(405);
	if (url.pathname === "/api/me")
		return Response.json({ email, name: email, image: null });
	if (url.pathname === "/")
		return Response.redirect(url.origin + "/webfold", 302);
	if (url.pathname.startsWith("/api/")) return deny(404);
	return env.ASSETS.fetch(req);
}
export default {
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
			body = (await r.text()).replaceAll(
				"<script",
				'<script nonce="' + nonce + '"',
			);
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
