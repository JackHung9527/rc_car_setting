/*
 * 賽道模擬：簡化的後驅甩尾車物理模型，兩組設定用同一個「駕駛」在同一條賽道上跑一圈。
 * 沒有 DOM，瀏覽器與 Node 都能載入（tools/sim-check.mjs 用 Node 檢查）。
 *
 * 這不是精確的模擬。說明書沒有輪胎抓地力、彈簧係數、重量、馬達轉速這些數字，
 * 設定換成模型參數的規則都是估計，全部列在 NOTES，畫面下方照列。能保證的只有：
 *   - 兩台車用同一個駕駛（同一套轉向與油門規則），差異只來自設定
 *   - 重心位置與高度照零件的實際位置算（電池型式、馬達座 MODE、ESC 位置、車高會改變它）
 *   - 齒比照終傳比算極速；軸距、輪距照設定
 *
 * 模型：俯視的單軌（腳踏車）模型，狀態是位置、車頭方向、車身縱向與側向速度、偏航角速度。
 *   前輪只轉向不出力；後輪由油門決定輪速，輪胎力用摩擦圓（縱向與側向滑移合成一個方向）。
 *   左右重量轉移依前後側傾剛性（彈簧硬度）分配，避震油讓它慢一點跟上；
 *   同一軸的重量轉移越多，那一軸的抓地力越少（輪胎負荷敏感度）。
 *   側傾：車架不是完全不會扭的剛體，前軸與後軸各有自己的側傾角。前後彈簧（側傾剛性）中間用車架的扭轉剛性
 *   連起來，側傾力矩照前後的重量分配落在兩軸上，解出前後的側傾角；某一軸的彈簧越硬，那一軸側傾越少、
 *   分到的重量轉移越多（抓地越少）。重量轉移經過避震油的延遲。
 *   每個輪子的懸吊壓縮量＝那個輪子多出來（或少掉）的負荷 ÷ 輪端彈簧剛性；車身側傾、點頭由四個輪子的壓縮量算出來。
 *
 * RCSim.params(values) → 參數（values 是產品的生效值 { 欄位 id: 字串 }）
 * RCSim.track(name)    → 一段彎道 { pts: [{ x, y, h, k, s, o, lx, ly }], length, width, closed, phases }（單位 m）
 *                        o／lx／ly：行車線（偏離中心線多少、行車線上的位置），見 racingLine()
 *                        name 是 SCENES 的 key：直線約 4 m 進彎、出彎後再約 3 m；"lap" 是原本的整圈（畫面上沒有用）
 *                        phases：[{ corner, kind: "entry"|"mid"|"exit", s0, s1, label }]，入彎／彎中／出彎的範圍
 * RCSim.SCENES、RCSim.SCENE_ORDER → 有哪些彎道
 * RCSim.phaseAt(T, s)  → s（從起點算的距離）落在哪一段，沒有落在彎道裡是 null
 * RCSim.run(par, opt)  → opt.track 是彎道名稱；opt.grip 場地抓地力（倍）；opt.inputs 重播另一次 run 的 inputs（同樣的方向盤、油門、煞車），
 *                        這時 opt.gyro／opt.gyroH 是車上陀螺儀對偏航角速度差／車頭方向差的反打增益。回傳多一個 inputs（每一步的紀錄）
 *                        { frames: [{ t, x, y, yaw, beta, v, steer, thr, roll, pitch, z, ground, s, off, dl }], lap, stats }
 *                        off 偏離中心線、dl 偏離行車線（m，左為正）；stats.phases 每一段多了 inward（往彎內為正的平均偏離）
 *                        z 是四個輪子的懸吊壓縮量 [左前, 右前, 左後, 右後]（mm，壓下去為正，以靜止時為 0）
 *                        ground 是哪幾個角的底盤碰到地面（壓縮量到了車高）
 * RCSim.USED           → 模型有用到的欄位 id（其他欄位改了不會改變模擬結果）
 */
(function (root) {
  "use strict";

  var D2R = Math.PI / 180, G = 9.81;

  function num(v, d) { var x = parseFloat(String(v == null ? "" : v).replace(/^#/, "")); return isFinite(x) ? x : d; }
  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  function wrap(a) { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; }
  function smooth(a, b, x) { var t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }

  // 設定換成模型參數的規則（畫面下方照列；改規則時這裡要一起改）
  var NOTES = [
    "重量 1.65 kg 左右（估計），重心照零件位置算：電池（薄型 0.20 kg／一般 0.25 kg）、馬達 0.17 kg（MODE 1～4 的位置）、ESC 0.07 kg（後齒箱座或底板）、伺服機 0.06 kg，其餘 1.15 kg 放在車架中央（估計）",
    "重心高度＝前後車高的平均加上零件的高度；重心越高，左右與前後的重量轉移越多",
    "彈簧照自己填的硬度（1～10 級，原廠當 5 級）：輪端剛性約 0.28 N/mm（1 級）到 1.0 N/mm（10 級），5 級約 0.6 N/mm（估計）；線徑、長度、顏色不換算",
    "車架的扭轉剛性約 8 N·m/rad（估計）：前後軸各自側傾，前彈簧換硬，前軸側傾變少、後軸變多一點；重量轉移落得越多的那一軸抓地越少（估計的輪胎負荷敏感度）",
    "避震油越稠、活塞孔越少越小，重量轉移跟上的速度越慢（時間常數約 0.02 秒加上油號 × 0.004 秒，再乘上原廠活塞的孔面積 ÷ 目前的孔面積，限制在 0.5～2 倍，估計）",
    "懸吊壓縮量＝輪子多出來的負荷 ÷ 輪端剛性，壓縮量到了車高就當作底盤碰地、不再往下；擺臂、拉桿造成的槓桿比與外傾變化沒有算",
    "前外傾每多 1°，前輪側向抓地多 1.2%（以 10° 為基準，上下限 ±15%）；後傾角每多 1°，前輪側向抓地多 1%：兩者都是說明書「大轉向角時前輪咬地較好」的換算，幅度是估計",
    "前束 Toe-out 每多 1°，前輪初段反應（側偏剛性）多 6%；後束 Toe-in 每多 1°，後輪側向剛性多 8%，同時增加一點滾動阻力（估計）",
    "後外傾每多 1°，後輪側向抓地多 2%、前進牽引少 2%（以 2° 為基準，估計）",
    "終傳比決定極速：馬達最高約 36000 rpm（估計）÷ 終傳比 × 輪胎周長；終傳比數字越大，輪速上升越快（扭力大）",
    "差速器越接近鎖死（齒輪差速器的油越稠、LSD、滾珠），甩尾中內側後輪越不會空轉，牽引力越多（鎖死程度是估計）",
    "輪胎配方（PST-F／PST-R 等名稱）沒有數字可換算，兩台車用同一組輪胎抓地力",
    "駕駛：兩台車用同一套規則，跑同一條行車線（外側進彎、彎中貼內側、外側出彎；S 彎在兩彎之間沿著下一彎的外側進彎）。轉向照行車線往前看，油門照彎的半徑決定：彎中的目標車速約 2 m/s × √半徑，彎前太快就煞車（電變煞車，力量是估計）。甩尾角照入彎／彎中／出彎平順變化：入彎慢慢加到約 26°、彎中維持、出彎慢慢收回 0；甩尾中油門保持穩定（讓後輪一直空轉），角度主要靠方向盤反打控制，油門與煞車都不會瞬間切換（約 0.25 秒從全開到全煞）",
    "「各自駕駛」時駕駛會修正：設定讓車子推頭或甩尾，他就多補油或收油，所以兩台車的路線差得不多，差別主要在甩尾角、車速與離中心線多遠（偏彎內或偏彎外）"
  ];

  /* ---------- 設定 → 參數 ---------- */

  var MOTOR = { 1: [-75, 50], 2: [-80, 65], 3: [-102, 73], 4: [-123, 61] };   // 車架座標 mm（見 js/chassis3d.js）

  function params(v) {
    v = v || {};
    var WB = 0.257 + (num(v.r_arm_shim_front, 1) - 1) / 1000 - (num(v.f_arm_shim_front, 2) - 2) / 1000;
    var XF = 128.5;
    // 零件：[質量 kg, x mm（車架座標，前軸 +128.5）, z mm（底盤板底面起）]
    var thin = String(v.battery_type || "薄").indexOf("薄") === 0;
    var mode = /MODE (\d)/.exec(v.motor_mode || "");
    var mm = MOTOR[mode ? +mode[1] : 1];
    var escHigh = String(v.esc_pos || "後").indexOf("後") === 0;
    var parts = [
      [thin ? 0.20 : 0.25, -63, 2.5 + (thin ? 9.5 : 13)],
      [0.17, mm[0], mm[1]],
      [0.07, escHigh ? -157 : 48, escHigh ? 42 : 11],
      [0.06, 8, 32],
      [1.15, -5, 22]
    ];
    var m = 0, sx = 0, sz = 0;
    parts.forEach(function (q) { m += q[0]; sx += q[0] * q[1]; sz += q[0] * q[2]; });
    var xcg = sx / m, zcg = sz / m;
    var hf = num(v.f_ride_height, 9), hr = num(v.r_ride_height, 5);
    var a = (XF - xcg) / 1000 * WB / 0.257, b = WB - a;
    var h = ((hf + hr) / 2 + zcg) / 1000;
    var trackF = (182 + 2 * (num(v.f_hub_spacer, 0) + num(v.f_hex, 6) - 6 + num(v.f_offset, 7) - 7)) / 1000;
    var trackR = (168 + 2 * (num(v.r_hex, 4) - 4 + num(v.r_offset, 5) - 5)) / 1000;
    // 側傾剛性（N·m/rad，估計）與重量轉移的延遲
    var rateF = clamp(num(v.fd_spring_rate, 5), 1, 10), rateR = clamp(num(v.rd_spring_rate, 5), 1, 10);
    // 輪端剛性（N/mm）與前後軸的側傾剛性（N·m/rad）＝輪端剛性 × 輪距² ÷ 2
    var kwF = 0.2 + 0.08 * rateF, kwR = 0.2 + 0.08 * rateR;
    var kf = kwF * 1000 * trackF * trackF / 2, kr = kwR * 1000 * trackR * trackR / 2;
    var tauF = (0.02 + 0.004 * num(v.fd_oil, 10)) * orifice(v.fd_piston_holes, v.fd_piston_dia, 3, 1.0);
    var tauR = (0.02 + 0.004 * num(v.rd_oil, 15)) * orifice(v.rd_piston_holes, v.rd_piston_dia, 6, 0.8);
    // 輪胎
    var camF = num(v.f_camber, 10), camR = num(v.r_camber, 2), cas = num(v.caster, 7);
    var toeF = num(v.f_toe, 2.4), toeR = num(v.r_toe, 1);
    var muF = 0.60 * clamp(1 + 0.012 * (camF - 10), 0.85, 1.15) * clamp(1 + 0.01 * (cas - 7), 0.9, 1.1);
    var muRy = 0.58 * clamp(1 + 0.02 * (camR - 2), 0.85, 1.15);
    var muRx = 0.58 * clamp(1 - 0.02 * (camR - 2), 0.85, 1.15);
    var BF = 9 * clamp(1 + 0.06 * (toeF - 2.4), 0.7, 1.4), BR = 9 * clamp(1 + 0.08 * (toeR - 1), 0.6, 1.5);
    var drag = 0.04 + 0.004 * (Math.abs(toeF) + Math.abs(toeR));
    // 傳動
    var ratio = num(v.spur, 80) / num(v.pinion, 22) * 3;
    var vmax = 36000 / ratio * Math.PI * 0.062 / 60;
    var F0 = 18 * ratio / 10.91;            // 馬達在輪胎上的最大推力（N，估計），終傳比越大越大
    var mw = 0.5 * (ratio / 10.91) * (ratio / 10.91);   // 後輪與馬達轉子的等效質量（kg，估計）
    var dt = v.diff_type || "Gear diff.";
    var lock = dt === "LSD" ? 0.6 : dt === "Ball diff." ? 0.45 : clamp(num(v.diff_oil, 3000) / 10000, 0.05, 0.9);
    return {
      m: m, Iz: m * (0.38 * 0.38 + 0.19 * 0.19) / 12 * 1.1, a: a, b: b, h: h, trackF: trackF, trackR: trackR,
      kf: kf, kr: kr, kc: 8, tauF: tauF, tauR: tauR, muF: muF, muRy: muRy, muRx: muRx, BF: BF, BR: BR, drag: drag,
      vmax: vmax, F0: F0, mw: mw, lock: lock, ratio: ratio, xcg: xcg, zcg: zcg,
      kwF: kwF, kwR: kwR,
      rateF: rateF, rateR: rateR, hf: hf, hr: hr
    };
  }

  // 活塞：孔的總面積越小，油流得越慢，阻尼越大（以原廠活塞為 1 倍）
  function orifice(holes, dia, h0, d0) {
    var A = num(holes, h0) * Math.pow(num(dia, d0), 2);
    return clamp(h0 * d0 * d0 / Math.max(0.05, A), 0.5, 2);
  }

  var USED = ["r_arm_shim_front", "f_arm_shim_front", "battery_type", "motor_mode", "esc_pos", "f_ride_height", "r_ride_height",
    "f_hub_spacer", "f_hex", "f_offset", "r_hex", "r_offset", "fd_spring_rate", "rd_spring_rate",
    "fd_oil", "rd_oil", "fd_piston_holes", "fd_piston_dia", "rd_piston_holes", "rd_piston_dia",
    "f_camber", "r_camber", "caster", "f_toe", "r_toe", "spur", "pinion", "diff_type", "diff_oil"];

  /* ---------- 賽道：室內甩尾場（塑膠地磚），封閉的 Catmull-Rom 曲線 ---------- */

  // 控制點（m）：主直線 → 右側的大半徑彎 → 髮夾彎 → S 彎 → 左側回到主直線（逆時針跑，彎多為左彎）
  var CTRL = [[-4, 0], [0, 0], [4, 0], [7.5, 0.3], [10, 1.6], [11, 4], [10, 6.3], [7.6, 7], [5.8, 6], [4.6, 4.2],
    [3, 3.4], [1.2, 4], [0.2, 5.8], [-1.4, 7.2], [-3.6, 7.2], [-5.6, 5.8], [-6.6, 3.4], [-6.2, 1.2]];
  var WIDTH = 2.2;
  var trackCache = {};

  // 彎道：使用者 2026-11-26 指示「兩車軌跡比較可以不用跑完整個賽道，直線一小段直接進彎道，分別為入彎、彎中、出彎，
  // 可以有不同種類的彎道，包含 S 彎」。segs：["s", 長度 m] 直線、["a", 半徑 m, 角度°] 圓弧（正的是左彎）
  // v：進彎前直線的車速（m/s）。太慢車子會抓地過彎、不會甩尾，太快會衝出去；數值是用 tools/sim-check.mjs 掃出來的
  var SCENES = {
    hairpin: { name: "髮夾彎", note: "半徑 1.5 m、轉 180°", v: 4.6, segs: [["s", 4], ["a", 1.5, 180], ["s", 3]] },
    square: { name: "直角彎", note: "半徑 2 m、轉 90°", v: 4.6, segs: [["s", 4], ["a", 2, 90], ["s", 3]] },
    sweeper: { name: "高速掃彎", note: "半徑 3.2 m、轉 120°", v: 5.6, segs: [["s", 4], ["a", 3.2, 120], ["s", 3]] },
    s: { name: "S 彎", note: "半徑 2 m 左彎 90° 接右彎 90°", v: 4.4, segs: [["s", 4], ["a", 2, 90], ["s", 0.6], ["a", 2, -90], ["s", 3]] },
    // 使用者 2026-11-26 指示「彎的種類可以再多一點」
    tighten: { name: "漸緊彎", note: "半徑 3.2 m 轉 60° 接半徑 1.6 m 轉 100°", v: 4.0, segs: [["s", 4], ["a", 3.2, 60], ["a", 1.6, 100], ["s", 3]] },
    double: { name: "雙頂點彎", note: "半徑 2 m 左彎 90°、直線 1.2 m、再左彎 90°", v: 4.8, segs: [["s", 4], ["a", 2, 90], ["s", 1.2], ["a", 2, 90], ["s", 3]] },
    uturn: { name: "大迴轉", note: "半徑 2.5 m、轉 180°", v: 4.8, segs: [["s", 4], ["a", 2.5, 180], ["s", 3]] },
    triple: { name: "三連彎", note: "半徑 1.8 m 左 70°、右 140°、左 70°", v: 5.2, segs: [["s", 4], ["a", 1.8, 70], ["a", 1.8, -140], ["a", 1.8, 70], ["s", 3]] },
    acute: { name: "銳角右彎", note: "半徑 1.3 m、右轉 135°", v: 4.4, segs: [["s", 4], ["a", 1.3, -135], ["s", 3]] }
  };
  var SCENE_ORDER = ["hairpin", "square", "sweeper", "s", "tighten", "double", "uturn", "triple", "acute"];

  function track(name) {
    if (name !== "lap") name = SCENES[name] ? name : SCENE_ORDER[0];
    if (trackCache[name]) return trackCache[name];
    if (name !== "lap") return (trackCache[name] = openTrack(name));
    var T = lapTrack();
    T.closed = true;
    T.name = "lap";
    T.phases = [];
    return (trackCache.lap = T);
  }

  // 一段彎道：照 segs 一點一點走出來（每 5 cm），再把直線接圓弧的地方平滑掉（曲率不會一下子跳上去），兩端不動
  function openTrack(name) {
    var step = 0.05, x = 0, y = 0, h = 0, pts = [{ x: 0, y: 0 }];
    SCENES[name].segs.forEach(function (seg) {
      var L = seg[0] === "s" ? seg[1] : seg[1] * Math.abs(seg[2]) * D2R;
      var n = Math.max(1, Math.round(L / step)), ds = L / n, kk = seg[0] === "s" ? 0 : Math.sign(seg[2]) / seg[1];
      for (var i = 0; i < n; i++) {
        h += kk * ds / 2; x += Math.cos(h) * ds; y += Math.sin(h) * ds; h += kk * ds / 2;
        pts.push({ x: x, y: y });
      }
    });
    var N = pts.length;
    function at(i) { return pts[Math.max(0, Math.min(N - 1, i))]; }
    for (var pass = 0; pass < 30; pass++) {
      pts = pts.map(function (p, i) {
        if (i === 0 || i === N - 1) return p;
        var a = pts[i - 1], b = pts[i + 1];
        return { x: (a.x + 2 * p.x + b.x) / 4, y: (a.y + 2 * p.y + b.y) / 4 };
      });
    }
    var acc = 0;
    pts.forEach(function (p, i) {
      if (i) acc += Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y);
      p.s = acc;
    });
    pts.forEach(function (p, i) { var q0 = at(i - 1), q1 = at(i + 1); p.h = Math.atan2(q1.y - q0.y, q1.x - q0.x); });
    pts.forEach(function (p, i) { var q0 = at(i - 4), q1 = at(i + 4); p.k = wrap(q1.h - q0.h) / Math.max(1e-6, q1.s - q0.s); });
    var T = { pts: pts, length: acc, width: WIDTH, step: step, closed: false, name: name, scene: SCENES[name] };
    T.phases = phasesOf(T);
    racingLine(T);
    return T;
  }

  // 甩尾的行車線：外側進彎 → 彎中貼內側（clipping zone，彎中那一段的中間 40%）→ 外側出彎。
  // 每個點多一個 o（偏離中心線，左為正，m）與行車線上的位置 lx、ly。
  // 連續的彎：同方向（雙頂點彎）中間回到外側一點；反方向（S 彎、三連彎）兩彎中間留在前一彎的內側（＝下一彎的外側）
  var LINE_OUT = 0.55, LINE_IN = 0.55;
  function racingLine(T) {
    var mids = T.phases.filter(function (ph) { return ph.kind === "mid"; });
    var ctrl = [];
    if (mids.length) {
      var first = T.phases[0], last = T.phases[T.phases.length - 1];
      ctrl.push([0, -first.sg * LINE_OUT], [first.s0, -first.sg * LINE_OUT]);
      mids.forEach(function (m, n) {
        // 彎中的前 30% 到後 30% 都貼著內側（長的彎，例如髮夾彎，內側貼一整段；短的彎只有中間一點）
        var len = m.s1 - m.s0;
        ctrl.push([m.s0 + 0.3 * len, m.sg * LINE_IN], [m.s1 - 0.3 * len, m.sg * LINE_IN]);
        var next = mids[n + 1];
        // 兩個彎中間：同方向回到外側一點；反方向時，前一彎的內側就是下一彎的外側，沿著這一側進下一彎再切到它的內側
        if (next) ctrl.push([(m.s1 + next.s0) / 2, (next.sg === m.sg ? -m.sg : m.sg) * LINE_OUT * 0.8]);
      });
      ctrl.push([last.s1, -last.sg * LINE_OUT], [T.length + 1, -last.sg * LINE_OUT]);
    } else ctrl.push([0, 0], [T.length + 1, 0]);
    var j = 0;
    T.pts.forEach(function (p) {
      while (j < ctrl.length - 2 && p.s > ctrl[j + 1][0]) j++;
      var a = ctrl[j], b = ctrl[j + 1];
      p.o = a[1] + (b[1] - a[1]) * smooth(a[0], b[0], p.s);
      p.lx = p.x - Math.sin(p.h) * p.o;
      p.ly = p.y + Math.cos(p.h) * p.o;
    });
    T.lineCtrl = ctrl;
  }

  // 入彎、彎中、出彎：曲率超過 0.12 的一段是一個彎（左右彎方向不同算兩個彎）；曲率到峰值 85% 之前是入彎
  // （往前多算 1 m，含收油減速），峰值 85% 以上是彎中，之後到曲率退掉再往後 1 m 是出彎；前後兩個彎不重疊
  function phasesOf(T) {
    var runs = [], cur = null;
    T.pts.forEach(function (p, i) {
      var on = Math.abs(p.k) > 0.12, sg = Math.sign(p.k);
      if (on && cur && cur.sg === sg) cur.i1 = i;
      else if (on) { cur = { i0: i, i1: i, sg: sg }; runs.push(cur); }
      else cur = null;
    });
    var out = [], prevEnd = 0;
    runs.forEach(function (r, n) {
      var peak = 0, a = r.i1, b = r.i0, j;
      for (j = r.i0; j <= r.i1; j++) peak = Math.max(peak, Math.abs(T.pts[j].k));
      for (j = r.i0; j <= r.i1; j++) if (Math.abs(T.pts[j].k) >= 0.85 * peak) { a = Math.min(a, j); b = Math.max(b, j); }
      var next = runs[n + 1];
      var s0 = Math.max(prevEnd, T.pts[r.i0].s - 1), sA = T.pts[a].s, sB = T.pts[b].s;
      var s1 = Math.min(T.pts[r.i1].s + 1, next ? (T.pts[r.i1].s + T.pts[next.i0].s) / 2 : T.length);
      var pre = runs.length > 1 ? ["第一彎", "第二彎", "第三彎", "第四彎"][n] + " " : "";
      var dir = r.sg > 0 ? "左" : "右";
      out.push({ corner: n, kind: "entry", s0: s0, s1: sA, label: pre + "入彎", dir: dir, sg: r.sg });
      out.push({ corner: n, kind: "mid", s0: sA, s1: sB, label: pre + "彎中", dir: dir, sg: r.sg });
      out.push({ corner: n, kind: "exit", s0: sB, s1: s1, label: pre + "出彎", dir: dir, sg: r.sg });
      prevEnd = s1;
    });
    return out;
  }
  function phaseAt(T, s) {
    for (var i = 0; i < T.phases.length; i++) if (s >= T.phases[i].s0 && s < T.phases[i].s1) return T.phases[i];
    return null;
  }

  // 原本的整圈（室內甩尾場），畫面上已經不用，留給 tools/sim-check.mjs 比對
  function lapTrack() {
    var n = CTRL.length, raw = [];
    function cr(p0, p1, p2, p3, t) {
      var t2 = t * t, t3 = t2 * t;
      return [0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
        0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3)];
    }
    for (var i = 0; i < n; i++) {
      for (var j = 0; j < 40; j++) raw.push(cr(CTRL[(i - 1 + n) % n], CTRL[i], CTRL[(i + 1) % n], CTRL[(i + 2) % n], j / 40));
    }
    // 依弧長重新取樣，每 5 cm 一點
    var acc = [0];
    for (i = 1; i <= raw.length; i++) acc.push(acc[i - 1] + Math.hypot(raw[i % raw.length][0] - raw[i - 1][0], raw[i % raw.length][1] - raw[i - 1][1]));
    var L = acc[acc.length - 1], step = 0.05, pts = [], k2 = 0;
    for (var s = 0; s < L - 1e-9; s += step) {
      while (acc[k2 + 1] < s) k2++;
      var f = (s - acc[k2]) / (acc[k2 + 1] - acc[k2]);
      var A = raw[k2], B = raw[(k2 + 1) % raw.length];
      pts.push({ x: A[0] + (B[0] - A[0]) * f, y: A[1] + (B[1] - A[1]) * f, s: s });
    }
    var N = pts.length;
    // 平滑：控制點間距不均會讓曲率有鋸齒，來回平均幾次（封閉曲線）
    for (var pass = 0; pass < 30; pass++) {
      var sm = pts.map(function (p, i2) {
        var a2 = pts[(i2 - 1 + N) % N], b2 = pts[(i2 + 1) % N];
        return { x: (a2.x + 2 * p.x + b2.x) / 4, y: (a2.y + 2 * p.y + b2.y) / 4, s: p.s };
      });
      pts = sm;
    }
    pts.forEach(function (p, i2) {
      var q0 = pts[(i2 - 1 + N) % N], q1 = pts[(i2 + 1) % N];
      p.h = Math.atan2(q1.y - q0.y, q1.x - q0.x);
    });
    pts.forEach(function (p, i2) {
      var q0 = pts[(i2 - 4 + N) % N], q1 = pts[(i2 + 4) % N];
      p.k = wrap(q1.h - q0.h) / (8 * step);
    });
    return { pts: pts, length: N * step, width: WIDTH, step: step };
  }

  function nearest(T, x, y, hint) {
    var N = T.pts.length, best = hint, bd = Infinity;
    for (var d = -40; d <= 40; d++) {
      var i = T.closed ? (hint + d + N) % N : hint + d;
      if (i < 0 || i >= N) continue;
      var p = T.pts[i], e = (p.x - x) * (p.x - x) + (p.y - y) * (p.y - y);
      if (e < bd) { bd = e; best = i; }
    }
    return best;
  }

  /* ---------- 輪胎 ---------- */

  // 滑移量 → 抓地力比例：小滑移時線性上升，峰值之後滑動區略降（甩尾胎在地磚上的特性，形狀是估計）
  function grip(s, B) { return Math.sin(1.45 * Math.atan(B * s)) * (1 - 0.12 * smooth(0.3, 1.2, s)); }

  // 駕駛的參數（兩台車相同）。theta：前輪對準前軸行進方向的比例；chi：把行進方向帶回行車線的修正；yawD：偏航阻尼（陀螺儀）
  // 數值是在 Node 裡用原廠值與六種變化掃描出來的（tools/sim-check.mjs），每一組都要跑得完一圈
  // cv：彎中的目標車速＝cv × √半徑（m/s），半徑越大的彎跑得越快（等於彎中的側向加速度固定，約 cv² m/s²）
  // kick／kickB：彎裡車尾還沒滑出去（甩尾角小於 kickB）時，油門至少踩到 kick 把車尾甩出去（power over），S 彎換邊靠它
  var DRIVER = { look0: 0.82, lookV: 0.107, theta: 0.969, chi: 1, chiMax: 0.73, yawD: 0.287, beta: 0.49, vS: 4.6, vC: 2.07,
    cv: 2.046, bLead: 0.256, tF: 0.349, kV: 0.261, tMin: 0.05, thrRate: 10, kB: 2.195, kP: 1.682,
    brake: 0.379, kick: 0.775, kickB: 0.087, dP: 0.199, dB: 0.728, turnAhead: 17 };

  /* ---------- 模擬一圈 ---------- */

  function run(par, opt) {
    opt = opt || {};
    var T = track(opt.track), N = T.pts.length;
    function idx(i) { return T.closed ? i % N : Math.min(N - 1, i); }
    // 行車線上第 j 點；過了終點沿最後的方向延伸成直線（不然瞄準點停在終點，車子過了終點會繞著它打轉）
    function aim(j) {
      if (T.closed) { var c = T.pts[j % N]; return { x: c.lx != null ? c.lx : c.x, y: c.ly != null ? c.ly : c.y }; }
      if (j < N) return { x: T.pts[j].lx, y: T.pts[j].ly };
      var e = T.pts[N - 1], d = (j - N + 1) * T.step;
      return { x: e.lx + Math.cos(e.h) * d, y: e.ly + Math.sin(e.h) * d };
    }
    var dt = 1 / 400, out = 1 / 30;
    var p0 = T.pts[0];
    var D0 = opt.driver || DRIVER;
    // 一段彎道：開到起點時已經在直線上跑著，直線的車速照彎道訂（模型沒有煞車，只能收油減速，所以進彎前不能太快）
    // 場地抓地力（1＝預設的塑膠地磚）：四個輪胎的摩擦係數一起乘上它；駕駛的進彎與彎中車速跟著 √抓地力 調整
    var surf = opt.grip || 1;
    if (surf !== 1) {
      var pg = {};
      for (var key in par) pg[key] = par[key];
      pg.muF = par.muF * surf; pg.muRx = par.muRx * surf; pg.muRy = par.muRy * surf;
      par = pg;
    }
    var vStraight = (opt.vStraight || (T.scene ? T.scene.v : D0.vS)) * Math.sqrt(surf);
    // 操作：每一步記下方向盤指令與油門（負的是煞車）；opt.inputs 給了另一台車的紀錄時，照它一步一步重播（同樣的方向盤、油門、煞車）
    var inputs = [], replay = opt.inputs || null, replayEnd = null;
    var v0 = T.closed ? 3 : vStraight;
    var o0 = p0.o || 0;
    var st = { x: p0.x - Math.sin(p0.h) * o0, y: p0.y + Math.cos(p0.h) * o0, yaw: p0.h, vx: v0, vy: 0, r: 0, vw: v0, thr: 0.3, dF: 0, dR: 0, lF: 0, lR: 0, ax: 0, ay: 0, steer: 0, idx: 0 };
    var frames = [], t = 0, nextOut = 0, travelled = 0, lastIdx = st.idx, lapT = null, off = 0, maxOff = 0;
    var m = par.m, Fz = m * G, L = par.a + par.b;
    var FzF0 = Fz * par.b / L, FzR0 = Fz * par.a / L;
    var stats = { vmax: 0, betaSum: 0, betaN: 0, betaMax: 0, rollF: 0, rollR: 0, zMax: 0, ground: 0 };

    for (var step = 0; step < 400 * 40; step++) {
      var i = nearest(T, st.x, st.y, st.idx);
      var dIdx = i - lastIdx;
      if (T.closed && dIdx < -N / 2) dIdx += N;
      if (T.closed && dIdx > N / 2) dIdx -= N;
      travelled += dIdx * T.step;
      lastIdx = i;
      st.idx = i;
      var p = T.pts[i];
      off = (st.x - p.x) * -Math.sin(p.h) + (st.y - p.y) * Math.cos(p.h);   // 偏離中心線（左為正）
      var v = Math.hypot(st.vx, st.vy);
      var beta = Math.atan2(st.vy, Math.max(0.3, st.vx));

      /* 駕駛（兩台車相同） */
      var D = opt.driver || DRIVER;
      // 前方的彎：取前方 0.4～2 m 裡曲率最大的一點，帶正負號（左彎為正）
      var kAhead = 0, kSigned = 0;
      for (var q = 8; q <= 40; q += 4) {
        var kq = T.pts[idx(i + q)].k;
        if (Math.abs(kq) > kAhead) { kAhead = Math.abs(kq); kSigned = kq; }
      }
      var corner = smooth(0.12, 0.35, kAhead);
      // 甩尾方向照前方 turnAhead 格（每格 5 cm）的彎來判斷；往彎內甩為正，甩錯邊為負。
      // 看得比車子腳下遠一點，S 彎換邊時車尾往下一個彎甩出去才不會被當成甩錯邊
      var kNear = T.pts[idx(i + Math.round(D.turnAhead))].k;
      var turn = Math.abs(kNear) > 0.08 ? Math.sign(kNear) : Math.abs(kSigned) > 0.08 ? Math.sign(kSigned) : 0;
      // 目標甩尾角：照這個彎的入彎／彎中／出彎平順變化（往前多看 bLead m，甩起來要時間）：入彎從 0 慢慢加到 beta，
      // 彎中維持，出彎慢慢收到 0。甩尾方向用這個彎的方向
      var betaT = D.beta * corner, phT = T.closed ? null : phaseAt(T, travelled + D.bLead);
      if (!T.closed) {
        betaT = 0;
        if (phT) {
          var pr = (travelled + D.bLead - phT.s0) / Math.max(0.05, phT.s1 - phT.s0);
          betaT = D.beta * (phT.kind === "entry" ? smooth(0, 1, pr) : phT.kind === "mid" ? 1 : 1 - smooth(0, 1, pr));
          turn = phT.sg;
        }
      }
      var betaDir = turn ? -turn * beta : Math.abs(beta);
      if (Math.abs(beta) > 0.2) { st.lastDrift = t; st.lastSide = -Math.sign(beta); }
      // 轉向：前輪對準前軸實際的行進方向，再加一點修正把行進方向帶回行車線（陀螺儀輔助反打的效果）
      var look = D.look0 + D.lookV * v;
      // 過了終點：車子超過最後一點多少，瞄準點也往前推多少
      var past = 0;
      if (!T.closed && i === N - 1) { var e = T.pts[N - 1]; past = Math.max(0, ((st.x - e.x) * Math.cos(e.h) + (st.y - e.y) * Math.sin(e.h)) / T.step); }
      var tp = aim(i + Math.round(past + look / T.step));
      var course = Math.atan2(tp.y - st.y, tp.x - st.x);
      var chiErr = wrap(course - (st.yaw + Math.atan2(st.vy, Math.max(0.3, Math.abs(st.vx)))));
      var thetaF = Math.atan2(st.vy + par.a * st.r, Math.max(0.3, st.vx));
      var steerCmd = clamp(D.theta * thetaF + clamp(D.chi * chiErr, -D.chiMax, D.chiMax) - D.yawD * st.r - turn * D.kB * (betaDir - betaT), -55 * D2R, 55 * D2R);
      // 油門：直線照目標車速，後輪滑移超過 12% 就收（像循跡控制）；彎中用油門維持甩尾角（目標 30°，超過就收）
      var vCorner = T.closed ? D.vS - D.vC : clamp(D.cv * Math.sqrt(surf / Math.max(0.05, kAhead)), 1.5, vStraight);
      var vTarget = Math.min(par.vmax * 0.95, vStraight - (vStraight - vCorner) * corner);
      var slip = (st.vw - st.vx) / Math.max(0.5, st.vx);
      var thrCmd;
      if (corner > 0.15 || betaT > 0.05) {
        // 甩尾中油門穩定：基本開度 tF，照車速差與甩尾角差微調，不低於 tMin（讓後輪一直空轉，甩尾不會斷）；
        // 甩尾角主要靠方向盤（上面的 kB 反打）控制，不是靠一收一放油門
        var tMin = betaT > 0.15 ? D.tMin : 0.05;
        thrCmd = clamp(D.tF + D.kV * (vTarget - st.vx) + D.kP * (betaT - betaDir), tMin, 1);
        if (betaT > 0.1 && betaDir > -0.02 && betaDir < D.kickB) thrCmd = Math.max(thrCmd, D.kick);
        if (betaDir < -0.08) thrCmd = 0.15;
        // 甩尾中車速還是比這個彎快很多（漸緊彎後段收緊）：輕點煞車把速度帶下來
        if (st.vx > vTarget + D.dB) thrCmd = -Math.min(D.brake * 0.5, 0.9 * (st.vx - vTarget - D.dB));          // 甩錯邊：先收油，等車尾擺過來
        if (st.vx > vTarget + 1) thrCmd = Math.min(thrCmd, 0.15);
        // 進彎前還沒甩起來、車速又比目標快：先煞車把速度帶下來
        // （車尾已經往哪一邊滑出去的時候不煞車：S 彎換邊時煞車會讓甩尾斷掉；只快一點點也不煞，交給補油甩出去）
        // 反方向的連續彎換邊時（最近 0.6 秒內還在往另一邊甩）也不煞，讓車尾直接甩到另一邊；同方向的連續彎照樣煞
        var swing = t - (st.lastDrift || -9) < 0.6 && st.lastSide && turn && st.lastSide !== turn;
        // 煞車有遲滯：開始煞之後要降到比目標快不到 dP 的一半才放開，不然會在門檻上一踩一放
        var preB = st.vx > vTarget + (st.braking ? D.dP * 0.5 : D.dP) && Math.abs(beta) < 0.1 && !swing;
        st.braking = preB;
        if (preB) thrCmd = -Math.min(D.brake, 0.9 * (st.vx - vTarget));
      } else {
        thrCmd = clamp(0.25 + 0.6 * (vTarget - st.vx), 0, 1);
        // 彎前比目標車速快：踩煞車（負的油門），越快踩越深
        var preS = st.vx > vTarget + (st.braking ? 0.1 : 0.25);
        st.braking = preS;
        if (preS) thrCmd = -Math.min(D.brake, 0.9 * (st.vx - vTarget));
        if (slip > 0.12) thrCmd = Math.min(thrCmd, st.thr - dt * 6);
      }
      thrCmd = thrCmd < 0 ? Math.max(-1, thrCmd) : clamp(thrCmd, 0.05, 1);
      // 油門與煞車都不會瞬間切換：每秒最多變化 thrRate（扳機從全開到全煞約 0.25 秒），不然會在煞車與油門之間來回抖
      st.thr = st.thr + clamp(thrCmd - st.thr, -D.thrRate * dt, D.thrRate * dt);
      if (opt.fixed) { st.thr = opt.fixed.thr; steerCmd = opt.fixed.steer; }
      if (replay) {
        if (step < replay.length) {
          var rp = replay[step];
          // 陀螺儀：同樣的搖桿，車身轉得比紀錄的那台快多少（偏航角速度、車頭方向），陀螺儀就往反方向修多少
          steerCmd = rp[0] - (opt.gyro || 0) * (st.r - rp[2]) - (opt.gyroH || 0) * wrap(st.yaw - rp[3]);
          st.thr = rp[1];
        }
        else if (replayEnd == null) replayEnd = t;     // 紀錄用完了（這台比較慢）：之後交給駕駛
      }
      inputs.push([steerCmd, st.thr, st.r, st.yaw]);

      st.steer += clamp(steerCmd - st.steer, -dt * 9, dt * 9);      // 伺服機速度約 0.11 s／60°

      /* 重量轉移（延遲跟上） */
      var latT = m * st.ay * par.h, lonT = m * st.ax * par.h / L;
      // 前後軸的側傾：側傾力矩照前後的重量分配落在兩軸，兩軸的彈簧之間用車架的扭轉剛性連起來
      var MF = latT * par.b / L, MR = latT * par.a / L, kc = par.kc;
      var det = (par.kf + kc) * (par.kr + kc) - kc * kc;
      var phiF = (MF * (par.kr + kc) + kc * MR) / det, phiR = (MR * (par.kf + kc) + kc * MF) / det;
      st.dF += (par.kf * phiF / par.trackF - st.dF) * dt / par.tauF;
      st.dR += (par.kr * phiR / par.trackR - st.dR) * dt / par.tauR;
      // 前後的重量轉移也經過避震油的延遲（只用在懸吊壓縮量的顯示）
      st.lF += (lonT - st.lF) * dt / par.tauF;
      st.lR += (lonT - st.lR) * dt / par.tauR;
      var FzF = Math.max(0.2, FzF0 - lonT), FzR = Math.max(0.2, FzR0 + lonT);
      // 負荷敏感度：同一軸左右差越多，整軸抓地越少
      var effF = 1 - 0.55 * Math.pow(Math.min(1, Math.abs(st.dF) * 2 / FzF), 2) * 0.5;
      var effR = 1 - 0.55 * Math.pow(Math.min(1, Math.abs(st.dR) * 2 / FzR), 2) * 0.5;

      /* 前輪 */
      var vfx = st.vx, vfy = st.vy + par.a * st.r;
      var cs = Math.cos(st.steer), sn = Math.sin(st.steer);
      var uF = vfx * cs + vfy * sn, wF = -vfx * sn + vfy * cs;
      var sF = wF / Math.max(0.4, Math.abs(uF));
      var FyF = -par.muF * FzF * effF * grip(Math.abs(sF), par.BF) * Math.sign(sF);
      var FxF = -par.drag * FzF * Math.sign(uF);
      /* 後輪（驅動） */
      var vrx = st.vx, vry = st.vy - par.b * st.r;
      var den = Math.max(0.4, Math.abs(st.vw), Math.abs(vrx));
      var sx = (st.vw - vrx) / den, sy = vry / den, sAll = Math.hypot(sx, sy);
      var lockEff = par.lock + (1 - par.lock) * (1 - Math.min(1, Math.abs(st.dR) * 2 / FzR) * 0.6);
      var FR = FzR * effR * grip(sAll, par.BR);
      var FxR = sAll > 1e-6 ? FR * par.muRx * lockEff * sx / sAll : 0;
      var FyR = sAll > 1e-6 ? -FR * par.muRy * sy / sAll : 0;
      // 後輪轉速：馬達力（轉速越高越小）減掉輪胎反推的力，等效質量含馬達轉子（估計）
      // 煞車（油門為負）：電變的煞車讓後輪減速，力量是估計的
      var Fdrive = st.thr >= 0 ? par.F0 * st.thr * Math.max(0, 1 - st.vw / par.vmax) : (st.vw > 0.05 ? par.F0 * 1.2 * st.thr : 0);
      st.vw = Math.max(0, st.vw + (Fdrive - FxR) / par.mw * dt);
      FxR -= par.drag * FzR * Math.sign(vrx);

      /* 運動方程（車身座標） */
      var Fx = FxF * cs - FyF * sn + FxR, Fy = FxF * sn + FyF * cs + FyR;
      var Mz = par.a * (FxF * sn + FyF * cs) - par.b * FyR;
      st.ax = Fx / m; st.ay = Fy / m;
      st.vx += (Fx / m + st.vy * st.r) * dt;
      st.vy += (Fy / m - st.vx * st.r) * dt;
      st.r += Mz / par.Iz * dt;
      var c = Math.cos(st.yaw), s = Math.sin(st.yaw);
      st.x += (st.vx * c - st.vy * s) * dt;
      st.y += (st.vx * s + st.vy * c) * dt;
      st.yaw = wrap(st.yaw + st.r * dt);
      t += dt;

      if (travelled > 0) {
        stats.vmax = Math.max(stats.vmax, v);
        if (Math.abs(p.k) > 0.25) { stats.betaSum += Math.abs(beta); stats.betaN++; stats.betaMax = Math.max(stats.betaMax, Math.abs(beta)); }
        maxOff = Math.max(maxOff, Math.abs(off));
      }
      if (t >= nextOut) {
        nextOut += out;
        // 四個輪子的壓縮量（mm）：左轉（ay > 0）時右側（外側）壓下去；加速時後軸壓下去、前軸伸長
        var zF = -st.lF / 2 / par.kwF, zR = st.lR / 2 / par.kwR;
        var z = [zF - st.dF / par.kwF, zF + st.dF / par.kwF, zR - st.dR / par.kwR, zR + st.dR / par.kwR];
        var ground = 0;
        z = z.map(function (zi, ci) {
          var lim = (ci < 2 ? par.hf : par.hr) - 0.5;
          if (zi >= lim) { ground |= 1 << ci; return lim; }
          return Math.max(-8, zi);
        });
        var rF = (z[1] - z[0]) / (par.trackF * 1000), rR = (z[3] - z[2]) / (par.trackR * 1000);
        var roll = (rF + rR) / 2;
        var pitch = ((z[2] + z[3]) - (z[0] + z[1])) / 2 / (L * 1000);
        frames.push({ t: t, x: st.x, y: st.y, yaw: st.yaw, beta: beta, v: v, steer: st.steer, thr: st.thr,
          roll: roll, pitch: pitch, z: z, ground: ground, s: travelled, off: off, dl: off - (p.o || 0), corner: corner });
        if (travelled > 0) {
          stats.rollF = Math.max(stats.rollF, Math.abs(rF));
          stats.rollR = Math.max(stats.rollR, Math.abs(rR));
          stats.zMax = Math.max(stats.zMax, z[0], z[1], z[2], z[3]);
          if (ground) stats.ground++;
        }
      }
      if (lapT == null && travelled >= T.length - (T.closed ? 0 : 0.05)) lapT = t;
      if (lapT != null && t > lapT + 0.6) break;
      if (Math.abs(off) > T.width * 1.5 && !opt.fixed) { stats.crashed = true; break; }
    }
    stats.lap = lapT;
    stats.replayEnd = replayEnd;
    // 每一段（入彎、彎中、出彎）的平均甩尾角、平均速度、最低速度、最大偏離
    stats.phases = T.phases.map(function (ph) {
      var n = 0, b = 0, v = 0, vmin = Infinity, off = 0, dl = 0, so = 0;
      frames.forEach(function (fr) {
        if (fr.s < ph.s0 || fr.s >= ph.s1) return;
        n++; b += Math.abs(fr.beta); v += fr.v; vmin = Math.min(vmin, fr.v); off = Math.max(off, Math.abs(fr.off)); dl += fr.dl; so += fr.off;
      });
      // dl：平均偏離行車線（m，左為正）；乘上這個彎的方向後，正的是往彎內、負的是往彎外
      // side：平均離中心線，乘上彎的方向（偏彎內為正）
      return n ? { time: n / 30, beta: b / n, v: v / n, vmin: vmin, off: off, dl: dl / n, inward: dl / n * ph.sg, side: so / n * ph.sg } : null;
    });
    stats.betaAvg = stats.betaN ? stats.betaSum / stats.betaN : 0;
    stats.maxOff = maxOff;
    return { frames: frames, lap: lapT, stats: stats, inputs: inputs };
  }

  var api = { params: params, track: track, run: run, phaseAt: phaseAt, SCENES: SCENES, SCENE_ORDER: SCENE_ORDER, NOTES: NOTES, DRIVER: DRIVER, USED: USED };
  root.RCSim = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
