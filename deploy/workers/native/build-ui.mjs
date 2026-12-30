import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve, dirname } from "node:path";
process.chdir(import.meta.dirname);
const source = resolve("../../../apps/app"),
	dest = resolve(".next-source");
fs.rmSync(dest, { recursive: true, force: true });
fs.mkdirSync(dest);
for (const file of [
	"components",
	"lib",
	"public",
	"tsconfig.json",
	"package.json",
	"postcss.config.mjs",
])
	fs.cpSync(resolve(source, file), resolve(dest, file), { recursive: true });
fs.symlinkSync(
	resolve(source, "node_modules"),
	resolve(dest, "node_modules"),
	"dir",
);
function put(file, body) {
	const path = resolve(dest, file);
	fs.mkdirSync(dirname(path), { recursive: true });
	fs.writeFileSync(path, body);
}
function read(file) {
	return fs.readFileSync(resolve(source, file), "utf8");
}
function change(text, pattern, value) {
	if (!text.match(pattern)) throw Error("Upstream changed " + pattern);
	return text.replace(pattern, value);
}
put(
	"next.config.mjs",
	'export default {output:"export",images:{unoptimized:true},transpilePackages:["@crm/ui","@crm/db","@crm/auth"],turbopack:{root:new URL("../../../../",import.meta.url).pathname},experimental:{cpus:2}}',
);
const fonts = "node_modules/next/dist/next-devtools/server/font/";
for (const type of ["geist-latin", "geist-mono-latin"])
	fs.copyFileSync(
		resolve(source, fonts + type + ".woff2"),
		resolve(dest, "app-" + type + ".woff2"),
	);
put(
	"app/layout.tsx",
	change(
		change(
			read("app/layout.tsx"),
			/@crm\/ui\/globals.css/,
			"./shared.css",
		).replace(
			'import { Geist, Geist_Mono } from "next/font/google";',
			'import localFont from "next/font/local";',
		),
		/const fontSans[^]*?export const metadata/,
		`
const fontSans=localFont({src:"../app-geist-latin.woff2",variable:"--font-geist-sans",weight:"100 900"});
const fontMono=localFont({src:"../app-geist-mono-latin.woff2",variable:"--font-geist-mono",weight:"100 900"});
export const metadata`,
	),
);
put(
	"lib/sign-out.ts",
	'"use client";export async function signOutAndRedirect(){window.location.assign("/cdn-cgi/access/logout")}',
);
put(
	"lib/trpc/client.tsx",
	change(
		(
			read("lib/trpc/client.tsx").replace('"use client";','"use client";\nimport {edgeFetch} from "./edge-fetch";')
		).replace("httpBatchLink({ url:", "httpBatchLink({ fetch:edgeFetch, url:"),
		/"\/api\/trpc"/,
		'"/api/trpc/"+(typeof window==="undefined"?"":location.pathname.split("/")[1])',
	),
);
const root = "app/(app)/[slug]/";
function clientOnly(file, cut) {
	const text = read(root + file);
	if (!text.includes(cut)) throw Error(file);
	return text
		.split(cut)[0]
		.replace(
			/^import .* from "(?:@\/lib\/(?:session|trpc\/(?:hydrate|server))|next\/(?:navigation|server))";$/gm,
			"",
		);
}
put(
	root + "layout.tsx",
	change(
		clientOnly("layout.tsx", "async function loadWorkspace"),
		/<WorkspaceHeader params=\{params\} \/>/,
		"<WorkspaceHeader />",
	) +
		`
import { WorkspaceHeader } from "./workspace-header";
export function generateStaticParams(){return [{slug:"tascloud"},{slug:"webfold"}]}
`,
);
put(
	root + "workspace-header.tsx",
	`"use client";
import {useEffect,useState} from "react";
import {AppHeader,AppHeaderFallback} from "@/components/app-header";
export function WorkspaceHeader(){
 const [user,set]=useState<{name:string,email:string,image:null}>();
 useEffect(()=>{fetch("/api/me").then(r=>{if(r.ok)return r.json();throw Error("Access required")}).then(set).catch(()=>set(undefined))},[]);
 return user?<AppHeader user={user}/>:<AppHeaderFallback/>;
}`,
);
for (const name of ["Summary", "Companies", "Contacts", "Deals"]) {
	const dir = name === "Summary" ? "" : name.toLowerCase() + "/";
	for (const file of fs.readdirSync(resolve(source, root + dir)))
		if (/\.tsx?$/.test(file) && file !== "page.tsx" && file !== "layout.tsx")
			put(root + dir + file, read(root + dir + file));
	const page = dir + "page.tsx";
	put(
		root + page,
		change(
			clientOnly(page, "async function " + name),
			/<\w+ searchParams=\{searchParams\} \/>/,
			name === "Summary" ? "<DashboardSummary />" : "<" + name + "Table />",
		),
	);
}
put("postcss.config.mjs", "export default {plugins:{}}");
put("style.mjs", fs.readFileSync("style.mjs", "utf8"));
execFileSync(process.execPath, ["style.mjs"], { cwd: dest, stdio: "inherit" });
put(
	"components/app-icon-rail.tsx",
	change(
		read("components/app-icon-rail.tsx").replace('{ title: "Settings", href: "/settings"', '{ title: "Sales & feedback", href: "/sales", icon: Partnership, match: "prefix" },\n\t{ title: "Settings", href: "/settings"'),
		/ITEMS\.map\(/g,
		'ITEMS.filter((item)=>["/","/companies","/contacts","/deals","/sales","/settings"].includes(item.href)).map(',
	),
);
put(
	"components/app-header.tsx",
	change(read("components/app-header.tsx"), /<EnrichmentQueue \/>/, ""),
);
put(root + "sales/page.tsx", `"use client";
import {useEffect,useRef} from "react";
import {PageShell,PageShellHeader,PageShellHeading,PageShellContent} from "@/components/page-shell";
import {Button} from "@crm/ui/components/button";
export default function SalesPage(){
 const host=useRef<HTMLDivElement>(null);
 useEffect(()=>{
   const script=document.createElement("script");
   script.src="/sales.js";script.async=true;
   host.current?.append(script);
   return ()=>script.remove();
 },[]);
 return <PageShell><PageShellHeader><PageShellHeading>Sales &amp; feedback</PageShellHeading></PageShellHeader><PageShellContent>
 <div className="sales-desk" data-sales-desk ref={host}>
 <p className="text-muted-foreground text-sm">Review pipeline, project metrics, inbox and feedback. Work orders remain review-only.</p>
 <nav className="sales-tabs" aria-label="Sales sections"></nav>
 <div className="sales-toolbar"><input type="search" aria-label="Filter sales view" placeholder="Search this view"/><Button id="refresh" variant="outline">Refresh</Button></div>
 <p id="notice" role="status"></p><div id="view" aria-live="polite">Loading workspace…</div></div>
 </PageShellContent></PageShell>;
}`);
fs.appendFileSync(resolve(dest,"app/shared.css"), fs.readFileSync("sales-panel.css","utf8"));
put("lib/trpc/edge-fetch.ts", fs.readFileSync("edge-fetch.ts", "utf8"));
put(
	"components/crm/record-tools.tsx",
	fs.readFileSync("record-tools.tsx", "utf8"),
);
for (const kind of ["company", "contact", "deal"]) {
	const file = "components/crm/record-sheet/" + kind + "-sheet.tsx";
	const panel = (mode) => "<Tools id={" + kind + '.id} mode="' + mode + '" />';
	let content = change(
		read(file),
		/import \{ AgentPanel \} from .*;/,
		'import { Tools } from "@/components/crm/record-tools";',
	);
	content = change(content, /<Timeline anchor=.*?\/>/, panel("activity"));
	content = change(content, /<AgentPanel record=.*?\/>/, panel("agent"));
	content = change(
		content,
		/value: "agent",/,
		'value:"files", label:"Files", content:' +
			panel("files") +
			'},{value:"agent",',
	);
	put(file, content);
}
put(
	root + "settings/workspace-form.tsx",
	read(root + "settings/workspace-form.tsx"),
);
put(
	root + "settings/page.tsx",
	clientOnly("settings/page.tsx", "async function Settings")
		.replace(
			/^import .* from "\.\/(agent-model|archive-retention|research-key)";$/gm,
			"",
		)
		.replace("<Settings />", "<WorkspaceForm />")
		.replace(
			"Who you are, and the model the research agent thinks with.",
			"Workspace name and website.",
		),
);
const config = JSON.parse(read("tsconfig.json"));
config.exclude.push("**/*.test.ts", "**/*.test.tsx");
put("tsconfig.json", JSON.stringify(config));
execFileSync(
	process.execPath,
	["node_modules/next/dist/bin/next", "build", "--turbopack"],
	{
		cwd: dest,
		stdio: "inherit",
		env: {
			...process.env,
			RAYON_NUM_THREADS: "3",
			NEXT_TELEMETRY_DISABLED: "1",
		},
	},
);

