// Tetherlight drawing: everything on the canvas is drawn here, in code (no image files).
// Shared by the game (js/game.js) and the AI lab (js/ai/lab.js).
'use strict';

window.TetherDraw = function (canvas) {
  const { WORLD_H, FLOOR_Y, clamp, findTarget } = window.TetherSim;
  const ctx = canvas.getContext('2d');
  const rand = (a, b) => a + (b - a) * Math.random(); // only for looks (shake, jitter)

  const COL = {
    player: '170,240,255',
    anchor: '255,200,90',
    moving: '90,240,255',
    fragile: '255,110,170',
    gem: '120,255,180',
    mine: '255,70,90',
    lava: '255,100,60',
  };

  // ---------------------------------------------------------------- canvas sizing
  let dpr = 1, scale = 1, viewW = 760, viewH = 540, defTop = 0, cssW = 0, cssH = 0;
  let skyGrad = null, vignette = null;
  // The camera size in world units. Worlds keep a reference to it, so the course is built ahead of
  // whatever this screen shows.
  const view = { w: viewW, top: defTop };

  // Fits the canvas to the given CSS size (the whole window by default).
  function resize(w = window.innerWidth, h = window.innerHeight) {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    cssW = w;
    cssH = h;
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
    view.w = viewW;
    view.top = defTop;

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
    const r = window.TetherSim.mulberry32(7);
    for (let i = 0; i < 140; i++) STARS.push({ x: r() * 2400, y: r() * 900 - 400, s: r() * 1.4 + 0.4, p: r() * 6.28 });
  }

  // ---------------------------------------------------------------- rendering
  function hill(x, f, amp, seed) {
    return Math.sin(x * f + seed) * amp + Math.sin(x * f * 2.3 + seed * 2) * amp * 0.45 + Math.sin(x * f * 5.1 + seed * 3) * amp * 0.18;
  }

  function drawLayer(W, par, baseWorldY, amp, f, seed, color) {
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

  function drawBackground(W) {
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

    drawLayer(W, 0.12, 380, 55, 0.004, 1.3, '#2a1650');
    drawLayer(W, 0.3, 420, 45, 0.007, 4.1, '#200f3f');
    drawLayer(W, 0.55, 455, 30, 0.012, 2.2, '#170a2e');
  }

  function drawLava(W) {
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

  function inView(W, x, m = 60) { return x > W.camX - m && x < W.camX + viewW + m; }

  function drawWorld(W, opts) {
    const p = W.p;
    const target = !W.rope && !W.dead ? findTarget(W) : null;

    // moving-lantern tracks
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(90,240,255,0.18)';
    ctx.setLineDash([3, 6]);
    for (const a of W.anchors) {
      if (a.type !== 'moving' || a.broken || !inView(W, a.x)) continue;
      ctx.beginPath(); ctx.moveTo(a.x, a.by - a.amp); ctx.lineTo(a.x, a.by + a.amp); ctx.stroke();
    }
    ctx.setLineDash([]);

    // glows (additive)
    ctx.globalCompositeOperation = 'lighter';
    for (const a of W.anchors) {
      if (a.broken || !inView(W, a.x)) continue;
      const k = a.type === 'normal' ? 'anchor' : a.type;
      glow(GLOW[k], a.x, a.y, 34 + a.pulse * 20 + Math.sin(W.t * 3 + a.ph) * 3, 0.55);
    }
    for (const g of W.gems) if (!g.taken && inView(W, g.x)) glow(GLOW.gem, g.x, g.y, 22, 0.45);
    for (const m of W.mines) if (inView(W, m.x)) glow(GLOW.mine, m.x, m.y, 36 + Math.sin(W.t * 6 + m.ph) * 4, 0.45);
    ctx.globalCompositeOperation = 'source-over';

    // lanterns
    for (const a of W.anchors) {
      if (a.broken || !inView(W, a.x)) continue;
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
    if (target && opts.showTarget) {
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
      if (g.taken || !inView(W, g.x)) continue;
      const w = Math.abs(Math.cos(W.t * 3 + g.ph)) * 6 + 1.5;
      const y = g.y + Math.sin(W.t * 2 + g.ph) * 2.5;
      ctx.fillStyle = '#b8ffd6';
      ctx.beginPath(); ctx.moveTo(g.x, y - 8); ctx.lineTo(g.x + w, y); ctx.lineTo(g.x, y + 8); ctx.lineTo(g.x - w, y); ctx.closePath(); ctx.fill();
    }

    // mines
    for (const m of W.mines) {
      if (!inView(W, m.x)) continue;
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

    // extra things that live in the world (the AI's other sparks, a race ghost)
    if (opts.extra) opts.extra(ctx);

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
    if (opts.hints && !W.dead) {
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

  // Draw one frame of world W.
  // opts.showTarget: ring the lantern a press would grab. opts.hints: first-run help text.
  // opts.extra(ctx): draw more things in world space, under the player.
  function render(W, realDt, opts = {}) {
    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    drawBackground(W);

    let sx = 0, sy = 0;
    if (W.shake > 0) { sx = rand(-W.shake, W.shake); sy = rand(-W.shake, W.shake); W.shake = Math.max(0, W.shake - realDt * 40); }
    ctx.save();
    ctx.translate(-W.camX + sx, -W.camY + sy);
    drawWorld(W, opts);
    drawLava(W);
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

  // A see-through spark with its rope: the AI's population, or the ghost you race against.
  function drawGhost(p, rope, alpha = 0.5, rgb = '170,240,255') {
    if (rope) {
      ctx.lineCap = 'round';
      ctx.strokeStyle = `rgba(${rgb},${alpha * 0.55})`;
      ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(rope.a.x, rope.a.y); ctx.stroke();
    }
    ctx.globalCompositeOperation = 'lighter';
    glow(GLOW.player, p.x, p.y, 22, alpha * 0.7);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = alpha;
    ctx.fillStyle = `rgb(${rgb})`;
    ctx.beginPath(); ctx.arc(p.x, p.y, 5, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1;
  }

  return {
    ctx, view, GLOW, glow, resize, render, drawGhost,
    get scale() { return scale; }, get viewW() { return viewW; }, get viewH() { return viewH; },
  };
};
