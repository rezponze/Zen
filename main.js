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

  let dpr = 1;
  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = window.innerWidth, h = window.innerHeight;
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    cv.style.width = w + 'px'; cv.style.height = h + 'px';
    World.resize(w, h);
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
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
