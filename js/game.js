// Tetherlight — a one-button swing game.
// Hold to latch a rope of light onto the nearest lantern, let go to fling yourself.
'use strict';

(() => {
  const $ = (s) => document.querySelector(s);
  const canvas = $('#game');
  const ctx = canvas.getContext('2d');

  // ---------------------------------------------------------------- config
  const WORLD_H = 540;      // world height in world units (camera shows at least this much)
  const FLOOR_Y = 492;      // top of the lava
  const GRAV = 1150;        // gravity, units/s^2
  const REEL = 70;          // how fast the rope shortens while held, units/s
  const MIN_LEN = 55;       // shortest rope
  const RANGE = 330;        // how far away a lantern can be latched
  const MAX_SPEED = 1150;
  const STEP = 1 / 120;     // fixed physics step
  const START_X = 120;
  const GEM_POINTS = 5;

  const COL = {
    player: '170,240,255',
    anchor: '255,200,90',
    moving: '90,240,255',
    fragile: '255,110,170',
    gem: '120,255,180',
    mine: '255,70,90',
    lava: '255,100,60',
  };

  const params = new URLSearchParams(location.search);
  const DEMO_ONLY = params.has('demo'); // ?demo: bot plays, no UI (used to record the README GIF)

  // ---------------------------------------------------------------- helpers
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  let rng = Math.random;
  const rand = (a, b) => a + (b - a) * rng();
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const meters = (x) => Math.max(0, Math.floor((x - START_X) / 10));

  const store = {
    get(k, d) { try { const v = localStorage.getItem('tetherlight.' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('tetherlight.' + k, JSON.stringify(v)); } catch (e) { /* private mode */ } },
  };

  // ---------------------------------------------------------------- canvas sizing
  let dpr = 1, scale = 1, viewW = 760, viewH = 540, defTop = 0, cssW = 0, cssH = 0;
  let skyGrad = null, vignette = null;

  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    cssW = window.innerWidth;
    cssH = window.innerHeight;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    canvas.style.width = cssW + 'px';
    canvas.style.height = cssH + 'px';
    const portrait = cssH > cssW;
    const minW = portrait ? 520 : 760;
    scale = Math.min(cssW / minW, cssH / WORLD_H);
    viewW = cssW / scale;
    viewH = cssH / scale;
    // On tall screens keep the lava near the bottom and show extra sky above.
    defTop = Math.min((WORLD_H - viewH) / 2, FLOOR_Y - viewH * 0.85);

    skyGrad = ctx.createLinearGradient(0, 0, 0, viewH);
    skyGrad.addColorStop(0, '#07061a');
    skyGrad.addColorStop(0.55, '#1c0f3d');
    skyGrad.addColorStop(0.85, '#4a1747');
    skyGrad.addColorStop(1, '#6e1e36');

    const r = Math.max(viewW, viewH);
    vignette = ctx.createRadialGradient(viewW / 2, viewH / 2, r * 0.35, viewW / 2, viewH / 2, r * 0.8);
    vignette.addColorStop(0, 'rgba(0,0,0,0)');
    vignette.addColorStop(1, 'rgba(0,0,0,0.45)');
  }

  // Pre-rendered glow sprites (much faster than shadowBlur on phones).
  function makeGlow(rgb, size = 64) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    const gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    gr.addColorStop(0, `rgba(${rgb},1)`);
    gr.addColorStop(0.22, `rgba(${rgb},0.5)`);
    gr.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = gr;
    g.fillRect(0, 0, size, size);
    return c;
  }
  const GLOW = {};
  for (const k in COL) GLOW[k] = makeGlow(COL[k]);
  GLOW.white = makeGlow('255,255,255');

  function glow(spr, x, y, r, a = 1) {
    ctx.globalAlpha = a;
    ctx.drawImage(spr, x - r, y - r, r * 2, r * 2);
  }

  // Fixed starfield (wraps horizontally with parallax).
  const STARS = [];
  {
    const r = mulberry32(7);
    for (let i = 0; i < 140; i++) STARS.push({ x: r() * 2400, y: r() * 900 - 400, s: r() * 1.4 + 0.4, p: r() * 6.28 });
  }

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
    rng = mulberry32((Math.random() * 2 ** 32) >>> 0);
    W = {
      demo,
      t: 0,
      p: { x: START_X, y: 300, vx: 330, vy: -380, r: 9 },
      rope: null,
      anchors: [], gems: [], mines: [], parts: [], trail: [],
      genX: 0, lastY: 160,
      camX: START_X - viewW * 0.32, camY: defTop,
      gemCount: 0, combo: 0, comboT: 0,
      maxX: START_X, nextMilestone: 100, banner: null,
      slow: demo ? 1 : 0.45, firstLatch: false, releaseHintT: 0,
      shake: 0, flash: 0, dead: false, deadT: 0, cause: '',
    };
    addAnchor(300, 150, 'normal');
    addAnchor(530, 175, 'normal');
    addGemArc(300, 150, 530, 175, 'hill');
    W.genX = 530;
    W.lastY = 175;
    generate();
  }

  function addAnchor(x, y, type) {
    const a = { x, y, bx: x, by: y, type, broken: false, crack: 0, pulse: 0, ph: rand(0, 6.28), sp: rand(1, 1.8), amp: 0 };
    if (type === 'moving') {
      a.amp = rand(30, 60);
      a.by = clamp(y, 70 + a.amp, 280 - a.amp);
      a.y = a.by;
    }
    W.anchors.push(a);
    return a;
  }

  function addGemArc(px, py, x, y, kind) {
    const n = 4;
    for (let i = 0; i < n; i++) {
      const t = (i + 1) / (n + 1);
      let gx, gy;
      if (kind === 'hill') {
        // arc over the gap: rewards a good fling
        gx = lerp(px, x, t);
        gy = lerp(py, y, t) + 50 - Math.sin(Math.PI * t) * 85;
      } else {
        // smile under the lantern: rewards a deep swing
        gx = x + (t - 0.5) * 190;
        gy = y + 140 + Math.cos((t - 0.5) * Math.PI) * 30;
      }
      W.gems.push({ x: gx, y: gy, taken: false, ph: rand(0, 6.28) });
    }
  }

  // Keep building the course ahead of the camera. Difficulty ramps up with distance.
  function generate() {
    while (W.genX < W.camX + viewW + 700) {
      const m = meters(W.genX);
      const d = clamp(m / 1400, 0, 1);
      const px = W.genX, py = W.lastY;
      const x = px + lerp(195, 290, d) + rand(-25, 35);
      const y = clamp(py + rand(-110, 110), 85, 255);

      let type = 'normal';
      const r = rng();
      const pFragile = m > 380 ? lerp(0.12, 0.3, d) : 0;
      const pMoving = m > 160 ? lerp(0.15, 0.35, d) : 0;
      if (r < pFragile) type = 'fragile';
      else if (r < pFragile + pMoving) type = 'moving';
      const a = addAnchor(x, y, type);

      if (rng() < 0.6) addGemArc(px, py, x, a.by, rng() < 0.6 ? 'hill' : 'smile');

      // low mines punish swinging too close to the lava
      if (m > 120 && rng() < lerp(0.3, 0.65, d)) {
        const amp = m > 500 ? rand(0, 40) : 0;
        W.mines.push({ x: lerp(px, x, rand(0.3, 0.7)), y: 0, by: rand(365, 445), r: 12, ph: rand(0, 6.28), amp });
      }
      // high mines punish wild flings later on
      if (m > 650 && rng() < lerp(0, 0.3, d)) {
        W.mines.push({ x: lerp(px, x, 0.5), y: 0, by: Math.min(py, a.by) - rand(45, 95), r: 12, ph: rand(0, 6.28), amp: rand(0, 25) });
      }
      W.genX = x;
      W.lastY = a.by;
    }
    const cut = W.camX - 250;
    W.anchors = W.anchors.filter((a) => a.x > cut || (W.rope && W.rope.a === a));
    W.gems = W.gems.filter((g) => g.x > cut && !g.taken);
    W.mines = W.mines.filter((m) => m.x > cut);
  }

  function findTarget() {
    const p = W.p;
    let best = null, bs = 1e9;
    for (const a of W.anchors) {
      if (a.broken) continue;
      const dx = a.x - p.x, dy = a.y - p.y;
      if (dx < -30 || dy > 60) continue; // behind you, or below you
      const d = Math.hypot(dx, dy);
      if (d > RANGE) continue;
      const s = d - dx * 0.15; // slight preference for lanterns further ahead
      if (s < bs) { bs = s; best = a; }
    }
    return best;
  }

  // Simple autopilot: plays on the title screen (and in ?demo mode).
  function botWantsHold() {
    const p = W.p;
    if (W.rope) {
      const a = W.rope.a;
      return !(p.vx > 0 && p.vy < 0 && p.x > a.x + W.rope.len * 0.45);
    }
    const a = findTarget();
    if (!a) return false;
    const d = Math.hypot(a.x - p.x, a.y - p.y);
    if (p.y > 330) return true;            // getting low: grab anything
    return p.vy > 0 && a.y + d < 345 && a.x > p.x + 20;
  }

  function sfx(name, arg) { if (!W.demo) Sound[name](arg); }

  function burst(x, y, n, col, speed, life, size = 3) {
    for (let i = 0; i < n; i++) {
      const ang = rand(0, Math.PI * 2), sp = rand(speed * 0.3, speed);
      W.parts.push({ x, y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: rand(life * 0.5, life), max: life, col, size: rand(size * 0.5, size) });
    }
  }

  function breakAnchor(a) {
    a.broken = true;
    if (W.rope && W.rope.a === a) W.rope = null;
    burst(a.x, a.y, 18, 'fragile', 220, 0.7);
    W.shake = Math.max(W.shake, 5);
    sfx('crack');
  }

  function die(cause) {
    if (W.dead) return;
    const p = W.p;
    W.dead = true;
    W.cause = cause;
    W.rope = null;
    W.deadT = 0;
    W.shake = 14;
    W.flash = 0.8;
    W.slow = 0.35;
    burst(p.x, p.y, 46, cause === 'lava' ? 'lava' : 'player', 420, 1.0, 4);
    burst(p.x, p.y, 20, 'white', 200, 0.6, 2);
    sfx('die');
  }

  // ---------------------------------------------------------------- simulation
  function step(dt) {
    const p = W.p;
    W.t += dt;

    for (const a of W.anchors) {
      if (a.type === 'moving') a.y = a.by + Math.sin(W.t * a.sp + a.ph) * a.amp;
      if (a.crack > 0 && !a.broken) { a.crack -= dt; if (a.crack <= 0) breakAnchor(a); }
      if (a.pulse > 0) a.pulse = Math.max(0, a.pulse - dt * 2.5);
    }
    for (const m of W.mines) m.y = m.by + Math.sin(W.t * 1.6 + m.ph) * m.amp;

    if (!W.dead) {
      const want = W.demo ? botWantsHold() : (input.held && !input.needRelease);
      if (want && !W.rope) {
        const a = findTarget();
        if (a) {
          W.rope = { a, len: Math.max(MIN_LEN, Math.hypot(p.x - a.x, p.y - a.y)) };
          a.pulse = 1;
          if (a.type === 'fragile' && a.crack === 0) a.crack = 0.85;
          burst(a.x, a.y, 6, a.type === 'normal' ? 'anchor' : a.type, 90, 0.35, 2);
          if (!W.firstLatch) { W.firstLatch = true; W.releaseHintT = 2.5; }
          sfx('latch');
        }
      } else if (!want && W.rope) {
        W.rope = null;
        sfx('release');
      }

      p.vy += GRAV * dt;
      if (W.rope) W.rope.len = Math.max(MIN_LEN, W.rope.len - REEL * dt);
      p.x += p.vx * dt;
      p.y += p.vy * dt;

      // Rope is a one-sided distance constraint: taut pulls you in, slack lets you fly.
      if (W.rope) {
        const a = W.rope.a;
        const dx = p.x - a.x, dy = p.y - a.y;
        const d = Math.hypot(dx, dy);
        if (d > W.rope.len) {
          const nx = dx / d, ny = dy / d;
          p.x = a.x + nx * W.rope.len;
          p.y = a.y + ny * W.rope.len;
          const vr = p.vx * nx + p.vy * ny;
          if (vr > 0) { p.vx -= vr * nx; p.vy -= vr * ny; }
        }
      }
      const sp = Math.hypot(p.vx, p.vy);
      if (sp > MAX_SPEED) { p.vx *= MAX_SPEED / sp; p.vy *= MAX_SPEED / sp; }
      p.vx *= 1 - 0.03 * dt;

      // pickups and hazards
      if (W.comboT > 0) W.comboT -= dt; else W.combo = 0;
      for (const g of W.gems) {
        if (!g.taken && Math.abs(g.x - p.x) < 24 && Math.hypot(g.x - p.x, g.y - p.y) < p.r + 13) {
          g.taken = true;
          W.combo = W.comboT > 0 ? W.combo + 1 : 0;
          W.comboT = 1.2;
          W.gemCount++;
          burst(g.x, g.y, 10, 'gem', 160, 0.45, 2.5);
          sfx('gem', W.combo);
        }
      }
      for (const m of W.mines) {
        if (Math.abs(m.x - p.x) < 30 && Math.hypot(m.x - p.x, m.y - p.y) < p.r + m.r - 3) die('mine');
      }
      if (p.y > FLOOR_Y + 4) {
        die('lava');
        burst(p.x, FLOOR_Y, 24, 'lava', 300, 0.9, 3);
      }

      if (p.x > W.maxX) W.maxX = p.x;
      if (!W.demo && meters(W.maxX) >= W.nextMilestone) {
        W.banner = { text: W.nextMilestone + ' m', t: 1.6 };
        W.nextMilestone += 100;
        sfx('milestone');
      }
    } else {
      W.deadT += dt;
      if (W.demo && W.deadT > 1.2) { newWorld(true); return; }
      if (!W.demo && W.deadT > 0.75 && state === 'play') gameOver();
    }

    // camera
    const tx = p.x - viewW * 0.32 + clamp(p.vx * 0.15, -60, 140);
    W.camX += (tx - W.camX) * Math.min(1, dt * 5);
    const ty = Math.min(defTop, p.y - 120);
    W.camY += (ty - W.camY) * Math.min(1, dt * 4);
    generate();

    // particles
    for (const q of W.parts) {
      q.life -= dt;
      q.vy += 500 * dt;
      q.vx *= 1 - 1.5 * dt;
      q.x += q.vx * dt;
      q.y += q.vy * dt;
    }
    W.parts = W.parts.filter((q) => q.life > 0);
    if (rng() < dt * 6) {
      // lava bubbles
      W.parts.push({ x: W.camX + rand(0, viewW), y: FLOOR_Y + 6, vx: rand(-10, 10), vy: rand(-180, -90), life: 0.6, max: 0.6, col: 'lava', size: rand(1.5, 3) });
    }
  }

  // ---------------------------------------------------------------- rendering
  function hill(x, f, amp, seed) {
    return Math.sin(x * f + seed) * amp + Math.sin(x * f * 2.3 + seed * 2) * amp * 0.45 + Math.sin(x * f * 5.1 + seed * 3) * amp * 0.18;
  }

  function drawLayer(par, baseWorldY, amp, f, seed, color) {
    const offX = W.camX * par;
    const base = baseWorldY - defTop - (W.camY - defTop) * par;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, viewH);
    for (let sx = 0; sx <= viewW + 12; sx += 12) ctx.lineTo(sx, base + hill(sx + offX, f, amp, seed));
    ctx.lineTo(viewW + 12, viewH);
    ctx.closePath();
    ctx.fill();
  }

  function drawBackground() {
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, viewW, viewH);

    // stars
    ctx.fillStyle = '#fff';
    const span = Math.max(2400, viewW + 50);
    for (const s of STARS) {
      const x = ((s.x - W.camX * 0.04) % span + span) % span;
      const y = s.y - defTop * 0.2 - (W.camY - defTop) * 0.05 + (viewH - WORLD_H) * 0.1;
      if (x > viewW || y < -5 || y > viewH) continue;
      ctx.globalAlpha = 0.35 + 0.65 * Math.abs(Math.sin(W.t * 0.8 + s.p));
      ctx.fillRect(x, y, s.s, s.s);
    }
    ctx.globalAlpha = 1;

    // ringed planet
    const px = viewW * 0.78 - ((W.camX * 0.015) % (viewW + 400)), py = 110 - defTop * 0.6 - (W.camY - defTop) * 0.03;
    ctx.globalCompositeOperation = 'lighter';
    glow(GLOW.fragile, px, py, 110, 0.18);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#3b1d5e';
    ctx.beginPath(); ctx.arc(px, py, 38, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#5a2b80';
    ctx.beginPath(); ctx.arc(px - 8, py - 8, 30, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255,170,220,0.55)';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.ellipse(px, py, 64, 13, -0.35, 0, Math.PI * 2); ctx.stroke();

    drawLayer(0.12, 380, 55, 0.004, 1.3, '#2a1650');
    drawLayer(0.3, 420, 45, 0.007, 4.1, '#200f3f');
    drawLayer(0.55, 455, 30, 0.012, 2.2, '#170a2e');
  }

  function drawLava() {
    const top = FLOOR_Y;
    const bottom = W.camY + viewH + 30;
    const x0 = W.camX - 20, x1 = W.camX + viewW + 20;
    const grad = ctx.createLinearGradient(0, top - 6, 0, top + 60);
    grad.addColorStop(0, '#fff0a0');
    grad.addColorStop(0.12, '#ffb347');
    grad.addColorStop(0.35, '#ff5a3c');
    grad.addColorStop(1, '#8a1838');
    ctx.globalCompositeOperation = 'lighter';
    for (let x = x0 - (x0 % 70); x < x1; x += 70) glow(GLOW.lava, x, top + 4, 70, 0.22);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    const wave = (x) => top + Math.sin(x * 0.03 + W.t * 2.4) * 3 + Math.sin(x * 0.011 - W.t * 1.3) * 3;
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(x0, bottom);
    for (let x = x0; x <= x1 + 10; x += 10) ctx.lineTo(x, wave(x));
    ctx.lineTo(x1 + 10, bottom);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#ffe9a8';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let x = x0; x <= x1 + 10; x += 10) ctx.lineTo(x, wave(x));
    ctx.stroke();
  }

  function inView(x, m = 60) { return x > W.camX - m && x < W.camX + viewW + m; }

  function drawWorld() {
    const p = W.p;
    const target = !W.rope && !W.dead ? findTarget() : null;

    // moving-lantern tracks
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(90,240,255,0.18)';
    ctx.setLineDash([3, 6]);
    for (const a of W.anchors) {
      if (a.type !== 'moving' || a.broken || !inView(a.x)) continue;
      ctx.beginPath(); ctx.moveTo(a.x, a.by - a.amp); ctx.lineTo(a.x, a.by + a.amp); ctx.stroke();
    }
    ctx.setLineDash([]);

    // glows (additive)
    ctx.globalCompositeOperation = 'lighter';
    for (const a of W.anchors) {
      if (a.broken || !inView(a.x)) continue;
      const k = a.type === 'normal' ? 'anchor' : a.type;
      glow(GLOW[k], a.x, a.y, 34 + a.pulse * 20 + Math.sin(W.t * 3 + a.ph) * 3, 0.55);
    }
    for (const g of W.gems) if (!g.taken && inView(g.x)) glow(GLOW.gem, g.x, g.y, 22, 0.45);
    for (const m of W.mines) if (inView(m.x)) glow(GLOW.mine, m.x, m.y, 36 + Math.sin(W.t * 6 + m.ph) * 4, 0.45);
    ctx.globalCompositeOperation = 'source-over';

    // lanterns
    for (const a of W.anchors) {
      if (a.broken || !inView(a.x)) continue;
      let ax = a.x, ay = a.y;
      if (a.crack > 0) { ax += rand(-2, 2); ay += rand(-2, 2); }
      const c = a.type === 'normal' ? '#ffd27a' : a.type === 'moving' ? '#7ff4ff' : '#ff8cc0';
      ctx.fillStyle = '#1a0d2e';
      ctx.strokeStyle = c;
      ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(ax, ay, 8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = c;
      ctx.beginPath(); ctx.arc(ax, ay, 3.5, 0, Math.PI * 2); ctx.fill();
      if (a.type === 'fragile') {
        ctx.strokeStyle = '#ffd1e6';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(ax - 7, ay - 3); ctx.lineTo(ax - 2, ay); ctx.lineTo(ax - 4, ay + 6);
        ctx.moveTo(ax + 6, ay - 5); ctx.lineTo(ax + 2, ay - 1);
        ctx.stroke();
      }
    }

    // target indicator
    if (target && (!W.demo || state === 'title')) {
      const r = 15 + Math.sin(W.t * 8) * 2;
      ctx.strokeStyle = 'rgba(255,255,255,0.75)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 4]);
      ctx.lineDashOffset = -W.t * 20;
      ctx.beginPath(); ctx.arc(target.x, target.y, r, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
    }

    // sparks (gems)
    for (const g of W.gems) {
      if (g.taken || !inView(g.x)) continue;
      const w = Math.abs(Math.cos(W.t * 3 + g.ph)) * 6 + 1.5;
      const y = g.y + Math.sin(W.t * 2 + g.ph) * 2.5;
      ctx.fillStyle = '#b8ffd6';
      ctx.beginPath(); ctx.moveTo(g.x, y - 8); ctx.lineTo(g.x + w, y); ctx.lineTo(g.x, y + 8); ctx.lineTo(g.x - w, y); ctx.closePath(); ctx.fill();
    }

    // mines
    for (const m of W.mines) {
      if (!inView(m.x)) continue;
      const rot = W.t * 2 + m.ph;
      ctx.fillStyle = '#ff5a6e';
      ctx.beginPath();
      for (let i = 0; i < 16; i++) {
        const ang = rot + (i / 16) * Math.PI * 2;
        const rr = i % 2 ? m.r * 0.6 : m.r + 3;
        ctx.lineTo(m.x + Math.cos(ang) * rr, m.y + Math.sin(ang) * rr);
      }
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#2a0614';
      ctx.beginPath(); ctx.arc(m.x, m.y, m.r * 0.42, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#ffb3be';
      ctx.beginPath(); ctx.arc(m.x, m.y, 2, 0, Math.PI * 2); ctx.fill();
    }

    // rope
    if (W.rope) {
      const a = W.rope.a;
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(160,240,255,0.18)';
      ctx.lineWidth = 8;
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(a.x, a.y); ctx.stroke();
      ctx.strokeStyle = '#d8fbff';
      ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(a.x, a.y); ctx.stroke();
    }

    // player
    if (!W.dead) {
      ctx.globalCompositeOperation = 'lighter';
      const n = W.trail.length;
      for (let i = 0; i < n; i++) {
        const q = W.trail[i];
        const k = (i + 1) / n;
        glow(GLOW.player, q.x, q.y, 4 + k * 12, k * 0.35);
      }
      glow(GLOW.player, p.x, p.y, 40, 0.8);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(p.x, p.y, 7, 0, Math.PI * 2); ctx.fill();
      // little eyes, looking where you're going
      const ang = Math.atan2(p.vy, p.vx);
      const ex = Math.cos(ang) * 2.5, ey = Math.sin(ang) * 2.5;
      ctx.fillStyle = '#1b2a4a';
      ctx.beginPath(); ctx.arc(p.x + ex - 2.2, p.y + ey - 1, 1.3, 0, Math.PI * 2); ctx.arc(p.x + ex + 2.2, p.y + ey - 1, 1.3, 0, Math.PI * 2); ctx.fill();
    }

    // particles
    ctx.globalCompositeOperation = 'lighter';
    for (const q of W.parts) glow(GLOW[q.col], q.x, q.y, q.size * 3, clamp(q.life / q.max, 0, 1));
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;

    // first-time hints
    if (!W.demo && state === 'play' && !W.dead) {
      ctx.textAlign = 'center';
      ctx.font = '700 20px system-ui, sans-serif';
      if (!W.firstLatch && !W.dead) {
        const a = W.anchors[0];
        ctx.fillStyle = `rgba(255,255,255,${0.7 + Math.sin(W.t * 10) * 0.3})`;
        ctx.fillText(matchMedia('(pointer: coarse)').matches ? 'HOLD the screen!' : 'HOLD Space or mouse!', a.x, a.y - 30);
      } else if (W.releaseHintT > 0) {
        ctx.fillStyle = `rgba(255,255,255,${Math.min(1, W.releaseHintT)})`;
        ctx.fillText('...let go to fly!', p.x, p.y - 34);
      }
    }
  }

  function render(realDt) {
    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    drawBackground();

    let sx = 0, sy = 0;
    if (W.shake > 0) { sx = rand(-W.shake, W.shake); sy = rand(-W.shake, W.shake); W.shake = Math.max(0, W.shake - realDt * 40); }
    ctx.save();
    ctx.translate(-W.camX + sx, -W.camY + sy);
    drawWorld();
    drawLava();
    ctx.restore();

    if (W.banner) {
      const b = W.banner;
      b.t -= realDt;
      const k = clamp(b.t / 1.6, 0, 1);
      ctx.globalAlpha = Math.min(1, b.t * 2);
      ctx.textAlign = 'center';
      ctx.font = `800 ${Math.round(42 + (1 - k) * 10)}px system-ui, sans-serif`;
      ctx.fillStyle = '#fff3c4';
      ctx.fillText(b.text, viewW / 2, viewH * 0.3 - (1 - k) * 30);
      ctx.globalAlpha = 1;
      if (b.t <= 0) W.banner = null;
    }

    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, viewW, viewH);
    if (W.flash > 0) {
      ctx.fillStyle = `rgba(255,255,255,${W.flash})`;
      ctx.fillRect(0, 0, viewW, viewH);
      W.flash = Math.max(0, W.flash - realDt * 3);
    }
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
  window.addEventListener('resize', resize);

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

  resize();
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
      newWorld(true);
      let w = W;
      for (let i = 0; i < sec / STEP; i++) {
        step(STEP);
        if (W !== w) { runs.push({ m: meters(w.maxX), cause: w.cause }); w = W; }
      }
      return runs;
    },
  };
  requestAnimationFrame(frame);
})();
