const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const account = /^acct_[A-Za-z0-9]{6,80}$/;
const types = {
  invoice: { prefix: "in_", field: "amount_paid", states: ["draft","open","paid","uncollectible","void"] },
  payment_intent: { prefix: "pi_", field: "amount_received", states: ["requires_payment_method","requires_confirmation","requires_action","processing","requires_capture","canceled","succeeded"] },
  balance_transaction: { prefix: "txn_", field: "amount", states: ["available","pending"] },
};
const json = (value, status = 200) => Response.json(value, {status, headers:{"Cache-Control":"private, no-store"}});
const failure = (status = 400) => json({error:"Evidence request unavailable or invalid"},status);
const exact = (input, keys) => input && typeof input === "object" && !Array.isArray(input) &&
  Object.keys(input).length === keys.length && keys.every(key => Object.hasOwn(input,key));
const identifier = (type,id) => typeof type === "string" && typeof id === "string" && Object.hasOwn(types,type) &&
  id.startsWith(types[type].prefix) && /^[A-Za-z0-9_]{8,120}$/.test(id);
const allowed = (env, actor) => typeof actor === "string" && (env.CRM_EVIDENCE_AGENTS || "").split(",").map(s=>s.trim().toLowerCase()).filter(Boolean).includes(actor);
export const evidenceEnabled = env => ["webfold","tascloud"].includes(env.CRM_BRAND) &&
  account.test(env.CRM_STRIPE_ACCOUNT || "") && env.CRM_STRIPE_MODE === "test" &&
  Boolean(env.MCP_EVIDENCE_AUD && env.CRM_EVIDENCE_AGENTS) &&
  env.MCP_EVIDENCE_AUD !== env.ACCESS_AUD && env.MCP_EVIDENCE_AUD !== env.MCP_AUD;
const specFields = ["sourceAccount","livemode","objectId","kind","amountField","amountMinor","currency","status","created","observed"];
const makeDraft = (request, value, now) => {
  if (!exact(value,specFields) || value.sourceAccount!==request.account || value.livemode!==false ||
      value.objectId!==request.object || value.kind!==request.kind || !Object.hasOwn(types,value.kind)) return null;
  const type = types[value.kind];
  if (value.amountField!==type.field || typeof value.amountMinor!=="string" ||
      !/^-?(?:0|[1-9][0-9]{0,15})$/.test(value.amountMinor) || value.amountMinor==="-0" ||
      (value.kind!=="balance_transaction" && value.amountMinor.startsWith("-")) ||
      typeof value.currency!=="string" || !/^[a-z]{3}$/.test(value.currency) ||
      !type.states.includes(value.status) || !Number.isSafeInteger(value.created) ||
      value.created<0 || value.created>Math.floor(now/1000) ||
      !Number.isSafeInteger(value.observed) || value.observed<request.created ||
      value.observed>now+60_000) return null;
  return Object.fromEntries(specFields.map(field=>[field,value[field]]));
};
function view(row, record) {
  return {requestId:row.id,recordId:row.record,recordRevision:row.rev,owner:row.owner,
    agent:row.agent,sourceAccount:row.account,mode:"test",kind:row.kind,objectId:row.object,
    status:row.status,created:row.created,expires:row.expires,reviewed:row.reviewed,
    stale:!record || record.archived!==0 || record.owner!==row.owner || record.rev!==row.rev,
    observation:row.draft?JSON.parse(row.draft):null,verification:"agent_asserted",requiresHuman:true};
}
function agentRequest(row) {
  return {requestId:row.id,sourceAccount:row.account,mode:"test",kind:row.kind,
    objectId:row.object,amountField:types[row.kind].field,expires:row.expires,
    instruction:"Use separately authorized Stripe MCP read-only tools for this exact object. Submit only the allowed observation fields. Never create or change a payment, invoice, subscription or customer."};
}
export function evidence(store, input, actor, channel) {
  const env = store.env;
  if (!evidenceEnabled(env) || !input || typeof input!=="object" || Array.isArray(input)) return failure(404);
  if (channel==="agent" && !allowed(env,actor)) return failure(403);
  const db=store.db;
  const now=Date.now();
  const one=id=>store.rows("SELECT * FROM commercial_evidence WHERE id=?",id)[0];
  const current=row=> {const record=store.one(row.record);return record && record.archived===0 && record.owner===row.owner && record.rev===row.rev && row.account===env.CRM_STRIPE_ACCOUNT;};
  const agentVisible=row=>row && row.agent===actor && row.account===env.CRM_STRIPE_ACCOUNT && row.expires>now && current(row);
  if (channel==="agent") {
    if (input.op==="list" && exact(input,["op"])) {
      const rows=store.rows("SELECT e.* FROM commercial_evidence e JOIN records r ON r.id=e.record AND r.rev=e.rev AND r.owner=e.owner AND r.archived=0 WHERE e.agent=? AND e.account=? AND e.status='requested' AND e.expires>? ORDER BY e.created LIMIT 100",actor,env.CRM_STRIPE_ACCOUNT,now);
      return json({brand:env.CRM_BRAND,requests:rows.filter(agentVisible).map(agentRequest)});
    }
    if (input.op!=="submit" || !exact(input,["op","requestId","observation"]) || !uuid.test(input.requestId || "")) return failure();
    const row=one(input.requestId);
    if (!agentVisible(row)) return failure(404);
    const draft=makeDraft(row,input.observation,now);
    if (!draft) return failure();
    const encoded=JSON.stringify(draft);
    if (row.draft) return row.draft===encoded?json({requestId:row.id,status:row.status,verification:"agent_asserted",requiresHuman:true}):failure(409);
    if (row.status!=="requested") return failure(409);
    db.exec("UPDATE commercial_evidence SET draft=?,status='draft' WHERE id=?",encoded,row.id);
    store.audit(row.record,"commercial evidence draft",actor);
    return json({requestId:row.id,status:"draft",verification:"agent_asserted",requiresHuman:true},201);
  }
  if (channel!=="browser") return failure(403);
  if (input.op==="list" || input.op==="export") {
    if (!exact(input,["op"])) return failure();
    const rows=store.rows("SELECT * FROM commercial_evidence WHERE owner=? AND account=? ORDER BY created DESC LIMIT 500",actor,env.CRM_STRIPE_ACCOUNT);
    const entries=rows.filter(r=>store.one(r.record)?.owner===actor).map(r=>view(r,store.one(r.record)));
    return json({schema:"crm-commercial-evidence/v1",brand:env.CRM_BRAND,sourceAccount:env.CRM_STRIPE_ACCOUNT,mode:"test",owner:actor,entries});
  }
  if (input.op==="request") {
    if (!exact(input,["op","requestId","recordId","recordRevision","agent","kind","objectId"]) ||
        typeof input.requestId!=="string" || !uuid.test(input.requestId) || typeof input.recordId!=="string" ||
        !uuid.test(input.recordId) || !Number.isSafeInteger(input.recordRevision) ||
        !allowed(env,input.agent) || !identifier(input.kind,input.objectId)) return failure();
    const record=store.one(input.recordId);
    if (!record || record.archived!==0 || record.owner!==actor || !["company","deal"].includes(record.kind)) return failure(404);
    if (record.rev!==input.recordRevision) return failure(409);
    const prior=one(input.requestId);
    if (prior) {
      if (prior.owner!==actor) return failure(404);
      if (prior.record!==input.recordId || prior.rev!==input.recordRevision || prior.agent!==input.agent || prior.kind!==input.kind || prior.object!==input.objectId || prior.account!==env.CRM_STRIPE_ACCOUNT) return failure(409);
      return json(view(prior,record));
    }
    if (store.rows("SELECT count(*) AS n FROM commercial_evidence")[0].n>=500) return failure(429);
    db.exec("INSERT INTO commercial_evidence VALUES(?,?,?,?,?,?,?,?,?,?,'requested',NULL,NULL)",input.requestId,record.id,record.rev,actor,input.agent,env.CRM_STRIPE_ACCOUNT,input.kind,input.objectId,now,now+3600000);
    store.audit(record.id,"request commercial evidence",actor);
    return json(view(one(input.requestId),record),201);
  }
  if (!exact(input,["op","requestId"]) || !uuid.test(input.requestId || "")) return failure();
  const row=one(input.requestId);
  if (!row || row.owner!==actor || row.account!==env.CRM_STRIPE_ACCOUNT || store.one(row.record)?.owner!==actor) return failure(404);
  if (input.op==="read") return json(view(row,store.one(row.record)));
  if (input.op==="cancel" && row.status==="requested") {
    db.exec("UPDATE commercial_evidence SET status='cancelled',reviewed=? WHERE id=?",now,row.id);
  } else if (["acknowledge","reject"].includes(input.op) && row.status==="draft") {
    if (input.op==="acknowledge" && !current(row)) return failure(409);
    db.exec("UPDATE commercial_evidence SET status=?,reviewed=? WHERE id=?",input.op==="acknowledge"?"acknowledged":"rejected",now,row.id);
  } else return failure(409);
  store.audit(row.record,input.op+" commercial evidence",actor);
  return json(view(one(row.id),store.one(row.record)));
}
