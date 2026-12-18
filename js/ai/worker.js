// Tetherlight AI training, in a Web Worker so the page stays smooth while brains evolve.
// The page sends: reset (start over), run / pause, adopt (continue from a saved brain).
// The worker sends: baseline (how the hand-written autopilot does), then one report per generation.
'use strict';

importScripts('../sim.js', 'brain.js', 'evolution.js');

const { Trainer, TEST_SEEDS, summarize, testBrain } = self.TetherEvolution;
const Brain = self.TetherBrain;

let trainer = null;
let running = false;
let ticking = false;
let run = 0; // which "start over" this training belongs to

onmessage = (e) => {
  const m = e.data;
  if (m.type === 'reset') {
    trainer = new Trainer(m.opts || {});
    run = m.run || 0;
    if (!self.baseline) {
      self.baseline = summarize(TEST_SEEDS.map((s) => Brain.playBot(s)));
      postMessage({ type: 'baseline', bot: self.baseline });
    }
  } else if (m.type === 'adopt') {
    // A saved or pre-trained brain joins the population and becomes the one to beat.
    const genome = Float32Array.from(m.genome);
    trainer.adopt(genome);
    trainer.champion = { genome, gen: trainer.gen, test: testBrain(genome) };
    postMessage({ type: 'adopted', test: trainer.champion.test, gen: trainer.gen });
  } else if (m.type === 'run') {
    running = true;
    if (!ticking) { ticking = true; setTimeout(tick, 0); }
  } else if (m.type === 'pause') {
    running = false;
  }
};

// One generation at a time, yielding in between so messages (like pause) get through.
function tick() {
  if (!running || !trainer) { ticking = false; return; }
  const r = trainer.generation();
  // Send all genomes in one buffer (transferred, not copied).
  const n = r.genomes.length;
  const flat = new Float32Array(n * Brain.SIZE);
  r.genomes.forEach((g, i) => flat.set(g, i * Brain.SIZE));
  postMessage({
    type: 'gen', run,
    gen: r.gen, seeds: r.seeds, n, genomes: flat, first: r.first,
    best: r.best, mean: r.mean, finishedAll: r.finishedAll, ms: r.ms,
    champion: r.newChampion ? { genome: r.champion.genome, gen: r.champion.gen, test: r.champion.test } : null,
    bestRun: r.bestRun.changed === r.gen ? r.bestRun : null,
  }, [flat.buffer]);
  setTimeout(tick, 0);
}
