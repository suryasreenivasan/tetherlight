// Tetherlight — a one-button swing game.
// Hold to latch a rope of light onto the nearest lantern, let go to fling yourself.
'use strict';

(() => {
  const $ = (s) => document.querySelector(s);
  const canvas = $('#game');
  const Sim = window.TetherSim;          // world + physics (js/sim.js)
  const R = window.TetherDraw(canvas);   // all the drawing (js/draw.js)
  const { STEP, GEM_POINTS, meters } = Sim;

  const params = new URLSearchParams(location.search);
  const DEMO_ONLY = params.has('demo'); // ?demo: bot plays, no UI (used to record the README GIF)

  const store = {
    get(k, d) { try { const v = localStorage.getItem('tetherlight.' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('tetherlight.' + k, JSON.stringify(v)); } catch (e) { /* private mode */ } },
  };

  // ---------------------------------------------------------------- input
  const input = { pointers: new Set(), keys: new Set(), held: false, needRelease: false };
  const HOLD_KEYS = new Set(['Space', 'ArrowUp', 'KeyW', 'KeyZ', 'KeyX', 'ArrowDown', 'KeyS']);

  function updHeld() {
    input.held = input.pointers.size > 0 || input.keys.size > 0;
    if (!input.held) input.needRelease = false;
  }


  // ---------------------------------------------------------------- world
  let W = null;        // current world
  let state = 'title'; // title | play | paused | over

  function newWorld(demo) {
    W = Sim.newWorld({ demo, view: R.view, sound: demo ? null : (name, arg) => Sound[name](arg) });
  }

  const playerWantsHold = () => input.held && !input.needRelease;

  // One fixed physics step, then what happens after a crash.
  function step(dt) {
    Sim.step(W, dt, W.demo ? Sim.botWantsHold : playerWantsHold);
    if (!W.dead) return;
    if (W.demo && W.deadT > 1.2) newWorld(true);
    else if (!W.demo && W.deadT > 0.75 && state === 'play') gameOver();
  }

  function render(realDt) {
    R.render(W, realDt, { showTarget: !W.demo || state === 'title', hints: !W.demo && state === 'play' });
  }

  // ---------------------------------------------------------------- UI / game flow
  const ui = {
    hud: $('#hud'), score: $('#hud-score'), sub: $('#hud-sub'),
    title: $('#screen-title'), pause: $('#screen-pause'), over: $('#screen-over'),
    titleBest: $('#title-best'), btnPause: $('#btn-pause'), btnMute: $('#btn-mute'),
    overTitle: $('#over-title'), overScore: $('#over-score'), overDetail: $('#over-detail'), overBest: $('#over-best'),
    toast: $('#toast'),
  };
  let lastRun = { score: 0, dist: 0, gems: 0 };
  let overShownAt = 0;

  const score = () => meters(W.maxX) + W.gemCount * GEM_POINTS;

  function show(el, on) { el.hidden = !on; }

  function toTitle() {
    state = 'title';
    newWorld(true);
    ui.titleBest.textContent = store.get('best', 0);
    show(ui.title, true); show(ui.pause, false); show(ui.over, false); show(ui.hud, false); show(ui.btnPause, false);
  }

  function startGame() {
    Sound.unlock();
    Sound.click();
    state = 'play';
    newWorld(false);
    input.needRelease = input.held;
    show(ui.title, false); show(ui.pause, false); show(ui.over, false); show(ui.hud, true); show(ui.btnPause, true);
  }

  function pauseGame() {
    if (state !== 'play' || W.dead) return;
    state = 'paused';
    show(ui.pause, true); show(ui.btnPause, false);
  }

  function resumeGame() {
    if (state !== 'paused') return;
    Sound.click();
    state = 'play';
    input.needRelease = true;
    show(ui.pause, false); show(ui.btnPause, true);
  }

  function gameOver() {
    state = 'over';
    const s = score();
    lastRun = { score: s, dist: meters(W.maxX), gems: W.gemCount };
    const best = store.get('best', 0);
    const isBest = s > best;
    if (isBest) store.set('best', s);
    store.set('runs', store.get('runs', 0) + 1);
    const titles = { lava: ['Toasted!', 'Into the lava!', 'Sizzle.'], mine: ['Zapped!', 'Spiked!', 'Ouch, a mine!'] };
    const list = titles[W.cause] || ['Fizzled out!'];
    ui.overTitle.textContent = isBest && best > 0 ? 'New best!' : list[Math.floor(Math.random() * list.length)];
    ui.overScore.textContent = s;
    ui.overDetail.textContent = `${lastRun.dist} m  ·  ✦ ${lastRun.gems} sparks`;
    ui.overBest.textContent = isBest ? (best > 0 ? `Beat your old best of ${best}` : 'First run — now beat it!') : `Best: ${best}`;
    ui.over.classList.toggle('is-best', isBest && best > 0);
    show(ui.over, true); show(ui.hud, false); show(ui.btnPause, false);
    overShownAt = performance.now();
    if (isBest && best > 0) setTimeout(() => Sound.best(), 250);
  }

  function retry() {
    if (performance.now() - overShownAt < 450) return; // avoid instant accidental retries
    startGame();
  }

  let toastTimer = 0;
  function toast(msg) {
    ui.toast.textContent = msg;
    show(ui.toast, true);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => show(ui.toast, false), 2200);
  }

  async function shareScore() {
    Sound.click();
    const url = location.origin + location.pathname;
    const text = `I scored ${lastRun.score} in Tetherlight ✦ (${lastRun.dist} m, ${lastRun.gems} sparks). Can you beat me?`;
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      try { await navigator.share({ title: 'Tetherlight', text, url }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
    }
    const full = `${text} ${url}`;
    try {
      await navigator.clipboard.writeText(full);
      toast('Score copied — paste it anywhere!');
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = full;
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (e2) { /* ignore */ }
      ta.remove();
      toast(ok ? 'Score copied — paste it anywhere!' : full);
    }
  }

  // mute button
  const ICON_ON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/></svg>';
  const ICON_OFF = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path d="M16.5 9.5l5 5M21.5 9.5l-5 5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  let muted = store.get('muted', false);
  function applyMute() {
    Sound.setMuted(muted);
    ui.btnMute.innerHTML = muted ? ICON_OFF : ICON_ON;
    ui.btnMute.setAttribute('aria-label', muted ? 'Unmute' : 'Mute');
  }
  function toggleMute() { muted = !muted; store.set('muted', muted); Sound.unlock(); applyMute(); Sound.click(); }

  // ---------------------------------------------------------------- events
  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    Sound.unlock();
    input.pointers.add(e.pointerId);
    if (canvas.setPointerCapture) { try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ } }
    updHeld();
  });
  const pointerUp = (e) => { input.pointers.delete(e.pointerId); updHeld(); };
  canvas.addEventListener('pointerup', pointerUp);
  canvas.addEventListener('pointercancel', pointerUp);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyM') { toggleMute(); return; }
    if (e.code === 'KeyP' || e.code === 'Escape') {
      if (state === 'play') pauseGame(); else if (state === 'paused') resumeGame();
      return;
    }
    if (HOLD_KEYS.has(e.code) || e.code === 'Enter' || e.code === 'KeyR') e.preventDefault();
    if (e.repeat) return;
    if (state === 'title' && (e.code === 'Space' || e.code === 'Enter')) { startGame(); input.keys.add(e.code); updHeld(); input.needRelease = true; return; }
    if (state === 'over' && (e.code === 'Space' || e.code === 'Enter' || e.code === 'KeyR')) { retry(); input.keys.add(e.code); updHeld(); input.needRelease = true; return; }
    if (state === 'paused' && (e.code === 'Space' || e.code === 'Enter')) { resumeGame(); return; }
    if (HOLD_KEYS.has(e.code)) { Sound.unlock(); input.keys.add(e.code); updHeld(); }
  });
  window.addEventListener('keyup', (e) => { input.keys.delete(e.code); updHeld(); });

  function releaseAll() { input.pointers.clear(); input.keys.clear(); updHeld(); }
  window.addEventListener('blur', () => { releaseAll(); pauseGame(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { releaseAll(); pauseGame(); } });
  window.addEventListener('resize', () => R.resize());

  $('#btn-play').addEventListener('click', startGame);
  ui.title.addEventListener('click', (e) => { if (!e.target.closest('a,button')) startGame(); });
  $('#btn-resume').addEventListener('click', resumeGame);
  $('#btn-quit').addEventListener('click', () => { Sound.click(); toTitle(); });
  $('#btn-retry').addEventListener('click', retry);
  $('#btn-share').addEventListener('click', shareScore);
  ui.btnPause.addEventListener('click', pauseGame);
  ui.btnMute.addEventListener('click', toggleMute);


  // ---------------------------------------------------------------- main loop
  let last = performance.now();
  let acc = 0;
  let shownScore = -1, shownSub = '';

  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;

    if (state === 'play' || state === 'title' || (state === 'over' && W.dead)) {
      if (!W.demo && !W.dead && W.firstLatch) W.slow = Math.min(1, W.slow + dt * 1.5);
      if (W.dead) W.slow = Math.min(1, W.slow + dt * 0.8);
      if (W.releaseHintT > 0) W.releaseHintT -= dt;
      acc += dt * W.slow;
      let n = 0;
      while (acc >= STEP && n++ < 30) { step(STEP); acc -= STEP; }
      if (acc > STEP) acc = 0;
      W.trail.push({ x: W.p.x, y: W.p.y });
      if (W.trail.length > 18) W.trail.shift();
    }
    render(dt);

    if (state === 'play') {
      const s = score();
      if (s !== shownScore) { shownScore = s; ui.score.textContent = s; }
      const sub = `${meters(W.maxX)} m · ✦ ${W.gemCount}`;
      if (sub !== shownSub) { shownSub = sub; ui.sub.textContent = sub; }
    }
  }

  R.resize();
  applyMute();
  if (DEMO_ONLY) {
    document.body.classList.add('demo');
    state = 'title';
    newWorld(true);
  } else {
    toTitle();
  }
  // expose a little for debugging in the console
  window.tetherlight = {
    get world() { return W; },
    get state() { return state; },
    // run the autopilot headless for `sec` simulated seconds; returns how far each bot run got
    benchmark(sec = 300) {
      const runs = [];
      let w = Sim.newWorld({ demo: true, fx: false });
      for (let i = 0; i < sec / STEP; i++) {
        Sim.step(w, STEP, Sim.botWantsHold);
        if (w.dead && w.deadT > 1.2) { runs.push({ m: meters(w.maxX), cause: w.cause }); w = Sim.newWorld({ demo: true, fx: false }); }
      }
      return runs;
    },
  };
  requestAnimationFrame(frame);
})();