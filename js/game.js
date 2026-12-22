// Tetherlight — a one-button swing game.
// Hold to latch a rope of light onto the nearest lantern, let go to fling yourself.
'use strict';

(() => {
  const $ = (s) => document.querySelector(s);
  const canvas = $('#game');
  const Sim = window.TetherSim;          // world + physics (js/sim.js)
  const R = window.TetherDraw(canvas);   // all the drawing (js/draw.js)
  const { STEP, meters } = Sim;

  const params = new URLSearchParams(location.search);
  const DEMO_ONLY = params.has('demo'); // ?demo: bot plays, no UI (used to record the README GIF)
  // ?race (from the AI lab) and ?daily (shared scores): Space or a tap starts that mode
  const FIRST_MODE = params.has('race') ? 'race' : params.has('daily') ? 'daily' : 'solo';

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

  function newWorld(demo, seed) {
    W = Sim.newWorld({ demo, seed, solo: !demo && mode !== 'race', view: R.view, sound: demo ? null : (name, arg) => Sound[name](arg) });
  }

  let wasHeld = false, miss = 0; // miss: fading "nothing in reach" rope, 1..0
  function playerWantsHold() {
    const want = input.held && !input.needRelease;
    if (want && !wasHeld && !W.rope && !Sim.findTarget(W)) { miss = 1; Sound.miss(); }
    wasHeld = want;
    return want;
  }

  // ---------------------------------------------------------------- coaching
  // Until you've made 3 good flings (ever), time slows down at the moments that matter and the game
  // says what to do. Only the clock changes, never the physics.
  let lessons = store.get('lessons', store.get('runs', 0) > 3 ? 3 : 0);
  let hint = null, coachRope = false, coachUp = false;
  const TOUCH = matchMedia('(pointer: coarse)').matches;

  function coach() {
    hint = null;
    if (W.demo || W.dead || lessons >= 3) return;
    const p = W.p, a = W.rope && W.rope.a;
    if (coachRope && !a && coachUp) {
      store.set('lessons', ++lessons);
      if (lessons === 3) { W.banner = { text: 'You got it!', sub: 'now see how far you can go', t: 2, dur: 2 }; W.slow = 0.8; return; }
    }
    coachRope = !!a;
    if (a) {
      coachUp = p.vx > 0 && p.vy < 0 && p.x > a.x + W.rope.len * 0.3;
      hint = coachUp ? { text: 'LET GO!', big: true } : { text: 'keep holding...' };
      W.slow = coachUp ? 0.16 : 0.75;
    } else if (Sim.findTarget(W) && p.vy > -260) {
      hint = { text: TOUCH ? 'HOLD the screen!' : 'HOLD Space or mouse!', big: true };
      W.slow = W.firstLatch ? 0.3 : 0.12;
    } else {
      W.slow = 0.75;
    }
  }

  // One fixed physics step, then what happens after a crash.
  function step(dt) {
    Sim.step(W, dt, W.demo ? Sim.botWantsHold : playerWantsHold);
    if (ghost && !ghost.W.dead) Sim.step(ghost.W, dt, ghost.want);
    if (!W.dead) return;
    if (W.demo && W.deadT > 1.2) newWorld(true);
    else if (!W.demo && W.deadT > 0.55 && state === 'play') gameOver();
  }

  function render(realDt) {
    R.render(W, realDt, { showTarget: !W.demo || state === 'title', hint: state === 'play' ? hint : null, miss, bestX: bestLine.x, bestLabel: bestLine.label, extra: ghost ? drawGhost : null });
  }

  // ---------------------------------------------------------------- race the AI
  // The AI plays the same course as you (same seed) in its own world, drawn as a see-through ghost.
  let mode = 'solo'; // solo | daily | race
  let ghost = null; // { W, want, brain }

  // The brain to race: the one the AI lab just handed over, else the one you saved there, else the pre-trained one.
  function raceBrain() {
    const ok = (d) => d && Array.isArray(d.genome) && d.genome.length === TetherBrain.SIZE;
    for (const read of [() => JSON.parse(sessionStorage.getItem('tetherlight.ai.race')), () => JSON.parse(localStorage.getItem('tetherlight.ai.brain'))]) {
      try { const d = read(); if (ok(d)) return d; } catch (e) { /* storage blocked */ }
    }
    return window.TetherChampion;
  }

  function newGhost() {
    const brain = raceBrain();
    const w = Sim.newWorld({ seed: W.seed, demo: true, fx: false, view: R.view });
    return { W: w, want: TetherBrain.controller(Float32Array.from(brain.genome)), brain };
  }

  function drawGhost(ctx) {
    const g = ghost.W, p = g.p;
    if (g.dead) {
      ctx.globalAlpha = 0.6;
      ctx.fillStyle = '#ffd9a0';
      ctx.font = '700 13px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`✕ AI ${meters(g.maxX)} m`, p.x, Math.min(p.y, 470) - 14);
      ctx.globalAlpha = 1;
      return;
    }
    R.drawGhost(p, g.rope, 0.6, '255,200,130');
    ctx.fillStyle = 'rgba(255,217,160,0.85)';
    ctx.font = '700 12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    // off the right edge of the screen? point at it
    const edge = W.camX + R.viewW - 30;
    if (p.x > edge) ctx.fillText(`AI ▸ ${meters(p.x) - meters(W.p.x)} m ahead`, edge - 40, Math.max(40, Math.min(p.y, 440)));
    else ctx.fillText('AI', p.x, p.y - 14);
  }

  // When you crash first, play the AI's run out (headless) to see how far it would have got.
  function finishGhost() {
    const g = ghost.W, ref = TetherBrain.referee(g, 5000);
    while (!g.dead && g.t < 400) { Sim.step(g, STEP, ghost.want); if (ref.over()) break; }
    return { dist: meters(g.maxX), crashed: g.dead };
  }

  // ---------------------------------------------------------------- UI / game flow
  const ui = {
    hud: $('#hud'), score: $('#hud-score'), sub: $('#hud-sub'),
    title: $('#screen-title'), pause: $('#screen-pause'), over: $('#screen-over'),
    titleBest: $('#title-best'), btnPause: $('#btn-pause'), btnMute: $('#btn-mute'),
    hudAi: $('#hud-ai'), overRace: $('#over-race'),
    overTitle: $('#over-title'), overScore: $('#over-score'), overDetail: $('#over-detail'), overBest: $('#over-best'),
    toast: $('#toast'), overGoals: $('#over-goals'), titleGoals: $('#title-goals'), skins: $('#skins'), how: $('#how'),
    dailyBest: $('#daily-best'), hudMode: $('#hud-mode'),
  };
  let lastRun = { score: 0, dist: 0, gems: 0 };
  let overShownAt = 0;

  const score = () => Sim.score(W);

  // ---------------------------------------------------------------- daily course
  // The date is the seed, so everyone playing on the same day gets the same course.
  function today() {
    const d = new Date(), two = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  }
  const dailySeed = (day) => Math.imul(Number(day.replace(/-/g, '')), 2654435761) >>> 0;
  function dailySave() {
    const d = store.get('daily', null);
    return d && d.day === today() ? d : { day: today(), best: 0, dist: 0, tries: 0 };
  }
  let runDay = ''; // the day the current daily run started on

  // ---------------------------------------------------------------- goals and spark colours
  const GOALS = window.TetherGoals;
  const done = new Set(store.get('goals', []));
  let skinId = store.get('skin', '');

  function applySkin() {
    const g = GOALS.find((x) => x.id === skinId && done.has(x.id));
    R.setSkin(g ? g.rgb : ['170,240,255']);
  }

  // Marks newly reached goals as done and returns them.
  function checkGoals(run) {
    const save = { days: store.get('days', 0) };
    const fresh = GOALS.filter((g) => !done.has(g.id) && g.value(run, save) >= g.need);
    for (const g of fresh) done.add(g.id);
    if (fresh.length) {
      store.set('goals', [...done]);
      skinId = fresh[fresh.length - 1].id; // wear the new colour straight away
      store.set('skin', skinId);
      applySkin();
    }
    return fresh;
  }

  function goalList(el, fresh, run, n) {
    el.textContent = '';
    const add = (cls, text) => { const li = document.createElement('li'); li.className = cls; li.textContent = text; el.appendChild(li); };
    for (const g of fresh) add('got', `✓ ${g.text}: ${g.skin} spark unlocked!`);
    const save = { days: store.get('days', 0) };
    for (const g of GOALS.filter((x) => !done.has(x.id) && !(x.solo && run && run.mode === 'race')).slice(0, Math.max(1, n - fresh.length))) {
      const v = run ? g.value(run, save) : 0;
      add('', g.text + (run && g.need > 1 ? ` (${v}/${g.need})` : ''));
    }
    if (!el.children.length) add('got', '✓ Every goal done. You are a Tetherlight master!');
  }

  function drawSkins() {
    ui.skins.textContent = '';
    for (const g of [{ id: '', skin: 'Classic', rgb: ['170,240,255'], text: '' }, ...GOALS]) {
      const open = !g.id || done.has(g.id);
      const b = document.createElement('button');
      const cols = g.rgb.map((c) => `rgb(${c})`);
      b.className = 'skin' + (open ? '' : ' locked') + (g.id === skinId ? ' on' : '');
      b.style.background = open ? (cols.length > 1 ? `linear-gradient(135deg, ${cols.join(', ')})` : cols[0]) : '';
      b.title = open ? `${g.skin} spark` : `Locked: ${g.text}`;
      b.setAttribute('aria-label', b.title);
      b.addEventListener('click', () => {
        if (!open) { toast(b.title); return; }
        skinId = g.id;
        store.set('skin', skinId);
        applySkin();
        drawSkins();
        Sound.unlock(); Sound.click();
      });
      ui.skins.appendChild(b);
    }
  }

  let bestLine = { x: 0, label: '' };

  function show(el, on) { el.hidden = !on; }

  function toTitle() {
    state = 'title';
    mode = 'solo';
    ghost = null;
    bestLine = { x: 0, label: '' };
    newWorld(true);
    ui.titleBest.textContent = store.get('best', 0);
    const d = dailySave(), played = store.get('runs', 0) > 0;
    ui.dailyBest.textContent = d.best ? ` · ${d.best}` : '';
    show(ui.how, !played); show($('#progress'), played); // the rules first, your goals once you've played
    if (played) { goalList(ui.titleGoals, [], null, 3); drawSkins(); }
    show(ui.title, true); show(ui.pause, false); show(ui.over, false); show(ui.hud, false); show(ui.btnPause, false);
  }

  function startGame(m = 'solo') {
    Sound.unlock();
    Sound.click();
    state = 'play';
    mode = m;
    runDay = today();
    newWorld(false, m === 'daily' ? dailySeed(runDay) : undefined);
    ghost = m === 'race' ? newGhost() : null;
    const bd = m === 'daily' ? dailySave().dist : m === 'solo' ? store.get('bestDist', 0) : 0;
    bestLine = bd > 20 ? { x: Sim.START_X + bd * 10, label: m === 'daily' ? `today's best ${bd} m` : `your best ${bd} m` } : { x: 0, label: '' };
    wasHeld = false; miss = 0; hint = null; coachRope = false;
    show(ui.hudAi, m === 'race');
    show(ui.hudMode, m === 'daily');
    ui.hudMode.textContent = 'Daily course';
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
    lastRun = { score: s, dist: meters(W.maxX), gems: W.gemCount, mode, day: runDay };
    let best = store.get('best', 0);
    let isBest = s > best;
    if (isBest) store.set('best', s);
    if (mode === 'solo') store.set('bestDist', Math.max(lastRun.dist, store.get('bestDist', 0)));
    let tries = 0;
    if (mode === 'daily') { // the daily has its own best, for today only
      const old = store.get('daily', null);
      const d = old && old.day === runDay ? old : { day: runDay, best: 0, dist: 0, tries: 0 };
      if (!d.tries) store.set('days', store.get('days', 0) + 1);
      best = d.best;
      isBest = s > best;
      tries = d.tries + 1;
      store.set('daily', { day: runDay, best: Math.max(best, s), dist: Math.max(d.dist, lastRun.dist), tries });
    }
    store.set('runs', store.get('runs', 0) + 1);
    const titles = { lava: ['Toasted!', 'Into the lava!', 'Sizzle.'], mine: ['Zapped!', 'Spiked!', 'Ouch, a mine!'] };
    const list = titles[W.cause] || ['Fizzled out!'];
    ui.overTitle.textContent = isBest && best > 0 ? 'New best!' : list[Math.floor(Math.random() * list.length)];
    ui.overScore.textContent = s;
    ui.overDetail.textContent = `${lastRun.dist} m  ·  ✦ ${lastRun.gems} sparks` + (W.bonus ? `  ·  +${W.bonus} style` : '');
    ui.overBest.textContent = mode === 'daily'
      ? `Daily course, try ${tries} · ` + (isBest ? (best > 0 ? `beat today's best of ${best}` : 'now beat it!') : `today's best: ${best}`)
      : isBest ? (best > 0 ? `Beat your old best of ${best}` : 'First run. Now beat it!') : `Best: ${best} (${best - s} to go)`;
    ui.over.classList.toggle('is-best', isBest && best > 0);
    show(ui.overRace, !!ghost);
    let beatAi = false;
    if (ghost) {
      const ai = finishGhost();
      const you = lastRun.dist;
      beatAi = you > ai.dist;
      ui.overRace.textContent = `You ${you} m · AI ${ai.dist} m` + (ai.crashed ? '' : '+') + ' — ' +
        (you > ai.dist ? 'you beat the AI!' : you === ai.dist ? 'a tie!' : 'the AI wins this one.');
    }
    const run = { dist: lastRun.dist, gems: W.gemCount, close: W.closeCalls, arcs: W.arcs, rings: W.ringCount, mode, beatAi };
    const fresh = checkGoals(run);
    goalList(ui.overGoals, fresh, run, 2);
    show(ui.over, true); show(ui.hud, false); show(ui.btnPause, false);
    overShownAt = performance.now();
    if ((isBest && best > 0) || fresh.length) setTimeout(() => Sound.best(), 250);
  }

  function retry() {
    if (performance.now() - overShownAt < 450) return; // avoid instant accidental retries
    startGame(mode);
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
    const daily = lastRun.mode === 'daily';
    const url = location.origin + location.pathname + (daily ? '?daily' : '');
    const text = daily
      ? `Tetherlight daily ${lastRun.day}: ${lastRun.score} ✦ (${lastRun.dist} m). Same course for everyone today. Can you beat me?`
      : `I scored ${lastRun.score} in Tetherlight ✦ (${lastRun.dist} m, ${lastRun.gems} sparks). Can you beat me?`;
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
    if (state === 'title' && (e.code === 'Space' || e.code === 'Enter')) { startGame(FIRST_MODE); input.keys.add(e.code); updHeld(); input.needRelease = true; return; }
    if (state === 'over' && (e.code === 'Space' || e.code === 'Enter' || e.code === 'KeyR')) { retry(); input.keys.add(e.code); updHeld(); input.needRelease = true; return; }
    if (state === 'paused' && (e.code === 'Space' || e.code === 'Enter')) { resumeGame(); return; }
    if (HOLD_KEYS.has(e.code)) { Sound.unlock(); input.keys.add(e.code); updHeld(); }
  });
  window.addEventListener('keyup', (e) => { input.keys.delete(e.code); updHeld(); });

  function releaseAll() { input.pointers.clear(); input.keys.clear(); updHeld(); }
  window.addEventListener('blur', () => { releaseAll(); pauseGame(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { releaseAll(); pauseGame(); } });
  window.addEventListener('resize', () => R.resize());

  $('#btn-play').addEventListener('click', () => startGame('solo'));
  $('#btn-daily').addEventListener('click', () => startGame('daily'));
  $('#btn-race').addEventListener('click', () => startGame('race'));
  $('#btn-menu').addEventListener('click', () => { Sound.click(); toTitle(); });
  ui.title.addEventListener('click', (e) => { if (!e.target.closest('a,button,.panel')) startGame(FIRST_MODE); });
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

    if (miss > 0) miss = Math.max(0, miss - dt * 3);
    if (state === 'play' || state === 'title' || (state === 'over' && W.dead)) {
      if (!W.demo && !W.dead && W.firstLatch) W.slow = Math.min(1, W.slow + dt * 1.5);
      if (state === 'play') coach();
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
      if (ghost) {
        const ai = `AI ${meters(ghost.W.maxX)} m` + (ghost.W.dead ? ' ✕' : '');
        if (ui.hudAi.textContent !== ai) ui.hudAi.textContent = ai;
      }
    }
  }

  R.resize();
  applyMute();
  applySkin();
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