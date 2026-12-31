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
		for (const path of [
			"",
			"/companies",
			"/contacts",
			"/deals",
			"/settings",
			"/sales",
		]) {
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
test("Edits, stage transitions, activity, review, workspace and private files", async () => {
	for (const brand of ["webfold", "tascloud"]) {
		const write = async (path, input) => {
			const out = await query(path, input, brand, true);
			assert.ok(!out.error, JSON.stringify(out.error));
			return out.result.data;
		};
		const read = async (path, input) =>
			(await query(path, input, brand)).result.data;
		const co = await write("companies.create", { name: "Before" });
		const detail = async (id) =>
			(await send("/api/" + brand + "/record/" + id)).json();
		assert.ok((await detail(co.id)).items.some((x) => x.includes("domain")));
		await write("companies.update", {
			id: co.id,
			revision: 1,
			data: { name: "After", domain: "example.org" },
		});
		assert.equal((await read("companies.byId", { id: co.id })).name, "After");
		assert.ok(
			(
				await query(
					"companies.update",
					{ id: co.id, revision: 1, data: { name: "stale" } },
					brand,
					true,
				)
			).error,
		);
		const deal = await write("deals.create", {
			name: "Deal",
			companyId: co.id,
			stage: "DEMO_BOOKED",
			currency: "AUD",
			amountCents: 1050,
		});
		const original = await read("deals.byId", { id: deal.id });
		await write("deals.update", {
			id: deal.id,
			revision: 1,
			data: { amountCents: 1600 },
		});
		const edited = await read("deals.byId", { id: deal.id });
		assert.equal(edited.stageChangedAt, original.stageChangedAt);
		assert.equal(edited.amountCents, 1600);
		await write("deals.setStage", {
			id: deal.id,
			revision: 2,
			stage: "CLOSED_WON",
		});
		await write("deals.update", {
			id: deal.id,
			revision: 3,
			data: { name: "Renamed" },
		});
		const closed = await read("deals.byId", { id: deal.id });
		assert.equal(closed.stageHistory.length, 2);
		assert.equal(closed.stageHistory[0].at, closed.stageChangedAt);
		assert.equal(
			(await read("dashboard.summary", { scope: "everyone" })).wonThisMonth
				.valueCents,
			1600,
		);
		const root = "/api/" + brand;
		const data = { type: "TASK", name: "Review", relatedId: co.id };
		const task = {
			id: crypto.randomUUID(),
			kind: "activity",
			action: "save",
			data,
			rev: 0,
		};
		assert.equal((await send(root, task)).status, 200);
		assert.equal((await detail(co.id)).tasks[0].data.name, "Review");
		const file = await send(root + "/files", "abc", {
			"x-name": "demo.txt",
			"x-record": co.id,
			"content-type": "text/plain",
		});
		assert.equal(file.status, 201);
		const { id } = await file.json();
		assert.equal((await detail(co.id)).files[0].id, id);
		assert.equal(await (await send(root + "/files/" + id)).text(), "abc");
		assert.equal(
			(await send(root + "/files/" + id, { remove: id })).status,
			200,
		);
		assert.equal((await detail(co.id)).files.length, 0);
		await write("workspace.update", { name: brand, website: "example.org" });
		assert.equal((await read("workspace.get", {})).name, brand);
	}
});
test("Only queued current revisions are reviewable and proposals never create tasks", async () => {
	for (const brand of ["webfold", "tascloud"]) {
		const root = "/api/" + brand;
		const call = async (body) => send(root + "/reviews", body);
		const co = (
			await query(
				"companies.create",
				{ name: "Untrusted name", domain: "private.invalid" },
				brand,
				true,
			)
		).result.data;
		const id = co.id;
		assert.equal(
			(await send(root + "/reviews", { op: "list" }, {}, "")).status,
			403,
		);
		assert.equal(
			(
				await send(
					root + "/reviews",
					{ op: "list" },
					{ origin: "https://example.net" },
				)
			).status,
			403,
		);
		const { job } = await (await call({ op: "queue", id })).json();
		const other = brand === "webfold" ? "tascloud" : "webfold";
		assert.equal(
			(await send("/api/" + other + "/reviews", { op: "read", job })).status,
			409,
		);
		const payload = await (await call({ op: "read", job })).json();
		assert.equal(payload.kind, "company");
		assert.doesNotMatch(JSON.stringify(payload), /Untrusted|private|owner@/);
		assert.equal(
			(await call({ op: "propose", job, decision: "email" })).status,
			400,
		);
		assert.equal(
			(await call({ op: "propose", job, decision: "timeline" })).status,
			200,
		);
		assert.equal(
			(await call({ op: "propose", job, decision: "hold" })).status,
			409,
		);
		assert.equal(
			(await (await send(root + "/record/" + id)).json()).tasks.length,
			0,
		);
		assert.match(
			(await (await call({ op: "status", id })).json()).decision,
			/delivery/,
		);
		const queued = await (await call({ op: "queue", id })).json();
		await query(
			"companies.update",
			{ id, revision: 1, data: { name: "Revision" } },
			brand,
			true,
		);
		assert.equal((await call({ op: "read", job: queued.job })).status, 409);
		const fresh = await (await call({ op: "queue", id })).json();
		assert.equal((await call({ op: "cancel", id })).status, 200);
		assert.equal((await call({ op: "read", job: fresh.job })).status, 409);
	}
});
