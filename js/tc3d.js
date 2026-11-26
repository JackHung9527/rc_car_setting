/*
 * 設定理論頁的立體圖：一台通用的四驅電動房車（碳纖底盤、前後差速、中間傳動軸），放在調車台上。
 * 使用者 2026-11-26 指示「調車理論那裡的平面圖也全部改成立體圖，這裡的邏輯以四驅競速車為主」。
 * 不照任何廠牌的外觀；尺寸是一般 1/10 房車的大略值（軸距 257、車寬 190、輪胎直徑 64、寬 24，估），
 * 角度與高度和平面圖一樣放大過，只表達調整的方向，不是建議值。
 * 用 js/chassis3d.js 的零件畫法（RC3D.parts：輪胎、彈簧、球頭、拉桿、Scene），所以要排在它之後載入。
 *
 * RCTC3D.build(q, opt)       → { svg, P }。q 是車的參數（見 BASE），opt：{ P, hot: [部位], noBoard }
 * RCTC3D.fromTheory(kind, P, zone) → 把設定理論資料檔的示意圖參數（js/theory-diagram.js 的格式）換成 q 與鏡頭
 * RCTC3D.viewer(opt)         → { node, show(q, cam, hot) }：可以轉視角的圖（左右滑動、轉 45°、俯角、重設）
 * 部位（data-part）沿用平面圖的名稱：f-wheel r-wheel f-arm r-arm f-hinge r-hinge f-upper r-upper steer f-shock r-shock
 *   f-arb r-arb f-diff r-diff center belt gear battery chassis cg
 */
(function (root) {
  "use strict";

  var KIT = root.ISOKIT, R3 = root.RC3D;
  if (!KIT || !R3) return;
  var k = KIT.k, G = KIT.G, X = R3.parts;
  var dot = G.dot3, add = G.add3, sub = G.sub3, mul = G.mul3, unit = G.unit3, cross = G.cross3, len = G.len3, lerp = G.lerp3;
  var D2R = Math.PI / 180;
  var S = function (paths, o) { return k.solidSvg(paths, o); };
  var L = function (d, o) { return k.lineSvg(d, o); };
  var dots = function (pts, o) { return k.dotsSvg(pts, o); };
  var rotAxis = X.rotAxis, frame = X.frame, path = X.path, rod = X.rod, ball = X.ball, coil = X.coil, block = X.block, slabAny = X.slabAny;

  var TIRE = { R: 32, W: 24, rimR: 24 };
  var BOARD = { x: -215, y: -130, w: 430, d: 260, r: 10, h: 14 };
  // 每一軸的基準值；示意圖的參數是相對這些值的變化
  var END = { camber: 1, toe: 0, track: 0, upperIn: 0, lowerIn: 0, upperLen: "mid", shock: "mid", spring: "mid", damp: "mid", arb: "mid", pin: 0, lift: 0, diff: "gear" };
  var BASE = { wheelbase: 257, track: 166, fH: 5.5, rH: 5.5, caster: 4, roll: 0, pitch: 0, steer: [0, 0], center: "shaft", spur: 84, pinion: 32, cg: false };

  function num(x, d) { return x == null || !isFinite(x) ? d : +x; }
  function endOf(q, e) { var o = {}; Object.keys(END).forEach(function (key) { o[key] = q[e] && q[e][key] != null ? q[e][key] : END[key]; }); return o; }

  function build(q, opt) {
    q = q || {};
    opt = opt || {};
    var P = opt.P;
    var sc = new X.Scene(P), V = sc.V;
    var WB = num(q.wheelbase, BASE.wheelbase), xf = WB / 2, xr = -WB / 2;
    var hf = num(q.fH, BASE.fH) + num(q.lift, 0), hr = num(q.rH, BASE.rH) + num(q.lift, 0);
    var roll = num(q.roll, 0) * D2R, pitch = Math.atan2(hf - hr, WB) + num(q.pitch, 0) * D2R;
    var F = endOf(q, "f"), Rr = endOf(q, "r");
    var steer = q.steer || BASE.steer;
    var R = TIRE.R;

    // 車身座標 → 世界：先繞 x 軸側傾（向右傾為正），再依前後車高點頭，最後抬到平均車高
    var cr = Math.cos(roll), sr = Math.sin(roll), cp = Math.cos(pitch), sp = Math.sin(pitch);
    var hMid = (hf + hr) / 2;
    function C(x, y, z) {
      var y1 = y * cr - z * sr, z1 = y * sr + z * cr;
      return [x * cp - z1 * sp, y1, hMid + x * sp + z1 * cp];
    }
    var CU = sub(C(1, 0, 0), C(0, 0, 0)), CV = sub(C(0, 1, 0), C(0, 0, 0)), CA = sub(C(0, 0, 1), C(0, 0, 0));
    function chFrame(x, y, z) { return { o: C(x, y, z), u: CU, v: CV, a: CA }; }
    function chPath(points, z, closed) { return path(points.map(function (p) { return k.iso(C(p[0], p[1], z), P); }), closed); }
    function chDots(points, z, size) { return dots(points.map(function (p) { return k.iso(C(p[0], p[1], z), P); }), { size: size || 0.45, tone: "mid" }); }
    function box(c, half, part, tone, o) {
      o = o || {};
      var b = block(P, C(c[0], c[1], c[2]), o.u || CU, o.v || CV, half, o.r);
      sc.put(C(c[0], c[1], c[2] + (o.keyZ || 0)), S(b.paths, { tone: tone || "mid", inner: o.inner ? o.inner(b) : "" }), { part: part, bias: o.bias, layer: o.layer });
      return b;
    }
    function post(x, y, z0, z1, r, part, tone) {
      var a = C(x, y, z0), b = C(x, y, z1);
      sc.put(lerp(a, b, 0.5), S(rod(P, a, b, r || 2, 14), { tone: tone || "mid" }), { part: part });
    }
    function link(a, b, r, part, tone, bias) {
      sc.put(lerp(a, b, 0.5), S(rod(P, a, b, r, 12), { tone: tone || "hi" }) + S(ball(P, a, r + 1.1), { tone: "mid" }) + S(ball(P, b, r + 1.1), { tone: "mid" }), { part: part, bias: bias || 1 });
    }

    /* ---------- 調車台 ---------- */
    if (!opt.noBoard) {
      var B = BOARD;
      var bsvg = '<path class="iso-halo" d="' + k.haloOf(B, -B.h - 6, B.h, P) + '"/>';
      k.corners(B, 26).sort(function (a, b) { return k.depthOf([a[0], a[1], 0], P) - k.depthOf([b[0], b[1], 0], P); }).forEach(function (c) {
        bsvg += S(k.cylinder(c[0], c[1], 8, -B.h - 6, 2, P, 28), { tone: "lo" }) + S(k.cylinder(c[0], c[1], 6, -B.h - 4, 4, P, 28), { tone: "mid" });
      });
      bsvg += S(k.slabOf(B, -B.h, B.h, P, 8, 1.2), { tone: "mid", inner: L(k.sideSeam(B, -B.h / 2, P, 8), { tone: "faint" }) });
      var IN = k.insetPlan(B, 12), grid = "";
      bsvg += L(k.planOutline(IN, 0, P), { tone: "lo" });
      for (var gx = IN.x + 10; gx < IN.x + IN.w - 2; gx += 10) grid += k.lineOnTop([gx, IN.y], [gx, IN.y + IN.d], 0, P);
      for (var gy = IN.y + 10; gy < IN.y + IN.d - 2; gy += 10) grid += k.lineOnTop([IN.x, gy], [IN.x + IN.w, gy], 0, P);
      bsvg += L(grid, { tone: "faint" });
      bsvg += L(k.lineOnTop([IN.x, 0], [IN.x + IN.w, 0], 0, P) + k.lineOnTop([xf, IN.y], [xf, IN.y + IN.d], 0, P) + k.lineOnTop([xr, IN.y], [xr, IN.y + IN.d], 0, P), { tone: "lo" });
      var strip = { x: IN.x + 8, y: B.y + B.d - 10.5, w: IN.w - 16, d: 7, r: 1 };
      bsvg += S(k.slabOf(strip, 0, 0.6, P, 3), { tone: "lo", crease: "none" });
      var tk = k.topTicks(strip.x + 3, strip.x + strip.w - 3, 5, 5, strip.y + 0.7, 0.6, [1.8, 3.6], P);
      bsvg += L(tk.minor, { tone: "lo" }) + L(tk.major, { tone: "mid" });
      sc.put([0, 0, -100], bsvg, { layer: 0 });
    }
    sc.put([0, 0, -99], '<path class="iso-halo" d="' + k.haloOf({ x: xr - 45, y: -100, w: WB + 90, d: 200, r: 30 }, 0, 3, P) + '"/>', { layer: 0 });

    /* ---------- 底盤板（2.5 mm 碳纖，前後收窄） ---------- */
    var PT = 2.5;
    var ring = [[-172, -36], [-160, -48], [150, -48], [174, -28], [174, 28], [150, 48], [-160, 48], [-172, 36]];
    var detail = L(chPath(k.roundedPlan({ x: -30, y: 14, w: 60, d: 38, r: 6 }, 3), PT, true) + chPath(k.roundedPlan({ x: -100, y: -44, w: 145, d: 40, r: 4 }, 3), PT, true), { tone: "lo" });
    detail += chDots([[-165, -30], [-165, 30], [165, -20], [165, 20], [120, -40], [120, 40], [-120, -40], [-120, 40], [60, -42], [60, 42], [-60, 42]], PT, 0.5);
    sc.put(C(0, 0, 0), S(slabAny(chFrame(0, 0, 0), ring, 0, PT, P), { tone: "mid", inner: detail }), { part: "chassis", layer: 2 });
    // 前保險桿
    box([180, 0, 8], [8, 40, 4], "chassis", "lo", { r: 6 });

    /* ---------- 傳動：前後差速（齒輪差速／滾珠差速／直軸／單向），中間的傳動軸與大齒 ---------- */
    var shaftY = 8, shaftZ = 20;
    function diffUnit(front, kind) {
      var x = front ? xf - 2 : xr + 2, part = front ? "f-diff" : "r-diff";
      // 差速箱：左右兩片隔板，中間看得到差速器
      [1, -1].forEach(function (side) {
        var c = [x, side * 22, PT + 19];
        box(c, [14, 2, 19], part, "mid", { r: 3, bias: side > 0 ? 6 : -6 });
        var bc = C(x, side * 24.2, shaftZ + 2);
        sc.put(bc, S(G.disc(0, 1.6, 7, { o: bc, a: mul(CV, side), u: CU, v: CA }, P), { tone: "hi" }), { part: part, bias: side > 0 ? 7 : -5 });
      });
      var DF = { o: C(x, -16, shaftZ + 2), a: CV, u: CU, v: CA };
      var svg = "";
      if (kind === "spool") {
        svg = S(G.disc(0, 32, 9, DF, P), { tone: "hi", inner: L(G.arcOf(DF, 6, 9, P) + G.arcOf(DF, 26, 9, P), { tone: "lo" }) });
      } else if (kind === "oneway" || kind === "ows") {
        svg = S(G.disc(4, 28, 12, DF, P), { tone: "hi" }) + L(G.ribsOf(DF, 4, 28, 12, 18, P, { least: 0.3 }), { tone: "lo" });
        svg += S(G.disc(0, 4, 8, DF, P), { tone: "mid" }) + S(G.disc(28, 32, 8, DF, P), { tone: "mid" });
      } else {
        // 齒輪差速：圓筒加兩端的蓋；滾珠差速：兩片壓盤之間一圈鋼珠
        svg = S(G.disc(6, 26, 13, DF, P), { tone: "hi", inner: L(G.arcOf(DF, 10, 13, P) + G.arcOf(DF, 22, 13, P), { tone: "lo" }) });
        svg += S(G.disc(0, 6, 9, DF, P), { tone: "mid" }) + S(G.disc(26, 32, 9, DF, P), { tone: "mid" });
        if (kind === "ball") svg += dots(G.dotsOf(DF, 16, 10.5, 12, P, { all: true }), { size: 1, tone: "hi" });
      }
      sc.put(C(x, 0, shaftZ + 2), svg, { part: part, bias: 0 });
    }
    diffUnit(true, F.diff);
    diffUnit(false, Rr.diff);
    // 傳動軸
    var sa = C(xf - 16, shaftY, shaftZ), sb = C(xr + 16, shaftY, shaftZ);
    sc.put(lerp(sa, sb, 0.5), S(rod(P, sa, sb, 2.2, 14), { tone: "hi" }), { part: "belt", bias: -2 });
    // 大齒（軸在 x 方向）與中單向
    var spurR = 0.26 * num(q.spur, BASE.spur);
    var SPF = { o: C(-2, shaftY, shaftZ + 12), a: CU, u: CV, v: CA };
    var gearSvg = S(G.disc(0, 2.2, spurR, SPF, P), { tone: "hi", inner: L(G.circleOf(SPF, 2.2, spurR - 2, P) + G.circleOf(SPF, 2.2, 8, P), { tone: "lo" }) });
    gearSvg += L(G.spokesOf(SPF, 2.2, spurR - 2, spurR - 0.2, Math.round(num(q.spur, BASE.spur)), P), { tone: "faint" });
    sc.put(C(-2, shaftY, shaftZ + 12), gearSvg, { part: "gear", bias: 4 });
    var hub = { o: C(-8, shaftY, shaftZ + 12), a: CU, u: CV, v: CA };
    var hubSvg = S(G.disc(0, 6, 7, hub, P), { tone: q.center === "oneway" ? "hi" : "mid" });
    if (q.center === "oneway") hubSvg += L(G.ribsOf(hub, 0, 6, 7, 14, P, { least: 0.3 }), { tone: "lo" });
    sc.put(C(-8, shaftY, shaftZ + 12), hubSvg, { part: "center", bias: 3 });
    // 馬達（軸在 x 方向，左側，馬達齒咬大齒）
    var pinR = 0.26 * num(q.pinion, BASE.pinion) * 0.5;
    var mY = shaftY + spurR + pinR, mZ = shaftZ + 12 - 2;
    var MF = { o: C(-14, mY, mZ), a: mul(CU, -1), u: CV, v: CA };
    var mr = 17.5;
    var motor = S(G.solidOf([[0, mr - 3], [2.5, mr], [48, mr], [50, mr - 2], [55, mr - 6], [57, 5]], MF, P), { tone: "hi", inner: L(G.arcOf(MF, 3, mr, P) + G.arcOf(MF, 46, mr, P), { tone: "lo" }) });
    sc.put(C(-40, mY, mZ), motor, { part: "gear", bias: -6 });
    var PF = { o: C(-4, mY, mZ), a: CU, u: CV, v: CA };
    sc.put(C(-2, mY, mZ), S(G.disc(-10, 3, pinR, PF, P, { steps: 18 }), { tone: "hi" }), { part: "gear", bias: 5 });
    // 馬達座
    box([-12, mY - 4, mZ / 2 + 1], [2, 14, mZ / 2], "gear", "mid", { r: 2 });

    /* ---------- 電池（右側縱放，標準方型 138×47×24，估） ---------- */
    box([-25, -25, PT + 12], [69, 23, 12], "battery", "hi", { r: 3,
      inner: function () { return L(chPath([[-80, -25], [30, -25]], PT + 24) + chPath([[-80, -32], [10, -32]], PT + 24), { tone: "lo", free: true }); } });
    [[-100, -25], [50, -25]].forEach(function (c) { box([c[0], c[1], PT + 8], [3, 24, 8], "battery", "lo", { r: 1 }); });
    // 重心（weight 那一項）：電池上方的一顆小球
    if (q.cg) {
      var cgp = C(0, 0, 28);
      sc.put(cgp, S(ball(P, cgp, 5), { tone: "hi", lit: true }), { part: "cg", bias: 40 });
    }

    /* ---------- 前段：伺服機、轉向搖臂、接收機與電變 ---------- */
    box([62, -24, PT + 11], [20, 10, 11], "steer", "mid", { r: 2, u: CU, v: CV });
    var horn = C(80, -14, PT + 24), bell = C(108, 0, PT + 26);
    sc.put(lerp(horn, bell, 0.5), S(rod(P, horn, bell, 1.3, 10), { tone: "hi" }) + S(ball(P, horn, 2.4), { tone: "mid" }), { part: "steer", bias: 2 });
    [1, -1].forEach(function (side) { post(108, side * 14, PT, PT + 26, 2.4, "steer", "hi"); });
    box([108, 0, PT + 27], [4, 18, 1.4], "steer", "hi", { r: 2 });
    box([50, 28, PT + 8], [14, 12, 8], "chassis", "mid", { r: 2 });     // 電變
    box([82, 28, PT + 6], [9, 10, 6], "chassis", "mid", { r: 2 });      // 接收機

    /* ---------- 上層板（中間的細長碳纖板）與車殼柱 ---------- */
    [[-60, 0], [20, 0], [92, 0]].forEach(function (c) { post(c[0], c[1] + 14, PT, 34, 2, "chassis"); });
    sc.put(C(20, 14, 35), S(slabAny(chFrame(0, 0, 34), [[-70, 6], [100, 6], [104, 10], [104, 18], [100, 22], [-70, 22], [-74, 18], [-74, 10]], 0, 2, P), { tone: "mid",
      inner: L(chPath(k.roundedPlan({ x: -40, y: 12, w: 100, d: 4, r: 2 }, 3), 36, true), { tone: "lo" }) }), { part: "chassis", bias: 6 });
    [[xf + 22, 28], [xf + 22, -28], [xr - 18, 30], [xr - 18, -30]].forEach(function (c) {
      var a = C(c[0], c[1], 30), b = C(c[0], c[1], 86);
      sc.put(lerp(a, b, 0.5), S(rod(P, a, b, 2, 14), { tone: "mid" }) + dots([70, 76].map(function (z) { return k.iso(add(C(c[0], c[1], z), mul(V, 2)), P); }), { size: 0.5, tone: "lo" }), { part: "chassis" });
    });

    /* ---------- 四個角：擺臂、輪座、上擺臂、避震、防傾桿、傳動軸、輪胎 ---------- */
    var cast = num(q.caster, BASE.caster) * D2R;
    function corner(front, side) {
      var e = front ? F : Rr, x = front ? xf : xr, fe = front ? "f" : "r";
      var cam = num(e.camber, 1) * D2R;
      var track = BASE.track + num(e.track, 0);
      var toe = num(e.toe, 0) * D2R;                       // 正值 Toe-in
      var st = front ? num(steer[side > 0 ? 0 : 1], 0) * D2R : 0;   // 負值往左
      var psi = -side * toe - st;
      var heading = X.rotAxis([1, 0, 0], [0, 0, 1], psi);
      var outward = X.rotAxis([0, side, 0], [0, 0, 1], psi);
      var axle = unit(add(mul(outward, Math.cos(cam)), [0, 0, Math.sin(cam)]));
      var center = [x, side * track / 2 + side * 0, R * Math.cos(cam) + (TIRE.W / 2 - 3) * Math.sin(cam)];
      var WF = { o: center, a: axle, v: heading, u: null };
      WF.u = unit(cross(WF.v, WF.a));
      var kp = unit(rotAxis([0, 0, 1], heading, -side * cam));
      if (front) kp = unit(rotAxis(kp, [0, side, 0], -cast));
      var M = sub(center, mul(axle, TIRE.W / 2 + 6));
      var lowBall = sub(M, mul(kp, 11)), upBall = add(M, mul(kp, 13));

      // 下擺臂：內側插銷（前後兩點，pin 是插銷的傾角，正值前端較高），高度加上 lowerIn
      var pinX = front ? [xf - 28, xf + 12] : [xr - 12, xr + 28];
      var pinTilt = num(e.pin, 0) * D2R * 20;              // 兩點相距 40 mm：tan(角度) × 40 的一半
      var lowZ = 6 + num(e.lowerIn, 0) * 0.6;
      var pA = C(pinX[0], side * 26, lowZ - Math.tan(num(e.pin, 0) * D2R) * 20), pB = C(pinX[1], side * 26, lowZ + Math.tan(num(e.pin, 0) * D2R) * 20);
      var mid = lerp(pA, pB, 0.5);
      var AF = frame(mid, sub(lowBall, mid), sub(pB, pA));
      function loc(p) { var d = sub(p, AF.o); return [dot(d, AF.u), dot(d, AF.v)]; }
      var la = loc(pA), lb = loc(pB), lt = loc(lowBall);
      var armRing = [[la[0], la[1] - 4], [lt[0] - 8, lt[1] - 5], [lt[0] + 2, lt[1] - 3], [lt[0] + 2, lt[1] + 3], [lt[0] - 8, lt[1] + 5], [lb[0], lb[1] + 4], [lb[0] - 3, lb[1]], [la[0] - 3, la[1]]];
      sc.put(lerp(mid, lowBall, 0.45), S(G.prismOf(AF, G.hullOf(armRing), -2.2, 2.2, P), { tone: "mid" }), { part: fe + "-arm", bias: -1 });
      // 插銷與擺臂座
      sc.put(mid, S(rod(P, sub(pA, mul(unit(sub(pB, pA)), 4)), add(pB, mul(unit(sub(pB, pA)), 4)), 1.4, 12), { tone: "hi" }), { part: fe + "-hinge", bias: 2 });
      [pA, pB].forEach(function (p) {
        var b = block(P, p, CV, CU, [6, 3, 3.2], 1);
        sc.put(p, S(b.paths, { tone: "hi" }), { part: fe + "-hinge", bias: 1 });
      });
      // 輪座
      var KF = frame(M, kp, heading);
      sc.put(M, S(G.prismOf(KF, k.roundedPlan({ x: -14, y: -6, w: 28, d: 12, r: 3.5 }, 3), -3.6, 3.6, P), { tone: "hi" }), { part: fe + "-arm", bias: 1 });
      sc.put(lowBall, S(ball(P, lowBall, 3), { tone: "hi" }), { part: fe + "-arm", bias: 2 });
      sc.put(upBall, S(ball(P, upBall, 3), { tone: "hi" }), { part: fe + "-upper", bias: 2 });
      // 上擺臂（拉桿）：內側點在避震塔下方，upperLen 決定內側點靠內還是靠外，upperIn 抬高
      var inY = e.upperLen === "long" ? 12 : e.upperLen === "short" ? 32 : 22;
      var upIn = C(front ? xf - 6 : xr + 6, side * inY, 40 + num(e.upperIn, 0) * 0.6);
      link(upIn, upBall, 1.6, fe + "-upper", "hi", 1.5);
      // 轉向拉桿（前）
      if (front) {
        var armEnd = sub(sub(M, mul(heading, -14)), mul(kp, 3));
        var rack = C(xf - 18, side * 18, PT + 26);
        link(rack, armEnd, 1.4, "steer", "hi", 1.2);
      }
      // 避震：下端在下擺臂外側 75%，上端在避震塔；lean 往內倒得多，upright 接近直立
      var lowMount = lerp(lerp(pA, pB, 0.5), lowBall, 0.78);
      lowMount = add(lowMount, [0, 0, 3]);
      var topY = e.shock === "lean" ? 30 : e.shock === "upright" ? 58 : 44;
      var towerX = front ? xf + 6.5 : xr - 6.5;
      var top = C(towerX, side * topY, 61);
      var d = sub(top, lowMount), Ld = len(d);
      var DF = G.frameAlong(lowMount, unit(d));
      var turns = e.spring === "hard" ? 4.8 : e.spring === "soft" ? 9 : 6.6;
      var springR = 7.2;
      var collar = Ld - 24;
      var spring = coil(P, DF, 4, collar - 1, springR, turns);
      var dsvg = L(spring.back, { tone: "lo" });
      dsvg += S(G.disc(0, Ld - 26, 1.4, DF, P, { steps: 14 }), { tone: "hi" });
      var bodyTone = e.damp === "hard" ? "hi" : "mid";
      dsvg += S(G.solidOf([[Ld - 26, 6], [Ld - 3, 6], [Ld - 3, 7.6], [Ld + 1, 7.6], [Ld + 2, 6]], DF, P), { tone: bodyTone,
        inner: L(G.arcOf(DF, Ld - 18, 6, P) + G.arcOf(DF, Ld - 10, 6, P), { tone: "faint" }) });
      dsvg += S(G.ringBand(collar - 1, collar + 0.8, 5.8, 8.6, DF, P), { tone: "mid" });
      dsvg += S(G.ringBand(2.4, 4, 1.4, 8.2, DF, P), { tone: "mid" });
      dsvg += L(spring.front, { tone: "hi" });
      dsvg += S(ball(P, lowMount, 2.5), { tone: "mid" }) + S(ball(P, top, 2.5), { tone: "mid" });
      sc.put(lerp(lowMount, top, 0.5), dsvg, { part: fe + "-shock", bias: 4 });
      // 傳動軸（四驅：前後都有）
      var o0 = C(x + (front ? -2 : 2), side * 25, shaftZ + 2), o1 = sub(center, mul(axle, TIRE.W / 2 + 4));
      sc.put(lerp(o0, o1, 0.5), S(rod(P, o0, o1, 2.2, 14), { tone: "hi" }) + S(G.disc(0, 5, 4, G.frameAlong(o0, unit(sub(o1, o0))), P), { tone: "mid" }), { part: fe + "-diff", bias: -0.5 });
      // 防傾桿的連桿：從擺臂往上接到防傾桿的臂
      var arbEnd = C(front ? xf - 30 : xr + 30, side * 34, 12);
      var armPt = lerp(lerp(pA, pB, 0.5), lowBall, 0.45);
      sc.put(lerp(arbEnd, armPt, 0.5), S(rod(P, arbEnd, armPt, 0.9, 8), { tone: "mid" }) + S(ball(P, armPt, 1.8), { tone: "mid" }), { part: fe + "-arb", bias: 0.5 });
      // 輪胎
      sc.put(center, X.wheel(P, WF, R, TIRE.W, TIRE.rimR), { part: fe + "-wheel", bias: 6, layer: side < 0 ? 1 : 3 });
      return { arbEnd: arbEnd };
    }
    [true, false].forEach(function (front) {
      var ends = [1, -1].map(function (side) { return corner(front, side); });
      // 防傾桿：橫過底盤的鋼線，兩端往前（後）彎成臂；硬的線比較粗
      var e = front ? F : Rr, fe = front ? "f" : "r";
      var r = e.arb === "hard" ? 1.25 : e.arb === "soft" ? 0.6 : 0.9;
      var bx = front ? xf - 46 : xr + 46;
      var a = C(bx, 34, 9), b = C(bx, -34, 9);
      var bar = S(rod(P, a, b, r, 10), { tone: "hi" });
      bar += S(rod(P, a, ends[0].arbEnd, r, 8), { tone: "hi" }) + S(rod(P, b, ends[1].arbEnd, r, 8), { tone: "hi" });
      bar += S(ball(P, a, r + 0.3), { tone: "hi" }) + S(ball(P, b, r + 0.3), { tone: "hi" });
      [18, -18].forEach(function (y) { var c = C(bx, y, 6); bar += S(G.disc(-3, 3, 3, G.frameAlong(c, CV), P), { tone: "mid" }); });
      sc.put(C(bx, 0, 9), bar, { part: fe + "-arb", bias: 0 });
      // 避震塔（擺臂座上方的碳纖板，頂部 Z≈66）
      // 避震塔：U 形的碳纖板（中間挖空，看得到後面的差速箱），在避震上端的內側
      var tx = front ? xf + 4 : xr - 4;
      var TF = frame(C(tx, 0, PT), CV, CA);
      var towerRing = [[-22, 0], [22, 0], [26, 6], [60, 54], [60, 63], [34, 63], [14, 26], [-14, 26], [-34, 63], [-60, 63], [-60, 54], [-26, 6]];
      var holes = [30, 44, 56].map(function (y) { return [y, 59]; }).concat([-30, -44, -56].map(function (y) { return [y, 59]; }));
      sc.put(C(tx, 0, 30), S(slabAny(TF, towerRing, -1.5, 1.5, P), { tone: "mid", inner: dots(holes.map(function (c) { return k.iso(add(add(add(TF.o, mul(TF.u, c[0])), mul(TF.v, c[1])), mul(TF.a, front ? 1.6 : -1.6)), P); }), { size: 0.6, tone: "lo" }) }), { part: "chassis", bias: front ? -3 : 3 });
    });

    return { svg: sc.html(opt), P: P, count: sc.items.length };
  }

  /* ---------- 設定理論資料檔的示意圖參數 → 車的參數與鏡頭 ---------- */

  // 鏡頭要框住的範圍：前軸、後軸、整台車
  var FOCUS = {
    f: { x: 86, y: -112, w: 96, d: 224, z0: 0, z1: 80 },
    r: { x: -182, y: -112, w: 96, d: 224, z0: 0, z1: 80 },
    mid: { x: -110, y: -60, w: 180, d: 120, z0: 0, z1: 60 },
    all: { x: -182, y: -112, w: 364, d: 224, z0: 0, z1: 90 }
  };

  function fromTheory(kind, P, zone) {
    P = P || {};
    var e = P.end || (zone === "rear" ? "r" : "f");
    var q = { f: {}, r: {} }, side = q[e];
    var cam = { focus: "all", az: 40, el: 30 };
    if (kind === "atop") {
      if (P.toe != null) side.toe = P.toe * 1.5;
      if (P.track != null) side.track = P.track * 1.6;
      if (P.steer) q.steer = [P.steer[0] * 2, P.steer[1] * 2];
      cam = { focus: e, az: 180, el: 80 };
    } else if (kind === "afront") {
      if (P.camber != null) side.camber = P.camber * 1.6;
      if (P.upperLen) { side.upperLen = P.upperLen; side.camber = P.camber != null ? P.camber * 1.6 : 2; }
      if (P.upperIn != null) side.upperIn = P.upperIn;
      if (P.lowerIn != null) side.lowerIn = P.lowerIn;
      if (P.arb) side.arb = P.arb;
      if (P.shock) side.shock = P.shock;
      if (P.roll != null) q.roll = P.roll * 0.7;
      if (P.lift != null) q.lift = P.lift * 0.9;
      if (P.force === true) q.cg = true;
      cam = { focus: e, az: e === "r" ? 180 : 0, el: 7 };
    } else if (kind === "side") {
      if (P.fH != null) q.fH = P.fH * 1.6;
      if (P.rH != null) q.rH = P.rH * 1.6;
      if (P.wb != null) q.wheelbase = BASE.wheelbase + P.wb * 1.4;
      if (P.caster != null) q.caster = P.caster * 1.8;
      if (P.fPin != null) q.f.pin = P.fPin * 1.5;
      if (P.rPin != null) q.r.pin = P.rPin * 1.5;
      if (P.force === "accel") q.pitch = 2.5;
      if (P.force === "brake") q.pitch = -2.5;
      if (P.force) q.cg = true;
      cam = { focus: "all", az: 90, el: 5 };
    } else if (kind === "shock") {
      if (P.spring) { q.f.spring = P.spring; q.r.spring = P.spring; }
      if (P.damp) { q.f.damp = P.damp; q.r.damp = P.damp; }
      cam = { focus: e, az: e === "r" ? 150 : 30, el: 20 };
    } else if (kind === "drive") {
      q.f.diff = { ball: "ball", spool: "spool", ows: "ows", oneway: "oneway" }[P.fk] || "gear";
      q.r.diff = { ball: "ball", spool: "spool", ows: "ows", oneway: "oneway" }[P.rk] || "gear";
      if (P.ck) q.center = "oneway";
      cam = P.focus === "f" ? { focus: "f", az: 30, el: 40 } : P.focus === "r" ? { focus: "r", az: 150, el: 40 } : { focus: "mid", az: 40, el: 45 };
    } else if (kind === "roll") {
      if (P.spur) q.spur = P.spur;
      if (P.pinion) q.pinion = P.pinion;
      cam = { focus: "mid", az: 60, el: 30 };
    }
    return { q: q, cam: cam };
  }

  /* ---------- 可以轉視角的圖 ---------- */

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

  function viewer(opt) {
    opt = opt || {};
    var W = opt.width || 360, H = opt.height || 210;
    var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "iso-svg c3-svg c3-close-svg");
    svg.setAttribute("viewBox", "0 0 " + W + " " + H);
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", opt.label || "四驅房車的立體圖");
    var state = { q: {}, cam: { focus: "all", az: 40, el: 30 }, home: null, hot: [] };
    var queued = 0;
    function draw() {
      queued = 0;
      var f = FOCUS[state.cam.focus] || FOCUS.all;
      var P = k.fitProjection(k.boxCorners(f, f.z0, f.z1), W, H, { pad: 6, azimuth: state.cam.az, elevation: state.cam.el });
      svg.innerHTML = build(state.q, { P: P, hot: state.hot }).svg;
    }
    function sync() { if (!queued) queued = root.requestAnimationFrame(draw); }
    function btn(text, title, fn) {
      var b = el("button", { type: "button", class: "btn-small c3-close-btn", "aria-label": title, title: title, text: text });
      b.addEventListener("click", fn);
      return b;
    }
    var bar = opt.bare ? null : el("div", { class: "c3-close-bar" }, [
      btn("⟲", "往左轉 45°", function () { state.cam.az = (state.cam.az + 45) % 360; sync(); }),
      btn("⟳", "往右轉 45°", function () { state.cam.az = (state.cam.az + 315) % 360; sync(); }),
      el("span", { class: "c3-close-hint", text: "左右滑動可以轉" }),
      btn("▲", "從高一點看", function () { state.cam.el = Math.min(85, state.cam.el + 15); sync(); }),
      btn("▼", "從低一點看", function () { state.cam.el = Math.max(4, state.cam.el - 15); sync(); }),
      btn("重設", "回到預設的角度", function () { state.cam = JSON.parse(JSON.stringify(state.home)); sync(); })
    ]);
    var node = el("figure", { class: "iso c3 c3-close tc3" }, [el("div", { class: "c3-close-view" }, [svg]), bar]);
    var drag = null;
    if (!opt.bare) {
      svg.addEventListener("pointerdown", function (e) { drag = { x: e.clientX, az: state.cam.az, moved: false, id: e.pointerId }; });
      svg.addEventListener("pointermove", function (e) {
        if (!drag || e.pointerId !== drag.id) return;
        var dx = e.clientX - drag.x;
        if (Math.abs(dx) > 6) drag.moved = true;
        if (!drag.moved) return;
        state.cam.az = ((drag.az - dx * 0.6) % 360 + 360) % 360;
        sync();
      });
      ["pointerup", "pointercancel", "pointerleave"].forEach(function (type) { svg.addEventListener(type, function () { drag = null; }); });
    }
    return {
      node: node, svg: svg,
      // 換一組參數；鏡頭只有在 keepCam 不是 true 時才換成新的預設角度
      show: function (q, cam, hot, keepCam) {
        state.q = q || {};
        state.hot = hot || [];
        if (cam && (!keepCam || !state.home)) { state.cam = JSON.parse(JSON.stringify(cam)); state.home = JSON.parse(JSON.stringify(cam)); }
        draw();
      },
      hot: function (parts) { state.hot = parts || []; sync(); }
    };
  }

  // 總覽頁中間的車圖：從正上方偏一點看（車頭朝上），不畫調車台；零件帶 data-part，總覽頁用它強調部位
  function mapSvg() {
    var W = 180, H = 330;
    var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "iso-svg c3-svg c3-top-svg");
    svg.setAttribute("viewBox", "0 0 " + W + " " + H);
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "四驅房車的俯視立體圖");
    var f = FOCUS.all;
    var P = k.fitProjection(k.boxCorners(f, f.z0, f.z1), W, H, { pad: 2, azimuth: 180, elevation: 72 });
    svg.innerHTML = build({}, { P: P, noBoard: true }).svg;
    return el("div", { class: "iso c3 c3-top" }, [svg]);
  }

  root.RCTC3D = { build: build, fromTheory: fromTheory, viewer: viewer, mapSvg: mapSvg, FOCUS: FOCUS, BASE: BASE };
})(typeof window !== "undefined" ? window : globalThis);
