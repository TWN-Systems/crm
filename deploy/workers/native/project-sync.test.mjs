import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { github, ProjectSourceError, refreshProjects, syncState, validSnapshot } from "./project-sync.js";
import { projectSyncMessage, client } from "./sales-ui.js";

const NOW=Date.parse("2026-01-01T00:00:00Z");
const org="test-org";
const fixture=()=>({
	org,projects:[],items:[],at:new Date(NOW).toISOString(),
	coverage:"bounded_public_index",detailRetryAfter:0,
});
function storeFixture(){
	const sqlite=new DatabaseSync(":memory:");
	const db={
		exec(sql,...args){
			if(args.length){const r=sqlite.prepare(sql).run(...args);return {rowsWritten:Number(r.changes)};}
			sqlite.exec(sql);
		},
	};
	const rows=(sql,...args)=>sqlite.prepare(sql).all(...args);
	const store={env:{SALES_ORG:org},db,rows,store:{
		transactionSync(fn){sqlite.exec("BEGIN");try{const r=fn();sqlite.exec("COMMIT");return r;}catch(e){sqlite.exec("ROLLBACK");throw e;}}
	}};
	sqlite.exec("CREATE TABLE snapshots(data TEXT)");
	const commit=data=>{assert.equal(validSnapshot(data,store.env.SALES_ORG),true);db.exec("INSERT INTO snapshots VALUES(?)",JSON.stringify(data));return Response.json({ok:true});};
	return {store,commit,close:()=>sqlite.close()};
}
function repo(){
	return {name:"public_repo",owner:{login:org},private:false,stargazers_count:4,open_issues_count:2};
}
function checkRequest(url,opts){
	assert.match(url,/^https:\/\/api\.github\.com\/(orgs\/test-org\/repos|repos\/test-org\/public_repo)/);
	assert.equal(opts.redirect,"manual");
	assert.equal(opts.headers.Authorization,undefined);
}
test("valid observed empty org persists, second manual call keeps cooldown",async()=>{
	const f=storeFixture();
	try{
		let calls=0;
		const provider=()=>github(org,async(url,opts)=>{calls++;checkRequest(url,opts);return Response.json([]);},()=>NOW);
		const r=await refreshProjects(f.store,"webfold",{op:"sync"},f.commit,provider,()=>NOW);
		assert.equal(r.status,200);assert.equal(calls,1);
		assert.deepEqual(JSON.parse(f.store.rows("SELECT data FROM snapshots")[0].data).projects,[]);
		assert.equal(syncState(f.store,org).lastStatus,"saved");
		const second=await refreshProjects(f.store,"webfold",{op:"sync"},f.commit,provider,()=>NOW+1000);
		assert.equal(second.status,429);assert.equal((await second.json()).code,"sync_cooldown");assert.equal(calls,1);
	}finally{f.close();}
});
test("provider throttle is typed, last verified data remains, retry window persists",async()=>{
	const f=storeFixture();
	try{
		f.commit(fixture());let calls=0;
		const provider=()=>github(org,async()=>{calls++;return Response.json({error:"rate"},{
			status:403,headers:{"x-ratelimit-remaining":"0","retry-after":"1200"},
		});},()=>NOW);
		const r=await refreshProjects(f.store,"tascloud",{op:"sync"},f.commit,provider,()=>NOW);
		assert.equal(r.status,429);assert.equal((await r.json()).code,"github_rate_limited");
		assert.equal(r.headers.get("retry-after"),"1200");
		assert.equal(syncState(f.store,org).lastCode,"github_rate_limited");
		assert.equal(f.store.rows("SELECT data FROM snapshots").length,1);
		assert.equal((await refreshProjects(f.store,"tascloud",{op:"sync"},f.commit,provider,()=>NOW+901000)).status,429);
		assert.equal(calls,1);
	}finally{f.close();}
});
test("missing config and foreign scope refuse before provider or cooldown",async()=>{
	const f=storeFixture();
	try{
		const provider=()=>{throw Error("must not call provider");};
		for(const input of [{op:"sync",brand:"tascloud"},{op:"sync",org:"other"}]){
			const r=await refreshProjects(f.store,"webfold",input,f.commit,provider,()=>NOW);
			assert.equal(r.status,400);assert.equal((await r.json()).code,"sync_invalid_scope");
		}
		f.store.env.SALES_ORG=undefined;
		const r=await refreshProjects(f.store,"webfold",{op:"sync"},f.commit,provider,()=>NOW);
		assert.equal(r.status,503);assert.equal((await r.json()).code,"github_source_unconfigured");
		assert.equal(syncState(f.store,undefined).lastAttemptAt,null);
	}finally{f.close();}
});
test("partial details are truthful and do not discard a verified repo index",async()=>{
	const result=await github(org,async(url,opts)=>{
		checkRequest(url,opts);
		if(url.includes("/orgs/"))return Response.json([repo()]);
		if(url.includes("/issues?"))return Response.json({},{
			status:429,headers:{"retry-after":"1100"},
		});
		if(url.includes("/actions/runs"))return Response.json({workflow_runs:[]});
		return Response.json([]);
	},()=>NOW);
	assert.equal(result.projects.length,1);
	assert.equal(result.projects[0].detailCoverage.issues,"unavailable");
	assert.equal(result.projects[0].detailCoverage.commits,"bounded_observed");
	assert.equal(result.projects[0].issueFeed,false);
	assert.deepEqual(result.items,[]);
	assert.equal(result.detailRetryAfter,1100);
	assert.equal(validSnapshot(result,org),true);
});
test("valid source details retain bounded ordinary public metadata",async()=>{
	const result=await github(org,async(url,opts)=>{
		checkRequest(url,opts);
		if(url.includes("/orgs/"))return Response.json([repo()]);
		if(url.includes("/issues?"))return Response.json([{number:4,id:8,title:"Synthetic PR",pull_request:{},body:"not projected"}]);
		if(url.includes("/actions/runs"))return Response.json({workflow_runs:[]});
		return Response.json([]);
	},()=>NOW);
	assert.deepEqual(result.items,[{repo:"public_repo",ref:"8",num:4,kind:"pull",title:"Synthetic PR",updated:null}]);
	assert.equal(result.projects[0].downloads,0);
	assert.equal(result.projects[0].issueFeed,true);
});
test("invalid response, foreign public owner and private entries do not masquerade as empty",async()=>{
	for(const body of [{not:"array"},[{...repo(),private:true}],[{...repo(),owner:{login:"foreign"}}],[{},repo()]]){
		await assert.rejects(github(org,async()=>Response.json(body),()=>NOW),e=>e.code==="github_invalid_response");
	}
	await assert.rejects(github(org,async()=>new Response("x".repeat(2*1024*1024+1),{headers:{"content-type":"application/json"}}),()=>NOW),e=>e.code==="github_invalid_response");
	await assert.rejects(github(org,async()=>{throw Error("synthetic network");},()=>NOW),e=>e.code==="github_unavailable");
});
test("commit failure and an in-flight attempt do not permit concurrent provider calls",async()=>{
	const f=storeFixture();
	try{
		let release,calls=0;
		const provider=()=>{calls++;return new Promise(r=>{release=r;});};
		const first=refreshProjects(f.store,"webfold",{op:"sync"},()=>new Response(null,{status:500}),provider,()=>NOW);
		const next=await refreshProjects(f.store,"webfold",{op:"sync"},f.commit,provider,()=>NOW+1);
		assert.equal(next.status,429);assert.equal(calls,1);
		release(fixture());
		const result=await first;
		assert.equal(result.status,503);assert.equal((await result.json()).code,"snapshot_write_failed");
		assert.equal(syncState(f.store,org).lastStatus,"failed");assert.equal(f.store.rows("SELECT data FROM snapshots").length,0);
	}finally{f.close();}
});
test("partial provider throttling extends local retry and source status is isolated",async()=>{
	const f=storeFixture();
	try{
		const r=await refreshProjects(f.store,"webfold",{op:"sync"},f.commit,()=>({...fixture(),detailRetryAfter:1300}),()=>NOW);
		assert.equal(r.status,200);
		assert.equal(syncState(f.store,org).nextManualAt,new Date(NOW+1300000).toISOString());
		assert.equal(syncState(f.store,"new-org").lastStatus,null);
	}finally{f.close();}
});
test("browser status messages are fixed local text, not provider response strings",()=>{
	assert.match(projectSyncMessage("github_rate_limited",1200),/20 min/);
	assert.match(projectSyncMessage("github_source_unconfigured",0),/not configured/);
	assert.equal(projectSyncMessage("<script>",0),null);
	assert.doesNotThrow(()=>new Function(client));
});
