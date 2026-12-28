# Emberkeep — Implementation Plan

> Authoritative blueprint for implementing **Emberkeep** inside `D:\personal\games\brought-games\games\emberkeep` on the Brought Engine (`@typeonce/ritmo@0.30.0` + `pixi.js@8.24.0` WebGPU-first + `@pixi/sound@6.2.0` + Vite 8 + Electron 45).
> Every API signature below is verified against the installed `node_modules/brought/dist/*` and `node_modules/@typeonce/*/src/*` sources.

---

## 1. Brief

**User prompt (verbatim):**

> `simple medieval rpg`

**Binding Acceptance Checklist (verified in Step 8 Final Gate):**

- [ ] **Theme & Identity**: Original dark-medieval 2D top-down pixel-art action-RPG titled **Emberkeep** with cohesive Endesga 32 palette and original title, characters, world layout, sprites, and SFX.
- [ ] **Interconnected Medieval World (4 Zones)**: Playable traversal across **Hearthglen Hamlet** (`village` safe hub), **Ashen Woods** (`woods` wilderness ruins), **Sunken Crypt** (`crypt` dungeon gauntlet), and **Emberkeep Sanctum** (`sanctum` boss arena), with persistent world flags (opened chests, Crypt Key, unlocked Crypt Gate, boss victory).
- [ ] **Village Hub Progression**: Interactive **Ember Shrine** (restores full HP & refills potions; respawns non-boss monsters cleanly without soft-locking) and **Blacksmith Forge** (spend Gold to upgrade **Blade**, **Armor**, and **Satchel** tiers).
- [ ] **Real-Time Combat & Tactical Defense**: 8-way wall-sliding movement (`Collide2.moveCircle`), directional **Sword Slash** arc, holdable **Shield Guard** with a tight **Timed Parry** window (staggers melee attackers, reflects arrows, grants bonus XP), **Quick Dash** with brief invulnerability frames, and rechargeable **Healing Potions**.
- [ ] **RPG Progression & Quest Loop**: Deterministic XP & Leveling (Levels 1–6 scaling max HP & base damage), Gold chests & enemy drops, Crypt Key unlock gating the Sunken Crypt, visible 1-line Quest Tracker, and 4 distinct enemy archetypes (**Goblin Raider**, **Bone Archer**, **Crypt Skeleton**, **Crypt Sentinel**) plus a **two-phase Dark Warden** boss.
- [ ] **Complete Screen & Game Flow**: `Title -> Playing <-> Paused`, `Playing <-> Forge`, `Playing -> Won | Lost`, and instant one-action `Restart` from Pause/Won/Lost.
- [ ] **Strict Headless ECS (`src/sim/`)**: 100% headless Ritmo ECS (`Clock`, `Ops`, `Random`, `Machine.make`, `Descriptor.EntityState`, `Collide2`, Zod 4 schemas, `Snapshot.migrations`). Flat `.oxlintrc.json` with all 22 `ritmo/*` rules passing (`pnpm run check`), `pnpm exec brought doctor` 0 FAILs, and exhaustive Tier 1 headless Vitest tests in `tests/`.
- [ ] **WebGPU-First 2D Pixel-Art Rendering (`src/view/`)**: `createBroughtRenderer` (`['webgpu', 'webgl']`, never `'canvas'`), integer pixel scaling (`2×`–`4×`, `scaleMode: 'nearest'`), zero letterboxing across `800×600` and `1280×720+`, dedicated `PixiNodeRegistry` per `RenderSync.system`, smooth `RenderSync.interpolate`, `BitmapText` for changing HUD counters, strictly static HUD/menu/world text, VSync on by default, and desktop controls gated behind `isDesktopRuntime()`.
- [ ] **Hybrid Audio & `CREDITS.md`**: Verified CC0 1.0 medieval music tracks (relative `./audio/...` URLs, unlocked strictly after first user gesture) + `createProceduralSfx()` combat/UI SFX, `createNoopAudioService()` in Node tests, and complete `CREDITS.md` recording every asset.
- [ ] **Portable Publish Bundle**: Strictly relative `./` URLs (`web.base: "./"`, `outDir: "dist-web"`), clean 16:9 `cover.png`, Tier 2 quick Playwright WebGPU sanity check (0 console/page/404 errors, backend asserted), and passing `publish-game.mjs --build` + `validate` + local subpath preview.

---

## 2. Design

### Core Gameplay Loop

The player awakens as a lone knight in **Hearthglen Hamlet**, then delves east into the **Ashen Woods** to fight raiders and bone archers with crisp directional sword slashes, timed shield parries, and dashes while collecting gold, XP, and the **Crypt Key**; returning to Hearthglen to rest at the **Ember Shrine** and forge **Blade**, **Armor**, and **Satchel** upgrades at the **Blacksmith Anvil**, the knight unlocks the northern **Sunken Crypt**, battles armored skeletons and the Crypt Sentinel, and enters the **Emberkeep Sanctum** to overcome the two-phase **Dark Warden** and liberate the keep.

### World Graph & Zone Design (`30×20` tiles = `480×320` world art-pixels each)

| Zone ID | Display Name | Role | Exits / Gates | Interactables & Loot | Enemies |
| --- | --- | --- | --- | --- | --- |
| `village` | Hearthglen Hamlet | Safe hub | East -> `woods:west` (open); North -> `crypt:south` (**Locked** until `hasCryptKey`) | **Ember Shrine** (full heal, refill potions, respawn non-boss mobs); **Blacksmith Forge** (upgrade menu); 1 Starter Chest (`+15g`, `+1 Potion`) | None |
| `woods` | Ashen Woods | Wilderness delve | West -> `village:east` (open) | 2 Gold Chests (`+20g`, `+25g`); 1 **Relic Chest** in NE ruin (`+15g` + **Crypt Key**) | 3 Goblin Raiders, 2 Bone Archers |
| `crypt` | Sunken Crypt | Dungeon gauntlet | South -> `village:north` (open); North -> `sanctum:south` (warning brazier stairs) | 2 Crypt Chests (`+35g`, `+40g` & `+1 Potion`) | 3 Crypt Skeletons, 2 Bone Archers, 1 Crypt Sentinel |
| `sanctum` | Emberkeep Sanctum | Boss arena | South portcullis seals on entry until boss falls | 4 corner pillars (cover from Shadow Bolts), 4 blazing ember braziers | **The Dark Warden** (32×32 two-phase boss) |

**Persistence Rules:**
- **Permanent within a run**: Opened chest IDs, `hasCryptKey`, `cryptGateUnlocked`, player level/XP/gold/upgrades, and defeated enemies in cleared rooms while traversing zones.
- **On Ember Shrine Rest**: Restores HP to `maxHp`, refills potions to `maxPotions`, and clears the non-boss `defeatedSpawnIds` list for `woods` and `crypt` (so the player can always farm extra Gold/XP safely and never soft-lock). Opened chests, `hasCryptKey`, and `cryptGateUnlocked` remain permanently preserved.

### Combat, Progression & Boss Mechanics

- **Movement**: 8-way movement (`WASD` / Arrows / Gamepad Left Stick), normalized to unit length (`<= 1`), swept against static zone wall `Box2` rectangles via `Collide2.moveCircle` for smooth wall sliding with zero tunneling.
- **Sword Slash**: Short `0.06s` windup -> `0.10s` active arc (`110°` cone, `swordRange: 26` px, increments `attackSeq` so each enemy takes at most one hit per swing) -> `0.18s` recovery. Base damage = `baseAttack + (level - 1) * attackPerLevel + bladeTier * bladeBonusPerTier`. Hits deal knockback and emit `AttackHit`.
- **Shield Block & Timed Parry**: Holding Shield slows movement to `45%` and raises the guard in the facing direction:
  - **Perfect Parry** (first `0.20s` / `12` ticks after raising, gated by a `0.35s` parry-rearm cooldown so button mashing cannot sustain permanent parry frames): frontal melee hits or projectiles deal `0` damage, stagger melee attackers for `0.85s` (`staggered` state), reflect projectiles back toward enemies at `1.35×` speed, and award `+5` bonus XP.
  - **Standard Guard** (after parry window, within `130°` frontal arc): cuts melee damage by `75%` (floor, min `1` on heavy/boss hits, `0` on standard arrows).
- **Quick Dash**: `0.18s` burst at `2.65×` move speed in movement (or facing) direction with complete invulnerability (`dashing` state cannot transition to `hurt`), followed by a `0.75s` cooldown (`Clock.deadline`).
- **Healing Potions**: Starts with `2/2` potions (`+35 HP` each), `0.50s` drink cooldown. Cannot drink at full HP (`toast: 'hp_full'`).
- **XP & Leveling**: Thresholds `[0, 60, 140, 250, 400, 600]` (Levels 1–6). Each level-up grants `+15 Max HP`, `+20` immediate heal, and `+3 Base Attack`.
- **Blacksmith Forge Upgrades** (in `Forge` state, opened with `E` near anvil or clicking prompt):
  1. **Blade** (Tier `0 -> 3`, costs `[30, 65, 110]` Gold): `+4 Attack` per tier (Iron -> Steel -> Tempered -> Emberforged).
  2. **Armor** (Tier `0 -> 3`, costs `[30, 65, 110]` Gold): `+20 Max HP` (immediately healed by `+20`) and `+1 Flat Armor` per tier (reduces unblocked incoming damage, min `1`).
  3. **Satchel** (Tier `0 -> 2`, costs `[35, 80]` Gold): `+1 Max Potions` (`2 -> 3 -> 4`), `+15 Potion Heal` (`35 -> 50 -> 65`), and `+1` immediate potion refill.
- **Dark Warden (2-Phase Boss)**:
  - **Phase 1 (`100% -> 50% HP`)**: Alternates between telegraphed **Heavy Greatsword Cleave** (`0.55s` windup, wide `140°` arc) and **Shadow Bolt Volley** (`0.50s` windup, 3-bolt fan `#b55088`, blockable/parryable or blocked by pillars).
  - **Phase 2 (`< 50% HP`)**: Emits `BossPhaseChanged`, speeds up cooldowns by `20%`, expands volley to 5 bolts, and adds **Warden Charge** (`0.60s` crimson/violet lane telegraph -> fast swept lunge -> `0.90s` recovery window for punish).

### Controls

| Action | Keyboard (`Keyboard.actions`) | Mouse / Pointer | Gamepad (`Gamepad.actions`) |
| --- | --- | --- | --- |
| Move | `WASD` / `Arrow Keys` | — | Left Stick / D-Pad |
| Sword Slash | `Space`, `J` | Left Click on world (aims at cursor) | `south` (`A`), `rightTrigger` |
| Shield Block / Parry | Hold `Shift`, `K` | Hold Right Click on world (aims at cursor) | `west` (`X`), `leftTrigger` |
| Quick Dash | `Q`, `L` | — | `east` (`B`), `rightShoulder` |
| Interact | `E` | Click interact prompt button | `north` (`Y`) |
| Drink Potion | `F`, `H` | Click HUD Potion button | `leftShoulder` |
| Forge Buy (`Forge` state) | `1` Blade · `2` Armor · `3` Satchel · `E`/`Esc` Close | Click Upgrade card / Close | Click / `Esc` |
| Pause / Resume | `P`, `Escape` | Click Pause HUD button | `start` |
| Confirm / Start | `Enter`, `Space` (on Title) | Click **Play** / **Restart** | `south` |
| Restart Run | `R` (on Pause/Won/Lost) | Click **Restart** | `select` |
| Mute / Unmute Audio | `M` | Click Sound HUD button | — |
| Reduced Motion Toggle | `V` | Click Motion HUD button | — |
| Borderless Fullscreen (Desktop) | `F11` (Electron main process) | — | — |

**Input Routing Design (Zero HUD-Click Bleed):**
- `ControlsInput` merges **`Keyboard` + `Gamepad`** via `Controls.actions(...)` and is captured once per tick by `InputCapture.system`. (`M` and `V` are bound inside `Keyboard.actions` to satisfy `ritmo/use-keyboard-for-game-keys` with zero raw `window.addEventListener('keydown')`.)
- Mouse combat input listens on a world hit-layer beneath `hudLayer` (`hudLayer` buttons call `e.stopPropagation()`), converting pointer coordinates into a unit aim vector and queueing typed `AimActionIntent` events via `Events.send(runtime, ...)` immediately before `runtime.tick(update)`. HUD/overlay button clicks queue typed `UiIntent` events the same way.

### Screen Flow & Win / Lose / Pause / Restart Rules

```text
  Title ──(Play / Enter / Space)──► Playing ◄──(P / Esc)──► Paused
                                      │  ▲                     │
                                      │  └──(E / Esc)──► Forge │
                                      │                   │    │
                                      ├──(Dark Warden HP=0)──► Won ──(R/Enter/Click)──► Playing (fresh run)
                                      └──(Player HP=0)───────► Lost ─(R/Enter/Click)──► Playing (fresh run)
                                                                       (Paused -> Restart -> Playing; Paused -> Title -> Title)
```

- **Title**: Live Hearthglen Hamlet backdrop (soft flickering shrine embers), crisp centered emblem **EMBERKEEP**, concise 1-line tagline, static **PLAY** button (and subtle key summary). First click or keypress unlocks Web Audio and starts `village-theme.mp3`.
- **Playing**: Active combat & exploration; simulation `Clock` advances.
- **Forge**: Simulation `Clock` held (`dt = 0`); modal iron-framed Blacksmith overlay displays current Gold and 3 upgrade cards (Blade, Armor, Satchel) with next tier stat delta & cost.
- **Paused**: Simulation `Clock` held (`dt = 0`); static overlay with **Resume**, **Restart Run**, **Audio On/Off**, **Reduced Motion On/Off**, and desktop-only **Quit** (`isDesktopRuntime()`).
- **Won**: Displays **EMBERKEEP LIBERATED**, elapsed time, level reached, enemies slain, parries landed, gold collected, and static **PLAY AGAIN** (`R`/`Enter`).
- **Lost**: Displays **FALLEN IN BATTLE**, names the cause of defeat (`DefeatCause` tag mapped via `wording.ts`), shows run summary, and offers instant 1-input **RISE AGAIN (RESTART)** (`R`/`Enter`).

### Reference Adaptations

- **The Legend of Zelda: A Link to the Past** (<https://en.wikipedia.org/wiki/The_Legend_of_Zelda:_A_Link_to_the_Past>): Compact interconnected top-down zones, crisp directional sword sweep + shield defense, bottled healing potions, chests, and key-gated dungeon access.
- **Diablo** (<https://en.wikipedia.org/wiki/Diablo_(video_game)>): Dark-medieval safe town hub (campfire shrine + blacksmith forge) feeding into undead crypts, XP/gold/gear upgrades, and a gothic citadel boss.
- **Moonlighter** (<https://en.wikipedia.org/wiki/Moonlighter_(video_game)>): Tight delve -> loot -> village upgrade -> push deeper pacing and readable enemy telegraph spacing.

### Assumptions

1. **2D Pixel-Art Top-Down (`--template 2d`)**: Chosen over 3D for instant medieval RPG readability, snappy melee spacing, integer pixel scaling, and sub-2 MB total web bundle size.
2. **4-Zone Compact Adventure**: Focused enough to play start-to-finish in 5–10 minutes while delivering every staple of a medieval RPG (safe village hub, wilderness, dungeon crypt, boss sanctum).
3. **Permadeath Run with Instant Restart + Safe Shrine Grinding**: Reaching `0 HP` triggers the `Lost` screen for clear stakes (`won/lost/restart`), while resting at Hearthglen's Ember Shrine lets cautious players heal, refill potions, and farm gold/XP for forge upgrades before challenging the Dark Warden.
4. **Original Content + Hybrid Audio**: All sprites, tiles, level layouts, and combat SFX are 100% original; only 2 verified CC0 1.0 medieval music tracks from OpenGameArt are bundled (transcoded compactly with `ffmpeg`).
5. **Static Text & Restrained Juice**: All HUD counters, prompts, and menus remain strictly static (zero pulsing/bouncing text); reduced motion (`V`) disables camera trauma and hit-stop without hiding combat telegraphs.

---

## 3. Data, Tuning & Config

### `brought.config.json`

Update `backgroundColor` in both `renderer` and `desktop` (and `index.html`) from `#0b1020` to `#181425` (Endesga 32 ink/void) so canvas edges match the palette cleanly:

```json
{
  "id": "emberkeep",
  "name": "Emberkeep",
  "version": "0.1.0",
  "targetFps": 60,
  "renderer": {
    "preference": ["webgpu", "webgl"],
    "webgpuRequiredOnDesktop": false,
    "requireWebGpu": false,
    "antialias": false,
    "autoDensity": true,
    "backgroundColor": "#181425",
    "powerPreference": "high-performance"
  },
  "desktop": {
    "title": "Emberkeep",
    "appId": "com.brought.emberkeep",
    "windowMode": "borderless",
    "width": 1280,
    "height": 720,
    "minWidth": 640,
    "minHeight": 360,
    "resizable": true,
    "backgroundColor": "#181425",
    "toggleFullscreenKey": "F11",
    "crossOriginIsolated": false,
    "webgpuRequiredOnDesktop": false,
    "webgpuUnsafe": false,
    "scheme": "brought",
    "distWebDir": "dist-web"
  },
  "web": {
    "base": "./",
    "outDir": "dist-web"
  }
}
```

### `game-meta.json` (Already Created)

```json
{
  "slug": "emberkeep",
  "title": "Emberkeep",
  "description": "Top-down medieval pixel-art action-RPG. Explore Hearthglen and the Ashen Woods, claim the Crypt Key, forge blade and armor upgrades, parry undead foes, and slay the Dark Warden.",
  "tags": ["2d", "rpg", "action-rpg", "medieval", "pixel-art", "webgpu"],
  "controls": "WASD/Arrows Move · Space/Click Slash · Shift/Right-Click Shield/Parry · Q Dash · E Interact · F Potion · P Pause · R Restart",
  "cover": "cover.png"
}
```

### `src/data/tuning.json` (Validated by Zod 4 `tuningSchema` -> `Tuning` `ConstructedResource`)

Zero gameplay constants may be hardcoded inside systems. Every number below lives in `src/data/tuning.json` and is validated on boot via `tuningSchema` in `src/data/schemas.ts`:

```json
{
  "tileSize": 16,
  "zoneCols": 30,
  "zoneRows": 20,
  "player": {
    "radius": 6,
    "moveSpeed": 76,
    "guardMoveFactor": 0.45,
    "dashSpeed": 200,
    "dashDurationSec": 0.18,
    "dashCooldownSec": 0.75,
    "baseMaxHp": 100,
    "baseAttack": 14,
    "swordRange": 26,
    "swordArcDeg": 115,
    "swordWindupSec": 0.06,
    "swordActiveSec": 0.10,
    "swordRecoverSec": 0.18,
    "swordKnockback": 95,
    "parryWindowSec": 0.20,
    "parryCooldownSec": 0.35,
    "parryStaggerSec": 0.85,
    "parryBonusXp": 5,
    "guardArcDeg": 135,
    "guardDamageMultiplier": 0.25,
    "hurtDurationSec": 0.22,
    "invulnAfterHitSec": 0.55,
    "interactRadius": 24,
    "basePotions": 2,
    "basePotionHeal": 35,
    "potionCooldownSec": 0.50
  },
  "progression": {
    "xpThresholds": [0, 60, 140, 250, 400, 600],
    "hpPerLevel": 15,
    "healOnLevel": 20,
    "attackPerLevel": 3,
    "bladeCosts": [30, 65, 110],
    "bladeAttackBonus": 4,
    "armorCosts": [30, 65, 110],
    "armorHpBonus": 20,
    "armorDefenseBonus": 1,
    "satchelCosts": [35, 80],
    "satchelPotionBonus": 1,
    "satchelHealBonus": 15
  },
  "enemies": {
    "goblin": {
      "maxHp": 32,
      "radius": 6,
      "moveSpeed": 56,
      "aggroRange": 130,
      "attackRange": 20,
      "windupSec": 0.36,
      "activeSec": 0.12,
      "recoverSec": 0.48,
      "damage": 12,
      "knockback": 70,
      "xp": 20,
      "goldMin": 7,
      "goldMax": 12
    },
    "archer": {
      "maxHp": 26,
      "radius": 6,
      "moveSpeed": 40,
      "preferredDist": 95,
      "aggroRange": 165,
      "attackRange": 150,
      "windupSec": 0.52,
      "activeSec": 0.08,
      "recoverSec": 0.95,
      "damage": 11,
      "knockback": 45,
      "xp": 30,
      "goldMin": 10,
      "goldMax": 15
    },
    "skeleton": {
      "maxHp": 54,
      "radius": 6.5,
      "moveSpeed": 44,
      "aggroRange": 135,
      "attackRange": 23,
      "windupSec": 0.48,
      "activeSec": 0.14,
      "recoverSec": 0.62,
      "damage": 18,
      "knockback": 85,
      "xp": 35,
      "goldMin": 14,
      "goldMax": 20
    },
    "sentinel": {
      "maxHp": 95,
      "radius": 8,
      "moveSpeed": 34,
      "aggroRange": 145,
      "attackRange": 28,
      "windupSec": 0.62,
      "activeSec": 0.16,
      "recoverSec": 0.85,
      "damage": 26,
      "knockback": 115,
      "xp": 75,
      "goldMin": 30,
      "goldMax": 40
    },
    "warden": {
      "maxHp": 260,
      "phase2HpRatio": 0.5,
      "radius": 11,
      "moveSpeed": 42,
      "phase2SpeedFactor": 1.18,
      "aggroRange": 280,
      "cleaveRange": 36,
      "cleaveArcDeg": 145,
      "cleaveWindupSec": 0.55,
      "cleaveActiveSec": 0.16,
      "cleaveDamage": 28,
      "volleyWindupSec": 0.50,
      "volleyCountP1": 3,
      "volleyCountP2": 5,
      "volleySpreadDeg": 52,
      "volleyDamage": 18,
      "chargeWindupSec": 0.60,
      "chargeSpeed": 185,
      "chargeActiveSec": 0.42,
      "chargeRecoverSec": 0.90,
      "chargeDamage": 32,
      "recoverSecP1": 0.72,
      "recoverSecP2": 0.55,
      "knockback": 120,
      "xp": 250,
      "goldMin": 100,
      "goldMax": 100
    }
  },
  "projectiles": {
    "arrowSpeed": 145,
    "arrowRadius": 3,
    "arrowLifeSec": 2.2,
    "shadowBoltSpeed": 125,
    "shadowBoltRadius": 4,
    "shadowBoltLifeSec": 2.8,
    "reflectedSpeedMultiplier": 1.35,
    "reflectedDamageMultiplier": 1.5
  },
  "juice": {
    "hitFlashSec": 0.11,
    "hitStopParryFrames": 3,
    "hitStopBossKillFrames": 5,
    "traumaPlayerHit": 0.28,
    "traumaParry": 0.18,
    "traumaBossHit": 0.35,
    "traumaBossDeath": 0.55,
    "maxShakePixels": 4,
    "traumaDecayPerSec": 2.4,
    "cameraFollowRate": 10,
    "calloutDurationSec": 0.75,
    "calloutRisePixels": 14
  }
}
```

### `src/data/zones.json` (Validated by Zod 4 `zonesSchema`)

Single source of truth for both `src/sim/zones.ts` (collision `Box2[]`, portals, interactables, chests, spawns) and `src/view/worldView.ts` (tilemap & prop rendering).

Each of the 4 zones (`village`, `woods`, `crypt`, `sanctum`) has:
- `id`: `'village' | 'woods' | 'crypt' | 'sanctum'`
- `theme`: `'village' | 'woods' | 'crypt' | 'sanctum'`
- `grid`: 20 strings of length 30 (tile characters):
  - `.` walkable ground (cobble/grass/flagstone by theme)
  - `,` decorative path / alternate floor tile (walkable)
  - `#` solid stone wall / cottage wall / crypt wall (`Box2` collider)
  - `T` solid tree / ruin pillar (`Box2` collider)
  - `W` impassable water / chasm (`Box2` collider)
  - `G` locked Crypt Gate (`Box2` collider only while `!worldFlags.cryptGateUnlocked`)
  - `P` sanctum portcullis (`Box2` collider while boss alive in `sanctum`)
- `playerSpawn`: default `{ x, y }` tile center (and named entry markers `fromEast`, `fromWest`, `fromNorth`, `fromSouth` for seamless portal arrivals)
- `portals`: `{ id, rect: { minX, minY, maxX, maxY }, targetZone, targetEntry, requiresCryptGate?: boolean }[]`
- `interactables`: `{ id, kind: 'shrine' | 'forge' | 'crypt_gate', x, y }[]`
- `chests`: `{ id, x, y, gold, potions, grantsCryptKey?: boolean }[]`
- `enemySpawns`: `{ spawnId, kind: 'goblin' | 'archer' | 'skeleton' | 'sentinel' | 'warden', x, y }[]`
- `braziers`: `{ x, y }[]` (purely visual warm light/ember sources in `worldView.ts`)

**Layout Verification Requirements (checked in a Tier 1 Vitest test!):**
- Every zone grid is strictly `30×20` (`480×320` px).
- Every portal arrival point, chest, interactable, and enemy spawn lies on a walkable tile (never overlapping a `#`/`T`/`W` wall `Box2`).
- Every exit connects to a valid reciprocal entry in the target zone (`village <-> woods`, `village <-> crypt`, `crypt -> sanctum`).

---

## 4. Strict ECS Architecture (`src/sim/` vs `src/view/`)

### Clean File Ownership Split (Sim vs. Art/View)

| Layer | Files | Responsibility & Allowed Imports |
| --- | --- | --- |
| **Shared Data & Schemas** | `src/data/tuning.json`, `src/data/zones.json`, `src/data/schemas.ts` | Pure JSON + Zod 4 validation (`zod` only). Imported by both `src/sim/` and `src/view/`. |
| **Headless Simulation (`src/sim/`)** | `src/sim/schema.ts`, `src/sim/controls.ts`, `src/sim/zones.ts`, `src/sim/systems/flow.ts`, `src/sim/systems/player.ts`, `src/sim/systems/enemies.ts`, `src/sim/systems/combat.ts`, `src/sim/inspector.ts`, `src/sim/index.ts` | **100% headless.** Imports ONLY `@typeonce/ritmo`, `@typeonce/ritmo-math`, `@typeonce/ritmo-browser` (types/pure `Controls`/`Keyboard`/`Gamepad`/`InputCapture`), `brought/core`, `zod`, `src/data/*`. ZERO Pixi, `@pixi/sound`, `brought/render`, `brought/audio`, or DOM globals. |
| **Art & Audio Pipeline** | `scripts/build-atlas.mjs`, `public/art/emberkeep-atlas.png`, `public/art/emberkeep-atlas.json`, `public/audio/village-theme.mp3`, `public/audio/battle-theme.mp3`, `CREDITS.md` | Deterministic Endesga 32 pixel-art atlas generator + verified CC0 music tracks. Zero sim coupling. |
| **View & Presentation (`src/view/`)** | `src/view/assets.ts`, `src/view/audio.ts`, `src/view/wording.ts`, `src/view/worldView.ts`, `src/view/fxView.ts`, `src/view/hudView.ts`, `src/view/index.ts` | Imports `brought/render`, `brought/audio`, `brought/core`, `src/sim/index.ts`, `src/data/*`. Reads `InspectViewState` + `RenderSync` + `FeedbackEvent`; sends `UiIntent` / `AimActionIntent`. Never mutates saved ECS state directly. |
| **Entry & Lint** | `src/main.ts`, `src/lint.ts`, `brought.config.json`, `index.html` | `src/main.ts` boots view + `FixedLoop`; `src/lint.ts` exports `lintTarget` for `ritmo-devtools lint`. |
| **Tier 1 Headless Tests** | `tests/sim.test.ts`, `tests/combat.test.ts`, `tests/progression.test.ts`, `tests/zones-boss.test.ts`, `tests/determinism.test.ts` | Runs in Node via Vitest using `brought/testing` + `createNoopAudioService()`. Never imports `brought/render` or `brought/audio`. |

---

### `src/sim/` Exact Ritmo ECS Design

#### Root, Clock & Transform Fragment (`src/sim/schema.ts`)

```ts
import { Clock, Descriptor, EntityScope, Machine, Random, Schema } from '@typeonce/ritmo';
import {
  createTransform2DFragment,
  deadlineSchema,
  type AudioService,
} from 'brought/core';
import { InputCapture } from '@typeonce/ritmo-browser';
import { z } from 'zod';
```

- `export const STEP = Clock.hz(60);`
- `export const Root = Schema.defineRoot('Emberkeep');`
- `export const Transform2D = createTransform2DFragment('Emberkeep');` (provides validated `Transform2D.Transform2D` and `Transform2D.PreviousTransform2D` using `transform2DSchema`).
- `export const Time = Clock.resource('Emberkeep/Time', STEP);`
- `export const Rng = Descriptor.ConstructedResource(Random.codec)('Emberkeep/Rng');`

#### Tags & Constructed Components (All Saved & Zod-Validated)

| Descriptor | Kind | Fields / Schema | Purpose |
| --- | --- | --- | --- |
| `PlayerTag` | `Tag` | `{}` | Marks the player knight entity. |
| `EnemyTag` | `Tag` | `{}` | Marks enemy / boss entities. |
| `ProjectileTag` | `Tag` | `{}` | Marks arrows & shadow bolts. |
| `Transform2D.Transform2D` | `ConstructedComponent` | `transform2DSchema` (`x, y, rotation, scaleX, scaleY`) | Current tick world position & scale. |
| `Transform2D.PreviousTransform2D` | `ConstructedComponent` | `transform2DSchema` | Start-of-tick position for `RenderSync.interpolate`. |
| `ActorRenderable` | `ConstructedComponent` | `{ kind: z.enum(['player', 'goblin', 'archer', 'skeleton', 'sentinel', 'warden']) }` | **Immutable node identity** for `RenderSync.system` (never contains frame/tint). |
| `ActorVisual` | `ConstructedComponent` | `{ facingX: z.number(), facingY: z.number(), moving: z.boolean(), flashUntil: deadlineSchema(STEP), attackArcSeq: z.int().min(0) }` | Listed in `RenderSync.redrawOn` so `apply` updates facing/anim/flash without recreating Pixi nodes. |
| `Collider` | `ConstructedComponent` | `{ radius: z.number().positive() }` | Circle radius for `Collide2.moveCircle` and melee/projectile hit tests. |
| `Health` | `ConstructedComponent` | `{ current: z.int().min(0), max: z.int().min(1) }` | Actor HP. |
| `PlayerStats` | `ConstructedComponent` | `{ level, xp, gold, potions, maxPotions, bladeTier, armorTier, satchelTier, attackSeq, invulnUntil, dashCooldownUntil, parryCooldownUntil, potionCooldownUntil }` (all `z.int()` or `deadlineSchema(STEP)`) | All saved RPG stats & cooldown deadlines (zero float timers!). |
| `PlayerCombatState` | `EntityState` | States: `idle`, `windup { endStep, dirX, dirY, attackSeq }`, `active { endStep, dirX, dirY, attackSeq }`, `recover { endStep }`, `guarding { parryUntil, dirX, dirY }`, `dashing { endStep, dirX, dirY }`, `hurt { endStep, knockX, knockY }` with explicit `transitions` graph (`dashing -> ['idle']` enforces dash i-frames at compile time!). | Per-entity knight combat state machine. |
| `EnemyData` | `ConstructedComponent` | `{ spawnId: z.string(), kind: enemyKindSchema, homeX: z.number(), homeY: z.number(), lastHitAttackSeq: z.int().min(0), phase: z.int().min(1).max(2), patternIndex: z.int().min(0), cooldownUntil: deadlineSchema(STEP) }` | Enemy identity, anti-multi-hit `lastHitAttackSeq`, boss phase & deterministic attack cycle index. |
| `EnemyAiState` | `EntityState` | States: `idle`, `chase`, `windup { endStep, attackKind, dirX, dirY, targetX, targetY }`, `active { endStep, attackKind, dirX, dirY, hasStruck }`, `recover { endStep }`, `staggered { endStep }` with explicit `transitions` graph. | Deterministic enemy & Dark Warden AI state machine. |
| `ProjectileRenderable` | `ConstructedComponent` | `{ kind: z.enum(['arrow', 'shadow_bolt']), reflected: z.boolean() }` | Node identity for dedicated projectile `RenderSync.system`. |
| `ProjectileData` | `ConstructedComponent` | `{ vx: z.number(), vy: z.number(), damage: z.int().min(1), friendly: z.boolean(), expireAt: deadlineSchema(STEP), sourceKind: defeatCauseSchema }` | Swept projectile velocity, ownership (flipped on parry reflect!), and expiry deadline. |

#### Resources, Services, Events, Machine & Scope

- **Resources**:
  - `Time`: `Clock.resource('Emberkeep/Time', STEP)` (saved).
  - `Rng`: `Descriptor.ConstructedResource(Random.codec)('Emberkeep/Rng')` (saved, seeded `Random.seed(0xE11BE2)` or configurable seed in tests).
  - `Tuning`: `Descriptor.ConstructedResource(tuningSchema)('Emberkeep/Tuning')` (saved validated tuning data).
  - `WorldProgress`: `Descriptor.ConstructedResource(worldProgressSchema)('Emberkeep/WorldProgress')` (saved):
    - `{ zoneId, openedChests: string[], defeatedSpawnIds: string[], hasCryptKey: boolean, cryptGateUnlocked: boolean, bossDefeated: boolean, enemiesSlain: number, parriesLanded: number, goldCollected: number, runStartStep: number, pendingZoneEntry: { zoneId, entry } | null }`
  - `ToastState`: `Descriptor.ConstructedResource(toastStateSchema)('Emberkeep/ToastState')` (saved):
    - `{ code: toastCodeSchema | null, amount: number, expireAt: deadlineSchema(STEP) }` (strictly tagged enum + number, NEVER prose sentences!).
  - `Input`: `Descriptor.TransientResource<InputCapture.SnapshotOf<typeof ControlsInput>>()('Emberkeep/Input')` (filled every tick by `InputCapture.system`).
- **Services**:
  - `ControlsInput = Descriptor.Service<InputCapture.SourceOf<ReturnType<typeof makeControls>>>()('Emberkeep/Controls')`
  - `AudioServiceDesc = Descriptor.Service<AudioService>()('Emberkeep/Audio')` (provided as `createNoopAudioService()` in Node tests/`src/lint.ts` and `createBroughtAudioService()` in browser host).
- **Events** (all concise discriminated unions):
  - `UiIntent = Descriptor.Event<UiIntentPayload>()('Emberkeep/UiIntent')` — host -> sim (`startGame`, `togglePause`, `closeForge`, `openForge`, `buyUpgrade { track }`, `restart`, `interact`, `usePotion`, `returnToTitle`).
  - `AimActionIntent = Descriptor.Event<AimActionPayload>()('Emberkeep/AimAction')` — host mouse world clicks -> sim (`attack { dirX, dirY }`, `shieldSet { held, dirX, dirY }`).
  - `FeedbackEvent = Descriptor.Event<FeedbackPayload>()('Emberkeep/Feedback')` — sim -> view audio & FX (`sword_swing`, `attack_hit`, `shield_block`, `shield_parry`, `player_dash`, `player_damaged`, `enemy_defeated`, `projectile_fired`, `chest_opened`, `key_obtained`, `gate_unlocked`, `potion_used`, `shrine_rested`, `upgrade_purchased`, `level_up`, `zone_changed`, `boss_phase2`, `victory`, `defeat`, `ui_click`, `ui_denied`, `setting_toggled`).
- **Named Schema Binding**:
  ```ts
  const schema = Schema.fragment({
    components: {
      ...Transform2D.fragment.components,
      PlayerTag, EnemyTag, ProjectileTag,
      ActorRenderable, ActorVisual, Collider, Health,
      PlayerStats, PlayerCombatState, EnemyData, EnemyAiState,
      ProjectileRenderable, ProjectileData,
    },
    resources: { Time, Rng, Tuning, WorldProgress, ToastState, Input },
    events: { UiIntent, AimActionIntent, FeedbackEvent },
  });
  type SchemaOf = typeof schema;
  export interface GameSchema extends SchemaOf {}
  const named: GameSchema = schema;
  export const Game = Schema.bind(named, Root);
  ```
- **State Machine (`GameFlow`)**:
  ```ts
  export const GameFlow = Machine.make(
    Game,
    'Emberkeep/GameFlow',
    {
      Title: {},
      Playing: {},
      Forge: {},
      Paused: {},
      Won: {},
      Lost: z.object({ cause: defeatCauseSchema }),
    },
    {
      transitions: {
        Title: ['Playing'],
        Playing: ['Paused', 'Forge', 'Won', 'Lost'],
        Forge: ['Playing', 'Paused'],
        Paused: ['Playing', 'Title'],
        Won: ['Playing', 'Title'],
        Lost: ['Playing', 'Title'],
      },
    },
  );
  ```
- **Entity Scope**:
  - `export const ZoneScope = EntityScope.make(Game, 'Emberkeep/ZoneScope');` — every zone enemy & projectile is spawned into `ZoneScope` so zone transitions and run restarts despawn all active zone entities cleanly with one `commands.despawnScope(ZoneScope)`!

#### Systems & Schedules (`setup` and `update`)

**Conditions:**
- `isPlaying = Condition.inState(GameFlow, 'Playing')`
- `notPlaying = Condition.not(isPlaying)`

**`setup` schedule** (runs once at boot; spawns the initial player in Hearthglen Hamlet so Title screen displays live Hearthglen):
1. `Emberkeep/SpawnInitialWorld` — spawns knight at Hearthglen Shrine courtyard (`PlayerTag`, `Transform2D`, `PreviousTransform2D`, `ActorRenderable`, `ActorVisual`, `Collider`, `Health`, `PlayerStats`, `PlayerCombatState: { _tag: 'idle' }`).
2. `Game.Schedule.applyDeferred()`

**`update` schedule** (runs at fixed `60 Hz`):
1. `Emberkeep/CaptureInput` — `InputCapture.system(Game, { name: 'Emberkeep/CaptureInput', source: ControlsInput, resource: Input })`.
2. `Emberkeep/HandleFlowAndSettings` — reads `Input` + `UiIntent`, writes `GameFlow`, `WorldProgress`, `FeedbackEvent`: handles `Title -> Playing`, `Playing <-> Paused`, `Forge -> Playing`, `Restart` (resets `WorldProgress`, `ToastState`, despawns `ZoneScope` + player, queues fresh run respawn, transitions to `Playing`), `M` (`setting_toggled: 'mute'`), `V` (`setting_toggled: 'reduced_motion'`).
3. `Emberkeep/HandleForgePurchases` (gated `when: [Condition.inState(GameFlow, 'Forge')]`) — reads `Input` (`1`/`2`/`3`), `UiIntent` (`buyUpgrade`), `Tuning`; updates `PlayerStats` & `Health`; emits `upgrade_purchased` or `ui_denied`.
4. `Game.Schedule.applyStateTransitions(flowTransitions)` — commits `GameFlow` transitions cleanly (`onEnter('Playing')` ensures zone entities are spawned if coming from restart).
5. `Emberkeep/AdvanceTime` — `Clock.system(Game, { name: 'Emberkeep/AdvanceTime', resource: Time, hold: [notPlaying] })`.
6. **Playing-only block** (`Game.Schedule.when([isPlaying], ...)`):
   - `Emberkeep/SnapshotPrevTransforms` — copies `Transform2D` -> `PreviousTransform2D` for all moving actors & projectiles at start of tick.
   - `Emberkeep/StepPlayerInputAndMovement` — reads `Input`, `AimActionIntent`, `Tuning`, `WorldProgress`, `Time`; drives `PlayerCombatState` transitions (`idle`, `windup`, `active`, `recover`, `guarding`, `dashing`, `hurt`), sweeps player via `Collide2.moveCircle` against active zone `Box2[]` walls (including locked Crypt Gate / Sanctum Portcullis), checks portal triggers (`pendingZoneEntry`).
   - `Emberkeep/StepPlayerInteract` — handles `E` / `UiIntent('interact')` (Ember Shrine heal/refill/respawn, Blacksmith Forge open -> `GameFlow.transition('Forge')`, Chest open + Crypt Key, Crypt Gate unlock) and `F`/`H`/`UiIntent('usePotion')` (Healing Potion).
   - `Emberkeep/StepEnemyAI` — iterates enemies with `queries.enemies.eachById(...)` (deterministic across archetypes & `Random.draw`!), advances `EnemyAiState` (`idle -> chase -> windup -> active -> recover / staggered`), moves via `Collide2.moveCircle`, spawns arrows / shadow bolts into `ZoneScope`, handles Dark Warden Phase 1/2 cycle & Charge.
   - `Game.Schedule.applyDeferred()` — commits newly spawned projectiles so they step cleanly.
   - `Emberkeep/StepProjectiles` — sweeps projectiles with `Collide2.sweepCircle` against walls and `Collide2.overlapsCircleCircle` against player (evaluating Parry reflect / Guard block / Direct hit) or enemies (if reflected!). Despawns hit/expired projectiles.
   - `Emberkeep/ResolveCombatHits` — resolves player `active` sword arc against enemies (angle + distance + `lastHitAttackSeq`, deals damage + knockback + XP/gold drops + level-up + boss Phase 2 check + boss kill -> `Won`), and enemy `active` melee strikes against player (evaluating Parry stagger / Guard reduction / Armor defense / Direct damage -> `Lost` on `HP === 0`).
   - `Emberkeep/ApplyZoneTransition` — if `WorldProgress.pendingZoneEntry` is set: `commands.despawnScope(ZoneScope)`, updates `WorldProgress.zoneId`, teleports player (writing BOTH `Transform2D` and `PreviousTransform2D` so there is zero 1-frame interpolation streak!), spawns active zone's undefeated enemies into `ZoneScope`, emits `zone_changed`.
   - `Game.Schedule.applyDeferred()`
7. `Game.Schedule.applyStateTransitions(flowTransitions)` — commits `Won` / `Lost` / `Forge` transitions immediately at end of tick.

#### `InspectViewState` (`src/sim/inspector.ts`)

Single read-only projection returning pure plain view data (no ECS references):
- `flow`: `{ tag, defeatCause }`
- `zoneId`, `elapsedSec`, `ticks`, `questStage` (`'find_key' | 'unlock_gate' | 'enter_crypt' | 'slay_warden' | 'victory'`)
- `player`: `{ x, y, facingX, facingY, hp, maxHp, level, xp, nextLevelXp, gold, potions, maxPotions, hasCryptKey, cryptGateUnlocked, bladeTier, armorTier, satchelTier, combatTag, attackDirX, attackDirY, attackProgress, isParryActive, isInvuln, nearbyInteract: { kind, labelId, locked } | null }`
- `boss`: `{ active, hp, maxHp, phase } | null`
- `chests`: `{ id, x, y, opened, isKeyChest }[]` (for current zone)
- `telegraphs`: `{ x, y, kind, dirX, dirY, targetX, targetY, progress }[]` (active enemy windups so view draws crisp ground indicators!)
- `toast`: `{ code, amount } | null`
- `runSummary`: `{ elapsedSec, level, enemiesSlain, parriesLanded, goldCollected }`
- `forge`: `{ gold, bladeTier, bladeCost, armorTier, armorCost, satchelTier, satchelCost }`

#### `SAVE_FINGERPRINT` & `src/lint.ts`

- `makeSimulation(options)` attaches `saves: Snapshot.migrations(SAVE_FINGERPRINT)`.
- Every commit that modifies saved schemas MUST run `pnpm run lint:ritmo`, copy the reported fingerprint into `SAVE_FINGERPRINT` in `src/sim/index.ts`, and re-run `pnpm run check` until `0 warnings, 0 errors`.
- `src/lint.ts` passes `runtime: makeSimulation({ debug: Debug.enable({ hostClock: HostClock.test() }) })` and `schedules: { setup, update }`.

---

### `src/view/` Exact WebGPU-First PixiJS v8 Design

1. **Renderer & Stage Hierarchy (`src/view/index.ts`)**:
   - `createBroughtRenderer({ ...config.renderer, mount: container, resizeTo: container, enable3D: false })` -> canonical layers `background2d` -> `world2d` -> `hudLayer`.
   - Inside `world2d`: `worldCameraRoot` (scaled by integer `pixelScale`, positioned to pixel-snapped camera offset) containing:
     - `tileLayer` (`Container`, rebuilt only when `zoneId` changes or `cryptGateUnlocked` flips)
     - `propLayer` (`Container`, chests, shrine, anvil, braziers)
     - `telegraphLayer` (`Graphics`, redrawn cleanly only when active enemy windups exist)
     - `actorLayer` (`Container`, `sortableChildren = true`, `zIndex = Math.round(y)` — owned by `ActorNodes`)
     - `slashLayer` (`Container`, knight sword arc crescent + shield glow)
     - `projectileLayer` (`Container` — owned by `ProjectileNodes`)
     - `particleLayer` (`ParticleContainer<Particle>`, `dynamicProperties: { position: true, color: true, vertex: true }`)
     - `worldCalloutLayer` (`Container`, pooled floating damage/gold/parry `BitmapText` callouts)
   - Dedicated `NodeRegistry` services (NEVER shared across two `RenderSync.system` calls!):
     - `ActorNodes = Descriptor.Service<NodeRegistry.HierarchicalNodeRegistry<Container>>()('Emberkeep/ActorNodes')` -> `PixiNodeRegistry.make(actorLayer)`
     - `ProjectileNodes = Descriptor.Service<NodeRegistry.HierarchicalNodeRegistry<Container>>()('Emberkeep/ProjectileNodes')` -> `PixiNodeRegistry.make(projectileLayer)`
     - `RenderClock = Descriptor.Service<{ alpha: number }>()('Emberkeep/RenderClock')`
   - `renderSchedule = Game.Schedule(SyncActors, InterpolateActors, SyncProjectiles, InterpolateProjectiles)` ticked inside `FixedLoop.start({ render(alpha) { ... } })` with `renderClock.alpha = alpha` BEFORE `renderer.renderFrame()`.
2. **Integer Pixel Scaling & Zero Letterboxing**:
   - On init and `renderer.app.renderer.on('resize', (w, h) => ...)`:
     - `pixelScale = Math.max(2, Math.min(4, Math.floor(Math.min(w / 256, h / 176))))` (`3×` at `800×600`, `4×` at `1280×720`, `2×` at `640×360`).
     - `worldCameraRoot.scale.set(pixelScale)`.
     - Camera follows player smoothly (`Scalar.decayToward`) clamped to zone bounds `[0..480] × [0..320]` (or centered with dark outer masonry/canopy border if viewport > `480×320`), rounded to whole art pixels before applying screen offset so sprites never shimmer against tiles.
3. **HUD & Overlays (`src/view/hudView.ts`)**:
   - Responsive layout pinned dynamically to `screen.width` and `screen.height`.
   - **`BitmapText`** for every dynamic counter (`HP`, `LV`, `XP`, `GOLD`, `POTIONS`, Boss HP).
   - **`Text`** ONLY for static labels (zone title, quest line, button labels, panel headers) — never mutated unless string changes.
   - **Strictly static text**: zero pulsing, shaking, or animated text loops.
   - Interactive controls set `eventMode = 'static'`, `cursor = 'pointer'`, `pointertap` with `e.stopPropagation()`; passive overlays set `eventMode = 'none'`.
   - Desktop-only **Quit** button wrapped strictly behind `if (isDesktopRuntime())`.
4. **Audio (`src/view/audio.ts`)**:
   - `createBroughtAudioService({ disableAutoPause: true, unlockOnKeyDown: true, volumes: { master: 0.85, music: 0.45, sfx: 0.8, ui: 0.7 } })` + `createProceduralSfx({ audioService })`.
   - Preloads `./audio/village-theme.mp3` and `./audio/battle-theme.mp3` (`channel: 'music', loop: true, streaming: true`).
   - Holds music until the first user gesture (`pointerdown` or `keydown` unlocks AudioContext), then starts the zone-appropriate track (`village`/`woods` -> `village-theme`, `crypt`/`sanctum` -> `battle-theme`).
   - Drains its dedicated `Events.reader(runtime, FeedbackEvent)` each render frame to trigger crisp procedural SFX with pitch variation (`0.94–1.06`).
   - Clean teardown: `renderer.dispose()` (using `destroy({ children: true })`, never `destroy(true)` on shared atlas textures), `Assets.unload('./art/emberkeep-atlas.json')`, `audio.dispose()`, `proceduralSfx.dispose()`, `controls.dispose()`.

---

## 5. Assets & Audio (Fetch & Generation Plan)

### Art Direction & Palette (Endesga 32 Medieval Subset)

- **Grid**: `16×16` art-pixel base tiles & actors; `32×32` Dark Warden boss at strict 1:1 art-pixel density (bigger by art pixels, never upscaled).
- **Lighting & Readability**: Top-left directional highlight, `#181425` crisp actor outlines, quiet low-contrast floors vs high-contrast actors, chests, projectiles, and combat telegraphs.
- **Verified Hex Ramps**:
  - *Stone / Outline / Steel*: `#181425`, `#262b44`, `#3a4466`, `#5a6988`, `#8b9bb4`, `#c0cbdc`, `#ffffff`
  - *Timber / Earth / Bone*: `#3e2731`, `#733e39`, `#b86f50`, `#e4a672`, `#ead4aa`
  - *Ember / Torch / Gold*: `#be4a2f`, `#f77622`, `#feae34`, `#fee761`
  - *Foliage / Moss*: `#193c3e`, `#265c42`, `#3e8948`, `#63c74d`
  - *Combat Signals*: `#a22633` / `#e43b44` (HP ruby / attack telegraph), `#0099db` / `#2ce8f5` (parry / shrine ward), `#68386c` / `#b55088` (Dark Warden arcane)

### Concrete Asset Generation & Fetch Steps

1. **Bespoke 16×16 Pixel-Art Spritesheet Atlas (Generated by `scripts/build-atlas.mjs`)**:
   - Pure Node script (uses built-in `node:zlib` CRC32/deflate PNG writer — zero new npm dependencies) writing:
     - `games/emberkeep/public/art/emberkeep-atlas.png` (`256×256` RGBA PNG, < 40 KB)
     - `games/emberkeep/public/art/emberkeep-atlas.json` (standard PixiJS v8 `Spritesheet` JSON with `scale: "1"`)
   - **Frames baked in `emberkeep-atlas.json`**:
     - *Terrain Tiles (`16×16`)*: `tile_village_cobble`, `tile_village_path`, `tile_village_wall`, `tile_village_water`, `tile_woods_grass`, `tile_woods_dirt`, `tile_woods_tree`, `tile_woods_ruin`, `tile_crypt_floor`, `tile_crypt_cracked`, `tile_crypt_wall`, `tile_crypt_pillar`, `tile_sanctum_floor`, `tile_sanctum_trim`, `tile_sanctum_wall`, `tile_gate_locked`, `tile_gate_open`, `tile_portcullis_locked`.
     - *Props (`16×16`)*: `prop_shrine_0`, `prop_shrine_1`, `prop_anvil`, `prop_brazier_0`, `prop_brazier_1`, `prop_chest_closed`, `prop_chest_open`, `prop_key_chest_closed`, `prop_signpost`, `prop_stairs_up`.
     - *Knight (`16×16`)*: `knight_down_0`, `knight_down_1`, `knight_up_0`, `knight_up_1`, `knight_side_0`, `knight_side_1`, `knight_shield`, `fx_slash_arc` (`24×24`), `fx_parry_ring` (`24×24`).
     - *Enemies (`16×16`)*: `goblin_0`, `goblin_1`, `archer_0`, `archer_1`, `skeleton_0`, `skeleton_1`, `sentinel_0`, `sentinel_1`.
     - *Boss (`32×32`)*: `warden_p1_0`, `warden_p1_1`, `warden_p2_0`, `warden_p2_1`.
     - *Projectiles & Icons (`8×8` / `16×16`)*: `proj_arrow`, `proj_shadow_bolt`, `icon_heart`, `icon_gold`, `icon_potion`, `icon_key`, `icon_sword`, `icon_shield`, `particle_pixel` (`4×4` white square tinted per particle), `ui_panel_9slice` (`24×24` stone-and-iron border for `NineSliceSprite`).
   - Loaded at runtime via `Assets.load('./art/emberkeep-atlas.json')` with `sheet.textureSource.scaleMode = 'nearest'`.

2. **Verified CC0 1.0 Medieval Music (Fetched from OpenGameArt + Transcoded with Local `ffmpeg`)**:
   - Download verified CC0 1.0 MP3s directly (HTTP 200, no login/CAPTCHA):
     - `https://opengameart.org/sites/default/files/The_Old_Tower_Inn.mp3` (RandomMind — *Medieval: The Old Tower Inn*) -> transcode with `ffmpeg -y -i ... -b:a 96k -ac 2 games/emberkeep/public/audio/village-theme.mp3` (~800 KB).
     - `https://opengameart.org/sites/default/files/battle_8.mp3` (RandomMind — *Medieval: Battle*) -> transcode with `ffmpeg -y -i ... -b:a 96k -ac 2 games/emberkeep/public/audio/battle-theme.mp3` (~950 KB).
   - Reference strictly via relative `./audio/village-theme.mp3` and `./audio/battle-theme.mp3` (`channel: 'music', loop: true, streaming: true`).
   - Wrap music loading in `try/catch` so if audio decode ever fails in a restricted headless test environment, the game continues cleanly with zero unhandled rejection.

3. **Procedural Combat & UI SFX (`src/view/audio.ts`)**:
   - Built on `createProceduralSfx({ audioService })` from `brought/audio` + a compact Web Audio white-noise bandpass helper for crisp sword whoosh, metallic shield parry clang, anvil hammer strike, potion gulp, coin sparkle, chest latch, level-up triad, and Dark Warden bass roar. Zero extra binary weight.

### Planned `games/emberkeep/CREDITS.md`

Every asset shipped MUST be listed in `games/emberkeep/CREDITS.md` in the same commit as the asset:

```markdown
# Credits

| Asset | Source | Licence | Author |
| --- | --- | --- | --- |
| Emberkeep 16×16 Pixel-Art Atlas & UI (`public/art/emberkeep-atlas.png`, `emberkeep-atlas.json`) | Original deterministic generator (`scripts/build-atlas.mjs`, Endesga 32 palette) | Original / MIT (project) | Emberkeep (Brought Engine) |
| Emberkeep Procedural Combat & UI SFX (`src/view/audio.ts`) | Original Web Audio synthesis (`brought/audio` `createProceduralSfx`) | Original / MIT (project) | Emberkeep (Brought Engine) |
| Medieval: The Old Tower Inn (`public/audio/village-theme.mp3`) | https://opengameart.org/content/medieval-the-old-tower-inn | CC0 1.0 Universal | RandomMind |
| Medieval: Battle (`public/audio/battle-theme.mp3`) | https://opengameart.org/content/medieval-battle | CC0 1.0 Universal | RandomMind |
```

---

## 6. Juice

Every feedback cue is driven strictly in `src/view/` from `FeedbackEvent` (same event, same tick across visual + audio), parameterized by `tuning.json`, restrained in intensity, and respects both Mute (`M`) and Reduced Motion (`V`, which disables camera shake and hit-stop while preserving flashes, callouts, and combat telegraphs). HUD, menu, and world prompt text remain **100% static**.

| Event (`FeedbackEvent._tag`) | Motion / Scale | Flash / Tint | Particles (`ParticleContainer`) | Camera / Hit-Stop | Audio (Channel & Pitch) | Static UI / Callout | `tuning.json` Key(s) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `sword_swing` | Crescent slash sprite sweep (`0.10s`) | Blade tier tint (`#c0cbdc` -> `#fee761`) | 4 crisp sparks along arc | — | `sfx`: bandpass whoosh (`0.94–1.06`) | — | `player.swordActiveSec` |
| `attack_hit` | Target knockback + brief `1.08×` squash (`0.10s` ease-out) | Target `#ffffff` flash (`0.11s`) | 8–10 ember/stone sparks | Light trauma on Boss hit only | `sfx`: crisp impact thud (`0.94–1.06`) | Static upward-drifting `-DMG` fade | `juice.hitFlashSec`, `juice.calloutDurationSec` |
| `shield_block` | Shield nudge (`2px` back) | `#8b9bb4` glint (`0.09s`) | 6 steel sparks | — | `sfx`: dull iron block (`0.95–1.05`) | Static `BLOCK` drift fade | `juice.hitFlashSec` |
| `shield_parry` | Expanding `#2ce8f5` parry ring (`0.18s`) | `#ffffff` + `#2ce8f5` flash | 14 cyan sparks burst | `0.18` trauma + `3`-frame host hit-stop | `sfx`: bright high metallic ring (`1.00`) | Static `PARRY!` drift fade | `juice.traumaParry`, `juice.hitStopParryFrames` |
| `player_dash` | Subtle stretch along dash dir (`1.10× / 0.92×`) | Brief `#c0cbdc` trail afterimage | 6 floor dust puffs | — | `sfx`: soft air rush (`0.96–1.04`) | — | `player.dashDurationSec` |
| `player_damaged` | Brief knockback (`hurt` state) | Knight `#e43b44` flash (`0.11s`) | 8 ruby hit sparks | `0.28` trauma (off if reduced motion) | `sfx`: heavy low impact (`0.94–1.02`) | Static `-DMG` ruby drift fade | `juice.traumaPlayerHit`, `juice.hitFlashSec` |
| `enemy_defeated` | Smooth scale-down fade (`0.22s`) | Brief `#ead4aa` flash | 12 ash/gold burst motes | `0.35` trauma on Sentinel; `0.55` + `5`-frame hit-stop on Dark Warden | `sfx`: crumble + gold clink (`0.94–1.06`) | Static `+GOLD +XP` drift fade | `juice.traumaBossDeath`, `juice.hitStopBossKillFrames` |
| `projectile_fired` | Brief muzzle spark at archer/boss | — | 3 sparks (`#ead4aa` or `#b55088`) | — | `sfx`: bow twang / arcane hum (`0.95–1.05`) | — | `projectiles.*` |
| `chest_opened` | Lid swaps to `prop_chest_open` | Brief `#fee761` glint | 12 gold motes upward | — | `sfx`: wood creak + bright coin chime | Static `+GOLD` toast & drift | `juice.calloutDurationSec` |
| `key_obtained` | Key icon pop (`1.12× -> 1.0×` ease-out) | `#fee761` flash | 14 golden embers | — | `sfx`: ascending 3-note relic chime | Static toast + HUD Key badge lights up | — |
| `gate_unlocked` | Gate tiles swap to open archway | `#feae34` glow pulse | 12 dust & iron sparks | Light `0.14` rumble | `sfx`: heavy iron grate clank | Static toast + Quest Tracker advances | — |
| `potion_used` | Brief knight scale ease (`1.06×`) | `#63c74d` / `#e43b44` shimmer | 10 rising heal motes | — | `sfx`: bubbling bottle + warm chime | Static `+HP` emerald drift fade | `player.basePotionHeal` |
| `shrine_rested` | Radial `#2ce8f5` / `#feae34` wave from shrine | Warm `#feae34` aura (`0.25s`) | 16 rising shrine embers | — | `sfx`: warm medieval chord arpeggio | Static toast (`Restored at Ember Shrine`) | — |
| `upgrade_purchased` | Anvil spark burst | `#fee761` blade/armor glint | 14 anvil forge sparks | — | `sfx`: crisp blacksmith hammer-on-anvil ring | Forge panel numbers update immediately | `progression.*` |
| `level_up` | Golden ring around knight (`0.30s`) | `#fee761` knight flash | 18 gold sparks rising | — | `sfx`: heroic 4-note medieval fanfare | Static `LEVEL UP!` banner fade (`1.2s`) | `progression.hpPerLevel` |
| `zone_changed` | Short `0.18s` smooth dark curtain fade | — | — | Camera snaps cleanly to entry | `music`: crossfade village <-> battle theme | Static Zone Title updates | — |
| `boss_phase2` | Dark Warden surges (`1.10×`) | `#b55088` arcane flash | 20 violet/ember sparks | `0.35` trauma | `sfx`: deep ominous horn/roar | Boss bar border shifts `#b55088` | `juice.traumaBossHit` |
| `victory` / `defeat` | Smooth panel fade-in (`0.25s`) | — | Victory: 24 golden embers | — | `sfx`: victory fanfare / solemn minor chord | Static Victory / Defeat summary overlay | — |
| `ui_click` / `ui_denied` | — | Button border highlight on hover | — | — | `ui`: soft wooden tick / muted low tap | — | — |

---

## 7. Features, in Build Order (1 Commit per Working Feature)

Run `pnpm run check` (and update `SAVE_FINGERPRINT` whenever saved schemas change) before **every** commit. Stage specific paths under `games/emberkeep/` only.

1. **`games(emberkeep): add data schemas, tuning, and 4-zone medieval maps`**
   - Create `src/data/tuning.json`, `src/data/zones.json`, `src/data/schemas.ts` (`tuningSchema`, `zonesSchema`), update `brought.config.json` & `index.html` background to `#181425`.
   - Implement `src/sim/zones.ts` (pure immutable wall `Box2` merger, portal/interactable/chest/spawn lookups).
   - **Tier 1 test (`tests/zones-data.test.ts`)**: validates `tuning.json` and all 4 zones against Zod schemas, asserts every spawn/chest/portal/interactable sits on a walkable tile with reciprocal portals.

2. **`games(emberkeep): build core ECS schema, GameFlow machine, controls, and movement`**
   - Implement `src/sim/schema.ts`, `src/sim/controls.ts` (`Controls.actions`, `keyBindings`, `padBindings`, `makeControls`), `src/sim/systems/flow.ts` (`AdvanceTime`, `CaptureInput`, `HandleFlowAndSettings`, `SpawnInitialWorld`, `flowTransitions`), `src/sim/systems/player.ts` (`SnapshotPrevTransforms`, `StepPlayerInputAndMovement` with `Collide2.moveCircle` + dash i-frames), `src/sim/inspector.ts`, `src/sim/index.ts` (update `SAVE_FINGERPRINT`), `src/lint.ts`.
   - **Tier 1 test (`tests/sim.test.ts`)**: `Title -> Playing -> Paused -> Playing -> Restart` transitions, `Clock` holds while paused, 8-way wall-sliding movement stops cleanly on `#` walls, dash cooldown & movement burst, determinism & snapshot round-trip.

3. **`games(emberkeep): add sword slash, shield block, timed parry, and potion healing`**
   - Extend `src/sim/systems/player.ts` (`StepPlayerCombat` + `StepPlayerInteract` potion drink) and add `src/sim/systems/combat.ts` (`ResolveCombatHits` base melee & guard/parry math).
   - **Tier 1 test (`tests/combat.test.ts`)**: `PlayerCombatState` transitions (`idle -> windup -> active -> recover`), `attackSeq` prevents double-hitting per swing, shield guard reduces frontal damage by `75%`, timed parry window (`<= 0.20s`) negates damage & enforces `0.35s` rearm cooldown, potion heals up to `maxHp` and rejects full-HP drinks.

4. **`games(emberkeep): add village shrine, blacksmith forge upgrades, chests, and zone portals`**
   - Complete `src/sim/systems/player.ts` (`StepPlayerInteract` for Ember Shrine rest/respawn, Blacksmith Forge open, Chest loot & Crypt Key, locked/unlocked Crypt Gate), `HandleForgePurchases` in `flow.ts`, and `ApplyZoneTransition` (`ZoneScope` despawn/spawn + portal teleport).
   - **Tier 1 test (`tests/progression.test.ts`)**: starter chest loot & no double-open, Crypt Key chest unlocks North Gate permanently, Blacksmith Blade/Armor/Satchel tier costs & stat boosts + insufficient gold denial, Ember Shrine restores HP/potions and clears defeated non-boss spawns while preserving chests & unlocked gate, seamless zone transitions (`village <-> woods`, `village <-> crypt`).

5. **`games(emberkeep): add enemy archetypes, swept projectiles, and XP leveling`**
   - Implement `src/sim/systems/enemies.ts` (`StepEnemyAI` for Goblin Raider, Bone Archer, Crypt Skeleton, Crypt Sentinel; `StepProjectiles` with `Collide2.sweepCircle` wall stop, shield block, and parry arrow reflection) and XP/level-up/gold drop handling in `src/sim/systems/combat.ts`.
   - **Tier 1 test (`tests/combat.test.ts` + `tests/progression.test.ts`)**: deterministic enemy windup -> active -> recover cycles, melee parry staggers attacker (`staggered` state + `+5 XP`), arrow parry reflects projectile back to damage enemies, enemy defeat awards XP/gold and triggers multi-level progression (`+15 maxHp`, `+3 baseAttack`), player reaching `0 HP` transitions to `Lost` with accurate `cause`.

6. **`games(emberkeep): add two-phase Dark Warden boss and victory flow`**
   - Extend `src/sim/systems/enemies.ts` & `src/sim/systems/combat.ts` with Dark Warden Phase 1 (Heavy Cleave + 3-bolt Shadow Volley) and Phase 2 (`< 50% HP`: `BossPhaseChanged`, 5-bolt Volley + Warden Charge + wall recovery), Sanctum portcullis lock on entry, and boss kill -> `Won` transition.
   - **Tier 1 test (`tests/zones-boss.test.ts` & `tests/determinism.test.ts`)**: Sanctum seals on entry, Warden transitions cleanly to Phase 2 below 50% HP, Charge hits & recovers, slaying Warden transitions to `Won`, full multi-zone scripted playthrough passes `verifyDeterminism` (`checkEveryTick: true`) and mid-combat `assertSnapshotRoundTrip`.

7. **`games(emberkeep): generate Endesga 32 pixel-art atlas and fetch CC0 medieval music`**
   - Author `scripts/build-atlas.mjs` and generate `public/art/emberkeep-atlas.png` + `public/art/emberkeep-atlas.json`.
   - Fetch verified CC0 1.0 OpenGameArt tracks (`The_Old_Tower_Inn.mp3` & `battle_8.mp3`), transcode via `ffmpeg` to compact 96 kbps `public/audio/village-theme.mp3` & `public/audio/battle-theme.mp3`.
   - Create `games/emberkeep/CREDITS.md` with exact attribution lines.

8. **`games(emberkeep): implement WebGPU-first PixiJS v8 world renderer, RenderSync, and camera`**
   - Implement `src/view/assets.ts`, `src/view/wording.ts`, and `src/view/worldView.ts` (tilemap + prop builder, flickering braziers, dedicated `ActorNodes` & `ProjectileNodes` `PixiNodeRegistry`s, `RenderSync.system` + `RenderSync.interpolate`, telegraph ground indicators, knight sword arc, integer pixel scaling `2×–4×`, pixel-snapped damped camera, world pointer click -> `AimActionIntent`).

9. **`games(emberkeep): implement responsive HUD, Blacksmith Forge UI, Juice FX, and hybrid audio`**
   - Implement `src/view/hudView.ts` (`BitmapText` counters, static quest/zone/boss bars, static Title/Forge/Pause/Won/Lost overlays, `isDesktopRuntime()` Quit guard), `src/view/fxView.ts` (pooled `ParticleContainer`, static upward-drifting callouts, sparing hit-stop & reduced-motion toggle), `src/view/audio.ts` (gesture-unlocked `createBroughtAudioService` + `createProceduralSfx` SFX & zone music switching), and wire everything in `src/view/index.ts` & `src/main.ts`.

10. **`games(emberkeep): verify Web build, quick browser sanity QA, and capture cover.png`**
    - Run `pnpm run check`, `pnpm exec brought doctor`, `pnpm exec brought build`.
    - Run Tier 2 quick Playwright WebGPU Chromium sanity check against `dist-web/` (assert HTTP 200, 0 console/page/404 errors, backend `'webgpu'` or `'webgl'`, start game -> move/slash updates scene/HUD), inspect 1–2 quick screenshots, and capture a crisp 16:9 `games/emberkeep/cover.png` (`1280×720`) showing live Hearthglen/combat action with clean static HUD.

---

## 8. Verification & Publish Plan

### Tier 1 — Exhaustive Headless ECS Verification (`vitest run` in Node)

Run on every commit via `pnpm run check` (`tsc --noEmit` + `oxlint --type-aware` + `ritmo-devtools lint src/lint.ts` + `vitest run`). Zero DOM/Pixi/`brought/audio` imports; uses `brought/testing` + `Keyboard.scripted` + `Events.send` + `createNoopAudioService()`:

| Test File | Coverage |
| --- | --- |
| `tests/zones-data.test.ts` | Validates `tuning.json` and `zones.json` Zod schemas, verifies all 4 grids (`30×20`), walkable spawns/chests/portals, reciprocal zone links. |
| `tests/sim.test.ts` | Boot, `GameFlow` state transitions (`Title -> Playing <-> Paused -> Restart`), `Clock` hold while paused/forge, wall-sliding `Collide2.moveCircle`, dash velocity/i-frames/cooldown, `M`/`V` setting events. |
| `tests/combat.test.ts` | Sword arc hit & `attackSeq` single-hit guarantee, shield block 75% mitigation, timed parry window & `0.35s` cooldown, parry stagger + arrow reflection, potion healing & full-HP guard, defeat cause tracking (`Lost`). |
| `tests/progression.test.ts` | Chest opening & persistence, Crypt Key pickup & North Gate unlock, Blacksmith Blade/Armor/Satchel tier upgrades & insufficient-gold rejection, Ember Shrine heal/refill/mob respawn without resetting chests/key, XP & Level 1–6 stat growth. |
| `tests/zones-boss.test.ts` | Portal traversal across all 4 zones, Sanctum portcullis lock, Dark Warden Phase 1 -> Phase 2 (`< 50% HP`) transition, Charge & Volley behavior, Warden defeat -> `Won` transition & run summary accuracy. |
| `tests/determinism.test.ts` | `verifyDeterminism` (`checkEveryTick: true`, `verifySnapshotRoundTrip: true`) over a multi-hundred-tick scripted combat + chest + forge + zone transition run, plus mid-combat `assertSnapshotRoundTrip` verifying post-restore ticks stay bit-identical. |

### Tier 2 — Quick Browser Sanity QA (Playwright Chromium, NOT a Full Playthrough)

Launch Playwright Chromium with `BROUGHT_WEBGPU_CHROMIUM_ARGS` (`['--enable-gpu', '--enable-unsafe-webgpu']`) against a local static server serving `games/emberkeep/dist-web/`:
1. Assert HTTP `200`, zero `console.error`, zero `pageerror`, zero failed/404 network requests (verifying strictly relative `./art/...` and `./audio/...` paths).
2. Assert active renderer backend is `'webgpu'` or `'webgl'` (NEVER `'canvas'`), and canvas fills viewport cleanly at `800×600` and `1280×720` with zero letterboxing.
3. Click **Play** (or press `Enter`) to enter Hearthglen Hamlet, send brief movement (`KeyD`) + sword slash (`Space`), verify visible scene & HUD update.
4. Capture and visually inspect 1–2 quick screenshots (Title / Gameplay + HUD) to confirm sharp nearest-neighbor pixel art, legible static `BitmapText` HUD, and zero visual glitches, and save a crisp 16:9 **`games/emberkeep/cover.png`** (`1280×720`).

### Publish & Live Verification (Planner Final Gate — Step 8)

From `D:\personal\games\brought-games`:

```powershell
# 1. Final gate inside games/emberkeep
Set-Location D:\personal\games\brought-games\games\emberkeep
pnpm exec brought doctor
pnpm run check
pnpm exec brought build

# 2. Publish to site/games/emberkeep/ & update site/games.json
Set-Location D:\personal\games\brought-games
node scripts/publish-game.mjs games/emberkeep --build
pnpm run validate

# 3. Quick local subpath sanity check (http://127.0.0.1:4173/brought-games/ -> Play -> /brought-games/games/emberkeep/)
pnpm run preview

# 4. Commit specific paths, push, and watch Pages deploy
git add games/emberkeep site/games/emberkeep site/games.json
git commit -m "games(emberkeep): publish Emberkeep"
git push origin main
$runId = gh run list -R bratyxd/brought-games -L 1 --json databaseId -q ".[0].databaseId"
gh run watch $runId -R bratyxd/brought-games --exit-status
```

Finally verify `https://bratyxd.github.io/brought-games/games/emberkeep/` returns HTTP 200.

---

## Deviations

1. **Gamepad Bumper Button Names (`src/sim/controls.ts`)**: `@typeonce/ritmo-browser@0.30.0` `Gamepad.buttonNames` uses `'rightBumper'` / `'leftBumper'` (rather than `'rightShoulder'` / `'leftShoulder'`), and `Controls.actions().merge(...)` covers all actions cleanly across keyboard and gamepad without `lacking` warnings.
2. **Simulation Lint Coverage for `src/data/**` (`.oxlintrc.json`)**: Added `"src/data/**"` alongside `"src/sim/**"` in the flat `.oxlintrc.json` simulation override so `ritmo-devtools lint src/lint.ts` validates simulation coverage for imported JSON/Zod schema modules (`src/data/schemas.ts`, `tuning.json`, `zones.json`).
3. **Node 24 JSON Import Attributes (`src/sim/zones.ts`, `src/main.ts`, `tests/zones-data.test.ts`)**: Added standard ESM `with { type: 'json' }` attributes on `.json` imports required by Node 24's ESM loader used by `ritmo-devtools lint`.
4. **Inline SVG Favicon (`index.html`)**: Added an inline `data:image/svg+xml` ember-shield favicon in `index.html` so browsers never emit a `/favicon.ico` 404 console error under local or subpath static hosting.
5. **Chest Potions Overcap Safety (`src/sim/systems/player.ts`)**: Chest potion pickups (`+1 Potion` from Starter Chest / Crypt East Chest) add directly to `PlayerStats.potions` rather than discarding when already at `maxPotions`, while Ember Shrine restores `Math.max(potions, maxPotions)` so opening the Starter Chest at full satchel never wastes loot.
6. **Web Audio Music Decode (`src/view/audio.ts`)**: Loaded the compact 96 kbps MP3 themes (`village-theme.mp3` 1.2 MB, `battle-theme.mp3` 0.95 MB) via standard Web Audio (`streaming: false`) instead of HTML `<audio>` range streaming so looping is gapless and Chromium never emits spurious `net::ERR_ABORTED` media range probes.
