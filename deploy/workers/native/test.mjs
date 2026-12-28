import assert from "node:assert/strict";
import test from "node:test";
process.chdir(new URL("..", import.meta.url).pathname);
process.env.NATIVE_UI = "1";
process.env.LOCAL_UI = "1";
const { mf, send } = await import("../test.mjs");
test.after(() => mf.dispose());
const query = async (
	method,
	input,
	brand = "tascloud",
	write = false,
	headers = {},
) => {
	const path = "/api/trpc/" + brand + "/" + method + "?batch=1";
	const data = JSON.stringify({ 0: input });
	const r = await send(
		path + (write ? "" : "&input=" + encodeURIComponent(data)),
		write ? data : null,
		headers,
	);
	assert.equal(r.status, 200);
	return (await r.json())[0];
};
test("Access protects the static app, record creation, and reads", async () => {
	for (const url of [
		"/webfold",
		"/api/me",
		"/api/trpc/webfold/companies.list?batch=1",
	])
		assert.equal((await send(url, null, {}, "")).status, 403);
	assert.equal(
		(
			await send(
				"/api/trpc/webfold/companies.create?batch=1",
				{ 0: { name: "Fail" } },
				{ origin: "https://example.org" },
			)
		).status,
		403,
	);
	assert.ok((await query("companies.create", { name: "Fail" })).error);
	assert.ok((await query("companies.list", {}, "webfold", true)).error);
});
test("Original tables and dashboard read isolated SQLite records through Rust", async () => {
	const create = async (method, input) =>
		(await query(method, input, "tascloud", true)).result.data;
	const co = await create("companies.create", { name: "Test account" });
	await create("contacts.create", { firstName: "Example", companyId: co.id });
	await create("deals.create", {
		companyId: co.id,
		name: "Test deal",
		currency: "AUD",
		amountCents: 1529,
		stage: "DEMO_BOOKED",
	});
	assert.equal(
		(await query("companies.options", { q: "account" })).result.data[0].id,
		co.id,
	);
	assert.equal(
		(await query("companies.list", { q: "missing" })).result.data.total,
		0,
	);
	assert.equal(
		(await query("deals.list", { stage: ["CLOSED_WON"] })).result.data.total,
		0,
	);
	const detail = (await query("companies.byId", { id: co.id })).result.data;
	assert.deepEqual(detail.fields, []);
	assert.equal(detail.enrichmentStatus, "SKIPPED");
	assert.equal(detail.contacts.length, 1);
	assert.equal(detail.deals[0].amountCents, 1529);
	assert.equal(
		(await query("dashboard.summary", { scope: "me" })).result.data.pipeline
			.totalCents,
		1529,
	);
	assert.equal(
		(await query("companies.list", {}, "webfold")).result.data.total,
		0,
	);
	assert.ok((await query("companies.byId", { id: co.id }, "webfold")).error);
	assert.ok(
		(
			await query(
				"deals.create",
				{ currency: "USD", companyId: co.id },
				"tascloud",
				true,
			)
		).error,
	);
});
test("Both original workspaces serve protected Next.js pages", async () => {
	for (const brand of ["webfold", "tascloud"]) {
		for (const path of ["", "/companies", "/contacts", "/deals"]) {
			const r = await send("/" + brand + path);
			assert.equal(r.status, 200);
			const html = await r.text();
			const nonce = r.headers
				.get("content-security-policy")
				.match(/'nonce-([^']+)'/)[1];
			assert.ok(html.includes('<script nonce="' + nonce + '"'));
			assert.match(html, /_next\/static/);
			assert.equal(r.headers.get("cache-control"), "private, no-store");
		}
	}
});
