/*
 * 彎道模擬的畫面：兩組設定的車（左格藍、右格橘）在同一段彎道上同時跑：直線一小段進彎，分入彎、彎中、出彎比較。
 * 彎道有髮夾彎、直角彎、高速掃彎、S 彎（RCSim.SCENES），上方一排按鈕切換；路面中線依入彎／彎中／出彎上色。
 * 物理模型在 js/tracksim.js（RCSim）；這裡只負責畫：等角視角跟著兩台車移動，角落一張全場小地圖，
 * 下方是即時數據與一圈的結果對照。
 *
 * 世界單位是公分（cm）：x、y 在地面上、z 往上。賽道與路肩只畫一次，鏡頭移動用 SVG 的 transform
 * （等角投影是線性的，平移與縮放不必重畫）；每一格只重畫兩台車與胎痕。
 *
 * 下方另有「懸吊即時」：從車尾往前看前軸與後軸，兩台車的懸吊照每一格的壓縮量動（車高與行程都放大 SUS_AMP 倍，
 *   所以底盤在圖上碰到地面時就是實際碰地），
 * 底下是兩台車前後軸側傾的時間曲線，看得出彈簧硬度（幅度）與避震油、活塞（跟上的快慢）的差別。
 * 最下面是 A／B 兩組存檔的按鈕（目前設定存成 A／B、套用 A／B）。
 *
 * RCTrack.mount(p, api) → 節點。需要 js/iso-kit.js、js/tracksim.js；設定的選擇與顯示方式存在 localStorage 的 rc_car_setting:compare。
 */
(function (root) {
  "use strict";

  var KIT = root.ISOKIT, SIM = root.RCSim;
  if (!KIT || !SIM) return;
  var k = KIT.k, G = KIT.G;
  var D2R = Math.PI / 180;
  var CM = 100;                 // m → cm
  var ATT = 8;                  // 車身側傾與點頭放大幾倍才看得出來
  var VW = 640, VH = 380;
  var PREF_KEY = "rc_car_setting:compare";
  var CHOICES = [["factory", "原廠"], ["current", "目前設定"], ["A", "A"], ["B", "B"]];
  var S = function (paths, o) { return k.solidSvg(paths, o); };
  var L = function (d, o) { return k.lineSvg(d, o); };

  var SUS_AMP = 3;              // 懸吊即時圖的車高與行程放大倍數（實際行程約 1～3 mm）
  var LAST = {};                // 上一次模擬用的設定與圈速（整頁重畫後還在），設定改了就標出圈速的變化

  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  function stamp(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return "";
    function two(n) { return (n < 10 ? "0" : "") + n; }
    return (d.getMonth() + 1) + "/" + d.getDate() + " " + two(d.getHours()) + ":" + two(d.getMinutes());
  }
  function fmt(q) { return q[0].toFixed(1) + " " + q[1].toFixed(1); }

  /* ---------- 靜態：場地、賽道、路肩 ---------- */

  // opt.center（理論頁的兩車比較）：入彎／彎中／出彎畫成路面中線上的色線與橫過路面的細線；
  // 沒有的話（設定頁的彎道模擬）把那一段路面淡淡塗上顏色，不畫線（駕駛瞄的行車線畫出來會和車子實際走的對不上，看起來像一條亂彎的線）
  function venue(P, T, opt) {
    var bands = !(opt && opt.center);
    function lp(q) { return [q.x * CM, q.y * CM, 0.4]; }
    var xs = T.pts.map(function (p) { return p.x; }), ys = T.pts.map(function (p) { return p.y; });
    var pad = 2.2;
    var B = { x: (Math.min.apply(null, xs) - pad) * CM, y: (Math.min.apply(null, ys) - pad) * CM, r: 30 };
    B.w = (Math.max.apply(null, xs) + pad) * CM - B.x;
    B.d = (Math.max.apply(null, ys) + pad) * CM - B.y;
    var out = '<path class="iso-halo" d="' + k.haloOf(B, -12, 12, P) + '"/>';
    out += S(k.slabOf(B, -12, 12, P, 8, 1), { tone: "lo" });
    // 塑膠地磚：每 50 cm 一塊，線從場地的一邊畫到另一邊
    var tiles = "";
    for (var x = B.x + 50; x < B.x + B.w - 5; x += 50) tiles += k.lineOnTop([x, B.y], [x, B.y + B.d], 0, P);
    for (var y = B.y + 50; y < B.y + B.d - 5; y += 50) tiles += k.lineOnTop([B.x, y], [B.x + B.w, y], 0, P);
    out += L(tiles, { tone: "faint" });
    // 賽道路面：左右邊界之間的帶狀面
    var half = T.width / 2;
    function edge(side, h2) {
      return T.pts.filter(function (p, i) { return i % 2 === 0; }).map(function (p) {
        return k.iso([(p.x - Math.sin(p.h) * side * h2) * CM, (p.y + Math.cos(p.h) * side * h2) * CM, 0.2], P);
      });
    }
    var outer = edge(1, half), inner = edge(-1, half);
    if (T.closed) {
      out += '<path class="tv-road" d="M' + outer.map(fmt).join("L") + "Z M" + inner.slice().reverse().map(fmt).join("L") + 'Z" fill-rule="evenodd"/>';
      out += L("M" + outer.map(fmt).join("L") + "Z" + "M" + inner.map(fmt).join("L") + "Z", { tone: "mid" });
    } else {
      out += '<path class="tv-road" d="M' + outer.map(fmt).join("L") + "L" + inner.slice().reverse().map(fmt).join("L") + 'Z"/>';
      out += L("M" + outer.map(fmt).join("L") + "M" + inner.map(fmt).join("L"), { tone: "mid" });
    }
    // 起點線（與終點線）
    function across(p, tone) {
      return L(k.segment([(p.x - Math.sin(p.h) * half) * CM, (p.y + Math.cos(p.h) * half) * CM, 0.3], [(p.x + Math.sin(p.h) * half) * CM, (p.y - Math.cos(p.h) * half) * CM, 0.3], P), { tone: tone });
    }
    out += across(T.pts[0], "hi");
    if (!T.closed) out += across(T.pts[T.pts.length - 1], "hi");
    (T.phases || []).forEach(function (ph) {
      var seg = T.pts.filter(function (q) { return q.s >= ph.s0 && q.s <= ph.s1; });
      if (seg.length < 2) return;
      if (bands) {
        var side = function (sd) { return seg.filter(function (q, i) { return i % 2 === 0 || i === seg.length - 1; }).map(function (q) {
          return fmt(k.iso([(q.x - Math.sin(q.h) * sd * half) * CM, (q.y + Math.cos(q.h) * sd * half) * CM, 0.3], P)); }); };
        out += '<path class="tv-band tv-ph-' + ph.kind + '" d="M' + side(1).join("L") + "L" + side(-1).reverse().join("L") + 'Z"/>';
        return;
      }
      out += '<path class="tv-phase tv-ph-' + ph.kind + '" d="M' + seg.filter(function (q, i) { return i % 2 === 0 || i === seg.length - 1; }).map(function (q) { return fmt(k.iso(lp(q), P)); }).join("L") + '"/>';
      var a = seg[0];
      out += '<path class="tv-phase-tick tv-ph-' + ph.kind + '" d="' + k.segment([(a.x - Math.sin(a.h) * half) * CM, (a.y + Math.cos(a.h) * half) * CM, 0.4], [(a.x + Math.sin(a.h) * half) * CM, (a.y - Math.cos(a.h) * half) * CM, 0.4], P) + '"/>';
    });
    return { svg: out, B: B };
  }

  // 路肩：沿兩側邊界每 40 cm 一塊（深淺相間），朝向觀看者那一側的畫在車子前面
  function curbs(P, T) {
    var V = G.viewOf(P), back = [], front = [];
    var half = T.width / 2, every = Math.round(0.4 / T.step);
    [1, -1].forEach(function (side) {
      for (var i = 0, n = 0; i < T.pts.length; i += every, n++) {
        var p = T.pts[i];
        var nx = -Math.sin(p.h) * side, ny = Math.cos(p.h) * side;
        var c = [(p.x + nx * (half + 0.06)) * CM, (p.y + ny * (half + 0.06)) * CM, 1];
        var F = { o: c, u: [Math.cos(p.h), Math.sin(p.h), 0], v: [nx, ny, 0], a: [0, 0, 1] };
        F.a = G.cross3(F.u, F.v);
        var svg = S(G.prismOf(F, k.roundedPlan({ x: -18, y: -6, w: 36, d: 12, r: 2 }, 2), -1, 1, P), { tone: n % 2 ? "lo" : "hi" });
        (nx * V[0] + ny * V[1] > 0 ? front : back).push({ key: G.dot3(c, V), svg: svg });
      }
    });
    function join(list) { return list.sort(function (a, b) { return a.key - b.key; }).map(function (q) { return q.svg; }).join(""); }
    return { back: join(back), front: join(front) };
  }

  /* ---------- 車子（公分）：長約 43、寬約 19，輪距與軸距照設定 ---------- */

  function car(P, f, par, cls) {
    var V = G.viewOf(P);
    var yaw = f.yaw, cy = Math.cos(yaw), sy = Math.sin(yaw);
    var o = [f.x * CM, f.y * CM, 0];
    var roll = -f.roll * ATT, pitch = f.pitch * ATT;      // 往彎外側傾、加速時車頭抬起
    function rot(p) {
      // 先點頭（繞 y）再側傾（繞 x），再轉到車頭方向
      var x = p[0], y = p[1], z = p[2];
      var x1 = x * Math.cos(pitch) - z * Math.sin(pitch), z1 = x * Math.sin(pitch) + z * Math.cos(pitch);
      var y2 = y * Math.cos(roll) - z1 * Math.sin(roll), z2 = y * Math.sin(roll) + z1 * Math.cos(roll);
      return [x1, y2, z2];
    }
    function world(p) { return [o[0] + p[0] * cy - p[1] * sy, o[1] + p[0] * sy + p[1] * cy, o[2] + p[2]]; }
    function dir(p) { return [p[0] * cy - p[1] * sy, p[0] * sy + p[1] * cy, p[2]]; }
    var a = par.a * CM, b = par.b * CM, tf = par.trackF * CM / 2, tr = par.trackR * CM / 2;
    var parts = [];
    // 輪胎（不跟車身傾斜）
    [[a, tf, true], [a, -tf, true], [-b, tr, false], [-b, -tr, false]].forEach(function (w) {
      var ang = yaw + (w[2] ? f.steer : 0);
      var side = w[1] > 0 ? 1 : -1;
      var axle = [-Math.sin(ang) * side, Math.cos(ang) * side, 0];
      var c = world([w[0], w[1], 3.1]);
      var F = G.frameAlong(c, axle);
      parts.push({ key: G.dot3(c, V), svg: S(G.disc(-1.4, 1.4, 3.1, F, P), { tone: "hi" }) + S(G.disc(1.3, 1.5, 2.2, F, P), { tone: "mid" }) });
    });
    // 車身：底盤、車殼、座艙、尾翼，跟著側傾與點頭
    function frameAt(p) { return { o: world(rot(p)), u: dir(rot([1, 0, 0])), v: dir(rot([0, 1, 0])), a: dir(rot([0, 0, 1])) }; }
    var mid = (a - b) / 2;
    var shell = [[-b - 8, -8.6], [-b - 9, -6.5], [-b - 9, 6.5], [-b - 8, 8.6], [a + 7, 8.6], [a + 9.5, 5.5], [a + 9.5, -5.5], [a + 7, -8.6]];
    var body, cabin, wing;
    if (par.style === "tc") {
      // 四驅房車（設定理論頁用）：車身較矮、座艙靠中間，車尾只有一片貼在車殼上的擾流板
      body = S(G.prismOf(frameAt([0, 0, 2.2]), shell, 0, 4.4, P), { tone: "hi", lit: true });
      cabin = S(G.prismOf(frameAt([mid - 2, 0, 6.6]), [[-10, -6.8], [7, -6], [11, -3.6], [11, 3.6], [7, 6], [-10, 6.8]], 0, 3.2, P), { tone: "hi", lit: true });
      wing = S(G.prismOf(frameAt([-b - 6.5, 0, 6.6]), k.roundedPlan({ x: -2, y: -8.4, w: 4, d: 16.8, r: 0.6 }, 2), 0, 1.4, P), { tone: "hi", lit: true });
    } else {
      body = S(G.prismOf(frameAt([0, 0, 2.6]), shell, 0, 5.2, P), { tone: "hi", lit: true });
      cabin = S(G.prismOf(frameAt([mid - 4, 0, 7.8]), [[-8, -6.6], [6, -5.8], [9.5, -3.4], [9.5, 3.4], [6, 5.8], [-8, 6.6]], 0, 3.8, P), { tone: "hi", lit: true });
      wing = [-4, 4].map(function (y) { return S(G.prismOf(frameAt([-b - 5, y, 7.8]), k.roundedPlan({ x: -0.8, y: -0.5, w: 1.6, d: 1, r: 0.3 }, 1), 0, 3, P), { tone: "mid" }); }).join("");
      wing += S(G.prismOf(frameAt([-b - 6, 0, 10.8]), k.roundedPlan({ x: -2.6, y: -9, w: 5.2, d: 18, r: 0.6 }, 2), 0, 0.9, P), { tone: "hi", lit: true });
    }
    parts.push({ key: G.dot3(world([mid, 0, 6]), V) + 2, svg: body + cabin + wing });
    parts.sort(function (p1, p2) { return p1.key - p2.key; });
    return { key: G.dot3(o, V), svg: '<g class="tv-car ' + cls + '">' + parts.map(function (q) { return q.svg; }).join("") + "</g>" };
  }

  /* ---------- 懸吊即時：從車尾往前看一個軸（單位 mm，畫面 1 mm = SC px） ---------- */

  var SC = 0.9, GY = 114, SW = 200, SH = 120;
  function sx(x) { return (SW / 2 + x * SC).toFixed(1); }
  function sy(y) { return (GY - y * SC).toFixed(1); }
  function pt(q) { return sx(q[0]) + " " + sy(q[1]); }
  function poly(list) { return "M" + list.map(pt).join("L") + "Z"; }

  // 靜態的部分：地面、輪胎、輪座（輪胎固定在地上，車身相對輪胎上下動）
  function axleStatic(par, front) {
    var tw = (front ? par.trackF : par.trackR) * 1000 / 2, w = front ? 26.5 : 29.5;
    var out = '<path class="tv-sus-ground" d="M' + pt([-108, 0]) + "L" + pt([108, 0]) + '"/>';
    [-1, 1].forEach(function (sd) {
      var x0 = sd * tw - w / 2;
      out += '<rect class="tv-sus-tire" x="' + sx(x0) + '" y="' + sy(62) + '" width="' + (w * SC).toFixed(1) + '" height="' + (62 * SC).toFixed(1) + '" rx="3"/>';
      [0.33, 0.67].forEach(function (f) { var xg = x0 + w * f; out += '<path class="tv-sus-groove" d="M' + pt([xg, 3]) + "L" + pt([xg, 59]) + '"/>'; });
      var kx = sd * (tw - w / 2 - 3);
      out += '<path class="tv-sus-knuckle" d="M' + pt([kx, 15]) + "L" + pt([kx - sd, 47]) + '"/>';
    });
    return out;
  }

  // 動態的部分：車身（底盤、齒輪箱、避震塔、車殼）照左右壓縮量上下動，擺臂與避震由兩端位置重新連起來
  function axleLive(par, front, zL, zR, hit, cls) {
    var tw = (front ? par.trackF : par.trackR) * 1000 / 2, w = front ? 26.5 : 29.5;
    var ride = front ? par.hf : par.hr, rate = front ? par.rateF : par.rateR;
    var zm = (zL + zR) / 2, zd = (zR - zL) / 2;
    var lift = ride * (SUS_AMP - 1);                                          // 車高也放大，車身整個抬高
    function B(x, y) { return [x, y + lift - SUS_AMP * (zm + zd * x / tw)]; }      // 車身上的點（壓縮為正，往下）
    var out = "";
    out += '<path class="tv-sus-ref" d="M' + pt([-60, ride * SUS_AMP + 2.5]) + "L" + pt([60, ride * SUS_AMP + 2.5]) + '"/>';
    var shell = [[-99, 30], [-99, 62], [-92, 72], [-78, 75], [-56, 79], [-44, 94], [-20, 100], [20, 100], [44, 94], [56, 79], [78, 75], [92, 72], [99, 62], [99, 30]];
    out += '<path class="tv-sus-shell ' + cls + '" d="M' + shell.map(function (q) { return pt(B(q[0], q[1])); }).join("L") + '"/>';
    out += '<path class="tv-sus-plate' + (hit ? " tv-sus-hit" : "") + '" d="' + poly([B(-54, ride), B(54, ride), B(54, ride + 2.5), B(-54, ride + 2.5)]) + '"/>';
    out += '<path class="tv-sus-block" d="' + poly([B(-22, ride + 2.5), B(22, ride + 2.5), B(22, ride + 40), B(-22, ride + 40)]) + '"/>';
    out += '<path class="tv-sus-block" d="' + poly([B(-16, ride + 40), B(16, ride + 40), B(12, 60), B(-12, 60)]) + '"/>';
    var tx = tw - 34;
    out += '<path class="tv-sus-block" d="' + poly([B(-tx - 4, 60), B(tx + 4, 60), B(tx + 4, 64), B(-tx - 4, 64)]) + '"/>';
    [-1, 1].forEach(function (sd) {
      var outer = [sd * (tw - w / 2 - 3), 16], inner = B(sd * 30, ride + 4);
      var upO = [sd * (tw - w / 2 - 4), 46], upI = B(sd * 30, ride + 33);
      out += '<path class="tv-sus-arm" d="M' + pt(inner) + "L" + pt(outer) + "M" + pt(upI) + "L" + pt(upO) + '"/>';
      // 避震：下端在下擺臂外側 75% 的位置，上端在避震塔
      var bot = [inner[0] + (outer[0] - inner[0]) * 0.75, inner[1] + (outer[1] - inner[1]) * 0.75];
      var top = B(sd * tx, 60);
      var dx = top[0] - bot[0], dy = top[1] - bot[1], len = Math.hypot(dx, dy), nx = -dy / len, ny = dx / len;
      var at = function (f, o) { return [bot[0] + dx * f + nx * o, bot[1] + dy * f + ny * o]; };
      out += '<path class="tv-sus-rod" d="M' + pt(bot) + "L" + pt(at(0.5, 0)) + '"/>';
      out += '<path class="tv-sus-shock" d="M' + pt(at(0.42, 0)) + "L" + pt(at(0.97, 0)) + '"/>';
      // 彈簧：越硬圈數越少（和避震圖一樣的表示法）
      var n = Math.max(4, Math.round(11 - 0.7 * rate)), seg = n * 2, c = "M" + pt(at(0.12, -4.5));
      for (var j = 1; j <= seg; j++) c += "L" + pt(at(0.12 + 0.82 * j / seg, j % 2 ? 4.5 : -4.5));
      out += '<path class="tv-sus-coil" d="' + c + '"/>';
      out += '<path class="tv-sus-collar" d="M' + pt(at(0.12, -5.5)) + "L" + pt(at(0.12, 5.5)) + '"/>';
      [inner, outer, upI, upO, bot, top].forEach(function (q) { out += '<circle class="tv-sus-pin" cx="' + sx(q[0]) + '" cy="' + sy(q[1]) + '" r="1.6"/>'; });
    });
    return out;
  }

  function zText(z) {
    return Math.abs(z) < 0.005 ? "0.00" : (z > 0 ? "壓 " : "伸 ") + Math.abs(z).toFixed(2);
  }

  /* ---------- 頁面 ---------- */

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
  function loadPref() { try { return JSON.parse(localStorage.getItem(PREF_KEY)) || {}; } catch (e) { return {}; } }
  function savePref(x) {
    try { var o = loadPref(); Object.keys(x).forEach(function (key) { o[key] = x[key]; }); localStorage.setItem(PREF_KEY, JSON.stringify(o)); } catch (e) { /* ignore */ }
  }

  function mount(p, api) {
    var reduce = root.matchMedia && root.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var scene = SIM.SCENES[loadPref().trackScene] ? loadPref().trackScene : SIM.SCENE_ORDER[0];
    var T, P, site, cb;
    // 換彎道：投影（整個場地放進畫面，鏡頭再用 transform 放大跟車）、場地、路肩、小地圖都重做
    function setScene(name) {
      scene = name;
      T = SIM.track(name);
      var xs = T.pts.map(function (q) { return q.x * CM; }), ys = T.pts.map(function (q) { return q.y * CM; });
      var box = { x: Math.min.apply(null, xs) - 220, y: Math.min.apply(null, ys) - 220 };
      box.w = Math.max.apply(null, xs) + 220 - box.x;
      box.d = Math.max.apply(null, ys) + 220 - box.y;
      P = k.fitProjection(k.boxCorners(box, -12, 0), VW, VH, { pad: 4, azimuth: 52, elevation: 38 });
      site = venue(P, T);
      cb = curbs(P, T);
      if (miniRoad) drawMini();
    }
    var miniRoad = null;
    setScene(scene);

    var pref = loadPref();
    var state = { left: pref.left || (api.setup("A") ? "A" : "factory"), right: pref.right || (api.setup("B") ? "B" : "current") };
    function valuesOf(which) {
      if (which === "factory") return api.factory();
      if (which === "current") return api.values();
      var s = api.setup(which);
      return s ? s.values : null;
    }
    function nameOf(which) { return CHOICES.filter(function (c) { return c[0] === which; })[0][1]; }

    // 一個畫面：場地畫一次，members 是這個畫面要畫哪幾台車（0 藍、1 橘），鏡頭跟著這幾台車
    function makeView(members, label) {
      var svg = svgEl("svg", { class: "iso-svg tv-svg", viewBox: "0 0 " + VW + " " + VH, role: "img", "aria-label": label });
      var cam = svgEl("g", {});
      var gSite = svgEl("g", {}), gMarks = svgEl("g", {}), gCurbB = svgEl("g", {}), gCars = svgEl("g", {}), gCurbF = svgEl("g", {});
      gSite.innerHTML = site.svg;
      gCurbB.innerHTML = cb.back;
      gCurbF.innerHTML = cb.front;
      [gSite, gMarks, gCurbB, gCars, gCurbF].forEach(function (g) { cam.appendChild(g); });
      svg.appendChild(cam);
      return { members: members, svg: svg, cam: cam, gMarks: gMarks, gCars: gCars, camState: null };
    }
    // 重疊：一個畫面兩台車；分開：上下兩個畫面各一台車
    var mode = loadPref().trackMode === "split" ? "split" : "overlay";
    var views = [];
    var stageBox = el("div", { class: "tv-stages" });
    // 小地圖（俯視）
    var MW = 150, MH = 92;
    var mini = svgEl("svg", { class: "tv-mini", viewBox: "0 0 " + MW + " " + MH, "aria-hidden": "true" });
    var mx0, mx1, my0, my1, ms;
    function MX(x) { return 8 + (x - mx0) * ms + ((MW - 16) - (mx1 - mx0) * ms) / 2; }
    function MY(y) { return MH - 8 - (y - my0) * ms - ((MH - 16) - (my1 - my0) * ms) / 2; }
    miniRoad = svgEl("path", { class: "tv-mini-road" });
    mini.appendChild(miniRoad);
    function drawMini() {
      mx0 = Math.min.apply(null, T.pts.map(function (q) { return q.x; })); mx1 = Math.max.apply(null, T.pts.map(function (q) { return q.x; }));
      my0 = Math.min.apply(null, T.pts.map(function (q) { return q.y; })); my1 = Math.max.apply(null, T.pts.map(function (q) { return q.y; }));
      ms = Math.min((MW - 16) / Math.max(1, mx1 - mx0), (MH - 16) / Math.max(1, my1 - my0));
      miniRoad.setAttribute("stroke-width", (T.width * ms).toFixed(1));
      miniRoad.setAttribute("d", "M" + T.pts.filter(function (q, i) { return i % 4 === 0; }).map(function (q) { return MX(q.x).toFixed(1) + " " + MY(q.y).toFixed(1); }).join("L") + (T.closed ? "Z" : ""));
    }
    drawMini();
    var mdots = [svgEl("circle", { class: "tv-mini-dot tv-c0", r: 3.2 }), svgEl("circle", { class: "tv-mini-dot tv-c1", r: 3.2 })];
    mdots.forEach(function (d) { mini.appendChild(d); });

    var modeBox = el("div", { class: "seg tv-mode", role: "group", "aria-label": "兩台車的顯示方式" });
    function buildStages() {
      stageBox.textContent = "";
      modeBox.textContent = "";
      [["overlay", "重疊"], ["split", "分開"]].forEach(function (m) {
        modeBox.appendChild(el("button", { type: "button", class: "seg-btn" + (mode === m[0] ? " is-on" : ""), "aria-pressed": mode === m[0] ? "true" : "false", text: m[1],
          onclick: function () { if (mode === m[0]) return; mode = m[0]; savePref({ trackMode: mode }); buildStages(); frame(clock); } }));
      });
      views = mode === "split"
        ? [makeView([0], T.scene.name + "的等角圖，藍色車（左邊選的設定）"), makeView([1], T.scene.name + "的等角圖，橘色車（右邊選的設定）")]
        : [makeView([0, 1], T.scene.name + "的等角圖，兩台車照兩組設定同時過彎，藍色是左邊選的設定、橘色是右邊選的設定")];
      views.forEach(function (v, i) {
        var kids = [v.svg];
        if (mode === "split") kids.push(el("span", { class: "tv-tag tv-c" + i, text: i ? "橘" : "藍" }));
        if (i === 0) kids.push(mini);
        stageBox.appendChild(el("div", { class: "tv-stage" }, kids));
        if (io) io.observe(v.svg);
      });
    }

    var pickers = el("div", { class: "cp-heads" });
    // 操作方式：same＝橘車照藍車駕駛開出來的方向盤、油門、煞車一步一步重播，兩台車各自的陀螺儀照同一個增益修正；
    // own＝兩台各有一位駕駛（會依自己的車收油、補油、反打）。陀螺儀增益（%）與場地抓地力（倍）存在同一個 key
    var pref0 = loadPref();
    var drive = pref0.drive === "own" ? "own" : "same";
    var gyroPct = isFinite(pref0.gyro) ? Math.max(0, Math.min(100, pref0.gyro)) : 50;
    var surface = isFinite(pref0.surface) ? Math.max(0.6, Math.min(1.6, pref0.surface)) : 1;
    var ctlBox = el("div", { class: "tv-ctl" });
    function stepCtl(label, text, minus, plus, hint) {
      return el("div", { class: "tv-ctl-row" }, [
        el("span", { class: "tv-ctl-k", text: label }),
        el("button", { type: "button", class: "btn btn-small tv-ctl-btn", "aria-label": label + " 減少", text: "−", onclick: minus }),
        el("span", { class: "tv-ctl-v", text: text }),
        el("button", { type: "button", class: "btn btn-small tv-ctl-btn", "aria-label": label + " 增加", text: "+", onclick: plus }),
        hint ? el("span", { class: "tv-ctl-hint", text: hint }) : null
      ].filter(Boolean));
    }
    function buildCtl() {
      ctlBox.textContent = "";
      var seg = el("div", { class: "seg tv-drive", role: "group", "aria-label": "兩台車的操作" });
      [["same", "同一份操作"], ["own", "各自駕駛"]].forEach(function (m) {
        seg.appendChild(el("button", { type: "button", class: "seg-btn" + (drive === m[0] ? " is-on" : ""), "aria-pressed": drive === m[0] ? "true" : "false", text: m[1],
          onclick: function () { if (drive === m[0]) return; drive = m[0]; savePref({ drive: drive }); buildCtl(); refresh(); } }));
      });
      ctlBox.appendChild(seg);
      ctlBox.appendChild(el("p", { class: "tv-ctl-note", text: drive === "same"
        ? "藍車由駕駛開，橘車照藍車的方向盤、油門、煞車一步一步重播，差別只來自設定。甩尾要靠一直反打才穩得住，所以兩台車上都有陀螺儀，照同一個增益自動反打；增益越低越接近完全不修正，差別越明顯，也越容易甩過頭打轉"
        : "兩台各有一位駕駛，會依自己的車收油、補油、反打，所以路線接近，差別在甩尾角、車速與離中心線多遠" }));
      if (drive === "same") ctlBox.appendChild(stepCtl("陀螺儀增益", gyroPct + "%",
        function () { gyroPct = Math.max(0, gyroPct - 10); savePref({ gyro: gyroPct }); buildCtl(); refresh(); },
        function () { gyroPct = Math.min(100, gyroPct + 10); savePref({ gyro: gyroPct }); buildCtl(); refresh(); }, "甩過頭就調高"));
      ctlBox.appendChild(stepCtl("場地抓地力", surface.toFixed(1) + " 倍",
        function () { surface = Math.max(0.6, Math.round((surface - 0.1) * 10) / 10); savePref({ surface: surface }); buildCtl(); refresh(); },
        function () { surface = Math.min(1.6, Math.round((surface + 0.1) * 10) / 10); savePref({ surface: surface }); buildCtl(); refresh(); }, "1.0 是塑膠地磚"));
    }
    var sceneBox = el("div", { class: "seg tv-scenes", role: "group", "aria-label": "彎道" });
    var sceneNote = el("p", { class: "tv-scene-note" });
    function buildScenes() {
      sceneBox.textContent = "";
      SIM.SCENE_ORDER.forEach(function (name) {
        sceneBox.appendChild(el("button", { type: "button", class: "seg-btn" + (scene === name ? " is-on" : ""), "aria-pressed": scene === name ? "true" : "false", text: SIM.SCENES[name].name,
          onclick: function () {
            if (scene === name) return;
            savePref({ trackScene: name });
            setScene(name);
            buildScenes();
            buildStages();
            refresh();
          } }));
      });
      sceneNote.textContent = T.scene.note + "，以 " + (T.scene.v * 3.6).toFixed(1) + " km/h 進彎。路面的底色：藍是入彎、金是彎中、綠是出彎";
    }
    buildScenes();
    buildCtl();
    var clockText = el("span", { class: "tv-clock" });
    var playBtn = el("button", { type: "button", class: "btn btn-small cp-play", text: "暫停" });
    var speedBtn = el("button", { type: "button", class: "btn btn-small", text: "慢動作" });
    var live = el("div", { class: "tv-live" });
    var summary = el("div", { class: "tv-sum" });
    var same = el("p", { class: "cp-diff" });
    var sync = el("div", { class: "tv-sync" });
    var bank = el("div", { class: "cp-bank" });
    var runs = [];

    // 懸吊即時：兩欄（前軸、後軸），每欄兩台車各一格，底下是那個軸的側傾曲線（最近 WIN 秒）
    var WIN = 4, CW = 200, CH = 64;
    var sus = { box: el("div", { class: "tv-sus" }), cols: [] };
    sus.box.appendChild(el("p", { class: "cp-chart-title", text: "懸吊即時（從車尾往前看，車高與懸吊行程畫成 " + SUS_AMP + " 倍，底盤碰到地面就是實際碰地；虛線是靜止時底盤的位置）" }));
    var susGrid = el("div", { class: "tv-sus-grid" });
    sus.box.appendChild(susGrid);
    [true, false].forEach(function (front) {
      var col = { front: front, cells: [], chart: svgEl("svg", { class: "cp-chart tv-sus-chart", viewBox: "0 0 " + CW + " " + CH, "aria-hidden": "true" }) };
      var colBox = el("div", { class: "tv-sus-col" }, [el("span", { class: "tv-sus-head", text: front ? "前軸" : "後軸" })]);
      [0, 1].forEach(function (i) {
        var svg = svgEl("svg", { class: "tv-sus-svg", viewBox: "0 0 " + SW + " " + SH, role: "img", "aria-label": (i ? "橘色車" : "藍色車") + (front ? "前軸" : "後軸") + "的懸吊，從車尾往前看" });
        var gs = svgEl("g", {}), gl = svgEl("g", {});
        svg.appendChild(gs);
        svg.appendChild(gl);
        var num = el("span", { class: "tv-sus-num tv-c" + i });
        colBox.appendChild(el("div", { class: "tv-sus-cell" }, [svg, num]));
        col.cells.push({ gs: gs, gl: gl, num: num });
      });
      colBox.appendChild(el("span", { class: "tv-sus-cap", text: "側傾（最近 " + WIN + " 秒）" }));
      colBox.appendChild(col.chart);
      col.scale = el("span", { class: "tv-sus-cap" });
      colBox.appendChild(col.scale);
      susGrid.appendChild(colBox);
      sus.cols.push(col);
    });
    function susReset() {
      sus.cols.forEach(function (col) {
        var key = col.front ? "rollF" : "rollR", ymax = 0.05;
        runs.forEach(function (run) { run[key].forEach(function (v) { ymax = Math.max(ymax, Math.abs(v)); }); });
        col.ymax = ymax * 1.15;
        col.scale.textContent = "上下邊 ±" + col.ymax.toFixed(2) + "°，往上是往右傾";
        col.cells.forEach(function (c, i) { c.gs.innerHTML = axleStatic(runs[i].par, col.front); });
      });
    }
    function susFrame(fs, t) {
      sus.cols.forEach(function (col) {
        col.cells.forEach(function (c, i) {
          var f = fs[i], zL = col.front ? f.z[0] : f.z[2], zR = col.front ? f.z[1] : f.z[3];
          var hit = (f.ground & (col.front ? 3 : 12)) !== 0;
          c.gl.innerHTML = axleLive(runs[i].par, col.front, zL, zR, hit, "tv-c" + i);
          c.num.textContent = "左 " + zText(zL) + "　右 " + zText(zR) + (hit ? "　碰地" : "");
        });
        var key = col.front ? "rollF" : "rollR", mid = CH / 2, ys = (CH / 2 - 3) / col.ymax;
        var html = '<path class="cp-gline" d="M0 ' + mid + "L" + CW + " " + mid + '"/>';
        runs.forEach(function (run, i) {
          var i1 = Math.min(run[key].length - 1, Math.floor(t * 30)), i0 = Math.max(0, i1 - WIN * 30), d = "";
          for (var j = i0; j <= i1; j++) d += (j === i0 ? "M" : "L") + (CW - (i1 - j) / (WIN * 30) * CW).toFixed(1) + " " + (mid - run[key][j] * ys).toFixed(1);
          if (d) html += '<path class="cp-line cp-col' + i + '" d="' + d + '"/>';
        });
        col.chart.innerHTML = html;
      });
    }

    function picker(sideKey) {
      var sel = el("select", { class: "cp-pick", "aria-label": (sideKey === "left" ? "藍色車" : "橘色車") + "用的設定",
        onchange: function () { state[sideKey] = sel.value; savePref({ left: state.left, right: state.right }); refresh(); } });
      CHOICES.forEach(function (c) {
        var s = c[0] === "A" || c[0] === "B" ? api.setup(c[0]) : true;
        sel.appendChild(el("option", { value: c[0], disabled: s ? null : "", text: c[1] + (s && s.at ? "（" + stamp(s.at) + "）" : s ? "" : "（未存）") }));
      });
      sel.value = valuesOf(state[sideKey]) ? state[sideKey] : sideKey === "left" ? "factory" : "current";
      state[sideKey] = sel.value;
      return sel;
    }

    var ROWS = [["區段", function (f) { var ph = SIM.phaseAt(T, f.s); return ph ? ph.label : f.s < 1 ? "直線" : "出彎後直線"; }],
      ["速度", function (f) { return (f.v * 3.6).toFixed(1) + " km/h"; }],
      ["甩尾角", function (f) { return Math.abs(f.beta / D2R).toFixed(0) + "°"; }],
      ["轉向角", function (f) { return (f.steer / D2R).toFixed(0) + "°"; }],
      ["油門", function (f) { return f.thr < 0 ? "煞車 " + (-f.thr * 100).toFixed(0) + "%" : (f.thr * 100).toFixed(0) + "%"; }],
      ["側傾", function (f) { return Math.abs(f.roll / D2R).toFixed(2) + "°"; }],
      ["點頭", function (f) { return (-f.pitch / D2R).toFixed(2) + "°"; }],
      ["偏離中心線", function (f) { var ph = SIM.phaseAt(T, f.s), d = f.off * (ph ? ph.sg : 1);
        return (Math.abs(f.off) * 100).toFixed(0) + " cm" + (Math.abs(f.off) > T.width / 2 ? " 出界" : ph && Math.abs(f.off) >= 0.03 ? (d > 0 ? " 偏彎內" : " 偏彎外") : ""); }]];
    var liveCells = [];

    function refresh() {
      pickers.textContent = "";
      ["left", "right"].forEach(function (key, i) { pickers.appendChild(el("div", { class: "cp-colhead cp-col" + i }, [picker(key)])); });
      var ref = null;
      runs = [state.left, state.right].map(function (w, i) {
        var par = SIM.params(valuesOf(w));
        var o = { track: scene, grip: surface };
        if (i === 1 && drive === "same") { o.inputs = ref; o.gyro = 0.4 * gyroPct / 100; o.gyroH = 2 * gyroPct / 100; }
        var r = SIM.run(par, o);
        if (i === 0) ref = r.inputs;
        r.inputs = null;
        return { par: par, r: r, marks: [],
          rollF: r.frames.map(function (f) { return (f.z[1] - f.z[0]) / (par.trackF * 1000) / D2R; }),
          rollR: r.frames.map(function (f) { return (f.z[3] - f.z[2]) / (par.trackR * 1000) / D2R; }) };
      });
      susReset();
      syncInfo();
      renderBank();
      // 即時數據表
      live.textContent = "";
      liveCells = [];
      live.appendChild(el("span", { class: "tv-h" }));
      live.appendChild(el("span", { class: "tv-h tv-c0", text: nameOf(state.left) }));
      live.appendChild(el("span", { class: "tv-h tv-c1", text: nameOf(state.right) }));
      ROWS.forEach(function (row) {
        live.appendChild(el("span", { class: "tv-k", text: row[0] }));
        var c0 = el("span", { class: "tv-v tv-c0" }), c1 = el("span", { class: "tv-v tv-c1" });
        live.appendChild(c0);
        live.appendChild(c1);
        liveCells.push([c0, c1]);
      });
      // 一圈的結果
      function deg(x) { return (x / D2R).toFixed(0) + "°"; }
      var srows = [["通過時間", function (r) { return r.lap ? r.lap.toFixed(2) + " s" : "沒通過"; }],
        ["極速", function (r) { return (r.stats.vmax * 3.6).toFixed(1) + " km/h"; }],
        ["彎中平均甩尾角", function (r) { return deg(r.stats.betaAvg); }],
        ["最大甩尾角", function (r) { return deg(r.stats.betaMax); }],
        ["最大偏離中心線", function (r) { return (r.stats.maxOff * 100).toFixed(0) + " cm" + (r.stats.maxOff > T.width / 2 ? "（出界）" : ""); }],
        ["最大側傾 前／後軸", function (r) { return (r.stats.rollF / D2R).toFixed(2) + "／" + (r.stats.rollR / D2R).toFixed(2) + "°"; }],
        ["懸吊最大壓縮", function (r) { return r.stats.zMax.toFixed(2) + " mm" + (r.stats.ground ? "（碰地）" : ""); }],
        ["重心離前軸／高度", function (r, par) { return (par.a * 1000).toFixed(0) + "／" + (par.h * 1000).toFixed(0) + " mm"; }]];
      summary.textContent = "";
      summary.appendChild(el("span", { class: "tv-h", text: "通過這段彎道" }));
      summary.appendChild(el("span", { class: "tv-h tv-c0", text: nameOf(state.left) }));
      summary.appendChild(el("span", { class: "tv-h tv-c1", text: nameOf(state.right) }));
      srows.forEach(function (row) {
        summary.appendChild(el("span", { class: "tv-k", text: row[0] }));
        runs.forEach(function (run, i) { summary.appendChild(el("span", { class: "tv-v tv-c" + i, text: row[1](run.r, run.par) })); });
      });
      // 每一段：平均甩尾角／平均速度
      summary.appendChild(el("span", { class: "tv-h tv-sum-sub", text: "每一段的平均甩尾角／平均速度／平均離中心線（偏彎內＋、偏彎外−，cm）" }));
      T.phases.forEach(function (ph, j) {
        summary.appendChild(el("span", { class: "tv-k tv-ph-label tv-ph-" + ph.kind, text: ph.label + (ph.kind === "entry" ? "（" + ph.dir + "彎）" : "") }));
        runs.forEach(function (run, i) {
          var q = run.r.stats.phases[j];
          summary.appendChild(el("span", { class: "tv-v tv-c" + i, text: q ? (q.beta / D2R).toFixed(0) + "°／" + (q.v * 3.6).toFixed(1) + "／" + (q.side >= 0 ? "+" : "−") + Math.abs(q.side * 100).toFixed(0) : "—" }));
        });
      });
      var v0 = valuesOf(state.left), v1 = valuesOf(state.right);
      same.textContent = JSON.stringify(v0) === JSON.stringify(v1)
        ? "兩邊選的設定內容完全一樣，兩台車會疊在一起。先把目前設定存成 A、改幾項之後再比較，或把一邊換成原廠。" : "";
      // 同一份操作時，橘車甩過頭（甩尾角超過 70°）或出界要說出來，並提示可以調高陀螺儀增益
      if (drive === "same" && !same.textContent) {
        var r1 = runs[1].r, bmax = 0;
        r1.frames.forEach(function (f) { bmax = Math.max(bmax, Math.abs(f.beta)); });
        var outR = r1.stats.crashed || r1.stats.maxOff > T.width / 2;
        if (bmax > 70 * D2R || outR) same.textContent = "橘車照同一份操作" + (bmax > 70 * D2R ? "甩過頭（最大甩尾角 " + (bmax / D2R).toFixed(0) + "°）" : "") +
          (outR ? (bmax > 70 * D2R ? "、" : "") + "出界" : "") + "：這組設定讓同樣的操作" + (bmax > 70 * D2R ? "甩太多" : "跑不住") + "。陀螺儀增益調高可以讓它穩一點" +
          (gyroPct >= 100 ? "（已經是 100%）" : "") + "。";
        else if (r1.stats.replayEnd != null && (!r1.lap || r1.stats.replayEnd < r1.lap)) same.textContent = "橘車比藍車慢，操作紀錄用完之後（" + r1.stats.replayEnd.toFixed(2) + " s）由駕駛接手開完。";
      }
      clock = reduce ? 4 : 0;
      views.forEach(function (v) { v.camState = null; });
      frame(clock);
    }

    // 兩台車各用了什麼：和原廠差幾項、哪幾項有算進模擬；設定改了之後標出圈速的變化
    function changesOf(which) {
      var v = valuesOf(which) || {}, fac = api.factory(), n = 0, off = [];
      p.groups.forEach(function (g) {
        if (g.name === "基本資料") return;
        g.items.forEach(function (it) {
          if (it.calc) return;
          if (String(v[it.id] == null ? "" : v[it.id]) === String(fac[it.id] == null ? "" : fac[it.id])) return;
          n++;
          if (SIM.USED.indexOf(it.id) < 0) off.push(it.name);
        });
      });
      return { n: n, off: off };
    }
    function lapText(x) { return x ? x.toFixed(2) + " s" : "沒通過"; }
    function syncInfo() {
      sync.textContent = "";
      ["left", "right"].forEach(function (key, i) {
        var which = state[key], c = changesOf(which), color = i ? "橘" : "藍";
        var txt = color + "（" + nameOf(which) + "）：" + (c.n ? "和原廠不同 " + c.n + " 項，" + (c.n - c.off.length) + " 項有算進模擬" : "和原廠完全一樣");
        if (c.off.length) txt += "；沒算進模擬：" + c.off.slice(0, 4).join("、") + (c.off.length > 4 ? " 等 " + c.off.length + " 項" : "");
        sync.appendChild(el("p", { class: "tv-sync-line tv-c" + i, text: txt }));
        // 設定和上一次不同（例如剛在設定頁改完回來）：標出重跑後的圈速
        var sig = JSON.stringify(valuesOf(which)), last = LAST[key];
        if (last && last.which === which && last.scene === scene && last.sig !== sig) {
          sync.appendChild(el("p", { class: "tv-flash", text: color + "色車用新的設定重跑了：通過時間 " + lapText(last.lap) + " → " + lapText(runs[i].r.lap) +
            "，彎中平均甩尾角 " + (last.beta / D2R).toFixed(1) + "° → " + (runs[i].r.stats.betaAvg / D2R).toFixed(1) + "°" }));
        }
        LAST[key] = { which: which, sig: sig, scene: scene, lap: runs[i].r.lap, beta: runs[i].r.stats.betaAvg };
      });
      if (state.left !== "current" && state.right !== "current") {
        var cur = JSON.stringify(api.values());
        if (cur !== JSON.stringify(valuesOf(state.left)) && cur !== JSON.stringify(valuesOf(state.right))) {
          sync.appendChild(el("p", { class: "tv-warn" }, [
            document.createTextNode("兩台車用的是「" + nameOf(state.left) + "」與「" + nameOf(state.right) + "」；在設定頁改的是「目前設定」，所以畫面不會跟著變。"),
            el("button", { type: "button", class: "btn btn-small", text: "橘色車改用目前設定",
              onclick: function () { state.right = "current"; savePref({ left: state.left, right: state.right }); refresh(); } })
          ]));
        }
      }
    }

    // A／B 兩組存檔
    function renderBank() {
      bank.textContent = "";
      ["A", "B"].forEach(function (name) {
        var s = api.setup(name);
        bank.appendChild(el("div", { class: "cp-slot" }, [
          el("span", { class: "cp-slot-name", text: name + (s ? "　" + stamp(s.at) + " 存" : "　未存") }),
          el("button", { type: "button", class: "btn btn-small", text: "目前設定存成 " + name, onclick: function () {
            if (s && !confirm("覆蓋已存的 " + name + "（" + stamp(s.at) + "）？")) return;
            api.saveSetup(name);
            refresh();
          } }),
          s ? el("button", { type: "button", class: "btn btn-small", text: "套用 " + name, onclick: function () {
            if (confirm("把 " + name + " 套用成目前設定？目前設定沒存起來的話會不見。")) api.applySetup(name);
          } }) : null
        ]));
      });
    }

    function at(r, t) {
      var fr = r.frames, i = Math.min(fr.length - 1, Math.max(0, Math.floor(t * 30)));
      return fr[i];
    }

    // snap：鏡頭直接對準（逐格前進後退時用），不做平滑跟隨
    function frame(t, snap) {
      var fs = runs.map(function (run) { return at(run.r, t); });
      // 胎痕：後輪中心的軌跡，取到這一格為止的最近 2.5 秒（75 格），往回退一格時胎痕也跟著退
      runs.forEach(function (run) {
        var fr = run.r.frames, i1 = Math.min(fr.length - 1, Math.max(0, Math.floor(t * 30))), b = run.par.b * CM;
        run.marks = [];
        for (var j = Math.max(0, i1 - 74); j <= i1; j++) {
          var f = fr[j];
          if (Math.abs(f.beta) > 0.12) run.marks.push(k.iso([f.x * CM - Math.cos(f.yaw) * b, f.y * CM - Math.sin(f.yaw) * b, 0.3], P));
          else if (run.marks.length) run.marks.push(null);
        }
      });
      var full = VW / (k.iso([360, 0, 0], P)[0] - k.iso([0, 0, 0], P)[0]) / 1.2;
      views.forEach(function (view) {
        view.gMarks.innerHTML = view.members.map(function (i) {
          var d = "", pen = false;
          runs[i].marks.forEach(function (q) { if (!q) { pen = false; return; } d += (pen ? "L" : "M") + fmt(q); pen = true; });
          return d ? '<path class="tv-mark tv-c' + i + '" d="' + d + '"/>' : "";
        }).join("");
        var cars = view.members.map(function (i) { return car(P, fs[i], runs[i].par, "tv-c" + i); });
        cars.sort(function (a2, b2) { return a2.key - b2.key; });
        view.gCars.innerHTML = cars.map(function (c) { return c.svg; }).join("");
        // 鏡頭：對準這個畫面裡車子的中點；兩台車時縮放讓兩台都在畫面裡（最近看 3.6 m 寬）
        var pts = view.members.map(function (i) { return k.iso([fs[i].x * CM, fs[i].y * CM, 0], P); });
        var cx = 0, cyy = 0;
        pts.forEach(function (q) { cx += q[0] / pts.length; cyy += q[1] / pts.length; });
        var z = full;
        if (pts.length > 1) {
          var spread = Math.max(Math.abs(pts[0][0] - pts[1][0]) / VW, Math.abs(pts[0][1] - pts[1][1]) / VH);
          z = clamp(Math.min(full, 0.7 / Math.max(spread, 0.01)), 1, full);
        }
        if (snap) view.camState = null;
        var cs = view.camState || (view.camState = { x: cx, y: cyy, z: z });
        cs.x += (cx - cs.x) * 0.18;
        cs.y += (cyy - cs.y) * 0.18;
        cs.z += (z - cs.z) * 0.08;
        view.cam.setAttribute("transform", "translate(" + (VW / 2).toFixed(1) + " " + (VH * 0.55).toFixed(1) + ") scale(" + cs.z.toFixed(3) + ") translate(" + (-cs.x).toFixed(1) + " " + (-cs.y).toFixed(1) + ")");
      });
      // 小地圖與數據
      fs.forEach(function (f, i) {
        mdots[i].setAttribute("cx", MX(f.x).toFixed(1));
        mdots[i].setAttribute("cy", MY(f.y).toFixed(1));
        ROWS.forEach(function (row, j) { liveCells[j][i].textContent = row[1](f); });
      });
      susFrame(fs, t);
      clockText.textContent = paused ? t.toFixed(2) + " s · 第 " + Math.floor(t * 30) + " 格" : t.toFixed(1) + " s";
    }

    // 動畫：兩台車同一個時鐘，都跑完一圈後停 1 秒再從頭開始
    var clock = 0, raf = 0, prev = 0, visible = true, paused = reduce, rate = 1;
    function endTime() { return Math.max.apply(null, runs.map(function (r) { return r.r.frames[r.r.frames.length - 1].t; })) + 1; }
    function tick(now) {
      raf = 0;
      if (paused || !visible) return;
      var dt = prev ? Math.min(0.1, (now - prev) / 1000) : 0;
      prev = now;
      clock += dt * rate;
      if (clock > endTime()) { clock = 0; views.forEach(function (v) { v.camState = null; }); }
      frame(clock);
      raf = root.requestAnimationFrame(tick);
    }
    function play() { if (!raf && !paused && visible) { prev = 0; raf = root.requestAnimationFrame(tick); } }
    // 暫停時才出現的逐格按鈕：一格是 1/30 秒（模擬輸出的間隔），按住會連續走
    function lastIdx() { return Math.max.apply(null, runs.map(function (r) { return r.r.frames.length - 1; })); }
    function step(n) {
      var i = clamp(Math.floor(clock * 30 + 1e-6) + n, 0, lastIdx());
      clock = i / 30 + 1e-4;
      frame(clock, true);
    }
    function stepButton(text, label, n) {
      var timer = null, repeat = null, held = false;
      function stop() { clearTimeout(timer); clearInterval(repeat); timer = repeat = null; }
      var b = el("button", { type: "button", class: "btn btn-small tv-step-btn", "aria-label": label, text: text });
      b.addEventListener("pointerdown", function (e) {
        if (e.button) return;
        held = false;
        timer = setTimeout(function () { held = true; step(n); repeat = setInterval(function () { step(n); }, 70); }, 400);
      });
      ["pointerup", "pointerleave", "pointercancel"].forEach(function (type) { b.addEventListener(type, stop); });
      b.addEventListener("click", function () { if (held) { held = false; return; } step(n); });
      b.addEventListener("contextmenu", function (e) { e.preventDefault(); });
      return b;
    }
    var stepRow = el("div", { class: "cp-timeline tv-step" }, [
      stepButton("−10", "退 10 格", -10), stepButton("‹ 退一格", "退一格", -1),
      stepButton("進一格 ›", "進一格", 1), stepButton("+10", "進 10 格", 10)
    ]);
    function setPaused(v) {
      paused = v;
      playBtn.textContent = paused ? "播放" : "暫停";
      stepRow.hidden = !paused;
      if (paused) frame(clock, false); else play();
    }
    playBtn.addEventListener("click", function () { setPaused(!paused); });
    speedBtn.addEventListener("click", function () { rate = rate === 1 ? 0.35 : 1; speedBtn.textContent = rate === 1 ? "慢動作" : "正常速度"; });
    if (reduce) playBtn.textContent = "播放";
    stepRow.hidden = !paused;

    var figure = el("figure", { class: "iso c3 tv" }, [
      el("div", { class: "c3-head" }, [el("span", { class: "c3-fig", text: "彎道模擬 · 兩組設定同場" }), clockText]),
      sceneBox,
      sceneNote,
      pickers,
      ctlBox,
      sync,
      same,
      stageBox,
      el("div", { class: "cp-timeline" }, [playBtn, speedBtn, modeBox]),
      stepRow,
      sus.box,
      live,
      summary,
      bank,
      el("details", { class: "fold tv-notes" }, [
        el("summary", { text: "這是怎麼算的（簡化模型，參數多為估計）" }),
        el("ul", { class: "fold-list" }, SIM.NOTES.concat([
          "「同一份操作」：橘車重播藍車的方向盤、油門、煞車，只有車上的陀螺儀會依車身轉得比藍車快或慢自動反打（照偏航角速度與車頭方向的差，增益 100% 約每 rad/s 反打 0.4 rad、每 rad 反打 2 rad，估計）。真人會再修正，所以甩過頭或推出去代表「這組設定讓同樣的操作變得不好開」，不代表一定開不了",
          "場地抓地力乘在四個輪胎的摩擦係數上；藍車的駕駛會跟著調整進彎與彎中的車速（√抓地力 倍），所以抓地力改了，兩台車還是開在差不多的邊緣上",
          "車身側傾與點頭在圖上放大 " + ATT + " 倍、懸吊即時圖的車高與行程放大 " + SUS_AMP + " 倍才看得出來，數據表與圖下的數字是實際算出來的值（mm）",
          "彎道是自己設計的（塑膠地磚，路寬 " + T.width + " m），不是特定場地；每一種都是直線約 4 m 進彎、出彎後再約 3 m。入彎從彎前 1 m 算到曲率接近最大，彎中是曲率最大的一段，出彎算到曲率退掉後 1 m",
          "進彎前直線的車速每一種彎道不同（太慢車子會抓地過彎不會甩尾、太快會衝出去），是用原廠值掃出來的"
        ]).map(function (t) { return el("li", { text: t }); }))
      ])
    ]);

    var io = root.IntersectionObserver ? new root.IntersectionObserver(function (es) {
      es.forEach(function (e) { e.target.__seen = e.isIntersecting; });
      visible = views.some(function (v) { return v.svg.__seen; });
      play();
    }) : null;
    buildStages();
    refresh();
    if (!io) play();
    document.addEventListener("visibilitychange", function () { visible = !document.hidden; play(); });
    api.onChange(refresh);
    return figure;
  }

  // 場地、路肩與車的畫法也給設定理論頁的兩車比較（js/theory-compare.js）用
  root.RCTrack = { mount: mount, parts: { venue: venue, curbs: curbs, car: car } };
})(typeof window !== "undefined" ? window : globalThis);
