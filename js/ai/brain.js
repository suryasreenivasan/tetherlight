// Tetherlight AI, part 1: what the AI sees, and its brain (a tiny neural network).
// Loaded by the AI lab page, the training Web Worker and the game (to race against).
'use strict';

(function (root) {
  const Sim = root.TetherSim;
  const { FLOOR_Y, RANGE, MIN_LEN, STEP, START_X } = Sim;

  // ---------------------------------------------------------------- senses
  // No pixels: the AI gets 14 numbers about the game, each roughly between -1 and 1.
  // "The lantern" is the one it hangs from, or else the one a press would grab right now.
  const SENSES = [
    'on a rope?', 'speed →', 'speed ↓', 'depth (lava = 1)',
    'lantern →', 'lantern ↓', 'lantern in reach?', 'rope length',
    'lantern is pink?', 'pink crack timer',
    'next lantern →', 'next lantern ↓', 'nearest mine →', 'nearest mine ↓',
  ];
  const N_IN = SENSES.length;

  function sense(W, x) {
    const p = W.p, rope = W.rope;
    const a = rope ? rope.a : Sim.findTarget(W);
    x[0] = rope ? 1 : -1;
    x[1] = p.vx / 600;
    x[2] = p.vy / 600;
    x[3] = (p.y - 250) / (FLOOR_Y - 250);
    if (a) {
      const dx = a.x - p.x, dy = a.y - p.y;
      x[4] = dx / RANGE;
      x[5] = dy / RANGE;
      x[6] = 1;
      x[7] = (rope ? rope.len : Math.max(MIN_LEN, Math.hypot(dx, dy))) / RANGE;
      x[8] = a.type === 'fragile' ? 1 : 0;
      x[9] = a.crack > 0 ? 1 - a.crack / 0.85 : 0;
    } else {
      x[4] = 0; x[5] = 0; x[6] = -1; x[7] = 0; x[8] = 0; x[9] = 0;
    }
    // The next lantern along the course: where a good fling should take you.
    const fromX = (a ? a.x : p.x) + 20;
    let b = null;
    for (const c of W.anchors) if (!c.broken && c.x > fromX) { b = c; break; } // anchors are sorted by x
    if (b) { x[10] = (b.x - p.x) / RANGE; x[11] = (b.y - p.y) / RANGE; } else { x[10] = 2; x[11] = 0; }
    // The closest mine around you.
    let m = null, md = 400;
    for (const q of W.mines) {
      const dx = q.x - p.x;
      if (dx < -60 || dx > 400) continue;
      const d = Math.hypot(dx, q.y - p.y);
      if (d < md) { md = d; m = q; }
    }
    if (m) { x[12] = (m.x - p.x) / RANGE; x[13] = (m.y - p.y) / RANGE; } else { x[12] = 1.5; x[13] = 0; }
    return x;
  }

  // ---------------------------------------------------------------- brain
  // 14 senses -> HIDDEN neurons -> 1 output. Output > 0 means "hold the button".
  // A genome is all the weights in one Float32Array, stored neuron by neuron:
  // [14 input weights, bias, output weight] for each hidden neuron, then the output bias.
  const HIDDEN = 12;
  const BLOCK = N_IN + 2;
  const SIZE = HIDDEN * BLOCK + 1;

  // Each neuron squashes its sum into -1..1 with softsign, s / (1 + |s|): the same S shape as tanh,
  // but about 7x cheaper, which matters when brains play millions of steps.
  function think(g, x, h) {
    let out = g[SIZE - 1];
    for (let j = 0, o = 0; j < HIDDEN; j++, o += BLOCK) {
      let s = g[o + N_IN];
      for (let i = 0; i < N_IN; i++) s += g[o + i] * x[i];
      const v = s / (1 + Math.abs(s));
      if (h) h[j] = v;
      out += g[o + N_IN + 1] * v;
    }
    return out;
  }

  // A wantHold(W) function for Sim.step. Like a person at 60 fps, the AI looks and decides every
  // other physics step (the physics runs at 120 Hz). Pass `peek` to see its senses and neurons.
  function controller(g, peek) {
    const x = peek ? peek.x : new Float64Array(N_IN);
    const h = peek ? peek.h : null;
    let tick = 0, hold = false;
    return (W) => {
      if ((tick++ & 1) === 0) {
        sense(W, x);
        const out = think(g, x, h);
        hold = out > 0;
        if (peek) peek.out = out;
      }
      return hold;
    };
  }

  // ---------------------------------------------------------------- one run
  const FINISH_M = 2000; // the finish line: the course is at full difficulty from 1,400 m
  const STUCK_S = 4;     // a run also ends after 4 seconds without getting further

  // The referee, shared by training and the live view so both always agree. Call after every step;
  // returns true once the run is over: a crash, the finish line, or no progress for STUCK_S seconds.
  function referee(W, finishM = FINISH_M) {
    const r = { W, far: W.maxX, still: 0, finishX: START_X + finishM * 10 };
    r.over = () => {
      if (W.maxX > r.far) { r.far = W.maxX; r.still = 0; } else if ((r.still += STEP) > STUCK_S) { W.cause = 'stuck'; return true; }
      if (W.maxX >= r.finishX) { W.cause = 'finish'; return true; }
      return W.dead;
    };
    return r;
  }
  const result = (W) => ({ score: Sim.score(W), dist: Sim.meters(W.maxX), gems: W.gemCount, time: W.t, cause: W.cause });

  // Run one course headless with any controller. The score is the game's own score.
  function run(wantHold, seed, finishM = FINISH_M) {
    const W = Sim.newWorld({ seed, demo: true, fx: false });
    const ref = referee(W, finishM);
    do Sim.step(W, STEP, wantHold); while (!ref.over());
    return result(W);
  }
  const play = (g, seed, finishM) => run(controller(g), seed, finishM);
  const playBot = (seed, finishM) => run(Sim.botWantsHold, seed, finishM); // the hand-written autopilot

  root.TetherBrain = { SENSES, N_IN, HIDDEN, BLOCK, SIZE, FINISH_M, STUCK_S, sense, think, controller, referee, result, run, play, playBot };
})(typeof self !== 'undefined' ? self : globalThis);
