# Credits & Asset Licences — Ashline

All shipped external audio assets were verified on their official OpenGameArt source pages as **CC0 1.0 Universal (Public Domain Dedication)** prior to download and transcoding. All 2D sprite art and procedural micro-SFX are original works created for **Ashline** (MIT).

---

## 2D Sprite Atlas & Visual Assets

| Asset | Generator / Source | Licence | Author |
| --- | --- | --- | --- |
| `public/art/ashline-atlas.png` & `public/art/ashline-atlas.json` (64 top-down cutaway sprites: 4 train cars, fixtures, 4 crew × 4 poses, held items, track/terrain props, hazards, salvage, raiders, projectiles, crises & FX) | Original procedural pure-Node PNG atlas generator (`scripts/build-atlas.mjs`) | MIT | Ashline / Brought Game Team |
| `src/view/atlas-manifest.ts` | Generated frame manifest (`scripts/build-atlas.mjs`) | MIT | Ashline / Brought Game Team |

---

## Audio Assets (`public/audio/`)

All 11 shipped `.mp3` tracks were fetched and transcoded to 96 kbps MP3 by `scripts/fetch-audio.mjs` from CC0 1.0 OpenGameArt releases:

| Shipped File | Source Title & Original File | Source Page URL | Licence | Author |
| --- | --- | --- | --- | --- |
| `public/audio/bgm-run.mp3` | *Steampunk music* (`allin.ogg`) | https://opengameart.org/content/steampunk-music | CC0 1.0 Universal | bertsz |
| `public/audio/bgm-outpost.mp3` | *Desert Settlement* (`desert_settlement_0.mp3`, trimmed 80s loop) | https://opengameart.org/content/desert-settlement | CC0 1.0 Universal | vitalezzz |
| `public/audio/amb-engine.mp3` | *Steamboat Engine Sound* (`steamboat_engine.wav`) | https://opengameart.org/content/steamboat-engine-sound | CC0 1.0 Universal | Spring Spring |
| `public/audio/sfx-whistle.mp3` | *Steam whistle* (`steam_whistle.wav`) | https://opengameart.org/content/steam-whistle | CC0 1.0 Universal | bart |
| `public/audio/sfx-steam-vent.mp3` | *Steam release sounds* (`steam_hisses.zip` -> `steam hisses - Marker #1.wav`) | https://opengameart.org/content/steam-release-sounds | CC0 1.0 Universal | bart |
| `public/audio/sfx-winch.mp3` | *Chain winch sounds* (`winch.zip` -> `winch - Marker #2.wav`) | https://opengameart.org/content/chain-winch-sounds | CC0 1.0 Universal | bart |
| `public/audio/sfx-cannon.mp3` | *Cannon fire* (`cannon_fire_0.ogg`) | https://opengameart.org/content/cannon-fire | CC0 1.0 Universal | Thimras |
| `public/audio/sfx-impact.mp3` | *Cannon hit* (`cannon_hit_0.ogg`) | https://opengameart.org/content/cannon-hit | CC0 1.0 Universal | Thimras |
| `public/audio/sfx-repair-clank.mp3` | *Metal Impact Sounds* (`clink1_0.wav`) | https://opengameart.org/content/metal-impact-sounds | CC0 1.0 Universal | BMacZero (Brian MacIntosh) |
| `public/audio/sfx-rail-switch.mp3` | *Metal Impact Sounds* (`thud2.wav`) | https://opengameart.org/content/metal-impact-sounds | CC0 1.0 Universal | BMacZero (Brian MacIntosh) |
| `public/audio/sfx-fire-loop.mp3` | *Fireplace Sound loop* (`fire.wav`, seamless 4s loop) | https://opengameart.org/content/fireplace-sound-loop | CC0 1.0 Universal | PagDev |

---

## Procedural Micro-SFX & Runtime Stack

| Component | Source | Licence | Author / Maintainer |
| --- | --- | --- | --- |
| UI clicks, role rally pips, coal feed thump, salvage chime, revive chord, fanfare & wreck drop | Brought Engine `createProceduralSfx()` (`brought/audio`) | MIT | Brought Engine |
| Core Simulation & Rendering Stack | Brought Engine (`@typeonce/ritmo`, `pixi.js`, `@pixi/sound`, `zod`) | MIT | Respective upstream maintainers |
