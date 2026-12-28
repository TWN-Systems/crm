import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Miniflare } from "miniflare";
import { generateKeyPair, SignJWT, exportJWK } from "jose";
import { randomUUID } from "node:crypto";
const { privateKey, publicKey } = await generateKeyPair("RS256");
const jwk = { ...(await exportJWK(publicKey)), kid: "test" };
const host = "crm.example.org",
  origin = "https://" + host;
const issuer = "https://fixture.cloudflareaccess.com";
const email = "owner@example.org";
const sign = (user = email, aud = "example", exp = "10m") =>
  new SignJWT({ email: user })
    .setProtectedHeader({ alg: "RS256", kid: "test" })
    .setSubject("fixture")
    .setIssuer(issuer)
    .setAudience(aud)
    .setIssuedAt()
    .setExpirationTime(exp)
    .sign(privateKey);
const token = await sign();
export const mf = new Miniflare({
  ...(process.env.NATIVE_UI ? {
    modules: [
      {type:"ESModule",path:"native/build/worker.mjs"},
      {type:"CompiledWasm",path:"native/build/crm_edge_bg.wasm"},{type:"CompiledWasm",path:"native/build/crm_workfold_bg.wasm"},
    ],
    assets: {directory:"native/.next-source/out",binding:"ASSETS",routerConfig:{has_user_worker:true,invoke_user_worker_ahead_of_assets:true}},
  } : {modules: true,script: readFileSync("dist/worker.mjs", "utf8")}),
  compatibilityDate: "2026-08-01",
  bindings: {
    ACCESS_ISSUER: issuer,
    ACCESS_AUD: "example",
    CRM_USERS: email,
    CRM_HOST: host,
  },
  durableObjects: { WORKSPACES: { className: "Workspace", useSQLite: true } },
  r2Buckets: ["FILES"],
  outboundService: async (req) => {
    assert.equal(req.url, issuer + "/cdn-cgi/access/certs");
    return Response.json({ keys: [jwk] });
  },
});
export const send = (path, body, headers = {}, auth = token) =>
  mf.dispatchFetch(origin + path, {
    method: body ? "POST" : "GET",
    headers: {
      "cf-access-jwt-assertion": auth,
      ...(body
        ? {
            "content-type": "application/json",
            origin,
            "x-crm-action": "write",
          }
        : {}),
      ...headers,
    },
    body: body
      ? typeof body === "string"
        ? body
        : JSON.stringify(body)
      : undefined,
  });
const url = "/api/tascloud";
if (!process.env.LOCAL_UI) {
  test.after(() => mf.dispose());
  test("Access verifies identity, token expiry, audience, signature and origin", async () => {
    for (const t of [
      "",
      await sign("other@example.org"),
      await sign(email, "other"),
      await sign(email, "example", "-1m"),
      "invalid",
    ])
      assert.equal((await send("/", null, {}, t)).status, 403);
    assert.equal((await send("/")).status, 200);
    assert.equal(
      (await send(url, {}, { origin: "https://other.example" })).status,
      403,
    );
    assert.equal((await send("/api/other")).status, 404);
  });
  test("companies, addresses, deals, notes, revisions, isolation, attachments and archive", async () => {
    const companyId = randomUUID(),
      contactId = randomUUID();
    const row = (kind, data, id = randomUUID()) => ({
      action: "save",
      kind,
      id,
      rev: 0,
      data,
    });
    const save = async (item, status = 200, brand = url) => {
      const res = await send(brand, item);
      assert.equal(res.status, status, await res.text());
    };
    const company = row("company", { name: "Test company" }, companyId);
    await save(company);
    await save(company, 409);
    const contact = row(
      "contact",
      { companyId, firstName: "Test", email: "person@example.org" },
      contactId,
    );
    await save(contact, 409, "/api/webfold");
    await save(contact);
    await save({ ...contact, id: randomUUID() }, 409);
    const deal = row("deal", {
      companyId,
      contactId,
      name: "Trial",
      amount: "142.75",
      stage: "DEMO_BOOKED",
    });
    await save({ ...deal, data: { ...deal.data, amount: "1e9" } }, 400);
    await save(deal);
    await save({
      ...deal,
      rev: 1,
      data: { ...deal.data, stage: "CLOSED_WON" },
    });
    const note = row("activity", {
      name: "Check source",
      type: "TASK",
      relatedId: deal.id,
      done: "yes",
    });
    await save(note);
    const state = await (await send(url)).json();
    assert.equal(state.records.length, 4);
    const d = state.records.find((r) => r.id === deal.id);
    assert.equal(d.data.baseAmount, "142.75");
    assert.ok(d.data.closedAt);
    assert.deepEqual((await (await send("/api/webfold")).json()).records, []);
    await save({ ...company, rev: 1, action: "archive" }, 409);
    await save({ ...note, rev: 1, action: "archive" });
    await save({ ...note, rev: 2, action: "restore" });
    const headers = {
      "x-name": "sample.txt",
      "x-record": companyId,
      "content-type": "text/plain",
    };
    const attachment = await send(url + "/files", "hello", headers);
    assert.equal(attachment.status, 201);
    const { id } = await attachment.json();
    assert.equal(await (await send(url + "/files/" + id)).text(), "hello");
    assert.equal((await send("/api/webfold/files/" + id)).status, 404);
    assert.equal(
      (await send(url + "/files/" + id, { remove: id })).status,
      200,
    );
    assert.equal((await send(url + "/files/" + id)).status, 404);
    assert.equal(
      (await send(url + "/files", "x".repeat(5000001), headers)).status,
      413,
    );
  });
}

test("one gigabyte per brand includes pending uploads and rejects overages before R2", async () => {
  const { Workspace } = await import("./dist/worker.mjs");
  const { DatabaseSync } = await import("node:sqlite");
  for (const brand of ["webfold", "tascloud"]) {
    const db = new DatabaseSync(":memory:");
    const sql = {
      exec(query, ...args) {
        if (!args.length && query.startsWith("CREATE")) return db.exec(query);
        const values = db.prepare(query).all(...args);
        return { toArray: () => values };
      },
    };
    let writes = 0;
    const ws = new Workspace(
      { storage: { sql } },
      {
        FILES: {
          put: async () => {
            writes++;
          },
        },
      },
    );
    const id = randomUUID();
    db.prepare("INSERT INTO records VALUES(?,?,?,?,?,?,?)").run(
      id,
      "company",
      "{}",
      1,
      0,
      "now",
      "user",
    );
    db.prepare("INSERT INTO files VALUES(?,?,?,?,0,?)").run(
      randomUUID(),
      id,
      "pending",
      999999999,
      "now",
    );
    const upload = (body) =>
      ws.fetch(
        new Request(origin + "/api/" + brand + "/files", {
          method: "POST",
          body,
          headers: {
            "x-crm-actor": email,
            "x-record": id,
            "x-name": "test.txt",
          },
        }),
      );
    assert.equal((await upload("a")).status, 201);
    assert.equal((await upload("b")).status, 413);
    assert.equal(writes, 1);
    db.close();
  }
});
