# DR Memoriser

Two trainers, picked at the top left.

**Custom**: keep any number of named alg sets (Set picker, New set, rename or delete in Edit algs) and train one at a time, one alg per line (`// name` after an alg names it). Order: shuffle (each once, then
reshuffle), in order, random, or spaced review. The scramble is a random *finish state*, the alg undone, then optional
*after* moves, both written in Batch Solver / vct notation: plain moves as written, `<a, b, c>` any combination of those
sequences, `[a, b]` one of them. Example for OLL with a random PLL afterwards:
`<U, R U R' U' R' F R2 U' R' U' R U R' F', R U' R U R U R U' R' U' R2>`. With swipe controls on, reaching any finish
state stops the timer.

**DR**: drill every domino reduction case with an optimal length up to 6 moves. Spaced review or one-pass recap, a draggable 3D cube
(cubing.js), and progress kept in an on-device SQLite database (SQLite WASM, OPFS). Works offline and installs to a phone's
home screen.

Static site, no build step. Serve the folder with any static server, or use GitHub Pages.

- `data/cases.json`: 2,926 cases (class, optimal length, one optimal solution each).
- `lib/`: vendored cubing.js bundle, SQLite WASM, and the cube model used to list all optimal solutions for a scramble.
- `lib/cube3.js`: 3x3 sticker model for custom sets (face, wide, slice, rotation moves; finish-state specs).
- Turn speed (settings): 5, 10 (default), 20 TPS, instant, or a custom TPS. Applies to your turns and to played solutions.
- Swipe to turn: flick across a face near an edge for a face turn, along the line between two layers for a wide turn,
  through the middle for a slice. The other direction is the prime. Drag from outside the cube to turn the view.
- Back up your progress from the settings drawer before deleting the app or clearing site data.
