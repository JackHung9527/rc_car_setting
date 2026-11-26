// 網站圖示：用立體車架圖（js/chassis3d.js，原廠值）畫成正方形的 SVG。使用者 2026-11-26 指示「icon 改這種 3D 圖」。
// 用法：node tools/make-icon.mjs [輸出資料夾，預設 icons/]
//   寫出 icon-large.svg（手機主畫面用，有調車台）與 icon.svg（瀏覽器分頁用，沒有調車台、線條加粗）。
//   PNG 與 ICO 是從這兩張轉出來的：apple-touch-icon.png（180×180）從 icon-large.svg，
//   favicon.ico（16／32／48）從 icon.svg，各尺寸各自轉，不要從大圖縮（做法見 CLAUDE.md 的 icons/ 那一條）。
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
require(join(ROOT, "js", "iso-kit.js"));
const RC3D = require(join(ROOT, "js", "chassis3d.js"));
const k = globalThis.ISOKIT.k;
const outDir = process.argv[2] || join(ROOT, "icons");

const N = 512;
// 只拿線條與面的樣式：iso.css 的 .iso 變數，加上 chassis3d.css 開頭的 .c3 配色
const kitCss = readFileSync(join(ROOT, "vendor", "anatomy-kit", "iso.css"), "utf8");
const c3Css = readFileSync(join(ROOT, "css", "chassis3d.css"), "utf8");
const c3Vars = /\.c3 \{[^}]*\}/.exec(c3Css)[0].replace(/\s*(margin|border|background|box-shadow):[^;]*;/g, "");

function icon(name, opt) {
  // 鏡頭只框車（輪胎外緣、尾翼高度），調車台超出正方形的部分裁掉
  const box = { x: -168, y: -118, w: 336, d: 236 };
  const P = k.fitProjection(k.boxCorners(box, 0, 70), N, N, { pad: opt.pad, azimuth: opt.azimuth, elevation: opt.elevation });
  const r = RC3D.build({ steer: 14 }, { P, noBoard: opt.noBoard });
  const svg = r.svg;
  const style = `${kitCss}\n${c3Vars}\n.iso{--anatomy-weight:${opt.weight || 0.6}px}`;
  const body = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${N} ${N}" class="iso">
<!-- 由 tools/make-icon.mjs 產生，不要手改：立體車架圖（原廠值，前輪打 14°） -->
<style>${style}</style>
<rect width="${N}" height="${N}" fill="#000000"/>
<g class="c3">${svg}</g>
</svg>
`;
  writeFileSync(join(outDir, name), body);
  console.log(name, (body.length / 1024).toFixed(0), "KB", r.count, "items");
}

icon("icon-large.svg", { pad: 10, azimuth: 40, elevation: 34, weight: 1.1 });
icon("icon.svg", { pad: 2, azimuth: 40, elevation: 34, weight: 3, noBoard: true });
