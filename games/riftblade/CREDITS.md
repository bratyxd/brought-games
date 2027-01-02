# Credits & Asset Licences — Riftblade

All external 3D character models and music tracks shipped in **Riftblade** were verified directly on their official source pages/APIs as **CC0 1.0 Universal (Public Domain Dedication)** prior to bundling. All bespoke stylized 3D weapon/environment props and procedural combat/UI SFX are original works created for **Riftblade** (MIT).

Zero assets use `KHR_draco_mesh_compression` (no Draco decoder bundle required). All paths are strictly relative (`./...`) for Web subpath and Electron desktop portability.

---

## 3D Characters (`public/models/characters/`)

All 5 rigged and animated stylized low-poly `.glb` characters are sourced from the **Gobkit Freebies** catalog (`https://gobkit.com/freebies`, API: `https://gobkit.com/api/free`), verified **CC0 1.0 Universal (Public Domain)**.

| Shipped File | Source Model & Pack | Source URL | Licence | Author |
| --- | --- | --- | --- | --- |
| `public/models/characters/hero_riftblade.glb` | *KnightCaptain* (`gobkit-human003-pack`) | https://gobkit.com/freebies/human003/KnightCaptain.glb | CC0 1.0 Universal | Gobkit |
| `public/models/characters/enemy_stalker.glb` | *BloodironGrunt* (`gobkit-human010-pack`) | https://gobkit.com/freebies/human010/BloodironGrunt.glb | CC0 1.0 Universal | Gobkit |
| `public/models/characters/enemy_caster.glb` | *OrcPyromancer* (`gobkit-human010-pack`) | https://gobkit.com/freebies/human010/OrcPyromancer.glb | CC0 1.0 Universal | Gobkit |
| `public/models/characters/enemy_brute.glb` | *BloodironShieldwall* (`gobkit-human010-pack`) | https://gobkit.com/freebies/human010/BloodironShieldwall.glb | CC0 1.0 Universal | Gobkit |
| `public/models/characters/boss_rift_warden.glb` | *BlackKnight* (`gobkit-human033-pack`) | https://gobkit.com/freebies/human033/BlackKnight.glb | CC0 1.0 Universal | Gobkit |

---

## 3D Weapons & Environment Props (`public/models/weapons/`, `public/models/environment/`)

All 11 stylized **Sunlit Sunken Citadel** low-poly weapon and architectural environment `.glb` models were crafted specifically for **Riftblade** in **Blender 5.3.0** using procedural PBR materials (zero external textures, Y-up, grounded at `Y = 0`, zero Draco).

| Shipped File | Asset Description | Generator / Source | Licence | Author |
| --- | --- | --- | --- | --- |
| `public/models/weapons/riftblade.glb` | Faceted crystalline cyan Riftblade greatsword with winged gold crossguard & sapphire rune spine | Original Blender 5.3.0 procedural mesh script (`build_citadel_kit.py`) | MIT | Riftblade / Brought Game Team |
| `public/models/environment/pillar_ruin.glb` | Intact fluted sunlit sandstone column with bronze collars & mossy stepped plinth | Original Blender 5.3.0 procedural mesh script (`build_citadel_kit.py`) | MIT | Riftblade / Brought Game Team |
| `public/models/environment/pillar_broken.glb` | Fractured low sandstone ruin pillar with fallen stone drum & rubble | Original Blender 5.3.0 procedural mesh script (`build_citadel_kit.py`) | MIT | Riftblade / Brought Game Team |
| `public/models/environment/arch_gate.glb` | Grand ruined citadel portal archway inlaid with glowing cyan rift-runes & keystone crystal | Original Blender 5.3.0 procedural mesh script (`build_citadel_kit.py`) | MIT | Riftblade / Brought Game Team |
| `public/models/environment/rune_shrine.glb` | Octagonal stepped dais with corner bollards, floating cyan Rift obelisk & orbiting rune halo | Original Blender 5.3.0 procedural mesh script (`build_citadel_kit.py`) | MIT | Riftblade / Brought Game Team |
| `public/models/environment/brazier.glb` | Forged dark-iron tripod fire-brazier with hammered bronze bowl & glowing amber embers | Original Blender 5.3.0 procedural mesh script (`build_citadel_kit.py`) | MIT | Riftblade / Brought Game Team |
| `public/models/environment/wall_ruin.glb` | Modular weathered sandstone citadel perimeter wall with staggered battlements & bronze trim | Original Blender 5.3.0 procedural mesh script (`build_citadel_kit.py`) | MIT | Riftblade / Brought Game Team |
| `public/models/environment/tree_cypress.glb` | Stylized faceted sunlit Mediterranean cypress tree | Original Blender 5.3.0 procedural mesh script (`build_citadel_kit.py`) | MIT | Riftblade / Brought Game Team |
| `public/models/environment/tree_canopy.glb` | Stylized gnarled courtyard tree with layered faceted foliage crown | Original Blender 5.3.0 procedural mesh script (`build_citadel_kit.py`) | MIT | Riftblade / Brought Game Team |
| `public/models/environment/rock_cluster.glb` | Multi-faceted sandstone & slate boulder outcrop with moss cap | Original Blender 5.3.0 procedural mesh script (`build_citadel_kit.py`) | MIT | Riftblade / Brought Game Team |
| `public/models/environment/crystal_pickup.glb` | Faceted cyan & gold Rift Shard pickup crystal cluster | Original Blender 5.3.0 procedural mesh script (`build_citadel_kit.py`) | MIT | Riftblade / Brought Game Team |

---

## Audio Assets (`public/audio/`)

Both music tracks were verified as **CC0 1.0 Universal** on their official OpenGameArt pages and loudness-balanced/transcoded to 96 kbps 44.1 kHz stereo MP3 via `ffmpeg` for fast web streaming.

| Shipped File | Source Title & Original File | Source Page URL | Licence | Author |
| --- | --- | --- | --- | --- |
| `public/audio/bgm-citadel.mp3` | *Fantasy Orchestral Theme* (`FantasyOrchestralTheme_1.mp3`) | https://opengameart.org/content/fantasy-orchestral-theme | CC0 1.0 Universal | Joth |
| `public/audio/bgm-boss.mp3` | *Boss Battle Music* (`Juhani Junkala - Epic Boss Battle [Seamlessly Looping].wav`) | https://opengameart.org/content/boss-battle-music | CC0 1.0 Universal | SubspaceAudio (Juhani Junkala) |

---

## Procedural SFX & Runtime Stack

| Component | Source | Licence | Author / Maintainer |
| --- | --- | --- | --- |
| Combat & UI SFX (blade slashes, Riftblade throw/warp/recall resonance, parry/chrono-break gong, shield clang, poise break, flask heal, shrine chime, UI clicks) | Brought Engine `createProceduralSfx()` (`brought/audio`) | MIT | Brought Engine |
| Core Simulation & 3D Rendering Stack | Brought Engine (`@typeonce/ritmo`, `pixi.js`, `@pixi/3d`, `@pixi/sound`, `zod`) | MIT | Respective upstream maintainers |
