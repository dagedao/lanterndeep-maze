# Lanterndeep — The Cartographer's Maze

[![make.fun bounty](https://make.fun/badge/best-maze-game-20261212-1200.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=lanterndeep-maze&ref=hbm07qwe)
[![rank](https://make.fun/badge/best-maze-game-20261212-1200/dagedao/lanterndeep-maze/rank.svg)](https://make.fun/bounty/best-maze-game-20261212-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=lanterndeep-maze&ref=hbm07qwe)
[![reward](https://make.fun/badge/best-maze-game-20261212-1200/dagedao/lanterndeep-maze/reward.svg)](https://make.fun/bounty/best-maze-game-20261212-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=lanterndeep-maze&ref=hbm07qwe)

Ten procedural depths sleep beneath a drowned city, and you carry the last
surveyor's lantern down into them. Every depth is a fresh maze: walk its
corridors and your chart **fills in behind you**, cell by cell, on the side
panel. Gather the ember gems, beat par time, and reach the glowing stair
that leads one depth deeper — from the Flooded Archive to the Gilded Heart.

![Lanterndeep mid-run: lantern light, charted map, ember gems and the glowing exit](screenshots/1-play.jpg)

## How to play

- **Arrows / WASD** — walk the corridors (hold to keep walking)
- **Mouse click** — click any charted corridor and pathfind there
- **Touch swipe** — step in the swipe direction
- **H** — a thread of light shows the route to the exit, briefly (−40 points)
- **P** pause · **R** restart depth · **M** mute

Each run is **timed and counted**: the panel tracks time against par, steps
against the shortest route, gems, and score. Clearing a depth awards a base
bonus plus time, step-efficiency, and full-gem-set bonuses, and a 1–3 star
rating. Best times per depth are kept on your device.

## The depths

| Depths | Realm | Maze |
| --- | --- | --- |
| 1–2 | The Flooded Archive | 13×13, 15×15 |
| 3–4 | The Verdigris Vaults | 17×17, 19×19 |
| 5–6 | The Ember Galleries | 21×21, 23×23 |
| 7–8 | The Violet Deep | 25×25, 27×27 |
| 9–10 | The Gilded Heart | 29×29, 31×31 |

Mazes are generated with a recursive backtracker, then braided — dead ends
are knocked through so routes loop and shortcuts reward a good memory. The
exit always sits at the farthest reachable cell from the entrance; gems are
scattered far from the start and spread apart, so a full set means real
exploration. Lighting, stone, and gem colours change with each realm, the
lantern flame flickers, and every sound is synthesised with WebAudio.

## Run it

The game is static files with no build step and no network request:

```sh
npx serve game        # or any static server, then open the page
```

For the make.fun entry program (copies `game/` and `screenshots/` to
`/output` and writes `dossier.json`, then exits):

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

Node.js 22+, standard library only. MIT licensed.
