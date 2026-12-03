# I miss you, Ildiko

A single page: a slowly turning bouquet of flowers made entirely of spinning numbers, and a flip-card countdown to **13 December 2026** whose digits are built from the same numbers.

Plain HTML, CSS and JavaScript. No framework, no build step, no dependencies, no network requests beyond the files in this folder.

## Files

| File | What it is |
| --- | --- |
| `index.html` | The page: title, the stage for the bouquet, the countdown. |
| `styles.css` | Layout, typography, the flip-card bodies and the flip animation. |
| `main.js` | The number-particle bouquet, the particle digits on the cards, and the countdown clock. |
| `fonts/` | Cormorant Garamond (self-hosted, SIL Open Font License, see `fonts/OFL.txt`). |

## Run it locally

Any static file server works. From this folder:

```bash
python3 -m http.server 4713
```

Then open <http://localhost:4713>. (Opening `index.html` straight from disk also works.)

## Deploy to Vercel

There is nothing to configure: `index.html` sits at the root of the folder.

- **From the dashboard:** import the repository, leave the framework preset on "Other", leave the build command and output directory empty, deploy.
- **From the CLI:** run `vercel` in this folder, then `vercel --prod`.

## Changing the date

At the top of `main.js`:

```js
const TARGET = new Date(2026, 11, 13, 0, 0, 0); // months are 0-based, 11 = December
```

`TARGET` is midnight at the start of 13 December **in the viewer's own time zone**. The visible wording of the date lives in `index.html` (the line above the cards) and in two strings in `main.js`.

## How it works

### One sprite sheet of numbers

At start-up `main.js` draws the digits 0 to 9 once in every colour of the palette (nine colour ramps, seven shades each) onto an off-screen canvas, each with a soft glow. Every particle on the page, in the bouquet and on the cards alike, is one cell of that sheet stamped with `drawImage`. That shared sheet is what makes the two halves of the page look like one thing.

Each number spins about its own upright axis, like a two-sided sign: its width swings through the cosine of its spin angle, on top of a slight lean and sway.

### The bouquet

The bouquet is roughly 4,000 particles, each with a fixed "home" position in 3D:

- **Fourteen flowers** in three tiers (one on top, a ring of five, a ring of eight), each generated in its own local frame and then aimed outward and upward. Five shapes: roses (overlapping petal arcs, tall in the middle), peonies (a ruffled dome on a sunflower spiral), daisies (thirteen petals around a golden eye), tulips (a closed three-petal cup) and hydrangea-like clusters.
- **Stems** curving from each flower down to a common tie point and on into the handle, **leaves**, a cone of **wrapping paper**, a **ribbon** with a figure-eight bow, sprigs of small white numbers, and a few loose numbers drifting down around it all.

Every frame, each home position is rotated about the vertical axis (that is the bouquet turning), tilted toward the viewer, and projected with perspective onto a full-window `<canvas>`. Particles are sorted back to front, and those on the far side fade into the dark so the near side reads clearly. On load the stems grow upward, then each flower blooms outward from its centre; afterwards the flowers breathe very slightly. Dragging sideways on the bouquet spins it by hand.

Phones get fewer, larger numbers (about 2,800). If the frame rate drops below roughly 25 fps, the script sheds a share of the particles.

### The flip countdown

Each card is the classic split-flap arrangement of four layers: the top and bottom halves, plus two flaps that only appear during a flip. Every layer holds its own small `<canvas>`.

- **The digits:** each numeral 0 to 9 is defined as a stroke centre-line (an SVG path). The script walks along that path and places two staggered rows of particles either side of it. So the big "7" is drawn with small spinning 7s, the big "2" with small 2s, lit cream at the top and rose at the foot. They keep spinning while they sit on the card.
- **The flip:** when a digit changes, the top half immediately shows the new digit behind a flap that still shows the old top. That flap falls forward (CSS `rotateX` from 0 to -90 degrees), then a second flap carrying the new bottom half swings down over the old bottom (90 to 0 degrees). Both flaps darken as they turn. The particle canvases keep animating on the flaps mid-flip.
- **The clock:** each animation frame compares the whole seconds left until `TARGET` with the last value shown; when it changes, days, hours, minutes and seconds are split out and only the cards whose digit changed are flipped.

When the countdown reaches zero the cards rest on zeros and the line above them changes to say the day has come.

### The bee

After the bouquet blooms, a small bee floats upright over the stage and occasionally whispers **click me**. Tap it to morph the bouquet into a ring (title becomes **see you soon**); tap again to bring the bouquet and the original title back. Hold and fling to throw it — it bounces around, then floats home again.

Click the name **Ildiko** for a yes/no prompt. Saying yes bursts the name into bees that fly back and reform the letters. Scroll further down for a large **click me** button that summons a one-time boss bee with a health bar — tap it down and it explodes into bees (it will not come back until you refresh).

### Accessibility and motion

The countdown is mirrored in a visually hidden line of text for screen readers. With "reduce motion" switched on in the operating system, the bouquet turns very slowly, the numbers barely spin, the cards change without the flip, and the ring morph is instantaneous.
