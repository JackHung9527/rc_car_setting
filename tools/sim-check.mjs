// 在 Node 裡跑賽道模擬（js/tracksim.js）：原廠值與幾組變化各跑一圈，印出圈速、極速、甩尾角、偏離中心線，
// 並畫一張俯視的路線圖（HTML）。調整模型或駕駛規則後要跑，確認每一組都跑得完一圈、不會衝出賽道。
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
  ["前彈簧硬 9 級", { fd_spring_rate: "9" }],
  ["馬達齒 30T", { pinion: "30" }],
  ["後束 3°", { r_toe: "3" }],
  ["一般電池＋ESC 底板", { battery_type: "一般 26 mm", esc_pos: "底板" }],
  ["車高 前 12 後 8", { f_ride_height: "12", r_ride_height: "8" }]
];

const T = SIM.track();
let bad = 0;
const runs = CASES.map(([name, diff]) => {
  const par = SIM.params({ ...factory, ...diff });
  const t0 = performance.now();
  const r = SIM.run(par);
  const ms = performance.now() - t0;
  const s = r.stats;
  // 原廠一定要穩穩跑完一圈；其他變化出界或打轉是模型給出的結果，只標示不算失敗
  const out = s.maxOff > T.width / 2;
  if (name === "原廠" && (!r.lap || s.crashed || out)) bad++;
  console.log(`${!r.lap || s.crashed ? "✗ " : out ? "! " : "  "}${name.padEnd(16)} 圈速 ${r.lap ? r.lap.toFixed(2) : "—"} s  極速 ${(s.vmax * 3.6).toFixed(1)} km/h  彎中平均甩尾角 ${(s.betaAvg / Math.PI * 180).toFixed(1)}°  最大 ${(s.betaMax / Math.PI * 180).toFixed(1)}°  最大偏離 ${s.maxOff.toFixed(2)} m  重心 x ${par.xcg.toFixed(0)} z ${par.zcg.toFixed(0)} mm  ${ms.toFixed(0)} ms`);
  return { name, r };
});
console.log(`賽道全長 ${T.length.toFixed(1)} m，寬 ${T.width} m；${bad ? "原廠值沒有穩穩跑完一圈，要調模型或駕駛" : "原廠值穩穩跑完一圈"}（✗ 沒跑完、! 出界）`);

const out = process.argv[2];
if (out) {
  const sc = 40, ox = 300, oy = 340;
  const X = (x) => (ox + x * sc).toFixed(1), Y = (y) => (oy - y * sc).toFixed(1);
  const edge = (side) => "M" + T.pts.map((q) => `${X(q.x - Math.sin(q.h) * side * T.width / 2)} ${Y(q.y + Math.cos(q.h) * side * T.width / 2)}`).join("L") + "Z";
  const colors = ["#fff", "#7fb2ff", "#ff8a1f", "#6be0a0", "#ff6b6b", "#e3c26b", "#c084fc", "#22d3ee", "#a3a3a3"];
  const lines = runs.map(({ r }, i) => `<path d="M${r.frames.map((f) => `${X(f.x)} ${Y(f.y)}`).join("L")}" fill="none" stroke="${colors[i]}" stroke-width="1.2"/>`).join("");
  const legend = runs.map(({ name }, i) => `<text x="10" y="${16 + i * 14}" fill="${colors[i]}" font-size="12">${name}</text>`).join("");
  writeFileSync(out, `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#111"><svg width="800" height="440" viewBox="0 0 800 440"><path d="${edge(1)}" fill="none" stroke="#555"/><path d="${edge(-1)}" fill="none" stroke="#555"/>${lines}${legend}</svg>`);
  console.log(out);
}
process.exitCode = bad ? 1 : 0;
