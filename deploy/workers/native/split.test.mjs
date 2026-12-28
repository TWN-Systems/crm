import test from "node:test";
import assert from "node:assert/strict";
import { Miniflare } from "miniflare";
import { generateKeyPair, SignJWT, exportJWK } from "jose";
import { randomUUID } from "node:crypto";

process.chdir(new URL("..", import.meta.url).pathname);
const { privateKey, publicKey } = await generateKeyPair("RS256");
const key = { ...(await exportJWK(publicKey)), kid: "local" };
const issuer = "https://fixture.cloudflareaccess.com";
const email = "owner@example.org";
const proof = (aud) =>
	new SignJWT({ email })
		.setProtectedHeader({ alg: "RS256", kid: key.kid })
		.setSubject("operator")
		.setIssuer(issuer)
		.setAudience(aud)
		.setIssuedAt()
		.setExpirationTime("5m")
		.sign(privateKey);
const worker = (name, brand, projectMode = "normal", legacy = true) => ({
	name,
	routes: [name + ".example.org/*"],
	compatibilityDate: "2026-08-01",
	modules: [
		{ type: "ESModule", path: "native/build/worker.mjs" },
		{ type: "CompiledWasm", path: "native/build/crm_edge_bg.wasm" },
		{ type: "CompiledWasm", path: "native/build/crm_workfold_bg.wasm" },
	],
	bindings: {
		MAIL_DOMAIN: name + ".example.org",
		SALES_ORG: "test-org",
		CRM_HOST: name + ".example.org",
		ACCESS_ISSUER: issuer,
		CRM_USERS: email,
		ACCESS_AUD: name,
		MCP_AUD: name + "-mcp",
		SNAPSHOT_AUD: "tascloud",
		...(brand ? { CRM_BRAND: brand } : {}),
	},
	durableObjects: {
		WORKSPACES: { className: "Workspace", useSQLite: true },
		...(name === "tascloud" && legacy
			? {
					LEGACY: {
						className: "Workspace",
						scriptName: "webfold",
						useSQLite: true,
					},
				}
			: {}),
	},
	outboundService: async (req) => {
		const url = new URL(req.url);
		if (url.hostname === "api.github.com") {
			if (url.pathname.includes("/orgs/") && projectMode === "empty") return Response.json([]);
			if (url.pathname.includes("/orgs/") && projectMode === "rate") return Response.json({}, {status:403, headers:{"x-ratelimit-remaining":"0","retry-after":"1200"}});
			if (url.pathname.includes("/orgs/"))
				return Response.json([
					{
						owner: { login: "test-org" },
						name: "example",
						private: false,
						stargazers_count: 22,
						open_issues_count: 2,
					},
				]);
			if (url.pathname.endsWith("/issues"))
				return Response.json([
					{ number: 4, id: 8, title: "Test PR", pull_request: {} },
				]);
			return Response.json([]);
		}
		return Response.json({ keys: [key] });
	},
});
test("separate hosts, migration, owner proof and read-only MCP", async () => {
	const mf = new Miniflare({
		workers: [worker("webfold"), worker("tascloud", "tascloud")],
	});
	const send = async (name, path, body, aud = name) => {
		const origin = "https://" + name + ".example.org";
		return mf.dispatchFetch(origin + path, {
			redirect: "manual",
			method: body ? "POST" : "GET",
			headers: {
				origin,
				"content-type": "application/json",
				"cf-access-jwt-assertion": await proof(aud),
				"x-crm-action": "write",
			},
			body: body ? JSON.stringify(body) : undefined,
		});
	};
	try {
		const save = {
			action: "save",
			id: randomUUID(),
			kind: "company",
			rev: 0,
			data: { name: "Private fixture" },
		};
		assert.equal((await send("webfold", "/api/tascloud", save)).status, 200);
		await mf.setOptions({
			workers: [worker("webfold", "webfold"), worker("tascloud", "tascloud")],
		});
		for (const [brand, other] of [
			["webfold", "tascloud"],
			["tascloud", "webfold"],
		]) {
			const base = "/api/" + brand;
			const checkStatus = async () =>
				JSON.parse(
					(
						await (
							await send(
								brand,
								"/mcp",
								{
									jsonrpc: "2.0",
									id: 48,
									method: "tools/call",
									params: { name: "workspace_status" },
								},
								brand + "-mcp",
							)
						).json()
					).result.content[0].text,
				);
			if (brand === "tascloud") {
				const first = await checkStatus();
				assert.equal(first.ready, false);
				assert.equal(first.authenticated, true);
				assert.equal(first.url, "https://tascloud.example.org/tascloud");
			}
			assert.equal((await send(brand, base, null, other)).status, 403);
			for (const path of [
				"/" + other,
				"/api/" + other,
				"/api/trpc/" + other + "/companies.list",
				"/api/" + other + "/reviews",
			])
				assert.equal((await send(brand, path)).status, 404);
			assert.equal(
				(await send(brand, "/")).headers.get("location"),
				"https://" + brand + ".example.org/" + brand,
			);
			const res = await send(brand, base);
			assert.equal(res.status, 200);
			const data = await res.json();
			assert.equal(data.records.length, brand === "tascloud" ? 1 : 0);
			if (data.records.length) assert.equal(data.records[0].id, save.id);
			const call = {
				jsonrpc: "2.0",
				id: 1,
				method: "tools/call",
				params: { name: "workspace_counts", arguments: {} },
			};
			assert.equal((await send(brand, "/mcp", call)).status, 403);
			assert.equal(
				(await send(brand, "/mcp", call, other + "-mcp")).status,
				403,
			);
			const result = await (
				await send(brand, "/mcp", call, brand + "-mcp")
			).json();
			assert.equal(
				JSON.parse(result.result.content[0].text).counts.company,
				data.records.length,
			);
			const rpc = async (method, params = {}) =>
				(
					await (
						await send(
							brand,
							"/mcp",
							{ jsonrpc: "2.0", id: 4, method, params },
							brand + "-mcp",
						)
					).json()
				).result;
			assert.equal(
				(await rpc("initialize", { protocolVersion: "2025-06-18" })).serverInfo
					.name,
				"crm-" + brand,
			);
			assert.deepEqual(
				(await rpc("tools/list")).tools.map((t) => t.name),
				[
					"workspace_status",
					"pipeline_summary",
					"list_reviews",
					"read_review",
					"workspace_counts",
				],
			);
			if (brand === "tascloud") {
				assert.equal((await checkStatus()).ready, true);
				const summary = await rpc("tools/call", { name: "pipeline_summary" });
				assert.deepEqual(JSON.parse(summary.content[0].text), {
					brand,
					stages: [],
					pendingActivities: 0,
				});
				const check = await (await send(brand, "/api/migration")).json();
				assert.equal(check.verified, true);
				assert.deepEqual(check.counts, {
					records: 1,
					history: 1,
					files: 0,
					stages: 0,
					profile: 0,
				});
				assert.deepEqual(
					JSON.parse(result.result.content[0].text).migration,
					check,
				);
				const { job } = await (
					await send(brand, base + "/reviews", { op: "queue", id: save.id })
				).json();
				const review = await rpc("tools/call", {
					name: "read_review",
					arguments: { job },
				});
				assert.equal(JSON.parse(review.content[0].text).job, job);
				assert.ok(!review.content[0].text.includes("Private fixture"));
				assert.deepEqual(
					await (await send(brand, "/api/migration")).json(),
					check,
				);
			}
			assert.equal((await send(brand, "/sales")).status, 200);
			const msg = {
				id: "example",
				message_id: "example",
				folder_id: "inbox",
				sender: "buyer@example.org",
				subject: "Pricing",
				body: "<b>Hello</b>",
				recipient: "hello@" + brand + ".example.org",
			};
			const saveMail = { op: "import", brand, rows: [msg] };
			assert.equal(
				(await send(brand, "/api/sales", { ...saveMail, brand: other })).status,
				400,
			);
			assert.equal(
				(await (await send(brand, "/api/sales", saveMail)).json()).added,
				1,
			);
			assert.equal(
				(await (await send(brand, "/api/sales", saveMail)).json()).added,
				0,
			);
			assert.equal(
				(await send(brand, "/api/sales", { op: "sync" })).status,
				200,
			);
			assert.equal(
				(await send(brand, "/api/sales", { op: "sync" })).status,
				429,
			);
			const metrics = {
				op: "metrics",
				brand,
				rows: [{ project: "Test", day: "2025-01-01", visits: 12 }],
			};
			assert.equal((await send(brand, "/api/sales", metrics)).status, 200);
			assert.equal(
				(
					await send(brand, "/api/sales", {
						...metrics,
						rows: [{ ...metrics.rows[0], uptime: 300 }],
					})
				).status,
				400,
			);
			const data2 = await (await send(brand, "/api/sales")).json();
			assert.equal(data2.metrics[0].visits, 12);
			assert.equal(data2.current.items[0].kind, "pull");
			assert.equal(data2.trends[0].stars, 22);
			assert.equal(data2.inbox[0].lane, "sales");
			assert.equal(data2.inbox[0].body, "Hello");
			const input = { op: "handoff", kind: "sales", id: data2.inbox[0].ref };
			const wo = await (await send(brand, "/api/sales", input)).json();
			assert.equal(wo.venture_ref, "crm:" + brand + ":sales:" + input.id);
			assert.equal(wo.steps.length, 0);
			assert.equal(
				(await (await send(brand, "/api/sales", input)).json()).id,
				wo.id,
			);
			assert.equal(
				(await send(brand, "/api/sales", { op: "send" })).status,
				403,
			);
			call.params.name = "send";
			assert.equal(
				(await (await send(brand, "/mcp", call, brand + "-mcp")).json()).error
					.code,
				-32602,
			);
		}
	} finally {
		await mf.dispose();
	}
});


test("manual public project sync distinguishes empty sources and provider throttle in separate desks", async () => {
	const mf = new Miniflare({
		workers: [worker("webfold","webfold","empty",false),worker("tascloud","tascloud","rate",false)],
	});
	const send = async (brand, body) => {
		const origin = "https://" + brand + ".example.org";
		return mf.dispatchFetch(origin + "/api/sales", {
			redirect:"manual",method:body?"POST":"GET",
			headers:{origin,"content-type":"application/json","cf-access-jwt-assertion":await proof(brand),"x-crm-action":"write"},
			body:body?JSON.stringify(body):undefined,
		});
	};
	try {
		const wrong=await send("webfold",{op:"sync",brand:"tascloud"});
		assert.equal(wrong.status,400);
		assert.equal((await wrong.json()).code,"sync_invalid_scope");
		assert.equal((await send("webfold",{op:"sync",brand:"webfold"})).status,200);
		const empty=await (await send("webfold")).json();
		assert.equal(empty.brand,"webfold");
		assert.deepEqual(empty.current.projects,[]);
		assert.equal(empty.sync.lastStatus,"saved");
		const limited=await send("tascloud",{op:"sync"});
		assert.equal(limited.status,429);
		assert.equal((await limited.json()).code,"github_rate_limited");
		const failed=await (await send("tascloud")).json();
		assert.equal(failed.brand,"tascloud");
		assert.equal(failed.current,null);
		assert.equal(failed.sync.lastCode,"github_rate_limited");
		assert.equal((await (await send("tascloud",{op:"sync"})).json()).code,"sync_cooldown");
		assert.equal((await (await send("webfold")).json()).sync.lastStatus,"saved");
	} finally {
		await mf.dispose();
	}
});
