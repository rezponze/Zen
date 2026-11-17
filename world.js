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
  const INK = '#202027', BG = '#fbfbf9';
  const SPAWN = 620;
  const cam = { x: 0, y: 1.7, z: 0, yaw: 0, cy: 1, sy: 0 };
  const S = {
    W: 1, H: 1, F: 1, cx: 0, hy: 0, t: 0,
    speed: 1.2, speedTarget: 1.2,
    fade: 1, fadeTarget: 0.45, fadeTau: 3,
    fogFar: 520,
    weather: { name: 'clear', cur: { ...WEATHER.clear }, tgt: { ...WEATHER.clear }, next: 90 },
  };
  const gaze = { x: 0, y: 0, tx: 0, ty: 0 };
  const pointer = { x: -1, y: -1, mouse: false, active: false };
  let objects = [], ripples = [], splashes = [], streaks = [];
  const rainP = [], snowP = [];
  let nextZ = 40, recent = [], lastYaw = 0;
  const sky = { cloud: 4, birds: 14, mountains: 45, whale: 75 };

  // ---------------- projection ----------------
  function project(x, y, z) {
    const dx = x - cam.x, dz = z - cam.z;
    const rz = dx * cam.sy + dz * cam.cy;
    if (rz < 0.35) return null;
    const rx = dx * cam.cy - dz * cam.sy;
    const s = S.F / rz;
    return { x: S.cx + rx * s, y: S.hy - (y - cam.y) * s, s, d: rz };
  }
  function fogA(d) {
    const k = d / (S.fogFar * 0.42);
    return Math.exp(-Math.pow(k, 1.7)) * smooth(0.35, 2.5, d);
  }
  const side = r => (r() < 0.5 ? -1 : 1);
  const panOf = o => (o.sx == null ? 0 : clamp((o.sx - S.cx) / S.cx, -1, 1) * 0.85);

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

  function circle3(ctx, cx, cy, cz, r, phi, n = 56) {
    const cp = Math.cos(phi), sp = Math.sin(phi);
    let started = false;
    for (let k = 0; k <= n; k++) {
      const th = (k / n) * TAU;
      const lx = Math.cos(th) * r;
      const p = project(cx + lx * cp, cy + Math.sin(th) * r, cz + lx * sp);
      if (!p) { started = false; continue; }
      if (!started) { ctx.moveTo(p.x, p.y); started = true; } else ctx.lineTo(p.x, p.y);
    }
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

  // polyhedra for the abstract encounters
  const PHI = (1 + Math.sqrt(5)) / 2;
  function withEdges(V) {
    let min = Infinity;
    for (let i = 0; i < V.length; i++) for (let j = i + 1; j < V.length; j++) min = Math.min(min, Math.hypot(V[i][0] - V[j][0], V[i][1] - V[j][1], V[i][2] - V[j][2]));
    const E = [];
    for (let i = 0; i < V.length; i++) for (let j = i + 1; j < V.length; j++) if (Math.hypot(V[i][0] - V[j][0], V[i][1] - V[j][1], V[i][2] - V[j][2]) < min * 1.01) E.push([i, j]);
    const m = Math.max(...V.map(v => Math.hypot(v[0], v[1], v[2])));
    return { V: V.map(v => v.map(c => c / m)), E };
  }
  const SHAPES = (() => {
    const ico = [];
    for (const a of [-1, 1]) for (const b of [-1, 1]) { ico.push([0, a, b * PHI], [a, b * PHI, 0], [b * PHI, 0, a]); }
    const cube = [];
    for (const a of [-1, 1]) for (const b of [-1, 1]) for (const c of [-1, 1]) cube.push([a, b, c]);
    return [
      withEdges(ico),
      withEdges(cube),
      withEdges([[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]),
      withEdges([[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]]),
    ];
  })();

  // ---------------- encounter types ----------------
  const T = {};

  T.tree = {
    trig: 34,
    init(o, r) {
      o.side = side(r);
      o.off = r() < 0.25 ? 18 + r() * 30 : 4 + r() * 12;
      o.x = pathX(o.z) + o.side * o.off;
      o.max = 5 + (r() < 0.5 ? 1 : 0);
      o.root = genBranch(r, 0, o.max, 1.4 + r() * 0.9);
      o.root.a = (r() - 0.5) * 0.08;
      o.ph = r() * TAU;
      o.blossom = r() < 0.3;
    },
    draw(ctx, o) {
      billboard(ctx, o, o.x, 0, o.z, 3.6, 7.5, (c, lw) => {
        const sway = 0.025 + S.weather.cur.wind * 0.1 + o.excite * 0.14;
        drawBranch(c, o.root, sway, o.ph, o.max, lw, o.blossom);
      });
    },
  };

  T.pine = {
    trig: 34, sound: 'pine',
    init(o, r) {
      o.side = side(r);
      o.off = r() < 0.3 ? 16 + r() * 30 : 4 + r() * 10;
      o.x = pathX(o.z) + o.side * o.off;
      o.h = 5 + r() * 4.5; o.tiers = 5 + ((r() * 4) | 0); o.w0 = 1.5 + r() * 0.9; o.ph = r() * TAU;
    },
    draw(ctx, o) {
      billboard(ctx, o, o.x, 0, o.z, o.w0 + 0.3, o.h, (c, lw) => {
        const sw = (0.04 + S.weather.cur.wind * 0.18 + o.excite * 0.2) * Math.sin(S.t * 1.2 + o.ph);
        c.lineWidth = lw * 2.2;
        c.beginPath(); c.moveTo(0, 0); c.lineTo(sw * o.h * 0.5, o.h); c.stroke();
        c.lineWidth = lw;
        c.beginPath();
        for (let i = 0; i < o.tiers; i++) {
          const f = i / o.tiers;
          const y = o.h * 0.22 + o.h * 0.72 * f;
          const w = o.w0 * (1 - f) + 0.2;
          const tx = sw * o.h * 0.5 * (y / o.h);
          c.moveTo(tx - w, y - 0.15); c.lineTo(tx, y + o.h * 0.18); c.lineTo(tx + w, y - 0.15);
        }
        c.stroke();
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

  T.cairn = {
    trig: 18,
    init(o, r) {
      o.side = side(r); o.off = 3 + r() * 4;
      o.x = pathX(o.z) + o.side * o.off;
      o.st = [];
      const n = 4 + ((r() * 3) | 0);
      let y = 0, rad = 0.5 + r() * 0.15;
      for (let i = 0; i < n; i++) {
        const sq = 0.4 + r() * 0.1;
        o.st.push({ dx: (r() - 0.5) * 0.08, y, rad, sq, pts: stonePts(r) });
        y += rad * sq * 1.85; rad *= 0.8 + r() * 0.06;
      }
      o.h = y;
    },
    draw(ctx, o) {
      billboard(ctx, o, o.x, 0, o.z, 0.7, o.h, c => { c.fillStyle = BG; for (const s of o.st) drawStone(c, s.dx, s.y, s.rad, s.sq, s.pts); });
    },
  };

  T.gate = {
    trig: 22,
    init(o) { o.x = pathX(o.z); },
    draw(ctx, o) {
      billboard(ctx, o, o.x, 0, o.z, 4.2, 5.4, (c, lw) => {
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
      });
    },
  };

  T.lamp = {
    trig: 18,
    init(o, r) { o.side = side(r); o.x = pathX(o.z) + o.side * 3.3; o.ph = r() * TAU; },
    draw(ctx, o) {
      billboard(ctx, o, o.x, 0, o.z, 0.9, 3.9, (c, lw) => {
        c.scale(-o.side, 1);
        c.lineWidth = lw * 1.6;
        c.beginPath();
        c.moveTo(-0.18, 0); c.lineTo(0.18, 0);
        c.moveTo(0, 0); c.lineTo(0, 3.4);
        c.quadraticCurveTo(0, 3.78, 0.48, 3.75);
        c.stroke();
        c.lineWidth = lw;
        c.beginPath();
        c.moveTo(0.48, 3.75); c.lineTo(0.48, 3.62);
        c.moveTo(0.33, 3.62); c.lineTo(0.63, 3.62); c.lineTo(0.57, 3.26); c.lineTo(0.39, 3.26); c.closePath();
        c.fillStyle = BG; c.fill(); c.stroke();
        const glow = 0.5 + 0.5 * Math.sin(S.t * 0.9 + o.ph);
        c.globalAlpha *= 0.18 + 0.25 * o.excite;
        c.beginPath(); c.arc(0.48, 3.44, 0.42 + glow * 0.08 + o.excite * 0.3, 0, TAU); c.stroke();
        c.beginPath(); c.arc(0.48, 3.44, 0.7 + glow * 0.12 + o.excite * 0.6, 0, TAU); c.globalAlpha *= 0.5; c.stroke();
      });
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

  T.pylons = {
    trig: 70,
    init(o, r) {
      o.side = side(r); o.n = 4 + ((r() * 3) | 0); o.gap = 42 + r() * 10; o.off = 24 + r() * 20;
      o.h = 15 + r() * 4; o.zEnd = o.z + o.gap * (o.n - 1);
      o.P = [];
      for (let k = 0; k < o.n; k++) { const z = o.z + k * o.gap; o.P.push([pathX(z) + o.side * (o.off + k * 2.5), z]); }
    },
    draw(ctx, o) {
      const b = bbNew(), h = o.h;
      for (let k = o.n - 1; k >= 0; k--) {
        const [x, z] = o.P[k];
        const p = project(x, 0, z);
        if (!p) continue;
        if (k === 0 || o.sx == null) o.sx = p.x;
        stamp(ctx, o, p, 0.8, c => {
          const bw = 1.8, tw = 0.45, w = y => lerp(bw, tw, y / (h * 0.85));
          c.beginPath();
          c.moveTo(-bw, 0); c.lineTo(-tw, h * 0.85); c.lineTo(0, h); c.lineTo(tw, h * 0.85); c.lineTo(bw, 0);
          const lv = [0, 0.2, 0.38, 0.54, 0.66, 0.78, 0.85].map(f => f * h);
          for (let i = 1; i < lv.length; i++) {
            const y0 = lv[i - 1], y1 = lv[i];
            c.moveTo(-w(y1), y1); c.lineTo(w(y1), y1);
            c.moveTo(-w(y0), y0); c.lineTo(w(y1), y1);
            c.moveTo(w(y0), y0); c.lineTo(-w(y1), y1);
          }
          c.moveTo(-3.6, h * 0.66); c.lineTo(3.6, h * 0.66);
          c.moveTo(-3.6, h * 0.66); c.lineTo(-w(h * 0.6), h * 0.6);
          c.moveTo(3.6, h * 0.66); c.lineTo(w(h * 0.6), h * 0.6);
          c.moveTo(-2.6, h * 0.8); c.lineTo(2.6, h * 0.8);
          for (const ax of [-3.6, 3.6]) { c.moveTo(ax, h * 0.66); c.lineTo(ax, h * 0.66 - 0.7); }
          for (const ax of [-2.6, 2.6]) { c.moveTo(ax, h * 0.8); c.lineTo(ax, h * 0.8 - 0.7); }
          c.stroke();
        });
        bbAdd(b, p.x - 3.6 * p.s, p.y - h * p.s, p.x + 3.6 * p.s, p.y);
      }
      // sagging wires between towers
      ctx.lineWidth = 0.8;
      for (let k = 0; k < o.n - 1; k++) {
        const [x0, z0] = o.P[k], [x1, z1] = o.P[k + 1];
        for (const [ax, ay] of [[-3.6, h * 0.66 - 0.7], [3.6, h * 0.66 - 0.7], [-2.6, h * 0.8 - 0.7], [2.6, h * 0.8 - 0.7]]) {
          const M = project((x0 + x1) / 2 + ax, ay - 2.4, (z0 + z1) / 2);
          if (!M) continue;
          const a = fogA(M.d) * 0.55;
          if (a < 0.004) continue;
          ctx.globalAlpha = a;
          ctx.beginPath();
          const pts = [];
          for (let i = 0; i <= 12; i++) {
            const f = i / 12;
            pts.push([lerp(x0, x1, f) + ax, ay - 2.4 * 4 * f * (1 - f), lerp(z0, z1, f)]);
          }
          poly3(ctx, pts);
          ctx.stroke();
        }
      }
      bbSet(o, b);
    },
  };

  T.deer = {
    trig: 46,
    init(o, r) {
      o.side = side(r); o.off = 6 + r() * 14;
      o.x = pathX(o.z) + o.side * o.off;
      o.dir = side(r); o.buck = r() < 0.5; o.sc = 1;
      o.head = -0.9; o.tgt = -0.9; o.next = 2 + r() * 4;
    },
    update(o, dt) {
      o.next -= dt;
      if (o.next < 0) { o.tgt = o.tgt < 0 ? 1.05 : -0.9; o.next = o.tgt < 0 ? 5 + Math.random() * 6 : 3 + Math.random() * 4; }
      o.head += (o.tgt - o.head) * Math.min(1, dt * 1.6);
    },
    touch(o) { o.tgt = 1.15; o.next = 7; },
    draw(ctx, o) {
      billboard(ctx, o, o.x, 0, o.z, 1.1 * o.sc, 2.3 * o.sc, c => {
        c.scale(o.dir * o.sc, o.sc);
        c.fillStyle = BG;
        c.beginPath();
        // legs with a slight knee
        for (const lx of [-0.5, -0.36, 0.38, 0.52]) { c.moveTo(lx, 0.9); c.lineTo(lx - 0.04, 0.45); c.lineTo(lx + 0.01, 0); }
        c.stroke();
        c.beginPath(); c.ellipse(0, 1.05, 0.72, 0.27, 0, 0, TAU); c.fill(); c.stroke();
        const a = o.head, nx = 0.56, ny = 1.16;
        const hx = nx + Math.cos(a) * 0.62, hy = ny + Math.sin(a) * 0.62;
        c.beginPath();
        c.moveTo(nx, ny + 0.06); c.lineTo(hx, hy);
        c.moveTo(nx - 0.1, ny - 0.08); c.lineTo(hx - 0.04, hy - 0.08);
        c.moveTo(-0.7, 1.12); c.lineTo(-0.8, 1.02);
        c.stroke();
        const bAng = a * 0.5 - 0.5;
        c.beginPath(); c.ellipse(hx + Math.cos(bAng) * 0.13, hy + Math.sin(bAng) * 0.13 - 0.03, 0.18, 0.075, bAng, 0, TAU); c.fill(); c.stroke();
        c.beginPath();
        c.moveTo(hx - 0.02, hy + 0.02); c.lineTo(hx - 0.2, hy + 0.12);
        c.moveTo(hx + 0.02, hy + 0.02); c.lineTo(hx - 0.12, hy + 0.17);
        if (o.buck) {
          c.moveTo(hx, hy + 0.04); c.lineTo(hx - 0.06, hy + 0.42); c.lineTo(hx - 0.22, hy + 0.62);
          c.moveTo(hx - 0.04, hy + 0.25); c.lineTo(hx + 0.08, hy + 0.42);
          c.moveTo(hx - 0.1, hy + 0.48); c.lineTo(hx - 0.02, hy + 0.62);
        }
        c.stroke();
      });
    },
  };

  T.fox = {
    trig: -1,
    init(o, r) { o.dir = side(r); o.fx = -o.dir * 13; o.state = 0; o.pause = 0; o.paused = false; o.look = 0; o.ph = 0; o.x = pathX(o.z) + o.fx; },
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
      o.x = pathX(o.z) + o.fx;
    },
    alive(o) { return !o.gone && o.z - cam.z > -4; },
    touch(o) { o.pause = Math.max(o.pause, 1.4); },
    draw(ctx, o) {
      billboard(ctx, o, o.x, 0, o.z, 1, 0.9, c => {
        c.scale(o.dir, 1);
        c.fillStyle = BG;
        const mv = o.state === 1 ? 1 : 0;
        const sw = Math.sin(o.ph) * 0.09 * mv;
        c.beginPath();
        [[-0.26, 1], [-0.17, -1], [0.2, -1], [0.29, 1]].forEach(([x, s]) => { c.moveTo(x, 0.36); c.lineTo(x + sw * s, 0); });
        c.stroke();
        const tw = Math.sin(S.t * 2.2) * 0.04;
        c.beginPath();
        c.moveTo(-0.33, 0.47); c.quadraticCurveTo(-0.72, 0.62 + tw, -0.95, 0.38 + tw);
        c.quadraticCurveTo(-0.7, 0.3, -0.35, 0.37); c.closePath(); c.fill(); c.stroke();
        c.beginPath(); c.ellipse(0, 0.42, 0.38, 0.12, 0, 0, TAU); c.fill(); c.stroke();
        const hy = 0.6 + o.look * 0.05, sn = 0.26 * (1 - o.look * 0.55);
        c.beginPath();
        c.moveTo(0.3, 0.48); c.lineTo(0.4, hy - 0.05);
        c.moveTo(0.36, hy); c.lineTo(0.43 + sn, hy - 0.07); c.lineTo(0.42, hy - 0.11); c.closePath();
        c.moveTo(0.38, hy); c.lineTo(0.4, hy + 0.14); c.lineTo(0.46, hy + 0.02);
        c.moveTo(0.46, hy + 0.02); c.lineTo(0.51, hy + 0.13); c.lineTo(0.53, hy - 0.01);
        c.fill(); c.stroke();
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
    },
    update(o, dt) {
      if (Math.random() < dt * (0.35 + S.weather.cur.rain * 3)) {
        const th = Math.random() * TAU, rr = Math.sqrt(Math.random()) * 0.7;
        o.rip.push({ x: Math.cos(th) * o.R * rr, z: Math.sin(th) * o.R * 0.8 * rr, age: 0, max: 0.5 + Math.random() * 1.1 });
      }
      for (const q of o.rip) q.age += dt;
      o.rip = o.rip.filter(q => q.age < 3);
    },
    touch(o) { for (let i = 0; i < 3; i++) o.rip.push({ x: 0, z: 0, age: -i * 0.4, max: o.R * 0.75 }); },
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
      ctx.globalAlpha = a * 0.35;
      ctx.beginPath(); ground3(ctx, o.x, o.z, o.R * 0.9, o.R * 0.72, 44); ctx.stroke();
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

  T.rings = {
    trig: -1,
    init(o, r) {
      o.n = 3 + ((r() * 3) | 0); o.gap = 13 + r() * 5; o.zEnd = o.z + o.gap * (o.n - 1); o.r = 2.8 + r() * 0.6;
      o.rs = [];
      for (let i = 0; i < o.n; i++) o.rs.push({ hit: false, glow: 0, ph: r() * TAU });
    },
    update(o, dt) {
      for (let i = 0; i < o.n; i++) {
        const rr = o.rs[i];
        if (!rr.hit && o.z + i * o.gap - cam.z < 1.2) { rr.hit = true; rr.glow = 1; Sound.play('rings', 0, 0.9, i); }
        rr.glow *= Math.exp(-dt * 0.9);
      }
    },
    touch(o) { o.rs.forEach(rr => (rr.glow = Math.max(rr.glow, 0.8))); },
    draw(ctx, o) {
      const b = bbNew();
      for (let i = o.n - 1; i >= 0; i--) {
        const zi = o.z + i * o.gap, d = zi - cam.z;
        if (d < 0.5) continue;
        const rr = o.rs[i], cx = pathX(zi);
        const phi = 0.35 * Math.sin(S.t * 0.25 + rr.ph);
        const a = fogA(d) * 0.9 * (1 + o.excite * 0.5);
        if (a < 0.004) continue;
        const pc = project(cx, 2.2, zi);
        if (!pc) continue;
        o.sx = pc.x;
        ctx.globalAlpha = Math.min(1, a);
        ctx.lineWidth = 0.9 + Math.min(1.2, pc.s / 120);
        ctx.beginPath(); circle3(ctx, cx, 2.2, zi, o.r, phi); ctx.stroke();
        ctx.globalAlpha = a * 0.45;
        ctx.lineWidth = 0.8;
        ctx.beginPath(); circle3(ctx, cx, 2.2, zi, o.r * 1.06, phi); ctx.stroke();
        const g = Math.max(rr.glow, o.excite);
        if (g > 0.02) {
          ctx.globalAlpha = a * g * 0.6;
          ctx.beginPath(); circle3(ctx, cx, 2.2, zi, o.r * (1.1 + (1 - g) * 0.5), phi); ctx.stroke();
        }
        if (d < 90) bbAdd(b, pc.x - o.r * pc.s, pc.y - o.r * pc.s, pc.x + o.r * pc.s, pc.y + o.r * pc.s);
      }
      bbSet(o, b);
    },
  };

  T.poly = {
    trig: 26,
    init(o, r) {
      o.side = side(r); o.off = 4.5 + r() * 4;
      o.x = pathX(o.z) + o.side * o.off; o.y = 2.6 + r() * 1.2; o.size = 0.8 + r() * 0.7;
      o.shape = SHAPES[(r() * SHAPES.length) | 0];
      o.ax = r() * TAU; o.ay = r() * TAU; o.bob = 0;
    },
    update(o, dt) {
      const sp = 1 + o.excite * 6;
      o.ax += dt * 0.21 * sp; o.ay += dt * 0.33 * sp;
      o.bob = Math.sin(S.t * 0.6 + o.ax * 0.3) * 0.2;
    },
    draw(ctx, o) {
      const pc = project(o.x, o.y + o.bob, o.z);
      if (!pc) return;
      o.sx = pc.x;
      const a = fogA(pc.d);
      if (a < 0.003) return;
      const ca = Math.cos(o.ax), sa = Math.sin(o.ax), cb = Math.cos(o.ay), sb = Math.sin(o.ay);
      const P = o.shape.V.map(([x, y, z]) => {
        const y1 = y * ca - z * sa, z1 = y * sa + z * ca;
        const x2 = x * cb + z1 * sb, z2 = -x * sb + z1 * cb;
        return project(o.x + x2 * o.size, o.y + o.bob + y1 * o.size, o.z + z2 * o.size);
      });
      ctx.globalAlpha = Math.min(1, a * (1 + o.excite * 0.6));
      ctx.lineWidth = screenLW(pc, o);
      ctx.beginPath();
      for (const [i, j] of o.shape.E) { if (P[i] && P[j]) { ctx.moveTo(P[i].x, P[i].y); ctx.lineTo(P[j].x, P[j].y); } }
      ctx.stroke();
      ctx.globalAlpha = a * 0.22;
      ctx.lineWidth = 1;
      ctx.beginPath(); ground3(ctx, o.x, o.z, o.size * 0.7, o.size * 0.7, 28); ctx.stroke();
      o.bbox = [pc.x - o.size * pc.s * 1.2, pc.y - o.size * pc.s * 1.2, pc.x + o.size * pc.s * 1.2, pc.y + o.size * pc.s * 1.2];
    },
  };

  T.light = {
    trig: 46,
    init(o, r) {
      o.th = [];
      const n = 5 + ((r() * 5) | 0);
      for (let i = 0; i < n; i++) o.th.push({ u: (r() < 0.5 ? -1 : 1) * (3.5 + r() * 16), dz: r() * 35, h: 25 + r() * 45, ph: r() * TAU, sp: 2 + r() * 4 });
      o.zEnd = o.z + 35;
    },
    draw(ctx, o) {
      const b = bbNew();
      for (const th of o.th) {
        const z = o.z + th.dz, x = pathX(z) + th.u;
        const B = project(x, 0, z), Tp = project(x, th.h, z);
        if (!B || !Tp) continue;
        const a = fogA(B.d) * (0.3 + 0.25 * Math.sin(S.t * 1.7 + th.ph)) * (1 + o.excite * 1.5);
        if (a < 0.004) continue;
        o.sx = B.x;
        ctx.globalAlpha = Math.min(1, a);
        ctx.lineWidth = 0.9;
        ctx.beginPath(); ctx.moveTo(B.x, B.y); ctx.lineTo(Tp.x, Tp.y); ctx.stroke();
        const y = (S.t * th.sp * (1 + o.excite * 3) + th.ph * 10) % th.h;
        const D = project(x, y, z);
        if (D) {
          ctx.globalAlpha = Math.min(1, a * 2);
          ctx.beginPath(); ctx.arc(D.x, D.y, 1.6 + Math.min(2, D.s / 80), 0, TAU); ctx.stroke();
        }
        if (B.d < 100) bbAdd(b, B.x - 14, Tp.y, B.x + 14, B.y);
      }
      bbSet(o, b);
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
        o.m.push({ dx: -o.dir * k * 1.5 * (0.8 + r() * 0.4), dy: (r() - 0.5) * 0.8, dz: s * k * 1.4 + (r() - 0.5), ph: r() * TAU, rate: 5 + r() * 2, size: 0.7 + r() * 0.4, vy: 0 });
      }
    },
    update(o, dt) {
      o.x += o.dir * o.v * dt; o.z += o.vz * dt; o.life -= dt;
      for (const m of o.m) { m.dy += m.vy * dt; m.vy *= Math.exp(-dt * 0.7); }
      if (!o.passed && Math.abs(o.x - pathX(o.z)) < 35) { o.passed = true; Sound.play('birds', panOf(o), 0.75); }
      else if (o.passed && Math.random() < dt * 0.05) Sound.play('birds', panOf(o), 0.45);
    },
    alive(o) { return o.life > 0 && o.z - cam.z > -5; },
    touch(o) { for (const m of o.m) { m.vy = 2.5 + Math.random() * 3.5; m.rate *= 1.15; } },
    draw(ctx, o) {
      const b = bbNew();
      for (const m of o.m) {
        const p = project(o.x + m.dx, o.y + m.dy, o.z + m.dz);
        if (!p) continue;
        const a = fogA(p.d) * (1 + o.excite * 0.5);
        if (a < 0.004) continue;
        o.sx = p.x;
        const sz = Math.max(2.4, m.size * p.s), w = sz, up = Math.sin(S.t * m.rate * (1 + o.excite) + m.ph) * sz * 0.5;
        ctx.globalAlpha = Math.min(1, a);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(p.x - w, p.y - up);
        ctx.quadraticCurveTo(p.x - w * 0.45, p.y - sz * 0.35, p.x, p.y);
        ctx.quadraticCurveTo(p.x + w * 0.45, p.y - sz * 0.35, p.x + w, p.y - up);
        ctx.stroke();
        bbAdd(b, p.x - w - 6, p.y - sz - 6, p.x + w + 6, p.y + sz + 6);
      }
      bbSet(o, b);
    },
  };

  T.whale = {
    trig: -1, sky: true,
    init(o, r) {
      o.dir = side(r); o.z = cam.z + 170 + r() * 130; o.x = pathX(o.z) - o.dir * (150 + r() * 30);
      o.y = 22 + r() * 12; o.L = 38 + r() * 10; o.v = 7 + r() * 3; o.vz = 2.5 + r() * 1.5; o.ph = r() * TAU;
      o.sang = 0;
    },
    update(o, dt) {
      o.x += o.dir * o.v * dt; o.z += o.vz * dt;
      o.sang -= dt;
      const near = Math.abs(o.x - pathX(o.z)) < 55;
      if (!o.passed && near) { o.passed = true; o.sang = 25; Sound.play('whale', panOf(o), 0.9); }
      else if (o.passed && o.sang < 0 && Math.random() < dt * 0.08) { o.sang = 20; Sound.play('whale', panOf(o), 0.6); }
    },
    alive(o) { return o.z - cam.z > -10 && Math.abs(o.x - pathX(o.z)) < 220; },
    // a humpback: flat knobbly head, deep pleated throat, very long pale flippers,
    // a small hump far back and broad flukes. Local units are body lengths, facing +x.
    draw(ctx, o) {
      const y = o.y + Math.sin(S.t * 0.25 + o.ph) * 1.5;
      const p = billboard(ctx, o, o.x, y, o.z, 0, 0, (c, lw) => {
        c.scale(o.dir * o.L, o.L);
        c.rotate(-0.05 + Math.sin(S.t * 0.25 + o.ph + 1) * 0.04);
        c.lineWidth = lw / o.L;
        const sp = 0.75 * (1 + o.excite * 2);
        const wave = Math.sin(S.t * sp + o.ph);
        // the body flexes from the middle back; the head stays steady
        const bend = x => wave * 0.07 * Math.pow(Math.max(0, 0.1 - x) / 0.6, 2);
        const B = (x, yy) => [x, yy + bend(x)];
        const M = (x, yy) => c.moveTo(...B(x, yy));
        const L = (x, yy) => c.lineTo(...B(x, yy));
        const Q = (a, b, x, yy) => c.quadraticCurveTo(...B(a, b), ...B(x, yy));
        const C = (a, b, d, e, x, yy) => c.bezierCurveTo(...B(a, b), ...B(d, e), ...B(x, yy));
        const fl = Math.sin(S.t * sp + o.ph - 0.9) * 0.05, fs = Math.sin(S.t * sp * 0.7 + o.ph) * 0.025;
        c.fillStyle = BG;

        // far flipper, half hidden behind the body
        const a0 = c.globalAlpha;
        c.globalAlpha = a0 * 0.45;
        c.beginPath(); M(0.16, -0.14); Q(0.09, -0.26 + fs, 0.02, -0.33 + fs); Q(0.0, -0.24, 0.08, -0.15);
        c.fill(); c.stroke();
        c.globalAlpha = a0;

        // body outline
        const tx = -0.44;
        c.beginPath();
        M(0.5, 0.0);
        C(0.47, 0.045, 0.38, 0.07, 0.25, 0.092);                 // flat head
        C(0.1, 0.13, -0.05, 0.13, -0.17, 0.1);                   // broad back
        Q(-0.195, 0.124, -0.235, 0.092);                         // small dorsal hump
        C(-0.3, 0.08, -0.38, 0.052, tx, 0.03);                   // thick tail stock
        Q(tx - 0.02, 0.05 + fl * 0.5, tx - 0.1, 0.075 + fl);     // upper fluke
        Q(tx - 0.13, 0.05 + fl, tx - 0.11, 0.025 + fl * 0.6);    // swept trailing edge
        Q(tx - 0.06, 0.0, tx - 0.11, -0.03 + fl * 0.6);          // notch
        Q(tx - 0.13, -0.05 + fl, tx - 0.1, -0.065 + fl);         // lower fluke
        Q(tx - 0.02, -0.045 + fl * 0.5, tx, -0.024);
        C(-0.36, -0.05, -0.25, -0.1, -0.12, -0.14);              // underside
        C(0.0, -0.19, 0.15, -0.195, 0.28, -0.135);               // deep pleated throat
        C(0.38, -0.1, 0.46, -0.055, 0.5, 0.0);                   // lower jaw
        c.closePath();
        c.fill(); c.stroke();

        // mouth line, eye
        c.beginPath(); M(0.5, 0.0); Q(0.42, -0.012, 0.27, -0.038); c.stroke();
        c.beginPath(); c.arc(...B(0.255, -0.018), 0.0075, 0, TAU); c.stroke();
        // knobs (tubercles) along the snout and jaw
        for (let i = 0; i < 7; i++) {
          const x = 0.31 + i * 0.026;
          c.beginPath(); c.arc(...B(x, 0.088 - (x - 0.25) * 0.32 + 0.004), 0.0055, 0, TAU); c.stroke();
        }
        for (let i = 0; i < 4; i++) {
          const x = 0.36 + i * 0.03;
          c.beginPath(); c.arc(...B(x, -0.07 + (x - 0.36) * 0.55), 0.005, 0, TAU); c.stroke();
        }
        // throat pleats and the pale belly line
        c.globalAlpha = a0 * 0.5;
        c.beginPath();
        for (let i = 0; i < 7; i++) { M(0.44 - i * 0.012, -0.055 - i * 0.014); Q(0.28, -0.1 - i * 0.012, 0.06 - i * 0.018, -0.13 - i * 0.004); }
        M(0.05, -0.1); C(-0.08, -0.08, -0.22, -0.05, -0.34, -0.025);
        c.stroke();
        c.globalAlpha = a0;

        // near flipper: very long, pale, with a scalloped leading edge
        const root = [0.22, -0.12], tip = [-0.07, -0.44 + fs];
        c.beginPath();
        M(...root);
        const n = 9;
        for (let i = 1; i <= n; i++) {
          const f = i / n;
          const x = lerp(root[0], tip[0], f), yy = lerp(root[1], tip[1], f);
          const bump = (i % 2 ? 0.012 : 0.004) * (1 - f * 0.6);
          L(x + bump * 0.8, yy + bump * 0.5);
        }
        Q(-0.1, -0.39 + fs * 0.8, -0.02, -0.27);
        Q(0.05, -0.17, 0.11, -0.135);
        c.fill(); c.stroke();
      }, 0.85);
      if (p) o.bbox = [p.x - o.L * 0.6 * p.s, p.y - o.L * 0.16 * p.s, p.x + o.L * 0.6 * p.s, p.y + o.L * 0.44 * p.s];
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
  const POOL = [
    ['tree', 14], ['pine', 8], ['stones', 7], ['cairn', 4], ['gate', 3], ['lamp', 4], ['bench', 3], ['bridge', 2],
    ['pylons', 2], ['deer', 7], ['fox', 3], ['fish', 2], ['butterflies', 4], ['pond', 3], ['grass', 5], ['river', 2],
    ['rings', 2], ['poly', 3], ['light', 2],
  ];
  const LONG = new Set(['pylons', 'river', 'rings', 'grass', 'light', 'bridge']);

  function spawn(type, z) {
    const o = { type, z, x: 0, y: 0, excite: 0, passed: false, lastTouch: -9, bbox: null, sx: null, seed: (Math.random() * 4294967295) >>> 0 };
    T[type].init(o, mulberry(o.seed));
    objects.push(o);
    return o;
  }

  function spawnAt(z) {
    const busy = objects.some(o => LONG.has(o.type) && (o.zEnd || o.z) > z - 20);
    const pool = POOL.filter(([n]) => !recent.includes(n) && !(busy && LONG.has(n)));
    let tot = 0;
    for (const [, w] of pool) tot += w;
    let r = Math.random() * tot, type = pool[0][0];
    for (const [n, w] of pool) { r -= w; if (r <= 0) { type = n; break; } }
    recent.push(type); if (recent.length > 3) recent.shift();
    const o = spawn(type, z);
    // deer sometimes come as a doe with a fawn or two
    if (type === 'deer' && Math.random() < 0.5) {
      const n = 1 + ((Math.random() * 2) | 0);
      for (let i = 0; i < n; i++) {
        const g = spawn('deer', z + rnd(-3, 3));
        g.side = o.side; g.off = o.off + rnd(-2.5, 2.5); g.x = pathX(g.z) + g.side * g.off;
        g.dir = Math.random() < 0.75 ? o.dir : -o.dir;
        g.buck = false; g.sc = rnd(0.55, 0.7); g.next = rnd(0.5, 4);
        g.passed = true;
      }
    }
    // trees like company: sometimes a small grove
    if ((type === 'tree' || type === 'pine') && Math.random() < 0.45) {
      const n = 1 + ((Math.random() * 3) | 0);
      for (let i = 0; i < n; i++) {
        const g = spawn(Math.random() < 0.6 ? type : type === 'tree' ? 'pine' : 'tree', z + rnd(-12, 12));
        g.side = o.side; g.off = o.off + rnd(-3, 6); g.x = pathX(g.z) + g.side * Math.max(3.5, g.off);
        g.passed = true; // only the first in a grove sings on its own
      }
    }
  }

  function updateSky(dt) {
    const w = S.weather.cur;
    sky.cloud -= dt; sky.birds -= dt; sky.mountains -= dt; sky.whale -= dt;
    if (sky.whale < 0) {
      if (!objects.some(o => o.type === 'whale')) spawn('whale', 0);
      sky.whale = rnd(200, 380);
    }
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

  // ---------------- interaction ----------------
  function ripple(x, y, ratio, r) { ripples.push({ x, y, ratio, r, age: 0, life: 2.2 }); }

  function touch(o, strong) {
    if (S.t - o.lastTouch < 0.9) return;
    o.lastTouch = S.t;
    o.excite = 1;
    const spec = T[o.type];
    if (spec.touch) spec.touch(o);
    Sound.play(spec.sound || o.type, panOf(o), strong ? 1 : 0.85, (Math.random() * 4) | 0);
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
    const wx = (w.wind * 160 + 30);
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
      let n = w.rain * 26 * dt;
      while (n > 0) {
        if (Math.random() < n) {
          const z = cam.z + rnd(2, 26), x = pathX(z) + rnd(-9, 9);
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
      const vx = (w.wind * 160 + 30);
      for (const band of [0, 1]) {
        ctx.globalAlpha = band ? 0.2 : 0.1;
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
        ctx.globalAlpha = (1 - k) * 0.35 * fogA(p.d);
        const r = (0.05 + k * 0.22) * p.s;
        ctx.beginPath(); ctx.ellipse(p.x, p.y, r, r * 0.3, 0, 0, TAU); ctx.stroke();
      }
    }
    if (snowP.length) {
      ctx.fillStyle = INK;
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

  function drawPath(ctx) {
    const hw = 1.7;
    let pl = null, pr = null, z = cam.z + 0.5, step = 0.5;
    ctx.lineWidth = 1.2;
    while (z < cam.z + S.fogFar) {
      const px = pathX(z), w = hw * Math.sqrt(1 + pathDX(z) ** 2);
      const L = project(px - w, 0, z), Rr = project(px + w, 0, z);
      if (L && Rr && pl && pr) {
        const a = fogA(L.d) * 0.85 * (1 - smooth(120, 380, L.d) * 0.6);
        if (a > 0.004) {
          ctx.globalAlpha = a;
          ctx.beginPath(); ctx.moveTo(pl.x, pl.y); ctx.lineTo(L.x, L.y); ctx.moveTo(pr.x, pr.y); ctx.lineTo(Rr.x, Rr.y); ctx.stroke();
        }
      }
      pl = L; pr = Rr;
      z += step; step = Math.min(10, step * 1.06);
    }
    // worn marks on the path, for a sense of motion
    const c = 1.3;
    ctx.lineWidth = 0.9;
    for (let j = Math.floor((cam.z + 1) / c); j * c < cam.z + 55; j++) {
      if (hash2(j, 77) > 0.45) continue;
      const z2 = j * c + hash2(j, 79) * c, u = (hash2(j, 78) - 0.5) * 3.2;
      const p = project(pathX(z2) + u, 0, z2);
      if (!p) continue;
      const a = fogA(p.d) * 0.3 * (1 - smooth(30, 55, p.d));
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

    cam.z += S.speed * dt;
    cam.x = pathX(cam.z);
    gaze.x += (gaze.tx - gaze.x) * (1 - Math.exp(-dt * 1.4));
    gaze.y += (gaze.ty - gaze.y) * (1 - Math.exp(-dt * 1.4));
    cam.yaw = Math.atan(pathDX(cam.z + 14)) + gaze.x * 0.3;
    cam.cy = Math.cos(cam.yaw); cam.sy = Math.sin(cam.yaw);
    cam.y = 1.4 + Math.sin(S.t * 1.7) * 0.015 * (S.speed / 6.5);
    S.hy = S.H * 0.44 - gaze.y * S.H * 0.06;

    updateWeather(dt);
    while (nextZ < cam.z + SPAWN) { spawnAt(nextZ); nextZ += rnd(38, 85); }
    updateSky(dt);

    for (const o of objects) {
      const spec = T[o.type];
      if (spec.update) spec.update(o, dt);
      o.excite *= Math.exp(-dt * 1.1);
      if (spec.trig > 0 && !o.passed && o.z - cam.z < spec.trig) { o.passed = true; Sound.play(spec.sound || o.type, panOf(o), 0.7); }
    }
    objects = objects.filter(o => { const spec = T[o.type]; return spec.alive ? spec.alive(o) : (o.zEnd || o.z) - cam.z > -6; });

    if (pointer.active && pointer.mouse) hover(pointer.x, pointer.y);
    updateParticles(dt);
    for (const r of ripples) r.age += dt;
    ripples = ripples.filter(r => r.age < r.life);
  }

  function draw(ctx) {
    ctx.globalAlpha = 1;
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, S.W, S.H);
    ctx.strokeStyle = INK;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';

    // horizon whisper
    ctx.globalAlpha = 0.05 * (1 - S.weather.cur.mist * 0.8);
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, S.hy); ctx.lineTo(S.W, S.hy); ctx.stroke();

    for (const o of objects) o.bbox = null;
    for (const o of objects) if (T[o.type].back) T[o.type].draw(ctx, o);

    drawGround(ctx);
    drawPath(ctx);

    const list = objects.filter(o => !T[o.type].back);
    for (const o of list) o.k = (o.zEnd ? clamp(cam.z + 2, o.z, o.zEnd) : o.z) - cam.z;
    list.sort((a, b) => b.k - a.k);
    for (const o of list) { ctx.fillStyle = BG; T[o.type].draw(ctx, o); }

    drawWeather(ctx);

    ctx.lineWidth = 1.3;
    for (const r of ripples) {
      const k = r.age / r.life, e = 1 - Math.pow(1 - k, 3);
      for (const lag of [0, 0.18]) {
        const kk = clamp((e - lag) / (1 - lag), 0, 1);
        if (kk <= 0) continue;
        ctx.globalAlpha = 0.55 * (1 - k) * (lag ? 0.6 : 1);
        ctx.beginPath(); ctx.ellipse(r.x, r.y, r.r * kk, r.r * kk * r.ratio, 0, 0, TAU); ctx.stroke();
      }
    }

    if (S.fade > 0.002) {
      ctx.globalAlpha = clamp(S.fade, 0, 1);
      ctx.fillStyle = BG;
      ctx.fillRect(0, 0, S.W, S.H);
    }
    ctx.globalAlpha = 1;
  }

  return {
    S, init, resize, update, draw, tap, setGaze, setPointer, leavePointer,
    debugSpawn(type, ahead = 30) { return spawn(type, cam.z + ahead); },
    debugWeather(name) { S.weather.name = name; S.weather.tgt = { ...WEATHER[name] }; S.weather.next = 120; },
    get objects() { return objects; },
    get ripples() { return ripples; },
    set speedTarget(v) { S.speedTarget = v; },
    set fadeTarget(v) { S.fadeTarget = v; },
    set fadeTau(v) { S.fadeTau = v; },
    get weather() { return S.weather; },
  };
})();
