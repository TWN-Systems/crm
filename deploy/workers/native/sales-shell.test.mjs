import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
let mcpSrc=await readFile(new URL('./mcp.js',import.meta.url),'utf8');mcpSrc=mcpSrc.replace(/^import .*;$/gm,'');mcpSrc='const read=async req=>new Response(await req.text()); const route=async()=>{throw Error("Unexpected storage access")};\n'+mcpSrc;
const mcpUrl='data:text/javascript;base64,'+Buffer.from(mcpSrc).toString('base64');
let src=await readFile(new URL('./worker.mjs',import.meta.url),'utf8');
src=src.replace(/^import .*;$/gm,'').replace(/^export \{ Workspace \} from .*;$/m,'').replace('initSync({ module: wasm });','');
src='import {serveMcp} from '+JSON.stringify(mcpUrl)+';\nconst client="fixture"; const authorize=async(req,env)=>req.headers.get("cf-access-jwt-assertion")===(env.ACCESS_AUD||"fixture")? "fixture@example.org":null; const read=async(req,max)=>{const body=await req.text();if(body.length>max)throw Error();return new Response(body)};\n'+src;
const {default:worker}=await import('data:text/javascript;base64,'+Buffer.from(src).toString('base64'));
const sent=[];
const env={MCP_AUD:'mcp-fixture',CRM_BRAND:'tascloud',CRM_HOST:'crm.tasmanian.cloud',BUGDROP:{fetch:async(url,init)=>{sent.push([url,init]);return (url.endsWith("/health")||url.endsWith("/mcp-health")) ? Response.json({site:env.mode==="wrong-brand"?"webfold":env.CRM_BRAND,schemaVersion:1,origin:"unknown",window:"retained-inventory",pending:2,archived:1,attempts:2,triageEnabled:true,triage:{attention:0,delivered:1,disabled:0,retry:1,scheduled:0},...(env.mode==="extra"?{report:"private"}:{})}) : Response.json({items:[]})}},ASSETS:{fetch:async()=>new Response('<html><body>Comp AI CRM</body></html>',{headers:{'content-type':'text/html'}})}};
const id='a'.repeat(64);
const req=(path,init={},token='fixture')=>worker.fetch(new Request('https://'+env.CRM_HOST+path,{...init,headers:{...(token?{'cf-access-jwt-assertion':token}:{}),...init.headers}}),env);
test('legacy sales URL redirects to native workspace, wrong brand denied, private no-store',async()=>{
 const r=await req('/sales');assert.equal(r.status,302);assert.equal(r.headers.get('location'),'https://crm.tasmanian.cloud/tascloud/sales');
 assert.equal((await req('/webfold/sales')).status,404);
 const page=await req('/tascloud/sales');assert.equal(page.headers.get('cache-control'),'private, no-store');assert(! (await page.text()).includes('position:fixed'));
 assert.equal((await req('/api/bugdrop',{},'')).status,403);
});
test('bugdrop list and archive relay is same-brand and origin-bound',async()=>{
 assert.equal((await req('/api/bugdrop/'+id)).status,200);
 assert.equal(sent.at(-1)[0],'https://crm-review.internal/tascloud/'+id);
 assert.equal((await req('/api/bugdrop/'+id+'/archive',{method:'POST',headers:{origin:'https://crm.webfold.ai','x-crm-action':'write','content-type':'application/json'},body:'{}'})).status,403);
 assert.equal((await req('/api/bugdrop/'+id+'/archive',{method:'POST',headers:{origin:'https://crm.tasmanian.cloud','x-crm-action':'write','content-type':'application/json'},body:'{}'})).status,200);
 assert.equal(sent.at(-1)[1].headers['X-CRM-Assertion'],'fixture');
 assert.equal((await req('/api/bugdrop/'+id+'/erase',{method:'POST'})).status,405);
});

test("aggregate health sends only same-brand GET and fails closed",async()=>{
 const r=await req("/api/bugdrop/health");assert.equal(r.status,200);assert.equal(r.headers.get("cache-control"),"private, no-store");const d=await r.json();assert.equal(d.pending,2);assert.equal(d.origin,"unknown");assert.equal(sent.at(-1)[0],"https://crm-review.internal/tascloud/health");assert.equal(sent.at(-1)[1].method,"GET");
 const n=sent.length;assert.equal((await req("/api/bugdrop/health",{},"")).status,403);assert.equal((await req("/api/bugdrop/health?site=webfold")).status,400);assert.equal((await req("/api/bugdrop/health",{method:"POST"})).status,405);assert.equal(sent.length,n);
 for(const mode of ["wrong-brand","extra"]){env.mode=mode;assert.equal((await req("/api/bugdrop/health")).status,503);}delete env.mode;
});

test("real MCP router relays count-only to distinct brand path",async()=>{
 const body=JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"bugdrop_queue_health"}});
 const init={method:"POST",headers:{"content-type":"application/json"},body};
 for(const [brand,host] of [["tascloud","crm.tasmanian.cloud"],["webfold","crm.webfold.ai"]]){
 env.CRM_BRAND=brand;env.CRM_HOST=host;
 const n=sent.length;assert.equal((await req("/mcp",init,"fixture")).status,403);assert.equal((await req("/api/bugdrop/health",{},"mcp-fixture")).status,403);assert.equal(sent.length,n);
 const r=await req("/mcp",init,"mcp-fixture");assert.equal(r.status,200);const m=await r.json();assert.equal(m.result.isError,false);assert.equal(JSON.parse(m.result.content[0].text).site,brand);assert.equal(sent.at(-1)[0],"https://crm-review.internal/"+brand+"/mcp-health");assert.equal(sent.at(-1)[1].headers["X-CRM-Assertion"],"mcp-fixture");
 }env.CRM_BRAND="tascloud";env.CRM_HOST="crm.tasmanian.cloud";
});

test("shared MCP and dashboard audience fails closed",async()=>{env.ACCESS_AUD=env.MCP_AUD;try{assert.equal((await req("/api/bugdrop/health",{},env.MCP_AUD)).status,503);}finally{delete env.ACCESS_AUD;}});
