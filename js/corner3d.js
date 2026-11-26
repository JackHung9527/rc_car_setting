/*
 * 跑彎示意：一段髮夾彎的展示台，一台小車照「車輛特性」傾向圖的方向跑過入彎、彎中、出彎。
 *
 * 這不是物理模擬。js/traits.js 的傾向圖只統計《XRAY 中文設定書》寫了幾句往推頭或往甩尾的敘述，
 * 看得出方向、看不出幅度；這裡照每一段的淨格數（增加減掉減少，加上不分段的格數）決定車子往哪邊偏：
 *   往推頭：路線往彎外推、甩尾角變小；往甩尾：甩尾角變大、路線略往內收。
 * 格數越多偏得越多，到 4 格封頂。圖下方的說明會寫清楚。
 *
 * RCCorner.mount(p, api) → 節點。需要 js/iso-kit.js 與 js/traits.js（window.RCTraits.tally）。
 * 座標：x、y 在檯面上，z 往上，單位是圖上的單位（不是 mm）。
 */
(function (root) {
  "use strict";

  var KIT = root.ISOKIT;
  if (!KIT) return;
  var k = KIT.k, G = KIT.G;
  var D2R = Math.PI / 180;

  var RC = 92;           // 中心線半徑
  var LS = 210;          // 直線長度
  var TRACK_IN = 52, TRACK_OUT = 134;
  var ARC = Math.PI * RC;
  var TOTAL = LS * 2 + ARC;
  var BASE = { x: -250, y: -170, w: 412, d: 340, r: 10 };
  var CAP = 4;           // 幾格封頂

  var PHASES = [
    { id: "in", name: "入彎", from: LS - 90, to: LS + ARC * 0.32 },
    { id: "mid", name: "彎中", from: LS + ARC * 0.28, to: LS + ARC * 0.72 },
    { id: "out", name: "出彎", from: LS + ARC * 0.68, to: LS + ARC + 110 }
  ];

  function smooth(a, b, x) { var t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }
  function bump(ph, s) { var m = (ph.to - ph.from) * 0.25; return smooth(ph.from - m, ph.from + m, s) * (1 - smooth(ph.to - m, ph.to + m, s)); }

  // 中心線上第 s 單位：位置、行進方向（弧度）、往彎外的方向
  function centre(s) {
    if (s < LS) return { p: [-LS + s, -RC], h: 0, out: [0, -1] };
    if (s < LS + ARC) {
      var th = -Math.PI / 2 + (s - LS) / RC;
      return { p: [RC * Math.cos(th), RC * Math.sin(th)], h: th + Math.PI / 2, out: [Math.cos(th), Math.sin(th)] };
    }
    return { p: [-(s - LS - ARC), RC], h: Math.PI, out: [0, 1] };
  }
  // 彎道的程度：直線上 0、彎中 1，入彎前開始建立甩尾角
  function bend(s) { return smooth(LS - 70, LS + 30, s) * (1 - smooth(LS + ARC - 20, LS + ARC + 90, s)); }

  // 每一段的偏向：-1（推頭）～ +1（甩尾）
  function amounts(count) {
    var all = count.all ? count.all.up - count.all.down : 0;
    var out = {};
    PHASES.forEach(function (ph) {
      var c = count[ph.id] || { up: 0, down: 0 };
      var net = c.up - c.down + all;
      out[ph.id] = { net: net, up: c.up + (count.all ? count.all.up : 0), down: c.down + (count.all ? count.all.down : 0), a: Math.max(-1, Math.min(1, net / CAP)) };
    });
    return out;
  }

  // 第 s 單位時車子的狀態
  function poseAt(s, amt) {
    var c = centre(s), b = bend(s);
    var push = 0, loose = 0;
    PHASES.forEach(function (ph) {
      var w = bump(ph, s), a = amt[ph.id].a;
      if (a < 0) push += w * -a; else loose += w * a;
    });
    var off = b * (26 * push - 7 * loose);
    var beta = b * (30 - 16 * push + 20 * loose);
    return { p: [c.p[0] + c.out[0] * off, c.p[1] + c.out[1] * off], h: c.h, beta: beta * D2R, bend: b };
  }

  /* ---------- 靜態的展示台 ---------- */

  function S(paths, o) { return k.solidSvg(paths, o); }
  function L(d, o) { return k.lineSvg(d, o); }

  function arcPts(r, a0, a1, n, z) {
    var out = [];
    for (var i = 0; i <= n; i++) { var a = a0 + (a1 - a0) * i / n; out.push([r * Math.cos(a), r * Math.sin(a), z || 0]); }
    return out;
  }
  function poly(points, P) { return "M" + points.map(function (q) { var f = k.iso(q, P); return f[0].toFixed(1) + " " + f[1].toFixed(1); }).join("L"); }

  // 依圓心角排列的一圈小方塊（護欄、路肩）。front：朝向觀看者的那一側（畫在車子前面）
  function ringBlocks(P, r, depth, h, a0, a1, count, gap, tones) {
    var V = G.viewOf(P);
    var back = [], front = [];
    for (var i = 0; i < count; i++) {
      var a = a0 + (a1 - a0) * (i + 0.5) / count;
      var span = (a1 - a0) / count * r - gap;
      var u = [-Math.sin(a), Math.cos(a), 0], v = [-Math.cos(a), -Math.sin(a), 0];
      var c = [r * Math.cos(a), r * Math.sin(a), h / 2];
      var F = { o: c, u: u, v: v, a: G.cross3(u, v) };
      var plan = k.roundedPlan({ x: -span / 2, y: -depth / 2, w: span, d: depth, r: 1 }, 2);
      var svg = S(G.prismOf(F, plan, -h / 2, h / 2, P), { tone: tones[i % tones.length] });
      var faces = Math.cos(a) * V[0] + Math.sin(a) * V[1];
      (faces > 0 ? front : back).push({ key: G.dot3(c, V), svg: svg });
    }
    return { back: back, front: front };
  }
  function lineBlocks(P, x0, x1, y, depth, h, count, gap, tones, facing) {
    var V = G.viewOf(P);
    var out = [];
    var step = (x1 - x0) / count;
    for (var i = 0; i < count; i++) {
      var cx = x0 + step * (i + 0.5);
      var plan = { x: cx - step / 2 + gap / 2, y: y - depth / 2, w: step - gap, d: depth, r: 1 };
      out.push({ key: G.dot3([cx, y, h / 2], V), svg: S(k.slabOf(plan, 0, h, P, 2), { tone: tones[i % tones.length] }) });
    }
    return { list: out, front: facing[0] * V[0] + facing[1] * V[1] > 0 };
  }

  function stand(P) {
    var V = G.viewOf(P);
    var back = "", front = [], backList = [];
    back += '<path class="iso-halo" d="' + k.haloOf(BASE, -20, 14, P) + '"/>';
    k.corners(BASE, 24).sort(function (a, b) { return k.depthOf([a[0], a[1], 0], P) - k.depthOf([b[0], b[1], 0], P); }).forEach(function (q) {
      back += S(k.cylinder(q[0], q[1], 8, -20, 2, P, 24), { tone: "lo" }) + S(k.cylinder(q[0], q[1], 6, -18, 6, P, 24), { tone: "mid" });
    });
    back += S(k.slabOf(BASE, -12, 12, P, 8, 1.2), { tone: "mid" });
    // 塑膠地磚：每 40 一塊，線從檯面的一邊畫到另一邊
    var tiles = "";
    for (var x = BASE.x + 40; x < BASE.x + BASE.w - 4; x += 40) tiles += k.lineOnTop([x, BASE.y], [x, BASE.y + BASE.d], 0, P);
    for (var y = BASE.y + 40; y < BASE.y + BASE.d - 4; y += 40) tiles += k.lineOnTop([BASE.x, y], [BASE.x + BASE.w, y], 0, P);
    back += L(tiles, { tone: "faint" });
    k.corners(BASE, 7).forEach(function (q) { back += L(k.ring(q[0], q[1], 2.2, 0, P, 14), { tone: "lo" }); });
    // 內場：髮夾彎內側的一塊平台（半圓加長方形）
    var inField = arcPts(TRACK_IN - 6, -Math.PI / 2, Math.PI / 2, 24, 0).concat([[-LS + 6, TRACK_IN - 6, 0], [-LS + 6, -TRACK_IN + 6, 0]]);
    var ring2 = inField.map(function (q) { return [q[0], q[1]]; });
    back += S(k.extrude(ring2, 0, 2.4, P, { convex: true }), { tone: "lo" });
    // 中心線：原廠設定、沒有偏向時的路線（漆在地上的細線）
    var line = [[-LS, -RC, 0]].concat(arcPts(RC, -Math.PI / 2, Math.PI / 2, 40, 0)).concat([[-LS, RC, 0]]);
    back += L(poly(line, P), { tone: "lo" });
    back += k.dotsSvg([k.iso([-LS, -RC, 0], P), k.iso([-LS, RC, 0], P)], { size: 1, tone: "mid" });
    // 路肩：內側紅白相間的路肩（這裡用兩種灰階），外側一圈護欄
    var curb = ringBlocks(P, TRACK_IN - 3, 6, 2.4, -Math.PI / 2, Math.PI / 2, 18, 1.2, ["hi", "lo"]);
    var wall = ringBlocks(P, TRACK_OUT + 6, 10, 9, -Math.PI / 2, Math.PI / 2, 16, 2, ["mid"]);
    var wallA = lineBlocks(P, -LS, 0, -(TRACK_OUT + 6), 10, 9, 8, 2, ["mid"], [0, -1]);
    var wallB = lineBlocks(P, -LS, 0, TRACK_OUT + 6, 10, 9, 8, 2, ["mid"], [0, 1]);
    var curbA = lineBlocks(P, -LS + 6, 0, -(TRACK_IN - 3), 6, 2.4, 10, 1.2, ["hi", "lo"], [0, 1]);
    var curbB = lineBlocks(P, -LS + 6, 0, TRACK_IN - 3, 6, 2.4, 10, 1.2, ["hi", "lo"], [0, -1]);
    backList = backList.concat(curb.back, wall.back);
    front = front.concat(curb.front, wall.front);
    [wallA, wallB, curbA, curbB].forEach(function (g) { if (g.front) front = front.concat(g.list); else backList = backList.concat(g.list); });
    backList.sort(function (a, b) { return a.key - b.key; });
    front.sort(function (a, b) { return a.key - b.key; });
    // 三角錐：彎心（內側路肩旁）
    var cone = S(G.solidOf([[0, 6], [1.5, 6], [1.5, 3.6], [13, 0.8, 1], [13.6, 0.1]], G.frameAlong([TRACK_IN + 6, 0, 0], [0, 0, 1]), P), { tone: "hi" });
    return { back: back + backList.map(function (q) { return q.svg; }).join(""), front: front.map(function (q) { return q.svg; }).join(""), cone: cone, coneKey: G.dot3([TRACK_IN + 6, 0, 0], V) };
  }

  /* ---------- 車子 ---------- */

  var CAR = 1.5;   // 車子的比例（車長約 72 單位，比真實比例大，才看得清楚甩尾角）
  function car(P, pose) {
    var V = G.viewOf(P);
    var yaw = pose.h + pose.beta;
    var u = [Math.cos(yaw) * CAR, Math.sin(yaw) * CAR, 0], v = [-Math.sin(yaw) * CAR, Math.cos(yaw) * CAR, 0], up = [0, 0, CAR];
    var o = [pose.p[0], pose.p[1], 0];
    function at(x, y, z) { return [o[0] + u[0] * x + v[0] * y, o[1] + u[1] * x + v[1] * y, z * CAR]; }
    var parts = [];
    // 輪胎：前輪反打，大約對著行進方向
    var steer = -pose.beta * 0.85;
    [[15, 1], [15, -1], [-14, 1], [-14, -1]].forEach(function (w) {
      var ang = yaw + (w[0] > 0 ? steer : 0);
      var axle = [-Math.sin(ang) * w[1], Math.cos(ang) * w[1], 0];
      var c = at(w[0], w[1] * 10.5, 6.2);
      var F = G.frameAlong(c, axle);
      parts.push({ key: G.dot3(c, V), svg: S(G.disc(-2.6 * CAR, 2.6 * CAR, 6.2 * CAR, F, P), { tone: "hi" }) + S(G.disc(2.4 * CAR, 2.8 * CAR, 4 * CAR, F, P), { tone: "mid" }) });
    });
    // 車身：底盤、車殼、座艙、尾翼
    var F0 = { o: at(0, 0, 3), u: u, v: v, a: up };
    var body = S(G.prismOf(F0, [[-23, -8.5], [-24, -6], [-24, 6], [-23, 8.5], [21, 8.5], [24, 5], [24, -5], [21, -8.5]], 0, 6.5, P), { tone: "hi", lit: true });
    var cabin = S(G.prismOf({ o: at(-3, 0, 9.5), u: u, v: v, a: up }, [[-9, -6.5], [7, -5.5], [10, -3], [10, 3], [7, 5.5], [-9, 6.5]], 0, 4.5, P), { tone: "hi", lit: true });
    var wingPosts = [-4, 4].map(function (y) { return S(G.prismOf({ o: at(-21, y, 9.5), u: u, v: v, a: up }, k.roundedPlan({ x: -1, y: -0.6, w: 2, d: 1.2, r: 0.3 }, 1), 0, 4, P), { tone: "mid" }); }).join("");
    var wing = S(G.prismOf({ o: at(-22, 0, 13.5), u: u, v: v, a: up }, k.roundedPlan({ x: -3, y: -9.5, w: 6, d: 19, r: 0.6 }, 2), 0, 1.2, P), { tone: "hi", lit: true });
    parts.push({ key: G.dot3(at(0, 0, 8), V) + 0.5, svg: body + cabin + wingPosts + wing });
    parts.sort(function (a, b) { return a.key - b.key; });
    return parts.map(function (q) { return q.svg; }).join("");
  }

  /* ---------- 頁面 ---------- */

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

  function word(x) {
    if (x.a < -0.01) return "偏推頭";
    if (x.a > 0.01) return "偏甩尾";
    return "中性";
  }

  function mount(p, api) {
    if (!root.RCTraits || !root.RCTraits.tally) return null;
    var reduce = root.matchMedia && root.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var W = 640, H = 360;
    var pts = k.boxCorners(BASE, -20, 0).concat([[0, 0, 20]]);
    var P = k.fitProjection(pts, W, H, { pad: 10, azimuth: 52, elevation: 38 });
    var st = stand(P);
    var NS = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(NS, "svg");
    svg.setAttribute("class", "iso-svg c3-svg");
    svg.setAttribute("viewBox", "0 0 " + W + " " + H);
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "髮夾彎跑彎示意：車子依目前設定的傾向，在入彎、彎中、出彎往推頭或甩尾偏");
    var gBack = document.createElementNS(NS, "g"), gMarks = document.createElementNS(NS, "g"), gCar = document.createElementNS(NS, "g"), gFront = document.createElementNS(NS, "g");
    gBack.innerHTML = st.back;
    gFront.innerHTML = st.front;
    [gBack, gMarks, gCar, gFront].forEach(function (g) { svg.appendChild(g); });
    var readout = el("span", { class: "c3-readout", "aria-live": "off" });
    var rows = el("div", { class: "c3-phases" });
    var box = el("figure", { class: "iso c3 c3-corner" }, [
      el("div", { class: "c3-head" }, [el("span", { class: "c3-fig", text: "跑彎示意" }), readout]),
      svg,
      rows,
      el("p", { class: "c3-note", text: "示意，不是模擬：方向照上方「車輛特性」傾向圖每一段的格數（往甩尾的格數減往推頭的格數，「不分段」的算進每一段），" +
        "格數越多偏得越多、" + CAP + " 格封頂。傾向圖統計的是《XRAY 中文設定書》的敘述，那本書談四驅房車的抓地跑法；地上的細線是沒有偏向時的路線。" })
    ]);

    var amt;
    function refresh() {
      amt = amounts(root.RCTraits.tally(p, api.values(), api.factory(), api.pretty));
      rows.textContent = "";
      PHASES.forEach(function (ph) {
        var x = amt[ph.id];
        rows.appendChild(el("span", { class: "c3-phase" + (x.a < -0.01 ? " is-push" : x.a > 0.01 ? " is-loose" : ""), "data-ph": ph.id }, [
          el("b", { text: ph.name + " " + word(x) }), el("span", { text: "推頭 " + x.down + "・甩尾 " + x.up })
        ]));
      });
    }

    var marks = [];
    function frameAt(s) {
      var pose = poseAt(s, amt);
      // 後輪留下的胎痕
      if (pose.bend > 0.25) {
        var yaw = pose.h + pose.beta;
        [-1, 1].forEach(function (side, i) {
          var q = [pose.p[0] - (Math.cos(yaw) * 14 + Math.sin(yaw) * 10.5 * side) * CAR, pose.p[1] - (Math.sin(yaw) * 14 - Math.cos(yaw) * 10.5 * side) * CAR, 0];
          (marks[i] = marks[i] || []).push(k.iso(q, P));
        });
      }
      gMarks.innerHTML = marks.map(function (m) {
        return m.length > 1 ? '<path class="iso-line c3-skid" d="M' + m.map(function (f) { return f[0].toFixed(1) + " " + f[1].toFixed(1); }).join("L") + '"/>' : "";
      }).join("");
      var carSvg = car(P, pose);
      // 三角錐在車子前面還是後面
      var V = G.viewOf(P);
      var carKey = G.dot3([pose.p[0], pose.p[1], 0], V);
      gCar.innerHTML = carKey > st.coneKey ? st.cone + carSvg : carSvg + st.cone;
      var fade = Math.min(1, s / 40, (TOTAL - s) / 40);
      gCar.setAttribute("opacity", Math.max(0, fade).toFixed(2));
      var ph = PHASES.filter(function (q) { return bump(q, s) > 0.5; })[0];
      readout.textContent = ph ? ph.name + " · " + word(amt[ph.id]) : (s < LS ? "直線" : "出彎後");
      [].forEach.call(rows.children, function (n) { n.classList.toggle("is-now", !!ph && n.getAttribute("data-ph") === ph.id); });
    }

    var raf = 0, s = 0, prev = 0, visible = true;
    function speed(x) { return 115 - 35 * bend(x); }
    function tick(now) {
      var dt = prev ? Math.min(0.05, (now - prev) / 1000) : 0;
      prev = now;
      s += speed(s) * dt;
      if (s >= TOTAL) { s = 0; marks = []; }
      frameAt(s);
      raf = visible ? root.requestAnimationFrame(tick) : 0;
    }
    function play() { if (!raf && !reduce) { prev = 0; raf = root.requestAnimationFrame(tick); } }
    function still() {
      // 不動畫時：畫到出彎為止的胎痕，車停在彎中
      marks = [];
      for (var x = 0; x < LS + ARC + 60; x += 4) { var q = poseAt(x, amt); if (q.bend > 0.25) frameAt(x); }
      frameAt(LS + ARC * 0.5);
    }

    refresh();
    if (reduce) still(); else { frameAt(0); }
    if (root.IntersectionObserver) {
      new root.IntersectionObserver(function (es) {
        visible = es[0].isIntersecting;
        if (visible) play();
      }).observe(svg);
    } else play();
    api.onChange(function () { refresh(); marks = []; if (reduce) still(); });
    return box;
  }

  root.RCCorner = { mount: mount, poseAt: poseAt, amounts: amounts };
})(typeof window !== "undefined" ? window : globalThis);
