// Tetherlight AI, part 2: evolving brains with a genetic algorithm (neuroevolution).
// Every generation, each brain plays the same few courses. The best ones become parents: their
// children mix the parents' neurons (crossover) and get small random tweaks (mutation).
// Runs inside the training Web Worker (js/ai/worker.js).
'use strict';

(function (root) {
  const Sim = root.TetherSim;
  const Brain = root.TetherBrain;
  const { SIZE, BLOCK, HIDDEN } = Brain;

  // 20 courses the AI never trains on. A brain's "test score" is its average here, and the hand-written
  // autopilot plays the same courses, so the two can be compared fairly.
  const TEST_SEEDS = Array.from({ length: 20 }, (_, i) => 7001 + i * 7919);

  const DEFAULTS = {
    population: 100, // brains per generation
    courses: 3,      // courses each brain plays per generation (a new set every generation)
    elite: 4,        // the best few are copied unchanged into the next generation
    crossover: 0.7,  // chance a child has two parents
    rate: 0.08,      // chance each weight gets nudged
    size: 0.35,      // how big a nudge is
    finish: TetherBrain.FINISH_M, // where training runs stop
  };

  function gauss(rng) {
    let u = 0;
    while (u === 0) u = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
  }

  function randomGenome(rng) {
    const g = new Float32Array(SIZE);
    for (let i = 0; i < SIZE; i++) g[i] = gauss(rng) * 0.8;
    return g;
  }

  // The child takes each hidden neuron whole (its weights in and out) from one parent or the other.
  function crossover(a, b, rng) {
    const c = new Float32Array(SIZE);
    for (let j = 0; j < HIDDEN; j++) {
      const src = rng() < 0.5 ? a : b;
      for (let i = j * BLOCK; i < (j + 1) * BLOCK; i++) c[i] = src[i];
    }
    c[SIZE - 1] = rng() < 0.5 ? a[SIZE - 1] : b[SIZE - 1];
    return c;
  }

  function mutate(g, rng, rate, size) {
    for (let i = 0; i < SIZE; i++) {
      if (rng() < rate) g[i] += gauss(rng) * size;
      else if (rng() < rate * 0.05) g[i] = gauss(rng); // now and then, a fresh random weight
    }
    return g;
  }

  // Pick a parent: the fittest of 3 random brains.
  function tournament(fit, rng) {
    let best = Math.floor(rng() * fit.length);
    for (let k = 0; k < 2; k++) {
      const i = Math.floor(rng() * fit.length);
      if (fit[i] > fit[best]) best = i;
    }
    return best;
  }

  function testBrain(g) {
    const runs = TEST_SEEDS.map((s) => Brain.play(g, s));
    return summarize(runs);
  }
  function summarize(runs) {
    const mean = (k) => runs.reduce((t, r) => t + r[k], 0) / runs.length;
    return { score: mean('score'), dist: mean('dist'), cleared: runs.filter((r) => r.cause === 'finish').length, of: runs.length };
  }

  class Trainer {
    constructor(opts = {}) {
      this.opts = { ...DEFAULTS, ...opts };
      this.seed = opts.seed >>> 0 || Sim.randomSeed();
      this.rng = Sim.mulberry32(this.seed);
      this.gen = 0;
      this.pop = Array.from({ length: this.opts.population }, () => randomGenome(this.rng));
      this.champion = null; // best brain so far, judged on the test courses: { genome, gen, test }
      this.bestRun = null;  // best single run in training: { genome, seed, gen, score, dist, ... }
    }

    // Continue from a saved brain: it joins the population along with mutated copies of it.
    adopt(genome) {
      const g = Float32Array.from(genome);
      this.pop = this.pop.map((_, i) => (i === 0 ? g.slice() : i < this.pop.length / 2 ? mutate(g.slice(), this.rng, this.opts.rate, this.opts.size) : this.pop[i]));
    }

    // Play one generation, keep score, then breed the next one. Returns a report for the page.
    generation() {
      const t0 = Date.now();
      const { courses, elite, crossover: pCross, rate, size } = this.opts;
      const rng = this.rng;
      const pop = this.pop;
      const n = pop.length;
      const gen = ++this.gen;
      const seeds = Array.from({ length: courses }, () => (rng() * 2 ** 32) >>> 0);

      const fit = new Float64Array(n);
      const dist = new Float64Array(n);
      const first = new Array(n); // each brain's run on the first course, which the page replays live
      let finishedAll = 0;
      for (let i = 0; i < n; i++) {
        let s = 0, d = 0, fin = 0;
        for (let k = 0; k < courses; k++) {
          const r = Brain.play(pop[i], seeds[k], this.opts.finish);
          s += r.score; d += r.dist;
          if (r.cause === 'finish') fin++;
          if (k === 0) first[i] = r;
          if (!this.bestRun || r.score > this.bestRun.score) this.bestRun = { genome: pop[i].slice(), seed: seeds[k], gen, ...r, changed: gen };
        }
        fit[i] = s / courses;
        dist[i] = d / courses;
        if (fin === courses) finishedAll++;
      }

      const order = Array.from(fit.keys()).sort((a, b) => fit[b] - fit[a]);
      const top = order[0];

      // Is this generation's best brain the best so far? Ask the test courses.
      const test = testBrain(pop[top]);
      let newChampion = false;
      if (!this.champion || test.score > this.champion.test.score) {
        this.champion = { genome: pop[top].slice(), gen, test };
        newChampion = true;
      }

      const report = {
        gen, seeds,
        genomes: pop.map((g) => g.slice()), // as they played (before breeding)
        first,
        best: { index: top, fitness: fit[top], dist: dist[top], test },
        mean: { fitness: fit.reduce((a, b) => a + b, 0) / n, dist: dist.reduce((a, b) => a + b, 0) / n },
        finishedAll,
        champion: this.champion, newChampion,
        bestRun: this.bestRun,
        ms: 0,
      };

      // Breed the next generation.
      const next = order.slice(0, elite).map((i) => pop[i].slice());
      while (next.length < n) {
        const a = pop[tournament(fit, rng)];
        const child = rng() < pCross ? crossover(a, pop[tournament(fit, rng)], rng) : a.slice();
        next.push(mutate(child, rng, rate, size));
      }
      this.pop = next;
      report.ms = Date.now() - t0;
      return report;
    }
  }

  root.TetherEvolution = { DEFAULTS, TEST_SEEDS, Trainer, randomGenome, crossover, mutate, testBrain, summarize, gauss };
})(typeof self !== 'undefined' ? self : globalThis);
