const revisions = new Map<string, number>();
export const edgeFetch = async (url: RequestInfo | URL, options?: RequestInit) => {
	const target = new URL(String(url), location.origin);
	const entries = target.pathname.split("/");
	const brand = entries[3];
	const paths = entries[4]?.split(",") ?? [];
	if (options?.method === "POST" && typeof options.body === "string") {
		const batch = JSON.parse(options.body);
		for (const input of Object.values(batch) as {
			id?: string;
			revision?: number;
		}[]) {
			if (input?.id) input.revision = revisions.get(brand + "/" + input.id);
		}
		options = { ...options, body: JSON.stringify(batch) };
	}
	const result = await fetch(url, options);
	if (
		result.ok &&
		result.headers.get("content-type")?.includes("application/json")
	) {
		const data = await result.clone().json();
		for (const [i, path] of paths.entries()) {
			const value = data[i]?.result?.data;
			for (const row of path.endsWith(".list")
				? (value?.rows ?? [])
				: [value]) {
				if (row?.id && Number.isInteger(row.revision)) {
					revisions.set(brand + "/" + row.id, row.revision);
				}
			}
		}
	}
	return result;
};
