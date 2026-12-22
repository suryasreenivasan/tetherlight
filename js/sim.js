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

  // Solo play (Play and the daily course) adds a few things on top of the base game: updrafts, boost
  // rings, a push when a swing runs out of energy, and style points. They are all behind W.solo and
  // draw from their own random generator, so the AI's world (and Race the AI) stays exactly the same.
  const ARC_POINTS = 10, CLOSE_POINTS = 5, RING_POINTS = 10;
  const VENT_TOP = 265;     // updrafts reach from the lava up to here
  const VENT_HALF = 42;     // half the width of an updraft
  const RING_R = 27;

  // The scenery changes with distance. `sub` announces what's new there (solo only).
  const ZONES = [
    { m: 0, name: 'Ember Sea', sub: '' },
    { m: 150, name: 'Geyser Fields', sub: 'updrafts lift you' },
    { m: 400, name: 'Ring Belt', sub: 'fly through rings for a boost' },
    { m: 800, name: 'Aurora Reach', sub: 'watch for high mines' },
    { m: 1300, name: 'The Deep Night', sub: 'full difficulty. Good luck!' },
  ];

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
  // solo:  add the solo-only extras (see above).
  // sound: called with sound effect names, e.g. (name, arg) => Sound[name](arg).
  function newWorld({ demo = false, seed = randomSeed(), view = { w: 760, top: 0 }, fx = true, sound = null, solo = false } = {}) {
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
      solo, xrng: mulberry32(seed ^ 0x5bd1e995), vents: [], rings: [], pops: [],
      bonus: 0, closeCalls: 0, arcs: 0, ringCount: 0, zone: 0,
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

  // Solo extras for one gap between lanterns. Never next to a mine: they should help, not trap you.
  function addExtras(W, m, px, py, x, y) {
    const roll = W.xrng(), spot = W.xrng();
    const vx = lerp(px, x, 0.4 + spot * 0.25), ry = Math.max(70, (py + y) / 2 - 5 + spot * 35);
    const clear = (cx, cy, dx, dy) => W.mines.every((q) => Math.abs(q.x - cx) > dx || Math.abs(q.by - cy) > dy + q.amp);
    if (m > ZONES[1].m && roll < 0.24) {
      if (clear(vx, 0, 75, 1e9)) W.vents.push({ x: vx, ph: spot * 6 });
    } else if (m > ZONES[2].m && roll > 0.76) {
      if (clear(vx, ry, 150, 90)) W.rings.push({ x: vx, y: ry, used: false, pulse: 0 });
    }
  }

  function pop(W, x, y, text, col) { if (W.fx) W.pops.push({ x, y, text, col, t: 1.1 }); }

  function stepExtras(W, dt) {
    const p = W.p;
    // Out of swing? Holding gives a push the way you're already going, so you never dangle for good.
    if (W.rope && p.y > W.rope.a.y) {
      const sp = Math.hypot(p.vx, p.vy);
      if (sp < 390) {
        const k = 430 * dt / (sp || 1);
        if (sp < 20) p.vx += 430 * dt; else { p.vx += p.vx * k; p.vy += p.vy * k; }
      }
    }
    for (const v of W.vents) {
      if (!W.rope && p.y > VENT_TOP && Math.abs(p.x - v.x) < VENT_HALF && p.vy > -620) {
        p.vy -= 3000 * dt;
        if (!v.used) { v.used = true; sfx(W, 'vent'); }
      }
    }
    for (const r of W.rings) {
      if (r.pulse > 0) r.pulse -= dt * 2;
      if (r.used || Math.hypot(r.x - p.x, r.y - p.y) > RING_R + 4) continue;
      r.used = true;
      r.pulse = 1;
      W.ringCount++;
      W.bonus += RING_POINTS;
      const sp = clamp(Math.hypot(p.vx, p.vy) * 1.2, 600, 820);
      p.vx = sp * 0.86;
      p.vy = -sp * 0.5;
      W.rope = null;
      burst(W, r.x, r.y, 20, 'ring', 260, 0.6, 3);
      pop(W, r.x, r.y - 34, `BOOST +${RING_POINTS}`, '#d9c2ff');
      sfx(W, 'boost');
    }
    for (const m of W.mines) {
      if (m.passed) continue;
      const d = Math.hypot(m.x - p.x, m.y - p.y);
      if (d < (m.near || 1e9)) m.near = d;
      if (p.x < m.x + 45) continue;
      m.passed = true;
      if (m.near < 46 && !W.dead) {
        W.closeCalls++;
        W.bonus += CLOSE_POINTS;
        pop(W, m.x, m.y - 24, `CLOSE! +${CLOSE_POINTS}`, '#ffb3be');
        sfx(W, 'close');
      }
    }
    while (W.zone + 1 < ZONES.length && meters(W.maxX) >= ZONES[W.zone + 1].m) {
      W.zone++;
      W.banner = { text: ZONES[W.zone].name, sub: ZONES[W.zone].sub, t: 2.6, dur: 2.6 };
      sfx(W, 'milestone');
    }
    if (!W.vents.every((v) => v.x > W.camX - 250)) W.vents = W.vents.filter((v) => v.x > W.camX - 250);
    if (!W.rings.every((r) => r.x > W.camX - 250)) W.rings = W.rings.filter((r) => r.x > W.camX - 250);
    for (const q of W.pops) { q.t -= dt; q.y -= 32 * dt; }
    if (W.pops.length && W.pops[0].t <= 0) W.pops.shift();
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
      if (W.solo) addExtras(W, m, px, py, x, a.by);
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
      // Fully reeled in without enough speed to swing up? Drop off, or it would dangle there forever.
      if (W.rope.len <= MIN_LEN && p.vx > 0 && p.x > a.x) return false;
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
        if (p.vx > 0 && p.vy < 0) burst(W, p.x, p.y, Math.round(Math.hypot(p.vx, p.vy) / 60), 'player', 150, 0.4, 2);
        sfx(W, 'release', Math.hypot(p.vx, p.vy));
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
          if (W.solo && W.combo % 4 === 3) {
            W.arcs++;
            W.bonus += ARC_POINTS;
            pop(W, g.x, g.y - 22, `FULL ARC +${ARC_POINTS}`, '#b8ffd6');
          }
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
      if (W.solo) stepExtras(W, dt);
      if (!W.demo && meters(W.maxX) >= W.nextMilestone) {
        if (!W.banner) W.banner = { text: W.nextMilestone + ' m', t: 1.6, dur: 1.6 };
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

  const score = (W) => meters(W.maxX) + W.gemCount * GEM_POINTS + W.bonus;

  root.TetherSim = {
    WORLD_H, FLOOR_Y, GRAV, REEL, MIN_LEN, RANGE, MAX_SPEED, STEP, START_X, GEM_POINTS,
    ZONES, VENT_TOP, VENT_HALF, RING_R,
    mulberry32, clamp, lerp, meters, score, randomSeed,
    newWorld, step, findTarget, botWantsHold,
  };
})(typeof self !== 'undefined' ? self : globalThis);
