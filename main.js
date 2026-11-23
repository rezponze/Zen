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
  let state = 'intro', minutes = 0, endAt = 0, endingSince = 0, finaleSet = false;

  function setTimer(m) {
    minutes = m;
    endAt = m ? performance.now() + m * 60000 : 0;
    finaleSet = false;
    World.cancelFinale();
    timerBtns.forEach(b => b.classList.toggle('on', +b.dataset.m === m));
  }
  function begin() {
    Sound.init();
    World.speedTarget = 6.5; World.fadeTau = 2.5; World.fadeTarget = 0;
    intro.classList.add('gone');
    state = 'walking';
    setTimer(minutes);
  }
  function startEnding() {
    state = 'ending'; endingSince = performance.now();
    World.fadeLight = true; // the journey dissolves into light
    Sound.fadeTo(0, 24);
    World.fadeTau = 7; World.fadeTarget = 1; World.speedTarget = 2.0;
  }
  function finish() { state = 'ended'; endV.classList.add('show'); }
  function again() {
    endV.classList.remove('show');
    Sound.resume(); Sound.fadeTo(1, 4);
    World.fadeTau = 2.5; World.fadeTarget = 0; World.speedTarget = 6.5;
    state = 'walking';
    setTimer(0);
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
  const endDrag = () => { drag = null; };
  cv.addEventListener('pointerup', endDrag);
  cv.addEventListener('pointercancel', endDrag);
  cv.addEventListener('pointerleave', () => { World.leavePointer(); });
  document.addEventListener('mouseleave', () => { World.setGaze(0, 0); World.leavePointer(); });

  window.addEventListener('keydown', e => {
    if (e.key === 'f' || e.key === 'F') toggleFull();
    else if (e.key === 'm' || e.key === 'M') toggleMute();
    else if ((e.key === ' ' || e.key === 'Enter') && state === 'intro') begin();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) Sound.suspend();
    else if (state !== 'intro' && state !== 'ended') Sound.resume();
  });

  // ---------- loop ----------
  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    // two minutes before the chosen time, place the grand gate so the walk reaches it at the end
    if (state === 'walking' && endAt && !finaleSet && now > endAt - 120000) {
      World.scheduleFinale(Math.max(20, (endAt - now) / 1000));
      finaleSet = true;
    }
    if (state === 'walking' && endAt && now > endAt + 90000) startEnding(); // safety net
    if (state === 'ending' && now - endingSince > 26000) finish();
    World.update(dt);
    Sound.update(dt, World.weather.cur, World.climb);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    World.draw(ctx);
    bloom();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
