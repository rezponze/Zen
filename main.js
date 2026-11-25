'use strict';
(() => {
  const cv = document.getElementById('world');
  const ctx = cv.getContext('2d', { alpha: false });
  const intro = document.getElementById('intro');
  const endV = document.getElementById('end');
  const ui = document.getElementById('ui');
  const timerBtns = [...document.querySelectorAll('#timer button')];
  const sndBtn = document.getElementById('snd');
  const fsBtn = document.getElementById('fs');
  const brBtn = document.getElementById('br');

  // bloom: small copies of the frame, squared to crush the dark ground (multiply with itself),
  // blurred by stepping down in size, then added back on top. No canvas filters, so it stays fast.
  const glow = document.createElement('canvas'), gctx = glow.getContext('2d');
  const glow2 = document.createElement('canvas'), g2ctx = glow2.getContext('2d');
  function bloom() {
    gctx.globalCompositeOperation = 'copy';
    gctx.drawImage(cv, 0, 0, glow.width, glow.height);
    gctx.globalCompositeOperation = 'multiply';
    gctx.drawImage(glow, 0, 0);
    gctx.drawImage(glow, 0, 0);
    g2ctx.globalCompositeOperation = 'copy';
    g2ctx.drawImage(glow, 0, 0, glow2.width, glow2.height);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'lighter';
    const k = 1 - World.S.fade * 0.8;
    ctx.globalAlpha = 0.55 * k; ctx.drawImage(glow, 0, 0, cv.width, cv.height);
    ctx.globalAlpha = 0.9 * k; ctx.drawImage(glow2, 0, 0, cv.width, cv.height);
    ctx.restore();
  }

  let dpr = 1;
  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = window.innerWidth, h = window.innerHeight;
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    cv.style.width = w + 'px'; cv.style.height = h + 'px';
    World.resize(w, h);
    glow.width = Math.max(1, Math.round(w / 4)); glow.height = Math.max(1, Math.round(h / 4));
    glow2.width = Math.max(1, Math.round(w / 12)); glow2.height = Math.max(1, Math.round(h / 12));
  }
  resize();
  window.addEventListener('resize', resize);
  World.init();
  // passing through the grand gate ends a timed walk: everything fades to white
  World.setArriveHook(() => { if (state === 'walking' && minutes) startEnding(); });

  // ---------- session state ----------
  const DEFAULT_MINUTES = 5;
  let state = 'intro', minutes = DEFAULT_MINUTES, endAt = 0, endingSince = 0, finaleSet = false;

  function setTimer(m) {
    minutes = m;
    endAt = m ? performance.now() + m * 60000 : 0;
    finaleSet = false;
    World.cancelFinale();
    World.setTimeline(m * 60);
    World.planGates(m * 60);
    timerBtns.forEach(b => b.classList.toggle('on', +b.dataset.m === m));
  }
  function begin() {
    Sound.init();
    World.speedTarget = World.WALK; World.fadeTau = 2.5; World.fadeTarget = 0;
    intro.classList.add('gone');
    state = 'walking';
    setTimer(minutes);
  }
  function startEnding() {
    state = 'ending'; endingSince = performance.now();
    World.linger = false;
    World.endPalette(); // the world turns to gold, then settles into its brown
    Sound.fadeTo(0, 24);
    World.fadeTau = 2.2; World.fadeTarget = 1; World.speedTarget = 1.4;
  }
  function finish() { state = 'ended'; endV.classList.add('show'); }
  function again() {
    endV.classList.remove('show');
    Sound.resume(); Sound.fadeTo(1, 4);
    World.resumePalette();
    World.fadeTau = 2.5; World.fadeTarget = 0; World.speedTarget = World.WALK;
    state = 'walking';
    setTimer(DEFAULT_MINUTES);
  }

  // ---------- UI ----------
  let uiTimer = 0;
  function showUI() {
    document.body.classList.remove('idle');
    if (state === 'intro') return;
    ui.classList.add('show');
    clearTimeout(uiTimer);
    uiTimer = setTimeout(() => { ui.classList.remove('show'); document.body.classList.add('idle'); }, 2600);
  }
  timerBtns.forEach(b => b.addEventListener('click', e => { e.stopPropagation(); setTimer(+b.dataset.m); showUI(); }));
  sndBtn.addEventListener('click', e => { e.stopPropagation(); toggleMute(); });
  fsBtn.addEventListener('click', e => { e.stopPropagation(); toggleFull(); });
  brBtn.addEventListener('click', e => { e.stopPropagation(); cycleBreath(); });

  // breathing guide: off → box (4·4·4·4) → 4·7·8 → off
  const BREATH_MODES = [null, 'box', '478'], BREATH_LABELS = ['breathe', 'box', '4·7·8'];
  let breathIdx = 0;
  function cycleBreath() {
    breathIdx = (breathIdx + 1) % BREATH_MODES.length;
    World.breathMode = BREATH_MODES[breathIdx];
    brBtn.textContent = BREATH_LABELS[breathIdx];
    brBtn.classList.toggle('on', breathIdx > 0);
    showUI();
  }
  ui.addEventListener('pointerdown', e => e.stopPropagation());
  ui.addEventListener('pointermove', () => { showUI(); });

  function toggleMute() {
    Sound.setMuted(!Sound.muted);
    sndBtn.classList.toggle('off', Sound.muted);
    sndBtn.textContent = Sound.muted ? 'silent' : 'sound';
    showUI();
  }
  function toggleFull() {
    const d = document;
    if (!d.fullscreenElement) (d.documentElement.requestFullscreen || d.documentElement.webkitRequestFullscreen || (() => {})).call(d.documentElement);
    else (d.exitFullscreen || d.webkitExitFullscreen).call(d);
    showUI();
  }
  if (!(document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen)) fsBtn.style.display = 'none';

  // ---------- input ----------
  let drag = null;
  cv.addEventListener('pointerdown', e => {
    if (state === 'intro') { begin(); return; }
    if (state === 'ended' || state === 'ending') { again(); return; }
    if (e.pointerType !== 'mouse') drag = { x: e.clientX, y: e.clientY, gx: gazeX, gy: gazeY, moved: false };
    // press and hold to linger: the walk eases to a stop until you let go
    clearTimeout(holdTimer);
    holdTimer = setTimeout(() => { if (state === 'walking') World.linger = true; }, 450);
    World.tap(e.clientX, e.clientY);
    showUI();
  });
  let gazeX = 0, gazeY = 0;
  cv.addEventListener('pointermove', e => {
    if (e.pointerType === 'mouse') {
      gazeX = (e.clientX / window.innerWidth) * 2 - 1;
      gazeY = (e.clientY / window.innerHeight) * 2 - 1;
      World.setGaze(gazeX, gazeY);
      if (state === 'walking') World.setPointer(e.clientX, e.clientY, true);
      showUI();
    } else if (drag) {
      gazeX = Math.max(-1, Math.min(1, drag.gx - ((e.clientX - drag.x) / window.innerWidth) * 2.5));
      gazeY = Math.max(-1, Math.min(1, drag.gy - ((e.clientY - drag.y) / window.innerHeight) * 2.5));
      World.setGaze(gazeX, gazeY);
    }
  });
  let holdTimer = 0;
  const endDrag = () => { drag = null; clearTimeout(holdTimer); World.linger = false; };
  window.addEventListener('pointerup', endDrag);
  cv.addEventListener('pointerup', endDrag);
  cv.addEventListener('pointercancel', endDrag);
  cv.addEventListener('pointerleave', () => { World.leavePointer(); });
  document.addEventListener('mouseleave', () => { World.setGaze(0, 0); World.leavePointer(); });

  window.addEventListener('keydown', e => {
    if (e.key === 'f' || e.key === 'F') toggleFull();
    else if (e.key === 'm' || e.key === 'M') toggleMute();
    else if (e.key === 'b' || e.key === 'B') cycleBreath();
    else if ((e.key === ' ' || e.key === 'Enter') && state === 'intro') begin();
    else if (e.key === ' ' && state === 'walking') { e.preventDefault(); World.linger = true; }
  });
  window.addEventListener('keyup', e => { if (e.key === ' ') World.linger = false; });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) Sound.suspend();
    else if (state !== 'intro' && state !== 'ended') Sound.resume();
  });

  // ---------- loop ----------
  let last = performance.now(), lastInk = '';
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    // two minutes before the chosen time, place the grand gate so the walk reaches it at the end
    if (state === 'walking' && endAt && !finaleSet && now > endAt - 120000) {
      World.scheduleFinale(Math.max(20, (endAt - now) / 1000));
      finaleSet = true;
    }
    if (state === 'walking' && endAt && now > endAt + 90000) startEnding(); // safety net
    if (state === 'ending' && now - endingSince > 7500) finish();
    World.update(dt);
    Sound.update(dt, World.weather.cur, World.climb, World.env);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    World.draw(ctx);
    bloom();
    // the page's own colours (menu, veils) follow the world's palette
    const pal = World.palette;
    if (pal.ink !== lastInk) {
      lastInk = pal.ink;
      const st = document.documentElement.style;
      st.setProperty('--ink', pal.ink); st.setProperty('--bg', pal.bg); st.setProperty('--deep', pal.deep);
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
