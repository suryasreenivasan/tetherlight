// Tetherlight AI lab: evolve brains in a Web Worker (js/ai/worker.js) and watch them play.
// The worker trains as fast as it can. This page replays each new generation on screen, all 100 sparks
// at once: the course and the brains are deterministic, so the replay matches the worker exactly.
'use strict';

(() => {
  const Sim = window.TetherSim;
  const Brain = window.TetherBrain;
  const { STEP, START_X, FLOOR_Y, meters } = Sim;
  const $ = (s) => document.querySelector(s);
  const fmt = (n) => Math.round(n).toLocaleString('en-US');
  const FINISH_X = START_X + Brain.FINISH_M * 10;
  const SAVE_KEY = 'tetherlight.ai.brain'; // localStorage: the brain you saved (the game races it)
  const RACE_KEY = 'tetherlight.ai.race';  // sessionStorage: the brain "Race it" hands to the game
  // Chart colors (validated as a set against the card surface), text inks, and brain-view colors.
  const C = { s1: '#d28e05', s2: '#00a888', s3: '#9887ef', ink: '#f3eaff', ink2: '#b7a9d6', grid: '#2a1f46', axis: '#4b3e70', pos: '127,244,255', neg: '255,110,170' };

  const canvas = $('#game');
  const R = window.TetherDraw(canvas);
  const panel = $('#panel');
  const narrow = matchMedia('(max-width: 820px)');
  const ui = {
    hudTitle: $('#hud-title'), hudLine: $('#hud-line'),
    replayBar: $('#replay-bar'), replayText: $('#replay-text'), again: $('#btn-again'), back: $('#btn-back'),
    train: $('#btn-train'), reset: $('#btn-reset'), speeds: [...document.querySelectorAll('.seg button')],
    gen: $('#st-gen'), dist: $('#st-dist'), clear: $('#st-clear'),
    tip: $('#chart-tip'), tbody: $('#chart-table tbody'),
    champNote: $('#champ-note'), replay: $('#btn-replay'), race: $('#btn-race'),
    save: $('#btn-save'), load: $('#btn-load'), pretrained: $('#btn-pretrained'), saveNote: $('#save-note'),
    toast: $('#toast'),
  };

  // ---------------------------------------------------------------- state
  let training = false;
  let speed = 4;
  let runId = 0;        // bumped on "start over", so late reports from the old run are ignored
  const history = [];   // one row per generation, for the chart: { gen, best, mean, champ }
  let bot = null;       // the hand-written autopilot on the test courses
  let champion = null;  // the best brain so far: { genome, gen, test, from }
  let bestRun = null;   // the best single training run: { genome, seed, gen, dist, cause, ... }
  let latest = null;    // newest generation from the worker
  let show = null;      // the generation playing on screen
  let replay = null;    // one brain replayed with all the effects
  let acc = 0;
  const newPeek = () => ({ x: new Float64Array(Brain.N_IN), h: new Float64Array(Brain.HIDDEN), out: 0 });

  // ---------------------------------------------------------------- worker
  let worker = null;
  try { worker = new Worker('js/ai/worker.js'); } catch (e) { worker = null; }
  if (worker) {
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'baseline') { bot = m.bot; drawChart(); }
      else if (m.type === 'adopted') { if (champion) { champion.test = m.test; updateStats(); } }
      else if (m.type === 'gen' && m.run === runId) onGeneration(m);
    };
    worker.onerror = () => noWorker();
  }

  function noWorker() {
    worker = null;
    setTraining(false);
    ui.train.disabled = ui.reset.disabled = true;
    toast('Training needs a web server (try: python -m http.server). You can still watch the pre-trained brain.');
    if (!champion) loadBrain(window.TetherChampion, 'pre-trained');
  }

  function onGeneration(m) {
    // a report already on its way when you loaded a brain may carry an older, worse champion: keep the better one
    const better = (c) => !champion || !champion.test || c.test.score > champion.test.score;
    if (m.champion && better(m.champion)) champion = { genome: m.champion.genome, gen: m.champion.gen, test: m.champion.test, from: 'trained' };
    if (m.bestRun) bestRun = m.bestRun;
    const row = { gen: m.gen, best: m.best.dist, mean: m.mean.dist, champ: champion && champion.test ? champion.test.dist : null };
    history.push(row);
    addTableRow(row);
    latest = m;
    updateStats();
    drawChart();
  }

  function setTraining(on) {
    training = on && !!worker;
    if (worker) worker.postMessage({ type: training ? 'run' : 'pause' });
    ui.train.textContent = training ? '⏸ Pause' : '▶ Train';
    ui.train.classList.toggle('primary', !training);
    ui.train.setAttribute('aria-pressed', String(training));
  }

  function startOver() {
    runId++;
    worker.postMessage({ type: 'reset', run: runId });
    history.length = 0;
    ui.tbody.textContent = '';
    champion = bestRun = latest = show = null;
    if (replay) stopReplay();
    updateStats();
    drawChart();
  }

  // ---------------------------------------------------------------- the generation on screen
  function startShow(m) {
    const sparks = [];
    for (let i = 0; i < m.n; i++) {
      const g = m.genomes.subarray(i * Brain.SIZE, (i + 1) * Brain.SIZE);
      const W = Sim.newWorld({ seed: m.seeds[0], demo: true, fx: false, view: R.view });
      const peek = newPeek();
      sparks.push({ g, W, peek, want: Brain.controller(g, peek), ref: Brain.referee(W), done: false });
    }
    const L = sparks[0];
    show = { m, sparks, alive: m.n, leader: L, cam: { x: L.W.camX, y: L.W.camY }, glide: null, trail: [], puffs: [], endT: 0, finished: 0 };
    acc = 0;
  }

  function stepShow() {
    for (const s of show.sparks) {
      if (s.done) continue;
      Sim.step(s.W, STEP, s.want);
      if (s.ref.over()) {
        s.done = true;
        show.alive--;
        const ok = s.W.cause === 'finish';
        if (ok) show.finished++;
        show.puffs.push({ x: s.W.p.x, y: s.W.p.y, t: 0, ok });
      }
    }
  }

  // The camera follows whoever is furthest ahead, and glides over when the lead changes.
  function pickLeader() {
    let best = null;
    for (const s of show.sparks) if (!s.done && (!best || s.W.maxX > best.W.maxX)) best = s;
    const L = show.leader;
    if (best && best !== L && (L.done || best.W.maxX > L.W.maxX + 60)) {
      show.glide = { t: 0, x: show.cam.x, y: show.cam.y };
      show.leader = best;
      show.trail.length = 0;
    }
  }

  const disp = { t: 0, camX: 0, camY: 0, anchors: [], gems: [], mines: [], parts: [], trail: [], rope: null, p: null, dead: false, demo: true, shake: 0, flash: 0, banner: null };
  let idle = null;

  function updateLive(dt) {
    if (!show && latest) startShow(latest);
    if (!show) {
      // nothing to show yet: an empty course
      idle = idle || Sim.newWorld({ demo: true, fx: false, view: R.view });
      Object.assign(disp, { t: (disp.t || 0) + dt, camX: idle.camX, camY: idle.camY, anchors: idle.anchors, gems: idle.gems, mines: idle.mines, rope: null, p: idle.p, dead: true, trail: [] });
      R.render(disp, dt);
      setHud(worker ? 'Generation 1' : 'AI lab', worker ? (training ? 'Training the first generation…' : 'Paused') : 'Watch the pre-trained brain below');
      return;
    }

    if (show.alive > 0) {
      acc += dt * speed;
      let n = 0;
      const max = Math.ceil(speed * 4) + 2; // never more than ~2 frames of catch-up
      while (acc >= STEP && n++ < max) { stepShow(); acc -= STEP; }
      if (acc > STEP * 4) acc = 0;
      pickLeader();
    } else {
      show.endT += dt;
      const newer = latest && latest.gen > show.m.gen;
      if (newer && show.endT > 1.0) { startShow(latest); return updateLive(0); }
      if (!newer && !training && show.endT > 3) { startShow(show.m); return updateLive(0); } // paused: loop it
    }

    const L = show.leader, W = L.W;
    if (!L.done) { show.trail.push({ x: W.p.x, y: W.p.y }); if (show.trail.length > 18) show.trail.shift(); }
    if (show.glide) {
      const g = show.glide;
      g.t = Math.min(1, g.t + dt / 0.6);
      const k = g.t * g.t * (3 - 2 * g.t);
      show.cam.x = g.x + (W.camX - g.x) * k;
      show.cam.y = g.y + (W.camY - g.y) * k;
      if (g.t >= 1) show.glide = null;
    } else {
      show.cam.x = W.camX;
      show.cam.y = W.camY;
    }
    for (const q of show.puffs) q.t += dt;
    show.puffs = show.puffs.filter((q) => q.t < 0.7);

    Object.assign(disp, { t: W.t, camX: show.cam.x, camY: show.cam.y, anchors: W.anchors, gems: W.gems, mines: W.mines, rope: L.done ? null : W.rope, p: W.p, dead: L.done, trail: show.trail });
    R.render(disp, dt, { extra: drawSwarm });

    const gen = show.m.gen;
    const behind = latest && latest.gen > gen ? ` (training is on ${latest.gen})` : '';
    if (show.alive > 0) {
      setHud(`Generation ${gen}${behind}`, `${show.alive} of ${show.m.n} still going · leader ${fmt(meters(W.maxX))} m`);
    } else {
      const top = Math.max(...show.sparks.map((s) => meters(s.W.maxX)));
      setHud(`Generation ${gen}${behind}`, show.finished ? `${show.finished} of ${show.m.n} reached the 2 km finish` : `All out · furthest ${fmt(top)} m`);
    }
  }

  function drawSwarm(ctx) {
    drawFinish(ctx, disp.camX);
    const L = show.leader;
    for (const s of show.sparks) if (!s.done && s !== L) R.drawGhost(s.W.p, s.W.rope, 0.42);
    for (const q of show.puffs) {
      const k = q.t / 0.7;
      ctx.globalAlpha = 1 - k;
      ctx.strokeStyle = q.ok ? '#7dffb2' : '#ff8cc0';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(q.x, q.y, 5 + k * 26, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  function drawFinish(ctx, camX) {
    if (FINISH_X < camX - 80 || FINISH_X > camX + R.viewW + 80) return;
    ctx.globalCompositeOperation = 'lighter';
    for (let y = 60; y < FLOOR_Y; y += 70) R.glow(R.GLOW.gem, FINISH_X, y, 36, 0.18);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.strokeStyle = 'rgba(125,255,178,0.8)';
    ctx.lineWidth = 2;
    ctx.setLineDash([10, 8]);
    ctx.beginPath(); ctx.moveTo(FINISH_X, 34); ctx.lineTo(FINISH_X, FLOOR_Y); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#c8ffe0';
    ctx.font = '800 16px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('FINISH · 2 km', FINISH_X, 24);
  }

  // ---------------------------------------------------------------- replay of one brain, full effects
  let speedBeforeReplay = 4;

  function startReplay() {
    const run = bestRun
      ? { genome: bestRun.genome, seed: bestRun.seed, label: `Best run · generation ${bestRun.gen}` }
      : { genome: champion.genome, seed: Sim.randomSeed(), label: 'Best brain on a course it has never seen' };
    const W = Sim.newWorld({ seed: run.seed, fx: true, view: R.view }); // not a demo world: milestone banners on
    const peek = newPeek();
    if (!replay) speedBeforeReplay = speed;
    replay = { run, W, peek, genome: Float32Array.from(run.genome), want: Brain.controller(Float32Array.from(run.genome), peek), ref: Brain.referee(W), done: false };
    acc = 0;
    setSpeed(1);
    ui.replayText.textContent = run.label;
    ui.replayBar.hidden = false;
  }

  function stopReplay() {
    replay = null;
    ui.replayBar.hidden = true;
    setSpeed(speedBeforeReplay);
    acc = 0;
  }

  function updateReplay(dt) {
    const rp = replay, W = rp.W;
    acc += dt * speed;
    let n = 0;
    while (acc >= STEP && n++ < 80) {
      if (!rp.done) {
        Sim.step(W, STEP, rp.want);
        if (rp.ref.over()) {
          rp.done = true;
          if (W.cause === 'finish') W.banner = { text: 'FINISH!', t: 2.2 };
        }
      } else if (W.dead) {
        Sim.step(W, STEP, rp.want); // let the explosion play out
      }
      acc -= STEP;
    }
    if (acc > STEP * 4) acc = 0;
    if (!W.dead) { W.trail.push({ x: W.p.x, y: W.p.y }); if (W.trail.length > 18) W.trail.shift(); }
    R.render(W, dt, { extra: (ctx) => drawFinish(ctx, W.camX) });

    const how = { finish: 'reached the finish!', stuck: 'stopped making progress', mine: 'hit a mine', lava: 'fell in the lava' };
    setHud(rp.run.label.split(' · ')[0], `${fmt(meters(W.maxX))} m · ✦ ${W.gemCount}` + (rp.done ? ` · ${how[W.cause] || W.cause}` : ''));
  }

  // ---------------------------------------------------------------- saving and loading brains
  function readSaved() {
    try {
      const d = JSON.parse(localStorage.getItem(SAVE_KEY));
      return d && Array.isArray(d.genome) && d.genome.length === Brain.SIZE ? d : null;
    } catch (e) { return null; }
  }

  function saveBrain() {
    if (!champion) return;
    const d = { v: 1, genome: Array.from(champion.genome), gen: champion.gen, test: champion.test, savedAt: Date.now() };
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(d));
      toast('Saved in this browser. The game\'s Race mode uses your saved brain.');
    } catch (e) { toast('Could not save here (private browsing?).'); }
    updateSaveNote();
  }

  function loadBrain(d, from) {
    champion = { genome: Float32Array.from(d.genome), gen: d.gen || 0, test: d.test || null, from };
    bestRun = null; // its best run belongs to another population
    if (worker) worker.postMessage({ type: 'adopt', genome: Array.from(d.genome) });
    updateStats();
    toast(`Loaded the ${from} brain. Training continues from it.`);
  }

  function updateSaveNote() {
    const d = readSaved();
    ui.load.disabled = !d;
    ui.saveNote.textContent = d
      ? `Saved: a brain from generation ${d.gen}` + (d.test ? `, ${fmt(d.test.dist)} m average on the test courses.` : '.')
      : 'Nothing saved yet. Race mode uses the pre-trained brain until you save one.';
  }

  // ---------------------------------------------------------------- stats, chart, table
  function updateStats() {
    const last = history[history.length - 1];
    ui.gen.textContent = last ? fmt(last.gen) : '0';
    ui.dist.textContent = champion && champion.test ? `${fmt(champion.test.dist)} m` : '–';
    ui.clear.textContent = champion && champion.test ? `${champion.test.cleared} of ${champion.test.of}` : '–';
    ui.champNote.textContent = !champion ? 'none yet'
      : champion.from === 'trained' ? `from generation ${champion.gen}` : champion.from;
    ui.replay.disabled = !champion;
    ui.replay.textContent = bestRun ? '▶ Replay best run' : '▶ Watch it play';
    ui.save.disabled = !champion;
  }

  function addTableRow(r) {
    const tr = document.createElement('tr');
    for (const v of [r.gen, r.champ, r.best, r.mean]) {
      const td = document.createElement('td');
      td.textContent = v == null ? '–' : v === r.gen ? String(v) : `${fmt(v)} m`;
      tr.appendChild(td);
    }
    ui.tbody.prepend(tr);
  }

  const chart = $('#chart');
  const cg = chart.getContext('2d');
  let cw = 0, ch = 0, cdpr = 1, hover = -1;
  const PAD = { l: 42, r: 10, t: 12, b: 22 };
  const Y_MAX = 2200;

  function sizeChart() {
    cdpr = Math.min(2, window.devicePixelRatio || 1);
    cw = chart.clientWidth;
    ch = chart.clientHeight;
    chart.width = Math.round(cw * cdpr);
    chart.height = Math.round(ch * cdpr);
    drawChart();
  }

  const maxGen = () => Math.max(10, history.length ? history[history.length - 1].gen : 0);
  const gx = (gen) => PAD.l + ((gen - 1) / (maxGen() - 1)) * (cw - PAD.l - PAD.r);
  const gy = (m) => ch - PAD.b - (Math.min(m, Y_MAX) / Y_MAX) * (ch - PAD.t - PAD.b);

  function niceStep(n) {
    for (const s of [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500]) if (n / s <= 6) return s;
    return 1000;
  }

  function drawChart() {
    if (!cw) return;
    const g = cg;
    g.setTransform(cdpr, 0, 0, cdpr, 0, 0);
    g.clearRect(0, 0, cw, ch);
    g.font = '11px system-ui, sans-serif';

    // grid and axes: solid hairlines
    g.textAlign = 'right';
    g.textBaseline = 'middle';
    for (const v of [0, 500, 1000, 1500]) {
      const y = Math.round(gy(v)) + 0.5;
      g.strokeStyle = v === 0 ? C.axis : C.grid;
      g.lineWidth = 1;
      g.beginPath(); g.moveTo(PAD.l, y); g.lineTo(cw - PAD.r, y); g.stroke();
      g.fillStyle = C.ink2;
      g.fillText(v.toLocaleString('en-US'), PAD.l - 6, y);
    }
    g.textAlign = 'center';
    g.textBaseline = 'top';
    const mg = maxGen(), st = niceStep(mg);
    for (let t = st; t <= mg; t += st) g.fillText(String(t), gx(t), ch - PAD.b + 6);
    g.fillText('gen', gx(1), ch - PAD.b + 6);

    // reference lines: dashed, secondary ink, named with their number
    const ref = (m, label) => {
      const y = Math.round(gy(m)) + 0.5;
      g.strokeStyle = C.ink2;
      g.lineWidth = 1.5;
      g.setLineDash([6, 4]);
      g.beginPath(); g.moveTo(PAD.l, y); g.lineTo(cw - PAD.r, y); g.stroke();
      g.setLineDash([]);
      g.fillStyle = C.ink2;
      g.textAlign = 'left';
      g.textBaseline = 'bottom';
      g.fillText(label, PAD.l + 4, y - 3);
    };
    ref(2000, 'Finish 2,000 m');
    if (bot) ref(bot.dist, `Hand-written autopilot ${fmt(bot.dist)} m`);

    // the three series: 2px lines, end dots with a surface ring
    const series = [['mean', C.s3], ['best', C.s2], ['champ', C.s1]];
    for (const [k, col] of series) {
      const pts = history.filter((r) => r[k] != null);
      if (!pts.length) continue;
      g.strokeStyle = col;
      g.lineWidth = 2;
      g.lineJoin = g.lineCap = 'round';
      g.beginPath();
      pts.forEach((r, i) => (i ? g.lineTo(gx(r.gen), gy(r[k])) : g.moveTo(gx(r.gen), gy(r[k]))));
      g.stroke();
      const e = pts[pts.length - 1];
      dot(gx(e.gen), gy(e[k]), col);
    }
    // direct label: the latest value of the line the story is about
    const lastChamp = [...history].reverse().find((r) => r.champ != null);
    if (lastChamp) {
      const x = gx(lastChamp.gen), y = gy(lastChamp.champ);
      g.fillStyle = C.ink;
      g.font = '700 12px system-ui, sans-serif';
      g.textAlign = x > cw - 70 ? 'right' : 'left';
      g.textBaseline = 'bottom';
      g.fillText(`${fmt(lastChamp.champ)} m`, x + (g.textAlign === 'right' ? -6 : 6), y - 5);
    }

    // hover: crosshair snapped to a generation
    if (hover >= 0 && history[hover]) {
      const r = history[hover], x = Math.round(gx(r.gen)) + 0.5;
      g.strokeStyle = C.ink2;
      g.lineWidth = 1;
      g.beginPath(); g.moveTo(x, PAD.t); g.lineTo(x, ch - PAD.b); g.stroke();
      for (const [k, col] of series) if (r[k] != null) dot(gx(r.gen), gy(r[k]), col);
    }
  }

  function dot(x, y, col) {
    cg.fillStyle = '#160c2c';
    cg.beginPath(); cg.arc(x, y, 6, 0, Math.PI * 2); cg.fill();
    cg.fillStyle = col;
    cg.beginPath(); cg.arc(x, y, 4, 0, Math.PI * 2); cg.fill();
  }

  function showTip() {
    const r = history[hover];
    if (!r) { ui.tip.hidden = true; return; }
    ui.tip.textContent = '';
    const head = document.createElement('div');
    head.className = 't';
    head.textContent = `Generation ${r.gen}`;
    ui.tip.appendChild(head);
    const rows = [[r.champ, C.s1, 'best so far (test)'], [r.best, C.s2, 'best this generation'], [r.mean, C.s3, 'average']];
    if (bot) rows.push([bot.dist, null, 'autopilot (test)']);
    for (const [v, col, name] of rows) {
      if (v == null) continue;
      const row = document.createElement('div');
      row.className = 'r';
      const key = document.createElement('i');
      key.className = 'key' + (col ? '' : ' ref');
      if (col) key.style.borderColor = col;
      const b = document.createElement('b');
      b.textContent = `${fmt(v)} m`;
      const s = document.createElement('span');
      s.textContent = name;
      row.append(key, b, s);
      ui.tip.appendChild(row);
    }
    ui.tip.hidden = false;
    const x = gx(r.gen);
    ui.tip.style.left = (x > cw / 2 ? Math.max(0, x - ui.tip.offsetWidth - 12) : x + 12) + 'px';
  }

  function hoverAt(clientX) {
    if (!history.length) return;
    const x = clientX - chart.getBoundingClientRect().left;
    const gen = 1 + ((x - PAD.l) / (cw - PAD.l - PAD.r)) * (maxGen() - 1);
    let best = 0;
    history.forEach((r, i) => { if (Math.abs(r.gen - gen) < Math.abs(history[best].gen - gen)) best = i; });
    hover = best;
    drawChart();
    showTip();
  }
  chart.tabIndex = 0;
  chart.addEventListener('pointermove', (e) => hoverAt(e.clientX));
  chart.addEventListener('pointerleave', () => { hover = -1; ui.tip.hidden = true; drawChart(); });
  chart.addEventListener('focus', () => { if (history.length) { hover = history.length - 1; drawChart(); showTip(); } });
  chart.addEventListener('blur', () => { hover = -1; ui.tip.hidden = true; drawChart(); });
  chart.addEventListener('keydown', (e) => {
    if (!history.length || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    hover = Math.max(0, Math.min(history.length - 1, (hover < 0 ? history.length - 1 : hover) + (e.key === 'ArrowLeft' ? -1 : 1)));
    drawChart();
    showTip();
  });

  // ---------------------------------------------------------------- inside the leader's head
  const bc = $('#brain');
  const bg = bc.getContext('2d');
  let bw = 0, bh = 0, bdpr = 1, brainT = 0;

  function sizeBrain() {
    bdpr = Math.min(2, window.devicePixelRatio || 1);
    bw = bc.clientWidth;
    bh = bc.clientHeight;
    bc.width = Math.round(bw * bdpr);
    bc.height = Math.round(bh * bdpr);
  }

  function drawBrain(genome, peek) {
    if (!bw) return;
    const g = bg, n = Brain.N_IN, H = Brain.HIDDEN, B = Brain.BLOCK;
    g.setTransform(bdpr, 0, 0, bdpr, 0, 0);
    g.clearRect(0, 0, bw, bh);
    const xIn = 112, xHid = bw * 0.7, xOut = bw - 26;
    const yIn = (i) => 9 + (i * (bh - 18)) / (n - 1);
    const yHid = (j) => 16 + (j * (bh - 32)) / (H - 1);
    const yOut = bh / 2;
    g.lineWidth = 1;
    for (let j = 0; j < H; j++) {
      for (let i = 0; i < n; i++) {
        const w = genome[j * B + i];
        const a = Math.min(1, Math.abs(w) / 3) * 0.5;
        if (a < 0.05) continue;
        g.strokeStyle = `rgba(${w > 0 ? C.pos : C.neg},${a})`;
        g.beginPath(); g.moveTo(xIn + 30, yIn(i)); g.lineTo(xHid, yHid(j)); g.stroke();
      }
      const w = genome[j * B + n + 1];
      g.strokeStyle = `rgba(${w > 0 ? C.pos : C.neg},${Math.min(1, Math.abs(w) / 3) * 0.7})`;
      g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(xHid, yHid(j)); g.lineTo(xOut, yOut); g.stroke();
      g.lineWidth = 1;
    }
    // inputs: name and a bar for the value (-1 .. 1)
    g.font = '11px system-ui, sans-serif';
    g.textAlign = 'right';
    g.textBaseline = 'middle';
    for (let i = 0; i < n; i++) {
      const y = yIn(i), v = Math.max(-1, Math.min(1, peek.x[i]));
      g.fillStyle = C.ink2;
      g.fillText(Brain.SENSES[i], xIn - 4, y);
      g.fillStyle = 'rgba(255,255,255,0.08)';
      g.fillRect(xIn, y - 4, 28, 8);
      g.fillStyle = `rgb(${v >= 0 ? C.pos : C.neg})`;
      g.fillRect(xIn + 14, y - 3, v * 14, 6);
    }
    // hidden neurons, lit by how strongly they fire
    for (let j = 0; j < H; j++) {
      const v = peek.h[j];
      g.fillStyle = '#1d1236';
      g.beginPath(); g.arc(xHid, yHid(j), 6, 0, Math.PI * 2); g.fill();
      g.fillStyle = `rgba(${v >= 0 ? C.pos : C.neg},${Math.min(1, Math.abs(v)) * 0.95})`;
      g.beginPath(); g.arc(xHid, yHid(j), 6, 0, Math.PI * 2); g.fill();
    }
    // the decision
    const hold = peek.out > 0;
    g.fillStyle = hold ? '#ffd27a' : '#1d1236';
    g.strokeStyle = '#ffd27a';
    g.lineWidth = 2;
    g.beginPath(); g.arc(xOut, yOut, 11, 0, Math.PI * 2); g.fill(); g.stroke();
    g.fillStyle = hold ? '#ffd27a' : C.ink2;
    g.font = '700 11px system-ui, sans-serif';
    g.textAlign = 'center';
    g.fillText(hold ? 'HOLD' : 'let go', xOut, yOut + 24);
  }

  // ---------------------------------------------------------------- page
  function setHud(title, line) {
    if (ui.hudTitle.textContent !== title) ui.hudTitle.textContent = title;
    if (ui.hudLine.textContent !== line) ui.hudLine.textContent = line;
  }

  let toastTimer = 0;
  function toast(msg) {
    ui.toast.textContent = msg;
    ui.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { ui.toast.hidden = true; }, 3200);
  }

  function setSpeed(s) {
    speed = s;
    for (const b of ui.speeds) b.classList.toggle('on', +b.dataset.speed === s);
  }

  // Size the game view to the space the panel leaves free.
  function fit() {
    const p = panel.getBoundingClientRect();
    const w = narrow.matches ? window.innerWidth : Math.max(240, Math.round(p.left));
    const h = narrow.matches ? Math.max(180, Math.round(p.top)) : window.innerHeight;
    R.resize(w, h);
    sizeChart();
    sizeBrain();
  }

  ui.train.addEventListener('click', () => setTraining(!training));
  let resetArmed = 0;
  ui.reset.addEventListener('click', () => {
    if (performance.now() - resetArmed > 3000) { // ask once: this throws away the progress so far
      resetArmed = performance.now();
      ui.reset.textContent = 'Sure? Click again';
      ui.reset.classList.add('warn');
      setTimeout(() => { ui.reset.textContent = '↺ Start over'; ui.reset.classList.remove('warn'); }, 3000);
      return;
    }
    resetArmed = 0;
    ui.reset.textContent = '↺ Start over';
    ui.reset.classList.remove('warn');
    startOver();
  });
  for (const b of ui.speeds) b.addEventListener('click', () => setSpeed(+b.dataset.speed));
  ui.replay.addEventListener('click', startReplay);
  ui.again.addEventListener('click', () => { const keep = speed; startReplay(); setSpeed(keep); });
  ui.back.addEventListener('click', stopReplay);
  ui.save.addEventListener('click', saveBrain);
  ui.load.addEventListener('click', () => { const d = readSaved(); if (d) loadBrain(d, 'saved'); });
  ui.pretrained.addEventListener('click', () => loadBrain(window.TetherChampion, 'pre-trained'));
  ui.race.addEventListener('click', () => {
    // hand the current best brain to the game (just for this tab)
    if (!champion) return;
    try {
      sessionStorage.setItem(RACE_KEY, JSON.stringify({ genome: Array.from(champion.genome), gen: champion.gen, test: champion.test, from: champion.from }));
    } catch (e) { /* the game falls back to the saved or pre-trained brain */ }
  });
  window.addEventListener('resize', fit);
  narrow.addEventListener('change', fit);

  let last = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (replay) updateReplay(dt); else updateLive(dt);
    brainT += dt;
    if (brainT > 0.05) {
      brainT = 0;
      if (replay) drawBrain(replay.genome, replay.peek);
      else if (show) drawBrain(show.leader.g, show.leader.peek);
    }
  }

  fit();
  setSpeed(4);
  updateStats();
  updateSaveNote();
  if (worker) {
    worker.postMessage({ type: 'reset', run: ++runId });
    setTraining(true);
  } else {
    noWorker();
  }
  requestAnimationFrame(frame);

  // for the console (and the README GIF recorder)
  window.lab = {
    get history() { return history; }, get champion() { return champion; }, get bestRun() { return bestRun; },
    get show() { return show; }, get latest() { return latest; }, setSpeed, setTraining, startReplay, stopReplay,
  };
})();
