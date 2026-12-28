function validHost(value) {
	return (
		typeof value === "string" &&
		value.length <= 253 &&
		value.endsWith(".au") &&
		!/^(com|org|net|gov|id|edu|asn|csiro)\.au$/.test(value) &&
		value
			.split(".")
			.every((x) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(x))
	);
}

export function prepare(store) {
	store.db.exec(
		"CREATE TABLE IF NOT EXISTS company_audits_v1(company TEXT NOT NULL, domain TEXT NOT NULL, measured TEXT NOT NULL, snapshot TEXT NOT NULL, digest TEXT NOT NULL, seo INTEGER NOT NULL, readability INTEGER NOT NULL, PRIMARY KEY(company,domain))",
	);
}

export function visible(store) {
	return store.rows(
		"SELECT a.*,json_extract(r.data,'$.name') AS companyName FROM company_audits_v1 a JOIN records r ON a.company=r.id WHERE r.kind='company' AND r.archived=0 AND lower(json_extract(r.data,'$.domain'))=a.domain ORDER BY a.measured DESC LIMIT 100",
	);
}

export function review(store, brand, input, actor) {
	const e = input.evidence;
	const reject = (status = 422) =>
		Response.json(
			{ error: "Check the source, workspace, date and unique company domain" },
			{ status },
		);
	if (
		!actor ||
		actor === "scheduler" ||
		!["webfold", "tascloud"].includes(brand) ||
		store.env.CRM_BRAND !== brand ||
		e?.brand !== brand
	)
		return reject(403);
	if (
		e.schema !== "au-audit-v1" ||
		Object.keys(e).sort().join(",") !==
			"brand,digest,domain,find,measured,read,schema,snapshot" ||
		!validHost(e.domain) ||
		typeof e.digest !== "string" ||
		!/^[a-f0-9]{64}$/.test(e.digest) ||
		typeof e.snapshot !== "string" ||
		!/^[A-Za-z0-9._-]{1,90}$/.test(e.snapshot) ||
		![e.find, e.read].every((x) => Number.isInteger(x) && x >= 0 && x <= 100)
	)
		return reject();
	const time = Date.parse(e.measured);
	if (
		!Number.isFinite(time) ||
		new Date(time).toISOString() !== e.measured ||
		time > Date.now()
	)
		return reject();
	return store.store.transactionSync(() => {
		const hits = store.rows(
			"SELECT id,rev,json_extract(data,'$.name') AS name FROM records WHERE archived=0 AND kind='company' AND lower(json_extract(data,'$.domain'))=? LIMIT 2",
			e.domain,
		);
		if (hits.length !== 1) return reject(409);
		const { id, rev, name } = hits[0];
		if (input.op === "auditPreview") return Response.json({ id, rev, name });
		if (input.op !== "auditAttach" || input.id !== id || input.rev !== rev)
			return reject(409);
		const old = store.rows(
			"SELECT * FROM company_audits_v1 WHERE company=? AND domain=?",
			id,
			e.domain,
		)[0];
		if (old && old.measured >= e.measured) {
			if (
				old.measured === e.measured &&
				old.digest === e.digest &&
				old.seo === e.find &&
				old.readability === e.read &&
				old.snapshot === e.snapshot
			)
				return Response.json({ added: false });
			return reject(409);
		}
		store.db.exec(
			"INSERT OR REPLACE INTO company_audits_v1 VALUES(?,?,?,?,?,?,?)",
			id,
			e.domain,
			e.measured,
			e.snapshot,
			e.digest,
			e.find,
			e.read,
		);
		store.audit(id, "attach reviewed AU site evidence", actor);
		return Response.json({ added: true });
	});
}
