import fs from "node:fs";
import tailwind from "@tailwindcss/postcss";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const postcss = createRequire(require.resolve("@tailwindcss/postcss"))(
	"postcss",
);
const from = new URL(
	"../../../../packages/ui/src/styles/globals.css",
	import.meta.url,
).pathname;
const input = fs
	.readFileSync(from, "utf8")
	.replace(
		'@import "tailwindcss";',
		'@import "tailwindcss" source(none);\n@source "../../../../apps/app/app/**/*.{ts,tsx}";\n@source "../../../../apps/app/components/**/*.{ts,tsx}";\n@source "../../../../apps/app/lib/**/*.{ts,tsx}";',
	)
	.replace("../../**/*.{ts,tsx}", "../**/*.{ts,tsx}");
const result = await postcss([tailwind({ optimize: true })]).process(input, {
	from,
});
fs.writeFileSync("app/shared.css", result.css);
