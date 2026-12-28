const tables = {
	records: "id,kind,data,rev,archived,updated,owner",
	history: "seq,record,action,at,actor",
	profile: "name,website,id",
	stages: "record,rev,stage,at,actor,reason",
	files: "id,record,name,size,ready,created",
};

export function snapshot(store) {
	return Object.fromEntries(
		Object.entries(tables).map(([name, columns]) => [
			name,
			store.rows("SELECT " + columns + " FROM " + name),
		]),
	);
}

export async function restore(store, req) {
	const done = () => store.rows("SELECT 1 FROM cutover WHERE id=1").length;
	store.db.exec("CREATE TABLE IF NOT EXISTS cutover(id INTEGER PRIMARY KEY)");
	store.db.exec("CREATE TABLE IF NOT EXISTS cutover_receipt(id INTEGER PRIMARY KEY, report TEXT NOT NULL)");
	if (done()) return;
	if (!req.headers.has("x-crm-snapshot")) throw new Response(null,{status:503});
	const source = store.env.LEGACY;
	const legacy = source.get(source.idFromName("crm-v1:tascloud"));
	const response = await legacy.fetch("https://snapshot.invalid/internal/tascloud", {
		headers: { "x-crm-snapshot": req.headers.get("x-crm-snapshot") || "" },
	});
	if (!response.ok) throw new Response(null, {status:503});
	const data = await response.json();
	store.store.transactionSync(() => {
		if (done()) return;
		for (const [name, columns] of Object.entries(tables)) {
			if (store.rows("SELECT 1 FROM " + name + " LIMIT 1").length)
				throw new Response(null, {status:409});
			const keys = columns.split(",");
			for (const row of data[name]) {
				store.db.exec("INSERT INTO " + name + "(" + columns + ") VALUES (" + keys.map(() => "?").join(",") + ")", ...keys.map(k => row[k]));
			}
		}
		const copy = snapshot(store);
		const counts = {};
		for (const [table, columns] of Object.entries(tables)) {
			const keys = columns.split(",");
			const ordered = rows => rows.map(row => JSON.stringify(keys.map(key => row[key]))).sort();
			const expected = ordered(data[table]);
			const actual = ordered(copy[table]);
			if (expected.length !== actual.length || expected.some((row, i) => row !== actual[i]))
				throw new Response(null, {status:409});
			counts[table] = actual.length;
		}
		store.db.exec("INSERT INTO cutover_receipt VALUES (1,?)", JSON.stringify({verified:true, counts, at:Date.now()}));
		store.db.exec("INSERT INTO cutover VALUES (1)");
	});
}
