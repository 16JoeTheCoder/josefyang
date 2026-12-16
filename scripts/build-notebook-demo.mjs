// Builds dist-demo/notebook.html: the admin Projects editor running on localStorage (for previews, no server).
import { build } from "esbuild";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve, dirname } from "node:path";

const raw = { name: "raw", setup(b) {
  b.onResolve({ filter: /\?raw$/ }, (a) => ({ path: resolve(a.resolveDir, a.path.replace(/\?raw$/, "")), namespace: "raw" }));
  b.onLoad({ filter: /.*/, namespace: "raw" }, (a) => ({ contents: readFileSync(a.path, "utf8"), loader: "text" }));
} };
const r = await build({
  entryPoints: ["src/admin/notebook-demo.tsx"], bundle: true, write: false, minify: true, format: "esm", outdir: "dist-demo",
  jsx: "automatic", jsxImportSource: "preact", plugins: [raw], splitting: false,
  alias: { react: "preact/compat" }, define: { "import.meta.env.DEV": "false" },
});
const js = r.outputFiles.find((f) => f.path.endsWith(".js")).text;
const css = r.outputFiles.find((f) => f.path.endsWith(".css"))?.text ?? "";
const fonts = (readFileSync("src/styles/tokens.css", "utf8").match(/@font-face[^}]+}/g)?.join("\n") ?? "").replaceAll("url(\"/fonts/", "url(\"fonts/");
mkdirSync("dist-demo", { recursive: true });
writeFileSync("dist-demo/notebook.html", `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Projects admin demo</title><style>${fonts}
:root{--font-display:"Archivo","Helvetica Neue",Arial,sans-serif;--font-body:"Zen Kaku Gothic New","Helvetica Neue",Arial,sans-serif}
*,*::before,*::after{box-sizing:border-box}body{margin:0;background:#0b0b0a}ul{list-style:none;margin:0;padding:0}
.demo-toasts{position:fixed;left:50%;bottom:20px;translate:-50% 0;z-index:9;display:grid;gap:6px}.demo-toasts p{margin:0;padding:10px 14px;border-radius:10px;background:#edeae3;color:#0b0b0a;font:500 14px/1.4 var(--font-body)}
${css}</style></head><body><div id="app"></div><script type="module">${js.replace(/<\/script/g, "<\\/script")}</script></body></html>`);
console.log("dist-demo/notebook.html", Math.round((js.length + css.length) / 1024), "KB");
