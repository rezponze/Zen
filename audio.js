'use strict';
/*
 * Procedural ambient engine.
 * A slow pad + drone, weather textures (wind, rain), and in-key voices that
 * the world triggers as you meet things. The mode drifts every few minutes.
 */
const Sound = (() => {
  const R = Math.random;
  const pick = a => a[(R() * a.length) | 0];
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const mtof = m => 440 * Math.pow(2, (m - 69) / 12);

  const MODES = {
    lydian: [0, 2, 4, 6, 7, 9, 11],
    ionian: [0, 2, 4, 5, 7, 9, 11],
    penta: [0, 2, 4, 7, 9],
    mixolydian: [0, 2, 4, 5, 7, 9, 10],
    dorian: [0, 2, 3, 5, 7, 9, 10],
    aeolian: [0, 2, 3, 5, 7, 8, 10],
  };
  // neighbouring modes differ by one note (penta is a subset of its neighbours)
  const CHAIN = ['lydian', 'ionian', 'penta', 'mixolydian', 'dorian', 'aeolian'];
  const BRIGHT = [1.18, 1.1, 1.05, 1.0, 0.92, 0.86];
  // chord roots that sound good in each mode (scale degrees)
  const PROG = {
    lydian: [0, 1, 4, 5, 2],
    ionian: [0, 3, 4, 5, 1],
    penta: [0, 1, 2, 3, 4],
    mixolydian: [0, 3, 6, 4, 1],
    dorian: [0, 3, 2, 6, 1],
    aeolian: [0, 5, 6, 3, 2],
  };
  const ROOT = 50; // D3

  let ctx = null, out, master, dry, send, padBus, noiseBuf;
  let pad = [], wind = null, rain = null;
  let modeIdx = 2, steps = MODES.penta, chordDeg = 0;
  let clock = 0, nextChord = 12, nextMode = 160, modTick = 0;
  let active = 0, muted = false;
  let curPos = null; // world position of the sound being played, for HRTF panning
  let modeBias = 2.5; // the time of day leans the drifting mode: night darker, dawn brighter
  const MAXV = 60;

  function midi(deg, oct = 0) {
    const n = steps.length;
    const o = Math.floor(deg / n);
    return ROOT + 12 * (oct + o) + steps[deg - o * n];
  }
  const hz = (deg, oct = 0) => mtof(midi(deg, oct));

  function makeNoise(sec) {
    const len = (ctx.sampleRate * sec) | 0;
    const b = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = R() * 2 - 1;
    return b;
  }

  function impulse(sec, decay) {
    const len = (ctx.sampleRate * sec) | 0;
    const b = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const v = (R() * 2 - 1) * Math.pow(1 - t, decay);
        lp += (v - lp) * (0.85 - 0.75 * t); // tail gets darker
        d[i] = lp;
      }
    }
    return b;
  }

  function init() {
    if (ctx) { ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    out = ctx.createGain();
    out.gain.value = 0;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -20; comp.knee.value = 14; comp.ratio.value = 3;
    comp.attack.value = 0.03; comp.release.value = 0.5;
    master = ctx.createGain();
    master.gain.value = 0.9;
    master.connect(comp); comp.connect(out); out.connect(ctx.destination);

    dry = ctx.createGain(); dry.connect(master);
    send = ctx.createGain();
    const verb = ctx.createConvolver();
    verb.buffer = impulse(6.5, 2.3);
    const verbOut = ctx.createGain(); verbOut.gain.value = 0.85;
    send.connect(verb); verb.connect(verbOut); verbOut.connect(master);

    // soft feedback delay feeding the reverb, for a floating echo
    const dl = ctx.createDelay(2); dl.delayTime.value = 0.68;
    const fb = ctx.createGain(); fb.gain.value = 0.4;
    const dlf = ctx.createBiquadFilter(); dlf.type = 'lowpass'; dlf.frequency.value = 2200;
    const dsend = ctx.createGain(); dsend.gain.value = 0.3;
    const dret = ctx.createGain(); dret.gain.value = 0.5;
    send.connect(dsend); dsend.connect(dl); dl.connect(dlf); dlf.connect(fb); fb.connect(dl);
    dlf.connect(dret); dret.connect(verb); dret.connect(master);

    noiseBuf = makeNoise(4);
    buildPad(); buildDrone(); buildWind(); buildRain();
    setChord(0, 0.01);
    out.gain.setTargetAtTime(1, ctx.currentTime, 2.2);
  }

  // ---------- continuous layers ----------
  function buildPad() {
    padBus = ctx.createGain(); padBus.gain.value = 0;
    padBus.connect(dry);
    const ps = ctx.createGain(); ps.gain.value = 0.75;
    padBus.connect(ps); ps.connect(send);
    const lvls = [0.032, 0.028, 0.024, 0.02, 0.012];
    for (let i = 0; i < 5; i++) {
      const o1 = ctx.createOscillator(); o1.type = i === 4 ? 'sine' : 'sawtooth'; o1.detune.value = -7;
      const o2 = ctx.createOscillator(); o2.type = i === 4 ? 'sine' : 'triangle'; o2.detune.value = 6;
      const g1 = ctx.createGain(); g1.gain.value = 0.3;
      const g2 = ctx.createGain(); g2.gain.value = 0.7;
      const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 700; f.Q.value = 0.4;
      const g = ctx.createGain(); g.gain.value = 0;
      const pn = ctx.createStereoPanner(); pn.pan.value = (i - 2) * 0.28;
      o1.connect(g1); o2.connect(g2); g1.connect(f); g2.connect(f); f.connect(g); g.connect(pn); pn.connect(padBus);
      o1.start(); o2.start();
      pad.push({ o1, o2, f, g, lvl: lvls[i] });
    }
    padBus.gain.setTargetAtTime(1, ctx.currentTime, 4);
  }

  function buildDrone() {
    const g = ctx.createGain(); g.gain.value = 0;
    g.connect(dry);
    const s = ctx.createGain(); s.gain.value = 0.3; g.connect(s); s.connect(send);
    [[mtof(ROOT - 12), 0.05], [mtof(ROOT - 5), 0.016], [mtof(ROOT - 24), 0.03]].forEach(([f, v]) => {
      const o = ctx.createOscillator(); o.frequency.value = f;
      const og = ctx.createGain(); og.gain.value = v;
      o.connect(og); og.connect(g); o.start();
    });
    g.gain.setTargetAtTime(1, ctx.currentTime, 6);
  }

  function noiseSrc(offset) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf; src.loop = true;
    src.start(0, offset || 0);
    return src;
  }

  function buildWind() {
    const src = noiseSrc(0);
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 500; bp.Q.value = 0.9;
    const g = ctx.createGain(); g.gain.value = 0;
    const bp2 = ctx.createBiquadFilter(); bp2.type = 'bandpass'; bp2.frequency.value = 900; bp2.Q.value = 14;
    const g2 = ctx.createGain(); g2.gain.value = 0;
    const pn = ctx.createStereoPanner();
    src.connect(bp); bp.connect(g); g.connect(pn);
    src.connect(bp2); bp2.connect(g2); g2.connect(pn);
    pn.connect(dry);
    const s = ctx.createGain(); s.gain.value = 0.45; pn.connect(s); s.connect(send);
    wind = { bp, g, bp2, g2, pn };
  }

  function buildRain() {
    const src = noiseSrc(1.7);
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 1400;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 7000;
    const g = ctx.createGain(); g.gain.value = 0;
    src.connect(hp); hp.connect(lp); lp.connect(g); g.connect(dry);
    const s = ctx.createGain(); s.gain.value = 0.35; g.connect(s); s.connect(send);
    rain = { g };
  }

  function setChord(deg, glide = 1.6) {
    chordDeg = deg;
    const n = steps.length;
    const degs = [deg - n, deg, deg + 2, deg + 4, deg + n + 1];
    const now = ctx.currentTime;
    pad.forEach((v, i) => {
      const f = hz(degs[i], 0);
      v.o1.frequency.setTargetAtTime(f, now, glide);
      v.o2.frequency.setTargetAtTime(f, now, glide);
    });
  }

  function driftMode() {
    // lean toward the mode that suits the time of day, but still wander
    let dir = R() < 0.5 ? -1 : 1;
    if (Math.abs(modeBias - modeIdx) > 0.6 && R() < 0.75) dir = Math.sign(modeBias - modeIdx);
    modeIdx = clamp(modeIdx + dir, 0, CHAIN.length - 1);
    steps = MODES[CHAIN[modeIdx]];
    setChord(0, 2.4);
    nextChord = clock + 18 + R() * 8;
  }

  // ---------- one-shot voices ----------
  function ok(n = 1) { return ctx && ctx.state === 'running' && active + n <= MAXV; }

  function voiceOut(node, pan, wet, life) {
    let p;
    if (curPos) {
      // a place in the world: HRTF so things sound where they are, and pass behind you
      p = ctx.createPanner();
      p.panningModel = 'HRTF'; p.distanceModel = 'inverse';
      p.refDistance = 30; p.rolloffFactor = 0.3; p.maxDistance = 10000;
      setXYZ(p, 'position', curPos.x, curPos.y, -curPos.z);
    } else {
      p = ctx.createStereoPanner();
      p.pan.value = clamp(pan, -1, 1);
    }
    node.connect(p); p.connect(dry);
    if (wet > 0) { const s = ctx.createGain(); s.gain.value = wet; p.connect(s); s.connect(send); }
    active++;
    setTimeout(() => { active--; try { p.disconnect(); } catch (e) { /* gone */ } }, (life + 0.6) * 1000);
  }

  function bell(f, { gain = 0.04, pan = 0, decay = 3, ratio = 3.5, index = 1.2, wet = 0.6, when = 0 } = {}) {
    if (!ok()) return;
    const t = ctx.currentTime + 0.02 + when;
    const c = ctx.createOscillator(); c.frequency.value = f;
    const m = ctx.createOscillator(); m.frequency.value = f * ratio;
    const mg = ctx.createGain();
    mg.gain.setValueAtTime(f * index, t);
    mg.gain.setTargetAtTime(0, t, decay * 0.12);
    m.connect(mg); mg.connect(c.frequency);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.01);
    g.gain.setTargetAtTime(0, t + 0.01, decay * 0.22);
    c.connect(g);
    voiceOut(g, pan, wet, when + decay + 0.4);
    c.start(t); m.start(t); c.stop(t + decay + 0.4); m.stop(t + decay + 0.4);
  }

  function swell(freqs, { gain = 0.03, pan = 0, attack = 1.4, hold = 0.6, release = 4, wet = 0.7, type = 'triangle', cut = 1800, when = 0 } = {}) {
    if (!ok()) return;
    const t = ctx.currentTime + 0.02 + when;
    const end = t + attack + hold + release * 1.2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.setValueAtTime(gain, t + attack + hold);
    g.gain.setTargetAtTime(0, t + attack + hold, release / 4);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = cut;
    f.connect(g);
    const k = 1 / freqs.length;
    freqs.forEach(fr => {
      [type, 'sine'].forEach((ty, j) => {
        const o = ctx.createOscillator(); o.type = ty; o.frequency.value = fr;
        o.detune.value = (R() - 0.5) * 12;
        const og = ctx.createGain(); og.gain.value = k * (j ? 0.5 : 0.6);
        o.connect(og); og.connect(f);
        o.start(t); o.stop(end);
      });
    });
    voiceOut(g, pan, wet, when + attack + hold + release * 1.2);
  }

  function pluck(f, { gain = 0.06, pan = 0, decay = 1.8, bright = 4, wet = 0.5, when = 0 } = {}) {
    if (!ok()) return;
    const t = ctx.currentTime + 0.02 + when;
    const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = f;
    const o2 = ctx.createOscillator(); o2.frequency.value = f * 2.01;
    const o2g = ctx.createGain(); o2g.gain.value = 0.25;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass';
    lp.frequency.setValueAtTime(f * bright * 3, t);
    lp.frequency.setTargetAtTime(f * 1.2, t, decay * 0.15);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.005);
    g.gain.setTargetAtTime(0, t + 0.005, decay * 0.22);
    o.connect(lp); o2.connect(o2g); o2g.connect(lp); lp.connect(g);
    voiceOut(g, pan, wet, when + decay + 0.3);
    o.start(t); o2.start(t); o.stop(t + decay + 0.3); o2.stop(t + decay + 0.3);
  }

  function chime(f, { gain = 0.04, pan = 0, decay = 5, wet = 0.75, when = 0 } = {}) {
    if (!ok()) return;
    const t = ctx.currentTime + 0.02 + when;
    const parts = [[1, 1, 1], [2.76, 0.45, 0.55], [5.4, 0.22, 0.3], [8.93, 0.1, 0.18]];
    const g = ctx.createGain(); g.gain.value = 1;
    parts.forEach(([r, a, dk]) => {
      const o = ctx.createOscillator(); o.frequency.value = f * r;
      const og = ctx.createGain();
      og.gain.setValueAtTime(0, t);
      og.gain.linearRampToValueAtTime(gain * a, t + 0.006);
      og.gain.setTargetAtTime(0, t + 0.006, decay * dk * 0.22);
      o.connect(og); og.connect(g);
      o.start(t); o.stop(t + decay + 0.3);
    });
    voiceOut(g, pan, wet, when + decay + 0.3);
  }

  function mallet(f, { gain = 0.05, pan = 0, decay = 1.2, wet = 0.55, when = 0 } = {}) {
    if (!ok()) return;
    const t = ctx.currentTime + 0.02 + when;
    const g = ctx.createGain();
    [[1, 1, 1], [3.99, 0.3, 0.12], [10.2, 0.08, 0.04]].forEach(([r, a, dk]) => {
      const o = ctx.createOscillator(); o.frequency.value = f * r;
      const og = ctx.createGain();
      og.gain.setValueAtTime(0, t);
      og.gain.linearRampToValueAtTime(gain * a, t + 0.004);
      og.gain.setTargetAtTime(0, t + 0.004, decay * dk * 0.25);
      o.connect(og); og.connect(g);
      o.start(t); o.stop(t + decay + 0.2);
    });
    voiceOut(g, pan, wet, when + decay + 0.2);
  }

  function drop(f, { gain = 0.04, pan = 0, wet = 0.8, when = 0 } = {}) {
    if (!ok()) return;
    const t = ctx.currentTime + 0.02 + when;
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(f * 0.7, t);
    o.frequency.exponentialRampToValueAtTime(f * 1.5, t + 0.09);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.004);
    g.gain.setTargetAtTime(0, t + 0.004, 0.06);
    o.connect(g);
    voiceOut(g, pan, wet, when + 0.6);
    o.start(t); o.stop(t + 0.6);
  }

  function hum(f, { gain = 0.03, pan = 0, dur = 6, wet = 0.7, when = 0, trem = 4.5 } = {}) {
    if (!ok()) return;
    const t = ctx.currentTime + 0.02 + when;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + dur * 0.35);
    g.gain.setTargetAtTime(0, t + dur * 0.45, dur * 0.12);
    const tg = ctx.createGain(); tg.gain.value = 0.75;
    const lfo = ctx.createOscillator(); lfo.frequency.value = trem;
    const lg = ctx.createGain(); lg.gain.value = 0.25;
    lfo.connect(lg); lg.connect(tg.gain);
    [[1, 0.8], [2.003, 0.25], [3.01, 0.08]].forEach(([r, a]) => {
      const o = ctx.createOscillator(); o.frequency.value = f * r;
      const og = ctx.createGain(); og.gain.value = a;
      o.connect(og); og.connect(tg);
      o.start(t); o.stop(t + dur * 1.2);
    });
    tg.connect(g);
    lfo.start(t); lfo.stop(t + dur * 1.2);
    voiceOut(g, pan, wet, when + dur * 1.2);
  }

  function breath(center, { q = 0.7, dur = 5, gain = 0.03, pan = 0, sweep = 1, wet = 0.6, when = 0 } = {}) {
    if (!ok()) return;
    const t = ctx.currentTime + 0.02 + when;
    const src = ctx.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = q;
    bp.frequency.setValueAtTime(center, t);
    bp.frequency.exponentialRampToValueAtTime(center * sweep, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + dur * 0.45);
    g.gain.linearRampToValueAtTime(0, t + dur);
    src.connect(bp); bp.connect(g);
    voiceOut(g, pan, wet, when + dur);
    src.start(t, R() * 3); src.stop(t + dur + 0.1);
  }

  function tick(pan) {
    if (!ok()) return;
    const t = ctx.currentTime + 0.01;
    const o = ctx.createOscillator(); o.frequency.value = 2200 + R() * 3500;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.006 + R() * 0.008, t);
    g.gain.setTargetAtTime(0, t, 0.012);
    o.connect(g);
    voiceOut(g, pan, 0.3, 0.12);
    o.start(t); o.stop(t + 0.12);
  }

  // ---------- encounters ----------
  function play(kind, pan = 0, k = 1, idx = 0, pos = null) {
    if (!ctx || ctx.state !== 'running') return;
    pan = clamp(pan, -0.9, 0.9);
    curPos = pos;
    try { voices(kind, pan, k, idx); } finally { curPos = null; }
  }
  function voices(kind, pan, k, idx) {
    const g = k;
    switch (kind) {
      case 'tree': {
        const d = pick(PROG[CHAIN[modeIdx]]);
        swell([hz(d, 0), hz(d + 2, 0), hz(d + 4, 0)], { gain: 0.03 * g, pan, attack: 1.6, hold: 0.6, release: 5 });
        bell(hz(d + 4, 1), { gain: 0.02 * g, pan, decay: 4.5, ratio: 2, index: 0.5, when: 0.5 });
        break;
      }
      case 'pine': {
        swell([hz(0, -1), hz(4, -1), hz(2, 0)], { gain: 0.035 * g, pan, attack: 2, hold: 0.8, release: 6, cut: 1100 });
        break;
      }
      case 'birds': {
        let d = pick([2, 3, 4, 5, 6]);
        const n = 2 + ((R() * 3) | 0);
        for (let i = 0; i < n; i++) {
          bell(hz(d, 2), { gain: 0.018 * g, pan: pan + (R() - 0.5) * 0.3, decay: 1.1, ratio: 2, index: 0.7, when: i * (0.1 + R() * 0.09) });
          d += pick([-1, 1, 1, 2]);
        }
        break;
      }
      case 'cloud': {
        breath(900, { q: 0.5, dur: 7, gain: 0.03 * g, pan, sweep: 1.8 });
        swell([hz(4, 1)], { gain: 0.012 * g, pan, attack: 3, hold: 1, release: 5, type: 'sine' });
        break;
      }
      case 'stones': {
        pluck(hz(0, -1), { gain: 0.07 * g, pan, decay: 2.2 });
        pluck(hz(pick([2, 4]), -1), { gain: 0.05 * g, pan, decay: 2, when: 0.28 });
        break;
      }
      case 'cairn': {
        [0, 2, 4].forEach((d, i) => pluck(hz(d, -1 + (i > 1 ? 1 : 0)), { gain: 0.055 * g, pan, decay: 2, when: i * 0.32 }));
        break;
      }
      case 'finale': {
        // arriving at the grand gate: a slow rising cascade of temple chimes over a wide swell
        const d = PROG[CHAIN[modeIdx]][0];
        swell([hz(d, -1), hz(d + 2, 0), hz(d + 4, 0), hz(d + 1, 1)], { gain: 0.05 * g, pan: 0, attack: 6, hold: 6, release: 12, cut: 1500 });
        [0, 2, 4, 5, 7].forEach((s, i) => chime(hz(d + s, 0), { gain: 0.04 * g, pan: (i - 2) * 0.25, decay: 9, when: 1.2 + i * 1.6 }));
        chime(hz(d, 1), { gain: 0.035 * g, pan: 0, decay: 12, when: 10 });
        break;
      }
      case 'gate': {
        // gates in a row each ring a step higher: a slow rising phrase
        chime(hz(idx, 0), { gain: 0.045 * g, pan, decay: 7 });
        chime(hz(idx + 4, 0), { gain: 0.022 * g, pan, decay: 6, when: 0.9 });
        break;
      }
      case 'lantern': {
        chime(hz(4, 1), { gain: 0.022 * g, pan, decay: 7 });
        bell(hz(pick([5, 7]), 1), { gain: 0.012 * g, pan, decay: 6, ratio: 2, index: 0.3, when: 1.4 });
        swell([hz(2, 1)], { gain: 0.01 * g, pan, attack: 3, hold: 2, release: 6, type: 'sine' });
        break;
      }
      case 'heron': {
        // slow wingbeats, then a falling call
        for (let i = 0; i < 4; i++) breath(330, { q: 1.4, dur: 0.5, gain: 0.03 * g, pan, sweep: 0.7, when: i * 0.42 });
        bell(hz(4, 0), { gain: 0.025 * g, pan, decay: 2.5, ratio: 1.5, index: 1.4, when: 0.3 });
        bell(hz(1, 0), { gain: 0.02 * g, pan, decay: 3, ratio: 1.5, index: 1.2, when: 0.75 });
        break;
      }
      case 'monk': {
        // someone sitting quietly: a low hum and a singing bowl
        hum(hz(0, -1), { gain: 0.026 * g, pan, dur: 9, trem: 0.25 });
        chime(hz(0, 0), { gain: 0.03 * g, pan, decay: 10, when: 1.2 });
        break;
      }
      case 'breathe': {
        // soft cue at each change of the breath (idx: 0 in, 1 hold, 2 out)
        if (idx === 0) bell(hz(4, 1), { gain: 0.012 * g, pan: 0, decay: 4, ratio: 2, index: 0.25 });
        else if (idx === 2) bell(hz(0, 1), { gain: 0.011 * g, pan: 0, decay: 5, ratio: 2, index: 0.25 });
        break;
      }
      case 'lamp': {
        chime(hz(pick([2, 4, 5]), 1), { gain: 0.03 * g, pan, decay: 5 });
        break;
      }
      case 'bench': {
        pluck(hz(2, 0), { gain: 0.045 * g, pan, decay: 1.6 });
        bell(hz(4, 1), { gain: 0.02 * g, pan, decay: 3, ratio: 2, index: 0.4, when: 0.4 });
        break;
      }
      case 'bridge': {
        chime(hz(1, 0), { gain: 0.035 * g, pan, decay: 6 });
        chime(hz(4, 0), { gain: 0.03 * g, pan: -pan, decay: 6, when: 0.6 });
        breath(700, { q: 0.4, dur: 6, gain: 0.02 * g, pan });
        break;
      }
      case 'pylons': {
        hum(hz(0, -1), { gain: 0.03 * g, pan, dur: 8, trem: 3.2 });
        hum(hz(4, 0), { gain: 0.012 * g, pan, dur: 7, trem: 5, when: 1.5 });
        break;
      }
      case 'deer': {
        mallet(hz(4, 1), { gain: 0.04 * g, pan });
        mallet(hz(2, 1), { gain: 0.035 * g, pan, when: 0.45 });
        break;
      }
      case 'horse': {
        mallet(hz(0, 0), { gain: 0.045 * g, pan, decay: 1.6 });
        mallet(hz(4, 0), { gain: 0.035 * g, pan, decay: 1.4, when: 0.35 });
        breath(420, { q: 1.2, dur: 1.1, gain: 0.02 * g, pan, sweep: 0.6, when: 0.8 });
        break;
      }
      case 'fox': {
        [0, 2, 4].forEach((d, i) => mallet(hz(d + pick([0, 1]), 1), { gain: 0.035 * g, pan, when: i * 0.17, decay: 0.9 }));
        break;
      }
      case 'fish': {
        let d = pick([0, 2, 4]);
        for (let i = 0; i < 4; i++) { drop(hz(d, 2), { gain: 0.03 * g, pan: pan + (R() - 0.5) * 0.4, when: i * 0.23 }); d += pick([1, 2]); }
        break;
      }
      case 'butterflies': {
        for (let i = 0; i < 3; i++) bell(hz(pick([0, 2, 4, 5]), 3), { gain: 0.01 * g, pan: pan + (R() - 0.5) * 0.5, decay: 1.4, ratio: 3, index: 0.3, when: i * 0.21 + R() * 0.1 });
        break;
      }
      case 'mountains': {
        swell([hz(0, -1), hz(4, -1), hz(1, 0)], { gain: 0.04 * g, pan, attack: 5, hold: 2, release: 8, cut: 900 });
        break;
      }
      case 'pond': {
        drop(hz(pick([2, 4]), 2), { gain: 0.04 * g, pan });
        drop(hz(pick([0, 1, 4]), 2), { gain: 0.03 * g, pan, when: 0.5 + R() * 0.4 });
        break;
      }
      case 'grass': {
        breath(2600, { q: 0.4, dur: 5, gain: 0.025 * g, pan, sweep: 0.6 });
        bell(hz(pick([4, 5, 6]), 1), { gain: 0.012 * g, pan, decay: 4, ratio: 2, index: 0.3, when: 1.2 });
        break;
      }
      case 'river': {
        breath(650, { q: 0.35, dur: 9, gain: 0.035 * g, pan, sweep: 1.3 });
        for (let i = 0; i < 3; i++) drop(hz(pick([0, 2, 4, 5]), 2), { gain: 0.022 * g, pan: pan + (R() - 0.5) * 0.4, when: 1 + i * 0.7 + R() * 0.3 });
        break;
      }
      case 'rings': {
        hum(hz(idx * 2, 1), { gain: 0.022 * g, pan, dur: 4, trem: 6 });
        bell(hz(idx * 2 + 4, 1), { gain: 0.02 * g, pan, decay: 3.5, ratio: 1.41, index: 1.0 });
        break;
      }
      case 'poly': {
        const d = pick(PROG[CHAIN[modeIdx]]);
        [0, 2, 4].forEach((s, i) => bell(hz(d + s, 1), { gain: 0.018 * g, pan, decay: 4, ratio: 1.41, index: 1.4, when: i * 0.03 }));
        break;
      }
      case 'light': {
        const d0 = pick([0, 1, 2]);
        for (let i = 0; i < 5; i++) bell(hz(d0 + i * 2, 1), { gain: 0.016 * g, pan: pan + (i - 2) * 0.15, decay: 3, ratio: 2, index: 0.6, when: i * 0.16 });
        break;
      }
      default: { // touching the empty world
        bell(hz(pick([0, 2, 4, 5, 7]), 1), { gain: 0.016 * g, pan, decay: 3.5, ratio: 2, index: 0.4 });
      }
    }
  }

  // ---------- per-frame ----------
  function update(dt, w, climb = 0, env = {}) {
    if (!ctx || ctx.state !== 'running') return;
    const night = env.night || 0, dawn = env.dawn || 0;
    modeBias = 2.5 + night * 2.2 - dawn * 2.5;

    clock += dt;
    const now = ctx.currentTime;

    if (clock > nextMode) { driftMode(); nextMode = clock + 150 + R() * 120; }
    if (clock > nextChord) {
      const opts = PROG[CHAIN[modeIdx]].filter(d => d !== chordDeg);
      setChord(pick(opts));
      nextChord = clock + 14 + R() * 10;
    }

    modTick += dt;
    if (modTick > 0.1) {
      modTick = 0;
      const gust = 0.5 + 0.5 * Math.sin(clock * 0.21) * Math.sin(clock * 0.077 + 1);
      wind.g.gain.setTargetAtTime(0.008 + w.wind * 0.07 * (0.45 + gust), now, 0.4);
      wind.bp.frequency.setTargetAtTime(260 + 380 * gust + w.wind * 450, now, 0.5);
      wind.g2.gain.setTargetAtTime(w.wind * 0.01 * gust, now, 0.6);
      wind.bp2.frequency.setTargetAtTime(650 + 700 * gust, now, 0.6);
      wind.pn.pan.setTargetAtTime(Math.sin(clock * 0.05) * 0.6, now, 0.5);
      rain.g.gain.setTargetAtTime(w.rain * 0.045, now, 0.8);
      // the pad swells with the breath when the guide is on
      if (clock > 6) padBus.gain.setTargetAtTime(env.breath >= 0 ? 0.55 + 0.75 * env.breath : 1, now, 0.35);
      // the pad opens up a little while the path climbs
      const cut = (720 + w.wind * 260 - w.mist * 220 - w.rain * 160) * BRIGHT[modeIdx] * (1 + clamp(climb, 0, 0.08) * 6) * (1 - night * 0.3 + dawn * 0.15);
      pad.forEach((v, i) => {
        v.f.frequency.setTargetAtTime(cut * (1 + 0.3 * Math.sin(clock * 0.045 * (1 + i * 0.3) + i * 1.7)), now, 0.4);
        v.g.gain.setTargetAtTime(v.lvl * (0.7 + 0.3 * Math.sin(clock * 0.06 * (i + 1) + i)), now, 0.5);
      });
    }

    // sparse stochastic sparkles
    if (R() < dt / 9) bell(hz(pick([0, 1, 2, 4, 5, 7]), 1), { gain: 0.012, pan: (R() - 0.5) * 1.4, decay: 4, ratio: 2, index: 0.35 });
    if (R() < dt * w.rain * 0.6) bell(hz(pick([0, 2, 4, 5, 7, 9]), 2), { gain: 0.01, pan: (R() - 0.5) * 1.6, decay: 2.5, ratio: 3.5, index: 0.4 });
    if (R() < dt * w.rain * 16) tick((R() - 0.5) * 1.8);
    if (R() < dt * w.snow * 0.35) bell(hz(pick([0, 2, 4, 7]), 2), { gain: 0.012, pan: (R() - 0.5) * 1.4, decay: 5, ratio: 1.41, index: 0.5 });
  }

  function setXYZ(node, k, x, y, z) {
    if (node[k + 'X']) { node[k + 'X'].value = x; node[k + 'Y'].value = y; node[k + 'Z'].value = z; }
    else if (k === 'position') node.setPosition(x, y, z);
  }
  // the listener walks with the camera (world z forward → audio -z)
  function listen(x, z, yaw) {
    if (!ctx) return;
    const L = ctx.listener, fx = Math.sin(yaw), fz = -Math.cos(yaw);
    setXYZ(L, 'position', x, 1.4, -z);
    if (L.forwardX) { L.forwardX.value = fx; L.forwardY.value = 0; L.forwardZ.value = fz; L.upX.value = 0; L.upY.value = 1; L.upZ.value = 0; }
    else L.setOrientation(fx, 0, fz, 0, 1, 0);
  }

  // very soft footsteps, tuned to the mode: stone tiles, wooden bridge, heavier on climbs, wetter in rain
  let stepN = 0;
  function step(surface, side, weight = 1, wet = 0) {
    if (!ok(2)) return;
    const t = ctx.currentTime + 0.01, wood = surface === 'wood';
    const pan = side * 0.14;
    const src = ctx.createBufferSource(); src.buffer = noiseBuf;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass';
    bp.frequency.value = (wood ? 480 : 1000) / Math.sqrt(weight); bp.Q.value = wood ? 4 : 1.1;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.022 * weight, t + 0.005);
    g.gain.setTargetAtTime(0, t + 0.005, wood ? 0.045 : 0.025);
    src.connect(bp); bp.connect(g);
    voiceOut(g, pan, 0.2, 0.3);
    src.start(t, R() * 3); src.stop(t + 0.3);
    // a faint tone under each step, alternating root and fifth
    const o = ctx.createOscillator(); o.type = wood ? 'triangle' : 'sine';
    o.frequency.value = hz(stepN++ % 2 ? 4 : 0, wood ? -1 : 0) / (weight > 1.2 ? 2 : 1);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0, t);
    og.gain.linearRampToValueAtTime((wood ? 0.014 : 0.008) * weight, t + 0.006);
    og.gain.setTargetAtTime(0, t + 0.006, wood ? 0.12 : 0.07);
    o.connect(og);
    voiceOut(og, pan, 0.3, 0.6);
    o.start(t); o.stop(t + 0.6);
    if (wet > 0.25) {
      const s2 = ctx.createBufferSource(); s2.buffer = noiseBuf;
      const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 3200;
      const g2 = ctx.createGain();
      g2.gain.setValueAtTime(0, t + 0.01);
      g2.gain.linearRampToValueAtTime(0.01 * wet, t + 0.02);
      g2.gain.setTargetAtTime(0, t + 0.02, 0.05);
      s2.connect(hp); hp.connect(g2);
      voiceOut(g2, pan, 0.3, 0.3);
      s2.start(t, R() * 3); s2.stop(t + 0.3);
    }
  }

  function fadeTo(v, secs) { if (ctx) out.gain.setTargetAtTime(v, ctx.currentTime, Math.max(0.05, secs / 4)); }
  function setMuted(m) { muted = m; if (ctx) master.gain.setTargetAtTime(m ? 0 : 0.9, ctx.currentTime, 0.3); }
  function suspend() { if (ctx && ctx.state === 'running') ctx.suspend(); }
  function resume() { if (ctx && ctx.state === 'suspended') ctx.resume(); }

  return {
    init, play, update, fadeTo, setMuted, suspend, resume, listen, step,
    get muted() { return muted; },
    get mode() { return CHAIN[modeIdx]; },
  };
})();
