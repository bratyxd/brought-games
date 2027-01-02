# Riftblade

A stylized 3D Action RPG built on **Brought Engine v0.3.0** (`@typeonce/ritmo` deterministic ECS + PixiJS v8 WebGPU-first `@pixi/3d` + `@pixi/sound` + worker-offloaded `brought/save` & `brought/logging`).

Battle across the sunlit stone ruins of the **Sunken Citadel**: weave directional 3-hit melee combos and Charged Rift Cleaves with your tethered **Spectral Riftblade** — hurl it behind enemy shields to **Warp-Strike** in a burst of invulnerability or **Recall-Rip** it back through entire packs, trigger **Chrono-Break** slow-time on perfect dodges, shatter enemy Poise for **Rift Executions**, claim 1-of-3 **Rune Shrine** relics, and defeat the two-phase **Rift Warden**.

---

## Signature Mechanics

- **3-Hit Melee Combo & Charged Rift Cleave**: Tap attack for a fluid 3-hit directional combo with input buffering, or hold attack to unleash a wide, Poise-shredding Charged Rift Cleave.
- **Spectral Riftblade (Throw -> Warp-Strike / Recall-Rip)**:
  - **Throw** (`RMB` / `K` / `RB`) hurls a piercing spectral blade that marks foes with **Rift Tether** and plants into the arena as a glowing **Rift Anchor**.
  - **Warp-Strike** (`Q` / `L` / `LB`) blinks instantaneously along the tether to the planted blade with i-frames, detonating a Poise-shredding **Rift Nova** (or performs a short forward Rift Lunge if the blade is stowed).
  - **Recall-Rip** (`RMB` / `K` / `RB` while planted) yanks the blade violently back to your hand, rupturing all **Rift Tether** marks for bonus critical damage, inward pull, and Aether restoration.
- **Chrono-Break (Perfect Dodge)**: Dashing (`Space` / `Shift` / `A`) or Warp-Striking through an active enemy attack or late ground telegraph slows enemy time to `1/3` speed, refreshes your Dash & Riftblade cooldowns, restores Aether, and empowers your next strike as a guaranteed **Rift Critical**.
- **Poise Break & Rift Execution**: Drain an enemy's golden Poise bar to stagger them (`1.75×` damage taken), then strike with a finisher, Charged Cleave, or Warp-Strike for a shockwave **Rift Execution** that charges your Aether Flask.
- **ARPG Progression & Rune Shrines**: Absorb magnetized Rift Shards to level up (`+HP`, `+Attack`, `+Aether`, `+Flask`) and commune with unlocked **Rune Shrines** between zones to pick 1 of 3 build-changing relics (*Twin Echo*, *Chrono Edge*, *Shatterstep*, *Siphon Tether*, *Gale Cleave*, *Iron Aegis*).

---

## Controls

| Action | Mouse + Keyboard | Keyboard-Only | Gamepad / Steam Deck |
| --- | --- | --- | --- |
| Move | `WASD` / Arrow Keys | `WASD` / Arrow Keys | Left Stick / D-Pad |
| Aim | Mouse Cursor | Movement Facing + Soft Lock | Right Stick |
| Melee Combo / Hold: Charged Cleave | Left Click | `J` | `X` / `RT` |
| Throw Riftblade / Recall-Rip | Right Click | `K` | `RB` |
| Warp-Strike / Rift Lunge | `Q` | `Q` / `L` | `LB` / `LT` |
| Rift Dash (Perfect Dodge) | `Space` / `Shift` | `Space` / `Shift` | `A` |
| Aether Flask (Heal) | `F` / `H` | `F` / `H` | `Y` |
| Interact (Rune Shrine) | `E` | `E` | `B` |
| Pick Rune Shrine Card | Click or `1` / `2` / `3` | `1` / `2` / `3` | D-Pad or Focus + `A` |
| Pause / Resume | `P` / `Esc` | `P` / `Esc` | `Start` / `Menu` |
| Restart (on End Screen / Pause) | `R` | `R` | `Select` / `View` |
| Mute Audio / Reduced Motion | `M` / `V` | `M` / `V` | Pause Menu |

---

## Development & Verification

```powershell
pnpm install
pnpm exec brought sync-skills
pnpm exec brought doctor
pnpm run check                     # tsc + 22-rule oxlint + ritmo-devtools lint + Vitest headless tests
pnpm exec brought scan src/sim/index.ts
pnpm run dev                       # WebGPU-first browser dev server
pnpm run build                     # Portable static Web bundle (dist-web/)
pnpm exec brought preview --base /subpath/ --coop
```

---

## Assumptions

The user brief was *"create an action rpg with stylized 3d graphics and cool mechanics"*. All unspecified design and technical decisions were made cleanly and consistently:

1. **Theme & Palette**: Original **Sunlit Sunken Citadel** aesthetic — sunlit warm sandstone ruins, mossy pillars, amber fire braziers, glowing cyan Rift energy, and crisp crimson/amber enemy telegraphs — distinct from existing games in this repository.
2. **Camera & Perspective**: Angled third-person ARPG chase camera (`~48°` elevation pitch, smooth spring-damped follow via `createChaseCamera3D`) for instant spatial readability, ground telegraph clarity, and intuitive mouse-raycast + gamepad-stick combat at both `800×600` and `1280×720+`.
3. **Deterministic Spatial Collision Over Rapier3D (`--physics` omitted)**: Chose deterministic `SpatialHash3D` + analytic XZ zone/bridge/gate/pillar cylinder collision over `@dimforge/rapier3d-compat` so dashes and Warp-Strikes have crisp zero-sponginess i-frame phasing, melee arcs are exact, Web bundles avoid ~2 MB of WASM overhead, and `Snapshot.save`/`restore` stays instantaneous and bit-exact.
4. **Controls & Accessibility**: Wired Mouse+Keyboard, Keyboard-only (with directional soft lock-on), and Gamepad/Steam Deck (`STEAMDECK_GLYPHS`) by default, plus static HUD text, Mute (`M`), and Reduced Motion (`V`) toggles persisted via `brought/save`.
5. **Progression & Scope**: Focused, replayable 3-zone campaign (*Sunlit Causeway* -> *Shattered Cloister* -> *Sanctum of the Rift Warden*) with 3 distinct enemy archetypes, 2 Rune Shrines (1-of-3 from 6 curated build relics), XP/leveling, healing flasks, and a 2-phase boss fight, plus run-best persistence and checkpoint autosave via `brought/save`.
6. **Audio**: 2 CC0 1.0 orchestral/boss music loops crossfaded via `createMusicController()` paired with zero-payload Web Audio procedural SFX (`createProceduralSfx()`) unlocked on first user gesture.
7. **Single-Player First**: Offline-first Web + Electron desktop parity without multiplayer netcode; Steamworks remains disabled by default while desktop/Steam UI stays guarded behind `isDesktopRuntime()` / `isSteamRuntime()`.

---

## References

Mechanics, pacing, and combat readability draw inspiration from classic action RPGs (all game title, story, world layout, models, audio, and code are original or verified CC0):

- *Hades* (Supergiant Games) — https://www.supergiantgames.com/games/hades/ (angled ARPG cadence, dash i-frames, telegraphed encounters, curated 1-of-3 relic/boon choices).
- *God of War (2018)* & *Final Fantasy XV* — weapon-throw anchor + recall/warp spatial combat loop and shield-flanking synergy.
- *Bayonetta* / *The Legend of Zelda: Breath of the Wild* — perfect-dodge slow-time reward loop (*Chrono-Break*).
- *Sekiro: Shadows Die Twice* / *Elden Ring* — Poise / Stagger break leading to high-impact execution finishers.
- **Asset Sources** (all verified CC0 1.0 or original MIT — see [`CREDITS.md`](./CREDITS.md) for full file-by-file manifest):
  - Gobkit Freebies CC0 3D Characters: https://gobkit.com/freebies
  - OpenGameArt CC0 Music (*Fantasy Orchestral Theme* by Joth): https://opengameart.org/content/fantasy-orchestral-theme
  - OpenGameArt CC0 Music (*Boss Battle Music* by SubspaceAudio / Juhani Junkala): https://opengameart.org/content/boss-battle-music
