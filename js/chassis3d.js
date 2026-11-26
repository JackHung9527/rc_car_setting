/*
 * 立體車架圖：MST RMX 4 GT 放在調車台上的等角圖，跟著目前的設定即時重畫。
 * 用 js/iso-kit.js（vendor/anatomy-kit 包成的一般 script）畫，所有零件都是自己畫的向量圖，
 * 位置照說明書量（見下方「車架座標」各行的頁碼），不使用 MST 的圖片與商標。
 *
 * RC3D.build(par, opt) → { svg, P, count }
 * RC3D.closeup(p, card, api) → 編輯頁上方的局部特寫（外掛的 closeup 掛點），鏡頭對準這張卡片的部位，可以轉視角
 *   par：產品資料檔 derive() 的結果，另外加 caster、fHex、rHex（見 paramsOf）。沒有的值用原廠值
 *   opt：{ P: 投影, changed: { 部位: true } 和原廠不同的部位（畫成橘色）, hot: 部位或部位的陣列（畫成紅色）,
 *          noBoard: true 不畫調車台 }
 *
 * 世界座標：x 往車頭、y 往車子左側、z 往上，單位 mm，原點在調車台檯面上、前後軸的中點。
 * 車架座標：方向相同，原點在兩軸中點的底盤板底面（說明書量測用的座標）；前後車高不同時整個車架
 *   繞 y 軸傾斜（原廠前 9／後 5 mm，車頭低約 0.9°）。函式 C(x, y, z) 把車架座標換成世界座標。
 * 輪胎固定在檯面上，車高改變時車架上下移動，擺臂、拉桿、避震、傳動軸都由兩端的位置重新連起來，
 * 所以外傾角、前束、後傾角、車高、輪距、軸距改了之後，圖上看到的是照這些數值算出來的幾何。
 *
 * 尺寸來源（說明書 A／B，2026-11-26 量）：封面 p.1 的側視與俯視圖以軸距 257 mm 當比例尺，
 * 用胎寬、大直齒外徑、齒心距核對；組裝圖不按比例，不拿來量。標「估」的是看不到、只能推算的值。
 */
(function (root) {
  "use strict";

  var KIT = root.ISOKIT;
  if (!KIT) return;
  var k = KIT.k, G = KIT.G;
  var dot = G.dot3, add = G.add3, sub = G.sub3, mul = G.mul3, unit = G.unit3, cross = G.cross3, len = G.len3, lerp = G.lerp3;
  var D2R = Math.PI / 180;

  // 原廠值（設定表 p.30、變更說明）與輪胎
  var BASE = {
    wheelbase: 257, fTrack: 182, rTrack: 168, fHeight: 9, rHeight: 5,
    fCamber: 10, rCamber: 2, fToe: 2.4, rToe: 1, caster: 7, fHex: 6, rHex: 4, motorMode: 1
  };
  var TIRE = { R: 31, fW: 26.5, rW: 29.5, rimR: 23.5, fOffset: 7, rOffset: 5 };   // PST-F／PST-R，直徑約 62（估）
  var XF = 128.5;                       // 前軸（原廠軸距的一半）
  // 馬達中心（說明書 p.27 的四種位置，車架座標 x、z；MODE 4 是 380 馬達，直徑較小）
  var MOTOR = { 1: [-75, 50, 18], 2: [-80, 65, 18], 3: [-102, 73, 18], 4: [-123, 61, 14] };
  var BOARD = { x: -215, y: -128, w: 430, d: 256, r: 10, h: 14 };

  // ---------- 向量 ----------
  function rotAxis(v, ax, a) {
    var c = Math.cos(a), s = Math.sin(a);
    return add(add(mul(v, c), mul(cross(ax, v), s)), mul(ax, dot(ax, v) * (1 - c)));
  }
  function rotZ(v, a) { return rotAxis(v, [0, 0, 1], a); }
  // u、v 兩個方向（v 會先扣掉 u 的分量），a = u × v
  function frame(o, u, v) { u = unit(u); v = unit(sub(v, mul(u, dot(v, u)))); return { o: o, u: u, v: v, a: cross(u, v) }; }
  function num(x, d) { return x == null || !isFinite(x) ? d : x; }
  function fmt(q) { return q[0].toFixed(1) + " " + q[1].toFixed(1); }
  function path(points, closed) { return "M" + points.map(fmt).join("L") + (closed ? "Z" : ""); }

  // ---------- 場景：每個零件一個 item，依 layer、再依離觀看者的深度排序 ----------
  function Scene(P) { this.P = P; this.V = G.viewOf(P); this.items = []; }
  Scene.prototype.put = function (at, svg, o) {
    o = o || {};
    this.items.push({ layer: o.layer == null ? 3 : o.layer, key: dot(at, this.V) + (o.bias || 0), svg: svg, part: o.part || "", at: at });
  };
  Scene.prototype.html = function (opt) {
    this.items.sort(function (a, b) { return a.layer - b.layer || a.key - b.key; });
    var changed = (opt && opt.changed) || {};
    var hot = opt && opt.hot;
    // 剖面（opt.cut）：x 在 x0～x1 之間、位置高過 z 的零件不畫（輪胎與調車台照畫），用來看被上板蓋住的擺臂座、搖臂
    var cut = opt && opt.cut;
    return this.items.filter(function (it) {
      if (!cut || it.layer < 2 || /wheel/.test(it.part)) return true;
      return !(it.at[0] >= cut[0] && it.at[0] <= cut[1] && it.at[2] > cut[2]);
    }).map(function (it) {
      if (!it.part) return it.svg;
      var isHot = Array.isArray(hot) ? hot.indexOf(it.part) >= 0 : hot === it.part;
      var cls = "c3-part" + (changed[it.part] ? " is-changed" : "") + (isHot ? " is-hot" : "");
      return '<g class="' + cls + '" data-part="' + it.part + '">' + it.svg + "</g>";
    }).join("");
  };

  var S = function (paths, o) { return k.solidSvg(paths, o); };
  var L = function (d, o) { return k.lineSvg(d, o); };
  var dots = function (pts, o) { return k.dotsSvg(pts, o); };

  // 任意方向、任意外形（可以是凹的）的薄板：ring 在 F.u、F.v 平面上，沿 F.a 從 s0 擠出到 s1。
  // 套件的 prismOf 只能畫凸多邊形，底盤板（前窄後寬）與階梯狀的上層板要用這個
  function slabAny(F, ring, s0, s1, P) {
    var V = G.viewOf(P), Lt = G.lightOf(P);
    var n = ring.length, area = 0, j;
    for (j = 0; j < n; j++) { var q0 = ring[j], q1 = ring[(j + 1) % n]; area += q0[0] * q1[1] - q1[0] * q0[1]; }
    if (area < 0) ring = ring.slice().reverse();
    function at(s, q) { return add(add(add(F.o, mul(F.a, s)), mul(F.u, q[0])), mul(F.v, q[1])); }
    var lo = ring.map(function (q) { return k.iso(at(s0, q), P); });
    var hi = ring.map(function (q) { return k.iso(at(s1, q), P); });
    var capUp = dot(F.a, V) > 0;
    var cap = capUp ? hi : lo, far = capUp ? lo : hi;
    var buckets = [[], [], [], [], []], vis = [], fill = [path(cap, true)];
    for (j = 0; j < n; j++) {
      var a = ring[j], b = ring[(j + 1) % n];
      var normal = unit(add(mul(F.u, b[1] - a[1]), mul(F.v, -(b[0] - a[0]))));
      vis[j] = dot(normal, V) > 1e-6;
      if (vis[j]) {
        var quad = path([lo[j], lo[(j + 1) % n], hi[(j + 1) % n], hi[j]], true);
        buckets[G.bandOf(dot(normal, Lt))].push(quad);
        fill.push(quad);
      }
    }
    var capN = capUp ? F.a : mul(F.a, -1);
    var top = path(cap, true);
    var outline = [], crease = [];
    for (j = 0; j < n; j++) {
      var j1 = (j + 1) % n, jp = (j - 1 + n) % n;
      outline.push(vis[j] ? path([far[j], far[j1]]) : path([cap[j], cap[j1]]));
      if (vis[j]) crease.push(path([cap[j], cap[j1]]));
      if (vis[j] !== vis[jp]) outline.push(path([lo[j], hi[j]]));
      else if (vis[j] && vis[jp]) crease.push(path([lo[j], hi[j]]));
    }
    return { fill: fill.join(""), outline: outline.join(""), crease: crease.join(""), top: G.bandOf(dot(capN, Lt)) === 4 ? top : "",
      shades: buckets.slice(0, 4).map(function (list, i) { return list.join("") + (G.bandOf(dot(capN, Lt)) === i ? top : ""); }) };
  }

  // 任意方向的圓角方塊：中心 c，u（長）、v（寬），厚度沿 u × v；half = [半長, 半寬, 半厚]
  function block(P, c, u, v, half, r) {
    var F = frame(c, u, v);
    var plan = k.roundedPlan({ x: -half[0], y: -half[1], w: half[0] * 2, d: half[1] * 2, r: Math.min(r || 0.8, half[0], half[1]) }, 3);
    return { F: F, paths: G.prismOf(F, plan, -half[2], half[2], P) };
  }
  // 兩點之間的圓桿（球頭桿、柱子、傳動軸）
  function rod(P, a, b, r, steps) {
    var d = sub(b, a);
    return G.disc(0, len(d), r, G.frameAlong(a, unit(d)), P, steps ? { steps: steps } : {});
  }
  function ball(P, c, r) { return G.sphereOf(c, r, P, { steps: 24 }); }

  // 任意軸向的彈簧，分成後半與前半，讓避震筒畫在兩者之間
  function coil(P, F, s0, s1, r, turns) {
    var V = G.viewOf(P);
    var n = Math.max(48, Math.round(turns * 32));
    var runs = { back: [], front: [] }, run = null, side = null;
    for (var i = 0; i <= n; i++) {
      var t = i / n, ang = t * turns * 2 * Math.PI;
      var radial = add(mul(F.u, Math.cos(ang)), mul(F.v, Math.sin(ang)));
      var q = k.iso(add(add(F.o, mul(F.a, s0 + (s1 - s0) * t)), mul(radial, r)), P);
      var isFront = dot(radial, V) >= 0;
      if (isFront !== side) {
        if (run && run.length > 1) runs[side ? "front" : "back"].push(run);
        run = run ? [run[run.length - 1]] : [];
        side = isFront;
      }
      run.push(q);
    }
    if (run && run.length > 1) runs[side ? "front" : "back"].push(run);
    return { back: runs.back.map(function (r2) { return path(r2); }).join(""), front: runs.front.map(function (r2) { return path(r2); }).join("") };
  }

  // 輪胎與輪框：F.a 指向車外，s 從 -W/2（內側）到 +W/2（外側）
  function wheel(P, F, R, W, rimR) {
    var h = W / 2, V = G.viewOf(P);
    var tire = G.solidOf([[-h, rimR + 1], [-h, R - 3.5], [-h + 0.8, R - 1.4, 1], [-h + 2.6, R - 0.2, 1], [-h + 4, R], [h - 4, R], [h - 2.6, R - 0.2, 1], [h - 0.8, R - 1.4, 1], [h, R - 3.5], [h, rimR + 1]], F, P, { rows: 3 });
    // 胎面的溝：甩尾胎是硬胎，表面有幾道圓周溝
    var grooves = [-h + 6, -h + 11, h - 11, h - 6].map(function (s) { return G.arcOf(F, s, R, P, { trim: 0.5 }); }).join("");
    var out = S(tire, { tone: "hi", inner: L(grooves, { tone: "lo" }) });
    var outer = dot(F.a, V) > 0;
    var face = outer ? h : -h, sg = outer ? 1 : -1;
    // 輪框：唇、輪框面、十輻、中心六角
    out += S(G.disc(face - sg * 1.4, face - sg * 6, rimR - 1.5, F, P), { tone: "lo" });
    var spokes = G.spokesOf(F, face - sg * 1.45, 6.6, rimR - 0.8, 5, P, { phase: 0.1 }) + G.spokesOf(F, face - sg * 1.45, 6.6, rimR - 0.8, 5, P, { phase: 0.1 + Math.PI / 5 * 0.36 });
    var spokesB = G.spokesOf(F, face - sg * 1.45, 6.6, rimR - 0.8, 5, P, { phase: 0.1 + Math.PI / 5 }) + G.spokesOf(F, face - sg * 1.45, 6.6, rimR - 0.8, 5, P, { phase: 0.1 + Math.PI / 5 * 1.36 });
    out += L(spokes + spokesB, { tone: "mid" });
    // 輪框唇畫在輻條之後，輻條的外端收在唇的下面
    out += S(G.ringBand(face - sg * 0.2, face - sg * 1.4, rimR - 1.8, rimR + 0.8, F, P), { tone: "hi" });
    out += L(G.circleOf(F, face - sg * 1.45, 6.6, P), { tone: "mid" });
    out += S(G.disc(face - sg * 1.45, face + sg * 0.5, 5.4, F, P, { steps: 6 }), { tone: "hi" });
    out += dots(G.dotsOf(F, face - sg * 1.45, rimR - 4.2, 10, P, { all: true, phase: 0.1 }), { size: 0.35, tone: "lo" });
    out += dots([k.iso(G.pointOf(F, face + sg * 0.5, 0, 0), P)], { size: 0.8, tone: "hi" });
    return out;
  }

  // ---------- 投影 ----------
  function projection(width, height) {
    var B = BOARD;
    var pts = k.boxCorners(B, -B.h - 6, 0).concat([[170, 60, 85], [-170, -60, 85], [-170, 60, 85]]);
    return k.fitProjection(pts, width, height, { pad: 8, azimuth: 52, elevation: 32 });
  }

  /* ======================================================================
   * 主程式
   * ==================================================================== */
  function build(par, opt) {
    par = par || {};
    opt = opt || {};
    var P = opt.P || projection(640, 400);
    var sc = new Scene(P);
    var V = sc.V;

    var WB = num(par.wheelbase, BASE.wheelbase);
    var xf = XF, xr = XF - WB;
    var hf = num(par.fHeight, BASE.fHeight), hr = num(par.rHeight, BASE.rHeight);
    var R = TIRE.R;
    var steer = num(par.steer, 0) * D2R;

    // 車架座標 → 世界座標：以兩軸中點為原點，依前後車高傾斜
    var pitch = Math.atan2(hf - hr, BASE.wheelbase);
    var CU = [Math.cos(pitch), 0, Math.sin(pitch)], CV = [0, 1, 0], CA = cross(CU, CV);
    var CO = [0, 0, hr + (hf - hr) * (0 - (XF - BASE.wheelbase)) / BASE.wheelbase];
    function C(x, y, z) { return add(add(add(CO, mul(CU, x)), mul(CV, y)), mul(CA, z)); }
    var CHF = { o: CO, u: CU, v: CV, a: CA };
    function chFrame(x, y, z) { return { o: C(x, y, z), u: CU, v: CV, a: CA }; }
    // 車架座標裡的方塊
    function chBox(c, half, o) {
      o = o || {};
      var b = block(P, C(c[0], c[1], c[2]), o.u || CU, o.v || CV, half, o.r);
      return b;
    }
    function putBox(c, half, part, tone, o) {
      o = o || {};
      var b = chBox(c, half, o);
      sc.put(C(c[0], c[1], c[2] + (o.keyZ || 0)), S(b.paths, { tone: tone || "mid", lit: o.lit, inner: o.inner ? o.inner(b) : "" }) + (o.extra ? o.extra(b) : ""), { part: part, bias: o.bias, layer: o.layer });
      return b;
    }
    // 車架上的一條線（車架傾斜，不能用套件的 lineOnTop）
    function chLine(points, z) { return path(points.map(function (q) { return k.iso(C(q[0], q[1], z), P); })); }
    function chLoop(points, z) { return path(points.map(function (q) { return k.iso(C(q[0], q[1], z), P); }), true); }
    function chSlot(x0, x1, y, w, z) { return chLoop(k.roundedPlan({ x: x0, y: y - w / 2, w: x1 - x0, d: w, r: w / 2 }, 4), z); }
    function chDots(points, z, size) { return dots(points.map(function (q) { return k.iso(C(q[0], q[1], z), P); }), { size: size || 0.45, tone: "mid" }); }
    function post(x, y, z0, z1, r, part, tone) {
      var a = C(x, y, z0), b = C(x, y, z1);
      sc.put(lerp(a, b, 0.5), S(rod(P, a, b, r || 2.4, 16), { tone: tone || "mid" }), { part: part });
    }
    // 沒有經過 derive() 的欄位直接讀原始值（paramsOf 放在 par.raw）
    var raw = par.raw || {};
    function rawNum(id, d) { var x = parseFloat(String(raw[id] == null ? "" : raw[id]).replace(/^[#+]/, "")); return isFinite(x) ? x : d; }
    function clampN(x, a, b) { return Math.max(a, Math.min(b, x)); }
    // 墊片：沿 axis 從 c 疊 t mm（0 就不畫），每 1 mm 畫一道接縫
    function washers(c, axis, t, r, part, bias) {
      if (!(t > 0.05)) return;
      var F = G.frameAlong(c, unit(axis)), seams = "";
      for (var w = 1; w < t - 0.05; w += 1) seams += G.arcOf(F, w, r, P);
      sc.put(add(c, mul(unit(axis), t / 2)), S(G.disc(0, t, r, F, P), { tone: "lo", inner: seams ? L(seams, { tone: "faint" }) : "" }), { part: part, bias: bias || 2.5 });
    }
    // 可調拉桿：中間是六角套筒，兩端露出 exposed mm 的牙，露出越多套筒越短（拉桿長度不變時）
    function turnbuckle(a, b, exposed, r, part, bias) {
      var d = sub(b, a), Lq = len(d), u = unit(d);
      var e = clampN(exposed, 1, Lq / 2 - 2.5);
      var s0 = add(a, mul(u, e)), s1 = sub(b, mul(u, e));
      var svg = S(rod(P, a, b, r * 0.62, 10), { tone: "mid" });
      svg += S(G.disc(0, len(sub(s1, s0)), r + 1, G.frameAlong(s0, u), P, { steps: 6 }), { tone: "hi" });
      svg += S(ball(P, a, r + 1.1), { tone: "mid" }) + S(ball(P, b, r + 1.1), { tone: "mid" });
      sc.put(lerp(a, b, 0.5), svg, { part: part, bias: bias || 1.5 });
    }

    /* ---------------- 調車台（opt.noBoard 時不畫：網站的小圖示用，見 tools/make-icon.mjs） ---------------- */
    var B = BOARD;
    if (!opt.noBoard) {
      var bsvg = '<path class="iso-halo" d="' + k.haloOf(B, -B.h - 6, B.h, P) + '"/>';
    k.corners(B, 26).sort(function (a, b) { return k.depthOf([a[0], a[1], 0], P) - k.depthOf([b[0], b[1], 0], P); }).forEach(function (q) {
      bsvg += S(k.cylinder(q[0], q[1], 8, -B.h - 6, 2, P, 28), { tone: "lo" }) + S(k.cylinder(q[0], q[1], 6, -B.h - 4, 4, P, 28), { tone: "mid" });
      bsvg += L(k.knurl(q[0], q[1], 6, -B.h - 4, -B.h, 20, P), { tone: "lo" });
    });
    bsvg += S(k.slabOf(B, -B.h, B.h, P, 8, 1.2), { tone: "mid", inner: L(k.sideSeam(B, -B.h / 2, P, 8), { tone: "faint" }) });
    var IN = k.insetPlan(B, 12);
    bsvg += L(k.planOutline(IN, 0, P), { tone: "lo" });
    var grid = "";
    for (var gx = IN.x + 10; gx < IN.x + IN.w - 2; gx += 10) grid += k.lineOnTop([gx, IN.y], [gx, IN.y + IN.d], 0, P);
    for (var gy = IN.y + 10; gy < IN.y + IN.d - 2; gy += 10) grid += k.lineOnTop([IN.x, gy], [IN.x + IN.w, gy], 0, P);
    bsvg += L(grid, { tone: "faint" });
    bsvg += L(k.lineOnTop([IN.x, 0], [IN.x + IN.w, 0], 0, P) + k.lineOnTop([xf, IN.y], [xf, IN.y + IN.d], 0, P) + k.lineOnTop([xr, IN.y], [xr, IN.y + IN.d], 0, P), { tone: "lo" });
    k.corners(B, 6).forEach(function (q) { bsvg += L(k.ring(q[0], q[1], 2.2, 0, P, 16), { tone: "lo" }); });
    bsvg += dots(k.pointsAt(k.corners(B, 6).map(function (q) { return [q[0], q[1], 0]; }), P), { size: 0.5, tone: "mid" });
    // 近側（+y）的尺規，刻度每 5 mm
    var strip = { x: IN.x + 8, y: B.y + B.d - 10.5, w: IN.w - 16, d: 7, r: 1 };
    bsvg += S(k.slabOf(strip, 0, 0.6, P, 3), { tone: "lo", crease: "none" });
    var tk = k.topTicks(strip.x + 3, strip.x + strip.w - 3, 5, 5, strip.y + 0.7, 0.6, [1.8, 3.6], P);
    bsvg += L(tk.minor, { tone: "lo" }) + L(tk.major, { tone: "mid" });
    // 銘牌（前方右角）
    var plate = { x: B.x + B.w - 44, y: B.y + 4, w: 34, d: 7, r: 1 };
    bsvg += S(k.slabOf(plate, 0, 0.8, P, 3), { tone: "lo" }) + L(k.planOutline(k.insetPlan(plate, 1.2), 0.8, P), { tone: "faint" });
    bsvg += L(k.lineOnTop([plate.x + 3, plate.y + 2.5], [plate.x + 26, plate.y + 2.5], 0.8, P) + k.lineOnTop([plate.x + 3, plate.y + 4.5], [plate.x + 19, plate.y + 4.5], 0.8, P), { tone: "lo", free: true });
    sc.put([0, 0, -100], bsvg, { layer: 0 });
      sc.put([0, 0, -99], '<path class="iso-halo" d="' + k.haloOf({ x: xr - 50, y: -92, w: WB + 110, d: 184, r: 30 }, 0, 3, P) + '"/>', { layer: 0 });
    }

    /* ---------------- 底盤板（碳纖下底盤，p.3、p.14） ---------------- */
    var plateRing = [[-150, -52], [-34, -52], [-26, -34], [144, -34], [150, -28], [150, 28], [144, 34], [-26, 34], [-34, 52], [-150, 52], [-155, 47], [-155, -47]];
    var PT = 2.5;
    var plateDetail = L(chSlot(-10, 60, -20, 5, PT) + chSlot(-10, 60, 20, 5, PT) + chSlot(80, 96, 0, 8, PT) + chSlot(-140, -100, 36, 6, PT) + chSlot(-140, -100, -36, 6, PT), { tone: "lo" });
    // 人字形的減重孔（p.14）
    [24, 38, 52, 66].forEach(function (x) { plateDetail += L(chLoop([[x, -6], [x + 6, -12], [x + 9, -12], [x + 3, -6], [x + 3, 6], [x + 9, 12], [x + 6, 12], [x, 6]], PT), { tone: "lo" }); });
    plateDetail += chDots([[-150, -47], [-150, 47], [-36, -47], [-36, 47], [140, -28], [140, 28], [100, -28], [100, 28], [0, -28], [0, 28], [-60, -28], [-60, 28]], PT, 0.5);
    sc.put(C(0, 0, 0), S(slabAny(CHF, plateRing, 0, PT, P), { tone: "mid", inner: plateDetail }), { part: "chassis", layer: 2 });

    /* ---------------- 懸吊與輪胎 ---------------- */
    var fCam = num(par.fCamber, BASE.fCamber) * D2R, rCam = num(par.rCamber, BASE.rCamber) * D2R;
    var fToe = num(par.fToe, BASE.fToe) * D2R, rToe = num(par.rToe, BASE.rToe) * D2R;
    var caster = num(par.caster, BASE.caster) * D2R;
    var fTrack = num(par.fTrack, BASE.fTrack), rTrack = num(par.rTrack, BASE.rTrack);

    function corner(front, side) {
      var x = front ? xf : xr;
      var Wt = front ? TIRE.fW : TIRE.rW;
      var yc = side * (front ? fTrack / 2 - TIRE.fOffset : rTrack / 2 - TIRE.rOffset);
      var cam = front ? fCam : rCam;
      // 行進方向：前輪 Toe-out（往外）加上轉向角，內側輪多轉一點（阿克曼）；後輪 Toe-in（往內）
      var psi = front ? side * fToe + steer * (1 + 0.22 * side * (steer >= 0 ? 1 : -1)) : -side * rToe;
      var heading = rotZ([1, 0, 0], psi);
      var outward = rotZ([0, side, 0], psi);
      // 外傾：輪胎上緣往車內倒，輪軸往車外上翹
      var axle = unit(add(mul(outward, Math.cos(cam)), [0, 0, Math.sin(cam)]));
      var center = [x, yc, R * Math.cos(cam) + (Wt / 2 - 3) * Math.sin(cam)];
      var WF = { o: center, a: axle, u: unit(cross(heading, axle)), v: heading };
      WF.u = unit(cross(WF.v, WF.a));
      // 主銷：跟著外傾往內倒，前輪再加上後傾（上端往後）
      var kp = unit(rotAxis([0, 0, 1], heading, -side * cam));
      if (front) kp = unit(rotAxis(kp, [0, side, 0], -caster));
      var M = sub(center, mul(axle, Wt / 2 + 5));
      var lowBall = sub(M, mul(kp, 12.5)), upBall = add(M, mul(kp, 13.5));
      // 輪座的墊片（前：上、下球頭與轉向臂；後：上方的墊片），墊片越厚球頭離輪座越遠
      var tUp = front ? rawNum("fu_top_spacer", 0) : rawNum("ru_spacer", 0), tLow = front ? rawNum("fu_bottom_spacer", 0) : 0;
      // 後輪座上方的孔 A／B（孔 B 在孔 A 上方 4 mm，估）
      if (!front && /B/.test(raw.ru_hole || "")) upBall = add(upBall, mul(kp, 4));
      var upSeat = upBall, lowSeat = lowBall;
      upBall = add(upBall, mul(kp, tUp));
      lowBall = sub(lowBall, mul(kp, tLow));
      var arm = front ? "front-arm" : "rear-arm", mount = front ? "front-mount" : "rear-mount";
      var up = front ? "front-upright" : "rear-upright", wpart = front ? "front-wheel" : "rear-wheel";
      var far = side < 0;

      // 下擺臂：內側插銷在兩個擺臂座之間（前 X +103／+136，後 X −145／−112），外端是下球頭
      var pinX = front ? [103, 136] : [-145, -112];
      var inY = side * (front ? 23 : 26);
      var pA = C(pinX[0], inY, 7), pB = C(pinX[1], inY, 7);
      var mid = lerp(pA, pB, 0.5);
      var AF = frame(mid, sub(lowBall, mid), CU);
      function loc(q) { var d = sub(q, AF.o); return [dot(d, AF.u), dot(d, AF.v)]; }
      var la = loc(pA), lb = loc(pB), lt = loc(lowBall);
      var armRing = [[la[0], la[1] - 4], [lt[0] - 9, lt[1] - 5], [lt[0] + 2, lt[1] - 3], [lt[0] + 2, lt[1] + 3], [lt[0] - 9, lt[1] + 5], [lb[0], lb[1] + 4], [lb[0] - 3, lb[1]], [la[0] - 3, la[1]]];
      var armSvg = S(G.prismOf(AF, G.hullOf(armRing), -2.4, 2.4, P), { tone: "mid" });
      // 插銷兩端與避震孔
      armSvg += S(rod(P, sub(pA, mul(CU, 3)), add(pB, mul(CU, 3)), 1.3, 12), { tone: "lo" });
      sc.put(lerp(mid, lowBall, 0.45), armSvg, { part: arm, bias: -1 });
      // 下擺臂外端的拉桿頭露出長度（f_lower_arm_len／r_lower_arm_len）：外端多一截牙
      var lowExp = front ? rawNum("f_lower_arm_len", 13) : rawNum("r_lower_arm_len", 13);
      var stubDir = unit(sub(lowBall, mid)), stubLen = clampN(lowExp * 0.35, 1.5, 8);
      sc.put(sub(lowBall, mul(stubDir, stubLen / 2 + 2)), S(G.disc(-stubLen - 2, -2, 1.4, G.frameAlong(lowBall, stubDir), P, { steps: 10 }), { tone: "hi" }), { part: arm, bias: 1.2 });
      // 擺臂座（鋁製橫條，跨左右兩側；每個角落畫一次一半）
      pinX.forEach(function (px, pi) {
        // 擺臂座 F／R：前擺臂座 F 是 X +136、R 是 +103；後擺臂座 F 是 −112、R 是 −145
        var key = (front ? "fsm_" : "rsm_") + ((front ? pi === 1 : pi === 1) ? "f_" : "r_");
        var tSp = rawNum(key + "spacer", 0);
        var z0 = front ? 0 : 1;
        var c = [px, side * 15, 5.75 + z0 + tSp];
        var b = chBox(c, [15, 3.5, 3.25], { u: CV, v: CU, r: 1 });
        var topZ = 9 + z0 + tSp;
        var screws = dots([k.iso(C(px, side * 8, topZ), P), k.iso(C(px, side * 26, topZ), P)], { size: 0.5, tone: "mid" });
        // 軸套：刻度每 0.5 往外移 1 mm（刻度與軸套的對應見資料檔的說明，位移量是估計）；△／▽ 是擺臂座的方向，畫成頂面的三角記號
        var base = { fsm_f_: 4, fsm_r_: 4, rsm_f_: 12, rsm_r_: 13 }[key];
        var ins = C(px, side * (15 + clampN((rawNum(key + "pos", base) - base) * 2, -6, 6)), topZ + 0.1);
        var insF = { o: ins, a: CA, u: CU, v: CV };
        var mark = S(G.disc(0, 0.6, 2.3, insF, P), { tone: "lo" });
        var up = String(raw[key + "dir"] || (front ? "▽" : (key === "rsm_r_" ? "△" : "▽"))) === "△";
        var tri = [[0, side * 24], [0, side * 20], [0, side * 22]].map(function (q, i) { return C(px + (i === 2 ? (up ? 2.6 : -2.6) : 0) + (i < 2 ? (up ? -1.3 : 1.3) : 0), q[1], topZ + 0.05); });
        mark += L(path(tri.map(function (q) { return k.iso(q, P); }), true), { tone: "hi" });
        sc.put(C(px, side * 15, topZ), S(b.paths, { tone: "hi", crease: "lo" }) + screws + mark, { part: mount, bias: -2 });
        if (tSp > 0.05) {
          var wsb = chBox([px, side * 15, 2.5 + z0 + tSp / 2], [14, 3.2, tSp / 2], { u: CV, v: CU, r: 1 });
          sc.put(C(px, side * 15, 2.5 + z0), S(wsb.paths, { tone: "lo" }), { part: mount, bias: -2.5 });
        }
        if (!front) sc.put(C(px, side * 15, 2.5), S(chBox([px, side * 15, 3], [15, 3.5, 0.5], { u: CV, v: CU }).paths, { tone: "lo" }), { part: mount, bias: -3 });
      });

      // 輪座（前：一體式轉向節；後：輪座），沿主銷的長方塊，加上下兩個球頭
      var KF = frame(M, kp, heading);
      var kn = S(G.prismOf(KF, k.roundedPlan({ x: -15, y: -6.5, w: 30, d: 13, r: 3.5 }, 3), -4, 4, P), { tone: "hi" });
      sc.put(M, kn, { part: up, bias: 1 });
      sc.put(lowBall, S(ball(P, lowBall, 3.1), { tone: "hi" }), { part: arm, bias: 2 });
      sc.put(upBall, S(ball(P, upBall, 3.1), { tone: "hi" }), { part: up, bias: 2 });
      washers(upSeat, kp, tUp, 3.6, up, 2.2);
      washers(lowBall, kp, tLow, 3.6, up, 2.2);
      if (!front) {
        // 後輪座上方的兩個孔（目前用的那一個裝著球頭）
        var holeOther = /B/.test(raw.ru_hole || "") ? sub(upSeat, mul(kp, 4)) : add(upSeat, mul(kp, 4));
        sc.put(holeOther, dots([k.iso(add(holeOther, mul(heading, -4)), P)], { size: 0.9, tone: "lo" }), { part: up, bias: 3 });
      }
      // 六角輪座與輪軸（前 6 mm、後 4 mm，p.21、p.22）
      var hexT = front ? num(par.fHex, BASE.fHex) : num(par.rHex, BASE.rHex);
      var hexF = { o: center, a: axle, u: WF.u, v: WF.v };
      var face = -Wt / 2 + 1.2;
      sc.put(sub(center, mul(axle, Wt / 2 + 1)), S(G.disc(-Wt / 2 - 5, face - hexT, 3, hexF, P), { tone: "lo" }) + S(G.disc(face - hexT, face, 6, hexF, P, { steps: 6 }), { tone: "mid" }), { part: up });

      // 上擺臂：前是 2.6×25 的上擺臂（裝在後傾角座上，p.8），後是 M3×28 的上拉桿（p.15）；長度跟著外傾角變
      var upIn = front ? C(125, side * 22, 37) : C(-134, side * 30, 39);
      // 上擺臂與上拉桿的露出長度（前 f_upper_arm_gap、後 r_upper_link_gap）：露出越多，套筒越短
      var lk = par.links || {};
      turnbuckle(upIn, upBall, front ? 2 + num(lk.fUpper, 4) * 0.8 : 2 + num(lk.rUpper, 20) * 0.35, 1.6, arm, 1.5);

      // 轉向：轉向節後方的轉向臂接轉向拉桿（露出 15.6 mm，p.7）
      if (front) {
        var armTip = sub(sub(sub(M, mul(heading, 16)), mul(kp, 4)), mul(axle, 2));
        sc.put(lerp(M, armTip, 0.5), S(G.prismOf(frame(lerp(M, armTip, 0.5), sub(armTip, M), kp), k.roundedPlan({ x: -9, y: -3, w: 18, d: 6, r: 2.5 }, 3), -1.8, 1.8, P), { tone: "hi" }), { part: up, bias: 0.5 });
        // 轉向臂的兩個孔：孔 A 在外端、孔 B 往內 4 mm（估）；轉向臂下方的墊片（fu_steer_spacer）
        var holeA = armTip, holeB = add(armTip, mul(heading, 4));
        var useB = /B/.test(raw.fu_knuckle_hole || "");
        var armEnd = useB ? holeB : holeA, otherHole = useB ? holeA : holeB;
        sc.put(otherHole, dots([k.iso(sub(otherHole, mul(kp, 1.9)), P)], { size: 0.9, tone: "lo" }), { part: up, bias: 0.8 });
        var tSteer = rawNum("fu_steer_spacer", 0);
        washers(sub(armEnd, mul(kp, 1.8 + tSteer)), kp, tSteer, 3.2, up, 0.9);
        armEnd = sub(armEnd, mul(kp, 1.8 + tSteer + 1.2));
        // 轉向拉桿的內側球頭：連接架上的墊片（steer_connecter_spacer）把球頭墊高
        var tConn = rawNum("steer_connecter_spacer", 1);
        var rackSeat = C(112, side * 40, 18);
        washers(rackSeat, CA, tConn, 3.2, "steering", 1.1);
        var rack = add(rackSeat, mul(CA, tConn + 1.5));
        turnbuckle(rack, armEnd, 2 + num(lk.tie, 15.6) * 0.2, 1.5, "steering", 1);
      }

      // 避震：上端在避震塔，下端在下擺臂（前避震在前軸前方，後避震在後軸後方，p.1）
      // 後下擺臂的避震固定孔（外孔、中孔、內孔，估 0.82／0.74／0.66）
      var holeF = front ? 0.74 : ({ "外孔": 0.82, "中孔": 0.74, "內孔": 0.66 }[raw.r_arm_shock_hole] || 0.74);
      var lowMount = lerp(front ? pB : pA, lowBall, holeF);
      lowMount = add(add(lowMount, mul(CU, front ? 3 : -3)), [0, 0, 3]);
      if (!front) [0.82, 0.74, 0.66].forEach(function (hf) {
        if (Math.abs(hf - holeF) < 0.01) return;
        var hp = add(add(lerp(pA, lowBall, hf), mul(CU, -3)), [0, 0, 2.5]);
        sc.put(hp, dots([k.iso(hp, P)], { size: 0.9, tone: "lo" }), { part: arm, bias: 0.5 });
      });
      // 避震下球頭的墊片（f_damper_ball_spacer／r_damper_ball_spacer）
      var tDb = front ? num(par.fDamperBall, 0) : num(par.rDamperBall, 0);
      washers(lowMount, [0, 0, 1], tDb, 3.2, front ? "front-damper" : "rear-damper", 3.5);
      lowMount = add(lowMount, [0, 0, tDb]);
      var top = front ? C(143, side * 38, 40) : C(-150, side * 45, 48);
      var d = sub(top, lowMount), Ld = len(d);
      var DF = G.frameAlong(lowMount, unit(d));
      var shock = (front ? par.fd : par.rd) || {};
      var rate = shock.rate != null ? shock.rate : 5;
      // 彈簧：硬度決定圈數，長度照比例增減圈數，線徑畫成線的粗細，顏色照「彈簧顏色」（對不上的名稱用銀色）
      var turns = Math.max(4.5, 8 - (rate - 5) * 0.55) * clampN(num(shock.len, front ? 24 : 26) / (front ? 24 : 26), 0.6, 1.5);
      // 避震軸露出長度（rod_len）決定筒身從哪裡開始；上端可調長度（upper_end）加長頂蓋；下端 3 比 1 長 2 mm
      var rodExp = clampN(num(shock.rod, 12.5) * 1.2 + (String(shock.lower) === "3" ? 2 : 0), 8, Ld - 16);
      var capL = 4 + clampN(num(shock.upper, 0), 0, 3) * 1.4, capR = 8.5;
      var collar = Math.max(14, rodExp + 3 + (shock.retainer != null ? -(shock.retainer - (front ? 5 : 4.5)) : 0));
      var spring = coil(P, DF, 4.2, collar - 1.2, 8.2, turns);
      var COLORS = { green: "#5fbf6a", "silver green": "#a9cbb0", silver: "#c9ccd1", red: "#e8434f", blue: "#5d8fe8", yellow: "#e3c84a", gold: "#d9b45a", black: "#6b6e73", white: "#f2f2f2", orange: "#ff8a1f", purple: "#a77be0", pink: "#f08ab8" };
      var sCol = COLORS[String(shock.color || "").trim().toLowerCase()] || COLORS.silver;
      var sW = (1.1 * clampN(num(shock.wire, 1.5) / 1.5, 0.6, 1.6)).toFixed(2);
      var dsvg = L(spring.back, { tone: "lo" });
      dsvg += S(G.disc(0, rodExp, 1.5, DF, P, { steps: 16 }), { tone: "hi" });
      // 筒身的細環：油號越稠環越多（每 5 號一道、最多 8 道，示意）
      var oilN = clampN(Math.round(num(parseFloat(shock.oil), 10) / 5), 1, 8), rings = "";
      for (var oi = 1; oi <= oilN; oi++) rings += G.arcOf(DF, rodExp + (Ld - capL - rodExp) * oi / (oilN + 1), 6.6, P);
      dsvg += S(G.solidOf([[rodExp, 6.6], [Ld - capL, 6.6], [Ld - capL, capR], [Ld + 1, capR], [Ld + 2.4, capR - 2]], DF, P), { tone: "hi",
        inner: L(rings, { tone: "faint" }) });
      dsvg += L(G.ribsOf(DF, Ld - capL, Ld + 1, capR, 16, P, { least: 0.3 }), { tone: "lo" });
      // 頂蓋上的點：活塞的孔數，點的大小照孔徑（示意，實際在筒內）
      var ph = clampN(Math.round(num(parseFloat(shock.pistonHoles), 3)), 1, 8);
      dsvg += dots(G.dotsOf(DF, Ld + 2.4, 3.4, ph, P, { all: true }), { size: clampN(num(parseFloat(shock.pistonDia), 1) * 0.9, 0.4, 1.4), tone: "hi" });
      dsvg += S(G.ringBand(collar - 1.2, collar + 0.6, 6.6, 9.4, DF, P), { tone: "mid" });
      dsvg += S(G.ringBand(2.6, 4.2 + (String(shock.lower) === "3" ? 2 : 0), 1.5, 9, DF, P), { tone: "mid" });
      dsvg += '<g class="c3-spring" style="color:' + sCol + ';--c3-spring-w:' + sW + 'px">' + L(spring.front, { tone: "hi" }) + "</g>";
      dsvg += S(ball(P, lowMount, 2.7), { tone: "mid" }) + S(ball(P, top, 2.7), { tone: "mid" });
      sc.put(lerp(lowMount, top, 0.5), dsvg, { part: front ? "front-damper" : "rear-damper", bias: 4 });

      // 後輪的傳動軸（CVD，p.22）：齒輪箱側面到輪座
      if (!front) {
        var out0 = C(-128.5, side * 30, 25), out1 = sub(center, mul(axle, Wt / 2 + 4));
        var cvd = S(rod(P, out0, out1, 2.3, 16), { tone: "hi" }) + S(G.disc(0, 6, 4.2, G.frameAlong(out0, unit(sub(out1, out0))), P), { tone: "mid" });
        sc.put(lerp(out0, out1, 0.5), cvd, { part: "drive", bias: -0.5 });
      }

      // 輪胎：遠側的輪胎畫在底盤板之前
      sc.put(center, wheel(P, WF, R, Wt, TIRE.rimR), { part: wpart, bias: 6, layer: far ? 1 : 3 });
      return { center: center, axle: axle, Wt: Wt };
    }

    var wheels = {};
    [true, false].forEach(function (front) { [1, -1].forEach(function (side) { wheels[(front ? "f" : "r") + side] = corner(front, side); }); });

    /* ---------------- 外傾角規：靠在近側前輪的外側胎壁上，指針讀出目前的外傾角 ---------------- */
    (function () {
      var w = wheels.f1, cam = fCam;
      // 胎壁外側最低、最高兩點（在 x = 前軸的平面上）
      var inPlaneUp = unit(sub([0, 0, 1], mul(w.axle, w.axle[2])));
      var face = add(w.center, mul(w.axle, w.Wt / 2));
      var lowP = add(face, mul(inPlaneUp, -(R - 5))), highP = add(face, mul(inPlaneUp, R - 6));
      var gy = lowP[1] + 2.4;                  // 擋板厚度的一半，貼在胎壁外
      var pivot = [xf, gy, 4];
      var dir = [0, -Math.sin(cam), Math.cos(cam)];   // 擋板沿胎壁往上、往車內倒
      var bladeTop = add(pivot, mul(dir, 58));
      // 底座：放在檯面上的鋁塊
      var baseSvg = S(k.slabOf({ x: xf - 24, y: gy - 1, w: 48, d: 16, r: 2 }, 0, 4, P, 3, 0.6), { tone: "mid" });
      baseSvg += dots(k.pointsAt([[xf - 20, gy + 11, 4], [xf + 20, gy + 11, 4]], P), { size: 0.5, tone: "mid" });
      sc.put([xf, gy + 7, 2], baseSvg, { part: "front-arm", bias: 20 });
      // 擋板：沿胎壁傾斜的尺狀薄板（寬 10，才不會擋住輪框）
      var BF = frame(lerp(pivot, bladeTop, 0.5), dir, [1, 0, 0]);
      var blade = S(G.prismOf(BF, k.roundedPlan({ x: -29, y: -5, w: 58, d: 10, r: 2 }, 3), -1.2, 1.2, P), { tone: "hi" });
      // 刻度盤：擋板前方的扇形板（x = 前軸 + 18 的平面），以底部的軸心為圓心，-5°～20°，每 1° 一格、每 5° 長一點（0° 是垂直）
      var QF = { o: [xf + 18, gy, 4], u: [0, -1, 0], v: [0, 0, 1], a: [1, 0, 0] };
      function qp(r, deg) { var a = deg * D2R; return add(QF.o, add(mul(QF.u, r * Math.sin(a)), mul(QF.v, r * Math.cos(a)))); }
      var sector = [[0, 0]];
      for (var dg = -8; dg <= 24; dg += 2) { var q = qp(56, dg); sector.push([dot(sub(q, QF.o), QF.u), dot(sub(q, QF.o), QF.v)]); }
      var quad = S(G.prismOf(QF, sector, 0, 1.6, P), { tone: "mid" });
      var minor = "", major = "";
      for (var t = -5; t <= 20; t++) {
        var seg = path([k.iso(add(qp(t % 5 ? 50 : 46, t), [1.7, 0, 0]), P), k.iso(add(qp(54.5, t), [1.7, 0, 0]), P)]);
        if (t % 5) minor += seg; else major += seg;
      }
      var arcPts = [];
      for (var a2 = -7; a2 <= 23; a2 += 1) arcPts.push(k.iso(add(qp(54.5, a2), [1.7, 0, 0]), P));
      quad += L(path(arcPts), { tone: "lo" }) + L(minor, { tone: "lo" }) + L(major, { tone: "mid" });
      // 指針：從軸心沿擋板的角度
      var needle = path([k.iso(add(qp(-6, cam / D2R), [1.9, 0, 0]), P), k.iso(add(qp(52, cam / D2R), [1.9, 0, 0]), P)]);
      quad += k.lineSvg(needle, { tone: "hi", className: "c3-needle", free: true }) + S(G.disc(1.6, 3, 2.4, QF, P), { tone: "hi" });
      sc.put([xf, gy + 2, 30], blade, { part: "front-arm", bias: 30 });
      sc.put([xf + 18, gy, 30], quad, { part: "front-arm", bias: 31 });
    })();

    /* ---------------- 前段：保險桿、前上板、避震塔、轉向 ---------------- */
    // 前保險桿（p.26）
    putBox([165, 0, 8], [14, 39, 2.2], "chassis", "lo", { r: 10 });
    putBox([172, 0, 14], [7, 34, 4], "chassis", "mid", { r: 6, keyZ: 2 });
    // 車殼柱（前：保險桿座 X≈+160；後：後避震塔，估）
    [[160, 30, 6], [160, -30, 6], [-157, 30, 46], [-157, -30, 46]].forEach(function (q) {
      var a = C(q[0], q[1], q[2]), b = C(q[0], q[1], 84);
      var svg = S(rod(P, a, b, 2.1, 16), { tone: "mid" });
      svg += dots([66, 72, 78].map(function (z) { return k.iso(add(C(q[0], q[1], z), mul(V, 2.1)), P); }), { size: 0.5, tone: "lo" });
      sc.put(lerp(a, b, 0.5), svg, { part: "chassis" });
    });
    // 前上板（碳纖，X +75～+150，Z≈32～34，p.8）與柱子
    post(75, 18, PT, 32, 2.2, "chassis");
    post(75, -18, PT, 32, 2.2, "chassis");
    var fUp = [[75, -20], [140, -30], [150, -22], [150, 22], [140, 30], [75, 20]];
    sc.put(C(112, 0, 33), S(G.prismOf(chFrame(0, 0, 32), fUp, 0, 2.2, P), { tone: "mid", inner: L(chSlot(88, 118, 0, 6, 34.2), { tone: "lo" }) + chDots([[80, 15], [80, -15], [146, 18], [146, -18]], 34.2) }), { part: "front-arm", bias: -4 });
    // 後傾角座（上擺臂的內支點，三個位置）
    [1, -1].forEach(function (side) {
      putBox([125, side * 22, 37], [6, 5, 3], "front-arm", "hi", { r: 1.5, keyZ: -1 });
    });
    // 前避震塔（X 形，X≈+140，頂部 Z≈43）
    var tF = frame(C(140, 0, 9), CV, CA);
    var tower = S(G.prismOf(tF, [[-47, 26], [-42, 34], [42, 34], [47, 26], [20, 0], [-20, 0]], -1.6, 1.6, P), { tone: "mid",
      inner: L(path([[-34, 27], [-6, 6], [-6, 27]].map(function (q) { return k.iso(add(add(add(tF.o, mul(tF.u, q[0])), mul(tF.v, q[1])), mul(tF.a, 1.6)), P); }), true) +
        path([[34, 27], [6, 6], [6, 27]].map(function (q) { return k.iso(add(add(add(tF.o, mul(tF.u, q[0])), mul(tF.v, q[1])), mul(tF.a, 1.6)), P); }), true), { tone: "lo" }) });
    sc.put(C(140, 0, 26), tower, { part: "front-damper", bias: -6 });
    // 轉向：兩支鋁轉向柱（X +100、Y±18）、搖臂 A、中間的連接架與搖臂 B（p.7）
    [1, -1].forEach(function (side) {
      post(100, side * 18, PT, 32, 2.6, "steering", "hi");
      var a = C(100, side * 18, 18), b = C(112, side * 40, 18);
      sc.put(lerp(a, b, 0.5), S(G.prismOf(frame(lerp(a, b, 0.5), sub(b, a), CA), k.roundedPlan({ x: -len(sub(b, a)) / 2 - 3, y: -3.5, w: len(sub(b, a)) + 6, d: 7, r: 3.4 }, 4), -1.6, 1.6, P), { tone: "mid" }), { part: "steering", bias: 0.5 });
    });
    putBox([98.5, 0, 14], [5, 20, 1.6], "steering", "mid", { r: 2 });
    var armBend = C(79, 12, 15), armBp = C(100, 18, 15);
    sc.put(lerp(armBend, armBp, 0.5), S(G.prismOf(frame(lerp(armBend, armBp, 0.5), sub(armBp, armBend), CA), k.roundedPlan({ x: -len(sub(armBp, armBend)) / 2 - 3, y: -3, w: len(sub(armBp, armBend)) + 6, d: 6, r: 3 }, 4), -1.4, 1.4, P), { tone: "mid" }), { part: "steering" });
    // 搖臂 B 的孔 1～4（由轉軸往外），伺服拉桿的球頭裝在選的那一孔，其他孔畫成小點
    var holeN = clampN(num(par.armB, 3), 1, 4);
    var bHoles = [0.4, 0.6, 0.8, 1].map(function (t) { return lerp(armBp, armBend, t); });
    var armB = bHoles[holeN - 1];
    sc.put(armBend, dots(bHoles.filter(function (q, i) { return i !== holeN - 1; }).map(function (q) { return k.iso(add(q, mul(CA, 1.5)), P); }), { size: 0.8, tone: "lo" }), { part: "steering", bias: 0.6 });

    /* ---------------- 中段：伺服機、上層板、電子設備 ---------------- */
    // 伺服機側躺，出力軸沿 Y（X −14～+31、Z 23～41，p.19），擺臂朝下，伺服拉桿往前接搖臂 B
    putBox([8.5, 0, 32], [22.5, 9, 10], "servo", "mid", { u: CU, v: CA, r: 2 });
    [[-17, 1], [34, 1]].forEach(function (q) { putBox([q[0], 0, 34], [3, 9, 1.2], "servo", "lo", { u: CU, v: CA, r: 0.8 }); });
    // 伺服擺臂的球頭孔：外孔 21.5 mm、內孔 17.5 mm（從出力軸算）；緩衝座 25T 比 23T 粗一點
    var shaft = C(11, 10, 31), hornEnd = lerp(C(11, 10, 31), C(13, 12, 13), num(par.hornHole, 21.5) / 21.5);
    var saverR = /25/.test(raw.servo_saver_mount || "") ? 4.8 : 4.2;
    sc.put(lerp(shaft, hornEnd, 0.5), S(G.prismOf(frame(lerp(shaft, hornEnd, 0.5), sub(hornEnd, shaft), CU), k.roundedPlan({ x: -12, y: -3.4, w: 24, d: 6.8, r: 3.3 }, 4), -1.4, 1.4, P), { tone: "hi" }) +
      S(G.disc(-1.4, 1.6, saverR, G.frameAlong(shaft, CV), P), { tone: "hi" }), { part: "servo", bias: 2 });
    // 伺服拉桿（露出長度 servo_link_len；說明書沒有給，沒填時畫成 4 mm）
    turnbuckle(hornEnd, armB, 2 + num(par.links && par.links.servo, 4) * 0.4, 1.4, "steering", 2);
    // 上層板 R／L：兩條直立、有階梯的碳纖板（Y±11.5，p.19、p.20、p.1）
    [1, -1].forEach(function (side) {
      var y = side * 11.5;
      var F = frame(C(0, y, 0), CU, CA);
      var deck = [[-60, 35], [-23, 35], [-23, 41], [68, 41], [100, 32], [100, 40], [68, 49], [-23, 49], [-23, 43], [-60, 43]];
      var slots = path(k.roundedPlan({ x: -10, y: 43.5, w: 60, d: 3, r: 1.5 }, 3).map(function (q) { return k.iso(add(add(add(F.o, mul(F.u, q[0])), mul(F.v, q[1])), mul(F.a, 1.45 * (side > 0 ? -1 : 1))), P); }), true);
      sc.put(C(20, y, 42), S(slabAny(F, deck, -1.45, 1.45, P), { tone: "mid", inner: side > 0 ? L(slots, { tone: "lo" }) : "" }), { part: "chassis", bias: side > 0 ? 3 : -3 });
    });
    // 連接板（齒輪箱頂，X −95～−26，Z≈32）與柱子
    post(-33, 14, PT, 32, 2.2, "chassis");
    post(-33, -14, PT, 32, 2.2, "chassis");
    sc.put(C(-60, 0, 33), S(G.prismOf(chFrame(0, 0, 32), k.roundedPlan({ x: -95, y: -20, w: 69, d: 40, r: 5 }, 4), 0, 2.4, P), { tone: "mid", inner: chDots([[-30, 16], [-30, -16], [-90, 16], [-90, -16]], 34.4) + L(chSlot(-80, -45, 0, 7, 34.4), { tone: "lo" }) }), { part: "chassis", bias: -2 });
    // 接收機與陀螺儀（p.28）
    putBox([-13, 22.5, PT + 5.5], [7, 4.5, 5.5], "esc", "mid", { r: 1.5 });
    putBox([-15, -20.5, PT + 5.25], [11, 8.5, 5.25], "esc", "mid", { r: 2, inner: function () { return L(chLine([[-24, -20.5], [-6, -20.5]], PT + 10.5), { tone: "lo", free: true }); } });

    /* ---------------- 電池（橫放，X −86～−40，p.6） ---------------- */
    var batH = par.batteryThin === false ? 26 : 19;
    putBox([-63, 0, PT + batH / 2], [23, 48, batH / 2], "battery", "hi", { r: 3, lit: false,
      inner: function () {
        var z = PT + batH;
        return L(chLine([[-75, -30], [-75, 30]], z) + chLine([[-69, -30], [-69, 18]], z) + chLine([[-63, -30], [-63, 24]], z), { tone: "lo", free: true }) +
          L(chLoop(k.roundedPlan({ x: -82, y: -40, w: 38, d: 80, r: 2 }, 3), z), { tone: "faint" });
      } });
    [[-38, 52], [-38, -52], [-92, 52], [-92, -52]].forEach(function (q) { post(q[0], q[1], PT, PT + batH + 3, 2.1, "battery", "hi"); });
    // 電池擋片（橫跨電池上方，不鎖死）
    putBox([-63, 0, PT + batH + 1], [3.5, 50, 0.9], "battery", "mid", { r: 1 });

    /* ---------------- 後段：齒輪箱、馬達、ESC ---------------- */
    // 齒輪箱外殼（X −140～−100、Y±30、Z 0～60，估）與差速器軸承座
    putBox([-120, 0, PT + 28.5], [20, 30, 28.5], "diff", "mid", { u: CU, v: CV, r: 7, keyZ: -10 });
    // 差速器側蓋：齒輪差速是平的蓋，LSD 有放射紋，滾珠差速有一圈鋼珠；差速油越稠，蓋上的同心圈越多（示意）
    var dType = String(raw.diff_type || "Gear diff.");
    var dOil = rawNum("diff_oil", 3000), oilC = clampN(Math.round(Math.log(Math.max(500, dOil) / 500) / Math.log(2)), 1, 6);
    [1, -1].forEach(function (side) {
      var c = C(-128.5, side * 30, 25), F = { o: c, a: mul(CV, side), u: CU, v: CA };
      var cap = S(G.disc(0, 2.2, 9, F, P), { tone: "hi" });
      if (side > 0) {
        var circ = "";
        for (var ci = 0; ci < oilC; ci++) circ += G.circleOf(F, 2.2, 2.5 + ci * 1, P);
        cap += L(circ, { tone: "lo" });
        if (/LSD/.test(dType)) cap += L(G.spokesOf(F, 2.2, 6.5, 8.6, 12, P), { tone: "lo" });
        if (/Ball/.test(dType)) cap += dots(G.dotsOf(F, 2.2, 7.4, 10, P, { all: true }), { size: 0.9, tone: "hi" });
      }
      sc.put(add(c, mul(CV, side * 1)), cap, { part: "diff", bias: 1 });
    });
    // 後避震塔 L／R（X≈−150）與往前接到連接板的長拉桿（p.16）
    [1, -1].forEach(function (side) {
      var F = frame(C(-150, side * 36, 24), CV, CA);
      sc.put(C(-150, side * 36, 38), S(G.prismOf(F, [[-18, 0], [18, 0], [20, 26], [-14, 28]].map(function (q) { return [q[0] * side, q[1]]; }), -1.6, 1.6, P), { tone: "mid" }), { part: "rear-damper", bias: -4 });
      var a = C(-150, side * 22, 48), b = C(-34, side * 18, 34);
      sc.put(lerp(a, b, 0.5), S(rod(P, a, b, 1.5), { tone: "hi" }) + S(ball(P, a, 2.4), { tone: "mid" }) + S(ball(P, b, 2.4), { tone: "mid" }), { part: "chassis", bias: 2 });
    });
    // 馬達座（左側的直立鋁板，X −130～−68）
    var mm = MOTOR[num(par.motorMode, BASE.motorMode)] || MOTOR[1];
    var plateF = frame(C(0, 25, 0), CU, CA);
    // 外形：包住大直齒軸與目前的馬達位置（估）
    var mp = G.hullOf([[-122, 30], [-80, 30], [-101, 46.5 + 15], [-101 - 15, 46.5], [mm[0] - 14, mm[1] - 14], [mm[0] + 14, mm[1] - 14], [mm[0] + 14, mm[1] + 12], [mm[0] - 14, mm[1] + 12]]);
    var mpSvg = S(G.prismOf(plateF, mp, -1.5, 1.5, P), { tone: "mid", inner: dots([[-75, 50], [-80, 65], [-102, 73], [-123, 61]].filter(function (q) { return Math.abs(q[0] - mm[0]) + Math.abs(q[1] - mm[1]) > 1; }).map(function (q) { return k.iso(C(q[0], 26.6, q[1]), P); }), { size: 0.7, tone: "lo" }) });
    sc.put(C(-96, 26.6, 40), mpSvg, { part: "motor", bias: 6 });
    // 馬達（橫置，罐身 Y +21～−36，直徑 36）
    var mr = mm[2];
    var MF = { o: C(mm[0], 23, mm[1]), a: mul(CV, -1), u: CU, v: CA };
    MF.v = cross(MF.a, MF.u);
    var motor = S(G.solidOf([[0, mr - 3], [2.5, mr - 0.5], [3, mr], [44, mr], [45, mr - 1.5], [52, mr - 2], [55, mr - 6], [57, 5]], MF, P), { tone: "hi",
      inner: L(G.arcOf(MF, 3, mr, P) + G.arcOf(MF, 44, mr, P), { tone: "lo" }) });
    motor += L(G.ribsOf(MF, 46, 52, mr - 2, 18, P, { least: 0.25 }), { tone: "lo" });
    sc.put(C(mm[0], -6, mm[1]), motor, { part: "motor", bias: -4 });
    // 馬達齒、大直齒 80T（外徑 43.4，中心 X −101、Z 46.5，Y≈+33，p.11）
    var pin = { o: C(mm[0], 27, mm[1]), a: CV, u: CU, v: CA };
    // 馬達齒與大直齒的大小照齒數（22T 外徑約 10、80T 約 43.4，同一個模數）
    var pinR = 0.227 * num(par.pinion, 22), spurR = 0.271 * num(par.spur, 80);
    sc.put(C(mm[0], 31, mm[1]), S(G.disc(0, 7, 1.6, pin, P), { tone: "hi" }) + S(G.disc(3, 7, pinR, pin, P, { steps: 20 }), { tone: "hi" }), { part: "motor", bias: 8 });
    var spF = { o: C(-101, 30, 46.5), a: CV, u: CU, v: CA };
    var spur = S(G.disc(0, 2.4, spurR, spF, P), { tone: "hi", inner: L(G.circleOf(spF, 2.4, spurR - 2.1, P) + G.circleOf(spF, 2.4, 8, P), { tone: "lo" }) });
    spur += L(G.spokesOf(spF, 2.4, spurR - 2.1, spurR - 0.1, Math.round(num(par.spur, 80)), P), { tone: "faint" });
    spur += S(G.disc(2.4, 5.4, 6, spF, P, { steps: 6 }), { tone: "mid" });
    [0, 1, 2, 3, 4].forEach(function (i) {
      var a = i / 5 * 2 * Math.PI + 0.3;
      spur += L(G.circleOf({ o: add(spF.o, add(mul(CU, 13.5 * Math.cos(a)), mul(CA, 13.5 * Math.sin(a)))), a: CV, u: CU, v: CA }, 2.4, 3.6, P), { tone: "lo" });
    });
    sc.put(C(-101, 33, 46.5), spur, { part: "drive", bias: 10 });
    // 齒輪箱模式：4 齒輪多一顆惰輪（在大直齒與差速器之間，齒輪箱側面看得到它的軸蓋，位置是估計）
    if (!/3/.test(String(par.gearMode || ""))) {
      var idF = { o: C(-118, 31, 30), a: CV, u: CU, v: CA };
      sc.put(C(-118, 32, 30), S(G.disc(0, 2, 7.5, idF, P), { tone: "mid", inner: L(G.circleOf(idF, 2, 3, P), { tone: "lo" }) }), { part: "drive", bias: 9 });
    }
    // ESC：裝在後齒箱固定座上時往後下斜 28°（p.12、p.27）；裝在底板時位置說明書沒畫（估）
    var escUp = par.escHigh !== false;
    var eu = escUp ? rotAxis(CU, CV, 28 * D2R) : CU;
    var ec = escUp ? C(-157.5, 0, 42) : C(48, 0, PT + 9);
    var esc = block(P, ec, eu, CV, [12.5, 17, 7], 2);
    var fanF = { o: add(ec, mul(esc.F.a, -7)), a: mul(esc.F.a, -1), u: esc.F.u, v: esc.F.v };
    if (dot(esc.F.a, [0, 0, 1]) > 0) fanF = { o: add(ec, mul(esc.F.a, 7)), a: esc.F.a, u: esc.F.u, v: esc.F.v };
    var escSvg = S(esc.paths, { tone: "mid" });
    escSvg += S(G.ringBand(0, 1.2, 7, 9.5, fanF, P), { tone: "hi" }) + L(G.spokesOf(fanF, 1.2, 2.6, 7, 7, P, { sweep: 0.5 }), { tone: "lo" }) + S(G.disc(0, 1.6, 2.6, fanF, P), { tone: "hi" });
    sc.put(ec, escSvg, { part: "esc", bias: escUp ? 4 : 1 });
    // 電容（ESC 旁邊兩顆）
    [1, -1].forEach(function (s2) {
      var c = add(ec, add(mul(esc.F.v, s2 * 20), mul(esc.F.u, -4)));
      sc.put(c, S(G.disc(-9, 9, 3.4, { o: c, a: esc.F.u, u: esc.F.v, v: esc.F.a }, P), { tone: "hi" }), { part: "esc", bias: 3 });
    });

    return { svg: sc.html(opt), P: P, count: sc.items.length };
  }

  /* ======================================================================
   * 頁面上的圖（只在瀏覽器裡用）
   * ==================================================================== */

  // 部位 → 點了要開哪張卡片（卡片 id 見 data/chassis-mst-rmx4-gt.js 的 cards）
  var PART_CARD = {
    "front-wheel": "wheels", "rear-wheel": "wheels", "front-upright": "front_upright", "rear-upright": "rear_upright",
    "front-arm": "front_sus", "rear-arm": "rear_sus", "front-mount": "front_mount", "rear-mount": "rear_mount",
    "front-damper": "front_damper", "rear-damper": "rear_damper", steering: "steering", servo: "steering",
    battery: "power", esc: "power", drive: "drivetrain", motor: "drivetrain", diff: "rear_diff", chassis: "info"
  };
  var PART_NAMES = {
    "front-wheel": "輪胎與輪框", "rear-wheel": "輪胎與輪框", "front-upright": "前輪座", "rear-upright": "後輪座",
    "front-arm": "前懸吊", "rear-arm": "後懸吊", "front-mount": "前擺臂座", "rear-mount": "後擺臂座",
    "front-damper": "前避震", "rear-damper": "後避震", steering: "轉向", servo: "轉向",
    battery: "電池與電子", esc: "電池與電子", drive: "傳動與馬達", motor: "傳動與馬達", diff: "後差速器", chassis: "基本資料"
  };
  // 動畫時逐步改變的數值參數
  var EASED = ["wheelbase", "fHeight", "rHeight", "fCamber", "rCamber", "fToe", "rToe", "caster", "fTrack", "rTrack"];
  var last = {};   // 產品 id → 上次畫出來的參數；回到總覽頁時從這裡動到新的值

  function el(tag, props, kids) {
    var n = document.createElement(tag);
    Object.keys(props || {}).forEach(function (key) {
      if (key === "class") n.className = props[key];
      else if (key === "text") n.textContent = props[key];
      else n.setAttribute(key, props[key]);
    });
    (kids || []).forEach(function (kid) { if (kid) n.appendChild(kid); });
    return n;
  }

  function paramsOf(p, values) {
    var d = p.derive(values);
    var c = parseFloat(values.caster);
    d.caster = isFinite(c) ? c : null;
    d.fHex = parseFloat(values.f_hex);
    d.rHex = parseFloat(values.r_hex);
    d.raw = values;   // 沒有經過 derive() 的欄位（墊片、孔位、擺臂座、差速器型式）build() 直接讀
    return d;
  }

  function changedParts(p, api) {
    var out = {};
    (p.cards || []).forEach(function (card) {
      if (!api.changed(card)) return;
      Object.keys(PART_CARD).forEach(function (part) { if (PART_CARD[part] === card.id) out[part] = true; });
    });
    return out;
  }

  function mount(p, api) {
    var reduce = root.matchMedia && root.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var W = 640, H = 400;
    var P = projection(W, H);
    var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "iso-svg c3-svg");
    svg.setAttribute("viewBox", "0 0 " + W + " " + H);
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "MST RMX 4 GT 車架放在調車台上的立體圖，外傾角、前束、後傾角、車高、輪距、軸距、馬達與電池位置照目前的設定畫");
    var readout = el("span", { class: "c3-readout", "aria-live": "polite" });
    var hint = el("span", { class: "c3-hint", text: "點零件可以直接去調那一項" });
    var box = el("figure", { class: "iso c3" }, [
      el("div", { class: "c3-head" }, [el("span", { class: "c3-fig", text: "RMX 4 GT · 調車台" }), readout]),
      svg,
      el("div", { class: "c3-foot" }, [hint, el("span", { class: "c3-key", text: "橘色：和原廠不同" })])
    ]);

    var target = paramsOf(p, api.values());
    var from = last[p.id] || target;
    var cur = {};
    Object.keys(target).forEach(function (key) { cur[key] = target[key]; });
    EASED.forEach(function (key) { if (from[key] != null && target[key] != null) cur[key] = from[key]; });
    var changed = changedParts(p, api);
    var hot = null;

    function say() {
      var f = function (x, d) { return x == null ? "—" : (+x).toFixed(d); };
      readout.textContent = "外傾 " + f(target.fCamber, 1) + "°/" + f(target.rCamber, 1) + "° · 車高 " + f(target.fHeight, 1) + "/" + f(target.rHeight, 1) + " mm";
    }
    function draw() { svg.innerHTML = build(cur, { P: P, changed: changed, hot: hot }).svg; }
    var raf = 0, t0 = 0;
    function tick(now) {
      if (!t0) t0 = now;
      var a = 1 - Math.exp(-(now - t0) / 180), done = a > 0.995;
      EASED.forEach(function (key) {
        if (target[key] == null || from[key] == null) return;
        cur[key] = done ? target[key] : from[key] + (target[key] - from[key]) * a;
      });
      draw();
      raf = done ? 0 : root.requestAnimationFrame(tick);
    }
    function moved() {
      return EASED.some(function (key) { return from[key] != null && target[key] != null && Math.abs(from[key] - target[key]) > 0.01; });
    }
    function start() {
      if (raf) root.cancelAnimationFrame(raf);
      t0 = 0;
      if (reduce || !moved()) { EASED.forEach(function (key) { if (target[key] != null) cur[key] = target[key]; }); draw(); return; }
      draw();
      raf = root.requestAnimationFrame(tick);
    }

    svg.addEventListener("click", function (e) {
      var g = e.target.closest && e.target.closest("[data-part]");
      var card = g && PART_CARD[g.getAttribute("data-part")];
      if (card && (p.cards || []).some(function (c) { return c.id === card; })) api.open(card);
    });
    svg.addEventListener("pointerover", function (e) {
      var g = e.target.closest && e.target.closest("[data-part]");
      var part = g ? g.getAttribute("data-part") : null;
      if (part === hot) return;
      hot = part;
      hint.textContent = part ? "點一下開啟「" + (PART_NAMES[part] || part) + "」" : "點零件可以直接去調那一項";
      if (!raf) draw();
    });
    svg.addEventListener("pointerleave", function () {
      if (!hot) return;
      hot = null;
      hint.textContent = "點零件可以直接去調那一項";
      if (!raf) draw();
    });
    api.onChange(function () {
      from = {};
      EASED.forEach(function (key) { from[key] = cur[key]; });
      target = paramsOf(p, api.values());
      changed = changedParts(p, api);
      Object.keys(target).forEach(function (key) { if (EASED.indexOf(key) < 0) cur[key] = target[key]; });
      say();
      start();
      last[p.id] = target;
    });

    say();
    start();
    last[p.id] = target;
    var track = root.RCTrack ? root.RCTrack.mount(p, api) : null;
    var corner = root.RCCorner ? root.RCCorner.mount(p, api) : null;
    return el("div", { class: "c3-stack" }, [box, track, corner]);
  }

  /* ---------- 編輯頁的局部特寫：鏡頭對準這張卡片的部位，可以轉視角 ---------- */

  // 鏡頭要框住的範圍（世界座標 mm）：前軸、後軸、車身中段、整台車
  var FOCUS = {
    front: { x: 84, y: -138, w: 92, d: 276, z0: 0, z1: 78 },
    rear: { x: -176, y: -124, w: 92, d: 248, z0: 0, z1: 78 },
    mid: { x: -165, y: -62, w: 250, d: 124, z0: 0, z1: 82 },
    all: { x: -176, y: -126, w: 352, d: 252, z0: 0, z1: 90 },
    // 小零件（墊片、孔位、拉桿的牙）只有 1～3 mm，調它們時鏡頭拉近到那個部位（近側是車子左側 +y）
    fl: { x: 96, y: 34, w: 60, d: 92, z0: 0, z1: 62 },
    fr: { x: 96, y: -126, w: 60, d: 92, z0: 0, z1: 62 },     // 右前：近側（左）前輪有外傾角規擋住輪座，輪座的細節從右側看
    rr: { x: -158, y: -122, w: 60, d: 92, z0: 0, z1: 62 },
    steer: { x: 66, y: -14, w: 64, d: 72, z0: 0, z1: 44 },
    fmount: { x: 92, y: -32, w: 56, d: 64, z0: 0, z1: 20 },
    rmount: { x: -156, y: -32, w: 56, d: 64, z0: 0, z1: 22 },
    diff: { x: -150, y: 10, w: 50, d: 40, z0: 0, z1: 60 },
    gear: { x: -132, y: 16, w: 70, d: 30, z0: 10, z1: 82 },
    fshock: { x: 110, y: 18, w: 46, d: 56, z0: 0, z1: 54 },
    rshock: { x: -170, y: 18, w: 46, d: 64, z0: 0, z1: 62 }
  };
  // 方位角：0 從車頭看、90 從車子左側看、180 從車尾看、270 從右側看
  var CARD_VIEW = {
    steering: ["steer", 300, 55, [60, 170, 28]], wheels: ["all", 40, 30], front_upright: ["front", 28, 22], front_damper: ["front", 36, 24],
    front_sus: ["front", 28, 22], front_mount: ["fmount", 20, 62, [70, 190, 22]], links: ["all", 40, 50],
    power: ["mid", 60, 38], drivetrain: ["rear", 120, 34], rear_diff: ["rear", 150, 40],
    rear_damper: ["rear", 150, 24], rear_upright: ["rear", 152, 22], rear_sus: ["rear", 152, 22], rear_mount: ["rmount", 160, 62, [-190, -70, 22]],
    info: ["all", 40, 30], upgrades: ["all", 40, 30]
  };
  // 有些欄位換一個角度最看得清楚：外傾角從正前（後）方、前束從上方、後傾角與車高從側面
  var FIELD_VIEW = [
    [/^f_camber$/, "front", 0, 6], [/^r_camber$/, "rear", 180, 6],
    [/^f_toe$/, "front", 0, 82], [/^r_toe$/, "rear", 180, 82],
    [/^caster$/, "front", 90, 6], [/^f_ride_height$/, "all", 90, 6], [/^r_ride_height$/, "all", 90, 6],
    [/^(f|r)_arm_shim_/, "all", 90, 40],
    [/^(f_hub_spacer|f_hex|f_offset)$/, "front", 0, 10], [/^(r_hex|r_offset|ru_spacer)$/, "rear", 180, 10],
    [/^motor_mode$/, "rear", 110, 40], [/^(battery_type|esc_pos)$/, "mid", 70, 30],
    [/^(steer_armB_hole|servo_horn_hole|servo_link_len|servo_saver_mount|steer_connecter_spacer)$/, "steer", 300, 55, [60, 170, 28]], [/^tie_rod_len$/, "fr", 330, 50],
    [/^fu_/, "fr", 320, 32], [/^ru_/, "rr", 220, 32], [/^f_(upper_arm_gap|lower_arm_len)$/, "fr", 320, 36], [/^f_damper_ball_spacer$/, "fshock", 40, 26],
    [/^r_(upper_link_gap|lower_arm_len)$/, "rr", 220, 36], [/^r_(damper_ball_spacer|arm_shock_hole)$/, "rshock", 140, 30],
    [/^fsm_/, "fmount", 20, 62, [70, 190, 22]], [/^rsm_/, "rmount", 160, 62, [-190, -70, 22]], [/^diff_/, "diff", 130, 62], [/^(spur|pinion|gear_mode)$/, "gear", 80, 22],
    [/^fd_/, "fshock", 40, 20], [/^rd_/, "rshock", 140, 22]
  ];

  function closeup(p, card, api) {
    var W = 360, H = 200;
    var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "iso-svg c3-svg c3-close-svg");
    svg.setAttribute("viewBox", "0 0 " + W + " " + H);
    svg.setAttribute("role", "img");
    var cv = CARD_VIEW[card.id] || ["all", 40, 30];
    var cam = { focus: cv[0], az: cv[1], el: cv[2], cut: cv[3] || null }, home = { focus: cv[0], az: cv[1], el: cv[2], cut: cv[3] || null };
    var itemId = null;
    var hotParts = Object.keys(PART_CARD).filter(function (part) { return PART_CARD[part] === card.id; });
    if (card.id === "front_mount") hotParts = ["front-mount"];
    if (card.id === "rear_mount") hotParts = ["rear-mount"];
    var hover = null;

    var label = el("span", { class: "c3-close-label" });
    function btn(text, title, fn) {
      var b = el("button", { type: "button", class: "btn-small c3-close-btn", "aria-label": title, title: title, text: text });
      b.addEventListener("click", fn);
      return b;
    }
    var zoomBtn = btn("全車", "局部與全車切換", function () { cam.focus = cam.focus === "all" ? (home.focus === "all" ? "front" : home.focus) : "all"; sync(); });
    var node = el("figure", { class: "iso c3 c3-close" }, [
      el("div", { class: "c3-close-view" }, [svg, el("div", { class: "c3-close-top" }, [label, zoomBtn])]),
      el("div", { class: "c3-close-bar" }, [
        btn("⟲", "往左轉 45°", function () { cam.az = (cam.az + 45) % 360; sync(); }),
        btn("⟳", "往右轉 45°", function () { cam.az = (cam.az + 315) % 360; sync(); }),
        el("span", { class: "c3-close-hint", text: "左右滑動可以轉" }),
        btn("▲", "從高一點看", function () { cam.el = Math.min(85, cam.el + 15); sync(); }),
        btn("▼", "從低一點看", function () { cam.el = Math.max(4, cam.el - 15); sync(); }),
        btn("重設", "回到這一項預設的角度", function () { cam.focus = home.focus; cam.az = home.az; cam.el = home.el; cam.cut = home.cut || null; sync(); })
      ])
    ]);

    var queued = 0;
    function draw() {
      queued = 0;
      var P = k.fitProjection(k.boxCorners(FOCUS[cam.focus], FOCUS[cam.focus].z0, FOCUS[cam.focus].z1), W, H, { pad: 6, azimuth: cam.az, elevation: cam.el });
      var hot = hover ? [hover] : hotParts;
      svg.innerHTML = build(paramsOf(p, api.values()), { P: P, changed: changedParts(p, api), hot: hot, cut: cam.focus === "all" ? null : cam.cut }).svg;
      zoomBtn.textContent = cam.focus === "all" ? "局部" : "全車";
      say();
    }
    function sync() { if (!queued) queued = root.requestAnimationFrame(draw); }
    function say() {
      var it = itemId && itemOf(itemId);
      var vals = api.values();
      label.textContent = it ? it.name + " " + api.pretty(it, vals[it.id]) : card.name;
    }
    function itemOf(id) {
      var hit = null;
      (p.groups || []).forEach(function (g) { g.items.forEach(function (it) { if (it.id === id) hit = it; }); });
      return hit;
    }

    // 換到另一個欄位時，鏡頭換成那個欄位最看得清楚的角度（沒有指定的欄位維持目前的角度）
    node.rcFocus = function (it) {
      var id = it && it.id;
      if (id === itemId) return;
      itemId = id;
      var fv = null;
      FIELD_VIEW.forEach(function (f) { if (!fv && id && f[0].test(id)) fv = f; });
      if (fv) { cam.focus = fv[1]; cam.az = fv[2]; cam.el = fv[3]; cam.cut = fv[4] || null; home = { focus: fv[1], az: fv[2], el: fv[3], cut: cam.cut }; }
      else cam.cut = null;
      draw();
    };

    // 左右滑動轉方位角；上下滑動留給頁面捲動
    var drag = null;
    svg.addEventListener("pointerdown", function (e) { drag = { x: e.clientX, az: cam.az, moved: false, id: e.pointerId }; });
    svg.addEventListener("pointermove", function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      var dx = e.clientX - drag.x;
      if (Math.abs(dx) > 6) drag.moved = true;
      if (!drag.moved) return;
      cam.az = ((drag.az - dx * 0.6) % 360 + 360) % 360;
      sync();
    });
    ["pointerup", "pointercancel", "pointerleave"].forEach(function (type) {
      svg.addEventListener(type, function () { if (drag) setTimeout(function () { drag = null; }, 0); });
    });
    // 點零件：換到那個零件的卡片（這張卡片自己的零件就不動）
    svg.addEventListener("click", function (e) {
      if (drag && drag.moved) return;
      var g = e.target.closest && e.target.closest("[data-part]");
      var to = g && PART_CARD[g.getAttribute("data-part")];
      if (to && to !== card.id && (p.cards || []).some(function (c) { return c.id === to; })) api.open(to);
    });
    svg.addEventListener("pointerover", function (e) {
      if (drag && drag.moved) return;
      var g = e.target.closest && e.target.closest("[data-part]");
      var part = g ? g.getAttribute("data-part") : null;
      if (part === hover || (part && PART_CARD[part] === card.id)) return;
      hover = part;
      sync();
    });
    svg.addEventListener("pointerleave", function () { if (hover) { hover = null; sync(); } });

    api.onChange(sync);
    svg.setAttribute("aria-label", "MST RMX 4 GT 的立體圖，鏡頭對準「" + card.name + "」，照目前的設定畫");
    draw();
    return node;
  }

  /* ---------- 總覽頁「俯視」模式的車圖：從正上方偏一點看（車頭朝上），不畫調車台 ---------- */

  function topview(p, api) {
    var W = 180, H = 330;
    var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "iso-svg c3-svg c3-top-svg");
    svg.setAttribute("viewBox", "0 0 " + W + " " + H);
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "MST RMX 4 GT 車架的俯視立體圖，照目前的設定畫；點零件開啟對應的卡片");
    var P = k.fitProjection(k.boxCorners(FOCUS.all, FOCUS.all.z0, FOCUS.all.z1), W, H, { pad: 2, azimuth: 180, elevation: 72 });
    var hover = null;
    function draw() {
      svg.innerHTML = build(paramsOf(p, api.values()), { P: P, changed: changedParts(p, api), hot: hover, noBoard: true }).svg;
    }
    svg.addEventListener("click", function (e) {
      var g = e.target.closest && e.target.closest("[data-part]");
      var card = g && PART_CARD[g.getAttribute("data-part")];
      if (card && (p.cards || []).some(function (c) { return c.id === card; })) api.open(card);
    });
    svg.addEventListener("pointerover", function (e) {
      var g = e.target.closest && e.target.closest("[data-part]");
      var part = g ? g.getAttribute("data-part") : null;
      if (part !== hover) { hover = part; draw(); }
    });
    svg.addEventListener("pointerleave", function () { if (hover) { hover = null; draw(); } });
    api.onChange(draw);
    draw();
    return el("div", { class: "iso c3 c3-top" }, [svg]);
  }

  // 共用的零件與尺寸（給其他外掛畫圖用）
  var parts = { wheel: wheel, coil: coil, slabAny: slabAny, block: block, rod: rod, ball: ball, frame: frame, rotAxis: rotAxis, path: path, TIRE: TIRE, XF: XF, Scene: Scene };
  var api = { build: build, projection: projection, mount: mount, closeup: closeup, topview: topview, BASE: BASE, parts: parts, paramsOf: paramsOf };
  root.RC3D = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root.document) {
    (root.RC_PLUGINS = root.RC_PLUGINS || []).push({
      hasStage: function (p) { return p.id === "mst-rmx4-gt" && !!p.derive; },
      stage: function (p, target, a) { return p.id === "mst-rmx4-gt" ? mount(p, a) : null; },
      // 編輯頁上方的圖：取代 js/diagram.js 的平面示意圖（使用者 2026-11-26 指示）
      closeup: function (p, card, a) { return p.id === "mst-rmx4-gt" && p.derive ? closeup(p, card, a) : null; },
      // 總覽頁俯視模式的車圖：取代 js/diagram.js 的平面俯視圖（使用者 2026-11-26 指示）
      top: function (p, target, a) { return p.id === "mst-rmx4-gt" && p.derive ? topview(p, a) : null; }
    });
  }
})(typeof window !== "undefined" ? window : globalThis);
