import test from "node:test";
import assert from "node:assert/strict";
import { Miniflare } from "miniflare";
import { generateKeyPair, SignJWT, exportJWK } from "jose";
import { randomUUID } from "node:crypto";

process.chdir(new URL("..",import.meta.url).pathname);
const {privateKey,publicKey}=await generateKeyPair("RS256");
const key={...await exportJWK(publicKey),kid:"local"};
const issuer="https://fixture.cloudflareaccess.com";
const email="owner@example.org";
const proof=aud=>new SignJWT({email}).setProtectedHeader({alg:"RS256",kid:key.kid}).setSubject("operator").setIssuer(issuer).setAudience(aud).setIssuedAt().setExpirationTime("5m").sign(privateKey);
const worker=(name,brand)=>({
	name,routes:[name+".example.org/*"],compatibilityDate:"2026-08-01",
	modules:[{type:"ESModule",path:"native/build/worker.mjs"},{type:"CompiledWasm",path:"native/build/crm_edge_bg.wasm"}],
	bindings:{CRM_HOST:name+".example.org",ACCESS_ISSUER:issuer,CRM_USERS:email,ACCESS_AUD:name,MCP_AUD:name+"-mcp",SNAPSHOT_AUD:"tascloud",...(brand?{CRM_BRAND:brand}:{})},
	durableObjects:{WORKSPACES:{className:"Workspace",useSQLite:true},...(name==="tascloud"?{LEGACY:{className:"Workspace",scriptName:"webfold",useSQLite:true}}:{})},
	outboundService:async()=>Response.json({keys:[key]}),
});
test("separate hosts, migration, owner proof and read-only MCP",async()=>{
	const mf=new Miniflare({workers:[worker("webfold"),worker("tascloud","tascloud")]});
	const send=async(name,path,body,aud=name)=>{
		const origin="https://"+name+".example.org";
		return mf.dispatchFetch(origin+path,{redirect:"manual",method:body?"POST":"GET",headers:{origin,"content-type":"application/json","cf-access-jwt-assertion":await proof(aud),"x-crm-action":"write"},body:body?JSON.stringify(body):undefined});
	};
	try{
		const save={action:"save",id:randomUUID(),kind:"company",rev:0,data:{name:"Private fixture"}};
		assert.equal((await send("webfold","/api/tascloud",save)).status,200);
		await mf.setOptions({workers:[worker("webfold","webfold"),worker("tascloud","tascloud")]});
		for (const [brand,other] of [["webfold","tascloud"],["tascloud","webfold"]]){
			const base="/api/"+brand;
			assert.equal((await send(brand,base,null,other)).status,403);
			for(const path of ["/"+other,"/api/"+other,"/api/trpc/"+other+"/companies.list","/api/"+other+"/reviews"])
				assert.equal((await send(brand,path)).status,404);
			assert.equal((await send(brand,"/")).headers.get("location"),"https://"+brand+".example.org/"+brand);
			const res=await send(brand,base);
			assert.equal(res.status,200);
			const data=await res.json();
			assert.equal(data.records.length,brand==="tascloud"?1:0);
			if(data.records.length)assert.equal(data.records[0].id,save.id);
			const call={jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"workspace_counts",arguments:{}}};
			assert.equal((await send(brand,"/mcp",call)).status,403);
			assert.equal((await send(brand,"/mcp",call,other+"-mcp")).status,403);
			const result=await (await send(brand,"/mcp",call,brand+"-mcp")).json();
			assert.equal(JSON.parse(result.result.content[0].text).counts.company,data.records.length);
			const rpc=async (method,params={})=>(await (await send(brand,"/mcp",{jsonrpc:"2.0",id:4,method,params},brand+"-mcp")).json()).result;
			assert.equal((await rpc("initialize",{protocolVersion:"2025-06-18"})).serverInfo.name,"crm-"+brand);
			assert.deepEqual((await rpc("tools/list")).tools.map(t=>t.name),["list_reviews","read_review","workspace_counts"]);
			if (brand==="tascloud") {
				const check = await (await send(brand,"/api/migration")).json();
				assert.equal(check.verified,true);
				assert.deepEqual(check.counts,{records:1,history:1,files:0,stages:0,profile:0});
				assert.deepEqual(JSON.parse(result.result.content[0].text).migration,check);
				const {job}=await (await send(brand,base+"/reviews",{op:"queue",id:save.id})).json();
				const review=await rpc("tools/call",{name:"read_review",arguments:{job}});
				assert.equal(JSON.parse(review.content[0].text).job,job);
				assert.ok(!review.content[0].text.includes("Private fixture"));
				assert.deepEqual(await (await send(brand,"/api/migration")).json(),check);
			}
			call.params.name="send";
			assert.equal((await (await send(brand,"/mcp",call,brand+"-mcp")).json()).error.code,-32602);
		}
	}finally{await mf.dispose()}
});
