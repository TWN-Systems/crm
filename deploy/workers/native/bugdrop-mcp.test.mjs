import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
let src=await readFile(new URL('./mcp.js',import.meta.url),'utf8');
src=src.replace(/^import .*;$/gm,'');
src='const read=async req=>new Response(await req.text()); const route=async()=>{throw Error("Unexpected storage access")};\n'+src;
const {serveMcp}=await import('data:text/javascript;base64,'+Buffer.from(src).toString('base64'));
const request=(method,params)=>new Request('https://crm.tasmanian.cloud/mcp',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
const env={CRM_BRAND:'tascloud',BUGDROP:{}};
test('MCP count-only tool is scoped, no args and no storage access',async()=>{
 let calls=0;const health=async()=>{calls++;return Response.json({site:'tascloud',pending:1,origin:'unknown'})};
 const list=await (await serveMcp(request('tools/list'),env,'fixture',health)).json();assert(list.result.tools.some(t=>t.name==='bugdrop_queue_health'&&t.annotations.readOnlyHint));
 const call=(args={})=>serveMcp(request('tools/call',{name:'bugdrop_queue_health',arguments:args}),env,'fixture',health);
 const invalid=await (await call({brand:'webfold'})).json();assert(invalid.error);assert.equal(calls,0);
 const response=await (await call()).json();assert.equal(response.result.isError,false);assert.equal(JSON.parse(response.result.content[0].text).site,'tascloud');assert.equal(calls,1);
 const missing=await (await serveMcp(request('tools/list'),{CRM_BRAND:'tascloud'},'fixture',health)).json();assert(!missing.result.tools.some(t=>t.name==='bugdrop_queue_health'));
 const failure=await (await serveMcp(request('tools/call',{name:'bugdrop_queue_health'}),env,'fixture',async()=>new Response(null,{status:503}))).json();assert.equal(failure.result.isError,true);
});
