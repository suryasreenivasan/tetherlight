# Tetherlight

**Hold to latch. Let go to fly.** A one-button swing game for the browser. You play a little spark crossing an endless night sky over a lava sea. Hold to shoot a rope of light at the nearest lantern, swing, and let go at the right moment to fling yourself forward. How far can you get?

![Tetherlight gameplay](assets/gameplay.gif)

**▶ Play it:** https://suryasreenivasan.github.io/tetherlight/ *(live once GitHub Pages is turned on, see below)*

## How to play

| Action | Keyboard | Mouse | Touch |
| --- | --- | --- | --- |
| Latch onto the nearest lantern (hold) | `Space` / `↑` / `W` / `Z` / `X` | hold left button | hold anywhere |
| Let go and fly | release | release | lift your finger |
| Pause | `P` / `Esc` | ⏸ button | ⏸ button |
| Mute | `M` | 🔊 button | 🔊 button |
| Retry after a crash | `Space` / `R` | Retry | Retry |

- **Holding reels the rope in.** A shorter rope spins you faster, so you can pump for speed before you let go.
- Lanterns come in three kinds: **gold** ones stay put, **cyan** ones bob up and down, and **pink** ones crack and break about a second after you grab them.
- Fall in the lava or touch a spiky mine and the run is over.
- **Score** = metres travelled + 5 per ✦ spark. Grab sparks quickly one after another and their chime climbs in pitch.
- Your best score is saved in your browser (`localStorage`). After a run, **Share score** copies a brag message with the link, or opens the share sheet on a phone.

The course is generated as you go and gets harder with distance: lanterns spread further apart, more of them move or crack, mines show up low near the lava at first and later high in the air.

## Features

- Pure HTML5 canvas + vanilla JavaScript. No libraries, no build step, no image or audio files except the icon.
- All art is drawn in code: glowing sprites are pre-rendered radial gradients, with parallax hills, a ringed planet and animated lava.
- Every sound is synthesized live with the Web Audio API (oscillators plus filtered noise), with a mute toggle that is remembered.
- Rope physics: a fixed 120 Hz timestep, with the rope modelled as a one-sided distance constraint (it pulls when taut and goes slack when it doesn't). Reeling in keeps your angular momentum, so you speed up.
- Works with keyboard, mouse and multi-touch. The layout adapts to portrait and landscape phones and respects safe areas.
- Title screen with an **autopilot bot** playing in the background (a simple hand-written policy, a nod to my [Mario RL agent](https://github.com/suryasreenivasan/mario-dqn)). It averages around 850 m.
- Pause (also automatic when you switch tabs), game over screen, new-best celebration and a slow-motion first jump to teach the controls.

## Run it locally

Any static file server works. From this folder:

```bash
python -m http.server 8000
```

Then open http://localhost:8000. Opening `index.html` straight from disk mostly works too, but some browsers block `localStorage` on `file://` pages.

Handy extras:
- `?demo` hides the UI and lets the bot play (that's how the GIF above was recorded).
- In the dev console, `tetherlight.benchmark(300)` runs the bot headless for 300 simulated seconds and lists how far each run got. It's useful for checking that the generated course stays beatable after changing the difficulty.

## Deploy to GitHub Pages

1. Create a new **public** repository on GitHub named `tetherlight` (no README, since this repo already has one).
2. Push this folder:
   ```bash
   git remote add origin https://github.com/suryasreenivasan/tetherlight.git
   git push -u origin main
   ```
3. On GitHub open **Settings → Pages**. Under *Build and deployment* choose **Deploy from a branch**, pick `main` and `/ (root)`, then **Save**.
4. After a minute the game is live at `https://suryasreenivasan.github.io/tetherlight/`.

If you pick a different repo name, update the `og:image` URL in `index.html` so link previews show the right image.

## Project layout

```
index.html      page, overlays (title / pause / game over), HUD
style.css       UI styling, responsive tweaks
js/sim.js       the world: course generation and rope physics (no DOM, also runs headless)
js/draw.js      all the drawing: sky, lanterns, lava, glow sprites
js/game.js      game loop, input, UI flow
js/audio.js     Web Audio sound effects
assets/         icon, social preview image, README GIF
```

## License

[MIT](LICENSE). Everything here (name, art, sounds, code) is original.
