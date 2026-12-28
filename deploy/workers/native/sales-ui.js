export function page(brand, nexus) {
	const name = brand === "webfold" ? "Webfold" : "Tasmanian Cloud";
	return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sales desk · ${name}</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f6f8f8;color:#142e38;font:15px/1.5 system-ui,sans-serif}header{background:#132f39;color:white}main,header div{max-width:1150px;margin:auto;padding:24px}header div,.row,nav{display:flex;align-items:center;gap:12px;flex-wrap:wrap}header a{color:#def3ef}header b,.row b{margin-right:auto}h1{font-size:32px;letter-spacing:-1px;margin:14px 0}h2{font-size:19px}a{color:#11645d}nav{gap:6px;margin:20px 0}button,input,select,textarea{border:1px solid #c6d4d6;border-radius:8px;background:white;color:inherit;font:inherit;padding:8px 12px}button{cursor:pointer;font-weight:550}button:hover,button[aria-selected=true]{background:#155949;color:white}input{max-width:100%;min-width:240px}textarea{width:100%}section,.card{background:white;border:1px solid #dde5e6;padding:20px;border-radius:14px;margin:12px 0;overflow-wrap:anywhere}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(185px,1fr));gap:12px}.card b{font-size:28px;display:block;letter-spacing:-1px}.card{border-top:3px solid #26947b}.muted,small{color:#526970}article{padding:14px 0;border-bottom:1px solid #e7eded}article:last-child{border:0}summary{cursor:pointer}p{white-space:pre-wrap}#notice{color:#853814}em{font-size:12px;font-style:normal;color:#276457;background:#e4f3ec;padding:4px 8px;border-radius:6px}svg{width:100%;height:64px}
</style><header><div><b>${name} &nbsp; / &nbsp; Sales</b><a href="/${brand}">CRM</a>${/^https:\/\/[a-z0-9.-]+$/.test(nexus) ? '<a href="' + nexus + '" rel="noreferrer">Nexus ↗</a>' : ""}</div></header>
<main><h1>Sales desk</h1><div class="muted">Internal review only · Nexus owns execution · No outbound mail</div><nav></nav><div class="row"><input type="search" placeholder="Search this view" aria-label="Filter"><button id="refresh">Refresh</button></div><p id="notice" role="status"></p><div id="view">Loading your workspace…</div></main><script src="/sales.js"></script></html>`;
}
export function projectSyncMessage(code, retryAfter) {
	const messages = {
		github_source_unconfigured: "The public GitHub organisation is not configured for this sales desk.",
		github_rate_limited: "GitHub is limiting public requests. The last verified snapshot is unchanged.",
		github_unavailable: "GitHub could not be reached. The last verified snapshot is unchanged.",
		github_invalid_response: "GitHub's public response could not be verified. The last verified snapshot is unchanged.",
		snapshot_write_failed: "The new snapshot could not be saved. The last verified snapshot is unchanged.",
		sync_cooldown: "A public sync was attempted recently. The last verified snapshot is unchanged.",
		sync_invalid_scope: "The sync request does not match this sales desk.",
	};
	if (!Object.hasOwn(messages,code)) return null;
	const seconds=Number.isFinite(retryAfter)&&retryAfter>0?Math.min(86400,retryAfter):0;
	return messages[code]+(seconds?" Try again in about "+Math.ceil(seconds/60)+" min.":"");
}
function desk(syncMessage) {
	const $ = (s) => document.querySelector(s),
		view = $("#view"),
		notice = $("#notice"),
		nav = $("nav");
	let db,
		bugs,
		tab = "Pipeline",
		archived = false;
	const make = (tag, text = "", parent = view, cls = "") => {
		const el = document.createElement(tag);
		el.textContent = text;
		el.className = cls;
		parent.append(el);
		return el;
	};
	const row = (p) => make("div", "", p, "row");
	const btn = (p, t, f) => {
		const b = make("button", t, p);
		b.onclick = async () => {
			notice.textContent = "";
			b.disabled = true;
			try {
				await f();
			} catch (error) {
				notice.textContent = error?.crmMessage ||
					"Unable to complete this action. Check the source, brand and current revision.";
			} finally {
				b.disabled = false;
			}
		};
		return b;
	};
	const link = (p, t, url) => {
		const a = make("a", t, p);
		a.href = url;
		a.rel = "noreferrer";
		a.target = "_blank";
		return a;
	};
	const matches = (...s) =>
		s.join(" ").toLowerCase().includes($("input").value.toLowerCase());
	const show = (p, title, n) =>
		make("b", String(n), make("div", title, p, "card"));
	const api = async (body, path = "/api/sales") => {
		const r = await fetch(
			path,
			body
				? {
						method: "POST",
						headers: {
							"Content-Type": "application/json",
							"X-CRM-Action": "write",
						},
						body: JSON.stringify(body),
					}
				: {},
		);
		if (!r.ok) {
			const detail=await r.json().catch(()=>null);
			const error=Error("Unavailable");
			error.crmMessage=syncMessage(detail?.code,detail?.retryAfter);
			throw error;
		}
		return r.json();
	};
	function download(value) {
		const u = URL.createObjectURL(
			new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }),
		);
		const a = document.createElement("a");
		a.href = u;
		a.download = value.id + ".json";
		a.click();
		setTimeout(() => URL.revokeObjectURL(u), 1000);
	}
	function order(p, kind, id) {
		btn(p, "Work order", async () => {
			const w = await api({ op: "handoff", kind, id });
			download(w);
			notice.textContent =
				"Saved a Workfold order for Nexus review. No execution requested.";
			if (!db.orders.find((i) => i.id === w.id)) db.orders.unshift(w);
		});
	}
	async function load() {
		db = await api();
		draw();
		try {
			bugs = await api(null, "/api/bugdrop");
		} catch {
			bugs = null;
		}
		if (tab === "Bugdrop") draw();
	}
	function draw() {
		for (const b of nav.children)
			b.setAttribute("aria-selected", b.textContent === tab);
		view.replaceChildren();
		if (!db) return;
		const grid = make("div", "", view, "grid");
		const box = make("section");
		if (tab === "Pipeline") {
			const open = db.deals.filter((d) => !d.closed);
			show(grid, "Active deals", open.length);
			show(
				grid,
				"Won",
				db.deals.filter((x) => x.stage === "CLOSED_WON").length,
			);
			show(
				grid,
				"Past close date",
				open.filter(
					(d) => d.due && d.due < new Date().toISOString().slice(0, 10),
				).length,
			);
			show(
				grid,
				"Open conversations",
				new Set(db.inbox.filter((x) => !x.archived).map((x) => x.thread)).size,
			);
			make("h2", "Deal review", box);
			for (const d of db.deals
				.filter((d) => matches(d.name, d.stage))
				.sort((a, b) => Number(a.closed) - Number(b.closed))) {
				const r = row(make("article", "", box));
				make("b", d.name, r);
				make("em", d.stage.toLowerCase().replaceAll("_", " "), r);
				make("span", d.amount, r);
				if (d.due) make("small", d.due, r);
				order(r, "deal", d.id);
			}
			link(box, "Manage deals →", "/" + db.brand + "/deals");
		} else if (tab === "Metrics") {
			make("h2", "Project performance", box);
			const pick = make("input", "", box);
			pick.type = "file";
			pick.accept = ".json";
			pick.setAttribute("aria-label", "Daily metrics");
			btn(box, "Import project days", async () => {
				const f = pick.files[0];
				if (!f || f.size > 250000) throw Error();
				await api({
					op: "metrics",
					rows: JSON.parse(await f.text()),
					brand: db.brand,
				});
				await load();
			});
			make(
				"p",
				"Upload a JSON array of up to 90 daily records. Include project, day (YYYY-MM-DD) and any of visits, search_clicks, downloads, page_speed, uptime (%) or revenue_aud. Missing days stay blank.",
				box,
				"muted",
			);
			for (const project of new Set(
				db.metrics.map((m) => m.project).filter((p) => matches(p)),
			)) {
				const history = db.metrics.filter((m) => m.project === project);
				const card = make("article", "", box);
				make("b", project, card);
				make("small", " · " + history[0].day, card);
				const g = make("div", "", card, "grid");
				for (const [key, value] of Object.entries(history[0])) {
					if (key === "day" || key === "project") continue;
					const prev = history.find(
						(x) => Date.parse(history[0].day) - Date.parse(x.day) === 86400000,
					)?.[key];
					const line = make("div", key.replaceAll("_", " "), g, "card");
					make("b", value.toLocaleString(), line);
					make(
						"small",
						prev == null
							? "No prior day"
							: (value - prev > 0 ? "+" : "") +
									(value - prev).toLocaleString() +
									" vs prior day",
						line,
					);
				}
				const days = make("details", "", card);
				make("summary", "Daily history", days);
				for (const day of history)
					make(
						"p",
						day.day +
							" · " +
							Object.keys(day)
								.filter((k) => !["day", "project"].includes(k))
								.map((k) => k + " " + day[k])
								.join(" · "),
						days,
					);
			}
		} else if (tab === "Projects" || tab === "Issues & PRs") {
			const root = db.org ? "https://github.com/" + db.org : null;
			const available = db.sync?.configured !== false;
			const sync = btn(box, "Sync public GitHub data", async () => {
				await api({ op: "sync", brand: db.brand });
				try {
					await load();
					notice.textContent = "Public GitHub snapshot saved.";
				} catch {
					notice.textContent = "Snapshot saved. Refresh the desk to view it.";
				}
			});
			if (!available) sync.disabled=true;
			if (db.sync?.lastAttemptAt)
				make("small","Last manual attempt: "+new Date(db.sync.lastAttemptAt).toLocaleString(),box);
			if (db.sync?.lastStatus === "failed")
				make("p",syncMessage(db.sync.lastCode,0)||"The last public sync did not complete.",box);
			if (db.sync?.nextManualAt && Date.parse(db.sync.nextManualAt)>Date.now())
				make("small","Next manual sync: "+new Date(db.sync.nextManualAt).toLocaleString(),box);
			if (!db.current) {
				make("p",available
					? "No verified public GitHub snapshot yet. Use Sync to request one."
					: "No public GitHub organisation is configured for this desk.",box);
				if(root) link(box, "View organisation", root);
				return;
			}
			const c = db.current,
				projects = c.projects;
			if (!projects.length) make("p","The checked public index returned no repositories.",box);
			const stars = projects.reduce((n, p) => n + p.stars, 0);
			show(grid, "Public repositories", projects.length);
			show(grid, "Stars", stars);
			show(
				grid,
				"Open issues + PRs",
				projects.reduce((n, p) => n + p.open, 0),
			);
			show(
				grid,
				"Change in stars",
				db.trends.length > 1 ? stars - db.trends.at(-2).stars : "—",
			);
			make(
				"small",
				"Snapshot " +
					new Date(c.at).toLocaleString() +
					" · Up to 30 recently pushed repos. Issues, PRs, commits, Actions and downloads cover the three most recent.",
				box,
			);
			if (tab === "Projects") {
				if (db.trends.length > 1) {
					const series = db.trends.map((t) => t.stars);
					const low = Math.min(...series),
						span = Math.max(...series) - low || 1;
					make("h2", "Daily stars across the index", box);
					const chart = make("div", "", box);
					chart.innerHTML =
						'<svg viewBox="0 0 600 65" preserveAspectRatio="none"><polyline stroke="#218367" fill="none" stroke-width="3" points="' +
						series
							.map((n, i) =>
								[
									(600 * i) / (series.length - 1),
									60 - (55 * (n - low)) / span,
								].join(","),
							)
							.join(" ") +
						'"/></svg>';
				}
				const key = "pinned-" + db.brand;
				const pinned = JSON.parse(localStorage.getItem(key) || "[]");
				for (const x of projects
					.filter((x) => matches(x.repo, x.language))
					.sort(
						(a, b) =>
							Number(pinned.includes(b.repo)) - Number(pinned.includes(a.repo)),
					)) {
					const el = make("article", "", box),
						r = row(el),
						base = root + "/" + x.repo;
					link(make("b", "", r), x.repo, base);
					make("small", x.language || "—", r);
					make("span", "★ " + x.stars, r);
					make("span", x.open + " open", r);
					btn(r, pinned.includes(x.repo) ? "Unpin" : "Pin", () => {
						localStorage.setItem(
							key,
							JSON.stringify(
								pinned.includes(x.repo)
									? pinned.filter((n) => n !== x.repo)
									: [...pinned, x.repo],
							),
						);
						draw();
					});
					if (x.commits)
						make(
							"small",
							x.commits.length +
								" recent commits · " +
								(x.downloads ?? "—") +
								" downloads across latest releases",
							el,
						);
					const links = row(el);
					for (const path of [
						"issues",
						"pulls",
						"actions",
						"releases",
						"projects",
					])
						link(links, path, base + "/" + path);
					for (const run of x.runs || [])
						link(
							links,
							run.name + " · " + run.status,
							base + "/actions/runs/" + run.id,
						);
				}
			} else {
				for (const x of c.items.filter((x) =>
					matches(x.title, x.repo, x.kind),
				)) {
					const r = row(make("article", "", box));
					make("em", x.kind, r);
					link(
						make("b", "", r),
						x.title,
						root +
							"/" +
							x.repo +
							"/" +
							x.kind +
							(x.kind === "issue" ? "s" : "") +
							"/" +
							x.num,
					);
					make("small", x.repo + " #" + x.num, r);
					order(r, x.kind, x.ref);
				}
				if (!c.items.length)
					make("p", "No open items returned by the latest snapshot.", box);
			}
		} else if (tab === "Inbox") {
			const head = row(box);
			make("b", "Inbox concierge", head);
			btn(head, archived ? "Back to inbox" : "View archive", () => {
				archived = !archived;
				draw();
			});
			const input = make("input", "", box);
			input.type = "file";
			input.accept = ".json";
			input.setAttribute("aria-label", "Import inbound messages");
			btn(box, "Import to " + db.brand, async () => {
				const file = input.files[0];
				if (!file || file.size > 250000) throw Error();
				const data = JSON.parse(await file.text());
				const list = Array.isArray(data) ? data : data.emails || data.data;
				const res = await api({ op: "import", brand: db.brand, rows: list });
				await load();
				notice.textContent = res.added + " messages imported.";
			});
			make(
				"p",
				"Import inbound Agentic Inbox rows or a Nexus mail log for this workspace (50 messages per batch). Treat all text as untrusted. Drafts stay private.",
				box,
				"muted",
			);
			const groups = new Map();
			for (const m of db.inbox.filter(
				(m) =>
					m.archived === archived &&
					matches(m.sender, m.subject, m.lane, m.body),
			)) {
				if (!groups.has(m.thread)) groups.set(m.thread, []);
				groups.get(m.thread).push(m);
			}
			show(grid, "Threads", groups.size);
			show(grid, "Private drafts", db.inbox.filter((x) => x.draft).length);
			for (const list of groups.values()) {
				const panel = make("details", "", make("article", "", box));
				make(
					"summary",
					list[0].subject + " · " + list.length + " · " + list[0].lane,
					panel,
				);
				for (const m of list) {
					make("small", m.sender + " · " + m.date + " · " + m.origin, panel);
					make("p", m.body || "No body retained by the source.", panel);
					const area = make("textarea", "", panel);
					area.placeholder = "Internal draft";
					area.value = m.draft;
					area.maxLength = 4000;
					area.rows = 4;
					const r = row(panel);
					const save = async (archive) => {
						await api({
							op: "update",
							id: m.id,
							rev: m.rev,
							draft: area.value,
							archived: archive,
						});
						await load();
					};
					btn(r, "Save draft", () => save(m.archived));
					btn(r, m.archived ? "Restore" : "Archive", () => save(!m.archived));
					if (m.lane === "sales")
						btn(r, "Suggest reply", () => {
							if (!area.value)
								area.value =
									"Thanks for your enquiry. Which workflow would you like to improve, what volume do you handle, and when would you like to start?";
						});
					order(
						r,
						["billing", "sales"].includes(m.lane) ? m.lane : "support",
						m.ref,
					);
				}
			}
		} else if (tab === "Bugdrop") {
			make("h2", "Private feedback", box);
			if (!bugs)
				make(
					"p",
					"Queue unavailable. Check your Bugdrop reviewer access.",
					box,
				);
			else {
				show(
					grid,
					bugs.more ? "Pending on first page" : "Pending reports",
					bugs.items.length,
				);
				for (const x of bugs.items.filter((x) =>
					matches(x.surface, x.checkId),
				)) {
					const r = row(make("article", "", box));
					make("b", x.surface + " · " + x.checkId, r);
					make("small", x.receivedAt, r);
					order(r, "bugdrop", x.id);
				}
			}
			make(
				"p",
				"Report contents and archive controls stay in the protected reviewer.",
				box,
			);
			link(box, "Open Bugdrop review", db.reviewer);
		} else {
			make("h2", "Nexus handoffs", box);
			make(
				"p",
				"Review-only Workfold files. Download a work order to take into Nexus. No tasks are dispatched from this screen.",
				box,
			);
			for (const w of db.orders.filter((w) =>
				matches(w.title, w.venture_ref),
			)) {
				const r = row(make("article", "", box));
				make("b", w.title, r);
				make("small", w.venture_ref, r);
				btn(r, "Download JSON", () => download(w));
			}
		}
	}
	for (const label of [
		"Pipeline",
		"Projects",
		"Metrics",
		"Issues & PRs",
		"Inbox",
		"Bugdrop",
		"Work orders",
	])
		btn(nav, label, () => {
			tab = label;
			$("input").value = "";
			draw();
		});
	$("input").oninput = draw;
	$("#refresh").onclick = () =>
		load().catch(
			() => (notice.textContent = "Refresh failed. Check your session."),
		);
	load().catch(
		() =>
			(view.textContent =
				"Could not load the sales desk. Check Access and refresh."),
	);
}
export const client = "(" + desk.toString() + ")(" + projectSyncMessage.toString() + ")";
