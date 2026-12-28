// Source-bound public GitHub project snapshots. No tenant credential, no
// arbitrary callers' URL, no writes to GitHub. The CRM owns the reviewed org.
const MAX_BODY = 2 * 1024 * 1024;
const COOLDOWN = 15 * 60 * 1000;
const MAX_RETRY = 24 * 60 * 60;
export const validOrg = (s) =>
	typeof s === "string" && /^[a-zA-Z0-9-]{1,39}$/.test(s);
const validRepo = (s) =>
	typeof s === "string" && /^[a-zA-Z0-9_.-]{1,100}$/.test(s) && s !== "." && s !== "..";
const count = (n) => Number.isSafeInteger(n) && n >= 0;
const iso = (at) => new Date(at).toISOString();
export class ProjectSourceError extends Error {
	constructor(code, status = 502, retryAfter = 0) {
		super(code);
		this.code = code;
		this.status = status;
		this.retryAfter = retryAfter;
	}
}
function providerRetry(r, now) {
	const retry = r.headers.get("retry-after");
	const reset = r.headers.get("x-ratelimit-reset");
	const values = [
		retry && /^\d+$/.test(retry) ? Number(retry) : retry ? (Date.parse(retry) - now) / 1000 : 0,
		reset && /^\d+$/.test(reset) ? Number(reset) - now / 1000 : 0,
	].filter(Number.isFinite);
	return Math.min(MAX_RETRY, Math.max(1, Math.ceil(Math.max(...values, COOLDOWN / 1000))));
}
async function boundedJson(r) {
	if (!r.body || Number(r.headers.get("content-length") || 0) > MAX_BODY ||
		!r.headers.get("content-type")?.toLowerCase().includes("json"))
		throw new ProjectSourceError("github_invalid_response");
	const reader = r.body.getReader(), chunks = [];
	let total = 0;
	try {
		while (true) {
			const part = await reader.read();
			if (part.done) break;
			total += part.value.byteLength;
			if (total > MAX_BODY) {
				await reader.cancel();
				throw new ProjectSourceError("github_invalid_response");
			}
			chunks.push(part.value);
		}
		const bytes = new Uint8Array(total);
		let offset = 0;
		for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
		return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
	} catch {
		throw new ProjectSourceError("github_invalid_response");
	}
}
export async function github(org, transport = fetch, now = Date.now) {
	if (!validOrg(org)) throw new ProjectSourceError("github_source_unconfigured", 503);
	async function get(path) {
		let r;
		try {
			r = await transport("https://api.github.com/" + path, {
				redirect: "manual",
				headers: {
					"User-Agent": "sales-project-index",
					Accept: "application/vnd.github+json",
					"X-GitHub-Api-Version": "2022-11-28",
				},
				signal: AbortSignal.timeout(9000),
			});
		} catch {
			throw new ProjectSourceError("github_unavailable");
		}
		if (r.status === 429 || (r.status === 403 &&
			(r.headers.get("x-ratelimit-remaining") === "0" || r.headers.has("retry-after"))))
			throw new ProjectSourceError("github_rate_limited", 429, providerRetry(r, now()));
		if (!r.ok) throw new ProjectSourceError("github_unavailable");
		return boundedJson(r);
	}
	const repos = await get("orgs/" + org + "/repos?type=public&sort=pushed&per_page=30");
	if (!Array.isArray(repos) || repos.length > 30)
		throw new ProjectSourceError("github_invalid_response");
	const projects = [];
	for (const r of repos) {
		// A source which breaks the public owner contract is not an empty result.
		if (!r || r.private !== false || typeof r.owner?.login !== "string" ||
			r.owner.login.toLowerCase() !== org.toLowerCase() || !validRepo(r.name) ||
			!count(r.stargazers_count) || !count(r.open_issues_count))
			throw new ProjectSourceError("github_invalid_response");
		projects.push({
			repo: r.name,
			language: typeof r.language === "string" ? r.language.slice(0,60) : null,
			stars: r.stargazers_count,
			open: r.open_issues_count,
			updated: typeof r.pushed_at === "string" ? r.pushed_at : null,
		});
	}
	if (new Set(projects.map(p=>p.repo.toLowerCase())).size !== projects.length)
		throw new ProjectSourceError("github_invalid_response");
	const details = await Promise.all(projects.slice(0,3).map(async (p) => {
		const base = "repos/" + org + "/" + p.repo;
		const [issues,releases,commits,runs] = await Promise.allSettled([
			"/issues?state=open&per_page=30","/releases?per_page=10","/commits?per_page=30","/actions/runs?per_page=5"
		].map(path=>get(base+path)));
		const checks = {
			issues: issues.status === "fulfilled" && Array.isArray(issues.value) && issues.value.length <= 30 &&
				issues.value.every(i=>i && count(i.id) && count(i.number) && typeof i.title==="string"),
			releases: releases.status === "fulfilled" && Array.isArray(releases.value) && releases.value.length<=10 &&
				releases.value.every(r=>Array.isArray(r?.assets) && r.assets.every(a=>count(a?.download_count))),
			commits: commits.status === "fulfilled" && Array.isArray(commits.value) && commits.value.length<=30 &&
				commits.value.every(c=>typeof c?.commit?.author?.date==="string"),
			runs: runs.status === "fulfilled" && Array.isArray(runs.value?.workflow_runs) &&
				runs.value.workflow_runs.length<=5 && runs.value.workflow_runs.every(v=>v && count(v.id)),
		};
		if (checks.releases) p.downloads = releases.value.flatMap(r=>r.assets).reduce((n,a)=>n+a.download_count,0);
		if (checks.commits) p.commits = commits.value.map(c=>c.commit.author.date);
		if (checks.runs) p.runs = runs.value.workflow_runs.map(v=>({
			id:v.id,status:typeof (v.conclusion||v.status)==="string"?(v.conclusion||v.status):null,
			name:typeof v.name==="string"?v.name.slice(0,90):"",
		}));
		p.issueFeed=checks.issues;
		p.detailCoverage=Object.fromEntries(Object.entries(checks).map(([k,v])=>[k,v?"bounded_observed":"unavailable"]));
		const outcomes=[issues,releases,commits,runs];
		return {
			items:checks.issues?issues.value.map(i=>({
				repo:p.repo,ref:String(i.id),num:i.number,kind:i.pull_request?"pull":"issue",
				title:i.title.slice(0,140),updated:typeof i.updated_at==="string"?i.updated_at:null,
			})):[],
			retryAfter:Math.max(0,...outcomes.map(v=>v.status==="rejected" && v.reason instanceof ProjectSourceError ? v.reason.retryAfter : 0)),
		};
	}));
	return {
		org, projects, items:details.flatMap(d=>d.items), at:iso(now()),
		coverage:"bounded_public_index",
		detailRetryAfter:Math.max(0,...details.map(d=>d.retryAfter)),
	};
}
export function validSnapshot(data, org) {
	return validOrg(org) && data && typeof data.org==="string" && data.org.toLowerCase()===org.toLowerCase() &&
		data.coverage==="bounded_public_index" && typeof data.at==="string" && Number.isFinite(Date.parse(data.at)) &&
		Array.isArray(data.projects) && data.projects.length<=30 && data.projects.every(p=>p && validRepo(p.repo) && count(p.stars) && count(p.open)) &&
		Array.isArray(data.items) && data.items.length<=90 && data.items.every(i=>i &&
			data.projects.some(p=>p.repo===i.repo) && typeof i.ref==="string" && count(i.num) &&
			["issue","pull"].includes(i.kind) && typeof i.title==="string" && i.title.length<=140);
}

function tables(store) {
	store.db.exec("CREATE TABLE IF NOT EXISTS sync_at(id INTEGER PRIMARY KEY, at INTEGER); CREATE TABLE IF NOT EXISTS project_sync_state(id INTEGER PRIMARY KEY, org TEXT, attempt INTEGER, status TEXT, code TEXT, retry_at INTEGER)");
}
function nextAt(store) {
	const at=store.rows("SELECT at FROM sync_at WHERE id=1")[0]?.at;
	const retry=store.rows("SELECT retry_at FROM project_sync_state WHERE id=1")[0]?.retry_at;
	return Math.max(at ? at+COOLDOWN : 0, retry || 0);
}
export function syncState(store, org) {
	tables(store);
	const row=store.rows("SELECT * FROM project_sync_state WHERE id=1")[0];
	const at=store.rows("SELECT at FROM sync_at WHERE id=1")[0]?.at;
	return {
		configured:validOrg(org),
		lastAttemptAt: at ? iso(at) : null,
		nextManualAt:nextAt(store)?iso(nextAt(store)):null,
		lastStatus:row && row.org===org ? row.status : null,
		lastCode:row && row.org===org ? row.code : null,
	};
}
function status(code,status,retryAfter=0) {
	return Response.json({error:"Public project sync unavailable",code,...(retryAfter?{retryAfter}: {})},{
		status,headers:retryAfter?{"Retry-After":String(retryAfter)}:{},
	});
}

/** One per-workspace durable attempt reservation, preserving the original 15
 * minute limit on failures as well as successes. Never retry automatically.
 * The last verified snapshot is unchanged unless commit succeeds. */
export async function refreshProjects(store, brand, input, commit, provider=github, now=Date.now) {
	const org=store.env.SALES_ORG;
	if (!input || input.op!=="sync" || Object.keys(input).some(k=>k!=="op"&&k!=="brand") ||
		(input.brand!==undefined && input.brand!==brand))
		return status("sync_invalid_scope",400);
	if (!validOrg(org)) return status("github_source_unconfigured",503);
	tables(store);
	let retry=0;
	const start=now();
	store.store.transactionSync(()=>{
		const earliest=nextAt(store);
		if(earliest>start){retry=Math.ceil((earliest-start)/1000);return;}
		store.db.exec("INSERT OR REPLACE INTO sync_at VALUES(1,?)",start);
		store.db.exec("INSERT OR REPLACE INTO project_sync_state VALUES(1,?,?,?,NULL,?)",org,start,"running",start+COOLDOWN);
	});
	if(retry) return status("sync_cooldown",429,retry);
	let data;
	try {
		data=await provider(org);
		if (!validSnapshot(data,org)) throw new ProjectSourceError("github_invalid_response");
	} catch (error) {
		const e=error instanceof ProjectSourceError?error:new ProjectSourceError("github_unavailable");
		const retryAt=Math.max(start+COOLDOWN,now()+e.retryAfter*1000);
		store.db.exec("UPDATE project_sync_state SET status=?,code=?,retry_at=? WHERE id=1 AND attempt=?",
			"failed",e.code,retryAt,start);
		return status(e.code,e.status,Math.max(1,Math.ceil((retryAt-now())/1000)));
	}
	let result;
	try { result=commit(data); } catch { result=null; }
	const sourceRetry=count(data.detailRetryAfter)?Math.min(MAX_RETRY,data.detailRetryAfter):0;
	const retryAt=Math.max(start+COOLDOWN,now()+sourceRetry*1000);
	if(!result?.ok){
		store.db.exec("UPDATE project_sync_state SET status=?,code=?,retry_at=? WHERE id=1 AND attempt=?",
			"failed","snapshot_write_failed",retryAt,start);
		return status("snapshot_write_failed",503,Math.max(1,Math.ceil((retryAt-now())/1000)));
	}
	store.db.exec("UPDATE project_sync_state SET status=?,code=NULL,retry_at=? WHERE id=1 AND attempt=?",
		"saved",retryAt,start);
	return result;
}
