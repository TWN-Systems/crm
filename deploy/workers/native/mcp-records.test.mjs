import test from "node:test";
import assert from "node:assert/strict";
import { Miniflare } from "miniflare";
import { generateKeyPair, SignJWT, exportJWK } from "jose";
import { exerciseRecordTools } from "./mcp-records.contract.mjs";

process.chdir(new URL("..", import.meta.url).pathname);
const { privateKey, publicKey } = await generateKeyPair("RS256");
const key = { ...(await exportJWK(publicKey)), kid: "local-mcp-fixture" };
const issuer = "https://fixture.cloudflareaccess.com";
const proof = (aud, email = "operator@example.org") =>
	new SignJWT({ email })
		.setProtectedHeader({ alg: "RS256", kid: key.kid })
		.setSubject("synthetic-operator")
		.setIssuer(issuer)
		.setAudience(aud)
		.setIssuedAt()
		.setExpirationTime("5m")
		.sign(privateKey);
const instances = {
	webfold: { brand: "webfold", mode: "read-write" },
	tascloud: { brand: "tascloud", mode: "read-write" },
	readonly: { brand: "webfold", mode: "read" },
	disabled: { brand: "webfold" },
};
const worker = (name, { brand, mode }) => ({
	name,
	routes: [name + ".example.org/*"],
	compatibilityDate: "2026-08-01",
	modules: [
		{ type: "ESModule", path: "native/build/worker.mjs" },
		{ type: "CompiledWasm", path: "native/build/crm_edge_bg.wasm" },
		{ type: "CompiledWasm", path: "native/build/crm_workfold_bg.wasm" },
	],
	bindings: {
		CRM_BRAND: brand,
		CRM_HOST: name + ".example.org",
		ACCESS_ISSUER: issuer,
		CRM_USERS: "operator@example.org",
		ACCESS_AUD: name,
		MCP_AUD: name + "-mcp",
		...(mode ? { CRM_MCP_RECORDS: mode } : {}),
	},
	durableObjects: { WORKSPACES: { className: "Workspace", useSQLite: true } },
	outboundService: async (req) => {
		assert.equal(
			req.url,
			issuer + "/cdn-cgi/access/certs",
			"the test permits only the synthetic JWKS response",
		);
		return Response.json({ keys: [key] });
	},
});
test("actual Worker CRM records MCP: brand/audience/write mode, CAS, tasks and notes", async () => {
	const mf = new Miniflare({
		workers: Object.entries(instances).map(([name, options]) =>
			worker(name, options),
		),
	});
	const send = async (name, body, options = {}) => {
		const origin = "https://" + name + ".example.org";
		const headers = { "content-type": "application/json" };
		if (options.origin) headers.origin = options.origin;
		if (!options.anonymous)
			headers["cf-access-jwt-assertion"] = await proof(
				options.aud ?? name + "-mcp",
				options.email,
			);
		return mf.dispatchFetch(origin + "/mcp", {
			method: "POST",
			headers,
			body: JSON.stringify(body),
			redirect: "manual",
		});
	};
	const seed = async (id) => {
		const origin = "https://readonly.example.org";
		const res = await mf.dispatchFetch(origin + "/api/webfold", {
			method: "POST",
			headers: {
				origin,
				"content-type": "application/json",
				"x-crm-action": "write",
				"cf-access-jwt-assertion": await proof("readonly"),
			},
			body: JSON.stringify({
				action: "save",
				id,
				rev: 0,
				kind: "company",
				data: { name: "Read-only fixture" },
			}),
		});
		assert.equal(res.status, 200);
	};
	const browserWrite = async (body) => {
		const origin = "https://webfold.example.org";
		return mf.dispatchFetch(origin + "/api/webfold", {
			method:"POST",
			headers:{origin,"content-type":"application/json","x-crm-action":"write",
				"x-crm-unique-company-domain":"1",
				"cf-access-jwt-assertion":await proof("webfold")},
			body:JSON.stringify(body),
		});
	};
	try {
		await exerciseRecordTools(send, seed, browserWrite);
	} finally {
		await mf.dispose();
	}
});
