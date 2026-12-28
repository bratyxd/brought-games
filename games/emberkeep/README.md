# Emberkeep

A focused, deterministic 2D top-down medieval action-RPG built with the **Brought Engine** (`@typeonce/ritmo` ECS + PixiJS v8 WebGPU-first + `@pixi/sound` / Web Audio + Vite 8 + Electron 45).

Begin in **Hearthglen Hamlet**, venture into the **Ashen Woods** to claim the **Crypt Key**, return to the **Ember Shrine** and **Blacksmith Forge** to restore your strength and temper your blade, armor, and potion satchel, unlock the northern **Sunken Crypt**, and descend to the **Emberkeep Sanctum** to slay **The Dark Warden**.

## Controls

| Action | Keyboard | Mouse / Pointer | Gamepad |
| --- | --- | --- | --- |
| Move (8-way) | `WASD` or `Arrow Keys` | — | Left Stick / D-Pad |
| Sword Slash | `Space` or `J` | Left Click (aims toward cursor) | `A` (South) / `RT` |
| Shield Block / Timed Parry | Hold `Shift` or `K` | Hold Right Click (aims toward cursor) | `X` (West) / `LT` |
| Quick Dash (i-frames) | `Q` or `L` | — | `B` (East) / `RB` |
| Interact (Shrine / Forge / Chest / Gate) | `E` | Click interact prompt | `Y` (North) |
| Drink Healing Potion | `F` or `H` | Click Potion HUD button | `LB` |
| Forge Upgrades (when Forge open) | `1` Blade · `2` Armor · `3` Satchel · `E` or `Esc` Close | Click upgrade cards / Close | `X` (West) Blade · `Y` (North) Armor · `B` (East) Satchel · `Start` Close |
| Pause / Resume | `P` or `Esc` | Click Pause button | `Start` |
| Restart Run (Defeat / Victory / Pause) | `R` (or `Enter` on outcome screen) | Click Restart button | `Select` |
| Mute / Unmute Audio | `M` | Click Sound button | `L3` (Left Stick) |
| Reduced Motion / Screen Shake Toggle | `V` | Click Motion button | `R3` (Right Stick) |
| Toggle Borderless Fullscreen (Desktop) | `F11` | — | — |

## Architecture & Verification

- **`src/sim/`**: 100% headless deterministic Ritmo ECS simulation (`Clock`, `Ops`, `Random`, `Machine.make`, `Descriptor.EntityState`, `Collide2`, Zod 4 schemas, `Snapshot.migrations`). Zero PixiJS, audio, or DOM imports.
- **`src/view/`**: WebGPU-first PixiJS v8 16×16 pixel-art renderer (`createBroughtRenderer`), dedicated `PixiNodeRegistry` per `RenderSync.system`, interpolated smooth 2D transforms (`RenderSync.interpolate`), `BitmapText` HUD counters, gesture-unlocked `createBroughtAudioService()` + `createProceduralSfx()`, and `@typeonce/ritmo-browser` input capture.
- **`tests/`**: Exhaustive Tier 1 headless Node Vitest regression tests (`verifyDeterminism`, `assertSnapshotRoundTrip`, `stepFixedTicks`, scripted inputs, `createNoopAudioService()`).

```sh
pnpm install
pnpm run sync-skills
pnpm run doctor
pnpm run check
pnpm run dev
pnpm run build
```

## Assumptions

The brief requested a `"simple medieval rpg"`. Every unspecified detail was decided to deliver a tight, immediately playable, complete medieval RPG loop:

- **View & Art Style**: 2D (`--template 2d`) top-down 16×16 pixel-art medieval action-RPG using the **Endesga 32** dark-medieval palette (with 32×32 Dark Warden boss at strict 1:1 art-pixel density), integer pixel scaling (`2×`–`4×`) with pixel-snapped camera follow, and zero letterboxing from `800×600` to `1280×720+`.
- **World Scope (4 Interconnected Zones)**: A compact, replayable 4-room adventure — **Hearthglen Hamlet** (safe town hub with Ember Shrine & Blacksmith Forge), **Ashen Woods** (wilderness ruins holding the Crypt Key), **Sunken Crypt** (armored undead gauntlet), and **Emberkeep Sanctum** (two-phase Dark Warden boss chamber).
- **Real-Time Combat + Tactical Defense**: Responsive real-time directional sword slashes paired with a holdable **Shield** featuring a tight **Timed Parry** window (staggers melee foes and reflects arrows) plus a short **Quick Dash** with brief invulnerability frames.
- **RPG Progression**: Deterministic XP and Leveling (Levels 1–6 boosting max HP and base attack), Gold chests and enemy drops, rechargeable Healing Potions, and 3 Blacksmith upgrade tracks (**Blade**, **Armor**, **Satchel**). Resting at the Ember Shrine restores HP/potions and respawns ordinary monsters (preserving opened chests, Crypt Key, and unlocked Crypt Gate) so players can always prepare without soft-locking.
- **Win / Lose / Restart Rules**: Slaying **The Dark Warden** wins the run (`Won` victory screen with run summary); reaching `0 HP` ends the run (`Lost` defeat screen naming the foe that felled you); pressing `R` or clicking Restart starts a fresh deterministic run immediately.
- **Audio**: Hybrid audio architecture combining two licence-verified CC0 1.0 medieval music tracks from OpenGameArt (transcoded compactly for fast GitHub Pages loading and unlocked strictly after the first user gesture) with zero-asset `createProceduralSfx()` Web Audio combat & UI sound effects.
- **Accessibility & Comfort**: Static HUD/menu/world text by default (zero pulsing/bouncing text animations), clear enemy attack telegraphs (both color and geometric shape/arc), mute toggle (`M`), and reduced-motion/screen-shake toggle (`V`).

## References

References informed gameplay pacing, hub-to-dungeon RPG progression, and combat readability only. The title (**Emberkeep**), characters, world layout, art atlas, and combat SFX are 100% original.

- **The Legend of Zelda: A Link to the Past** (Nintendo, 1991) — <https://en.wikipedia.org/wiki/The_Legend_of_Zelda:_A_Link_to_the_Past> — Adapted compact interconnected top-down zones (village hub -> wilderness ruins -> dungeon crypt -> boss sanctum), directional sword arc + shield defense, bottled healing, treasure chests, and key-gated dungeon progression.
- **Diablo** (Blizzard North, 1996) — <https://en.wikipedia.org/wiki/Diablo_(video_game)> — Adapted dark-medieval safe town hub (campfire shrine + blacksmith forge) feeding into undead crypts, XP/gold/gear progression, and healing potions preparing for a dark citadel boss.
- **Moonlighter** (Digital Sun, 2018) — <https://en.wikipedia.org/wiki/Moonlighter_(video_game)> — Adapted tight delve-and-upgrade loop (clear combat rooms -> spend gold at the village forge -> delve deeper) and deliberate melee/dash spacing with readable enemy attack telegraphs.
