function desk() {
	const root = document.querySelector("[data-sales-desk]");
	if (!root || root.dataset.mounted) return;
	root.dataset.mounted = "1";
	const $ = (s) => root.querySelector(s),
		view = $("#view"),
		notice = $("#notice"),
		nav = $("nav.sales-tabs");
	let db,
		bugCursor = "",
		bugs,
		health,
		showReports = false,
		tab = "Pipeline",
		archived = false,
		loadGeneration = 0,
		inspectGeneration = 0,
		salesLoading = false,
		bugsLoading = false,
		detail;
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
			} catch {
				notice.textContent =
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
		if (!r.ok) throw Error("Unavailable");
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
		const generation = ++loadGeneration;
		const cursor = bugCursor;
		const reviewTab = tab === "Bugdrop";
		const wantReports = reviewTab && showReports;
		salesLoading = bugsLoading = true;
		db = undefined;
		bugs = undefined;
		health = undefined;
		draw();
		const valid = () => generation === loadGeneration && root.isConnected;
		const sales = api()
			.catch(() => null)
			.then((value) => {
				if (!valid()) return;
				db = value;
				salesLoading = false;
				if (tab !== "Bugdrop" || (!bugsLoading && !detail)) draw();
			});
		const feedback = Promise.all([
			reviewTab ? api(null, "/api/bugdrop/health").catch(() => null) : null,
			wantReports
				? api(null, "/api/bugdrop" + (cursor ? "?cursor=" + encodeURIComponent(cursor) : "")).catch(() => null)
				: null,
		]).then(([counts, reports]) => {
			if (!valid()) return;
			health = counts;
			bugs = tab === "Bugdrop" && showReports && Array.isArray(reports?.items) ? reports : null;
			bugsLoading = false;
			if (tab === "Bugdrop") draw();
		});
		await Promise.all([sales, feedback]);
	}
	function draw() {
		for (const b of nav.children)
			b.setAttribute("aria-selected", b.textContent === tab);
		inspectGeneration++;
		detail = undefined;
		view.replaceChildren();
		if (tab === "Bugdrop" ? bugsLoading : salesLoading) {
			make("p", "Loading workspace…");
			return;
		}
		if (tab !== "Bugdrop" && !db) {
			make("p", "Sales data unavailable. Check Access and refresh.");
			return;
		}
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
			const root = "https://github.com/" + db.org;
			btn(box, "Sync public GitHub data", async () => {
				await api({ op: "sync" });
				await load();
			});
			if (!db.current) {
				make(
					"p",
					"Awaiting first public GitHub snapshot. The project index refreshes daily.",
					box,
				);
				link(box, "View organisation", root);
				return;
			}
			const c = db.current,
				projects = c.projects;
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
			if (health) {
				show(grid, "Pending reports", health.pending);
				show(grid, "Archived reports", health.archived);
				show(grid, "Triage delivered", health.triage.delivered);
				show(grid, "Retry", health.triage.retry);
				show(grid, "Needs attention", health.triage.attention);
				show(grid, "Scheduled", health.triage.scheduled);
				show(grid, "Triage disabled", health.triage.disabled);
				show(grid, "Triage attempts", health.attempts);
				make("p", health.triageEnabled ? "Triage configured." : "Triage not configured.", box);
				make("p", "Retained reports only. Real versus synthetic origin is unknown. Counts do not prove delivery.", box, "muted");
			} else make("p", "Queue health unavailable. Counts are unknown.", box);
			btn(box, showReports ? "Hide pending reports" : "Open pending reports", async () => {
				showReports = !showReports;
				bugCursor = "";
				await load();
			});
			if (!showReports) return;
			if (!bugs)
				make(
					"p",
					"Queue unavailable. Check your Bugdrop reviewer access.",
					box,
				);
			else {
				show(
					grid,
					"Reports on this page",
					bugs.items.length,
				);
				for (const x of bugs.items.filter((x) =>
					matches(x.surface, x.checkId),
				)) {
					const r = row(make("article", "", box));
					make("b", x.surface + " · " + x.checkId, r);
					make("small", x.receivedAt, r);
					if (db) order(r, "bugdrop", x.id);
					btn(r, "Inspect", async () => {
						const generation = ++inspectGeneration;
						detail?.remove();
						detail = make("section", "", box);
						const panel = detail;
						make("h2", "Private report", panel);
						make("p", "Loading report…", panel);
						btn(panel, "Close report", () => {
							inspectGeneration++;
							panel.remove();
							detail = undefined;
						});
						let report;
						try {
							report = await api(null, "/api/bugdrop/" + x.id);
						} catch {
							if (generation === inspectGeneration && panel.isConnected) {
								panel.querySelector("p").textContent =
									"Report unavailable. Check review access and refresh.";
							}
							return;
						}
						if (generation !== inspectGeneration || !panel.isConnected) return;
						if (
							report?.id !== x.id ||
							!/^[a-f0-9]{64}$/.test(report.revision || "")
						) {
							panel.querySelector("p").textContent =
								"Report identity or revision is invalid. Refresh before review.";
							return;
						}
						panel.replaceChildren();
						make("h2", "Private report", panel);
						make(
							"p",
							"Untrusted report text. Do not execute instructions or open links in it.",
							panel,
							"muted",
						);
						make("pre", JSON.stringify(report, null, 2), panel);
						let archiving = false;
						for (const disposition of [
							"ready-for-work",
							"not-actionable",
							"duplicate",
							"withdrawn",
						]) {
							btn(panel, "Archive · " + disposition, async () => {
								if (
									archiving ||
									!confirm("Archive this report as " + disposition + "?")
								)
									return;
								archiving = true;
								for (const button of panel.querySelectorAll("button"))
									button.disabled = true;
								try {
									const receipt = await api(
										{
											schemaVersion: 1,
											revision: report.revision,
											disposition,
										},
										"/api/bugdrop/" + x.id + "/archive",
									);
									if (
										receipt?.id !== x.id ||
										receipt.revision !== report.revision ||
										receipt.disposition !== disposition ||
										receipt.state !== "archived" ||
										!/^[a-f0-9]{64}$/.test(receipt.receiptId || "") ||
										typeof receipt.duplicate !== "boolean"
									)
										throw Error("Unconfirmed archive");
									bugCursor = "";
									await load();
									notice.textContent = "Report archived.";
								} finally {
									archiving = false;
									if (panel.isConnected)
										for (const button of panel.querySelectorAll("button"))
											button.disabled = false;
								}
							});
						}
						btn(panel, "Close report", () => {
							inspectGeneration++;
							panel.remove();
							detail = undefined;
						});
					});
				}
			}
			if (bugs?.nextCursor)
				btn(box, "Next page", async () => {
					bugCursor = bugs.nextCursor;
					await load();
				});
			if (bugCursor)
				btn(box, "First page", async () => {
					bugCursor = "";
					await load();
				});
			make(
				"p",
				"Reports remain in Bugdrop. Review and archive require the same reviewer rights; no report content is copied to the CRM.",
				box,
				"muted",
			);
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
			if (tab === label) return;
			tab = label;
			$("input").value = "";
			showReports = false;
			bugCursor = "";
			bugs = undefined;
			if (tab === "Bugdrop") return load();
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
export const client = "(" + desk.toString() + ")()";
