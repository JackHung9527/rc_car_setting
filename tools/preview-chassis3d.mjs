// 在 Node 裡用原廠值（或命令列給的參數）畫一張立體車架圖，寫成獨立的 HTML，給截圖檢查用。
// 用法：node tools/preview-chassis3d.mjs <輸出.html> [JSON 參數，例如 '{"fCamber":4,"steer":20}']
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
require(join(ROOT, "js", "iso-kit.js"));
const RC3D = require(join(ROOT, "js", "chassis3d.js"));

const out = process.argv[2] || "preview.html";
const par = process.argv[3] ? JSON.parse(process.argv[3]) : {};
const t0 = performance.now();
const r = RC3D.build(par, { hot: par.hot });
const ms = performance.now() - t0;
const css = readFileSync(join(ROOT, "vendor", "anatomy-kit", "iso.css"), "utf8");
const own = (() => { try { return readFileSync(join(ROOT, "css", "chassis3d.css"), "utf8"); } catch (e) { return ""; } })();
writeFileSync(out, `<!doctype html><meta charset="utf-8"><title>preview</title>
<style>${css}\n${own}\nbody{margin:0;background:#000}.iso-plate{width:640px}</style>
<body class="iso"><div class="iso-plate c3"><svg class="iso-svg" viewBox="0 0 640 400">${r.svg}</svg></div></body>`);
console.log(out, r.count, "items", ms.toFixed(0), "ms", (r.svg.length / 1024).toFixed(0), "KB");
