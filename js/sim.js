// Tetherlight simulation: the world, course generation and rope physics. No DOM, no drawing.
// The game (js/game.js) steps it with your input; the AI (js/ai/) steps it headless in a Web Worker,
// far faster than real time. Same code, same physics, so what the AI learns is the real game.
'use strict';

(function (root) {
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

  // ---------------------------------------------------------------- helpers
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  // The course only draws from the world's own seeded generator, so a seed always builds the same
  // course whatever happens on screen. Particles are just for looks and use Math.random instead.
  const rand = (W, a, b) => a + (b - a) * W.rng();
  const fxRand = (a, b) => a + (b - a) * Math.random();
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const meters = (x) => Math.max(0, Math.floor((x - START_X) / 10));
  const randomSeed = () => (Math.random() * 2 ** 32) >>> 0;

  // ---------------------------------------------------------------- world
  // view:  the camera's size in world units, { w, top }. The course is built a little ahead of the
  //        camera. The game shares its live view; headless worlds use a landscape screen.
  // fx:    spawn particles (off when nobody is watching).
  // sound: called with sound effect names, e.g. (name, arg) => Sound[name](arg).
  function newWorld({ demo = false, seed = randomSeed(), view = { w: 760, top: 0 }, fx = true, sound = null } = {}) {
    const W = {
      seed, rng: mulberry32(seed), view, fx, sound,
      demo,
      t: 0,
      p: { x: START_X, y: 300, vx: 330, vy: -380, r: 9 },
      rope: null,
      anchors: [], gems: [], mines: [], parts: [], trail: [],
      genX: 0, lastY: 160,
      camX: START_X - view.w * 0.32, camY: view.top,
      gemCount: 0, combo: 0, comboT: 0,
      maxX: START_X, nextMilestone: 100, banner: null,
      slow: demo ? 1 : 0.45, firstLatch: false, releaseHintT: 0,
      shake: 0, flash: 0, dead: false, deadT: 0, cause: '',
    };
    addAnchor(W, 300, 150, 'normal');
    addAnchor(W, 530, 175, 'normal');
    addGemArc(W, 300, 150, 530, 175, 'hill');
    W.genX = 530;
    W.lastY = 175;
    generate(W);
    return W;
  }

  function addAnchor(W, x, y, type) {
    const a = { x, y, bx: x, by: y, type, broken: false, crack: 0, pulse: 0, ph: rand(W, 0, 6.28), sp: rand(W, 1, 1.8), amp: 0 };
    if (type === 'moving') {
      a.amp = rand(W, 30, 60);
      a.by = clamp(y, 70 + a.amp, 280 - a.amp);
      a.y = a.by;
    }
    W.anchors.push(a);
    return a;
  }

  function addGemArc(W, px, py, x, y, kind) {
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
      W.gems.push({ x: gx, y: gy, taken: false, ph: rand(W, 0, 6.28) });
    }
  }

  // Keep building the course ahead of the camera. Difficulty ramps up with distance.
  function generate(W) {
    while (W.genX < W.camX + W.view.w + 700) {
      const m = meters(W.genX);
      const d = clamp(m / 1400, 0, 1);
      const px = W.genX, py = W.lastY;
      const x = px + lerp(195, 290, d) + rand(W, -25, 35);
      const y = clamp(py + rand(W, -110, 110), 85, 255);

      let type = 'normal';
      const r = W.rng();
      const pFragile = m > 380 ? lerp(0.12, 0.3, d) : 0;
      const pMoving = m > 160 ? lerp(0.15, 0.35, d) : 0;
      if (r < pFragile) type = 'fragile';
      else if (r < pFragile + pMoving) type = 'moving';
      const a = addAnchor(W, x, y, type);

      if (W.rng() < 0.6) addGemArc(W, px, py, x, a.by, W.rng() < 0.6 ? 'hill' : 'smile');

      // low mines punish swinging too close to the lava
      if (m > 120 && W.rng() < lerp(0.3, 0.65, d)) {
        const amp = m > 500 ? rand(W, 0, 40) : 0;
        W.mines.push({ x: lerp(px, x, rand(W, 0.3, 0.7)), y: 0, by: rand(W, 365, 445), r: 12, ph: rand(W, 0, 6.28), amp });
      }
      // high mines punish wild flings later on
      if (m > 650 && W.rng() < lerp(0, 0.3, d)) {
        W.mines.push({ x: lerp(px, x, 0.5), y: 0, by: Math.min(py, a.by) - rand(W, 45, 95), r: 12, ph: rand(W, 0, 6.28), amp: rand(W, 0, 25) });
      }
      W.genX = x;
      W.lastY = a.by;
    }
    // Forget what the camera has left behind. Most steps nothing needs removing, so check first:
    // copying the arrays every step was the slowest part of headless training.
    const cut = W.camX - 250;
    const keepA = (a) => a.x > cut || (W.rope && W.rope.a === a);
    const keepG = (g) => g.x > cut && !g.taken;
    const keepM = (m) => m.x > cut;
    if (!W.anchors.every(keepA)) W.anchors = W.anchors.filter(keepA);
    if (!W.gems.every(keepG)) W.gems = W.gems.filter(keepG);
    if (!W.mines.every(keepM)) W.mines = W.mines.filter(keepM);
  }

  // The lantern a press would latch onto right now (or null).
  function findTarget(W) {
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

  // Simple hand-written autopilot: plays on the title screen (and in ?demo mode).
  function botWantsHold(W) {
    const p = W.p;
    if (W.rope) {
      const a = W.rope.a;
      return !(p.vx > 0 && p.vy < 0 && p.x > a.x + W.rope.len * 0.45);
    }
    const a = findTarget(W);
    if (!a) return false;
    const d = Math.hypot(a.x - p.x, a.y - p.y);
    if (p.y > 330) return true;            // getting low: grab anything
    return p.vy > 0 && a.y + d < 345 && a.x > p.x + 20;
  }

  function sfx(W, name, arg) { if (W.sound) W.sound(name, arg); }

  function burst(W, x, y, n, col, speed, life, size = 3) {
    if (!W.fx) return;
    for (let i = 0; i < n; i++) {
      const ang = fxRand(0, Math.PI * 2), sp = fxRand(speed * 0.3, speed);
      W.parts.push({ x, y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: fxRand(life * 0.5, life), max: life, col, size: fxRand(size * 0.5, size) });
    }
  }

  function breakAnchor(W, a) {
    a.broken = true;
    if (W.rope && W.rope.a === a) W.rope = null;
    burst(W, a.x, a.y, 18, 'fragile', 220, 0.7);
    W.shake = Math.max(W.shake, 5);
    sfx(W, 'crack');
  }

  function die(W, cause) {
    if (W.dead) return;
    const p = W.p;
    W.dead = true;
    W.cause = cause;
    W.rope = null;
    W.deadT = 0;
    W.shake = 14;
    W.flash = 0.8;
    W.slow = 0.35;
    burst(W, p.x, p.y, 46, cause === 'lava' ? 'lava' : 'player', 420, 1.0, 4);
    burst(W, p.x, p.y, 20, 'white', 200, 0.6, 2);
    sfx(W, 'die');
  }

  // ---------------------------------------------------------------- simulation
  // Advance the world by dt. wantHold(W) is asked once per step whether the button is held:
  // the player's input, the autopilot, or the AI's neural net.
  function step(W, dt, wantHold) {
    const p = W.p;
    W.t += dt;

    for (const a of W.anchors) {
      if (a.type === 'moving') a.y = a.by + Math.sin(W.t * a.sp + a.ph) * a.amp;
      if (a.crack > 0 && !a.broken) { a.crack -= dt; if (a.crack <= 0) breakAnchor(W, a); }
      if (a.pulse > 0) a.pulse = Math.max(0, a.pulse - dt * 2.5);
    }
    for (const m of W.mines) m.y = m.by + Math.sin(W.t * 1.6 + m.ph) * m.amp;

    if (!W.dead) {
      const want = wantHold(W);
      if (want && !W.rope) {
        const a = findTarget(W);
        if (a) {
          W.rope = { a, len: Math.max(MIN_LEN, Math.hypot(p.x - a.x, p.y - a.y)) };
          a.pulse = 1;
          if (a.type === 'fragile' && a.crack === 0) a.crack = 0.85;
          burst(W, a.x, a.y, 6, a.type === 'normal' ? 'anchor' : a.type, 90, 0.35, 2);
          if (!W.firstLatch) { W.firstLatch = true; W.releaseHintT = 2.5; }
          sfx(W, 'latch');
        }
      } else if (!want && W.rope) {
        W.rope = null;
        sfx(W, 'release');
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
          burst(W, g.x, g.y, 10, 'gem', 160, 0.45, 2.5);
          sfx(W, 'gem', W.combo);
        }
      }
      for (const m of W.mines) {
        if (Math.abs(m.x - p.x) < 30 && Math.hypot(m.x - p.x, m.y - p.y) < p.r + m.r - 3) die(W, 'mine');
      }
      if (p.y > FLOOR_Y + 4) {
        die(W, 'lava');
        burst(W, p.x, FLOOR_Y, 24, 'lava', 300, 0.9, 3);
      }

      if (p.x > W.maxX) W.maxX = p.x;
      if (!W.demo && meters(W.maxX) >= W.nextMilestone) {
        W.banner = { text: W.nextMilestone + ' m', t: 1.6 };
        W.nextMilestone += 100;
        sfx(W, 'milestone');
      }
    } else {
      W.deadT += dt;
    }

    // camera
    const tx = p.x - W.view.w * 0.32 + clamp(p.vx * 0.15, -60, 140);
    W.camX += (tx - W.camX) * Math.min(1, dt * 5);
    const ty = Math.min(W.view.top, p.y - 120);
    W.camY += (ty - W.camY) * Math.min(1, dt * 4);
    generate(W);

    // particles
    if (!W.fx) return;
    for (const q of W.parts) {
      q.life -= dt;
      q.vy += 500 * dt;
      q.vx *= 1 - 1.5 * dt;
      q.x += q.vx * dt;
      q.y += q.vy * dt;
    }
    W.parts = W.parts.filter((q) => q.life > 0);
    if (Math.random() < dt * 6) {
      // lava bubbles
      W.parts.push({ x: W.camX + fxRand(0, W.view.w), y: FLOOR_Y + 6, vx: fxRand(-10, 10), vy: fxRand(-180, -90), life: 0.6, max: 0.6, col: 'lava', size: fxRand(1.5, 3) });
    }
  }

  const score = (W) => meters(W.maxX) + W.gemCount * GEM_POINTS;

  root.TetherSim = {
    WORLD_H, FLOOR_Y, GRAV, REEL, MIN_LEN, RANGE, MAX_SPEED, STEP, START_X, GEM_POINTS,
    mulberry32, clamp, lerp, meters, score, randomSeed,
    newWorld, step, findTarget, botWantsHold,
  };
})(typeof self !== 'undefined' ? self : globalThis);
