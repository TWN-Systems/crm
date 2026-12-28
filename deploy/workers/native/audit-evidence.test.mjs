import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import assert from "node:assert/strict";
import { prepare, review, visible } from "./audit-evidence.mjs";

const fixture = {
	schema: "au-audit-v1",
	brand: "webfold",
	domain: "fixture.com.au",
	digest: "a".repeat(64),
	find: 80,
	read: 70,
	snapshot: "test",
	measured: "2026-01-01T00:00:00.000Z",
};
function setup() {
	const db = new DatabaseSync(":memory:");
	db.exec(
		"CREATE TABLE records(id TEXT,rev INTEGER,archived INTEGER,kind TEXT,data TEXT)",
	);
	const insert = (id, domain) =>
		db
			.prepare("INSERT INTO records VALUES(?,2,0,'company',?)")
			.run(id, JSON.stringify({ domain, name: "Test" }));
	let writes = 0;
	const store = {
		env: { CRM_BRAND: "webfold" },
		db: { exec: (sql, ...args) => db.prepare(sql).run(...args) },
		rows: (sql, ...args) => db.prepare(sql).all(...args),
		store: { transactionSync: (f) => f() },
		audit: () => writes++,
	};
	prepare(store);
	const call = (e = {}, input = {}, actor = "owner") =>
		review(
			store,
			"webfold",
			{
				op: "auditAttach",
				evidence: { ...fixture, ...e },
				id: "x",
				rev: 2,
				...input,
			},
			actor,
		);
	return { call, insert, store, db, writes: () => writes };
}
test("preview, retry, conflicting observation and stale company", async () => {
	const { insert, call, store, writes, db } = setup();
	insert("x", "Fixture.com.au");
	assert.equal((await call({}, { op: "auditPreview" }).json()).id, "x");
	assert.equal(writes(), 0);
	assert.equal((await call().json()).added, true);
	assert.equal((await call().json()).added, false);
	assert.equal(call({ find: 20 }).status, 409);
	assert.equal(call({ measured: "2025-12-31T00:00:00.000Z" }).status, 409);
	assert.equal(call({}, { rev: 1 }).status, 409);
	assert.equal(writes(), 1);
	assert.equal(visible(store)[0].seo, 80);
	db.exec("UPDATE records SET archived=1");
	assert.equal(visible(store).length, 0);
	assert.equal(call().status, 409);
});
test("no fuzzy join, creation or ambiguous match", () => {
	const { insert, call, writes } = setup();
	assert.equal(call().status, 409);
	insert("x", "www.fixture.com.au");
	assert.equal(call().status, 409);
	insert("y", fixture.domain);
	insert("z", fixture.domain);
	assert.equal(call().status, 409);
	assert.equal(writes(), 0);
});
test("reject foreign brand, scheduler and undocumented fields", () => {
	const { insert, call, writes } = setup();
	insert("x", fixture.domain);
	assert.equal(call({ brand: "tascloud" }).status, 403);
	assert.equal(call({}, {}, "scheduler").status, 403);
	for (const change of [
		{ email: "example" },
		{ domain: "com.au" },
		{ find: 101 },
		{ read: null },
		{ digest: "" },
		{ measured: "2999-01-01T00:00:00.000Z" },
	])
		assert.equal(call(change).status, 422);
	assert.equal(writes(), 0);
});
