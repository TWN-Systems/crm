import test from "node:test";
import assert from "node:assert/strict";
import { Miniflare } from "miniflare";
import { generateKeyPair, SignJWT, exportJWK } from "jose";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.chdir(new URL("..",import.meta.url).pathname);
const {privateKey, publicKey}=await generateKeyPair("RS256");
const key={...(await exportJWK(publicKey)),kid:"fixture"};
const issuer="https://fixture.cloudflareaccess.com";
const owner="owner@example.org";
const other="other@example.org";
const agent="agent@example.org";
const otherAgent="otheragent@example.org";
const accounts={webfold:"acct_webfoldFixture",tascloud:"acct_tasFixture"};
const proof=(email,aud)=>new SignJWT({email}).setProtectedHeader({alg:"RS256",kid:key.kid}).setSubject(email).setIssuer(issuer).setAudience(aud).setIssuedAt().setExpirationTime("5m").sign(privateKey);
const worker=(brand,enabled=true)=>({
  name:brand,routes:[brand+".example.org/*"],compatibilityDate:"2026-08-01",
  modules:[{type:"ESModule",path:"native/build/worker.mjs"},{type:"CompiledWasm",path:"native/build/crm_edge_bg.wasm"},{type:"CompiledWasm",path:"native/build/crm_workfold_bg.wasm"}],
  bindings:{CRM_HOST:brand+".example.org",CRM_BRAND:brand,ACCESS_ISSUER:issuer,CRM_USERS:owner+","+other,
    ACCESS_AUD:brand,MCP_AUD:brand+"-mcp",MCP_EVIDENCE_AUD:brand+"-evidence",CRM_EVIDENCE_AGENTS:agent+","+otherAgent,
    CRM_STRIPE_ACCOUNT:accounts[brand],CRM_STRIPE_MODE:enabled?"test":"live"},
  durableObjects:{WORKSPACES:{className:"Workspace",useSQLite:true}},
  outboundService:async req=>{
    assert.equal(new URL(req.url).hostname,"fixture.cloudflareaccess.com","evidence route must not fetch Stripe");
    return Response.json({keys:[key]});
  }
});
test("owner-scoped sandbox evidence via actual Worker, JWT and SQLite DO",async()=>{
  const persistence=await mkdtemp(join(tmpdir(),"crm-evidence-"));
  let mf=new Miniflare({workers:[worker("webfold"),worker("tascloud")],durableObjectsPersist:persistence});
  const send=async(brand,path,body,email=owner,aud=brand,extra={})=>{
    const origin="https://"+brand+".example.org";
    return mf.dispatchFetch(origin+path,{method:body?"POST":"GET",headers:{
      origin,"content-type":"application/json","x-crm-action":"write","cf-access-jwt-assertion":await proof(email,aud),...extra
    },body:body?JSON.stringify(body):undefined});
  };
  const mcp=async(brand,name,args={},email=agent,aud=brand+"-evidence",path="/mcp/evidence")=>{
    const r=await send(brand,path,{jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}},email,aud);
    if(!r.ok)return {status:r.status};
    const value=await r.json();
    return value.error?{error:value.error}:{error:value.result.isError,value:JSON.parse(value.result.content[0].text)};
  };
  const ownerApi=(brand,input,email=owner,extra={})=>send(brand,"/api/"+brand+"/evidence",input,email,brand,extra);
  const requests={};
  try{
    for(const brand of ["webfold","tascloud"]){
      const base="/api/"+brand;
      const company=randomUUID(),deal=randomUUID(),requestId=randomUUID();
      assert.equal((await send(brand,base,{action:"save",kind:"company",id:company,rev:0,data:{name:"Synthetic company"}})).status,200);
      assert.equal((await send(brand,base,{action:"save",kind:"deal",id:deal,rev:0,data:{name:"Synthetic deal",companyId:company,stage:"DEMO_BOOKED",amount:"12.34"}})).status,200);
      const request={op:"request",requestId,recordId:deal,recordRevision:1,agent,kind:"invoice",objectId:"in_fixture"+brand};
      const original=await(await send(brand,base)).json();
      assert.equal((await ownerApi(brand,request,other)).status,404);
      assert.equal((await ownerApi(brand,{...request,agent:"not-allowed@example.org"})).status,400);
      assert.equal((await ownerApi(brand,{...request,recordRevision:0})).status,409);
      const created=await ownerApi(brand,request);
      assert.equal(created.status,201);
      const first=await created.json();
      assert.equal(first.owner,owner);
      assert.equal(first.verification,"agent_asserted");
      assert.equal(first.sourceAccount,accounts[brand]);
      assert.equal((await ownerApi(brand,request)).status,200);
      assert.equal((await ownerApi(brand,{...request,objectId:"in_conflict"})).status,409);
      assert.equal((await mcp(brand,"list_evidence_requests",{},agent,brand)).status,403);
      const readonly=await mcp(brand,"list_evidence_requests",{},owner,brand+"-mcp","/mcp");
      assert.equal(readonly.error.code,-32602);
      assert.equal((await mcp(brand,"list_evidence_requests",{},otherAgent)).value.requests.length,0);
      const otherBrand=brand==="webfold"?"tascloud":"webfold";
      assert.equal((await mcp(brand,"list_evidence_requests",{},agent,otherBrand+"-evidence")).status,403);
      const list=await mcp(brand,"list_evidence_requests");
      assert.equal(list.error,false);
      assert.equal(list.value.requests.length,1);
      assert.equal(list.value.requests[0].requestId,requestId);
      assert.equal(list.value.requests[0].sourceAccount,accounts[brand]);
      assert.ok(!JSON.stringify(list).includes("Synthetic"));
      assert.equal((await mcp(brand,"submit_evidence_draft",{requestId,observation:{}},otherAgent)).value.status,404);
      const observation={sourceAccount:accounts[brand],livemode:false,objectId:request.objectId,kind:"invoice",amountField:"amount_paid",amountMinor:"9007199254740993",currency:"aud",status:"paid",created:Math.floor(Date.now()/1000)-30,observed:Date.now()};
      const submit=obs=>mcp(brand,"submit_evidence_draft",{requestId,observation:obs});
      assert.equal((await submit({...observation,sourceAccount:accounts[otherBrand]})).value.status,400);
      assert.equal((await submit({...observation,livemode:true})).value.status,400);
      assert.equal((await submit({...observation,objectId:"in_unrelated"})).value.status,400);
      assert.equal((await submit({...observation,customerEmail:"not-permitted@example.org"})).value.status,400);
      assert.equal((await submit({...observation,amountMinor:1.25})).value.status,400);
      assert.equal((await ownerApi(brand,{op:"submit",requestId,observation},owner,{"x-crm-channel":"agent"})).status,400);
      assert.equal((await send(brand,base+"/evidence",{op:"list"},agent,brand+"-evidence")).status,403);
      const accepted=await submit(observation);
      assert.equal(accepted.error,false);
      assert.equal(accepted.value.status,"draft");
      assert.equal(accepted.value.verification,"agent_asserted");
      assert.deepEqual((await submit(observation)).value,accepted.value);
      assert.equal((await submit({...observation,amountMinor:"1"})).value.status,409);
      assert.equal((await mcp(brand,"list_evidence_requests")).value.requests.length,0);
      assert.equal((await ownerApi(brand,{op:"read",requestId},other)).status,404);
      const ownerView=await(await ownerApi(brand,{op:"read",requestId})).json();
      assert.deepEqual(ownerView.observation,observation);
      assert.equal((await ownerApi(brand,{op:"acknowledge",requestId},other)).status,404);
      assert.equal((await ownerApi(brand,{op:"acknowledge",requestId})).status,200);
      assert.equal((await(await ownerApi(brand,{op:"read",requestId})).json()).status,"acknowledged");
      const after=await(await send(brand,base)).json();
      assert.deepEqual(after.records,original.records);
      const sales=await(await send(brand,"/api/sales")).json();
      assert.equal(sales.metrics.length,0);
      const exported=await(await ownerApi(brand,{op:"export"})).json();
      assert.equal(exported.schema,"crm-commercial-evidence/v1");
      assert.equal(exported.brand,brand);
      assert.equal(exported.entries.length,1);
      assert.equal(exported.entries[0].requestId,requestId);
      assert.equal((await(await ownerApi(brand,{op:"export"},other)).json()).entries.length,0);
      requests[brand]={requestId,observation};
    }
    for(const brand of ["webfold","tascloud"]){
      const foreign=requests[brand==="webfold"?"tascloud":"webfold"];
      assert.equal((await ownerApi(brand,{op:"read",requestId:foreign.requestId})).status,404);
      assert.equal((await mcp(brand,"submit_evidence_draft",foreign)).value.status,404);
    }
    await mf.dispose();
    mf=new Miniflare({workers:[worker("webfold"),worker("tascloud")],durableObjectsPersist:persistence});
    for(const [brand,{requestId,observation}] of Object.entries(requests)){
      const restored=await(await ownerApi(brand,{op:"read",requestId})).json();
      assert.equal(restored.status,"acknowledged");
      assert.deepEqual(restored.observation,observation);
    }
    const staleBrand="webfold";
    const prior=await(await ownerApi(staleBrand,{op:"read",requestId:requests.webfold.requestId})).json();
    const staleId=randomUUID();
    const staleRequest={op:"request",requestId:staleId,recordId:prior.recordId,recordRevision:prior.recordRevision,agent,kind:"invoice",objectId:"in_staleFixture"};
    assert.equal((await ownerApi(staleBrand,staleRequest)).status,201);
    const staleObservation={...requests.webfold.observation,objectId:staleRequest.objectId,observed:Date.now()};
    assert.equal((await mcp(staleBrand,"submit_evidence_draft",{requestId:staleId,observation:staleObservation})).error,false);
    const record=(await(await send(staleBrand,"/api/webfold")).json()).records.find(r=>r.id===prior.recordId);
    assert.equal((await send(staleBrand,"/api/webfold",{action:"save",kind:"deal",id:record.id,rev:record.rev,data:{name:"Changed",companyId:record.data.companyId,stage:record.data.stage,amount:record.data.amount}})).status,200);
    assert.equal((await ownerApi(staleBrand,{op:"acknowledge",requestId:staleId})).status,409);
    assert.equal((await(await ownerApi(staleBrand,{op:"read",requestId:staleId})).json()).stale,true);
    assert.equal((await ownerApi(staleBrand,{op:"reject",requestId:staleId})).status,200);
    for(const [kind,objectId,amountField,status,amountMinor] of [
      ["payment_intent","pi_fixtureIntent","amount_received","succeeded","42"],
      ["balance_transaction","txn_fixtureBalance","amount","available","-42"]
    ]){
      const requestId=randomUUID();
      const request={op:"request",requestId,recordId:record.id,recordRevision:record.rev+1,agent,kind,objectId};
      assert.equal((await ownerApi(staleBrand,request)).status,201);
      const observation={sourceAccount:accounts.webfold,livemode:false,objectId,kind,amountField,amountMinor,currency:"aud",status,created:Math.floor(Date.now()/1000)-10,observed:Date.now()};
      assert.equal((await mcp(staleBrand,"submit_evidence_draft",{requestId,observation:{...observation,amountField:"wrong"}})).value.status,400);
      assert.equal((await mcp(staleBrand,"submit_evidence_draft",{requestId,observation})).error,false);
      assert.deepEqual((await(await ownerApi(staleBrand,{op:"read",requestId})).json()).observation,observation);
    }
    await mf.setOptions({workers:[worker("webfold",false),worker("tascloud")],durableObjectsPersist:persistence});
    assert.equal((await mcp("webfold","list_evidence_requests")).status,404);
    assert.equal((await ownerApi("webfold",{op:"list"})).status,404);
  }finally{await mf.dispose();await rm(persistence,{recursive:true,force:true});}
});
