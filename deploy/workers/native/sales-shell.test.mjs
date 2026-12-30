import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
let src=await readFile(new URL('./worker.mjs',import.meta.url),'utf8');
src=src.replace(/^import .*;$/gm,'').replace(/^export \{ Workspace \} from .*;$/m,'').replace('initSync({ module: wasm });','');
src='const client="fixture"; const authorize=async req=>req.headers.get("cf-access-jwt-assertion")? "fixture@example.org":null; const read=async(req,max)=>{const body=await req.text();if(body.length>max)throw Error();return new Response(body)};\n'+src;
const {default:worker}=await import('data:text/javascript;base64,'+Buffer.from(src).toString('base64'));
const sent=[];
const env={CRM_BRAND:'tascloud',CRM_HOST:'crm.tasmanian.cloud',BUGDROP:{fetch:async(url,init)=>{sent.push([url,init]);return Response.json({items:[]})}},ASSETS:{fetch:async()=>new Response('<html><body>Comp AI CRM</body></html>',{headers:{'content-type':'text/html'}})}};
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
