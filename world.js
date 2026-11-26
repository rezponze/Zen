'use strict';
/*
 * The white world: a camera drifting along an endless winding path,
 * ink-line encounters that fade in out of the fog, and slow weather.
 * Everything is drawn as vector lines on a 2D canvas with a tiny 3D projection.
 */
const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const rnd = (a, b) => a + Math.random() * (b - a);

function mulberry(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash2(i, j) {
  let h = Math.imul(i, 374761393) + Math.imul(j, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function pathX(z) {
  return 26 * Math.sin(z * 0.0029) + 9 * Math.sin(z * 0.0071 + 1.7);
}
// The ground rises in gentle steps: within every 650 m stretch there may be one
// climb of 5-14 m over 170-290 m. It never descends, so the walk keeps ascending.
const RAMP_EVERY = 650;
const rampCache = [];
const extraRamps = []; // e.g. the final climb to the grand gate
function ramp(k) {
  if (!rampCache[k]) {
    const z0 = k * RAMP_EVERY + hash2(k, 912) * 250;
    const on = k > 0 && hash2(k, 911) < 0.7;
    rampCache[k] = { z0, z1: z0 + 170 + hash2(k, 913) * 120, rise: on ? 5 + hash2(k, 914) * 9 : 0 };
  }
  return rampCache[k];
}
const riseAt = (r, z) => r.rise * smooth(r.z0, r.z1, z);
function groundH(z) {
  if (z <= 0) return 0;
  const K = Math.floor(z / RAMP_EVERY);
  let h = 0;
  for (let k = 1; k <= K; k++) h += riseAt(ramp(k), z);
  for (const r of extraRamps) h += riseAt(r, z);
  return h;
}

function pathDX(z) {
  return 26 * 0.0029 * Math.cos(z * 0.0029) + 9 * 0.0071 * Math.cos(z * 0.0071 + 1.7);
}

const WEATHER = {
  clear: { mist: 0.12, rain: 0, wind: 0.1, snow: 0 },
  mist: { mist: 0.85, rain: 0, wind: 0.05, snow: 0 },
  breeze: { mist: 0.2, rain: 0, wind: 0.75, snow: 0 },
  drizzle: { mist: 0.4, rain: 0.35, wind: 0.15, snow: 0 },
  rain: { mist: 0.55, rain: 0.85, wind: 0.3, snow: 0 },
  snow: { mist: 0.5, rain: 0, wind: 0.12, snow: 0.75 },
};
const WEATHER_NEXT = {
  clear: ['mist', 'breeze', 'drizzle', 'snow', 'breeze'],
  mist: ['clear', 'drizzle', 'snow'],
  breeze: ['clear', 'drizzle', 'rain'],
  drizzle: ['rain', 'clear', 'mist'],
  rain: ['drizzle', 'breeze'],
  snow: ['mist', 'clear'],
};

const World = (() => {
  // warm gold lines on a dark umber world
  // ---------------- palettes ----------------
  // Each time you walk under a torii, the world's colours drift to the next palette.
  const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const mixc = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const mul = (a, k) => a.map(v => Math.min(255, v * k));
  const css = c => `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`;
  const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
  const WHITE = [255, 255, 255];
  // roles: sky top → mid → horizon, ground (bg), horizon light (glow), and line colours by kind of thing:
  // ink (path, gates, bench, bridge), flora (trees, grass), fauna (animals, birds), cool (water, stones, mountains, weather)
  // Dark palette colours used for lines are lifted toward white so they still read on the dark ground.
  function lift(c, minL = 120) {
    const L = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    return L >= minL ? c : mixc(c, WHITE, (minL - L) / (255 - L));
  }
  const pal = o => { const r = {}; for (const k in o) r[k] = Array.isArray(o[k]) ? o[k] : hex(o[k]); for (const k of ['flora', 'fauna', 'cool']) r[k] = lift(r[k]); return r; };
  const PALETTES = [
    pal({ top: '#120c08', mid: '#251810', hor: '#4a2f1b', bg: '#1d140e', glow: '#ffc482', ink: '#ecbf82', flora: '#e39a5c', fauna: '#f6dcae', cool: '#c9a27a' }), // gold
    pal({ top: mul(hex('#344e41'), 0.5), mid: '#3a5a40', hor: '#588157', bg: mul(hex('#344e41'), 0.6), glow: '#a3b18a', ink: '#ecbf82', flora: '#a3b18a', fauna: '#e3a85f', cool: '#588157' }),
    pal({ top: mul(hex('#450920'), 0.8), mid: '#a53860', hor: '#da627d', bg: mul(hex('#450920'), 0.75), glow: '#f9dbbd', ink: '#f9dbbd', flora: '#ffa5ab', fauna: '#da627d', cool: '#a53860' }),
    pal({ top: '#0f4c5c', mid: '#5f0f40', hor: '#9a031e', bg: mul(hex('#5f0f40'), 0.55), glow: '#fb8b24', ink: '#fb8b24', flora: '#e36414', fauna: '#9a031e', cool: '#0f4c5c' }),
    pal({ top: '#060608', mid: '#141518', hor: '#34353a', bg: '#0b0b0d', glow: '#f0c470', ink: '#dcaa52', flora: '#a4a6ad', fauna: '#e8b860', cool: '#7c7e86' }), // night: black, grey, gold
  ];
  const ROLE = {
    obelisk: 'cool', tree: 'flora', greattree: 'flora', pine: 'flora', grass: 'flora',
    deer: 'fauna', horse: 'fauna', fox: 'fauna', birds: 'fauna', butterflies: 'fauna', heron: 'fauna', fish: 'fauna',
    pond: 'cool', river: 'cool', stones: 'cool', cloud: 'cool', peak: 'cool', mountains: 'cool',
  };
  const COL = {};
  function setCols() { for (const r of ['ink', 'flora', 'fauna', 'cool']) COL[r] = css(PAL[r]); }
  let palIdx = 0, palFrom = PALETTES[0], palTo = PALETTES[0], palK = 1;
  const PAL = { ...PALETTES[0] };
  let INK = css(PAL.ink), BG = css(PAL.bg), DEEP = css(mul(PAL.bg, 0.62));
  setCols();
  function nextPalette() {
    palFrom = { ...PAL };
    palIdx = (palIdx + 1) % PALETTES.length;
    palTo = PALETTES[palIdx];
    palK = 0;
  }
  function updatePalette(dt) {
    if (palK >= 1) return;
    palK = Math.min(1, palK + dt / 3.5);
    const k = smooth(0, 1, palK);
    for (const r in PAL) PAL[r] = mixc(palFrom[r], palTo[r], k);
    INK = css(PAL.ink); BG = css(PAL.bg); DEEP = css(mul(PAL.bg, 0.62));
    setCols();
  }
  const SPAWN = 620;
  const WALK = 4.2; // walking speed, m/s
  const cam = { x: 0, y: 1.7, z: 0, yaw: 0, cy: 1, sy: 0 };
  const S = {
    W: 1, H: 1, F: 1, cx: 0, hy: 0, t: 0,
    speed: 0, speedTarget: 0, // standing still until the walk begins
    fade: 1, fadeTarget: 1, fadeTau: 3, climb: 0, // a flat veil until the first touch
    fogFar: 520,
    weather: { name: 'clear', cur: { ...WEATHER.clear }, tgt: { ...WEATHER.clear }, next: 90 },
    // time of day: 0 dusk → night → dawn → golden day → dusk, over DAY seconds
    tod: 0.02, todRate: 1 / 1800, night: 0, dawn: 0, sky: null,
    // hold to linger: the walk eases to a stop while pressed
    lingerT: 0, lingerK: 0, stepPh: 0, stepSide: 1,
    // optional breathing guide
    breath: { mode: null, t: 0, v: 0, phase: '', idx: -1, alpha: 0 },
  };
  const gaze = { x: 0, y: 0, tx: 0, ty: 0 };
  const pointer = { x: -1, y: -1, mouse: false, active: false };
  let objects = [], ripples = [], splashes = [], streaks = [];
  const rainP = [], snowP = [];
  let nextZ = 40, nextPeak = 60, recent = [], lastYaw = 0;
  const sky = { cloud: 4, birds: 14, mountains: 45 };

  // ---------------- projection ----------------
  function project(x, y, z) {
    const dx = x - cam.x, dz = z - cam.z;
    const rz = dx * cam.sy + dz * cam.cy;
    if (rz < 0.35) return null;
    const rx = dx * cam.cy - dz * cam.sy;
    const s = S.F / rz;
    // y is height above the local ground, which rises as the path climbs
    return { x: S.cx + rx * s, y: S.hy - (y + groundH(z) - cam.y) * s, s, d: rz };
  }
  function fogA(d) {
    const k = d / (S.fogFar * 0.42);
    return Math.exp(-Math.pow(k, 1.7)) * smooth(0.35, 2.5, d);
  }
  const side = r => (r() < 0.5 ? -1 : 1);
  const panOf = o => (o.sx == null ? 0 : clamp((o.sx - S.cx) / S.cx, -1, 1) * 0.85);
  // where a thing is, for spatial (HRTF) sound; null for things with no place (far ranges)
  function posOf(o) {
    if (o.type === 'mountains' || o.type === 'peak') return null;
    const z = o.zEnd ? clamp(cam.z + 15, o.z, o.zEnd) : o.z;
    const x = o.x || pathX(z) + (o.side || 0) * (o.off || 8);
    return { x, y: o.y || 1.2, z };
  }
  const sing = (o, kind, k, idx = 0) => Sound.play(kind, panOf(o), k, idx, posOf(o));

  function bbNew() { return [1e9, 1e9, -1e9, -1e9]; }
  function bbAdd(b, x0, y0, x1, y1) {
    if (x0 < b[0]) b[0] = x0; if (y0 < b[1]) b[1] = y0;
    if (x1 > b[2]) b[2] = x1; if (y1 > b[3]) b[3] = y1;
  }
  function bbPt(b, p, r = 4) { bbAdd(b, p.x - r, p.y - r, p.x + r, p.y + r); }
  function bbSet(o, b) { if (b[0] < b[2]) o.bbox = b; }

  // draw something in local metres (y up) at a projected point
  function stamp(ctx, o, p, aMul, fn) {
    const a = fogA(p.d) * aMul;
    if (a < 0.003) return false;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.scale(p.s, -p.s);
    ctx.globalAlpha = Math.min(1, a * (1 + o.excite * 0.6));
    const lw = (0.85 + Math.min(1, p.s / 160) + o.excite * 0.8) / p.s;
    ctx.lineWidth = lw;
    fn(ctx, lw, p);
    ctx.restore();
    return true;
  }
  function billboard(ctx, o, x, y, z, w, h, fn, aMul = 1) {
    const p = project(x, y, z);
    if (!p) return null;
    o.sx = p.x;
    stamp(ctx, o, p, aMul, fn);
    if (w) o.bbox = [p.x - w * p.s, p.y - h * p.s, p.x + w * p.s, p.y + 0.25 * p.s];
    return p;
  }
  function screenLW(p, o) { return 0.85 + Math.min(1, p.s / 160) + (o ? o.excite * 0.8 : 0); }

  // closed 3D polyline (or open) through projected points
  function poly3(ctx, pts, closed) {
    let started = false;
    for (let i = 0; i < pts.length; i++) {
      const p = project(pts[i][0], pts[i][1], pts[i][2]);
      if (!p) { started = false; continue; }
      if (!started) { ctx.moveTo(p.x, p.y); started = true; } else ctx.lineTo(p.x, p.y);
    }
    if (closed && started) {
      const p = project(pts[0][0], pts[0][1], pts[0][2]);
      if (p) ctx.lineTo(p.x, p.y);
    }
  }
  function seg3(ctx, ax, ay, az, bx, by, bz, b) {
    const p = project(ax, ay, az), q = project(bx, by, bz);
    if (!p || !q) return;
    ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y);
    if (b) { bbPt(b, p, 2); bbPt(b, q, 2); }
  }

  // ---------------- shared shapes ----------------
  function stonePts(r) { const a = []; for (let i = 0; i < 10; i++) a.push(0.82 + r() * 0.3); return a; }
  function drawStone(c, x, y, rad, sq, pts) {
    const n = pts.length, P = [];
    for (let k = 0; k < n; k++) {
      const th = (k / n) * TAU;
      P.push([x + Math.cos(th) * rad * pts[k], y + rad * sq + Math.sin(th) * rad * sq * pts[k]]);
    }
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    c.beginPath();
    let m = mid(P[n - 1], P[0]);
    c.moveTo(m[0], m[1]);
    for (let k = 0; k < n; k++) {
      const q = mid(P[k], P[(k + 1) % n]);
      c.quadraticCurveTo(P[k][0], P[k][1], q[0], q[1]);
    }
    c.closePath();
    c.fill(); c.stroke();
    // a faint facet line
    c.beginPath();
    c.moveTo(x - rad * 0.35, y + rad * sq * 1.25);
    c.quadraticCurveTo(x, y + rad * sq * 1.55, x + rad * 0.4, y + rad * sq * 1.2);
    c.globalAlpha *= 0.5; c.stroke(); c.globalAlpha *= 2;
  }

  function genBranch(r, depth, max, len) {
    const n = { l: len, a: 0, k: [], d: depth };
    if (depth < max) {
      const kids = depth === 0 ? 2 + (r() < 0.5 ? 1 : 0) : r() < 0.72 ? 2 : r() < 0.5 ? 1 : 3;
      const spread = 0.32 + r() * 0.42;
      for (let i = 0; i < kids; i++) {
        const c = genBranch(r, depth + 1, max, len * (0.66 + r() * 0.14));
        c.a = kids === 1 ? (r() - 0.5) * 0.4 : lerp(-spread, spread, i / (kids - 1)) + (r() - 0.5) * 0.25;
        n.k.push(c);
      }
    }
    return n;
  }
  function drawBranch(c, n, sway, ph, max, lw, blossom) {
    c.save();
    c.rotate(n.a + sway * Math.sin(S.t * 1.1 + ph + n.d * 0.7) * (n.d / max));
    c.lineWidth = lw * (1 + (max - n.d) * 0.5);
    c.beginPath(); c.moveTo(0, 0); c.lineTo(0, n.l); c.stroke();
    c.translate(0, n.l);
    if (!n.k.length && blossom) {
      c.lineWidth = lw;
      c.beginPath(); c.arc(0, 0.06, 0.07, 0, TAU); c.stroke();
    }
    for (const k of n.k) drawBranch(c, k, sway, ph, max, lw, blossom);
    c.restore();
  }

  function ground3(ctx, cx, cz, rx, rz, n = 40, b) {
    let started = false;
    for (let k = 0; k <= n; k++) {
      const th = (k / n) * TAU;
      const p = project(cx + Math.cos(th) * rx, 0, cz + Math.sin(th) * rz);
      if (!p) { started = false; continue; }
      if (b) bbPt(b, p, 0);
      if (!started) { ctx.moveTo(p.x, p.y); started = true; } else ctx.lineTo(p.x, p.y);
    }
  }

  // ---------------- encounter types ----------------
  const T = {};

  T.tree = {
    trig: 34,
    init(o, r) {
      o.side = side(r);
      o.off = r() < 0.25 ? 18 + r() * 30 : 4 + r() * 12;
      o.x = pathX(o.z) + o.side * o.off;
      o.max = 5 + (r() < 0.5 ? 1 : 0);
      o.root = genBranch(r, 0, o.max, 1.8 + r() * 1.1);
      o.root.a = (r() - 0.5) * 0.08;
      o.ph = r() * TAU;
      o.blossom = r() < 0.3;
      // a rare moment: someone sitting quietly under the tree
      if (r() < 0.05 && o.off < 16) { o.monk = true; o.sound = 'monk'; }
    },
    draw(ctx, o) {
      if (o.monk) gateGlow(ctx, o, o.x - o.side * 0.9, o.z - 0.6, 0.28);
      billboard(ctx, o, o.x, 0, o.z, 4.4, 9.2, (c, lw) => {
        const sway = 0.025 + S.weather.cur.wind * 0.1 + o.excite * 0.14;
        drawBranch(c, o.root, sway, o.ph, o.max, lw, o.blossom);
        if (o.monk) drawSitter(c, -o.side * 0.9, lw, o.ph);
      });
    },
  };

  // a figure sitting cross-legged, breathing slowly, with a faint halo
  function drawSitter(c, x, lw, ph) {
    const br = 1 + 0.02 * Math.sin(S.t * 0.75 + ph);
    c.save();
    c.translate(x, 0);
    c.fillStyle = BG;
    const g = c.globalAlpha;
    c.globalAlpha = g * 0.35;
    c.beginPath(); c.arc(0, 0.86 * br, 0.3, 0, TAU); c.stroke();
    c.globalAlpha = g * 0.18;
    c.beginPath(); c.arc(0, 0.86 * br, 0.42, 0, TAU); c.stroke();
    c.globalAlpha = g;
    // crossed legs
    shape(c, [[-0.46, 0.04], [-0.3, 0.16], [0, 0.2], [0.3, 0.16], [0.46, 0.04], [0.2, -0.01], [-0.2, -0.01]]);
    // torso, rising and falling with the breath
    shape(c, [[-0.2, 0.14], [-0.23, 0.42 * br], [-0.19, 0.66 * br], [-0.07, 0.72 * br], [0.07, 0.72 * br], [0.19, 0.66 * br], [0.23, 0.42 * br], [0.2, 0.14]]);
    // hands resting in the lap
    c.beginPath(); c.ellipse(0, 0.2, 0.09, 0.045, 0, 0, TAU); c.fill(); c.stroke();
    // head
    c.beginPath(); c.arc(0, 0.86 * br, 0.105, 0, TAU); c.fill(); c.stroke();
    c.restore();
  }

  // a great old tree: a broad crown on a thick trunk, flaring roots, set back from the path
  function genGreat(r, depth, max, len) {
    const n = { l: len, a: 0, k: [], d: depth };
    if (depth < max) {
      const kids = depth === 0 ? 3 : depth < 3 ? (r() < 0.6 ? 3 : 2) : r() < 0.75 ? 2 : r() < 0.5 ? 1 : 3;
      const spread = depth === 0 ? 0.75 + r() * 0.25 : 0.38 + r() * 0.4;
      for (let i = 0; i < kids; i++) {
        const c = genGreat(r, depth + 1, max, len * (depth === 0 ? 0.6 + r() * 0.1 : 0.72 + r() * 0.1));
        c.a = kids === 1 ? (r() - 0.5) * 0.4 : lerp(-spread, spread, i / (kids - 1)) + (r() - 0.5) * 0.22;
        n.k.push(c);
      }
    }
    return n;
  }
  T.greattree = {
    trig: 60, sound: 'tree',
    init(o, r) {
      o.side = side(r);
      o.off = 10 + r() * 22;
      o.x = pathX(o.z) + o.side * o.off;
      o.max = 6;
      o.scale = 2.3 + r() * 0.8; // scale: these stand 14 to 20 metres tall
      o.root = genGreat(r, 0, o.max, 1.9 + r() * 0.5);
      o.root.a = (r() - 0.5) * 0.06;
      o.ph = r() * TAU;
      o.blossom = r() < 0.2;
      o.roots = [];
      for (let i = 0; i < 5; i++) o.roots.push({ dx: (i / 4 - 0.5) * 1.5 + (r() - 0.5) * 0.2, len: 0.5 + r() * 0.5, up: 0.25 + r() * 0.2 });
    },
    draw(ctx, o) {
      const k = o.scale;
      billboard(ctx, o, o.x, 0, o.z, 6 * k, 7.6 * k, (c, lw) => {
        c.scale(k, k);
        const l = lw / k * 1.35;
        const sway = 0.012 + S.weather.cur.wind * 0.05 + o.excite * 0.08;
        // roots flaring into the ground
        c.lineWidth = l * 2.4;
        c.beginPath();
        for (const rt of o.roots) {
          const x0 = rt.dx * 0.25;
          c.moveTo(x0, rt.up); c.quadraticCurveTo(rt.dx * 0.55, 0.06, rt.dx * (0.6 + rt.len), 0);
        }
        c.stroke();
        drawBranch(c, o.root, sway, o.ph, o.max, l, o.blossom);
      });
    },
  };

  T.pine = {
    trig: 34, sound: 'pine',
    init(o, r) {
      o.side = side(r);
      o.off = r() < 0.3 ? 16 + r() * 30 : 4 + r() * 10;
      o.x = pathX(o.z) + o.side * o.off;
      o.h = 6.5 + r() * 6; o.w0 = 1.5 + r() * 0.9; o.ph = r() * TAU;
      const n = 6 + ((r() * 4) | 0);
      o.tiers = [];
      for (let i = 0; i < n; i++) {
        const f = i / n;
        const t = { y: o.h * (0.2 + 0.74 * f), w: o.w0 * (1 - f * 0.92) * (0.85 + r() * 0.3), droop: 0.28 + r() * 0.22, nd: [] };
        // needles hanging from each bough
        const k = 3 + ((t.w * 3) | 0);
        for (let j = 1; j <= k; j++) t.nd.push({ u: j / (k + 1), l: 0.16 + r() * 0.14 });
        t.wl = t.w * (0.9 + r() * 0.2); t.wr = t.w * (0.9 + r() * 0.2);
        o.tiers.push(t);
      }
    },
    draw(ctx, o) {
      billboard(ctx, o, o.x, 0, o.z, o.w0 + 0.3, o.h, (c, lw) => {
        const sw = (0.04 + S.weather.cur.wind * 0.18 + o.excite * 0.2) * Math.sin(S.t * 1.2 + o.ph);
        const top = o.h * 1.04;
        // trunk, flaring a little at the foot
        c.lineWidth = lw * 2.4;
        c.beginPath(); c.moveTo(0, 0); c.lineTo(sw * top * 0.5, top); c.stroke();
        c.lineWidth = lw * 1.2;
        c.beginPath(); c.moveTo(-0.35, 0); c.quadraticCurveTo(-0.05, 0.08, 0, 0.5); c.moveTo(0.35, 0); c.quadraticCurveTo(0.05, 0.08, 0, 0.5); c.stroke();
        // boughs: each tier sweeps out and droops, with needles hanging below
        c.lineWidth = lw;
        c.beginPath();
        for (const t of o.tiers) {
          const tx = sw * top * 0.5 * (t.y / top);
          const yb = t.y + o.h * 0.07;
          for (const [s, w] of [[-1, t.wl], [1, t.wr]]) {
            const ex = tx + s * w, ey = t.y - t.droop;
            c.moveTo(tx, yb); c.quadraticCurveTo(tx + s * w * 0.55, yb, ex, ey);
            for (const nd of t.nd) {
              const u = nd.u, it = 1 - u;
              const px = it * it * tx + 2 * it * u * (tx + s * w * 0.55) + u * u * ex;
              const py = it * it * yb + 2 * it * u * yb + u * u * ey;
              c.moveTo(px, py); c.lineTo(px + s * nd.l * 0.35, py - nd.l);
            }
          }
        }
        // the leader at the very top
        const lx = sw * top * 0.5;
        c.moveTo(lx, top); c.lineTo(lx - 0.18, top - 0.45); c.moveTo(lx, top); c.lineTo(lx + 0.18, top - 0.45);
        c.stroke();
      });
    },
  };

  // a standing stone obelisk: tapered shaft, pointed cap, a low plinth
  T.obelisk = {
    trig: 22, sound: 'stones',
    init(o, r) {
      o.side = side(r);
      o.off = 3 + r() * 1.4;
      o.x = pathX(o.z) + o.side * o.off;
      o.h = 3.2 + r() * 2.2; o.w = 0.34 + r() * 0.12; o.lean = (r() - 0.5) * 0.03;
      o.cracks = [];
      for (let i = 0; i < 2; i++) o.cracks.push({ y: 0.2 + r() * 0.6, l: 0.1 + r() * 0.2, s: r() < 0.5 ? -1 : 1 });
    },
    draw(ctx, o) {
      billboard(ctx, o, o.x, 0, o.z, o.w * 2.6, o.h + 0.6, (c, lw) => {
        const h = o.h, w = o.w, tw = w * 0.62, cap = w * 1.25;
        c.rotate(o.lean);
        c.fillStyle = BG;
        // plinth: two steps
        c.beginPath();
        c.rect(-w * 1.9, 0, w * 3.8, 0.18); c.rect(-w * 1.45, 0.18, w * 2.9, 0.16);
        c.fill(); c.stroke();
        // shaft with the near edge showing two faces
        c.beginPath();
        c.moveTo(-w, 0.34); c.lineTo(-tw, h); c.lineTo(0, h + cap); c.lineTo(tw, h); c.lineTo(w, 0.34); c.closePath();
        c.fill(); c.stroke();
        c.beginPath();
        c.moveTo(w * 0.18, 0.34); c.lineTo(tw * 0.18, h); c.lineTo(0, h + cap);
        c.moveTo(-tw, h); c.lineTo(tw, h);
        c.globalAlpha *= 0.55; c.stroke();
        // weathering: a couple of hairline cracks
        c.beginPath();
        for (const k of o.cracks) {
          const y = 0.34 + (h - 0.34) * k.y, x = k.s * lerp(w, tw, k.y);
          c.moveTo(x, y); c.lineTo(x - k.s * k.l, y - k.l * 0.6); c.lineTo(x - k.s * k.l * 1.4, y - k.l * 0.4);
        }
        c.globalAlpha *= 0.7; c.stroke();
      });
    },
  };

  T.stones = {
    trig: 18,
    init(o, r) {
      o.side = side(r); o.off = 3.2 + r() * 6;
      o.x = pathX(o.z) + o.side * o.off;
      o.st = [];
      const n = 3 + ((r() * 4) | 0);
      for (let i = 0; i < n; i++) o.st.push({ dx: (r() - 0.5) * 3, rad: 0.12 + r() * 0.45, sq: 0.5 + r() * 0.3, pts: stonePts(r) });
      o.st.sort((a, b) => a.rad - b.rad);
    },
    draw(ctx, o) {
      billboard(ctx, o, o.x, 0, o.z, 2, 1, c => { c.fillStyle = BG; for (const s of o.st) drawStone(c, s.dx, 0, s.rad, s.sq, s.pts); });
    },
  };

  function drawGrandTorii(c, lw, sway) {
    // pillars with base sleeves
    c.lineWidth = lw * 3.2;
    c.beginPath();
    c.moveTo(-2.62, 0); c.lineTo(-2.42, 4.75);
    c.moveTo(2.62, 0); c.lineTo(2.42, 4.75);
    c.stroke();
    c.lineWidth = lw * 1.3;
    c.beginPath();
    for (const x of [-2.62, 2.62]) { c.rect(x - 0.3, 0, 0.6, 0.42); c.moveTo(x - 0.3, 0.3); c.lineTo(x + 0.3, 0.3); }
    c.stroke();
    // tie beam passing through the pillars, plaque, double upturned lintel
    c.lineWidth = lw * 1.5;
    c.beginPath();
    c.moveTo(-3.35, 3.82); c.lineTo(3.35, 3.82);
    c.moveTo(-3.35, 4.12); c.lineTo(3.35, 4.12);
    c.moveTo(-3.35, 3.82); c.lineTo(-3.35, 4.12); c.moveTo(3.35, 3.82); c.lineTo(3.35, 4.12);
    c.rect(-0.38, 4.2, 0.76, 0.62); c.rect(-0.3, 4.27, 0.6, 0.48);
    c.moveTo(-4.05, 4.92); c.quadraticCurveTo(0, 4.62, 4.05, 4.92);
    c.moveTo(-4.4, 5.38); c.quadraticCurveTo(0, 4.92, 4.4, 5.38);
    c.moveTo(-4.4, 5.38); c.quadraticCurveTo(-4.25, 5.05, -4.05, 4.92);
    c.moveTo(4.4, 5.38); c.quadraticCurveTo(4.25, 5.05, 4.05, 4.92);
    c.moveTo(-4.6, 5.62); c.quadraticCurveTo(0, 5.08, 4.6, 5.62);
    c.moveTo(-4.6, 5.62); c.lineTo(-4.4, 5.38); c.moveTo(4.6, 5.62); c.lineTo(4.4, 5.38);
    c.stroke();
    // shimenawa rope with hanging paper streamers
    c.lineWidth = lw * 1.2;
    c.beginPath();
    c.moveTo(-2.45, 3.55); c.quadraticCurveTo(0, 2.95, 2.45, 3.55);
    c.moveTo(-2.45, 3.42); c.quadraticCurveTo(0, 2.82, 2.45, 3.42);
    for (let i = 1; i < 16; i++) {
      const t = i / 16, x = lerp(-2.45, 2.45, t), y = 3.48 - 1.2 * t * (1 - t) * 1.0;
      c.moveTo(x - 0.06, y + 0.07); c.lineTo(x + 0.06, y - 0.07);
    }
    c.stroke();
    c.lineWidth = lw;
    for (const x0 of [-1.3, -0.45, 0.45, 1.3]) {
      const t = (x0 + 2.45) / 4.9, y0 = 3.42 - 1.2 * t * (1 - t);
      const sw = Math.sin(S.t * 1.3 + x0 * 2) * 0.05 * (1 + sway);
      c.beginPath();
      c.moveTo(x0, y0);
      for (let k = 1; k <= 4; k++) c.lineTo(x0 + (k % 2 ? 0.14 : 0) + sw * k * 0.5, y0 - k * 0.2);
      c.stroke();
    }
  }

  // a warm light behind a gate and the low stone platform it stands on
  function gateGlow(ctx, o, x, z, scale) {
    const p = project(x, 2.6 * scale, z);
    if (!p) return;
    const a = fogA(p.d);
    if (a < 0.01) return;
    const r = 5.5 * scale * p.s;
    const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
    g.addColorStop(0, rgba(PAL.glow, 0.35));
    g.addColorStop(0.4, rgba(PAL.glow, 0.12));
    g.addColorStop(1, rgba(PAL.glow, 0));
    ctx.globalAlpha = Math.min(1, a * (1 + o.excite + (o.lit || 0) * 1.3)) * (o.fi ?? 1);
    ctx.fillStyle = g;
    ctx.fillRect(p.x - r, p.y - r, r * 2, r * 2);
    ctx.fillStyle = BG;
  }
  function platform(ctx, o, x, z, w, d, h) {
    const p = project(x, 0, z);
    if (!p) return;
    const a = fogA(p.d) * (o.fi ?? 1);
    if (a < 0.01) return;
    const lit = o.lit || 0;
    if (lit > 0.01) {
      // the stone lights up from within as you come to it
      const q = [[-w, -d], [w, -d], [w, d], [-w, d]].map(([u, v]) => project(x + u, h, z + v));
      if (q.every(Boolean)) {
        ctx.globalAlpha = a * lit * 0.32;
        ctx.fillStyle = css(PAL.glow);
        ctx.beginPath(); q.forEach((P, i) => (i ? ctx.lineTo(P.x, P.y) : ctx.moveTo(P.x, P.y))); ctx.closePath(); ctx.fill();
        ctx.fillStyle = BG;
      }
    }
    ctx.globalAlpha = Math.min(1, a * (0.8 + lit * 0.5));
    ctx.lineWidth = screenLW(p, o) * (0.8 + lit * 0.6);
    ctx.beginPath();
    for (const y of [0, h]) {
      seg3(ctx, x - w, y, z - d, x + w, y, z - d); seg3(ctx, x + w, y, z - d, x + w, y, z + d);
      seg3(ctx, x + w, y, z + d, x - w, y, z + d); seg3(ctx, x - w, y, z + d, x - w, y, z - d);
    }
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) seg3(ctx, x + sx * w, 0, z + sz * d, x + sx * w, h, z + sz * d);
    ctx.stroke();
  }

  T.gate = {
    trig: 22,
    init(o) { o.x = pathX(o.z); o.lit = 0; o.row = 0; },
    update(o, dt) {
      const d = o.z - cam.z;
      // lights up together with its bell; a row of gates lights one by one
      if (d < T.gate.trig) o.lit = Math.min(1, o.lit + dt * 1.6);
      if (!o.under && d < 0) { o.under = true; nextPalette(); }
      // a rare moment: a paper lantern drifts up from a gate far ahead
      if (!o.lchk && d < 130) { o.lchk = true; if (Math.random() < 0.1) { const l = spawn('lantern', o.z + 0.5); l.x = o.x + rnd(-0.8, 0.8); } }
    },
    draw(ctx, o) {
      o.fi = o.born != null ? smooth(0, 3, S.t - o.born) : 1;
      gateGlow(ctx, o, o.x, o.z, 1);
      platform(ctx, o, o.x, o.z, 3.4, 1.3, 0.35);
      billboard(ctx, o, o.x, 0.35, o.z, 4.2, 5.8, (c, lw) => {
        c.lineWidth = lw * 3;
        c.beginPath();
        c.moveTo(-2.6, 0); c.lineTo(-2.45, 4.7);
        c.moveTo(2.6, 0); c.lineTo(2.45, 4.7);
        c.stroke();
        c.lineWidth = lw * 1.4;
        c.beginPath();
        c.moveTo(-3.2, 3.85); c.lineTo(3.2, 3.85);
        c.moveTo(-3.2, 4.1); c.lineTo(3.2, 4.1);
        c.moveTo(0, 4.1); c.lineTo(0, 4.75);
        c.moveTo(-3.9, 4.85); c.quadraticCurveTo(0, 4.62, 3.9, 4.85);
        c.moveTo(-4.15, 5.2); c.quadraticCurveTo(0, 4.85, 4.15, 5.2);
        c.moveTo(-4.15, 5.2); c.lineTo(-3.9, 4.85);
        c.moveTo(4.15, 5.2); c.lineTo(3.9, 4.85);
        c.stroke();
      }, o.fi);
    },
  };

  T.bench = {
    trig: 16,
    init(o, r) { o.side = side(r); o.x = pathX(o.z) + o.side * 3.4; },
    draw(ctx, o) {
      const p = project(o.x, 0, o.z);
      if (!p) return;
      o.sx = p.x;
      const a = fogA(p.d);
      if (a < 0.003) return;
      const s = o.side, x = o.x, z = o.z, b = bbNew();
      ctx.globalAlpha = Math.min(1, a * (1 + o.excite * 0.6));
      ctx.lineWidth = screenLW(p, o);
      ctx.beginPath();
      const L = (ax, ay, az, bx, by, bz) => seg3(ctx, x + ax * s, ay, z + az, x + bx * s, by, z + bz, b);
      L(0, 0.45, -0.9, 0, 0.45, 0.9); L(0.45, 0.45, -0.9, 0.45, 0.45, 0.9);
      for (const e of [-0.9, 0.9]) L(0, 0.45, e, 0.45, 0.45, e);
      for (const e of [-0.78, 0.78]) {
        L(0, 0, e, 0, 0.45, e); L(0.45, 0, e, 0.45, 0.45, e);
        L(0.45, 0.45, e, 0.52, 0.98, e);
      }
      L(0.48, 0.72, -0.9, 0.48, 0.72, 0.9); L(0.52, 0.95, -0.9, 0.52, 0.95, 0.9);
      ctx.stroke();
      bbSet(o, b);
    },
  };

  T.bridge = {
    trig: 22,
    init(o, r) { o.x = pathX(o.z); o.ph = r() * TAU; o.sw = 2.3; o.zEnd = o.z + 4; },
    draw(ctx, o) {
      const pc = project(o.x, 0, o.z);
      if (pc) o.sx = pc.x;
      const b = bbNew();
      // the stream crossing under the path
      ctx.lineWidth = 1;
      for (const bank of [-1, 1]) {
        let prev = null;
        for (let xx = -46; xx <= 46; xx += 1.5) {
          const z = o.z + bank * 2.6 + 0.35 * Math.sin(xx * 0.25 + o.ph + bank);
          const p = project(o.x + xx, 0, z);
          if (p && prev) {
            const a = fogA(p.d) * (1 - smooth(22, 46, Math.abs(xx))) * 0.8;
            if (a > 0.004) { ctx.globalAlpha = a; ctx.beginPath(); ctx.moveTo(prev.x, prev.y); ctx.lineTo(p.x, p.y); ctx.stroke(); }
          }
          prev = p;
        }
      }
      for (let k = 0; k < 26; k++) {
        const xx = ((k * 3.7 + S.t * 1.3) % 90) - 45;
        const z = o.z + (hash2(k, 5) - 0.5) * 3.6;
        const p = project(o.x + xx, 0, z), q = project(o.x + xx + 0.9, 0, z);
        if (!p || !q) continue;
        const a = fogA(p.d) * (1 - smooth(18, 44, Math.abs(xx))) * 0.45;
        if (a < 0.004) continue;
        ctx.globalAlpha = a; ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
      }
      // arched bridge with railings
      if (!pc) return;
      const a = fogA(pc.d);
      if (a < 0.003) return;
      ctx.globalAlpha = Math.min(1, a * (1 + o.excite * 0.6));
      ctx.lineWidth = screenLW(pc, o);
      ctx.beginPath();
      for (const s of [-1, 1]) {
        const x = o.x + s * o.sw, deck = [], rail = [];
        for (let i = 0; i <= 12; i++) {
          const dz = -3.6 + i * 0.6;
          const y = 0.5 * Math.cos((Math.PI * dz) / 7.2);
          deck.push([x, y, o.z + dz]); rail.push([x, y + 0.95, o.z + dz]);
          if (i % 2 === 0) seg3(ctx, x, y, o.z + dz, x, y + 0.95, o.z + dz, b);
        }
        poly3(ctx, deck); poly3(ctx, rail);
      }
      ctx.stroke();
      bbSet(o, b);
    },
  };

  // ---------------- animals ----------------
  // Animals are drawn from real proportions in metres (facing +x, y up):
  // smooth contour outlines, jointed tapered legs, and walk / trot gaits.

  // smooth outline through points (Catmull-Rom as cubic Béziers)
  function crPath(c, pts, closed) {
    const n = pts.length;
    const g = i => (closed ? pts[(i + n) % n] : pts[Math.max(0, Math.min(n - 1, i))]);
    c.moveTo(pts[0][0], pts[0][1]);
    const segs = closed ? n : n - 1;
    for (let i = 0; i < segs; i++) {
      const p0 = g(i - 1), p1 = g(i), p2 = g(i + 1), p3 = g(i + 2);
      c.bezierCurveTo(p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6,
        p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6, p2[0], p2[1]);
    }
    if (closed) c.closePath();
  }
  function shape(c, pts) { c.beginPath(); crPath(c, pts, true); c.fill(); c.stroke(); }
  // low-poly facets: faint chords across a contour, like a triangulated wireframe
  function facets(c, pts, k = 0.3) {
    const n = pts.length, a0 = c.globalAlpha;
    c.globalAlpha = a0 * k;
    c.beginPath();
    for (let i = 0; i < n; i++) {
      for (const j of [3, 5]) {
        const q = pts[(i + j) % n];
        if ((i * 7 + j) % 3 === 0) continue;
        c.moveTo(pts[i][0], pts[i][1]); c.lineTo(q[0], q[1]);
      }
    }
    c.stroke();
    c.globalAlpha = a0;
  }
  function curve(c, pts, k = 1) {
    const a0 = c.globalAlpha; c.globalAlpha = a0 * k;
    c.beginPath(); crPath(c, pts, false); c.stroke();
    c.globalAlpha = a0;
  }
  function inkDot(c, x, y, rx, ry, rot = 0) {
    const f = c.fillStyle; c.fillStyle = c.strokeStyle;
    c.beginPath(); c.ellipse(x, y, rx, ry, rot, 0, TAU); c.fill();
    c.fillStyle = f;
  }
  function tufts(c, pts, len, ang, k = 0.5) {
    const a0 = c.globalAlpha; c.globalAlpha = a0 * k;
    c.beginPath();
    for (const [x, y] of pts) { c.moveTo(x, y); c.lineTo(x + Math.sin(ang) * len, y - Math.cos(ang) * len); }
    c.stroke();
    c.globalAlpha = a0;
  }
  const add = (p, v, k = 1) => [p[0] + v[0] * k, p[1] + v[1] * k];
  const lerp2 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];

  // A tapered limb hanging from (x, y). Angles: 0 = straight down, + = forward.
  // ws are widths at each joint; foot 'hoof' or 'paw'; dark = joint from which the leg is inked.
  function limb(c, x, y, angs, lens, ws, foot, dark) {
    const P = [[x, y]];
    for (let i = 0; i < lens.length; i++) { const p = P[i]; P.push([p[0] + Math.sin(angs[i]) * lens[i], p[1] - Math.cos(angs[i]) * lens[i]]); }
    const back = [], front = [];
    for (let i = 0; i < P.length; i++) {
      const a = i === 0 ? angs[0] : i === P.length - 1 ? angs[angs.length - 1] : (angs[i - 1] + angs[i]) / 2;
      const nx = Math.cos(a) * ws[i] / 2, ny = Math.sin(a) * ws[i] / 2;
      back.push([P[i][0] - nx, P[i][1] - ny]); front.push([P[i][0] + nx, P[i][1] + ny]);
    }
    const E = P[P.length - 1], we = ws[ws.length - 1];
    const toe = foot === 'hoof'
      ? [[E[0] - we * 0.6, E[1] - we * 0.95], [E[0] + we * 0.85, E[1] - we * 0.95]]
      : [[E[0] - we * 0.45, E[1] - we * 0.55], [E[0] + we * 1.0, E[1] - we * 0.5]];
    shape(c, [...back, ...toe, ...front.slice().reverse()]);
    if (foot === 'hoof') {
      const b = back[back.length - 1], f = front[front.length - 1];
      c.beginPath(); c.moveTo(b[0], b[1]); c.lineTo(f[0], f[1]); c.stroke();
    }
    if (dark != null) {
      const fs = c.fillStyle, a0 = c.globalAlpha;
      c.fillStyle = c.strokeStyle; c.globalAlpha = a0 * 0.75;
      c.beginPath(); crPath(c, [...back.slice(dark), ...toe, ...front.slice(dark).reverse()], true); c.fill();
      c.fillStyle = fs; c.globalAlpha = a0;
    }
    // a hint of the joint (knee / hock)
    if (P.length > 2) curve(c, [add(P[1], [-ws[1] * 0.3, ws[1] * 0.2]), add(P[1], [ws[1] * 0.15, -ws[1] * 0.1])], 0.4);
    return P;
  }

  // leg angles through a stride: ph is the leg's phase, amp 0 (standing) .. 1 (walking)
  function gait(fore, ph, amp) {
    const u = Math.sin(ph) * amp, lift = Math.max(0, Math.cos(ph)) * amp;
    return fore
      ? [u * 0.32, u * 0.32 - lift * 0.95, u * 0.32 - lift * 1.25 + 0.28]
      : [-0.45 + u * 0.28, 0.05 + u * 0.28 - lift * 0.55, 0.35 + u * 0.28 - lift * 0.8];
  }

  // the neck as a filled tube from its base to the head; only its two sides are stroked
  function neck(c, topBase, botBase, H, a, wTop, wMid, wHead) {
    const perp = [-Math.sin(a), Math.cos(a)];
    const mid = lerp2(lerp2(topBase, botBase, 0.5), H, 0.5);
    const top = [topBase, add(mid, perp, wMid), add(H, perp, wHead)];
    const bot = [botBase, add(mid, perp, -wMid * 1.05), add(H, perp, -wHead * 0.95)];
    c.beginPath(); crPath(c, [...top, ...bot.slice().reverse()], true); c.fill();
    curve(c, top); curve(c, bot);
    return { top, bot, perp };
  }

  function ear(c, x, y, ang, len, w, inner = true) {
    c.save(); c.translate(x, y); c.rotate(ang);
    c.beginPath();
    c.moveTo(-w * 0.5, 0);
    c.quadraticCurveTo(-w * 0.85, len * 0.55, -w * 0.05, len);
    c.quadraticCurveTo(w * 0.75, len * 0.5, w * 0.5, 0);
    c.closePath(); c.fill(); c.stroke();
    if (inner) curve(c, [[0, len * 0.12], [-w * 0.1, len * 0.5], [-w * 0.05, len * 0.8]], 0.5);
    c.restore();
  }

  // occasional unhurried walks between periods of standing still
  function amble(o, dt, speed, stride) {
    o.wt -= dt;
    if (o.wt < 0) {
      o.walking = !o.walking;
      o.wt = o.walking ? rnd(2.5, 6) : rnd(4, 11);
      if (o.walking && Math.random() < 0.3) o.dir *= -1;
    }
    o.mv += ((o.walking ? 1 : 0) - o.mv) * Math.min(1, dt * 1.5);
    o.x += o.dir * speed * o.mv * o.sc * dt;
    o.ph += dt * speed * o.mv * stride;
  }
  function headCycle(o, dt, up, down) {
    o.next -= dt;
    if (o.walking) o.tgt = up * 0.55;
    else if (o.next < 0) { o.tgt = o.tgt < 0 ? up : down; o.next = o.tgt < 0 ? rnd(5, 11) : rnd(3, 7); }
    o.head += (o.tgt - o.head) * Math.min(1, dt * 1.5);
    o.ear = Math.sin(S.t * 0.7 + o.seed) * 0.08;
  }
  const LEGS4 = [0, Math.PI / 2, Math.PI, Math.PI * 1.5]; // walk: near-hind, near-fore, far-hind, far-fore

  // ----- deer -----
  const DEER_BODY = [[0.58, 0.94], [0.53, 0.74], [0.4, 0.62], [0.15, 0.58], [-0.12, 0.59], [-0.34, 0.63], [-0.5, 0.67],
    [-0.63, 0.8], [-0.66, 0.97], [-0.58, 1.09], [-0.36, 1.12], [-0.06, 1.06], [0.2, 1.09], [0.4, 1.15], [0.54, 1.1]];
  const DEER_HEAD = [[-0.07, 0.02], [-0.04, 0.08], [0.06, 0.09], [0.17, 0.065], [0.27, 0.035], [0.315, 0.0],
    [0.3, -0.035], [0.24, -0.05], [0.12, -0.06], [0.0, -0.07], [-0.07, -0.03]];

  function drawDeer(c, o, lw) {
    const a0 = c.globalAlpha;
    c.fillStyle = BG;
    const fl = [0.3, 0.26, 0.1], fw = [0.12, 0.065, 0.05, 0.04];
    const hl = [0.3, 0.32, 0.1], hw = [0.13, 0.07, 0.048, 0.04];
    // far legs, softer
    c.globalAlpha = a0 * 0.55;
    limb(c, -0.47, 0.72, gait(false, o.ph + LEGS4[2], o.mv), hl, hw, 'hoof');
    limb(c, 0.28, 0.69, gait(true, o.ph + LEGS4[3], o.mv), fl, fw, 'hoof');
    c.globalAlpha = a0;
    limb(c, -0.38, 0.72, gait(false, o.ph + LEGS4[0], o.mv), hl, hw, 'hoof');
    limb(c, 0.36, 0.69, gait(true, o.ph + LEGS4[1], o.mv), fl, fw, 'hoof');
    // body
    shape(c, DEER_BODY);
    facets(c, DEER_BODY);
    curve(c, [[0.43, 1.08], [0.36, 0.92], [0.41, 0.72]], 0.45);           // shoulder
    curve(c, [[-0.26, 1.06], [-0.36, 0.88], [-0.31, 0.68]], 0.45);        // haunch
    curve(c, [[-0.55, 1.03], [-0.5, 0.9], [-0.56, 0.77]], 0.35);          // pale rump patch
    curve(c, [[0.3, 0.66], [0.0, 0.65], [-0.3, 0.7]], 0.25);              // belly line
    tufts(c, [[0.25, 0.6], [0.1, 0.585], [-0.05, 0.585], [-0.2, 0.61]], 0.018, 0.25, 0.3);
    if (o.sc < 0.8) {                                                      // fawn spots
      for (let i = 0; i < 9; i++) {
        const x = 0.3 - i * 0.095;
        c.beginPath(); c.arc(x, 1.0 + Math.sin(i * 2.1) * 0.02, 0.017, 0, TAU); c.stroke();
        if (i % 2) { c.beginPath(); c.arc(x + 0.04, 0.88 + Math.cos(i * 1.7) * 0.02, 0.014, 0, TAU); c.stroke(); }
      }
    }
    // tail (a white flag, raised when alert)
    c.save(); c.translate(-0.6, 1.04); c.rotate(o.alert * 1.1);
    shape(c, [[0, 0], [-0.08, -0.05], [-0.09, -0.14], [-0.03, -0.1]]);
    c.restore();
    // neck and head
    const a = o.head, N0 = [0.48, 1.0], H = add(N0, [Math.cos(a), Math.sin(a)], 0.4);
    const nk = neck(c, [0.3, 1.13], [0.6, 0.84], H, a, 0.12, 0.14, 0.085);
    tufts(c, [lerp2(nk.bot[1], nk.bot[2], 0.3), lerp2(nk.bot[1], nk.bot[2], 0.55)], 0.03, Math.PI * 0.75, 0.4);
    c.save(); c.translate(H[0], H[1]); c.rotate(a * 0.5 - 0.55);
    ear(c, 0.0, 0.075, 0.55 + o.ear, 0.17, 0.07);                         // far ear
    if (o.buck) {
      c.lineWidth = lw * 1.5;
      const a1 = c.globalAlpha;
      for (const dx of [0.05, 0]) {
        c.globalAlpha = a1 * (dx ? 0.45 : 0.9);
        c.save(); c.translate(dx, 0); c.rotate(dx ? -0.25 : 0.1);
        curve(c, [[0, 0.08], [-0.05, 0.22], [-0.04, 0.36], [0.03, 0.47], [0.12, 0.52]]);
        c.lineWidth = lw * 1.3;
        curve(c, [[-0.05, 0.19], [0.0, 0.25]]);
        curve(c, [[-0.045, 0.3], [0.01, 0.39], [0.03, 0.43]]);
        curve(c, [[-0.01, 0.41], [0.03, 0.5], [0.04, 0.56]]);
        c.lineWidth = lw * 1.5;
        c.restore();
      }
      c.globalAlpha = a1; c.lineWidth = lw;
    }
    shape(c, DEER_HEAD);
    facets(c, DEER_HEAD, 0.22);
    ear(c, -0.03, 0.07, 0.4 - o.ear, 0.17, 0.075);                        // near ear
    inkDot(c, 0.085, 0.03, 0.02, 0.012, -0.2);                             // eye
    curve(c, [[0.06, 0.048], [0.088, 0.052], [0.115, 0.04]], 0.6);
    inkDot(c, 0.298, 0.0, 0.022, 0.016);                                   // nose
    curve(c, [[0.29, -0.03], [0.245, -0.036], [0.2, -0.03]], 0.6);         // mouth
    curve(c, [[0.22, 0.045], [0.235, 0.0], [0.22, -0.045]], 0.35);        // pale muzzle band
    curve(c, [[0.03, -0.055], [0.08, -0.01], [0.05, 0.045]], 0.35);       // cheek
    c.restore();
  }

  T.deer = {
    trig: 46,
    init(o, r) {
      o.side = side(r); o.off = 6 + r() * 14;
      o.x = pathX(o.z) + o.side * o.off;
      o.dir = side(r); o.buck = r() < 0.5; o.sc = 1;
      o.head = -0.9; o.tgt = -0.9; o.next = 2 + r() * 4; o.ear = 0; o.alert = 0;
      o.ph = r() * TAU; o.mv = 0; o.walking = false; o.wt = 1 + r() * 6;
    },
    update(o, dt) {
      amble(o, dt, 0.7, 3.4);
      headCycle(o, dt, 1.05, -0.9);
      if (o.alertT > 0) { o.alertT -= dt; o.tgt = 1.15; o.walking = false; o.wt = Math.max(o.wt, 1); }
      o.alert += ((o.alertT > 0 ? 1 : 0) - o.alert) * Math.min(1, dt * 4);
    },
    touch(o) { o.alertT = 6; },
    draw(ctx, o) {
      billboard(ctx, o, o.x, 0, o.z, 0.8 * o.sc, 1.9 * o.sc, (c, lw) => {
        c.scale(o.dir * o.sc, o.sc);
        c.lineWidth = lw / o.sc;
        drawDeer(c, o, lw / o.sc);
      });
    },
  };

  // ----- horse -----
  const HORSE_BODY = [[1.02, 1.36], [0.97, 1.1], [0.82, 0.96], [0.45, 0.88], [-0.05, 0.88], [-0.5, 0.95], [-0.84, 1.02],
    [-1.05, 1.17], [-1.13, 1.4], [-1.05, 1.6], [-0.78, 1.68], [-0.32, 1.58], [0.2, 1.58], [0.6, 1.7], [0.88, 1.64]];
  const HORSE_HEAD = [[-0.12, 0.04], [-0.06, 0.13], [0.08, 0.13], [0.28, 0.09], [0.48, 0.05], [0.6, 0.01], [0.62, -0.06],
    [0.55, -0.1], [0.4, -0.09], [0.22, -0.13], [0.04, -0.16], [-0.1, -0.08]];

  function drawHorse(c, o, lw) {
    const a0 = c.globalAlpha, wind = S.weather.cur.wind;
    c.fillStyle = BG;
    const fl = [0.45, 0.36, 0.14], fw = [0.2, 0.12, 0.1, 0.085];
    const hl = [0.45, 0.44, 0.14], hw = [0.22, 0.12, 0.1, 0.085];
    c.globalAlpha = a0 * 0.55;
    limb(c, -0.9, 1.05, gait(false, o.ph + LEGS4[2], o.mv), hl, hw, 'hoof');
    limb(c, 0.56, 1.02, gait(true, o.ph + LEGS4[3], o.mv), fl, fw, 'hoof');
    c.globalAlpha = a0;
    limb(c, -0.78, 1.05, gait(false, o.ph + LEGS4[0], o.mv), hl, hw, 'hoof');
    limb(c, 0.68, 1.02, gait(true, o.ph + LEGS4[1], o.mv), fl, fw, 'hoof');
    // tail: a flowing fall of hair
    const swish = Math.sin(S.t * 0.9 + o.seed) * 0.08 + o.excite * Math.sin(S.t * 6) * 0.15;
    shape(c, [[-1.04, 1.52], [-1.15, 1.46], [-1.19, 1.32], [-1.12, 1.33], [-1.05, 1.43]]);
    for (let i = 0; i < 11; i++) {
      const k = i / 10, sw = swish + Math.sin(S.t * 1.4 + i * 0.5) * 0.03 * (1 + wind * 2);
      curve(c, [[-1.12 - k * 0.04, 1.42 - k * 0.08], [-1.2 - k * 0.03, 1.2], [-1.2 + sw * 0.6 + k * 0.03, 0.95 - k * 0.05],
        [-1.15 + sw * 1.3 + (k - 0.5) * 0.12, 0.6 + Math.sin(i * 2.3) * 0.05]], 0.75);
    }
    // body
    shape(c, HORSE_BODY);
    facets(c, HORSE_BODY);
    curve(c, [[0.72, 1.58], [0.62, 1.3], [0.72, 1.04]], 0.45);            // shoulder
    curve(c, [[-0.55, 1.56], [-0.76, 1.32], [-0.72, 1.06]], 0.45);        // haunch
    curve(c, [[-0.3, 1.47], [-0.42, 1.28], [-0.38, 1.1]], 0.25);          // flank
    curve(c, [[0.45, 1.0], [0.0, 0.98], [-0.45, 1.04]], 0.3);             // belly
    curve(c, [[0.92, 1.34], [0.86, 1.18]], 0.35);                          // chest
    // neck, mane, head
    const a = o.head, N0 = [0.84, 1.45], H = add(N0, [Math.cos(a), Math.sin(a)], 0.78);
    const nk = neck(c, [0.5, 1.7], [1.02, 1.22], H, a, 0.14, 0.27, 0.15);
    curve(c, [lerp2(nk.bot[0], nk.bot[1], 0.4), lerp2(nk.bot[1], nk.top[1], 0.3)], 0.25); // neck muscle
    const back = [-Math.cos(a), -Math.sin(a)];
    // mane: long locks falling over the far side of the neck, lifted by the wind
    for (let i = 0; i < 12; i++) {
      const k = (i + 0.5) / 12;
      const p = k < 0.5 ? lerp2(nk.top[0], nk.top[1], k * 2) : lerp2(nk.top[1], nk.top[2], (k - 0.5) * 2);
      const sw = Math.sin(S.t * 1.4 + i * 0.7) * 0.03 * (1 + wind * 3);
      const len = 0.16 + 0.08 * Math.sin(i * 1.9);
      const q1 = add(add(p, nk.perp, 0.06), back, 0.06);
      const q2 = add(add(p, nk.perp, -0.02 + sw), [-0.06 + sw, -len * 0.7], 1);
      const q3 = add(add(p, nk.perp, -0.08 + sw * 1.5), [-0.03 + sw * 1.5, -len], 1);
      curve(c, [p, q1, q2, q3], 0.6);
    }
    c.save(); c.translate(H[0], H[1]); c.rotate(a * 0.55 - 0.75); c.scale(1.08, 1.08);
    ear(c, 0.0, 0.115, 0.2 + o.ear, 0.15, 0.06);                          // far ear
    shape(c, HORSE_HEAD);
    facets(c, HORSE_HEAD, 0.22);
    ear(c, -0.05, 0.11, 0.1 - o.ear, 0.16, 0.065);                        // near ear
    for (let i = 0; i < 4; i++) curve(c, [[-0.03 + i * 0.02, 0.12], [0.05 + i * 0.03, 0.09], [0.1 + i * 0.03, 0.05 - i * 0.01]], 0.6); // forelock
    curve(c, [[-0.03, -0.14], [0.1, -0.12], [0.16, -0.04], [0.1, 0.03]], 0.5); // round cheek
    curve(c, [[0.18, 0.1], [0.46, 0.05]], 0.25);                           // nose bridge
    inkDot(c, 0.11, 0.065, 0.026, 0.016, -0.15);                           // eye
    curve(c, [[0.08, 0.088], [0.11, 0.092], [0.145, 0.078]], 0.6);
    curve(c, [[0.55, 0.0], [0.585, -0.03], [0.56, -0.055]], 0.8);         // nostril
    curve(c, [[0.61, -0.078], [0.56, -0.088], [0.5, -0.085]], 0.6);       // mouth
    c.restore();
  }

  T.horse = {
    trig: 50,
    init(o, r) {
      o.side = side(r); o.off = 9 + r() * 18;
      o.x = pathX(o.z) + o.side * o.off;
      o.dir = side(r); o.sc = 1;
      o.head = -1.1; o.tgt = -1.1; o.next = 2 + r() * 5; o.ear = 0;
      o.ph = r() * TAU; o.mv = 0; o.walking = false; o.wt = 1 + r() * 6;
    },
    update(o, dt) {
      amble(o, dt, 0.9, 2.2);
      headCycle(o, dt, 0.95, -1.15);
      if (o.alertT > 0) { o.alertT -= dt; o.tgt = 1.0; }
    },
    touch(o) { o.alertT = 5; o.tgt = 1.0; },
    draw(ctx, o) {
      billboard(ctx, o, o.x, 0, o.z, 1.3 * o.sc, 2.4 * o.sc, (c, lw) => {
        c.scale(o.dir * o.sc, o.sc);
        c.lineWidth = lw / o.sc;
        drawHorse(c, o, lw / o.sc);
      });
    },
  };

  // ----- fox -----
  const FOX_BODY = [[0.33, 0.38], [0.28, 0.27], [0.13, 0.225], [-0.1, 0.225], [-0.27, 0.25], [-0.37, 0.32], [-0.36, 0.43],
    [-0.22, 0.465], [0.0, 0.445], [0.2, 0.465], [0.31, 0.45]];
  const FOX_HEAD = [[-0.06, 0.03], [-0.02, 0.07], [0.06, 0.06], [0.14, 0.025], [0.21, 0.0], [0.235, -0.015], [0.2, -0.035],
    [0.1, -0.045], [0.02, -0.06], [-0.05, -0.05], [-0.075, -0.01]];

  function drawFox(c, o) {
    const a0 = c.globalAlpha;
    c.fillStyle = BG;
    const fl = [0.13, 0.12, 0.04], fw = [0.065, 0.036, 0.03, 0.028];
    const hl = [0.14, 0.13, 0.045], hw = [0.075, 0.04, 0.03, 0.028];
    const ph = o.ph, amp = o.mv, P = Math.PI;
    // trot: diagonal pairs move together
    c.globalAlpha = a0 * 0.55;
    limb(c, -0.3, 0.31, gait(false, ph, amp), hl, hw, 'paw', 1);
    limb(c, 0.14, 0.3, gait(true, ph + P, amp), fl, fw, 'paw', 1);
    c.globalAlpha = a0;
    limb(c, -0.24, 0.31, gait(false, ph + P, amp), hl, hw, 'paw', 1);
    limb(c, 0.2, 0.3, gait(true, ph, amp), fl, fw, 'paw', 1);
    // brush: a big bushy tail with a white tip
    const sway = Math.sin(S.t * 2.2) * 0.04 + o.excite * Math.sin(S.t * 9) * 0.06;
    const spine = [], top = [], bot = [];
    for (let i = 0; i <= 12; i++) {
      const t = i / 12;
      spine.push([-0.33 - 0.58 * t, 0.4 + 0.06 * t - 0.3 * t * t + sway * t * t]);
    }
    for (let i = 0; i <= 12; i++) {
      const t = i / 12, p = spine[i], q = spine[Math.min(12, i + 1)], r0 = spine[Math.max(0, i - 1)];
      const dx = q[0] - r0[0], dy = q[1] - r0[1], L = Math.hypot(dx, dy) || 1;
      const n = [-dy / L, dx / L];
      const w = 0.03 + 0.085 * Math.sin(Math.pow(t, 0.8) * Math.PI) * (1 - t * 0.25);
      top.push(add(p, n, w)); bot.push(add(p, n, -w));
    }
    shape(c, [...top.slice(0, 12), add(spine[12], [-0.045, -0.02]), ...bot.slice(0, 12).reverse()]);
    curve(c, [lerp2(top[9], top[10], 0.5), spine[10], lerp2(bot[9], bot[10], 0.5)], 0.6); // white tip line
    for (let i = 3; i < 10; i += 2) tufts(c, [top[i]], 0.022, -1.2, 0.35);
    curve(c, [spine[1], spine[5], spine[9]], 0.18);
    // body
    shape(c, FOX_BODY);
    facets(c, FOX_BODY, 0.25);
    curve(c, [[0.24, 0.43], [0.2, 0.34], [0.23, 0.27]], 0.4);             // shoulder
    curve(c, [[-0.18, 0.44], [-0.25, 0.36], [-0.22, 0.27]], 0.4);         // haunch
    tufts(c, [[0.15, 0.245], [0.05, 0.237], [-0.05, 0.236], [-0.15, 0.245]], 0.025, 0.4, 0.45);
    // neck, ruff and head (the head turns toward you while it looks)
    const H = [0.42, 0.49 + o.look * 0.02];
    neck(c, [0.22, 0.45], [0.33, 0.29], H, 0.55, 0.06, 0.08, 0.055);
    curve(c, [[0.31, 0.4], [0.335, 0.33], [0.29, 0.27]], 0.45);           // white bib
    c.save(); c.translate(H[0], H[1]); c.rotate(-0.15);
    c.scale(1 - o.look * 0.45, 1);
    ear(c, 0.035, 0.06, -0.1 + o.ear, 0.1, 0.06);
    shape(c, FOX_HEAD);
    ear(c, -0.02, 0.055, 0.2 - o.ear, 0.1, 0.065);
    c.beginPath(); c.moveTo(-0.05, -0.05); c.lineTo(-0.075, -0.07); c.lineTo(-0.035, -0.066); c.lineTo(-0.05, -0.09); c.lineTo(0.0, -0.07); c.stroke(); // ruff
    inkDot(c, 0.065, 0.025, 0.018, 0.009, 0.25);                          // slanted eye
    inkDot(c, 0.228, -0.013, 0.013, 0.011);                                // nose
    curve(c, [[0.19, -0.032], [0.1, -0.04], [0.02, -0.025]], 0.45);       // white muzzle
    c.restore();
  }

  T.fox = {
    trig: -1,
    init(o, r) {
      o.dir = side(r); o.fx = -o.dir * 13; o.state = 0; o.pause = 0; o.look = 0; o.ph = 0; o.mv = 0; o.ear = 0;
      o.x = pathX(o.z) + o.fx;
    },
    update(o, dt) {
      const d = o.z - cam.z;
      if (o.state === 0 && d < 62) { o.state = 1; o.passed = true; Sound.play('fox', panOf(o), 0.7); }
      if (o.state === 1) {
        // trots straight across; touching it only makes it glance at you
        if (o.pause > 0) { o.pause -= dt; o.look = Math.min(1, o.look + dt * 3); }
        else o.look = Math.max(0, o.look - dt * 3);
        o.fx += o.dir * 1.9 * dt; o.ph += dt * 11;
        if (o.fx * o.dir > 16) o.gone = true;
      }
      o.mv += ((o.state === 1 ? 1 : 0) - o.mv) * Math.min(1, dt * 3);
      o.ear = Math.sin(S.t * 1.3) * 0.06;
      o.x = pathX(o.z) + o.fx;
    },
    alive(o) { return !o.gone && o.z - cam.z > -4; },
    touch(o) { o.pause = Math.max(o.pause, 1.4); },
    draw(ctx, o) {
      billboard(ctx, o, o.x, 0, o.z, 1.0, 0.7, (c, lw) => {
        c.scale(o.dir, 1);
        drawFox(c, o, lw);
      });
    },
  };
  T.fish = {
    trig: -1,
    init(o, r) {
      o.dir = side(r); o.y = 2.2 + r() * 2.5; o.fx = -o.dir * (22 + r() * 6); o.active = false;
      o.m = [];
      const n = 5 + ((r() * 6) | 0);
      for (let i = 0; i < n; i++) o.m.push({ dx: -o.dir * i * 0.9 + (r() - 0.5) * 1.5, dy: (r() - 0.5) * 1.6, dz: (r() - 0.5) * 5, ph: r() * TAU, sz: 0.55 + r() * 0.35 });
    },
    update(o, dt) {
      if (!o.active && o.z - cam.z < 150) o.active = true;
      if (o.active) {
        o.fx += o.dir * 1.25 * (1 + o.excite * 2) * dt;
        if (!o.passed && Math.abs(o.fx) < 12) { o.passed = true; Sound.play('fish', panOf(o), 0.7); }
      }
    },
    alive(o) { return Math.abs(o.fx) < 42 && o.z - cam.z > -4; },
    draw(ctx, o) {
      const b = bbNew(), base = pathX(o.z) + o.fx;
      for (const m of o.m) {
        const p = project(base + m.dx, o.y + m.dy + Math.sin(S.t * 0.8 + m.ph) * 0.35, o.z + m.dz);
        if (!p) continue;
        o.sx = p.x;
        stamp(ctx, o, p, 0.9, c => {
          c.scale(o.dir * m.sz, m.sz);
          c.rotate(Math.sin(S.t * 3 + m.ph) * 0.12);
          const tail = Math.sin(S.t * 6 + m.ph) * 0.06;
          c.fillStyle = BG;
          c.beginPath();
          c.moveTo(-0.45, 0); c.quadraticCurveTo(0, 0.22, 0.45, 0); c.quadraticCurveTo(0, -0.22, -0.45, 0);
          c.lineTo(-0.68, 0.14 + tail); c.lineTo(-0.66, -0.14 + tail); c.closePath();
          c.fill(); c.stroke();
          c.beginPath(); c.arc(0.26, 0.03, 0.025, 0, TAU); c.stroke();
        });
        bbAdd(b, p.x - 0.7 * p.s, p.y - 0.5 * p.s, p.x + 0.7 * p.s, p.y + 0.5 * p.s);
      }
      bbSet(o, b);
    },
  };

  T.butterflies = {
    trig: 20,
    init(o, r) {
      o.m = [];
      const n = 2 + ((r() * 3) | 0);
      for (let i = 0; i < n; i++) o.m.push({ u: (r() - 0.5) * 7, dz: (r() - 0.5) * 6, y: 0.7 + r() * 1.2, ph: r() * TAU, sp: 0.6 + r() * 0.5 });
    },
    draw(ctx, o) {
      const b = bbNew();
      for (const m of o.m) {
        const z = o.z + m.dz + Math.cos(S.t * m.sp * 0.7 + m.ph) * 1.2;
        const x = pathX(z) + m.u + Math.sin(S.t * m.sp + m.ph) * 1.4;
        const y = m.y + Math.sin(S.t * m.sp * 2.1 + m.ph) * 0.35;
        const p = project(x, y, z);
        if (!p) continue;
        o.sx = p.x;
        stamp(ctx, o, p, 1, c => {
          const f = Math.abs(Math.sin(S.t * (9 + o.excite * 8) + m.ph)) + 0.05;
          const s = 0.22;
          c.fillStyle = BG;
          for (const sd of [-1, 1]) {
            c.beginPath(); c.ellipse(sd * s * 0.5 * f, s * 0.22, s * 0.5 * f, s * 0.38, 0, 0, TAU); c.fill(); c.stroke();
            c.beginPath(); c.ellipse(sd * s * 0.34 * f, -s * 0.18, s * 0.34 * f, s * 0.24, 0, 0, TAU); c.fill(); c.stroke();
          }
          c.beginPath(); c.moveTo(0, -s * 0.5); c.lineTo(0, s * 0.5);
          c.moveTo(0, s * 0.5); c.lineTo(-s * 0.2, s * 0.85); c.moveTo(0, s * 0.5); c.lineTo(s * 0.2, s * 0.85);
          c.stroke();
        });
        bbAdd(b, p.x - 0.4 * p.s, p.y - 0.4 * p.s, p.x + 0.4 * p.s, p.y + 0.4 * p.s);
      }
      bbSet(o, b);
    },
  };

  T.pond = {
    trig: 26,
    init(o, r) {
      o.side = side(r); o.R = 3 + r() * 3.5; o.off = o.R + 3.5 + r() * 8;
      o.x = pathX(o.z) + o.side * o.off; o.rip = []; o.zEnd = o.z + o.R;
      o.reeds = [];
      const n = 5 + ((r() * 6) | 0);
      for (let i = 0; i < n; i++) { const th = r() * TAU; o.reeds.push({ x: Math.cos(th) * o.R * 1.02, z: Math.sin(th) * o.R * 0.8, h: 0.6 + r() * 1.0, ph: r() * TAU }); }
      // a rare moment: a heron standing at the water's edge
      if (r() < 0.14) o.heron = { x: -o.side * o.R * 0.55, z: -o.R * 0.55, dir: side(r), look: 0, ph: r() * TAU };
    },
    flee(o) {
      const h = o.heron;
      if (!h) return;
      o.heron = null;
      const f = spawn('heron', o.z + h.z);
      f.x = o.x + h.x; f.dir = o.side; // away from the path
      sing(f, 'heron', 0.9);
    },
    update(o, dt) {
      if (o.heron) {
        o.heron.look = Math.sin(S.t * 0.4 + o.heron.ph);
        if (o.z - cam.z < 28) T.pond.flee(o);
      }
      if (Math.random() < dt * (0.35 + S.weather.cur.rain * 3)) {
        const th = Math.random() * TAU, rr = Math.sqrt(Math.random()) * 0.7;
        o.rip.push({ x: Math.cos(th) * o.R * rr, z: Math.sin(th) * o.R * 0.8 * rr, age: 0, max: 0.5 + Math.random() * 1.1 });
      }
      for (const q of o.rip) q.age += dt;
      o.rip = o.rip.filter(q => q.age < 3);
    },
    touch(o) { for (let i = 0; i < 3; i++) o.rip.push({ x: 0, z: 0, age: -i * 0.4, max: o.R * 0.75 }); T.pond.flee(o); },
    draw(ctx, o) {
      const p = project(o.x, 0, o.z);
      if (!p) return;
      o.sx = p.x;
      const a = fogA(p.d);
      if (a < 0.003) return;
      const b = bbNew();
      ctx.globalAlpha = Math.min(1, a * (1 + o.excite * 0.6));
      ctx.lineWidth = screenLW(p, o);
      ctx.beginPath(); ground3(ctx, o.x, o.z, o.R, o.R * 0.8, 44, b); ctx.stroke();
      ctx.lineWidth = 1;
      for (let i = 1; i <= 5; i++) {
        const k = 1 - i * 0.16;
        ctx.globalAlpha = a * (0.4 - i * 0.05);
        ctx.beginPath(); ground3(ctx, o.x, o.z, o.R * k, o.R * 0.8 * k, 44); ctx.stroke();
      }
      for (const q of o.rip) {
        if (q.age < 0) continue;
        const k = q.age / 3;
        ctx.globalAlpha = a * (1 - k) * 0.6;
        ctx.beginPath(); ground3(ctx, o.x + q.x, o.z + q.z, q.max * Math.sqrt(k) + 0.05, (q.max * Math.sqrt(k) + 0.05) * 0.8, 24); ctx.stroke();
      }
      ctx.globalAlpha = a * 0.85;
      ctx.beginPath();
      const wd = S.weather.cur.wind;
      for (const rd of o.reeds) {
        const sw = (0.05 + wd * 0.25) * Math.sin(S.t * 1.5 + rd.ph);
        seg3(ctx, o.x + rd.x, 0, o.z + rd.z, o.x + rd.x + sw, rd.h, o.z + rd.z, b);
      }
      ctx.stroke();
      const h = o.heron;
      if (h) {
        const ph = project(o.x + h.x, 0, o.z + h.z);
        if (ph) {
          stamp(ctx, o, ph, 1, c => { c.fillStyle = BG; c.scale(h.dir * 1.1, 1.1); c.lineWidth /= 1.1; drawHeronStanding(c, h.look); });
          bbAdd(b, ph.x - 0.6 * ph.s, ph.y - 1.7 * ph.s, ph.x + 0.6 * ph.s, ph.y);
        }
      }
      bbSet(o, b);
    },
  };

  T.grass = {
    trig: 14,
    init(o, r) {
      o.side = side(r); o.len = 40 + r() * 30; o.zEnd = o.z + o.len;
      o.bl = [];
      const n = Math.round(o.len * 6);
      for (let i = 0; i < n; i++) o.bl.push({ dz: r() * o.len, u: 3.4 + Math.pow(r(), 0.7) * 22, h: 0.35 + r() * 0.6, ph: r() * TAU, lean: (r() - 0.5) * 0.15 });
      o.bl.sort((a, b) => b.dz - a.dz);
    },
    draw(ctx, o) {
      const b = bbNew(), wd = S.weather.cur.wind;
      ctx.lineWidth = 0.9;
      for (const bl of o.bl) {
        const z = o.z + bl.dz, d = z - cam.z;
        if (d < 0.6 || d > 230) continue;
        const e = smooth(0, 8, bl.dz) * smooth(0, 8, o.len - bl.dz) * (1 - smooth(14, 26, bl.u));
        const x = pathX(z) + o.side * bl.u;
        const base = project(x, 0, z);
        if (!base) continue;
        const a = fogA(base.d) * 0.6 * e * (1 - smooth(120, 230, d) * 0.6) * (1 + o.excite * 0.6);
        if (a < 0.008) continue;
        const sw = bl.lean + (0.06 + wd * 0.32 + o.excite * 0.3) * Math.sin(S.t * 1.6 + bl.ph + z * 0.12);
        const top = project(x + sw, bl.h, z);
        if (!top) continue;
        ctx.globalAlpha = Math.min(1, a);
        ctx.beginPath(); ctx.moveTo(base.x, base.y);
        ctx.quadraticCurveTo(base.x, (base.y + top.y) / 2, top.x, top.y);
        ctx.stroke();
        if (d < 90) { bbPt(b, base, 2); bbPt(b, top, 2); if (o.sx == null || d < 20) o.sx = base.x; }
      }
      bbSet(o, b);
    },
  };

  T.river = {
    trig: 26,
    init(o, r) { o.side = side(r); o.len = 180 + r() * 120; o.zEnd = o.z + o.len; o.off = 11 + r() * 6; o.wd = 3.5 + r() * 2.5; o.ph = r() * TAU; },
    cx(o, z) { return pathX(z) + o.side * (o.off + 3 * Math.sin(z * 0.025 + o.ph)); },
    draw(ctx, o) {
      const z0 = Math.max(o.z, cam.z + 1), z1 = Math.min(o.zEnd, cam.z + S.fogFar);
      if (z1 <= z0) return;
      const b = bbNew();
      ctx.lineWidth = 1.1;
      let pl = null, pr = null, z = z0;
      while (z <= z1) {
        const c = T.river.cx(o, z);
        const L = project(c - o.wd / 2, 0, z), Rr = project(c + o.wd / 2, 0, z);
        const e = smooth(o.z, o.z + 25, z) * (1 - smooth(o.zEnd - 25, o.zEnd, z));
        if (L && Rr && pl && pr) {
          const a = fogA(L.d) * e * 0.85 * (1 + o.excite * 0.5);
          if (a > 0.004) {
            ctx.globalAlpha = Math.min(1, a);
            ctx.beginPath(); ctx.moveTo(pl.x, pl.y); ctx.lineTo(L.x, L.y); ctx.moveTo(pr.x, pr.y); ctx.lineTo(Rr.x, Rr.y); ctx.stroke();
          }
          if (L.d < 45) { bbPt(b, L, 2); bbPt(b, Rr, 2); o.sx = (L.x + Rr.x) / 2; }
        }
        pl = L; pr = Rr;
        z += Math.max(1.5, (z - cam.z) * 0.05);
      }
      // drifting current marks
      const sp = 2.5, off = (S.t * 1.8) % sp;
      ctx.lineWidth = 0.9;
      for (let k = Math.floor(z0 / sp); k * sp < Math.min(z1, cam.z + 130); k++) {
        if (hash2(k, 31) > 0.6) continue;
        const zz = k * sp - off;
        if (zz < z0) continue;
        const u = (hash2(k, 32) - 0.5) * o.wd * 0.7;
        const p = project(T.river.cx(o, zz) + u, 0, zz), q = project(T.river.cx(o, zz + 0.8) + u, 0, zz + 0.8);
        if (!p || !q) continue;
        const e = smooth(o.z, o.z + 25, zz) * (1 - smooth(o.zEnd - 25, o.zEnd, zz));
        const a = fogA(p.d) * 0.4 * e;
        if (a < 0.004) continue;
        ctx.globalAlpha = a; ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
      }
      bbSet(o, b);
    },
  };

  // the grand gate at the end of a timed walk
  T.grandgate = {
    trig: -1,
    init(o) { o.x = pathX(o.z); o.rang = false; o.arrived = false; },
    update(o) {
      const d = o.z - cam.z;
      if (!o.rang && d < 45 && !o.disarmed) { o.rang = true; Sound.play('finale', 0, 1); }
      if (!o.arrived && d < 1.5) { o.arrived = true; if (!o.disarmed && arriveHook) arriveHook(); }
    },
    alive(o) { return o.z - cam.z > -40; },
    draw(ctx, o) {
      gateGlow(ctx, o, o.x, o.z, 1.8);
      platform(ctx, o, o.x, o.z, 5.8, 2.2, 0.6);
      billboard(ctx, o, o.x, 0.6, o.z, 7.6, 10, (c, lw) => {
        c.scale(1.65, 1.65);
        drawGrandTorii(c, lw / 1.65, S.weather.cur.wind);
      });
    },
  };

  // ----- rare moments -----
  // a paper lantern rising slowly from a gate
  T.lantern = {
    trig: -1, sky: true, sound: 'lantern',
    init(o, r) { o.x = pathX(o.z); o.y = 2.2; o.vy = 0.75 + r() * 0.35; o.life = 0; o.dur = 70; o.ph = r() * TAU; },
    update(o, dt) {
      if (!o.sang) { o.sang = true; sing(o, 'lantern', 0.8); }
      o.life += dt;
      o.y += o.vy * dt * smooth(0, 4, o.life);
      o.x += (0.25 + S.weather.cur.wind * 1.4) * dt;
    },
    alive(o) { return o.life < o.dur && o.z - cam.z > -2; },
    draw(ctx, o) {
      const p = project(o.x, o.y, o.z);
      if (!p) return;
      const a = fogA(p.d) * smooth(0, 3, o.life) * (1 - smooth(o.dur - 10, o.dur, o.life));
      if (a < 0.004) return;
      const fl = 0.85 + 0.15 * Math.sin(S.t * 7 + o.ph) * Math.sin(S.t * 3.1);
      const r = Math.max(10, 2.4 * p.s);
      const g = ctx.createRadialGradient(p.x, p.y - 0.35 * p.s, 0, p.x, p.y - 0.35 * p.s, r);
      g.addColorStop(0, rgba(PAL.glow, 0.5)); g.addColorStop(0.3, rgba(PAL.glow, 0.16)); g.addColorStop(1, rgba(PAL.glow, 0));
      ctx.globalAlpha = a * fl; ctx.fillStyle = g;
      ctx.fillRect(p.x - r, p.y - 0.35 * p.s - r, r * 2, r * 2);
      ctx.fillStyle = BG;
      const sw = Math.sin(S.t * 0.9 + o.ph) * 0.06;
      billboard(ctx, o, o.x, o.y, o.z, 0.5, 0.9, c => {
        c.rotate(sw);
        c.fillStyle = rgba(PAL.glow, 0.32 * fl);
        c.beginPath();
        c.moveTo(-0.2, 0.04); c.bezierCurveTo(-0.34, 0.2, -0.34, 0.52, -0.2, 0.68);
        c.lineTo(0.2, 0.68); c.bezierCurveTo(0.34, 0.52, 0.34, 0.2, 0.2, 0.04); c.closePath();
        c.fill(); c.stroke();
        c.beginPath();
        for (const y of [0.2, 0.36, 0.52]) { const w = 0.3 - Math.abs(y - 0.36) * 0.4; c.moveTo(-w, y); c.quadraticCurveTo(0, y - 0.03, w, y); }
        c.moveTo(-0.16, 0.68); c.lineTo(-0.16, 0.74); c.lineTo(0.16, 0.74); c.lineTo(0.16, 0.68);
        c.moveTo(-0.15, 0.04); c.lineTo(-0.15, -0.01); c.lineTo(0.15, -0.01); c.lineTo(0.15, 0.04);
        c.stroke();
        c.fillStyle = rgba(mixc(PAL.glow, WHITE, 0.6), fl);
        c.beginPath(); c.ellipse(0, 0.14, 0.035, 0.06, 0, 0, TAU); c.fill();
      }, 1 * smooth(0, 3, o.life) * (1 - smooth(o.dur - 10, o.dur, o.life)));
    },
  };

  // a heron lifting off a pond, slow wingbeats, flying away from the path
  const HERON_BODY = [[0.32, 0.04], [0.12, 0.1], [-0.18, 0.08], [-0.46, 0.02], [-0.2, -0.05], [0.1, -0.07]];
  function thick(c, pts, m) { const w = c.lineWidth; c.lineWidth = w * m; curve(c, pts); c.lineWidth = w; }
  function drawHeronFlying(c, flap) {
    const w = Math.sin(flap);
    // far wing
    c.save(); c.globalAlpha *= 0.55;
    shape(c, [[0.12, 0.07], [-0.05, 0.1 + 0.75 * w], [-0.42, 0.1 + 0.7 * w], [-0.22, 0.06]]);
    c.restore();
    // legs trailing behind
    c.beginPath(); c.moveTo(-0.38, 0.0); c.lineTo(-1.0, -0.04); c.moveTo(-0.36, -0.02); c.lineTo(-0.98, -0.08); c.stroke();
    shape(c, HERON_BODY);
    // neck folded back in an S, long beak
    thick(c, [[0.3, 0.04], [0.4, -0.04], [0.47, 0.03]], 2.2);
    c.beginPath(); c.ellipse(0.5, 0.05, 0.06, 0.04, 0, 0, TAU); c.fill(); c.stroke();
    c.beginPath(); c.moveTo(0.55, 0.05); c.lineTo(0.78, 0.02); c.stroke();
    // near wing, broad and fingered
    const tip = [-0.5, 0.1 + 1.0 * w];
    shape(c, [[0.16, 0.08], [0.0, 0.12 + 0.9 * w], tip, [-0.62, 0.08 + 0.95 * w], [-0.3, 0.05]]);
    facets(c, [[0.16, 0.08], [0.0, 0.12 + 0.9 * w], tip, [-0.3, 0.05]], 0.35);
  }
  function drawHeronStanding(c, look) {
    c.beginPath(); c.moveTo(-0.02, 0); c.lineTo(0.0, 0.62); c.moveTo(0.09, 0); c.lineTo(0.05, 0.62); c.stroke();
    shape(c, [[0.24, 0.96], [0.1, 0.8], [-0.12, 0.64], [-0.32, 0.56], [-0.44, 0.5], [-0.3, 0.64], [-0.04, 0.86], [0.14, 0.98]]);
    thick(c, [[0.2, 0.95], [0.29, 1.14], [0.19, 1.3], [0.26, 1.46]], 2.2);
    c.beginPath(); c.ellipse(0.27, 1.48, 0.065, 0.045, 0, 0, TAU); c.fill(); c.stroke();
    c.beginPath(); c.moveTo(0.32, 1.48); c.lineTo(0.55, 1.44 + look * 0.06);
    c.moveTo(0.22, 1.5); c.lineTo(0.08, 1.46); c.stroke();
  }
  T.heron = {
    trig: -1, sky: true, sound: 'heron',
    init(o, r) { o.dir = 1; o.life = 0; o.flap = 0; o.vx = 0; o.vy = 0; o.y = 0.2; o.ph = r() * TAU; },
    update(o, dt) {
      o.life += dt;
      const k = smooth(0, 3, o.life);
      o.flap += dt * lerp(5.5, 3.2, k);
      o.vx = lerp(1.5, 5, k); o.vy = lerp(2.2, 1.0, k) * (1 - smooth(10, 20, o.life));
      o.x += o.dir * o.vx * dt; o.y += o.vy * dt; o.z += 1.6 * dt;
    },
    alive(o) { return o.life < 40; },
    draw(ctx, o) {
      billboard(ctx, o, o.x, o.y, o.z, 1.1, 0.9, (c, lw) => {
        c.scale(o.dir * 1.15, 1.15); c.lineWidth = lw / 1.15;
        drawHeronFlying(c, o.flap);
      });
    },
  };

  // ----- sky -----
  T.cloud = {
    trig: 150, sky: true,
    init(o, r) {
      o.x = pathX(o.z) + (r() - 0.5) * 130; o.y = 30 + r() * 25; o.w = 8 + r() * 13; o.vx = 0.3 + r() * 0.6;
      const n = 4 + ((r() * 3) | 0), bumps = [];
      for (let i = 0; i < n; i++) {
        const f = i / (n - 1);
        bumps.push([lerp(-o.w * 0.75, o.w * 0.75, f) + (r() - 0.5) * o.w * 0.15, o.w * (0.22 + r() * 0.2) * (1 - Math.abs(f - 0.5) * 0.8)]);
      }
      o.env = [];
      let mh = 0;
      for (let k = 0; k <= 60; k++) {
        const x = lerp(-o.w, o.w, k / 60);
        let y = 0;
        for (const [cx, rr] of bumps) { const dx = x - cx; if (Math.abs(dx) < rr) y = Math.max(y, Math.sqrt(rr * rr - dx * dx) * 0.85); }
        o.env.push([x, y]); mh = Math.max(mh, y);
      }
      o.mh = mh;
    },
    update(o, dt) { o.x += o.vx * (1 + S.weather.cur.wind * 3) * dt; },
    draw(ctx, o) {
      billboard(ctx, o, o.x, o.y, o.z, o.w, o.mh, (c, lw) => {
        c.fillStyle = BG;
        c.beginPath();
        let s = false;
        for (const [x, y] of o.env) { if (y <= 0) { s = false; continue; } if (!s) { c.moveTo(x, 0); c.lineTo(x, y); s = true; } else c.lineTo(x, y); }
        c.lineTo(o.env[o.env.length - 1][0], 0);
        c.fill(); c.stroke();
        c.beginPath();
        c.moveTo(-o.w * 0.9, 0); c.quadraticCurveTo(0, -o.mh * 0.06, o.w * 0.9, 0);
        c.globalAlpha *= 0.5; c.stroke();
      }, 0.75);
    },
  };

  T.birds = {
    trig: -1, sky: true,
    init(o, r) {
      o.dir = side(r); o.z = cam.z + 70 + r() * 170; o.x = pathX(o.z) - o.dir * (60 + r() * 30);
      o.y = 12 + r() * 16; o.v = 4.5 + r() * 2.5; o.vz = (r() - 0.3) * 1.5; o.life = 60;
      o.m = [];
      const n = 3 + ((r() * 6) | 0);
      for (let i = 0; i < n; i++) {
        const k = Math.ceil(i / 2), s = i % 2 ? 1 : -1;
        o.m.push({ dx: -o.dir * k * 1.5 * (0.8 + r() * 0.4), dy: (r() - 0.5) * 0.8, dz: s * k * 1.4 + (r() - 0.5), ph: r() * TAU, rate: 5 + r() * 2, size: 0.7 + r() * 0.4, vy: 0, fp: r() * TAU });
      }
    },
    update(o, dt) {
      const boost = o.boost || 0;
      o.x += o.dir * o.v * (1 + boost * 2.2) * dt; o.z += o.vz * dt; o.life -= dt;
      o.y += boost * 3 * dt;
      for (const m of o.m) { m.dy += m.vy * dt; m.vy *= Math.exp(-dt * 0.7); m.fp += dt * m.rate * (1 + boost * 2.4); }
      o.boost = boost * Math.exp(-dt * 0.3);
      if (!o.passed && Math.abs(o.x - pathX(o.z)) < 35) { o.passed = true; sing(o, 'birds', 0.75); }
      else if (o.passed && Math.random() < dt * 0.05) sing(o, 'birds', 0.45);
    },
    alive(o) { return o.life > 0 && o.z - cam.z > -5; },
    touch(o) { o.boost = 1; o.life = Math.max(o.life, 25); for (const m of o.m) m.vy = 2.5 + Math.random() * 3.5; },
    draw(ctx, o) {
      const b = bbNew();
      for (const m of o.m) {
        const p = project(o.x + m.dx, o.y + m.dy, o.z + m.dz);
        if (!p) continue;
        const a = fogA(p.d) * (1 + o.excite * 0.5);
        if (a < 0.004) continue;
        o.sx = p.x;
        const sz = Math.max(2.4, m.size * p.s), w = sz, up = Math.sin(m.fp) * sz * 0.5;
        ctx.globalAlpha = Math.min(1, a);
        ctx.lineWidth = 1;
        // sharp chevrons, like the reference's pixel birds
        ctx.lineWidth = Math.max(1.2, sz * 0.22);
        ctx.lineCap = 'butt'; ctx.lineJoin = 'miter';
        ctx.beginPath();
        ctx.moveTo(p.x - w * 0.8, p.y - up - sz * 0.1);
        ctx.lineTo(p.x, p.y + sz * 0.25);
        ctx.lineTo(p.x + w * 0.8, p.y - up - sz * 0.1);
        ctx.stroke();
        ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        bbAdd(b, p.x - w - 6, p.y - sz - 6, p.x + w + 6, p.y + sz + 6);
      }
      bbSet(o, b);
    },
  };

  // a low-poly wireframe mountain: a jittered radial mesh, faces shaded by the light from the horizon
  const PEAK_RINGS = 4, PEAK_SEGS = 10;
  T.peak = {
    trig: -1, back: true,
    init(o, r) {
      o.side = side(r); o.off = 70 + r() * 160;
      o.x = pathX(o.z) + o.side * o.off;
      o.R = o.off * (0.45 + r() * 0.3); o.H = o.R * (0.55 + r() * 0.6);
      o.V = [[0, o.H, 0]];
      for (let i = 1; i <= PEAK_RINGS; i++) {
        const f = i / PEAK_RINGS;
        for (let j = 0; j < PEAK_SEGS; j++) {
          const th = (j + (r() - 0.5) * 0.5 + i * 0.37) / PEAK_SEGS * TAU;
          const rr = o.R * f * (0.85 + r() * 0.3);
          const h = i === PEAK_RINGS ? 0 : o.H * Math.pow(1 - f, 1.15) * (0.75 + r() * 0.45);
          o.V.push([Math.cos(th) * rr, h, Math.sin(th) * rr * 0.8]);
        }
      }
      const id = (i, j) => (i === 0 ? 0 : 1 + (i - 1) * PEAK_SEGS + ((j % PEAK_SEGS) + PEAK_SEGS) % PEAK_SEGS);
      o.F = [];
      for (let j = 0; j < PEAK_SEGS; j++) o.F.push([0, id(1, j), id(1, j + 1)]);
      for (let i = 1; i < PEAK_RINGS; i++) for (let j = 0; j < PEAK_SEGS; j++) {
        o.F.push([id(i, j), id(i + 1, j), id(i + 1, j + 1)]);
        o.F.push([id(i, j), id(i + 1, j + 1), id(i, j + 1)]);
      }
      // shading: faces turned toward the camera and the horizon light are warmer
      o.shade = o.F.map(([a, b, c]) => {
        const A = o.V[a], B = o.V[b], C = o.V[c];
        const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], v = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
        const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        const L = Math.hypot(...n) || 1;
        return clamp((-n[2] * 0.7 + n[1] * 0.5 - n[0] * o.side * 0.4) / L, 0, 1);
      });
      o.zEnd = o.z + o.R;
    },
    alive(o) { return o.z + o.R - cam.z > -5; },
    draw(ctx, o) {
      const P = o.V.map(v => project(o.x + v[0], v[1], o.z + v[2]));
      const pc = project(o.x, 0, o.z);
      if (!pc) return;
      const k = pc.d / (S.fogFar * 1.25);
      const a = Math.exp(-Math.pow(k, 1.6)) * smooth(5, 40, pc.d) * (1 - S.weather.cur.mist * 0.5);
      if (a < 0.01) return;
      const order = o.F.map((f, i) => i).filter(i => o.F[i].every(v => P[v]));
      order.sort((i, j) => (P[o.F[j][0]].d + P[o.F[j][1]].d + P[o.F[j][2]].d) - (P[o.F[i][0]].d + P[o.F[i][1]].d + P[o.F[i][2]].d));
      ctx.lineWidth = 0.8;
      for (const i of order) {
        const [A, B, C] = o.F[i].map(v => P[v]);
        const sh = o.shade[i];
        ctx.globalAlpha = a * 0.92;
        ctx.fillStyle = css(mixc(mixc(PAL.bg, PAL.hor, 0.25), PAL.cool, sh * 0.55));
        ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.lineTo(C.x, C.y); ctx.closePath();
        ctx.fill();
        ctx.globalAlpha = a * (0.25 + sh * 0.4);
        ctx.stroke();
      }
      ctx.fillStyle = BG;
    },
  };

  T.mountains = {
    trig: -1, sky: true, back: true,
    init(o, r) {
      o.life = 0; o.dur = 90 + r() * 60; o.ang0 = cam.yaw + (r() - 0.5) * 0.7; o.played = false;
      o.layers = [];
      const nl = 2 + (r() < 0.5 ? 1 : 0);
      for (let l = 0; l < nl; l++) {
        const span = 0.45 + r() * 0.45, c0 = (r() - 0.5) * 0.6, amp = l === 0 ? 1 : 0.55 + r() * 0.2;
        const f = [5 + r() * 6, 13 + r() * 9, 31 + r() * 15], ph = [r() * TAU, r() * TAU, r() * TAU];
        const pts = [];
        for (let u = -span; u <= span + 1e-6; u += 0.008) {
          const env = 1 - Math.pow((u) / span, 2);
          const ridge = Math.abs(Math.sin(u * f[0] + ph[0])) * 0.55 + Math.abs(Math.sin(u * f[1] + ph[1])) * 0.3 + Math.sin(u * f[2] + ph[2]) * 0.06 + 0.2;
          pts.push([c0 + u, Math.max(0, env * ridge)]);
        }
        o.layers.push({ pts, amp, alpha: l === 0 ? 0.13 : 0.22 });
      }
    },
    update(o, dt) { o.life += dt; if (!o.played && o.life > 5) { o.played = true; Sound.play('mountains', 0, 0.8); } },
    alive(o) { return o.life < o.dur; },
    draw(ctx, o) {
      const f = smooth(0, 20, o.life) * (1 - smooth(o.dur - 22, o.dur, o.life)) * (1 - S.weather.cur.mist * 0.65);
      if (f < 0.003) return;
      const b = bbNew(), mh = S.H * 0.13;
      ctx.lineWidth = 1;
      for (const L of o.layers) {
        ctx.globalAlpha = Math.min(1, f * L.alpha * (1 + o.excite));
        ctx.beginPath();
        let s = false;
        for (const [u, h] of L.pts) {
          const rel = o.ang0 + u - cam.yaw;
          if (Math.abs(rel) > 1.2) { s = false; continue; }
          const x = S.cx + Math.tan(rel) * S.F, y = S.hy - h * mh * L.amp;
          if (!s) { ctx.moveTo(x, y); s = true; } else ctx.lineTo(x, y);
          bbAdd(b, x, y, x, S.hy);
        }
        ctx.stroke();
      }
      o.sx = (b[0] + b[2]) / 2;
      bbSet(o, b);
    },
  };

  // ---------------- spawning ----------------
  // only natural things, plus the zen gates, the bridge and the bench
  const POOL = [
    ['tree', 13], ['pine', 14], ['greattree', 6], ['obelisk', 5], ['stones', 7], ['gate', 6], ['bench', 3], ['bridge', 2],
    ['deer', 9.5], ['horse', 7], ['fox', 5.5], ['fish', 2], ['butterflies', 4], ['pond', 5.5], ['grass', 6], ['river', 3],
  ];
  const LONG = new Set(['river', 'grass', 'bridge']);

  function spawn(type, z) {
    const o = { type, z, x: 0, y: 0, excite: 0, passed: false, lastTouch: -9, bbox: null, sx: null, seed: (Math.random() * 4294967295) >>> 0 };
    T[type].init(o, mulberry(o.seed));
    objects.push(o);
    return o;
  }

  const GATE_GAP = 120; // metres between gates, about half a minute of walking
  function spawnAt(z) {
    if (finale && z > finale.z - 240 && z < finale.z + 80) return;
    const busy = objects.some(o => LONG.has(o.type) && (o.zEnd || o.z) > z - 20);
    // gates stand alone, well apart, so each palette has time to be seen
    const gateNear = objects.some(o => o.type === 'gate' && Math.abs(o.z - z) < GATE_GAP);
    const pool = POOL.filter(([n]) => !recent.includes(n) && !(busy && LONG.has(n)) && !(gateNear && n === 'gate'));
    let tot = 0;
    for (const [, w] of pool) tot += w;
    let r = Math.random() * tot, type = pool[0][0];
    for (const [n, w] of pool) { r -= w; if (r <= 0) { type = n; break; } }
    recent.push(type); if (recent.length > 3) recent.shift();
    const o = spawn(type, z);
    // deer and horses sometimes come in small families
    if ((type === 'deer' || type === 'horse') && Math.random() < 0.5) {
      const n = 1 + ((Math.random() * 2) | 0);
      for (let i = 0; i < n; i++) {
        const g = spawn(type, z + rnd(-3, 3));
        g.side = o.side; g.off = o.off + rnd(-3, 3); g.x = pathX(g.z) + g.side * g.off;
        g.dir = Math.random() < 0.75 ? o.dir : -o.dir;
        g.buck = false; g.next = rnd(0.5, 4);
        // a young one, or for horses sometimes another adult
        g.sc = type === 'horse' && Math.random() < 0.5 ? rnd(0.9, 1.05) : rnd(0.55, 0.7);
        g.passed = true;
      }
    }
    // trees like company: sometimes a small grove
    // pines keep to themselves, in stands of three to six
    if (type === 'pine') {
      const n = 2 + ((Math.random() * 4) | 0);
      for (let i = 0; i < n; i++) {
        const g = spawn('pine', z + rnd(-14, 14));
        g.side = o.side; g.off = o.off + rnd(-2, 8); g.x = pathX(g.z) + g.side * Math.max(3.5, g.off);
        g.passed = true;
      }
    }
    // obelisks usually stand in pairs, one each side of the path
    if (type === 'obelisk' && Math.random() < 0.7) {
      const g = spawn('obelisk', z + rnd(-0.5, 0.5));
      g.side = -o.side; g.off = o.off + rnd(-0.3, 0.3); g.x = pathX(g.z) + g.side * g.off;
      g.h = o.h * rnd(0.95, 1.05); g.passed = true;
    }
    // broadleaf trees gather in small groves (never with pines)
    if ((type === 'tree' || type === 'greattree') && Math.random() < 0.6) {
      const n = 1 + ((Math.random() * 3) | 0);
      for (let i = 0; i < n; i++) {
        const kind = type === 'greattree' ? 'tree' : Math.random() < 0.85 ? 'tree' : 'greattree';
        const g = spawn(kind, z + rnd(-12, 12));
        g.side = o.side; g.off = o.off + rnd(-3, 6); g.x = pathX(g.z) + g.side * Math.max(3.5, g.off);
        g.passed = true; // only the first in a grove sings on its own
      }
    }
  }

  function updateSky(dt) {
    const w = S.weather.cur;
    sky.cloud -= dt; sky.birds -= dt; sky.mountains -= dt;
    if (sky.cloud < 0) { spawn('cloud', cam.z + rnd(420, 620)); sky.cloud = rnd(18, 42) * (1 - w.rain * 0.5); }
    if (sky.birds < 0) { if (w.rain < 0.5) spawn('birds', 0); sky.birds = rnd(24, 55); }
    if (sky.mountains < 0) {
      if (!objects.some(o => o.type === 'mountains')) spawn('mountains', cam.z);
      sky.mountains = rnd(150, 300);
    }
  }

  function updateWeather(dt) {
    const W = S.weather;
    W.next -= dt;
    if (W.next < 0) {
      const opts = WEATHER_NEXT[W.name];
      W.name = opts[(Math.random() * opts.length) | 0];
      W.tgt = { ...WEATHER[W.name] };
      W.next = rnd(70, 150);
    }
    const k = 1 - Math.exp(-dt / 22);
    for (const key in W.cur) W.cur[key] += (W.tgt[key] - W.cur[key]) * k;
    S.fogFar = lerp(560, 190, W.cur.mist);
  }

  // ---------------- the timed finale ----------------
  // A grand gate placed so the walk reaches it when the chosen time runs out,
  // up a last gentle climb through a quiet stretch flanked by blossom trees.
  let finale = null, arriveHook = null;
  function scheduleFinale(secs) {
    cancelFinale();
    const z = cam.z + WALK * secs;
    const r = { z0: z - 300, z1: z - 30, rise: 12 };
    extraRamps.push(r);
    objects = objects.filter(o => T[o.type].sky || o.type === 'peak' || o.z < z - 240 || o.z > z + 80);
    const gate = spawn('grandgate', z);
    const flank = [];
    for (const sd of [-1, 1]) {
      for (const dz of [-9, -2]) {
        const t = spawn('tree', z + dz);
        t.side = sd; t.off = 6.5 + (dz < -5 ? 2 : 0); t.x = pathX(t.z) + sd * t.off;
        t.blossom = true; t.passed = true;
        flank.push(t);
      }
    }
    finale = { z, r, gate, flank };
  }
  function cancelFinale() {
    if (!finale) return;
    if (finale.z - cam.z > S.fogFar + 50) {
      // still out of sight: take it all away
      extraRamps.splice(extraRamps.indexOf(finale.r), 1);
      objects = objects.filter(o => o !== finale.gate && !finale.flank.includes(o));
    } else {
      finale.gate.disarmed = true; // already visible: it stays, as just a gate
    }
    finale = null;
  }
  function finaleUpdate() {
    if (!finale || finale.gate.disarmed) return;
    const d = finale.z - cam.z;
    // slow to an unhurried walk for the last stretch
    if (d < 110 && d > -40) S.speedTarget = lerp(1.5, WALK, smooth(5, 110, d));
  }

  // ---------------- interaction ----------------
  function ripple(x, y, ratio, r) { ripples.push({ x, y, ratio, r, age: 0, life: 2.2 }); }

  function touch(o, strong) {
    if (S.t - o.lastTouch < 0.9) return;
    o.lastTouch = S.t;
    o.excite = 1;
    const spec = T[o.type];
    if (spec.touch) spec.touch(o);
    sing(o, o.sound || spec.sound || o.type, strong ? 1 : 0.85, (Math.random() * 4) | 0);
    const b = o.bbox;
    if (b) {
      const w = clamp((b[2] - b[0]) * 0.6, 40, 170);
      if (spec.sky) ripple((b[0] + b[2]) / 2, (b[1] + b[3]) / 2, 1, w * 0.6);
      else ripple((b[0] + b[2]) / 2, Math.min(b[3], S.H - 10), 0.3, w);
    }
  }

  function hitTest(x, y) {
    let best = null, bestA = Infinity;
    for (const o of objects) {
      const b = o.bbox;
      if (!b) continue;
      let [x0, y0, x1, y1] = b;
      const cxm = (x0 + x1) / 2, cym = (y0 + y1) / 2;
      if (x1 - x0 < 34) { x0 = cxm - 17; x1 = cxm + 17; }
      if (y1 - y0 < 34) { y0 = cym - 17; y1 = cym + 17; }
      if (x < x0 || x > x1 || y < y0 || y > y1) continue;
      const area = (x1 - x0) * (y1 - y0);
      if (area < bestA) { bestA = area; best = o; }
    }
    return best;
  }

  function tap(x, y) {
    const o = hitTest(x, y);
    if (o) { o.lastTouch = -9; touch(o, true); return; }
    const above = y < S.hy;
    ripple(x, y, above ? 1 : 0.3, above ? 50 : 90);
    Sound.play('empty', clamp((x - S.cx) / S.cx, -1, 1) * 0.8, 1);
  }

  function hover(x, y) {
    const o = hitTest(x, y);
    for (const q of objects) {
      if (q === o) { if (!q.hov) { q.hov = true; touch(q, false); } }
      else q.hov = false;
    }
  }

  // ---------------- weather fx ----------------
  function updateParticles(dt) {
    const w = S.weather.cur, dyaw = cam.yaw - lastYaw;
    lastYaw = cam.yaw;
    const nr = Math.floor(260 * w.rain), ns = Math.floor(220 * w.snow);
    while (rainP.length < nr) rainP.push({ x: Math.random() * S.W, y: Math.random() * S.H, k: Math.random() });
    if (rainP.length > nr) rainP.length = nr;
    while (snowP.length < ns) snowP.push({ x: Math.random() * S.W, y: -Math.random() * S.H, k: Math.random(), ph: Math.random() * TAU });
    if (snowP.length > ns) snowP.length = ns;
    const wx = (w.wind * 160 + 30) * 0.35;
    for (const p of rainP) {
      p.y += (520 + p.k * 620) * dt; p.x += wx * (0.4 + p.k) * dt - dyaw * S.F * (0.3 + p.k * 0.7);
      if (p.y > S.H + 30) { p.y = -Math.random() * 60; p.x = Math.random() * (S.W + 200) - 100; }
      if (p.x < -60) p.x += S.W + 120; else if (p.x > S.W + 60) p.x -= S.W + 120;
    }
    for (const p of snowP) {
      p.y += (14 + p.k * 36) * dt; p.x += (Math.sin(S.t * 0.7 + p.ph) * 12 + w.wind * 50) * (0.4 + p.k) * dt - dyaw * S.F * (0.3 + p.k * 0.7);
      if (p.y > S.H + 10) { p.y = -10; p.x = Math.random() * S.W; }
      if (p.x < -20) p.x += S.W + 40; else if (p.x > S.W + 20) p.x -= S.W + 40;
    }
    // splashes on the ground near you
    if (w.rain > 0.05) {
      let n = w.rain * 44 * dt;
      while (n > 0) {
        if (Math.random() < n) {
          const z = cam.z + rnd(2, 30), x = pathX(z) + (Math.random() < 0.65 ? rnd(-2.3, 2.3) : rnd(-9, 9));
          splashes.push({ x, z, age: 0 });
        }
        n -= 1;
      }
    }
    for (const s of splashes) s.age += dt;
    splashes = splashes.filter(s => s.age < 0.7);
    // wind streaks
    if (Math.random() < dt * Math.max(0, w.wind - 0.2) * 1.4) {
      streaks.push({ x: rnd(-200, S.W * 0.6), y: S.hy + rnd(-S.H * 0.3, S.H * 0.35), len: rnd(140, 340), v: rnd(160, 300), amp: rnd(5, 16), ph: Math.random() * TAU, age: 0, life: rnd(2.5, 4) });
    }
    for (const s of streaks) { s.age += dt; s.x += s.v * dt; }
    streaks = streaks.filter(s => s.age < s.life);
  }

  function drawWeather(ctx) {
    const w = S.weather.cur;
    if (rainP.length) {
      ctx.lineWidth = 0.8;
      const vx = (w.wind * 160 + 30) * 0.35;
      for (const band of [0, 1]) {
        ctx.globalAlpha = band ? 0.26 : 0.12;
        ctx.beginPath();
        for (const p of rainP) {
          if ((p.k > 0.5 ? 1 : 0) !== band) continue;
          const len = 10 + p.k * 20, sp = 520 + p.k * 620;
          ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - (vx * (0.4 + p.k) / sp) * len, p.y - len);
        }
        ctx.stroke();
      }
    }
    if (splashes.length) {
      ctx.lineWidth = 0.8;
      for (const s of splashes) {
        const k = s.age / 0.7, p = project(s.x, 0, s.z);
        if (!p) continue;
        ctx.globalAlpha = (1 - k) * 0.45 * fogA(p.d);
        const r = (0.05 + k * 0.26) * p.s, r2 = Math.max(0, k - 0.3) * 0.26 * p.s;
        ctx.beginPath(); ctx.ellipse(p.x, p.y, r, r * 0.3, 0, 0, TAU);
        if (r2 > 0.5) { ctx.moveTo(p.x + r2, p.y); ctx.ellipse(p.x, p.y, r2, r2 * 0.3, 0, 0, TAU); }
        ctx.stroke();
      }
    }
    if (snowP.length) {
      ctx.fillStyle = COL.cool;
      for (const p of snowP) {
        ctx.globalAlpha = 0.18 + p.k * 0.3;
        ctx.beginPath(); ctx.arc(p.x, p.y, 0.6 + p.k * 1.4, 0, TAU); ctx.fill();
      }
      ctx.fillStyle = BG;
    }
    if (streaks.length) {
      ctx.lineWidth = 0.8;
      for (const s of streaks) {
        ctx.globalAlpha = 0.16 * Math.sin((Math.PI * s.age) / s.life);
        ctx.beginPath();
        for (let i = 0; i <= 20; i++) {
          const x = s.x - (i / 20) * s.len;
          const y = s.y + Math.sin(x * 0.012 + s.ph) * s.amp;
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    }
  }

  // ---------------- ground & path ----------------
  function drawGround(ctx) {
    const cell = 5;
    const z0 = Math.floor((cam.z + 2) / cell), z1 = Math.floor((cam.z + 120) / cell);
    ctx.lineWidth = 0.9;
    for (let j = z0; j <= z1; j++) {
      const px = pathX(j * cell);
      const i0 = Math.floor((px - 55) / cell), i1 = Math.floor((px + 55) / cell);
      for (let i = i0; i <= i1; i++) {
        if (hash2(i, j) > 0.3) continue;
        const x = i * cell + hash2(i + 7, j) * cell, z = j * cell + hash2(i, j + 3) * cell;
        if (Math.abs(x - pathX(z)) < 3.2) continue;
        const p = project(x, 0, z);
        if (!p) continue;
        const a = fogA(p.d) * 0.5 * (1 - smooth(40, 120, p.d));
        if (a < 0.01) continue;
        ctx.globalAlpha = a;
        ctx.beginPath();
        const kind = hash2(i + 3, j + 9);
        if (kind < 0.6) {
          const w = (0.2 + kind * 0.6) * p.s;
          ctx.moveTo(p.x - w, p.y); ctx.lineTo(p.x + w, p.y);
        } else {
          const h = 0.28 * p.s, sw = Math.sin(S.t * 1.5 + i) * (0.03 + S.weather.cur.wind * 0.1) * p.s;
          ctx.moveTo(p.x - 0.06 * p.s, p.y); ctx.lineTo(p.x - 0.1 * p.s + sw, p.y - h * 0.8);
          ctx.moveTo(p.x, p.y); ctx.lineTo(p.x + sw, p.y - h);
          ctx.moveTo(p.x + 0.06 * p.s, p.y); ctx.lineTo(p.x + 0.11 * p.s + sw, p.y - h * 0.7);
        }
        ctx.stroke();
      }
    }
  }

  // faint contour lines across the ground wherever it rises, so a climb can be seen
  function drawSlopes(ctx) {
    const step = 9;
    ctx.lineWidth = 0.9;
    for (let z = Math.ceil((cam.z + 4) / step) * step; z < cam.z + S.fogFar * 0.8; z += step) {
      const sl = (groundH(z + 4) - groundH(z - 4)) / 8;
      if (sl < 0.004) continue;
      const pc = project(pathX(z), 0, z);
      if (!pc) continue;
      const a = fogA(pc.d) * Math.min(1, sl * 14) * 0.3;
      if (a < 0.006) continue;
      ctx.globalAlpha = a;
      ctx.beginPath();
      let started = false;
      const px = pathX(z);
      for (let u = -70; u <= 70; u += 7) {
        const zz = z + Math.sin(u * 0.05 + z * 0.01) * 1.2;
        const p = project(px + u, 0, zz);
        if (!p) { started = false; continue; }
        if (!started) { ctx.moveTo(p.x, p.y); started = true; } else ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
    }
  }

  // the path is a glowing grid walkway: edges, lanes and cross tiles
  const LANES = [-1, -2 / 3, -1 / 3, 0, 1 / 3, 2 / 3, 1];
  function drawPath(ctx) {
    const hw = 2.4;
    let prev = null, z = cam.z + 0.5, step = 0.5;
    while (z < cam.z + S.fogFar) {
      const px = pathX(z), w = hw * Math.sqrt(1 + pathDX(z) ** 2);
      const cur = LANES.map(u => project(px + u * w, 0, z));
      if (prev && cur[0] && prev[0]) {
        const a = fogA(cur[0].d) * (1 - smooth(140, 420, cur[0].d) * 0.5);
        if (a > 0.004) {
          for (let i = 0; i < LANES.length; i++) {
            if (!cur[i] || !prev[i]) continue;
            const edge = i === 0 || i === LANES.length - 1;
            ctx.globalAlpha = a * (edge ? 0.95 : 0.45);
            ctx.strokeStyle = edge ? INK : COL.cool;
            ctx.lineWidth = edge ? 1.4 : 0.8;
            ctx.beginPath(); ctx.moveTo(prev[i].x, prev[i].y); ctx.lineTo(cur[i].x, cur[i].y); ctx.stroke();
          }
        }
      }
      prev = cur;
      z += step; step = Math.min(10, step * 1.06);
    }
    // cross tiles
    const tile = 1.8;
    ctx.lineWidth = 0.8;
    ctx.strokeStyle = COL.cool;
    for (let j = Math.ceil((cam.z + 0.6) / tile); j * tile < cam.z + 170; j++) {
      const zz = j * tile, px = pathX(zz), w = hw * Math.sqrt(1 + pathDX(zz) ** 2);
      const L = project(px - w, 0, zz), Rr = project(px + w, 0, zz);
      if (!L || !Rr) continue;
      const a = fogA(L.d) * 0.45 * (1 - smooth(70, 170, L.d));
      if (a < 0.006) continue;
      ctx.globalAlpha = a;
      ctx.beginPath(); ctx.moveTo(L.x, L.y); ctx.lineTo(Rr.x, Rr.y); ctx.stroke();
    }
    // worn marks on the path, for a sense of motion
    ctx.strokeStyle = INK;
    const c = 1.3;
    ctx.lineWidth = 0.9;
    for (let j = Math.floor((cam.z + 1) / c); j * c < cam.z + 55; j++) {
      if (hash2(j, 77) > 0.45) continue;
      const z2 = j * c + hash2(j, 79) * c, u = (hash2(j, 78) - 0.5) * 3.2;
      const p = project(pathX(z2) + u, 0, z2);
      if (!p) continue;
      const a = fogA(p.d) * 0.15 * (1 - smooth(30, 55, p.d));
      if (a < 0.01) continue;
      ctx.globalAlpha = a;
      const w = (0.05 + hash2(j, 80) * 0.12) * p.s;
      ctx.beginPath(); ctx.moveTo(p.x - w, p.y); ctx.lineTo(p.x + w, p.y); ctx.stroke();
    }
  }

  // ---------------- public ----------------
  function resize(w, h) {
    S.W = w; S.H = h;
    S.F = Math.min(Math.hypot(w, h) * 0.5, w * 0.95); // wider view on tall screens
    S.cx = w / 2;
  }

  function init() {
    cam.z = 0;
    for (let z = 45; z < SPAWN; z += rnd(40, 85)) spawnAt(z);
    nextZ = SPAWN;
    for (let i = 0; i < 3; i++) spawn('cloud', rnd(150, 600));
  }

  function setGaze(nx, ny) { gaze.tx = clamp(nx, -1, 1); gaze.ty = clamp(ny, -1, 1); }
  function setPointer(x, y, mouse) { pointer.x = x; pointer.y = y; pointer.mouse = mouse; pointer.active = true; }
  function leavePointer() { pointer.active = false; for (const o of objects) o.hov = false; }

  function update(dt) {
    S.t += dt;
    S.speed += (S.speedTarget - S.speed) * (1 - Math.exp(-dt / 4));
    S.fade += (S.fadeTarget - S.fade) * (1 - Math.exp(-dt / S.fadeTau));
    updatePalette(dt);
    updateTime(dt);
    S.lingerK += (S.lingerT - S.lingerK) * (1 - Math.exp(-dt / 0.8));
    const v = S.speed * (1 - S.lingerK);

    cam.z += v * dt;
    cam.x = pathX(cam.z);
    gaze.x += (gaze.tx - gaze.x) * (1 - Math.exp(-dt * 1.4));
    gaze.y += (gaze.ty - gaze.y) * (1 - Math.exp(-dt * 1.4));
    cam.yaw = Math.atan(pathDX(cam.z + 14)) + gaze.x * 0.3;
    cam.cy = Math.cos(cam.yaw); cam.sy = Math.sin(cam.yaw);
    cam.y = 1.4 + groundH(cam.z) + Math.sin(S.t * 1.7) * 0.015 * (v / 6.5);
    // look a little up the slope while climbing
    const slope = (groundH(cam.z + 30) - groundH(cam.z)) / 30;
    S.climb += (slope - S.climb) * (1 - Math.exp(-dt / 1.5));
    S.hy = S.H * 0.44 - gaze.y * S.H * 0.06 + S.climb * S.F * 0.6;
    finaleUpdate(dt);
    Sound.listen(cam.x, cam.z, cam.yaw);
    footsteps(dt, v);
    updateBreath(dt);

    updateWeather(dt);
    while (nextZ < cam.z + SPAWN) { spawnAt(nextZ); nextZ += rnd(38, 85); }
    while (nextPeak < cam.z + 900) { spawn('peak', nextPeak); nextPeak += rnd(45, 110); }
    updateSky(dt);

    for (const o of objects) {
      const spec = T[o.type];
      if (spec.update) spec.update(o, dt);
      o.excite *= Math.exp(-dt * 1.1);
      if (spec.trig > 0 && !o.passed && o.z - cam.z < spec.trig) { o.passed = true; sing(o, o.sound || spec.sound || o.type, 0.7, o.row || 0); }
    }
    objects = objects.filter(o => { const spec = T[o.type]; return spec.alive ? spec.alive(o) : (o.zEnd || o.z) - cam.z > -6; });

    if (pointer.active && pointer.mouse) hover(pointer.x, pointer.y);
    updateParticles(dt);
    updateFlies(dt);
    for (const r of ripples) r.age += dt;
    ripples = ripples.filter(r => r.age < r.life);
  }

  // ---------------- time of day ----------------
  // A slow day: dusk → night → dawn → golden day → dusk. A 20 minute walk is dusk to dawn.
  const DAY = 1800;
  // how the time of day shapes the palette's sky: brightness of sky and horizon, glow, and dawn's lift toward the light
  const SKY_KEYS = [
    [0.0, { sky: 1, hor: 1, glow: 0.55, lift: 0 }], // dusk
    [0.17, { sky: 0.38, hor: 0.45, glow: 0.22, lift: 0 }], // night
    [0.45, { sky: 0.33, hor: 0.42, glow: 0.2, lift: 0 }],
    [0.6, { sky: 1.6, hor: 1.2, glow: 0.9, lift: 0.5 }], // dawn
    [0.76, { sky: 1.3, hor: 1.3, glow: 0.7, lift: 0.1 }], // golden day
    [1.0, null],
  ];
  SKY_KEYS[SKY_KEYS.length - 1][1] = SKY_KEYS[0][1];
  function skyAt(t) {
    let i = 0;
    while (i < SKY_KEYS.length - 2 && t > SKY_KEYS[i + 1][0]) i++;
    const [t0, A] = SKY_KEYS[i], [t1, B] = SKY_KEYS[i + 1];
    const k = smooth(t0, t1, t), out = {};
    for (const key in A) out[key] = lerp(A[key], B[key], k);
    return out;
  }
  // a timed walk passes enough gates to show every palette before the grand gate at the end
  let planned = [];
  function planGates(secs) {
    objects = objects.filter(o => !planned.includes(o) || o.under);
    planned = [];
    if (!secs) return;
    const U = WALK * secs - 300, n = PALETTES.length - 1;
    for (let i = 0; i < n; i++) {
      const z = cam.z + Math.max(140, (U * (i + 0.5)) / n);
      // clear any unpassed random gate too close to this one
      objects = objects.filter(o => !(o.type === 'gate' && !o.under && Math.abs(o.z - z) < GATE_GAP));
      const g = spawn('gate', z);
      g.born = S.t; // fades in, in case it appears within sight
      planned.push(g);
    }
  }

  // a timed walk always goes from dusk into night, whatever its length
  function setTimeline(secs) {
    if (!secs) { S.todRate = 1 / DAY; S.tlSecs = 0; return; }
    let target;
    if (S.tod < 0.2) target = 0.25; // dusk → full night at the end
    else if (S.tod < 0.45) target = Math.min(S.tod + 0.04, 0.45); // already night: stay in it
    else target = 1.25; // dawn or day: on round through dusk into night
    S.todRate = (target - S.tod) / secs;
    S.tl0 = S.t; S.tlSecs = secs;
  }
  function updateTime(dt) {
    S.tod = (S.tod + dt * S.todRate) % 1;
    const t = S.tod;
    S.night = smooth(0.07, 0.2, t) * (1 - smooth(0.46, 0.58, t));
    S.dawn = smooth(0.5, 0.6, t) * (1 - smooth(0.64, 0.76, t));
    const f = skyAt(t), NIGHT = [6, 7, 16];
    const hor = mixc(mul(PAL.hor, f.hor), PAL.glow, f.lift);
    S.sky = {
      top: mixc(mul(PAL.top, f.sky), NIGHT, S.night * 0.4),
      mid: mixc(mul(PAL.mid, f.sky), NIGHT, S.night * 0.3),
      hor, g0: mixc(PAL.bg, hor, 0.35), gc: PAL.glow, glow: f.glow,
    };
  }

  // stars and a thin moon, fixed in the sky as you turn
  const STARS = [];
  for (let i = 0; i < 190; i++) STARS.push({ az: rnd(-Math.PI, Math.PI), el: 0.03 + Math.pow(Math.random(), 1.4) * 1.0, b: Math.random(), ph: rnd(0, TAU) });
  const MOON = { az: 0.42, el: 0.3 };
  const wrapA = a => Math.atan2(Math.sin(a), Math.cos(a));
  // over a timed walk the moon drifts toward the middle of the view and grows,
  // until it hangs big and glowing just above the last torii
  function moonW() {
    if (!S.tlSecs) return 0;
    return smooth(0.08, 0.97, (S.t - S.tl0) / S.tlSecs);
  }
  function drawMoon(ctx, n) {
    const w = moonW();
    const rel = clamp(wrapA(MOON.az - cam.yaw), -1.3, 1.3);
    let x = S.cx + Math.tan(rel) * S.F, y = S.hy - Math.tan(MOON.el) * S.F * 0.8;
    const r0 = Math.max(9, S.F * 0.022), r = r0 * (1 + 2.6 * w);
    if (w > 0) {
      // where it is heading: centred, high; then right above the grand torii once it is ahead
      let tx = S.cx, ty = S.hy - S.F * 0.36;
      if (finale && !finale.gate.disarmed) {
        const gz = Math.max(finale.z, cam.z + 70);
        const q = project(pathX(gz), 9.6, gz);
        if (q) { tx = q.x; ty = q.y - r * 1.35; }
      }
      const e = w * w * (3 - 2 * w);
      x = lerp(x, tx, e); y = lerp(y, ty, e);
    }
    if (x < -r * 8 || x > S.W + r * 8) return;
    const a = Math.min(1, Math.max(n, w * 0.95));
    if (a < 0.01) return;
    const light = mixc(PAL.ink, WHITE, 0.4 + 0.3 * w);
    // halo, wider and brighter as it grows
    const R = r * (6 + 5 * w);
    const g = ctx.createRadialGradient(x, y, r * 0.8, x, y, R);
    g.addColorStop(0, rgba(light, 0.16 + 0.34 * w)); g.addColorStop(0.35, rgba(PAL.glow, 0.06 + 0.12 * w)); g.addColorStop(1, rgba(PAL.ink, 0));
    ctx.globalAlpha = a; ctx.fillStyle = g; ctx.fillRect(x - R, y - R, R * 2, R * 2);
    ctx.globalAlpha = a * (0.25 + 0.3 * w); ctx.lineWidth = 0.8 + w;
    ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.stroke();
    if (w > 0.3) { ctx.globalAlpha = a * 0.12 * w; ctx.beginPath(); ctx.arc(x, y, r * 1.6, 0, TAU); ctx.stroke(); }
    // the crescent fills toward a full moon
    const inner = lerp(0.3, -1, smooth(0.2, 0.9, w));
    ctx.globalAlpha = a * 0.85; ctx.fillStyle = css(light);
    ctx.beginPath();
    for (let i = 0; i <= 24; i++) { const th = -Math.PI / 2 + (i / 24) * Math.PI; ctx.lineTo(x + r * Math.cos(th), y + r * Math.sin(th)); }
    for (let i = 24; i >= 0; i--) { const th = -Math.PI / 2 + (i / 24) * Math.PI; ctx.lineTo(x + r * inner * Math.cos(th), y + r * Math.sin(th)); }
    ctx.fill();
  }
  function drawStars(ctx) {
    const n = S.night * (1 - S.weather.cur.mist * 0.85) + S.dawn * 0.15;
    if (n < 0.01 && moonW() < 0.01) return;
    ctx.fillStyle = css(mixc(PAL.ink, WHITE, 0.5));
    for (const s of STARS) {
      const rel = wrapA(s.az - cam.yaw);
      if (Math.abs(rel) > 1.2) continue;
      const x = S.cx + Math.tan(rel) * S.F, y = S.hy - Math.tan(s.el) * S.F * 0.8;
      if (y < -4 || x < -4 || x > S.W + 4) continue;
      const tw = 0.65 + 0.35 * Math.sin(S.t * (0.8 + s.b * 2.2) + s.ph);
      ctx.globalAlpha = n * (0.2 + 0.8 * s.b * s.b) * tw * smooth(0.03, 0.14, s.el);
      if (s.b > 0.93) {
        ctx.fillRect(x - 0.5, y - 3, 1, 6); ctx.fillRect(x - 3, y - 0.5, 6, 1);
      } else ctx.fillRect(x, y, s.b > 0.6 ? 2 : 1, s.b > 0.6 ? 2 : 1);
    }
    drawMoon(ctx, n);
    ctx.fillStyle = BG;
  }

  // fireflies at night, gathering by trees and ponds
  const flies = [];
  function newFly(first) {
    const z = cam.z + (first ? rnd(3, 70) : rnd(40, 75));
    let ax = pathX(z) + (Math.random() < 0.5 ? -1 : 1) * rnd(3, 16), az = z;
    if (Math.random() < 0.6) {
      const near = objects.filter(o => (o.type === 'tree' || o.type === 'greattree' || o.type === 'pine' || o.type === 'pond') && o.z > cam.z + 3 && o.z < cam.z + 80);
      if (near.length) { const o = near[(Math.random() * near.length) | 0]; ax = o.x + rnd(-3, 3); az = o.z + rnd(-3, 3); }
    }
    return { ax, az, ay: rnd(0.3, 2.3), ph: rnd(0, TAU), w1: rnd(0.15, 0.4), w2: rnd(0.3, 0.8), rx: rnd(0.4, 1.6), blink: rnd(0.35, 0.8), x: ax, y: 1, z: az };
  }
  function updateFlies(dt) {
    const n = Math.round(S.night * 46 * (1 - S.weather.cur.rain * 0.8));
    while (flies.length < n) flies.push(newFly(true));
    if (flies.length > n && Math.random() < dt * 4) flies.pop();
    for (let i = 0; i < flies.length; i++) {
      let f = flies[i];
      if (f.az - cam.z < 1) f = flies[i] = newFly(false);
      f.x = f.ax + Math.sin(S.t * f.w1 + f.ph) * f.rx + Math.sin(S.t * f.w2 * 1.7 + f.ph * 2) * f.rx * 0.4;
      f.y = f.ay + Math.sin(S.t * f.w2 + f.ph * 1.3) * 0.35;
      f.z = f.az + Math.cos(S.t * f.w1 * 0.8 + f.ph) * f.rx;
    }
  }
  function drawFlies(ctx) {
    if (!flies.length) return;
    const k = Math.min(1, S.night * 1.5), swell = 0.8 + 0.2 * Math.sin((S.t * TAU) / 8);
    const hues = [PAL.glow, PAL.flora, PAL.fauna];
    for (const [i, f] of flies.entries()) {
      const hue = hues[i % hues.length];
      const p = project(f.x, f.y, f.z);
      if (!p) continue;
      const pulse = 0.12 + 0.88 * Math.pow(Math.max(0, Math.sin(S.t * f.blink * 2.4 + f.ph)), 4) * swell;
      const a = fogA(p.d) * k * pulse;
      if (a < 0.01) continue;
      const r = Math.max(1.1, 0.03 * p.s);
      ctx.globalAlpha = a * 0.16; ctx.fillStyle = css(hue);
      ctx.beginPath(); ctx.arc(p.x, p.y, r * 6, 0, TAU); ctx.fill();
      ctx.globalAlpha = a; ctx.fillStyle = css(mixc(hue, WHITE, 0.6));
      ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, TAU); ctx.fill();
    }
    ctx.fillStyle = BG;
  }

  // mist as drifting horizontal scan lines across the low ground
  function drawMist(ctx) {
    const k = smooth(0.15, 0.8, S.weather.cur.mist);
    if (k < 0.01) return;
    ctx.lineWidth = 1;
    const n = 16, span = 340;
    for (let i = 0; i < n; i++) {
      const f = i / n;
      const y = S.hy - S.H * 0.04 + Math.pow(f, 1.5) * S.H * 0.46 + Math.sin(S.t * 0.2 + i) * 3;
      ctx.globalAlpha = k * 0.12 * (1 - f * 0.6);
      const drift = S.t * (6 + i * 2.5) * (i % 2 ? 1 : -1) + i * 137;
      const off = ((drift % span) + span) % span - span;
      const l1 = 60 + hash2(i, 3) * 150, gap = 20 + hash2(i, 4) * 60, l2 = 20 + hash2(i, 5) * 60;
      ctx.beginPath();
      for (let x = off; x < S.W; x += span) {
        ctx.moveTo(x, y); ctx.lineTo(x + l1, y);
        ctx.moveTo(x + l1 + gap, y); ctx.lineTo(x + l1 + gap + l2, y);
      }
      ctx.stroke();
    }
  }

  // ---------------- breathing guide ----------------
  const BREATHS = {
    box: [['in', 4], ['hold', 4], ['out', 4], ['hold', 4]],
    '478': [['in', 4], ['hold', 7], ['out', 8]],
  };
  function updateBreath(dt) {
    const B = S.breath;
    B.alpha += ((B.mode ? 1 : 0) - B.alpha) * (1 - Math.exp(-dt / 1.2));
    if (!B.mode) { B.v *= Math.exp(-dt); return; }
    const pat = BREATHS[B.mode], total = pat.reduce((a, p) => a + p[1], 0);
    B.t = (B.t + dt) % total;
    let t = B.t, i = 0;
    while (t > pat[i][1]) { t -= pat[i][1]; i++; }
    const [name, dur] = pat[i], u = t / dur, ease = 0.5 - 0.5 * Math.cos(Math.PI * u);
    B.phase = name; B.u = t;
    if (name === 'in') B.v = ease; else if (name === 'out') B.v = 1 - ease;
    else B.v = pat[(i + pat.length - 1) % pat.length][0] === 'in' ? 1 : 0;
    if (i !== B.idx) { B.idx = i; Sound.play('breathe', 0, 1, name === 'in' ? 0 : name === 'out' ? 2 : 1); }
  }
  function drawBreath(ctx) {
    const B = S.breath;
    if (B.alpha < 0.01) return;
    const x = vanishX(), y = S.hy, R0 = Math.min(S.W, S.H), rMax = R0 * 0.13;
    const r = R0 * (0.035 + 0.095 * B.v);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r * 1.6);
    g.addColorStop(0, rgba(PAL.glow, 0.18)); g.addColorStop(1, rgba(PAL.glow, 0));
    ctx.globalAlpha = B.alpha; ctx.fillStyle = g; ctx.fillRect(x - r * 1.6, y - r * 1.6, r * 3.2, r * 3.2);
    ctx.lineWidth = 1.2;
    ctx.globalAlpha = B.alpha * 0.6; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.stroke();
    ctx.lineWidth = 1;
    ctx.globalAlpha = B.alpha * 0.22; ctx.beginPath(); ctx.arc(x, y, r * 0.66, 0, TAU); ctx.stroke();
    ctx.globalAlpha = B.alpha * 0.12; ctx.beginPath(); ctx.arc(x, y, rMax, 0, TAU); ctx.stroke();
    if (B.mode) {
      ctx.globalAlpha = B.alpha * 0.55 * smooth(0, 0.7, B.u || 0);
      ctx.fillStyle = INK;
      ctx.font = '300 10px "Helvetica Neue", Helvetica, Arial, sans-serif';
      ctx.textAlign = 'center';
      if ('letterSpacing' in ctx) ctx.letterSpacing = '4px';
      ctx.fillText(B.phase, x + 2, y + rMax + 24);
      if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
      ctx.fillStyle = BG;
    }
  }

  // ---------------- footsteps ----------------
  function footsteps(dt, v) {
    if (v < 0.35 || S.fade > 0.6) return;
    const climbK = clamp(S.climb * 14, 0, 1);
    S.stepPh += dt * (1 / 1.6) * Math.sqrt(v / WALK) * (1 + climbK * 0.1); // one unhurried step every ~1.6 s
    if (S.stepPh < 1) return;
    S.stepPh -= 1; S.stepSide = -S.stepSide;
    const wood = objects.some(o => o.type === 'bridge' && Math.abs(o.z - cam.z) < 3.8);
    Sound.step(wood ? 'wood' : 'stone', S.stepSide, 1 + climbK * 0.6);
  }

  // the light at the end of the path, where it meets the horizon
  function vanishX() {
    const p = project(pathX(cam.z + 400), 0, cam.z + 400);
    return p ? p.x : S.cx;
  }
  function drawSky(ctx) {
    const W = S.W, H = S.H, hy = S.hy, mist = S.weather.cur.mist;
    const K = S.sky, rgb = css;
    let g = ctx.createLinearGradient(0, 0, 0, hy);
    g.addColorStop(0, rgb(K.top)); g.addColorStop(0.7, rgb(K.mid)); g.addColorStop(1, rgb(K.hor));
    ctx.globalAlpha = 1; ctx.fillStyle = g; ctx.fillRect(0, 0, W, hy + 1);
    g = ctx.createLinearGradient(0, hy, 0, H);
    g.addColorStop(0, rgb(K.g0)); g.addColorStop(0.25, BG); g.addColorStop(1, DEEP);
    ctx.fillStyle = g; ctx.fillRect(0, hy, W, H - hy);
    drawStars(ctx);
    const vx = vanishX();
    const r = W * (0.55 + mist * 0.3);
    const gl = K.glow;
    g = ctx.createRadialGradient(vx, hy, 0, vx, hy, r);
    g.addColorStop(0, rgba(K.gc, gl)); g.addColorStop(0.08, rgba(mixc(K.gc, K.hor, 0.25), gl * 0.5));
    g.addColorStop(0.35, rgba(mixc(K.gc, K.hor, 0.6), gl * 0.15)); g.addColorStop(1, rgba(K.hor, 0));
    ctx.fillStyle = g; ctx.fillRect(vx - r, hy - r, r * 2, r * 2);
    // the bright horizon line
    ctx.globalAlpha = (0.2 + gl * 0.3) * (1 - mist * 0.6);
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, hy); ctx.lineTo(W, hy); ctx.stroke();
    ctx.fillStyle = BG;
  }

  // drifting gold motes
  const motes = [];
  function drawMotes(ctx, dt) {
    while (motes.length < 46) motes.push({ x: Math.random() * S.W, y: S.hy + (Math.random() - 0.6) * S.H * 0.6, s: 1 + Math.random() * 2.2, v: 4 + Math.random() * 10, ph: Math.random() * TAU });
    const cols = [COL.ink, COL.flora, COL.fauna, COL.cool, css(PAL.glow)];
    for (const [i, m] of motes.entries()) {
      ctx.fillStyle = cols[i % cols.length];
      m.y -= m.v * dt * 0.3; m.x += Math.sin(S.t * 0.3 + m.ph) * dt * 4;
      if (m.y < S.hy - S.H * 0.45) { m.y = S.hy + Math.random() * S.H * 0.25; m.x = Math.random() * S.W; }
      ctx.globalAlpha = (0.25 + 0.35 * Math.max(0, Math.sin(S.t * 1.3 + m.ph))) * (1 - S.night * 0.65);
      ctx.fillRect(Math.round(m.x), Math.round(m.y), m.s, m.s);
    }
    ctx.fillStyle = BG;
  }

  let lastDraw = 0;
  function draw(ctx) {
    const dt = Math.min(0.05, S.t - lastDraw); lastDraw = S.t;
    ctx.strokeStyle = INK;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    drawSky(ctx);

    for (const o of objects) o.bbox = null;
    for (const o of objects) if (T[o.type].back) { ctx.strokeStyle = COL[ROLE[o.type] || 'ink']; T[o.type].draw(ctx, o); }

    ctx.strokeStyle = COL.cool; drawSlopes(ctx);
    ctx.strokeStyle = COL.flora; drawGround(ctx);
    ctx.strokeStyle = INK; drawPath(ctx);

    const list = objects.filter(o => !T[o.type].back);
    for (const o of list) o.k = (o.zEnd ? clamp(cam.z + 2, o.z, o.zEnd) : o.z) - cam.z;
    list.sort((a, b) => b.k - a.k);
    for (const o of list) { ctx.fillStyle = BG; ctx.strokeStyle = COL[ROLE[o.type] || 'ink']; T[o.type].draw(ctx, o); }
    ctx.strokeStyle = INK;

    drawFlies(ctx);
    ctx.strokeStyle = COL.cool; drawMist(ctx); drawWeather(ctx);
    ctx.strokeStyle = INK;
    drawMotes(ctx, dt);
    drawBreath(ctx);

    ctx.lineWidth = 1.3;
    for (const r of ripples) {
      const k = r.age / r.life, e = 1 - Math.pow(1 - k, 3);
      for (const lag of [0, 0.12, 0.24, 0.36]) {
        const kk = clamp((e - lag) / (1 - lag), 0, 1);
        if (kk <= 0) continue;
        ctx.globalAlpha = 0.55 * (1 - k) * (lag ? 0.6 : 1);
        ctx.beginPath(); ctx.ellipse(r.x, r.y, r.r * kk, r.r * kk * r.ratio, 0, 0, TAU); ctx.stroke();
      }
    }


    if (S.fade > 0.002) {
      ctx.globalAlpha = clamp(S.fade, 0, 1);
      ctx.fillStyle = BG; // the walk ends in the dark
      ctx.fillRect(0, 0, S.W, S.H);
      ctx.fillStyle = BG;
    }
    ctx.globalAlpha = 1;
  }

  return {
    S, init, resize, update, draw, tap, setGaze, setPointer, leavePointer,
    debugSpawn(type, ahead = 30) { return spawn(type, cam.z + ahead); },
    scheduleFinale, cancelFinale,
    setArriveHook(fn) { arriveHook = fn; },
    get finale() { return finale; },
    get climb() { return S.climb; },
    debugWeather(name) { S.weather.name = name; S.weather.tgt = { ...WEATHER[name] }; S.weather.next = 120; },
    get objects() { return objects; },
    get ripples() { return ripples; },
    set speedTarget(v) { S.speedTarget = v; },
    get palette() { return { ink: INK, bg: BG, deep: css(mul(PAL.bg, 2)) }; },
    debugPalette() { nextPalette(); },
    set fadeTarget(v) { S.fadeTarget = v; },
    set fadeTau(v) { S.fadeTau = v; },
    get weather() { return S.weather; },
    set linger(v) { S.lingerT = v ? 1 : 0; },
    set breathMode(m) { S.breath.mode = m; S.breath.t = 0; S.breath.idx = -1; },
    get env() { return { night: S.night, dawn: S.dawn, breath: S.breath.mode ? S.breath.v : -1 }; },
    debugTime(t) { S.tod = t; },
    setTimeline, planGates, WALK,
  };
})();
