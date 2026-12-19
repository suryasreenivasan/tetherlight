# Tetherlight

**Hold to latch. Let go to fly.** A one-button swing game for the browser. You play a little spark crossing an endless night sky over a lava sea. Hold to shoot a rope of light at the nearest lantern, swing, and let go at the right moment to fling yourself forward. How far can you get?

[![Watch the 24-second explainer: I built a game, then trained an AI to beat it](assets/explainer.jpg)](assets/explainer.mp4)

▶ **[Watch the 24-second explainer](assets/explainer.mp4):** I built a game, then trained an AI to beat it.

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

## AI mode: I built a game, then taught an AI to beat it

![The AI lab: 100 brains learning to play, with the fitness chart climbing](assets/ai-lab.gif)

**▶ Watch it learn:** https://suryasreenivasan.github.io/tetherlight/ai.html

The **AI lab** (`ai.html`) trains an AI to play Tetherlight live in your browser. You don't need a server, a GPU or any libraries.

- **The brain** is a tiny neural network with 14 inputs, 12 hidden neurons and 1 output (193 weights). It doesn't see pixels. It gets 14 numbers about the game: its speed, its height above the lava, whether it's on a rope, where the next lantern is, how close the nearest mine is, and so on. The output is the game's one button: hold or let go.
- **It learns by neuroevolution**, not backprop. Each generation, 100 brains play the same 3 random courses, and each brain's fitness is its game score. The best 4 survive unchanged. The rest of the next generation are children of good parents, mixed neuron by neuron and slightly mutated. Training runs in a Web Worker, so the page stays smooth, and a generation takes about 1 to 3 seconds.
- **A run counts as cleared at 2 km.** The game itself never ends, so 2 km is the AI's "level". The course is at full difficulty from about 1.4 km on.
- **It's tested fairly.** Every generation, the best brain plays 20 test courses it never trains on. The chart shows those numbers next to my hand-written autopilot.
- The game runs **headless**. The physics (`js/sim.js`) has no DOM, so the worker can play thousands of games without drawing them. The simulation is deterministic: a seed always rebuilds the same course, so the lab can replay any brain's run exactly.

**How far does it get?** Honest numbers on 500 brand-new courses:

| Player | Clears 2 km | Average distance |
| --- | --- | --- |
| Pre-trained AI brain (generation 38) | **416 / 500 (83%)** | 1,900 m |
| My hand-written autopilot | 25 / 500 (5%) | 931 m |

A fresh run usually passes the autopilot within about 10 generations and gets to around 1,800 to 1,900 m on the test courses after 40 to 60 generations. When it does crash, it's almost always a low moving mine. Results vary from run to run because evolution is random.

In the lab you can:
- watch each generation play, with all 100 brains drawn together and a camera that follows the leader
- watch the chart climb
- replay the best run so far
- see a live view of the leader's brain (inputs, hidden neurons and connection weights)
- save the best brain to `localStorage`, load it later, or load the pre-trained one

**Race the AI's ghost:** press **Race the AI** on the title screen (or **Race it** in the lab). The AI plays the same course as you as a see-through amber ghost. When you crash, it finishes its run, and the game over screen tells you who went further.

## Run it locally

Any static file server works. From this folder:

```bash
python -m http.server 8000
```

Then open http://localhost:8000 (the AI lab is http://localhost:8000/ai.html). Opening `index.html` straight from disk mostly works too, but some browsers block `localStorage` on `file://` pages, and the AI lab needs a server to train (on `file://` it can only show the pre-trained brain).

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
ai.html         the AI lab page (ai.css styles it)
js/ai/brain.js      the AI's senses and neural network, plus the referee that ends a run
js/ai/evolution.js  the genetic algorithm (selection, crossover, mutation, test courses)
js/ai/worker.js     runs training in a Web Worker
js/ai/lab.js        the lab page: live view, chart, replay, save/load
js/ai/champion.js   the pre-trained brain (193 numbers)
assets/         icon, social preview images, README GIFs
```

## License

[MIT](LICENSE). Everything here (name, art, sounds, code) is original.
