const options = {
	qualify: "Review qualification criteria",
	timeline: "Review delivery dates and blockers",
	pricing: "Check scope, cost and margin assumptions",
	evidence: "Check supporting documents and evidence",
	ownership: "Confirm internal ownership and dependencies",
	hold: "Hold for internal review",
};
export function reviewRequest(store, input, actor) {
	const { op, id, job, decision, task } = input;
	const now = Date.now();
	const reply = (value, status = 200) => Response.json(value, { status });
	const error = (message, status = 400) => reply({ error: message }, status);
	store.db.exec("DELETE FROM reviews WHERE expires<=?", now);
	const pending = store.rows(
		"SELECT r.* FROM reviews r JOIN records d ON r.record=d.id AND r.rev=d.rev WHERE r.actor=? AND d.archived=0 ORDER BY r.expires",
		actor,
	);
	if (op === "list")
		return reply(
			pending
				.filter((r) => !r.decision)
				.map((r) => ({ job: r.job, expires: r.expires })),
		);
	if (op === "queue" || op === "status" || op === "cancel") {
		if (typeof id !== "string") return error("Select a record");
		const current = pending.find((r) => r.record === id);
		if (op === "status")
			return reply(
				current
					? {
							job: current.job,
							expires: current.expires,
							decision: options[current.decision] || null,
						}
					: null,
			);
		if (op === "cancel") {
			store.db.exec(
				"DELETE FROM reviews WHERE record=? AND actor=?",
				id,
				actor,
			);
			store.audit(id, "cancel review", actor);
			return reply({ cancelled: true });
		}
		const row = store.one(id);
		if (!row || row.archived || row.kind === "activity")
			return error("Record unavailable", 404);
		if (task && !/^[A-Za-z0-9_-]{1,100}$/.test(task))
			return error("Invalid Nexus task ID");
		if (!current && pending.length >= 20)
			return error("Review queue full", 429);
		const key = crypto.randomUUID();
		store.db.exec(
			"INSERT OR REPLACE INTO reviews(record,actor,rev,job,expires,task,decision) VALUES(?,?,?,?,?,?,NULL)",
			id,
			actor,
			row.rev,
			key,
			now + 1800000,
			task || null,
		);
		store.audit(id, "queue review", actor);
		return reply({ job: key });
	}
	const r = pending.find((v) => v.job === job);
	if (!r || r.decision)
		return error("Review expired, changed or complete", 409);
	if (op === "propose") {
		if (typeof decision !== "string" || !Object.hasOwn(options, decision))
			return error("Unsupported decision");
		store.db.exec("UPDATE reviews SET decision=? WHERE job=?", decision, job);
		store.audit(r.record, "propose " + decision, actor);
		return reply({ proposal: options[decision], requiresHuman: true });
	}
	if (op !== "read") return error("Invalid action");
	const row = store.one(r.record),
		d = JSON.parse(row.data);
	const openTasks = store.rows(
		"SELECT count(*) AS n FROM records WHERE archived=0 AND kind='activity' AND json_extract(data,'$.relatedId')=? AND json_extract(data,'$.type')='TASK' AND json_extract(data,'$.done')!='yes'",
		row.id,
	)[0].n;
	const fileCount = store.rows(
		"SELECT count(*) AS n FROM files WHERE record=? AND ready=1",
		row.id,
	)[0].n;
	const missing = {
		contact: ["title", "companyId"],
		company: ["industry", "domain"],
		deal: ["amount", "companyId", "expectedCloseDate"],
	}[row.kind].filter((k) => !d[k]);
	return reply({
		job,
		kind: row.kind,
		missing,
		stage: d.stage ?? null,
		daysToClose: d.expectedCloseDate
			? Math.ceil((Date.parse(d.expectedCloseDate) - now) / 86400000)
			: null,
		openTasks,
		fileCount,
		nexusTask: r.task,
	});
}
