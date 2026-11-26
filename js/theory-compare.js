/*
 * 設定理論頁的兩車比較：同一個項目的兩個調整方向（例如前彈簧「硬」對「軟」）各一台四驅房車，
 * 從一小段直線進彎，彎道可以選（髮夾彎、直角彎、高速掃彎、S 彎，和設定記錄頁的彎道模擬同一組，RCSim.SCENES）。
 * 使用者 2026-11-26 指示：「這裡的邏輯以四驅競速車為主，沒有設定的數值比較問題，只有單一設定多少的差異，
 * 例如避震硬軟差異，一樣要有兩車比較，都是一小段直線進彎，然後彎的種類可以選擇」；比較依據選了「照原書的說法演示」。
 *
 * 所以這不是物理模擬：兩台車的差別完全來自原書敘述的 tags（data/theory-xray.js）。
 *   in／mid／out ± 與 all ±   入彎／彎中／出彎的轉向增加（車頭往彎內、車尾往外甩）或減少（推頭、跑外側）
 *   fg／rg ±                 前（後）抓地增加：轉向增加（減少）半格
 *   g ±                      整體抓地：彎中車速 ±4%
 *   resp ±                   反應：入彎的轉向 ± 半格
 *   roll ±                   車體滾動：側傾 ±25%
 *   stab ±、brk ±            穩定（煞車穩定）：不穩定時入彎車尾多滑一點（不畫成左右晃，使用者 2026-11-27 說「還是會扭一下，很奇怪」）
 * 所有傾向都沿著路線平滑（前後各約 1 m 的移動平均做兩次），車子是一條連續的弧線，不會在段落交界扭一下。
 * 每一段的格數只有方向，這裡讓格數越多偏得越多（4 格封頂），偏的幅度是示意。畫面下方寫明這一點。
 *
 * RCTheoryCompare.mount(tp) → 節點；沒有兩個以上調整方向的項目回傳 null。
 * 需要 js/iso-kit.js、js/tracksim.js（RCSim.track 與 SCENES）、js/trackview.js（RCTrack.parts 的場地與車）。
 */
(function (root) {
  "use strict";

  var KIT = root.ISOKIT, SIM = root.RCSim, TV = root.RCTrack && root.RCTrack.parts;
  if (!KIT || !SIM || !TV) return;
  var k = KIT.k, CM = 100, D2R = Math.PI / 180;
  var VW = 640, VH = 340;
  var PREF_KEY = "rc_car_theory:compare";
  var PHASE = { entry: "入彎", mid: "彎中", exit: "出彎" };
  var CAR = { a: 0.1285, b: 0.1285, trackF: 0.166, trackR: 0.166, style: "tc" };   // 房車：軸距 257、輪距 166 mm，房車外形（js/trackview.js 的 car）

  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  function smooth(a, b, x) { var t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
  function fmt(q) { return q[0].toFixed(1) + " " + q[1].toFixed(1); }
  function loadPref() { try { return JSON.parse(localStorage.getItem(PREF_KEY)) || {}; } catch (e) { return {}; } }
  function savePref(x) { try { var o = loadPref(); Object.keys(x).forEach(function (key) { o[key] = x[key]; }); localStorage.setItem(PREF_KEY, JSON.stringify(o)); } catch (e) { /* ignore */ } }

  // 原書敘述的 tags → 每一段的轉向傾向格數（正：轉向增加；負：轉向減少）與其他傾向
  function tally(op) {
    var t = { entry: 0, mid: 0, exit: 0, g: 0, resp: 0, roll: 0, stab: 0, brk: 0 };
    op.fx.forEach(function (f) {
      f.tags.forEach(function (tag) {
        var m = /^(in|mid|out|all|fg|rg|g|resp|roll|stab|brk)([+-])$/.exec(tag);
        if (!m) return;
        var d = m[2] === "+" ? 1 : -1;
        if (m[1] === "in") t.entry += d;
        else if (m[1] === "mid") t.mid += d;
        else if (m[1] === "out") t.exit += d;
        else if (m[1] === "all") { t.entry += d; t.mid += d; t.exit += d; }
        else if (m[1] === "fg") { t.entry += d / 2; t.mid += d / 2; t.exit += d / 2; }
        else if (m[1] === "rg") { t.entry -= d / 2; t.mid -= d / 2; t.exit -= d / 2; }
        else if (m[1] === "resp") { t.resp += d; t.entry += d / 2; }
        else t[m[1]] += d;
      });
    });
    ["entry", "mid", "exit"].forEach(function (key) { t[key] = clamp(t[key], -4, 4); });
    return t;
  }

  // 一台車通過這段彎道的每一格（30 格／秒）：速度照彎道半徑與抓地力算出來（煞車與加速的極限是固定值），
  // 行車線是「外－內－外」，傾向只是把行車線往外推、車尾往外甩
  function frames(T, t) {
    var N = T.pts.length, ds = T.step;
    var grip = 1 + 0.04 * t.g;
    // 每一點的行車線偏移（左為正）與傾向
    var half = T.width / 2;
    // us／os：推頭（轉向減少）與轉向增加的格數，已經乘上彎的方向（左彎為正），左右彎交接時才會連續
    var line = T.pts.map(function () { return 0; }), tend = T.pts.map(function () { return 0; }), dirAt = T.pts.map(function () { return 0; });
    var us = T.pts.map(function () { return 0; }), os = T.pts.map(function () { return 0; }), wob = T.pts.map(function () { return 0; });
    // 行車線「外－內－外」：直線上先靠外側，彎中點切到內側（頂點），出彎回到外側；兩個彎相連（間隔不到 1 m，
    // 例如 S 彎）時從前一個頂點直接連到下一個頂點。控制點之間用 smoothstep 連起來，車子不會一下子橫移
    var ctrl = [], corners = [];
    T.phases.forEach(function (ph) {
      var c = corners[ph.corner] || (corners[ph.corner] = { dir: ph.dir === "左" ? 1 : -1 });
      c[ph.kind] = ph;
    });
    corners.forEach(function (c, n) {
      var outV = -c.dir * 0.55 * half, inV = c.dir * 0.6 * half;
      var prev = corners[n - 1], next = corners[n + 1];
      var joinedPrev = prev && c.entry.s0 - prev.exit.s1 < 1, joinedNext = next && next.entry.s0 - c.exit.s1 < 1;
      if (!n) ctrl.push([0, outV]);
      if (!joinedPrev) ctrl.push([c.entry.s0, outV]);
      // 彎中前 30% 到後 30% 都貼內側（不是只在正中間一個點），彎頂不會是一個尖角
      var ml = c.mid.s1 - c.mid.s0;
      ctrl.push([c.mid.s0 + 0.3 * ml, inV], [c.mid.s1 - 0.3 * ml, inV]);
      if (!joinedNext) ctrl.push([c.exit.s1, outV]);
      if (n === corners.length - 1) ctrl.push([T.length, outV]);
    });
    if (!ctrl.length) ctrl = [[0, 0], [T.length, 0]];
    function lineAt(s0) {
      if (s0 <= ctrl[0][0]) return ctrl[0][1];
      for (var c = 1; c < ctrl.length; c++) {
        if (s0 <= ctrl[c][0]) return ctrl[c - 1][1] + (ctrl[c][1] - ctrl[c - 1][1]) * smooth(ctrl[c - 1][0], ctrl[c][0], s0);
      }
      return ctrl[ctrl.length - 1][1];
    }
    // 傾向：每一段的權重在交界前後 0.8 m 內漸變，重疊時照權重平均
    T.pts.forEach(function (p, j) {
      var td = 0, dir = 0, ws = 0, wd = 0, u0 = 0, o0 = 0;
      T.phases.forEach(function (ph) {
        var d = ph.dir === "左" ? 1 : -1, w = smooth(ph.s0 - 0.8, ph.s0 + 0.8, p.s) * (1 - smooth(ph.s1 - 0.8, ph.s1 + 0.8, p.s));
        if (w <= 0) return;
        if (w > wd) { wd = w; dir = d; }
        td += w * t[ph.kind];
        u0 += w * d * Math.min(0, t[ph.kind]);
        o0 += w * d * Math.max(0, t[ph.kind]);
        ws += w;
      });
      us[j] = u0 / Math.max(1, ws);
      os[j] = o0 / Math.max(1, ws);
      line[j] = lineAt(p.s);
      tend[j] = td / Math.max(1, ws);
      dirAt[j] = dir;
      // 不穩定（stab−、brk−）：入彎那一段車尾多滑一點，方向和轉向增加一樣
      var ent = 0;
      T.phases.forEach(function (ph) { if (ph.kind === "entry") ent = Math.max(ent, smooth(ph.s0 - 0.5, ph.s0 + 0.5, p.s) * (1 - smooth(ph.s1 - 0.3, ph.s1 + 0.7, p.s))); });
      wob[j] = ent * dir * (Math.max(0, -t.stab) + Math.max(0, -t.brk));
    });
    // 沿著路線平滑：前後各 W 點（約 1 m）的移動平均，做兩次，傾向在段落交界不會突然變
    function soften(arr) {
      var W = Math.round(1 / ds);
      for (var pass = 0; pass < 2; pass++) {
        var acc = [0];
        arr.forEach(function (x, j) { acc.push(acc[j] + x); });
        arr = arr.map(function (x, j) { var a = Math.max(0, j - W), b = Math.min(N - 1, j + W); return (acc[b + 1] - acc[a]) / (b - a + 1); });
      }
      return arr;
    }
    us = soften(us); os = soften(os); wob = soften(wob);
    // 行車線的偏移也平滑（只在「離中心線多遠」這個數字上做，點不會沿著路線前後滑），轉彎的快慢才是連續的
    line = soften(soften(soften(soften(line))));
    // 推頭：行車線往彎外推（每格 9 cm）；轉向增加：往內收一點（每格 4 cm）
    var pos = T.pts.map(function (p, j) {
      var off = line[j] + us[j] * 0.09 + os[j] * 0.04;
      off = clamp(off, -half + 0.12, half - 0.12);
      return { x: p.x - Math.sin(p.h) * off, y: p.y + Math.cos(p.h) * off };
    });
    // 照車子自己路線的長度前進（貼內側時路線比中心線短，照中心線的距離走，彎頂附近會一下慢一下快、車頭亂轉）：
    // 先把路線以 5 cm 重新取樣，每一點記下對應到中心線的第幾點（jf），車頭方向、彎度、速度都照這條路線算
    var acc = [0];
    for (var j = 1; j < N; j++) acc.push(acc[j - 1] + Math.hypot(pos[j].x - pos[j - 1].x, pos[j].y - pos[j - 1].y));
    var L = acc[N - 1], M = Math.max(2, Math.floor(L / ds) + 1), q = [], jj = 0;
    for (var m = 0; m < M; m++) {
      var sp = Math.min(L, m * ds);
      while (jj < N - 2 && acc[jj + 1] < sp) jj++;
      var fr = clamp((sp - acc[jj]) / Math.max(1e-6, acc[jj + 1] - acc[jj]), 0, 1);
      q.push({ x: pos[jj].x + (pos[jj + 1].x - pos[jj].x) * fr, y: pos[jj].y + (pos[jj + 1].y - pos[jj].y) * fr, jf: jj + fr });
    }
    function at(arr, jf) { var i0 = Math.min(N - 2, Math.floor(jf)), f = jf - i0; return arr[i0] + (arr[i0 + 1] - arr[i0]) * f; }
    var hd = q.map(function (p0, m) { var a = q[Math.max(0, m - 3)], b = q[Math.min(M - 1, m + 3)]; return Math.atan2(b.y - a.y, b.x - a.x); });
    var pk = q.map(function (p0, m) {
      var a = Math.max(0, m - 4), b = Math.min(M - 1, m + 4), dh = hd[b] - hd[a];
      while (dh > Math.PI) dh -= 2 * Math.PI;
      while (dh < -Math.PI) dh += 2 * Math.PI;
      return dh / Math.max(ds, (b - a) * ds);
    });
    // 彎度再平滑（±0.5 m），速度照這條路線的彎度：彎中的側向加速度上限 6.5 m/s² × 抓地，加速 4、煞車 6 m/s²
    for (var pass2 = 0; pass2 < 2; pass2++) {
      var ca = [0];
      pk.forEach(function (x, m) { ca.push(ca[m] + x); });
      pk = pk.map(function (x, m) { var a = Math.max(0, m - 10), b = Math.min(M - 1, m + 10); return (ca[b + 1] - ca[a]) / (b - a + 1); });
    }
    var vp = pk.map(function (kq) { return Math.min(4.6, Math.sqrt(6.5 * grip / Math.max(0.05, Math.abs(kq)))); });
    vp[0] = Math.min(vp[0], 4.2);
    for (m = 1; m < M; m++) vp[m] = Math.min(vp[m], Math.sqrt(vp[m - 1] * vp[m - 1] + 2 * 4 * ds));
    for (m = M - 2; m >= 0; m--) vp[m] = Math.min(vp[m], Math.sqrt(vp[m + 1] * vp[m + 1] + 2 * 6 * ds));
    var cs = T.pts.map(function (p0) { return p0.s; });
    var out = [], sp2 = 0, time = 0;
    while (sp2 < L - 0.02 && time < 20) {
      var mf = sp2 / ds, m0 = Math.min(M - 2, Math.floor(mf)), f = mf - m0;
      var Q0 = q[m0], Q1 = q[m0 + 1];
      var x = Q0.x + (Q1.x - Q0.x) * f, y = Q0.y + (Q1.y - Q0.y) * f, jf = Q0.jf + (Q1.jf - Q0.jf) * f;
      var dh2 = hd[m0 + 1] - hd[m0];
      while (dh2 > Math.PI) dh2 -= 2 * Math.PI;
      while (dh2 < -Math.PI) dh2 += 2 * Math.PI;
      var head = hd[m0] + dh2 * f;
      var vv = vp[m0] + (vp[m0 + 1] - vp[m0]) * f, kk = pk[m0] + (pk[m0 + 1] - pk[m0]) * f;
      var j0 = Math.min(N - 1, Math.round(jf)), td = tend[j0], d = dirAt[j0];
      var u1 = at(us, jf), o1 = at(os, jf), w1 = at(wob, jf);
      // 轉向增加：車尾往外甩（每格 3°）；推頭：車頭指向彎外一點（每格 1.2°），前輪多打；不穩定：入彎車尾多滑（每條 2°）
      var beta = (o1 * 3 + u1 * 1.2 + w1 * 2) * D2R;
      var steer = Math.atan(0.257 * kk) + (-u1 * 3 - o1 * 2.5) * D2R;
      var ay = vv * vv * kk;
      out.push({ t: time, s: at(cs, jf), x: x, y: y, yaw: head + beta, beta: beta, v: vv, steer: steer,
        roll: ay * 0.0016 * (1 + 0.25 * t.roll), pitch: 0, k: kk, tend: td, dir: d });
      sp2 += vv / 30;
      time += 1 / 30;
    }
    return out;
  }

  function el(tag, props, kids) {
    var n = document.createElement(tag);
    Object.keys(props || {}).forEach(function (key) {
      var v = props[key];
      if (v == null || v === false) return;
      if (key === "class") n.className = v;
      else if (key === "text") n.textContent = v;
      else if (key.indexOf("on") === 0) n.addEventListener(key.slice(2), v);
      else n.setAttribute(key, v);
    });
    (kids || []).forEach(function (kid) { if (kid) n.appendChild(kid); });
    return n;
  }
  function svgEl(tag, attrs) {
    var n = document.createElementNS("http://www.w3.org/2000/svg", tag);
    Object.keys(attrs || {}).forEach(function (key) { n.setAttribute(key, attrs[key]); });
    return n;
  }
  function tendText(n) {
    if (!n) return "原書沒寫";
    var a = Math.abs(n);
    return (n > 0 ? "轉向增加" : "轉向減少") + (a >= 2 ? " ×" + Math.round(a) : "");
  }

  function mount(tp) {
    var opts = [];
    (tp.sets || []).forEach(function (set) { if (!set.plain) set.options.forEach(function (op) { if (op.fx && op.fx.length) opts.push(op); }); });
    if (opts.length < 2) return null;
    var reduce = root.matchMedia && root.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var pref = loadPref();
    var scene = SIM.SCENES[pref.scene] ? pref.scene : SIM.SCENE_ORDER[0];
    var pick = [opts[0], opts[1]];
    var T, P, site, cb, runs = [];

    var svg = svgEl("svg", { class: "iso-svg tv-svg", viewBox: "0 0 " + VW + " " + VH, role: "img", "aria-label": "兩台四驅房車照「" + tp.name + "」的兩個調整方向過彎" });
    var cam = svgEl("g", {}), gSite = svgEl("g", {}), gMarks = svgEl("g", {}), gCurbB = svgEl("g", {}), gCars = svgEl("g", {}), gCurbF = svgEl("g", {});
    [gSite, gMarks, gCurbB, gCars, gCurbF].forEach(function (g) { cam.appendChild(g); });
    svg.appendChild(cam);
    var camState = null;

    function setScene(name) {
      scene = name;
      T = SIM.track(name);
      var xs = T.pts.map(function (q) { return q.x * CM; }), ys = T.pts.map(function (q) { return q.y * CM; });
      var box = { x: Math.min.apply(null, xs) - 220, y: Math.min.apply(null, ys) - 220 };
      box.w = Math.max.apply(null, xs) + 220 - box.x;
      box.d = Math.max.apply(null, ys) + 220 - box.y;
      P = k.fitProjection(k.boxCorners(box, -12, 0), VW, VH, { pad: 4, azimuth: 52, elevation: 38 });
      site = TV.venue(P, T);
      cb = TV.curbs(P, T);
      gSite.innerHTML = site.svg;
      gCurbB.innerHTML = cb.back;
      gCurbF.innerHTML = cb.front;
    }

    var sceneBox = el("div", { class: "seg tv-scenes", role: "group", "aria-label": "彎道" });
    var heads = el("div", { class: "cp-heads" });
    var live = el("div", { class: "tv-live" });
    var table = el("div", { class: "tv-sum" });
    var clockText = el("span", { class: "tv-clock" });
    var playBtn = el("button", { type: "button", class: "btn btn-small cp-play", text: reduce ? "播放" : "暫停" });
    var speedBtn = el("button", { type: "button", class: "btn btn-small", text: "慢動作" });

    function buildScenes() {
      sceneBox.textContent = "";
      SIM.SCENE_ORDER.forEach(function (name) {
        sceneBox.appendChild(el("button", { type: "button", class: "seg-btn" + (scene === name ? " is-on" : ""), "aria-pressed": scene === name ? "true" : "false", text: SIM.SCENES[name].name,
          onclick: function () { if (scene === name) return; savePref({ scene: name }); setScene(name); buildScenes(); refresh(); } }));
      });
    }
    function picker(i) {
      var sel = el("select", { class: "cp-pick", "aria-label": (i ? "橘色車" : "藍色車") + "的調整方向",
        onchange: function () { pick[i] = opts[+sel.value]; refresh(); } });
      opts.forEach(function (op, j) { sel.appendChild(el("option", { value: String(j), text: op.label + (op.sub ? " " + op.sub : "") })); });
      sel.value = String(opts.indexOf(pick[i]));
      return el("div", { class: "cp-colhead cp-col" + i }, [sel]);
    }

    var liveCells = [];
    function refresh() {
      heads.textContent = "";
      heads.appendChild(picker(0));
      heads.appendChild(picker(1));
      runs = pick.map(function (op) { var t = tally(op); return { t: t, fr: frames(T, t), marks: [] }; });
      // 即時：在哪一段、速度、原書的傾向
      live.textContent = "";
      liveCells = [];
      live.appendChild(el("span", { class: "tv-h" }));
      live.appendChild(el("span", { class: "tv-h tv-c0", text: pick[0].label }));
      live.appendChild(el("span", { class: "tv-h tv-c1", text: pick[1].label }));
      ["區段", "速度", "原書的傾向"].forEach(function (name) {
        live.appendChild(el("span", { class: "tv-k", text: name }));
        var c0 = el("span", { class: "tv-v tv-c0" }), c1 = el("span", { class: "tv-v tv-c1" });
        live.appendChild(c0);
        live.appendChild(c1);
        liveCells.push([c0, c1]);
      });
      // 每一段的傾向對照表
      table.textContent = "";
      table.appendChild(el("span", { class: "tv-h", text: "原書寫的傾向" }));
      table.appendChild(el("span", { class: "tv-h tv-c0", text: pick[0].label }));
      table.appendChild(el("span", { class: "tv-h tv-c1", text: pick[1].label }));
      ["entry", "mid", "exit"].forEach(function (key) {
        table.appendChild(el("span", { class: "tv-k tv-ph-label tv-ph-" + key, text: PHASE[key] }));
        runs.forEach(function (r, i) { table.appendChild(el("span", { class: "tv-v tv-c" + i, text: tendText(r.t[key]) })); });
      });
      [["roll", "車體滾動", "較多", "較少"], ["resp", "反應", "較快", "較慢"], ["g", "抓地力", "較多", "較少"], ["stab", "穩定", "較穩", "較不穩"]].forEach(function (row) {
        if (!runs[0].t[row[0]] && !runs[1].t[row[0]]) return;
        table.appendChild(el("span", { class: "tv-k", text: row[1] }));
        runs.forEach(function (r, i) { var n = r.t[row[0]]; table.appendChild(el("span", { class: "tv-v tv-c" + i, text: n > 0 ? row[2] : n < 0 ? row[3] : "原書沒寫" })); });
      });
      clock = reduce ? 1.6 : 0;
      camState = null;
      frame(clock, true);
    }

    function at(fr, t) { return fr[Math.min(fr.length - 1, Math.max(0, Math.floor(t * 30)))]; }
    function frame(t, snap) {
      var fs = runs.map(function (r) { return at(r.fr, t); });
      // 胎痕（後輪中心，最近 2 秒）
      gMarks.innerHTML = runs.map(function (r, i) {
        var i1 = Math.min(r.fr.length - 1, Math.floor(t * 30)), d = "";
        for (var j = Math.max(0, i1 - 60); j <= i1; j++) {
          var f = r.fr[j];
          d += (d ? "L" : "M") + fmt(k.iso([f.x * CM - Math.cos(f.yaw) * CAR.b * CM, f.y * CM - Math.sin(f.yaw) * CAR.b * CM, 0.3], P));
        }
        return '<path class="tv-mark tv-c' + i + '" d="' + d + '"/>';
      }).join("");
      var cars = fs.map(function (f, i) { return TV.car(P, f, CAR, "tv-c" + i); });
      cars.sort(function (a, b) { return a.key - b.key; });
      gCars.innerHTML = cars.map(function (c) { return c.svg; }).join("");
      // 鏡頭跟兩台車的中點，兩台分開時拉遠
      var pts = fs.map(function (f) { return k.iso([f.x * CM, f.y * CM, 0], P); });
      var cx = (pts[0][0] + pts[1][0]) / 2, cy = (pts[0][1] + pts[1][1]) / 2;
      var full = VW / (k.iso([300, 0, 0], P)[0] - k.iso([0, 0, 0], P)[0]) / 1.2;
      var spread = Math.max(Math.abs(pts[0][0] - pts[1][0]) / VW, Math.abs(pts[0][1] - pts[1][1]) / VH);
      var z = clamp(Math.min(full, 0.6 / Math.max(spread, 0.01)), 1, full);
      if (snap || !camState) camState = { x: cx, y: cy, z: z };
      camState.x += (cx - camState.x) * 0.2;
      camState.y += (cy - camState.y) * 0.2;
      camState.z += (z - camState.z) * 0.08;
      cam.setAttribute("transform", "translate(" + (VW / 2) + " " + (VH * 0.55).toFixed(1) + ") scale(" + camState.z.toFixed(3) + ") translate(" + (-camState.x).toFixed(1) + " " + (-camState.y).toFixed(1) + ")");
      fs.forEach(function (f, i) {
        var ph = SIM.phaseAt(T, f.s);
        liveCells[0][i].textContent = ph ? ph.label : "直線";
        liveCells[1][i].textContent = (f.v * 3.6).toFixed(1) + " km/h";
        liveCells[2][i].textContent = ph ? tendText(runs[i].t[ph.kind]) : "—";
      });
      clockText.textContent = t.toFixed(1) + " s";
    }

    var clock = 0, raf = 0, prev = 0, visible = true, paused = reduce, rate = 1;
    function endTime() { return Math.max(runs[0].fr.length, runs[1].fr.length) / 30 + 0.8; }
    function tick(now) {
      raf = 0;
      if (paused || !visible) return;
      var dt = prev ? Math.min(0.1, (now - prev) / 1000) : 0;
      prev = now;
      clock += dt * rate;
      if (clock > endTime()) { clock = 0; camState = null; }
      frame(clock);
      raf = root.requestAnimationFrame(tick);
    }
    function play() { if (!raf && !paused && visible) { prev = 0; raf = root.requestAnimationFrame(tick); } }
    playBtn.addEventListener("click", function () { paused = !paused; playBtn.textContent = paused ? "播放" : "暫停"; play(); });
    speedBtn.addEventListener("click", function () { rate = rate === 1 ? 0.35 : 1; speedBtn.textContent = rate === 1 ? "慢動作" : "正常速度"; });

    setScene(scene);
    buildScenes();
    refresh();
    var node = el("figure", { class: "iso c3 tv th-cmp" }, [
      el("div", { class: "c3-head" }, [el("span", { class: "c3-fig", text: "兩車比較 · " + tp.name }), clockText]),
      sceneBox,
      heads,
      el("div", { class: "tv-stage" }, [svg]),
      el("div", { class: "cp-timeline" }, [playBtn, speedBtn]),
      live,
      table,
      el("p", { class: "th-cmp-note", text: "這是照原書的說法演示，不是計算：兩台車用同一條行車線與同樣的速度規則，只有原書寫到的傾向不同。轉向減少就讓車往彎外推、轉向增加就讓車尾往外甩，原書寫的條數越多偏得越多（4 條封頂），幅度是示意。原書沒寫的段落兩台車一樣。傾向在段落之間平順漸變，不穩定畫成入彎時車尾多滑一點。路面的底色：藍是入彎、金是彎中、綠是出彎。" })
    ]);
    if (root.IntersectionObserver) {
      new root.IntersectionObserver(function (es) { visible = es[0].isIntersecting; play(); }).observe(svg);
    } else play();
    document.addEventListener("visibilitychange", function () { visible = !document.hidden; play(); });
    return node;
  }

  root.RCTheoryCompare = { mount: mount, tally: tally, frames: frames };
})(typeof window !== "undefined" ? window : globalThis);
