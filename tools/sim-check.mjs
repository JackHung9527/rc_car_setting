// 在 Node 裡跑賽道模擬（js/tracksim.js）：每一種彎道，原廠值與幾組變化各跑一次，印出通過時間、
// 入彎／彎中／出彎的平均甩尾角、最大偏離中心線，並可畫一張俯視的路線圖（HTML，灰色虛線是行車線）。
// 調整模型、駕駛規則或彎道之後要跑：原廠值在每一種彎道都要甩起來（至少一個彎）而且不出界。
// 用法：node tools/sim-check.mjs [輸出.html]
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
globalThis.window = globalThis;
require(join(ROOT, "data", "chassis-mst-rmx4-gt.js"));
const SIM = require(join(ROOT, "js", "tracksim.js"));

const p = globalThis.RC_PRODUCTS.find((q) => q.id === "mst-rmx4-gt");
const factory = {};
p.groups.forEach((g) => g.items.forEach((it) => { if (!it.calc) factory[it.id] = it.factory == null ? "" : String(it.factory); }));

const CASES = [
  ["原廠", {}],
  ["前外傾 5°", { f_camber: "5" }],
  ["前外傾 15°", { f_camber: "15" }],
  ["後彈簧硬 9 級", { rd_spring_rate: "9" }],
  ["後彈簧軟 1 級", { rd_spring_rate: "1" }],
  ["前彈簧硬 9 級", { fd_spring_rate: "9" }],
  ["馬達齒 30T", { pinion: "30" }],
  ["後束 3°", { r_toe: "3" }],
  ["車高 前 12 後 8", { f_ride_height: "12", r_ride_height: "8" }]
];
const deg = (x) => (x / Math.PI * 180).toFixed(0);

let bad = 0;
const plots = [];
SIM.SCENE_ORDER.forEach((name) => {
  const T = SIM.track(name);
  console.log(`== ${T.scene.name}（${T.scene.note}，直線 ${T.scene.v} m/s，全長 ${T.length.toFixed(1)} m）  ${T.phases.map((ph) => ph.label).join("／")}`);
  const runs = CASES.map(([label, diff]) => {
    const r = SIM.run(SIM.params({ ...factory, ...diff }), { track: name });
    const s = r.stats, out = s.maxOff > T.width / 2;
    const phases = s.phases.map((q) => (q ? deg(q.beta) + "°" : "—")).join(" ");
    // 原廠一定要通過、不出界，而且至少一個彎的彎中有甩起來（10° 以上；連續彎的後段常常變成抓地過彎）；其他變化出界只標示
    const mids = s.phases.filter((q, i) => q && T.phases[i].kind === "mid");
    const drift = mids.some((q) => q.beta > 10 / 180 * Math.PI);
    if (label === "原廠" && (!r.lap || s.crashed || out || !drift)) bad++;
    console.log(`${!r.lap || s.crashed ? "✗ " : out ? "! " : "  "}${label.padEnd(14)} 通過 ${r.lap ? r.lap.toFixed(2) : "—"} s  甩尾角 ${phases}  最大偏離 ${s.maxOff.toFixed(2)} m`);
    return { label, r };
  });
  plots.push({ T, runs });
});
console.log(bad ? `原廠值有 ${bad} 種彎道沒有穩穩甩過去，要調模型、駕駛或彎道的車速` : "原廠值每一種彎道都穩穩甩過去（✗ 沒通過、! 出界）");

// 「同一份操作」：每種變化重播原廠車的操作，陀螺儀增益 50%（網頁的預設），統計甩過頭或出界的有幾次（只是參考，不算失敗）
let spun = 0, total = 0;
SIM.SCENE_ORDER.forEach((name) => {
  const T = SIM.track(name), base = SIM.run(SIM.params(factory), { track: name });
  CASES.slice(1).forEach(([label, diff]) => {
    total++;
    const r = SIM.run(SIM.params({ ...factory, ...diff }), { track: name, inputs: base.inputs, gyro: 0.2, gyroH: 1 });
    const bmax = Math.max(...r.frames.map((f) => Math.abs(f.beta)));
    if (r.stats.crashed || r.stats.maxOff > T.width / 2 || bmax > 70 / 180 * Math.PI) { spun++; console.log(`  同一份操作 甩過頭或出界：${T.scene.name} ${label}`); }
  });
});
console.log(`同一份操作（陀螺儀 50%）：${total} 次裡 ${spun} 次甩過頭或出界`);

const out = process.argv[2];
if (out) {
  const colors = ["#fff", "#7fb2ff", "#ff8a1f", "#6be0a0", "#ff6b6b", "#e3c26b", "#c084fc", "#22d3ee", "#a3a3a3"];
  const svgs = plots.map(({ T, runs }) => {
    const xs = T.pts.map((q) => q.x), ys = T.pts.map((q) => q.y);
    const x0 = Math.min(...xs) - 2, x1 = Math.max(...xs) + 2, y0 = Math.min(...ys) - 2, y1 = Math.max(...ys) + 2;
    const sc = 360 / Math.max(x1 - x0, y1 - y0);
    const X = (x) => ((x - x0) * sc).toFixed(1), Y = (y) => ((y1 - y) * sc).toFixed(1);
    const edge = (side) => "M" + T.pts.map((q) => `${X(q.x - Math.sin(q.h) * side * T.width / 2)} ${Y(q.y + Math.cos(q.h) * side * T.width / 2)}`).join("L");
    const lines = runs.map(({ r }, i) => `<path d="M${r.frames.map((f) => `${X(f.x)} ${Y(f.y)}`).join("L")}" fill="none" stroke="${colors[i]}" stroke-width="1.2"/>`).join("");
    const line = T.pts[0].lx == null ? "" : `<path d="M${T.pts.map((q) => `${X(q.lx)} ${Y(q.ly)}`).join("L")}" fill="none" stroke="#888" stroke-dasharray="4 4"/>`;
    return `<svg width="380" height="380" viewBox="0 0 380 380"><text x="6" y="14" fill="#fff" font-size="12">${T.scene.name}</text><path d="${edge(1)}" fill="none" stroke="#555"/><path d="${edge(-1)}" fill="none" stroke="#555"/>${line}${lines}</svg>`;
  }).join("");
  const legend = CASES.map(([label], i) => `<span style="color:${colors[i]};margin-right:10px">${label}</span>`).join("");
  writeFileSync(out, `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#111;font:12px Arial"><div>${legend}</div>${svgs}</body>`);
  console.log(out);
}
process.exitCode = bad ? 1 : 0;
