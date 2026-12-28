import { build } from "esbuild";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
await mkdir("dist", { recursive: true });
const entry = resolve("shell.jsx");
await build({
  entryPoints: [entry],
  bundle: true,
  platform: "node",
  format: "esm",
  jsx: "automatic",
  outfile: "dist/shell.mjs",
  nodePaths: [resolve("../../apps/app/node_modules")],
  banner: {
    js: "import {createRequire} from 'node:module';const require=createRequire(import.meta.url);",
  },
  define: { "process.env.NODE_ENV": '"production"' },
});
const { html } = await import("./dist/shell.mjs");
const script = (
  await build({
    entryPoints: ["ui.js"],
    bundle: true,
    format: "esm",
    minify: true,
    write: false,
  })
).outputFiles[0].text;
const css = await readFile("style.css", "utf8");
await writeFile(
  "dist/assets.js",
  "export const {html,script,css}=" + JSON.stringify({ html, script, css }),
);
await build({
  entryPoints: ["worker.js"],
  bundle: true,
  platform: "browser",
  format: "esm",
  minify: true,
  outfile: "dist/worker.mjs",
});
