// Tetherlight goals: small targets that carry over between runs. Each one unlocks a spark colour.
'use strict';

window.TetherGoals = [
  // value(run, save): progress towards `need`. run: { dist, gems, close, arcs, rings, mode, beatAi }.
  // solo: can't be done in Race the AI, which has none of the solo extras.
  { id: 'd150', text: 'Reach 150 m', need: 150, value: (r) => r.dist, skin: 'Ember', rgb: ['255,150,80'] },
  { id: 'arc2', solo: true, text: 'Collect 2 full arcs of sparks in one run', need: 2, value: (r) => r.arcs, skin: 'Mint', rgb: ['120,255,180'] },
  { id: 'close3', solo: true, text: 'Get 3 close calls with mines in one run', need: 3, value: (r) => r.close, skin: 'Rose', rgb: ['255,110,170'] },
  { id: 'd500', text: 'Reach 500 m', need: 500, value: (r) => r.dist, skin: 'Gold', rgb: ['255,215,90'] },
  { id: 'ring4', solo: true, text: 'Fly through 4 boost rings in one run', need: 4, value: (r) => r.rings, skin: 'Violet', rgb: ['180,130,255'] },
  { id: 'daily3', text: 'Play the daily course on 3 days', need: 3, value: (r, s) => s.days, skin: 'Dawn', rgb: ['255,150,80', '255,110,170'] },
  { id: 'd1000', text: 'Reach 1000 m', need: 1000, value: (r) => r.dist, skin: 'Comet', rgb: ['255,255,255', '120,200,255'] },
  { id: 'ai', text: 'Beat the AI in a race', need: 1, value: (r) => (r.beatAi ? 1 : 0), skin: 'Prism', rgb: ['255,110,110', '255,215,90', '120,255,150', '100,200,255', '200,130,255'] },
];
