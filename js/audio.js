// Tetherlight — sound effects synthesized with the Web Audio API (no audio files).
'use strict';

window.Sound = (() => {
  let ac = null;
  let master = null;
  let noiseBuf = null;
  let muted = false;
  const VOLUME = 0.6;

  // Browsers only allow audio after a user gesture, so this is called on the first tap/key.
  function unlock() {
    if (!ac) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      ac = new AC();
      master = ac.createGain();
      master.gain.value = muted ? 0 : VOLUME;
      master.connect(ac.destination);
      noiseBuf = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    if (ac.state === 'suspended') ac.resume();
  }

  function setMuted(m) {
    muted = m;
    if (master) master.gain.setTargetAtTime(m ? 0 : VOLUME, ac.currentTime, 0.02);
  }

  function tone({ f = 440, f2 = 0, dur = 0.1, type = 'sine', vol = 0.2, delay = 0, attack = 0.005 }) {
    if (!ac || muted) return;
    const t = ac.currentTime + delay;
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  function noise({ dur = 0.2, vol = 0.2, type = 'bandpass', f = 1000, f2 = 0, q = 1, delay = 0 }) {
    if (!ac || muted) return;
    const t = ac.currentTime + delay;
    const s = ac.createBufferSource();
    s.buffer = noiseBuf;
    const fl = ac.createBiquadFilter();
    fl.type = type;
    fl.frequency.setValueAtTime(f, t);
    if (f2) fl.frequency.exponentialRampToValueAtTime(f2, t + dur);
    fl.Q.value = q;
    const g = ac.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(fl);
    fl.connect(g);
    g.connect(master);
    s.start(t, Math.random() * 0.8);
    s.stop(t + dur + 0.02);
  }

  return {
    unlock,
    setMuted,
    latch() { tone({ f: 520, f2: 880, dur: 0.09, type: 'triangle', vol: 0.18 }); },
    release(speed = 500) { // faster flings whoosh louder and higher
      const k = Math.min(1, speed / 900);
      noise({ dur: 0.14 + k * 0.14, vol: 0.06 + k * 0.12, f: 500 + k * 400, f2: 1500 + k * 2200, q: 2 });
    },
    miss() { tone({ f: 210, f2: 140, dur: 0.09, type: 'triangle', vol: 0.09 }); },
    close() { tone({ f: 1175, f2: 1760, dur: 0.12, type: 'triangle', vol: 0.13 }); },
    vent() { noise({ dur: 0.5, vol: 0.13, f: 300, f2: 1300, q: 1 }); },
    boost() {
      tone({ f: 330, f2: 1320, dur: 0.28, type: 'triangle', vol: 0.16 });
      noise({ dur: 0.35, vol: 0.12, f: 900, f2: 4000, q: 1.5 });
    },
    gem(combo) {
      const base = 880 * Math.pow(2, Math.min(combo, 12) / 12); // pitch climbs with a spark streak
      tone({ f: base, dur: 0.07, type: 'square', vol: 0.05 });
      tone({ f: base * 1.5, dur: 0.14, type: 'triangle', vol: 0.12, delay: 0.045 });
    },
    crack() {
      noise({ dur: 0.25, vol: 0.25, type: 'highpass', f: 1500 });
      tone({ f: 240, f2: 60, dur: 0.25, type: 'square', vol: 0.08 });
    },
    die() {
      noise({ dur: 0.7, vol: 0.35, type: 'lowpass', f: 2200, f2: 80 });
      tone({ f: 320, f2: 40, dur: 0.6, type: 'sawtooth', vol: 0.12 });
    },
    milestone() {
      [523, 659, 784, 1047].forEach((f, i) => tone({ f, dur: 0.18, type: 'triangle', vol: 0.12, delay: i * 0.07 }));
    },
    best() {
      [784, 988, 1175, 1568].forEach((f, i) => tone({ f, dur: 0.26, type: 'triangle', vol: 0.13, delay: i * 0.09 }));
    },
    click() { tone({ f: 660, dur: 0.05, type: 'triangle', vol: 0.1 }); },
  };
})();
