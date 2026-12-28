import { sales } from "./native/sales.js";
import { refreshProjects } from "./native/project-sync.js";
import { restore, snapshot } from "./native/split.js";
import {reviewRequest} from "./native/reviews.js";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { fields, kinds, stages, types, isClosedStage } from "./model.js";

const brands = ["tascloud", "webfold"];
const keys = new Map();
const json = (data, status = 200) => Response.json(data, { status });
const issue = (status, message) => {
  throw json({ error: message }, status);
};
const guard = (test, status = 400, message = "Invalid request") => {
  if (!test) issue(status, message);
};
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const text = (s, n = 160) => {
  guard(typeof s === "string" && s.length <= n && !s.includes("\0"));
  return s.trim();
};
// Explicit company DNS identity, not inferred from a display name or website.
// Do not collapse different subdomains or assume registrable-domain ownership.
function canonicalCompanyDomain(value) {
  if (typeof value !== "string") return null;
  const domain = value.trim().toLowerCase().replace(/\.$/, "");
  if (!domain || domain.length > 180 ||
      !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(domain) ||
      !/[a-z]/.test(domain.split(".").at(-1)) ||
      domain.split(".").some(label => label.length > 63 ||
        label.startsWith("-") || label.endsWith("-"))) return null;
  return domain;
}
const validate = (kind, data) => {
  guard(
    kinds.includes(kind) &&
      data &&
      typeof data === "object" &&
      !Array.isArray(data),
  );
  guard(Object.keys(data).every((k) => fields[kind].includes(k)));
  const row = {};
  for (const k of fields[kind])
    row[k] = text(data[k] ?? "", k === "description" ? 4000 : 180);
  guard(row.name || row.firstName, 400, "A name is required");
  for(const key of ["website","linkedinUrl","twitterUrl","githubUrl"]){
    if(row[key]){
      const value=row[key].includes("://")?row[key]:"https://"+row[key];
      guard(URL.canParse(value)&&["http:","https:"].includes(new URL(value).protocol),400,"Invalid website");
      row[key]=value;
    }
  }
  if (row.domain)
    guard(
      /^[a-z0-9.-]+$/i.test(row.domain),
      400,
      "Enter a domain without a URL path",
    );
  if (row.email)
    guard(
      /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(row.email),
      400,
      "Enter a valid email address",
    );
  if (kind === "deal") {
    guard(
      stages.includes(row.stage) && uuid.test(row.companyId),
      400,
      "Choose a company and stage",
    );
    guard(
      !row.amount || /^\d{1,10}(?:\.\d{1,2})?$/.test(row.amount),
      400,
      "Enter a positive AUD amount with up to two decimals",
    );
    row.currency = "AUD";
    row.baseCurrency = "AUD";
    row.baseAmount = row.amount || null;
  }
  if (kind === "activity")
    guard(types.includes(row.type) && ["", "yes"].includes(row.done));
  for (const v of [row.due, row.expectedCloseDate])
    if (v)
      guard(
        /^\d{4}-\d\d-\d\d$/.test(v) &&
          Number.isFinite(Date.parse(v)) &&
          new Date(v).toISOString().startsWith(v),
      );
  return row;
};
export async function read(req, limit) {
  const reader = req.body?.getReader();
  guard(reader);
  const parts = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      issue(413, "File or request exceeds the limit");
    }
    parts.push(value);
  }
  guard(size > 0);
  return new Blob(parts);
}
function unpack(row) {
  return { ...row, data: JSON.parse(row.data) };
}
export class Workspace {
  constructor(ctx, env) {
    this.id = ctx.id;
    this.db = ctx.storage.sql;
    this.store = ctx.storage;
    this.env = env;
    this.db
      .exec(`CREATE TABLE IF NOT EXISTS records(id TEXT PRIMARY KEY,kind TEXT NOT NULL,data TEXT NOT NULL,rev INTEGER NOT NULL,archived INTEGER NOT NULL,updated TEXT NOT NULL,owner TEXT NOT NULL);
 CREATE UNIQUE INDEX IF NOT EXISTS contact_email ON records(lower(json_extract(data,'$.email'))) WHERE kind='contact' AND archived=0 AND json_extract(data,'$.email')!='';
 CREATE TABLE IF NOT EXISTS history(seq INTEGER PRIMARY KEY,record TEXT,action TEXT,at TEXT,actor TEXT);
 CREATE TABLE IF NOT EXISTS reviews(record TEXT,actor TEXT,rev INTEGER,job TEXT UNIQUE,expires INTEGER,task TEXT,decision TEXT,PRIMARY KEY(record,actor));
 CREATE TABLE IF NOT EXISTS profile(id INTEGER PRIMARY KEY,name TEXT,website TEXT);
 CREATE TABLE IF NOT EXISTS stages(record TEXT,rev INTEGER,stage TEXT,at TEXT,actor TEXT,reason TEXT,PRIMARY KEY(record,rev));
 CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY,record TEXT,name TEXT,size INTEGER,ready INTEGER,created TEXT);`);
  }
  rows(sql, ...args) {
    return this.db.exec(sql, ...args).toArray();
  }
  one(id) {
    return this.rows("SELECT * FROM records WHERE id=?", id)[0];
  }
  audit(id, action, actor) {
    this.db.exec(
      "INSERT INTO history(record,action,at,actor) VALUES(?,?,?,?)",
      id,
      action,
      new Date().toISOString(),
      actor,
    );
  }
  save(input, actor, uniqueCompanyDomain = false) {
    if (uniqueCompanyDomain)
      guard(input.action === "save" && input.kind === "company" && input.rev === 0);
    if(input.action==="workspace"){
      const name=text(input.name,100),website=text(input.website,180).replace(/^https:\/\//i,"").replace(/\/$/,"").toLowerCase();
      guard(name && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(website),400,"Enter a workspace name and website domain");
      this.db.exec("INSERT OR REPLACE INTO profile VALUES(1,?,?)",name,website);
      this.audit("workspace","update",actor);
      return json({name,website});
    }
    const { kind, id, rev, action } = input;
    guard(
      uuid.test(id) &&
        typeof id === "string" &&
        Number.isSafeInteger(rev) &&
        rev >= 0,
    );
    const prior = this.one(id);
    guard(
      (prior?.rev ?? 0) === rev,
      409,
      "Record changed. Refresh before saving.",
    );
    const now = new Date().toISOString();
    if (action === "archive" || action === "restore") {
      guard(
        prior && prior.archived === (action === "archive" ? 0 : 1),
        409,
        "Already changed",
      );
      if (action === "archive") {
        const refs = this.rows(
          "SELECT id FROM records WHERE archived=0 AND (json_extract(data,'$.companyId')=? OR json_extract(data,'$.contactId')=? OR json_extract(data,'$.relatedId')=?) LIMIT 1",
          id,
          id,
          id,
        );
        guard(!refs.length, 409, "Archive or reassign linked records first");
      } else this.links(JSON.parse(prior.data));
      this.db.exec(
        "UPDATE records SET archived=?,rev=rev+1,updated=? WHERE id=?",
        action === "archive" ? 1 : 0,
        now,
        id,
      );
    } else {
      guard(
        action === "save" &&
          (!prior || (!prior.archived && prior.kind === kind)),
      );
      if (
        kind === "contact" &&
        prior &&
        typeof input.data?.companyId === "string" &&
        JSON.parse(prior.data).companyId !== input.data.companyId
      ) {
        const linked = this.rows(
          "SELECT id FROM records WHERE kind='deal' AND archived=0 AND json_extract(data,'$.contactId')=? AND json_extract(data,'$.companyId')<>? LIMIT 1",
          id,
          input.data?.companyId || "",
        );
        guard(!linked.length, 409, "Reassign the linked deal first");
      }
      if (!prior)
        guard(
          this.rows("SELECT count(*) AS n FROM records")[0].n < 1000,
          409,
          "Workspace record limit reached",
        );
      const row = validate(kind, input.data);
      if (uniqueCompanyDomain) {
        guard(!prior, 409, "Record already exists");
        const domain = canonicalCompanyDomain(row.domain);
        guard(domain, 400, "An explicit company DNS domain is required");
        // Runs inside the same transaction as insertion and audit. Include
        // archived rows and pre-existing duplicate rows; never pick a winner.
        // The existing workspace cap bounds this scan.
        const existing = this.rows(
          "SELECT json_extract(data,'$.domain') AS domain FROM records WHERE kind='company'"
        );
        guard(!existing.some(item => canonicalCompanyDomain(item.domain) === domain),
          409, "Company domain already exists; review existing records");
        row.domain = domain;
      }
      this.links(row);
      if (kind === "deal") {
        const prev = prior && JSON.parse(prior.data);
        if(prev && prev.stageChangedAt){
          this.db.exec("INSERT OR IGNORE INTO stages SELECT ?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM stages WHERE record=?)",id,0,prev.stage,prev.stageChangedAt,null,prev.closedReason??null,id);
        }
        if(prev?.stage!==row.stage){
          this.db.exec("INSERT INTO stages VALUES(?,?,?,?,?,?)",id,rev+1,row.stage,now,actor,row.closedReason||null);
        }
        row.stageChangedAt =
          prev?.stage === row.stage ? prev.stageChangedAt : now;
        row.closedAt = isClosedStage(row.stage) ? prev?.stage === row.stage ? prev.closedAt : now : null;
      }
      this.db.exec(
        "INSERT INTO records VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,rev=excluded.rev,updated=excluded.updated",
        id,
        kind,
        JSON.stringify(row),
        rev + 1,
        0,
        now,
        actor,
      );
    }
    this.audit(id, action, actor);
    return json({ id, rev: rev + 1 });
  }
  links(data) {
    for (const [field, allowed] of [
      ["companyId", ["company"]],
      ["contactId", ["contact"]],
      ["relatedId", ["company", "contact", "deal"]],
    ]) {
      if (!data[field]) continue;
      const parent = this.one(data[field]);
      guard(
        parent && !parent.archived && allowed.includes(parent.kind),
        409,
        "Choose an active linked record",
      );
      if (field === "contactId") {
        const co = JSON.parse(parent.data).companyId;
        guard(
          !co || co === data.companyId,
          409,
          "The contact belongs to another company",
        );
      }
    }
  }
  async fetch(req) {
    try {
      const { pathname } = new URL(req.url),
        [, prefix, brand, part, file] = pathname.split("/"),
        actor = req.headers.get("x-crm-actor");
      if (this.env.CRM_BRAND) {
        const id = name => this.env.WORKSPACES.idFromName("crm-v1:" + name).toString();
        if (this.env.CRM_BRAND === "webfold" && pathname === "/internal/tascloud" && this.env.SNAPSHOT_AUD) {
          guard(this.id.toString() === id("tascloud"),403);
          const proof = new Request("https://snapshot.invalid", {headers:{"cf-access-jwt-assertion":req.headers.get("x-crm-snapshot") || ""}});
          guard(await authorize(proof,{...this.env, ACCESS_AUD:this.env.SNAPSHOT_AUD}),403);
          return json(snapshot(this));
        }
        guard(brand === this.env.CRM_BRAND && this.id.toString() === id(brand),403);
        if (prefix === "api" && part === "sales" && actor === "scheduler" && req.method === "POST") {
          const input = await req.json();
          guard(input.op === "snapshot",403);
          return sales(this,brand,input,actor);
        }
        if (brand === "tascloud" && this.env.LEGACY) await restore(this,req);
      }
      guard(actor && prefix === "api" && brands.includes(brand));
      if (part === "sales" && this.env.CRM_BRAND) {
        const input=req.method==="GET"?{op:"view"}:JSON.parse(await (await read(req,262144)).text());
        if(input?.op==="sync"){
          guard(req.method==="POST" && req.headers.get("content-type")?.split(";")[0]==="application/json",403);
          return await refreshProjects(this,brand,input,
            data=>sales(this,brand,{op:"snapshot",data},"scheduler"));
        }
        guard(["view","handoff","import","update","metrics"].includes(input?.op),403);
        return sales(this,brand,input,actor);
      }
      const bucket = this.env.FILES;
      if (part === "files") {
        guard(bucket, 503, "Attachments are disabled");
        if (req.method === "POST" && uuid.test(file)) {
          guard(req.headers.get("content-type") === "application/json");
          const data = JSON.parse(await (await read(req, 200)).text());
          guard(data?.remove === file);
          const meta = this.rows(
            "SELECT * FROM files WHERE ready=1 AND id=?",
            file,
          )[0];
          guard(meta, 404);
          await bucket.delete(brand + "/" + file);
          this.db.exec("DELETE FROM files WHERE id=?", file);
          this.audit(meta.record, "remove file", actor);
          return json({ removed: file });
        }
        if (req.method === "GET" && uuid.test(file)) {
          const meta = this.rows(
            "SELECT * FROM files WHERE ready=1 AND id=?",
            file,
          )[0];
          guard(meta, 404);
          const data = await bucket.get(brand + "/" + file);
          guard(data, 404);
          return new Response(data.body, {
            headers: {
              "content-type": "application/octet-stream",
              "content-disposition": 'attachment; filename="' + meta.name + '"',
            },
          });
        }
        guard(req.method === "POST" && !file);
        const record = req.headers.get("x-record"),
          name = req.headers.get("x-name");
        guard(
          record &&
            uuid.test(record) &&
            name &&
            /^[a-zA-Z0-9._ -]{1,100}$/.test(name),
        );
        const body = await read(req, 5_000_000);
        guard(this.one(record)?.archived === 0, 404);
        const used = this.rows(
          "SELECT coalesce(sum(size),0) AS bytes,count(*) AS n FROM files",
        )[0];
        guard(
          used.bytes + body.size <= 1_000_000_000 && used.n < 1000,
          413,
          "Attachment quota reached",
        );
        const id = crypto.randomUUID();
        this.db.exec(
          "INSERT INTO files VALUES(?,?,?,?,0,?)",
          id,
          record,
          name,
          body.size,
          new Date().toISOString(),
        );
        try {
          await bucket.put(brand + "/" + id, await body.arrayBuffer(), {
            httpMetadata: { contentType: "application/octet-stream" },
          });
        } catch {
          this.db.exec("DELETE FROM files WHERE id=?", id);
          issue(503, "File storage unavailable");
        }
        this.db.exec("UPDATE files SET ready=1 WHERE id=?", id);
        this.audit(record, "attach", actor);
        return json({ id }, 201);
      }
      if(part==="reviews"&&req.method==="POST"){
        guard(req.headers.get("content-type")==="application/json");
        const input=JSON.parse(await(await read(req,2048)).text());
        guard(input&&typeof input==="object"&&(!input.task||typeof input.task==="string"));
        return this.store.transactionSync(()=>reviewRequest(this,input,actor));
      }
      guard(!part, 404);
      if (req.method === "GET") {
        return json({
          brand,
          actor,
          ...(brand === "tascloud" && this.env.LEGACY ? {
            migration: JSON.parse(this.rows("SELECT report FROM cutover_receipt WHERE id=1")[0]?.report ?? "null"),
          } : {}),
          profile:this.rows("SELECT name,website FROM profile LIMIT 1")[0]??null,
          stages:this.rows("SELECT * FROM stages ORDER BY rev DESC"),
          uploads: !!bucket,
          records: this.rows("SELECT records.*, COALESCE(first_save.at,records.updated) AS createdAt FROM records LEFT JOIN (SELECT record,MIN(at) AS at FROM history GROUP BY record) first_save ON first_save.record=records.id ORDER BY updated DESC").map(
            unpack,
          ),
          files: this.rows("SELECT * FROM files WHERE ready=1"),
          history: this.rows(
            "SELECT * FROM history ORDER BY seq DESC LIMIT 100",
          ),
        });
      }
      guard(
        req.method === "POST" &&
          req.headers.get("content-type") === "application/json",
      );
      const input = JSON.parse(await (await read(req, 24576)).text());
      guard(input && typeof input === "object");
      const uniqueCompanyDomain = req.headers.get("x-crm-unique-company-domain") === "1";
      return this.store.transactionSync(() => this.save(input, actor, uniqueCompanyDomain));
    } catch (e) {
      if (e instanceof Response) return e;
      if (e instanceof SyntaxError) return json({ error: "Invalid JSON" }, 400);
      if (String(e).includes("UNIQUE constraint"))
        return json({ error: "That email already exists" }, 409);
      return json({ error: "Workspace request failed" }, 500);
    }
  }
}
export async function authorize(req, env) {
  const issuer = env.ACCESS_ISSUER;
  if (
    !issuer ||
    !env.ACCESS_AUD ||
    !env.CRM_USERS ||
    !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer)
  )
    return null;
  try {
    if (!keys.has(issuer))
      keys.set(
        issuer,
        createRemoteJWKSet(new URL(issuer + "/cdn-cgi/access/certs")),
      );
    const { payload } = await jwtVerify(
      req.headers.get("cf-access-jwt-assertion") || "",
      keys.get(issuer),
      {
        issuer,
        audience: env.ACCESS_AUD,
        algorithms: ["RS256"],
        requiredClaims: ["email", "sub", "exp", "iat"],
      },
    );
    const user = payload.email.toLowerCase();
    return env.CRM_USERS.split(",")
      .map((s) => s.trim().toLowerCase())
      .includes(user)
      ? user
      : null;
  } catch {
    return null;
  }
}
export async function route(req, env, user, uniqueCompanyDomain = false) {
  const u = new URL(req.url);
  if (!user || u.origin !== "https://" + env.CRM_HOST)
    return new Response("Access required", { status: 403 });
  const brand = u.pathname.match(
    /^\/api\/(webfold|tascloud)(?:\/sales|\/reviews|\/files(?:\/[0-9a-f-]{36})?)?$/,
  )?.[1];
  if (!brand || (env.CRM_BRAND && env.CRM_BRAND !== brand) || u.search) return new Response(null, { status: 404 });
  if (
    req.method !== "GET" &&
    (req.method !== "POST" ||
      req.headers.get("origin") !== u.origin ||
      req.headers.get("x-crm-action") !== "write")
  )
    return new Response(null, { status: 403 });
  const headers = new Headers({ "x-crm-actor": user });
  // Internal MCP option only. Public request headers are never forwarded.
  if (uniqueCompanyDomain) headers.set("x-crm-unique-company-domain", "1");
  for (const k of ["content-type", "x-record", "x-name"])
    if (req.headers.has(k)) headers.set(k, req.headers.get(k));
  if (env.LEGACY && env.snapshotProof)
    headers.set("x-crm-snapshot", env.snapshotProof);
  const ns = env.WORKSPACES;
  return ns
    .get(ns.idFromName("crm-v1:" + brand), { locationHint: "oc" })
    .fetch(new Request(req, { headers }));
}
