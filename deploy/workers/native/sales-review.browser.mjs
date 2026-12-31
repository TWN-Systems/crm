import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
const { chromium } = await import(
	process.env.PLAYWRIGHT_PACKAGE || "playwright-core"
);
const { client } = await import(
	pathToFileURL(
		process.env.SALES_SOURCE ||
			new URL("./sales-ui.js", import.meta.url).pathname,
	)
);
const css = await readFile(
	new URL("./sales-panel.css", import.meta.url),
	"utf8",
);
const html =
	'<!doctype html><html lang="en"><meta charset="utf-8"><style>' +
	css +
	'</style><main><h1>Sales &amp; feedback</h1><div class="sales-desk" data-sales-desk><p>Review pipeline, project metrics, inbox and feedback.</p><nav class="sales-tabs" aria-label="Sales sections"></nav><div class="sales-toolbar"><input type="search" aria-label="Filter sales view"><button id="refresh">Refresh</button></div><p id="notice" role="status"></p><div id="view" aria-live="polite">Loading workspace…</div></div></main><script src="/sales.js"></script></html>';
const server = createServer((req, res) => {
	res.writeHead(200, {
		"Content-Type": req.url === "/sales.js" ? "text/javascript" : "text/html",
		"Cache-Control": "no-store",
	});
	res.end(req.url === "/sales.js" ? client : html);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const url = "http://127.0.0.1:" + server.address().port + "/tascloud/sales";
const browser = await chromium.launch({
	executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
	args: ["--no-sandbox"],
	headless: true,
});
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const a = "a".repeat(64),
	b = "b".repeat(64),
	revision = "c".repeat(64);
let salesUnavailable = true,
	archiveMode = "conflict",
	reports = [a, b],
	archivePosts = [],
	inspects = [],
	listRequests = 0;
const dealDb = {
	brand: "tascloud",
	org: "Tasmanian-Cloud",
	deals: [],
	inbox: [],
	orders: [],
	metrics: [],
	trends: [],
	current: null,
};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
await page.route("**/api/sales", async (route) => {
	if (salesUnavailable) return route.fulfill({ status: 503, json: {} });
	return route.fulfill({ status: 200, json: dealDb });
});
await page.route(/\/api\/bugdrop(?:\/.*)?(?:\?.*)?$/, async (route) => {
	const request = route.request(),
		path = new URL(request.url()).pathname;
	if (path.endsWith("/archive")) {
		archivePosts.push({
			path,
			body: request.postDataJSON(),
			origin: new URL(request.url()).origin,
		});
		if (archiveMode === "conflict")
			return route.fulfill({ status: 409, json: {} });
		if (archiveMode === "malformed")
			return route.fulfill({
				status: 200,
				json: { id: b, revision, state: "pending" },
			});
		reports = reports.filter((id) => !path.includes(id));
		return route.fulfill({
			status: 200,
			json: {
				id: b,
				revision,
				disposition: "duplicate",
				state: "archived",
				receiptId: "d".repeat(64),
				archivedAt: "2026-12-30T00:00:00.000Z",
				duplicate: true,
			},
		});
	}
	if (path === "/api/bugdrop/health")
		return route.fulfill({ status: 200, json: { site: "tascloud", schemaVersion: 1, origin: "unknown", window: "retained-inventory", pending: reports.length, archived: 2-reports.length, attempts: reports.length, triageEnabled: true, triage: {attention:0, delivered:reports.length, disabled:0, retry:0, scheduled:0} } });
	if (path === "/api/bugdrop") {
		listRequests++;
		return route.fulfill({
			status: 200,
			json: {
				items: reports.map((id) => ({
					id,
					surface: id === a ? "First" : "Second",
					checkId: "fixture",
					receivedAt: "2026-12-30",
				})),
				nextCursor: null,
				more: false,
			},
		});
	}
	const id = path.split("/").at(-1);
	inspects.push(id);
	if (id === a) await wait(400);
	return route.fulfill({
		status: 200,
		json: {
			id,
			revision,
			report: "synthetic " + (id === a ? "first" : "second") + " report",
		},
	});
});
try {
	await page.goto(url);
	await page.getByRole("button", { name: "Bugdrop", exact: true }).click();
	const first = page.getByText("First · fixture", { exact: true });
	if (process.env.BASELINE_CONTROL === "1") {
		try {
			await first.waitFor({ timeout: 1500 });
			throw Error("Baseline unexpectedly passed");
		} catch (e) {
			if (String(e).includes("Baseline unexpectedly passed")) throw e;
		}
		console.log(
			"RED baseline: private Bugdrop never rendered after unrelated sales 503",
		);
	} else {
		await page.getByText("Retained reports only.", {exact:false}).waitFor();
		assert.equal(listRequests, 0);
		await page.getByRole("button", { name: "Open pending reports", exact:true }).click();
		await first.waitFor();
		assert.equal(
			await page
				.getByRole("button", { name: "Work order", exact: true })
				.count(),
			0,
		);
		salesUnavailable = false;
		await page.getByRole("button", { name: "Refresh", exact: true }).click();
		await first.waitFor();
		const inspect = page.getByRole("button", { name: "Inspect", exact: true });
		await inspect.first().click();
		await inspect.last().click();
		await page.getByText("synthetic second report", { exact: false }).waitFor();
		await wait(500);
		assert.equal(
			await page
				.getByRole("heading", { name: "Private report", exact: true })
				.count(),
			1,
		);
		assert.equal(
			await page.getByText("synthetic first report", { exact: false }).count(),
			0,
		);
		page.once("dialog", (d) => d.dismiss());
		await page
			.getByRole("button", { name: "Archive · duplicate", exact: true })
			.click();
		assert.equal(archivePosts.length, 0);
		page.once("dialog", (d) => d.accept());
		await page
			.getByRole("button", { name: "Archive · duplicate", exact: true })
			.click();
		await page
			.getByText("Unable to complete this action.", { exact: false })
			.waitFor();
		assert.equal(archivePosts.length, 1);
		assert.deepEqual(archivePosts[0].body, {
			schemaVersion: 1,
			revision,
			disposition: "duplicate",
		});
		archiveMode = "malformed";
		page.once("dialog", (d) => d.accept());
		await page
			.getByRole("button", { name: "Archive · duplicate", exact: true })
			.click();
		await page
			.getByText("Unable to complete this action.", { exact: false })
			.waitFor();
		assert.equal(archivePosts.length, 2);
		assert.equal(
			await page.getByText("Report archived.", { exact: true }).count(),
			0,
		);
		archiveMode = "success";
		page.once("dialog", (d) => d.accept());
		await page
			.getByRole("button", { name: "Archive · duplicate", exact: true })
			.click();
		await page.getByText("Report archived.", { exact: true }).waitFor();
		assert.equal(archivePosts.length, 3);
		assert.equal(
			await page.getByText("Second · fixture", { exact: true }).count(),
			0,
		);
		assert.equal(
			await page
				.getByRole("heading", { name: "Private report", exact: true })
				.count(),
			0,
		);
		await page.getByRole("button", { name: "Inspect", exact: true }).click();
		await page.getByRole("button", { name: "Pipeline", exact: true }).click();
		await wait(500);
		assert.equal(
			await page
				.getByRole("heading", { name: "Private report", exact: true })
				.count(),
			0,
		);
		assert.equal(archivePosts.length, 3);
		console.log(
			"GREEN browser: independent queue, stale inspect denial, cancel no write, 409/malformed receipt preserves review, exact revision archive and list refresh, tab invalidation",
		);
	}
} finally {
	await browser.close();
	await new Promise((resolve) => server.close(resolve));
}
