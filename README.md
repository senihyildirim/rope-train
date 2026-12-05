# Rope Train!

A small HTML5 puzzle demo. Coloured trains, loose wagons and tunnels stand on
a grid. Drag a locomotive across the empty cells and its wagons follow the way
it went. Drive onto a loose wagon of the train's own colour and it hooks on
behind, so the train gets longer and harder to turn. A train that has all its
wagons may drive into the tunnel of its colour. Crates, other trains and
wagons of other colours are in the way; dragging back over the train backs it
up the way it came. Get every train into its tunnel before the clock runs out.

**Play:** https://senihyildirim.github.io/rope-train/

Three levels: Easy, Medium and Hard, 60 seconds each. The clock starts with the
first drag.

## Run locally

The game is plain static files with no build step. ES modules do not load from
`file://`, so start the small local server:

```
python serve.py
```

Then open http://localhost:8770.

## Handy URLs

- `?level=1` … `?level=3` starts a level directly.
- `?sim=1` shows how the tuning bot does on each level.

## Tuning levels

Levels are generated from a seed (`src/generator.js`, specs in
`src/levels.js`). The generator lays the trains out last-to-leave first and
gives each one a route home that works while the later trains still stand
where they start, so every level has a solution; `knot` decides how often a
wagon or a train is put in the way of another train, and `open` how many
trains may be able to go home before any other has moved. To look for other
seeds:

```
node tools/tune.mjs hard 50
```

It prints, per seed, how many cells the built-in solution drives, how many
trains can go home first, and how often a bot wins that drives any train the
shortest way to its nearest wagon without planning. A third argument overrides
the spec, and `show` draws each board:

```
node tools/tune.mjs hard 20 '{"crates":7}' show
```

## Credits

- [three.js](https://threejs.org) (MIT), vendored in `vendor/three`.
- [Fredoka](https://fonts.google.com/specimen/Fredoka) font (OFL), vendored in `vendor/fonts`.

All models and textures are generated in code (`src/models.js`) and all
sounds are synthesized with WebAudio (`src/audio.js`).
