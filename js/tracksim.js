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
 *   每個輪子的懸吊壓縮量＝那個輪子多出來（或少掉）的負荷 ÷ 輪端彈簧剛性，左右與前後的重量轉移
 *   都經過避震油的延遲；車身側傾、點頭由四個輪子的壓縮量算出來，只拿來顯示，不回頭影響抓地力。
 *
 * RCSim.params(values) → 參數（values 是產品的生效值 { 欄位 id: 字串 }）
 * RCSim.track()        → 賽道 { pts: [{ x, y, h, k, s }], length, width }（單位 m）
 * RCSim.run(par, opt)  → { frames: [{ t, x, y, yaw, beta, v, steer, thr, roll, pitch, z, ground, s, off }], lap, stats }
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
    "側傾剛性照彈簧硬度（1～10 級；沒填時照彈簧線徑和原廠 1.5 mm 比，剛性約和線徑的 4 次方成正比，線徑也沒改算 5 級）：硬度越高剛性越大；前後剛性的比例決定重量轉移落在前軸還是後軸，落得越多的那一軸抓地越少（估計的輪胎負荷敏感度）",
    "避震油越稠、活塞孔越少越小，重量轉移跟上的速度越慢（時間常數約 0.02 秒加上油號 × 0.004 秒，再乘上原廠活塞的孔面積 ÷ 目前的孔面積，限制在 0.5～2 倍，估計）",
    "懸吊壓縮量：輪端彈簧剛性由側傾剛性換算（硬度 5 級時約 1.3 N/mm，估計），壓縮量到了車高就當作底盤碰地、不再往下；擺臂、拉桿造成的槓桿比與外傾變化沒有算",
    "前外傾每多 1°，前輪側向抓地多 1.2%（以 10° 為基準，上下限 ±15%）；後傾角每多 1°，前輪側向抓地多 1%：兩者都是說明書「大轉向角時前輪咬地較好」的換算，幅度是估計",
    "前束 Toe-out 每多 1°，前輪初段反應（側偏剛性）多 6%；後束 Toe-in 每多 1°，後輪側向剛性多 8%，同時增加一點滾動阻力（估計）",
    "後外傾每多 1°，後輪側向抓地多 2%、前進牽引少 2%（以 2° 為基準，估計）",
    "終傳比決定極速：馬達最高約 36000 rpm（估計）÷ 終傳比 × 輪胎周長；終傳比數字越大，輪速上升越快（扭力大）",
    "差速器越接近鎖死（齒輪差速器的油越稠、LSD、滾珠），甩尾中內側後輪越不會空轉，牽引力越多（鎖死程度是估計）",
    "輪胎配方（PST-F／PST-R 等名稱）沒有數字可換算，兩台車用同一組輪胎抓地力",
    "駕駛：兩台車用同一套規則。轉向照賽道的行車線往前看（車速越快看越遠），油門照賽道的彎度決定（直線全開、彎前收、彎中維持甩尾）"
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
    var rateF = springRate(v.fd_spring_rate, v.fd_spring_wire), rateR = springRate(v.rd_spring_rate, v.rd_spring_wire);
    var kf = 22 * (0.6 + 0.08 * rateF), kr = 22 * (0.6 + 0.08 * rateR);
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
      kf: kf, kr: kr, tauF: tauF, tauR: tauR, muF: muF, muRy: muRy, muRx: muRx, BF: BF, BR: BR, drag: drag,
      vmax: vmax, F0: F0, mw: mw, lock: lock, ratio: ratio, xcg: xcg, zcg: zcg,
      // 輪端彈簧剛性（N/mm）：側傾剛性 = 輪端剛性 × 輪距² ÷ 2
      kwF: 2 * kf / (trackF * trackF) / 1000, kwR: 2 * kr / (trackR * trackR) / 1000,
      rateF: rateF, rateR: rateR, hf: hf, hr: hr
    };
  }

  // 彈簧硬度：有填等級就用等級；沒填時照線徑和原廠 1.5 mm 比（剛性約和線徑的 4 次方成正比），換成 1～10 級
  function springRate(rate, wire) {
    var r = parseFloat(rate);
    if (isFinite(r)) return clamp(r, 1, 10);
    return clamp(5 * Math.pow(num(wire, 1.5) / 1.5, 4), 1, 10);
  }
  // 活塞：孔的總面積越小，油流得越慢，阻尼越大（以原廠活塞為 1 倍）
  function orifice(holes, dia, h0, d0) {
    var A = num(holes, h0) * Math.pow(num(dia, d0), 2);
    return clamp(h0 * d0 * d0 / Math.max(0.05, A), 0.5, 2);
  }

  var USED = ["r_arm_shim_front", "f_arm_shim_front", "battery_type", "motor_mode", "esc_pos", "f_ride_height", "r_ride_height",
    "f_hub_spacer", "f_hex", "f_offset", "r_hex", "r_offset", "fd_spring_rate", "rd_spring_rate", "fd_spring_wire", "rd_spring_wire",
    "fd_oil", "rd_oil", "fd_piston_holes", "fd_piston_dia", "rd_piston_holes", "rd_piston_dia",
    "f_camber", "r_camber", "caster", "f_toe", "r_toe", "spur", "pinion", "diff_type", "diff_oil"];

  /* ---------- 賽道：室內甩尾場（塑膠地磚），封閉的 Catmull-Rom 曲線 ---------- */

  // 控制點（m）：主直線 → 右側的大半徑彎 → 髮夾彎 → S 彎 → 左側回到主直線（逆時針跑，彎多為左彎）
  var CTRL = [[-4, 0], [0, 0], [4, 0], [7.5, 0.3], [10, 1.6], [11, 4], [10, 6.3], [7.6, 7], [5.8, 6], [4.6, 4.2],
    [3, 3.4], [1.2, 4], [0.2, 5.8], [-1.4, 7.2], [-3.6, 7.2], [-5.6, 5.8], [-6.6, 3.4], [-6.2, 1.2]];
  var WIDTH = 2.2;
  var trackCache = null;

  function track() {
    if (trackCache) return trackCache;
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
    trackCache = { pts: pts, length: N * step, width: WIDTH, step: step };
    return trackCache;
  }

  function nearest(T, x, y, hint) {
    var N = T.pts.length, best = hint, bd = Infinity;
    for (var d = -40; d <= 40; d++) {
      var i = (hint + d + N) % N, p = T.pts[i], e = (p.x - x) * (p.x - x) + (p.y - y) * (p.y - y);
      if (e < bd) { bd = e; best = i; }
    }
    return best;
  }

  /* ---------- 輪胎 ---------- */

  // 滑移量 → 抓地力比例：小滑移時線性上升，峰值之後滑動區略降（甩尾胎在地磚上的特性，形狀是估計）
  function grip(s, B) { return Math.sin(1.45 * Math.atan(B * s)) * (1 - 0.12 * smooth(0.3, 1.2, s)); }

  // 駕駛的參數（兩台車相同）。theta：前輪對準前軸行進方向的比例；chi：把行進方向帶回行車線的修正；yawD：偏航阻尼（陀螺儀）
  // 數值是在 Node 裡用原廠值與六種變化掃描出來的（tools/sim-check.mjs），每一組都要跑得完一圈
  var DRIVER = { look0: 1.1, lookV: 0.12, theta: 1, chi: 2.4, chiMax: 0.6, yawD: 0.16, beta: 0.45, vS: 4.6, vC: 2.07, kB: 1.4, kP: 1.5, kI: 0.3 };

  /* ---------- 模擬一圈 ---------- */

  function run(par, opt) {
    opt = opt || {};
    var T = track(), N = T.pts.length;
    var dt = 1 / 400, out = 1 / 30;
    var p0 = T.pts[0];
    var st = { x: p0.x, y: p0.y, yaw: p0.h, vx: 3, vy: 0, r: 0, vw: 3, thr: 0.3, dF: 0, dR: 0, lF: 0, lR: 0, ax: 0, ay: 0, steer: 0, idx: 0 };
    var frames = [], t = 0, nextOut = 0, travelled = 0, lastIdx = st.idx, lapT = null, off = 0, maxOff = 0;
    var m = par.m, Fz = m * G, L = par.a + par.b;
    var FzF0 = Fz * par.b / L, FzR0 = Fz * par.a / L;
    var stats = { vmax: 0, betaSum: 0, betaN: 0, betaMax: 0, rollF: 0, rollR: 0, zMax: 0, ground: 0 };

    for (var step = 0; step < 400 * 40; step++) {
      var i = nearest(T, st.x, st.y, st.idx);
      var dIdx = i - lastIdx;
      if (dIdx < -N / 2) dIdx += N;
      if (dIdx > N / 2) dIdx -= N;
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
        var kq = T.pts[(i + q) % N].k;
        if (Math.abs(kq) > kAhead) { kAhead = Math.abs(kq); kSigned = kq; }
      }
      var corner = smooth(0.12, 0.35, kAhead);
      // 甩尾方向照車子腳下（前方 0.4 m）的彎來判斷；往彎內甩為正，甩錯邊（S 彎切換中）為負
      var kNear = T.pts[(i + 8) % N].k;
      var turn = Math.abs(kNear) > 0.08 ? Math.sign(kNear) : Math.abs(kSigned) > 0.08 ? Math.sign(kSigned) : 0;
      var betaDir = turn ? -turn * beta : Math.abs(beta);
      var betaT = D.beta * corner;
      // 轉向：前輪對準前軸實際的行進方向，再加一點修正把行進方向帶回行車線（陀螺儀輔助反打的效果）
      var look = D.look0 + D.lookV * v;
      var tp = T.pts[(i + Math.round(look / T.step)) % N];
      var course = Math.atan2(tp.y - st.y, tp.x - st.x);
      var chiErr = wrap(course - (st.yaw + Math.atan2(st.vy, Math.max(0.3, Math.abs(st.vx)))));
      var thetaF = Math.atan2(st.vy + par.a * st.r, Math.max(0.3, st.vx));
      var steerCmd = clamp(D.theta * thetaF + clamp(D.chi * chiErr, -D.chiMax, D.chiMax) - D.yawD * st.r - turn * D.kB * Math.max(0, betaDir - betaT), -55 * D2R, 55 * D2R);
      // 油門：直線照目標車速，後輪滑移超過 12% 就收（像循跡控制）；彎中用油門維持甩尾角（目標 30°，超過就收）
      var vTarget = Math.min(par.vmax * 0.95, D.vS - D.vC * corner);
      var slip = (st.vw - st.vx) / Math.max(0.5, st.vx);
      var thrCmd;
      if (corner > 0.15) {
        st.thrI = clamp((st.thrI || 0.3) + D.kI * (betaT - betaDir) * dt, 0.05, 0.9);
        thrCmd = st.thrI + D.kP * (betaT - betaDir);
        if (betaDir < -0.08) thrCmd = 0.15;          // 甩錯邊：先收油，等車尾擺過來
        if (st.vx > vTarget + 1) thrCmd = Math.min(thrCmd, 0.15);
      } else {
        thrCmd = clamp(0.25 + 0.6 * (vTarget - st.vx), 0, 1);
        if (slip > 0.12) thrCmd = Math.min(thrCmd, st.thr - dt * 6);
      }
      st.thr = clamp(thrCmd, 0.05, 1);
      if (opt.fixed) { st.thr = opt.fixed.thr; steerCmd = opt.fixed.steer; }

      st.steer += clamp(steerCmd - st.steer, -dt * 9, dt * 9);      // 伺服機速度約 0.11 s／60°

      /* 重量轉移（延遲跟上） */
      var latT = m * st.ay * par.h, lonT = m * st.ax * par.h / L;
      var shareF = par.kf / (par.kf + par.kr);
      st.dF += (latT * shareF / par.trackF - st.dF) * dt / par.tauF;
      st.dR += (latT * (1 - shareF) / par.trackR - st.dR) * dt / par.tauR;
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
      var Fdrive = par.F0 * st.thr * Math.max(0, 1 - st.vw / par.vmax);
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
          roll: roll, pitch: pitch, z: z, ground: ground, s: travelled, off: off, corner: corner });
        if (travelled > 0) {
          stats.rollF = Math.max(stats.rollF, Math.abs(rF));
          stats.rollR = Math.max(stats.rollR, Math.abs(rR));
          stats.zMax = Math.max(stats.zMax, z[0], z[1], z[2], z[3]);
          if (ground) stats.ground++;
        }
      }
      if (lapT == null && travelled >= T.length) lapT = t;
      if (lapT != null && t > lapT + 0.6) break;
      if (Math.abs(off) > T.width * 1.5 && !opt.fixed) { stats.crashed = true; break; }
    }
    stats.lap = lapT;
    stats.betaAvg = stats.betaN ? stats.betaSum / stats.betaN : 0;
    stats.maxOff = maxOff;
    return { frames: frames, lap: lapT, stats: stats };
  }

  var api = { params: params, track: track, run: run, NOTES: NOTES, DRIVER: DRIVER, USED: USED };
  root.RCSim = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
