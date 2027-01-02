# Riftblade — Architecture & Implementation Plan

> **Wave 2 Parallel Ownership Contract (Zero File Collisions)**
> - **`@sim-dev`** owns exclusively: `src/data/**`, `src/sim/**`, `tests/**` (and `src/lint.ts` only if `SAVE_FINGERPRINT` or sim exports change; keep `ViewStateSnapshot`, `HostIntentEvent`, `CombatFeedbackEvent`, `SfxEvent`, `SimLogEventDescriptor`, `Renderable3DKind`, and `createSimulation` backwards-compatible!).
> - **`@view-dev`** owns exclusively: `src/view/**`, `src/main.ts`, `index.html`, and `cover.png` (captured during Tier 2 browser QA).
> - **Read-only in Wave 2**: `public/**`, `CREDITS.md`, `brought.config.json`, `vite.config.ts`, `package.json`, `game-meta.json` (already verified and committed in Wave 1).

---

## 1. Brief

**User brief (word for word):**
> "create an action rpg with stylized 3d graphics and cool mechanics"

**Binding Acceptance Checklist:**
1. **Action RPG Genre**: Real-time 3D directional combat with responsive melee combos, dodges, healing flasks, XP/leveling stat progression, build-shaping relic/rune upgrades, distinct enemy archetypes, and a multi-phase boss climax.
2. **Stylized 3D Graphics (`brought/render3d` + `@pixi/3d`)**: Cohesive sunlit low-poly fantasy **Sunlit Sunken Citadel** aesthetic with 5 rigged & animated CC0 3D characters (`hero_riftblade`, `enemy_stalker`, `enemy_caster`, `enemy_brute`, `boss_rift_warden`), bespoke crystalline `riftblade.glb` greatsword, modular sandstone ruins/pillars/gates/shrines/braziers/foliage, warm golden-hour directional sunlight with shadows + ACES tone mapping + hemisphere fill + emissive cyan/amber VFX + crisp ground attack telegraphs.
3. **Cool Cohesive Signature Mechanics**:
   - **3-Hit Directional Melee Combo + Hold-to-Charge Rift Cleave** with `ActionBuffer` input buffering and forward lunge momentum.
   - **Spectral Riftblade Throw + Dual Follow-Up**: Throw a piercing tethered blade that marks enemies with **Rift Tether** and plants as a glowing **Rift Anchor**; choose between **Warp-Strike** (i-frame blink to the blade detonating a Poise-shredding **Rift Nova**) or **Recall-Rip** (yank the blade back through all enemies, rupturing Tether marks for critical damage, inward pull, and Aether recovery).
   - **Perfect-Dodge Chrono-Break**: Dashing (`i-frames`) or Warp-Striking through an active enemy attack/telegraph triggers deterministic enemy bullet-time (`1/3` enemy tick cadence while hero stays 100% speed), refreshes Riftblade/Dash cooldowns, restores Aether, and empowers the next hit as a guaranteed **Rift Critical**.
   - **Poise / Stagger Break & Rift Execution**: Heavy attacks, Charged Cleaves, Warp-Strike Novas, and Recall-Rips drain enemy Poise; breaking Poise stuns the foe (`1.75×` damage taken) and allows a shockwave **Rift Execution** finisher that refunds Aether and Flask charge.
   - **3 Seamless Interconnected Zones + 1-of-3 Rune Shrines + Multi-Phase Boss**: Walk across unlocked runic arch gates from **Sunlit Causeway** -> **Shattered Cloister** -> **Sanctum of the Rift Warden**, claim 2 **Rune Shrines** (1-of-3 build-changing relics from 6 curated runes), and defeat the 2-phase **Rift Warden** boss.
4. **Brought Engine Compliance**:
   - Strict 2-layer `src/sim/` <- `src/view/` headless determinism (`pnpm run check`, `pnpm exec brought doctor`, `pnpm exec brought scan src/sim/index.ts` all exit 0).
   - WebGPU-first (`preference: ['webgpu', 'webgl']`, never `'canvas'`), VSync on by default (`FixedLoop` + `RenderSync.interpolate`, `autoUpdate: false` on all 3D models/animators/particles), static HUD text by default, strictly relative `./` asset paths (`web.base: './'`, `outDir: 'dist-web'`).
   - Full **Mouse+Keyboard**, **Keyboard-Only**, and **Gamepad / Steam Deck** parity (`Controls` + `STEAMDECK_GLYPHS`), `visibilitychange` + `pagehide` + `beforeunload` lifecycle hooks, opt-in worker-offloaded `brought/save` (settings + run profile + snapshot slot, zero raw `localStorage` game saves), and opt-in `brought/logging` (`SimLogEventSchema` + redacted diagnostics).

---

## 2. Design

### Core Gameplay Loop
Explore three connected sunlit stone courtyards of the **Sunken Citadel** as the Riftblade Knight. Weave 3-hit directional sword combos and hold-charged Rift Cleaves with your signature **Spectral Riftblade**: hurl it through packs or behind heavy tower-shielded brutes to plant a glowing **Rift Anchor**, then either **Recall-Rip** it back to rupture every tethered enemy for critical damage and Aether, or **Warp-Strike** straight to the anchor in i-frames to detonate a Poise-shredding **Rift Nova**. Time **Rift Dashes** through glowing ground telegraphs to trigger **Chrono-Break** slow-time and guaranteed Rift Crits, shatter enemy Poise to unleash shockwave **Rift Executions**, absorb magnetized Rift Shards to level up, claim build-defining 1-of-3 **Rune Shrine** relics after clearing each courtyard, and conquer the 2-phase **Rift Warden** in the northern Sanctum.

### Controls (Gamepad + Keyboard + Mouse + Steam Deck Parity)

| Action | Mouse + Keyboard | Keyboard-Only | Gamepad / Steam Deck |
| --- | --- | --- | --- |
| **Move** | `WASD` / Arrow Keys | `WASD` / Arrow Keys | Left Stick / D-Pad |
| **Aim** | Mouse Cursor (3D ground plane) | Facing + Soft Lock-On Cone | Right Stick (or Move Facing) |
| **Melee Combo (3-hit) / Hold: Charged Cleave** | Left Click (tap / hold) | `J` (tap / hold) | `X` (`west`) / `RT` (`rightTrigger`) |
| **Throw Riftblade / Recall-Rip (when planted)** | Right Click | `K` | `RB` (`rightBumper`) |
| **Warp-Strike (blink to blade / lunge if stowed)** | `Q` | `Q` / `L` | `LB` (`leftBumper`) / `LT` (`leftTrigger`) |
| **Rift Dash (i-frames + Chrono-Break)** | `Space` / `Shift` | `Space` / `Shift` | `A` (`south`) |
| **Aether Flask (Heal)** | `F` / `H` | `F` / `H` | `Y` (`north`) |
| **Interact (Rune Shrine)** | `E` | `E` | `B` (`east`) |
| **Pick Shrine Rune (in Shrine Modal)** | Click card or `1` / `2` / `3` | `1` / `2` / `3` | D-Pad Left / Up / Right or Focus + `A` |
| **Pause / Resume** | `P` / `Esc` | `P` / `Esc` | `Start` / `Menu` |
| **Start / Confirm / Restart (on End Screen)** | Click / `Enter` / `R` | `Enter` / `R` | `A` (`south`) / `Select` (`View`) |
| **Audio Mute / Reduced Motion** | `M` / `V` | `M` / `V` | Pause Menu Toggles |

Prompt glyphs resolve dynamically via `createInputPromptResolver` (`brought/render`) with full `'steamdeck'` (`STEAMDECK_GLYPHS`), `'xbox'`, `'playstation'`, `'switch'`, and `'keyboard'` support driven by `ViewStateSnapshot.lastInputDevice` + `detectGamepadDevice`.

### Win, Lose, Pause, Restart & Screen Flow
- **Screen Flow (`GameFlow` `Machine.make` with explicit compile-time `transitions`)**:
  - `Title` -> `Playing` (press Start / `Enter` / `LMB` / Gamepad `A`; live sunlit 3D Citadel scene already visible behind a clean minimal title card with **Play**, **Continue Run** if a saved slot exists, and compact control hints).
  - `Playing` <-> `Paused` (`P` / `Esc` / `Start` / tab `visibilitychange`; shows static Pause panel with Resume, Restart Run, Save Slot, Mute/Volume, Reduced Motion toggle, Copy Diagnostics, and Desktop-only Quit behind `isDesktopRuntime()`).
  - `Playing` <-> `ShrineChoice` (interacting with an unlocked Rune Shrine via `E`/`B` pauses gameplay clock and opens the 1-of-3 Relic card panel; picking card 1/2/3 applies the rune, heals 35% Max HP, refills 1 Flask, and resumes `Playing`).
  - `Playing` -> `Victory` (defeating the **Rift Warden** boss in Zone 2 triggers boss dissolve + victory summary with Run Time, Level, Kills, Chrono-Breaks, Poise Breaks, Rift Ruptures, Runes collected, Personal Best time persisted via `brought/save`, and one-press **Play Again** (`R` / button) or **Title**).
  - `Playing` -> `Defeat` (Hero HP reaching `0` enters `HeroCombatState: 'Dead'` for a `0.75s` beat so the fatal hit stays visible, then transitions to `Defeat` with cause summary + one-press **Try Again** (`R` / button) or **Title**).
- **Clean Restart Rule**: Restarting resets the ECS runtime deterministically via fresh initial resources + `setup` (or in-sim `ResetRun` transition clearing enemies/projectiles/telegraphs/shards and resetting hero/blade/shrines/gates/director) so zero stale entities or timers ever leak between runs.

### Zone Progression & Encounter Pacing
1. **Zone 0 — Sunlit Causeway** (`z ∈ [-14, +10]`, `x ∈ [-11, +11]`, 2 symmetrical sandstone pillars):
   - *Wave 0a*: 3 **Wraith Stalkers** (`enemy_stalker.glb`) — teaches directional 3-hit combo, dash, and Riftblade throw/recall.
   - *Wave 0b*: 2 **Wraith Stalkers** + 2 **Ember Casters** (`enemy_caster.glb`) — teaches ranged telegraph dodging (Chrono-Break) and Warp-Strike gap-closing.
   - *Reward*: **Rune Shrine #1** unlocks at `(0, -10.5)` and North Arch Gate (`z = -14`) opens onto the Causeway Bridge.
2. **Zone 1 — Shattered Cloister** (`z ∈ [-48, -22]`, `x ∈ [-13, +13]`, 4 ruined cover pillars):
   - *Wave 1a*: 1 **Ironbound Sentinel** (`enemy_brute.glb`, frontal tower shield mitigates frontal hits by 75% — explicitly rewards throwing Riftblade behind it and Warp-Striking or Recall-Ripping its exposed back!) + 2 **Wraith Stalkers** + 1 **Ember Caster**.
   - *Wave 1b*: 2 **Ironbound Sentinels** + 2 **Ember Casters** + 2 **Wraith Stalkers**.
   - *Reward*: **Rune Shrine #2** unlocks at `(0, -44.5)` and Grand Sanctum Arch Gate (`z = -48`) opens onto the Sanctum Bridge.
3. **Zone 2 — Sanctum of the Rift Warden** (`z ∈ [-84, -56]`, `x ∈ [-15, +15]`, 4 monolith pillars):
   - Crossing `z <= -58` awakens **The Rift Warden** (`boss_rift_warden.glb`, 580 HP, 165 Poise) and crossfades music from `bgm-citadel.mp3` to `bgm-boss.mp3`.
   - *Phase 1 (100%–55% HP)*: Cycles between **Sweeping Cleave Cone** (`cone` telegraph), **Shatter Leap Slam** (`circle` telegraph tracking hero position at windup start), and **5-Bolt Void Fan** (`projectile_enemy`).
   - *Phase 2 (<55% HP — Rift Awakening)*: Emits an Arena Shockwave, restores 50% Poise, summons 2 **Wraith Stalkers** once, and adds **Cross-Arena Rift Beam Lanes** (`line` telegraphs) + faster attack cadence.

### Curated 1-of-3 Rune Shrine Pool (6 Relics)
1. **Twin Echo (`twin_echo`)**: Recall-Rip leaves a crackling Rift Echo at the blade's anchor point that detonates after `0.45s` (`1.25×` ATK, `36` Poise, radius `3.4`).
2. **Chrono Edge (`chrono_edge`)**: Chrono-Break lasts `+50%` longer (`2.7s`), grants `+25%` move speed during Chrono-Break, and adds `+35%` Rift Crit bonus damage.
3. **Shatterstep (`shatterstep`)**: Warp-Strike Rift Nova gains `+45%` radius and `+60%` Poise damage (instantly breaking light enemies' poise).
4. **Siphon Tether (`siphon_tether`)**: Every enemy ruptured by Recall-Rip heals `12%` Max HP and restores `+15` extra Aether.
5. **Gale Cleave (`gale_cleave`)**: 3rd combo finisher and Charged Rift Cleave launch a piercing cyan crescent wave (`range 9.5`, `0.95×` ATK, `20` Poise).
6. **Iron Aegis (`iron_aegis`)**: `+35` Max HP, `+1` Max Flask Charge (immediately granted), and Charged Rift Cleave grants Hyper-Armor (`40%` damage reduction, immune to hitstun).

### Genre References & Assumptions
- **Inspired By (mechanics/mood only — 100% original title, world, layout, and assets)**:
  - *Hades* (Supergiant Games): crisp isometric-angled ARPG combat cadence, clear attack telegraphs, dash i-frames, and curated 1-of-3 boon/relic build choices.
  - *Final Fantasy XV* / *Hyper Light Drifter* / *God of War*: weapon-throw warp-strike / recall spatial combat loop and shield-flanking tactics.
  - *Bayonetta* / *Breath of the Wild*: perfect-dodge bullet-time ("Chrono-Break") rewarding aggressive evasion.
  - *Elden Ring* / *Sekiro*: visible enemy Poise bar with Stagger Break -> Execution payoff.
- **Assumptions** (documented in `README.md`):
  - Single-player offline-first 3D ARPG (no netcode needed; Steamworks optional/disabled by default while preserving `createSteamService()` zero-throw parity).
  - Angled fixed-yaw perspective chase camera (`pitch ≈ 0.84 rad / 48°`, `distance ≈ 14.5`, smooth damping via `createChaseCamera3D`) so combat readability, ground telegraphs, and mouse raycast aiming feel effortless at both `800×600` and `1280×720+`.
  - **No Rapier3D (`--physics`)**: Deterministic `SpatialHash3D` + XZ cylinder/arena/pillar slide collision was chosen intentionally over `@dimforge/rapier3d-compat` because ARPG combat demands instant zero-sponginess dash/warp-strike i-frame phasing, exact cleave cone/arc hitboxes, zero physics-solver snagging, zero 2 MB WASM payload overhead on GitHub Pages, and trivial `Snapshot.save`/`restore` round-trips.
  - Pure Web Audio procedural SFX (`createProceduralSfx()`) paired with 2 CC0 1.0 stereo MP3 BGM loops (`bgm-citadel.mp3`, `bgm-boss.mp3`) for crisp, pitch-varied audio within a lean ~6 MB total web footprint.

---

## 3. Data, Tuning, Config & Opt-In Subsystems

### `brought.config.json` & `game-meta.json`
- `brought.config.json`: `id: "riftblade"`, `name: "Riftblade"`, `targetFps: 60`, `renderer.preference: ["webgpu", "webgl"]`, `antialias: true`, `web: { base: "./", outDir: "dist-web" }`, `desktop: { windowMode: "borderless", width: 1280, height: 720, toggleFullscreenKey: "F11" }`, `logging: { level: "info", maxEntries: 2000, redact: true }`, `save: { namespace: "riftblade", defaultCompression: "gzip", backupOnWrite: true }`.
- `vite.config.ts`: `defineConfig(broughtViteConfig())`.
- `game-meta.json`: `slug: "riftblade"`, `title: "Riftblade"`, concise description, tags `["3d", "action-rpg", "rpg", "combat", "stylized", "webgpu"]`, full controls string, `cover: "cover.png"`.

### Tuning & Data (`src/data/tuning.json` + `src/sim/tuning.ts`)
- Every single gameplay number lives in `src/data/tuning.json` and is validated by Zod 4 `GameTuningSchema` (`src/sim/tuning.ts`) decoded into the `Tuning` `Descriptor.ConstructedResource`. Zero hardcoded gameplay numbers inside systems:
  - `hero` (speeds, radii, base stats, dash/charge/combo/buffer/coyote timings, soft-aim cone)
  - `combo` (4-entry tuple for Hit 1, Hit 2, Hit 3 Finisher, Hit 4 Charged Cleave: windup/active/recovery/damageMult/poise/range/arc/lunge/aether/knockback)
  - `riftblade` (throw/recall speed, maxRange, plantDurationSec, damage/rupture multipliers, tether duration, warp nova radius/damage/poise, stowed lunge fallback)
  - `chrono` (durationSec, integer `enemyTimeUnitsNormal: 3` vs `enemyTimeUnitsChrono: 1`, crit multipliers, aether restore, dodge detection padding)
  - `poise` (stagger duration, multipliers, execution shockwave, regen delay/rate)
  - `progression` (XP curve, per-level HP/ATK/Aether gains, flask progress, shard magnet/collect radii, shrine heal)
  - `runes` (exact numeric parameters for all 6 runes)
  - `enemies` (`stalker`, `caster`, `sentinel`, `boss` full stats & timings)
  - `arena` (spawn coordinates, 3 zone rectangles, 2 bridges, 2 arch gates, 2 shrines, 10 cover pillars)
  - `juice` (view-side hit flash durations, hit-stop ms, camera trauma values, particle counts, audio pitch jitter)

### Opt-In Subsystems: Save (`--save`), Logging (`--logging`), Audio (`--audio`)
- **`brought/save` (`--save`) — ENABLED**:
  - Uses `createAutoSaveStore({ namespace: 'riftblade' })` + `createUnifiedSaveSystem({ store, worker: true, defaultCompression: 'gzip', createBackupByDefault: true })` + `createGameSaveCoordinator(...)`.
  - **Lane A (`settings.json`, raw JSON + `.bak`)**: Zod-validated `RiftbladeSettingsSchema` (`masterVolume`, `musicVolume`, `sfxVolume`, `muted`, `reducedMotion`, `shakeScale`).
  - **Lane B (`liveops.bsav`, CRC32 + gzip `SaveSlotEnvelope`)**: Zod-validated `RiftbladeProfileSchema` (`runsStarted`, `runsWon`, `bestRunSeconds`, `totalKills`, `totalChronoBreaks`, `totalPoiseBreaks`).
  - **Lane B (`slot_autosave.bsav`, Ritmo `Snapshot.save` / `Snapshot.restore`)**: Manual save from Pause Menu + fast automatic checkpoint save on Rune Shrine completion (`includeChecksum: false` for non-blocking autosaves, keeping full BSAV CRC32 integrity + `.bak` recovery + `SAVE_FINGERPRINT` schema pinning via `Snapshot.migrations(SAVE_FINGERPRINT)`).
  - ZERO raw `localStorage` game saves anywhere.
- **`brought/logging` (`--logging`) — ENABLED**:
  - `createBroughtLogger` with `createConsoleSink`, `createDesktopIpcSink`, `installGlobalErrorCapture`, and `drainSimLogEvents(simLogReader, logger.child('sim'))` consuming `SimLogEventDescriptor` milestones emitted by `src/sim/` (`Run started`, `Zone cleared`, `Shrine rune picked`, `Boss phase 2`, `Victory`, `Defeat`).
  - Exposes Pause-menu **"Copy Diagnostics"** button (and `globalThis.__broughtExportDiagnostics`) wired to `exportDiagnosticBundle` + `formatDiagnosticSummaryText` + `downloadDiagnosticBundleInBrowser` / `saveDiagnosticBundleToDesktop`.
  - Disposes `logger` **last** during `cleanup()`.
- **`brought/steam` (`--steam`) — NOT ENABLED (Zero-Throw Web Parity Ready)**:
  - Desktop/Steam UI controls (e.g. Quit button in Pause menu) are cleanly guarded behind `isDesktopRuntime()` / `isSteamRuntime()` from `brought/core`.

---

## 4. Strict 2-Layer Architecture (`src/sim/` <- `src/view/`)

### Layer 1: `src/sim/` (100% Pure Deterministic Ritmo ECS — Owned by `@sim-dev`)
Allowed imports: `brought/core` and local `src/sim/**` + `src/data/*.json` (using `with { type: 'json' }` import attribute for Node 24 ESM compatibility!). Flat `.oxlintrc.json` covers both `src/sim/**` and `src/data/**` with all 22 `ritmo/*` rules and all 10 blocked host packages.

**Committed Shared Contract (`src/sim/schema.ts`, `src/sim/events.ts`, `src/sim/tuning.ts`, `src/sim/index.ts`):**
- **Clocks**: `gameClock = createBroughtClock(60, 'Game/Time')` (held whenever `GameFlow !== 'Playing'`) and `uiClock = createBroughtClock(60, 'Game/UiTime')` (always ticks). Dynamic tuning durations use `durationFromSec(sec)` / `deadlineAfter(time, sec)` backed by `Clock.durationRaw(gameClock.step, sec)`.
- **Controls (`Controls.actions`)**:
  - `buttons`: `attack`, `riftThrow`, `warpStrike`, `dash`, `flask`, `interact`, `pause`, `confirm`, `restart`, `choice1`, `choice2`, `choice3`; `vectors`: `move`.
  - Merged via `Actions.merge({ desktop: Actions.group({ keyboard, pointer }), gamepad })`; right-stick aim read from `input.devices.gamepad.right`; mouse ground-plane aim delivered via `HostIntentEvent { _tag: 'SetAimPoint', x, z }`.
- **State Machine (`GameFlow` via `Machine.make`)**:
  - `Title`, `Playing`, `Paused`, `ShrineChoice`, `Victory`, `Defeat` with strict compile-time `transitions`.
  - Read via `Game.System.machine(GameFlow)`; transition via `Game.System.nextState(GameFlow)` -> `nextMachines.flow.transition({ from, to })`, committed at `Game.Schedule.applyStateTransitions()`.
- **Core Components & `Descriptor.EntityState`s**:
  - `transform3D = createTransform3DFragment('Game')` (`Transform3D`, `PreviousTransform3D`)
  - `Renderable3D`, `Velocity3D`, `ColliderCylinder`, `Health`, `Poise`, `RiftTetherMark`
  - `HeroTag`, `HeroCombatState` (`Idle`, `Charging`, `Attacking`, `Dashing`, `WarpStriking`, `Hitstun`, `Dead` + explicit `transitions`), `PlayerProgression`
  - `Riftblade`, `RiftbladeState` (`Stowed`, `Flying`, `Planted`, `Recalling` + explicit `transitions`)
  - `Enemy`, `EnemyState` (`Idle`, `Chase`, `Windup`, `Active`, `Recovery`, `Staggered`, `Dead` + explicit `transitions`)
  - `Projectile`, `Telegraph`, `XpShard`, `RuneShrine`, `RiftEcho`, `ZoneGate`, `Obstacle`
- **Resources**: `Time`, `UiTime`, `TickCount`, `Rng` (`Random.codec`), `Tuning` (`GameTuningSchema`), `Director`, `Input` (transient).
- **Events**: `SfxEvent`, `CombatFeedbackEvent`, `HostIntentEvent` (listed in `src/lint.ts` `hostEvents`), `SimLogEventDescriptor` (listed in `src/lint.ts` `hostReads` alongside `CombatFeedbackEvent`).
- **Deterministic Chrono-Break Math (Zero Float Timers)**:
  - Enemy windup/active/recovery/cooldown progress uses integer `phaseUnits` (`z.int().min(0)`) advancing by `tuning.chrono.enemyTimeUnitsChrono` (`1`) when `Director.chronoUntil` is active vs `tuning.chrono.enemyTimeUnitsNormal` (`3`) normally, against `phaseTargetUnits = steps * 3`. Enemy movement and enemy projectile velocities multiply deterministically by `1/3` during Chrono-Break.
- **Spatial Broadphase & Arena Collision (`src/sim/arena.ts`)**:
  - Uses `SpatialHash3D` (`createSpatialHash3D(4)`) rebuilt deterministically each tick (local to collision/combat systems, zero module state) + analytic point/circle containment against the unlocked Zone rectangles, Bridges, closed ZoneGates, and Pillar circles (smooth tangential slide, zero tunneling, deterministic resolution).
- **Simulation Module Split (`@sim-dev`)**:
  - `src/sim/arena.ts`: Pure deterministic arena containment, pillar slide resolution, ray-vs-pillar / line-vs-circle helpers, wave spawn tables for Zones 0, 1, 2.
  - `src/sim/combat.ts`: Pure helpers for melee arc checks, shield frontal-dot checks (`Ops.cos`/`Ops.sin`/`vec3Dot`), poise break & execution math, Chrono-Break dodge intersection checks, rune effect modifiers.
  - `src/sim/enemies.ts`: Systems for Zone wave director, Boss Awakening & Phase 2 transition, Enemy AI (`stalker`, `caster`, `sentinel`, `boss`) with `steerSeek`/`steerArrive`/`steerSeparate`, enemy Telegraph spawning/updating, and projectile stepping.
  - `src/sim/progression.ts`: Systems for XP Shard magnetizing/collection, Level-Up stat growth, Flask charging/drinking, Rune Shrine interaction + 1-of-3 seeded choice generation (`Random.draw`) + relic application, and clean `RestartRun` world reset.
  - `src/sim/systems.ts`: Master `createGameSystems(Game, GameFlow)` wiring the ordered `setup` and `update` schedules + complete `InspectViewState` returning `ViewStateSnapshot`.
- **Execution Order in `update` Schedule**:
  1. `CaptureInput`
  2. `AdvanceUiTime`
  3. `HandleFlowAndIntents` (Title -> Playing, Pause/Resume, Shrine Rune pick, RestartRun reset, SetAimPoint)
  4. `Game.Schedule.applyStateTransitions()`
  5. `AdvanceTime` (held when `GameFlow !== 'Playing'`)
  6. `IncrementTick`
  7. `SnapshotPrevTransform3D` (copies current -> previous transform for `RenderSync.interpolate`)
  8. `StepHeroControlAndCombat` (movement, charging, 3-hit combo + Charged Cleave, Dash + Chrono-Break detection, Warp-Strike, Flask, Shrine interact)
  9. `StepRiftblade` (Throw, Flying pierce + tether mark, Planted expiry, Recall-Rip return + rupture + Twin Echo spawn, RiftEcho detonation)
  10. `StepZoneAndBossDirector` (wave spawning, zone clear -> unlock shrine & open gate, Sanctum entry -> Boss spawn & Phase 2 trigger, Victory/Defeat transitions)
  11. `StepEnemiesAndBoss` (AI movement, separation, attack pattern selection, integer `phaseUnits` windup/active/recovery, melee/slam/beam/bolt damage & telegraphs, poise regen & stagger recovery)
  12. `StepProjectilesAndShards` (enemy bolts, hero Gale Waves, magnetized XP shards, level-ups)
  13. `Game.Schedule.applyDeferred()` + `Game.Schedule.applyStateTransitions()`

### Layer 2: `src/view/` + `src/main.ts` (WebGPU-First 3D View, Audio & Host — Owned by `@view-dev`)
- **Renderer (`brought/render3d`)**: `createBroughtRenderer3D({ ...config.renderer, mount, resizeTo, enable3D: true, view3d: { toneMapping: 'aces', shadowQuality: 'medium', environment: { skyColor: 0xdbeafe, groundColor: 0x8b6f47, intensity: 0.78 } } })`.
  - Canonical stage order: `background2d` -> `view3d` (+ `world3d`) -> `world2d` -> `hudLayer`.
  - NEVER clear or hide `view3d.root`! Mount all 3D models, lights, terrain, telegraphs, and VFX inside `renderer.world3d`.
  - `mountFatalErrorOverlay` wraps GPU bootstrap failure cleanly in `src/main.ts`.
- **Asset Loading (`src/view/assets.ts`)**:
  - Uses `createAssetScope3D()` (`brought/render3d`) to load all 16 GLB `Scene3DSource`s via strictly relative `./models/...` URLs (zero Draco!).
  - **CRITICAL `@pixi/3d` Normalization Pattern**: For every rigged character (`hero_riftblade`, `enemy_stalker`, `enemy_caster`, `enemy_brute`, `boss_rift_warden`), create a parent `Container3D` registered in `Pixi3DNodeRegistry`, instantiate `new Model3D({ source, autoUpdate: false })` as its child, run `normalizeModel3D(model, { targetHeight, anchorY: 'bottom', centerXZ: true })` ONCE on the child, and create `createModelAnimator3D(model, { defaultClip: 'Idle', initialClip: 'Idle' })` stepped via `createUpdatableScheduler()`! That way `RenderSync.interpolate` + `applyTransform3D` drives the parent `Container3D` without overwriting `normalizeModel3D`'s local scale (`8.585×` hero, `13.904×` boss)!
  - Cloned materials (e.g. emissive hit-flash tint, Rift Tether cyan rim/emissive glow, Staggered gold pulse, Boss Phase 2 crimson aura, `dissolveModel3D` on boss/enemy death) are tracked via `trackClonedMaterials` / `disposeModel3DClonedMaterials` and cleaned up on detach/dispose!
- **Stylized 3D Citadel Scene (`src/view/scene.ts`)**:
  - Sunlit golden-hour `DirectionalLight` (`0xfff0d4`, intensity `3.2`, `castShadow: true`, shadows fitted cleanly) + cool sky fill + warm amber `PointLight`s at braziers + glowing cyan `PointLight` tracking the planted/flying Riftblade!
  - Atmospheric sky gradient backdrop (`background2d`) + subtle sunlit sandstone fog (`view3d.fog`).
  - Procedural stone courtyard floor slabs & inlaid mosaic rings (with `castShadow: false, receiveShadow: true`) matching `GAME_TUNING.arena.zones` & `bridges`, framed by instanced/shared `wall_ruin.glb`, `brazier.glb`, `tree_cypress.glb`, `tree_canopy.glb`, and `rock_cluster.glb` outside the walkable perimeter.
  - Camera: `createChaseCamera3D` (`yaw: 0`, `pitch: 0.84`, `distance: 14.5`, `targetOffset: { x: 0, y: 1.0, z: 0 }`, `positionDamping: 9`, `lookDamping: 12`, `shakeScale` linked to `AccessibilityController`) following `snapshot.hero`.
  - Mouse Aiming: `unprojectPointerToRay3(view3d, pointerScreenPos)` intersected with ground `Plane` (`y = 0`) -> sends `Events.send(runtime, HostIntentEvent, { _tag: 'SetAimPoint', x, z })` whenever pointer moves/clicks in `Playing`!
- **3D Entities, Tether & Combat VFX (`src/view/render.ts`, `src/view/vfx.ts`)**:
  - Dedicated `Nodes3D = Pixi3DNodeRegistry.make(renderer.world3d)` for `RenderSync.system` + `RenderSync.interpolate` (`blendTransform3D` + `applyTransform3D`).
  - **Dynamic Visuals driven from `ViewStateSnapshot` & `CombatFeedbackEvent`**:
    - **Rift Tether Line**: Dynamic glowing cyan 3D ribbon/stretched beam mesh connecting Hero <-> Flying/Planted/Recalling Riftblade (plus thin tether threads from planted blade to every `tethered` enemy!).
    - **Ground Attack Telegraphs**: Crisp glowing flat ground shapes (`y = 0.04`, `castShadow: false`) for every `snapshot.telegraphs` entry (`circle` expanding ring, `cone` fan sector, `line` beam lane) with inner fill growing by `progress` (`0 -> 1`) and pulsing bright crimson when `danger: true`.
    - **Melee Slash Arcs, Warp-Strike Blink Trail, Rift Nova Expanding Ring, Particle Bursts (`ParticleSystem3D` with `autoUpdate: false` or pooled faceted shard meshes)**, **Dissolve on Enemy/Boss Death (`dissolveModel3D`)**, and **Chrono-Break Cool Blue-Cyan Vignette / Screen Edge Glow** (`createDualFilter` or clean 2D HUD edge overlay — zero single-backend shader!).
- **Clean Static HUD & Menus (`src/view/hud.ts`)**:
  - Built with `HudAnchorContainer`, `VStack`, `HStack`, `UiPanel`, `UiButton`, `UiProgressBar`, `UiToggle`, `UiSlider`, `WorldLabelLayer`, `createFocusManager`, `createInputPromptResolver`, and `BitmapText` for every changing counter!
  - **ALL HUD/menu text stays STATIC by default** (no pulsing/shaking/bouncing text!). Only floating damage callouts use a brief upward drift + alpha fade.
  - **Top-Left**: Hero Level badge + HP bar + Aether bar + XP strip + Dash pips + Flask counter + collected Rune badges.
  - **Top-Center**: Current Zone banner (subtle fade on zone entry) + **Boss HP & Poise Bar** when `boss.active === true`.
  - **Bottom-Center**: Compact Ability Dock showing live state + dynamic device prompt glyphs (`createInputPromptResolver` supporting `'keyboard'` & `'steamdeck'`/`'xbox'`/`'playstation'`): Attack/Cleave, Throw/Recall-Rip (switches label dynamically when blade is planted!), Warp-Strike, Dash, Flask.
  - **3D World Bars (`WorldLabelLayer`)**: Compact enemy HP + Poise micro-bars + "STAGGERED!" / "TETHERED" icons + contextual Shrine prompt (`[E] / [B] Commune with Rune Shrine`) projected cleanly via `view3d.worldToScreen`.
  - **Modals (keyboard + gamepad `FocusManager` navigable)**: Title Overlay, Rune Shrine 1-of-3 Choice Cards (displaying Rune Name, Icon tint, Effect summary, `[1]/[2]/[3]` or Click), Pause Menu (Resume, Save Checkpoint, Restart, Audio Volume/Mute, Reduced Motion, Copy Diagnostics, Desktop-only Quit), Victory & Defeat Run Summary cards.
- **Audio (`src/view/audio.ts`)**:
  - `createBroughtAudioService({ unlockOnKeyDown: true })` + `createMusicController(audio, { defaultCrossfadeSeconds: 1.2 })` + `createProceduralSfx()` + `bindAudioMixPersistence` (via `brought/save` Lane A settings).
  - Preloads `./audio/bgm-citadel.mp3` and `./audio/bgm-boss.mp3` (`channel: 'music', loop: true, streaming: true`). Starts `bgm-citadel` strictly AFTER first user gesture unlock; crossfades smoothly to `bgm-boss` on Boss Awakening and ducks cleanly on Pause/ShrineChoice.
  - Synthesizes every `SfxCue` via `createProceduralSfx()` with subtle pitch jitter (`±6%` from `tuning.juice.audioPitchJitter`) and tailored multi-layered Web Audio waveforms/filters (crisp blade whooshes, crystalline harmonic Riftblade throw/recall chimes, deep sub-bass Warp-Strike snap, resonant Chrono-Break time-warp chord, metallic shield clang, shattering glass poise-break burst, triumphant harmonic shrine/level-up chords).

---

## 5. Assets & Audio (Verified Manifest — Already Placed in `public/`!)

All 18 assets (**5.99 MB total**, **ZERO Draco**, **100% verified CC0 1.0 or original MIT**) are placed cleanly under `games/riftblade/public/` and credited in `games/riftblade/CREDITS.md`. All URLs are strictly relative (`./...`).

### Rigged & Animated 3D Characters (`./models/characters/`) — Gobkit CC0 1.0
All 5 share the exact 13-joint rig and **7 identical glTF clip names**: `Idle`, `Walk`, `Run`, `Attack`, `Special`, `Hit`, `Death`. Wrap each `Model3D` inside an entity root `Container3D` and run `normalizeModel3D(model, { targetHeight, anchorY: 'bottom', centerXZ: true })` once on spawn!

| Relative Path | Size (KB) | Tris | Raw `H` | Target `H` | Uniform Scale | Clip Mapping Notes |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| `./models/characters/hero_riftblade.glb` | 430.9 | 2,426 | 0.2155 | `1.85` | `8.585` | `Idle`, `Run` (move), `Attack` (combo 1–3), `Special` (Charged Cleave / Throw / Warp), `Hit`, `Death` |
| `./models/characters/enemy_stalker.glb` | 381.0 | 2,160 | 2.1118 | `1.75` | `0.829` | `Idle`, `Run` (chase), `Attack` (slash), `Hit` (stagger/hit), `Death` |
| `./models/characters/enemy_caster.glb` | 409.5 | 2,396 | 2.2271 | `1.85` | `0.831` | `Idle`, `Walk` (kite), `Special` (bolt cast), `Hit`, `Death` |
| `./models/characters/enemy_brute.glb` | 404.8 | 2,376 | 2.2704 | `2.25` | `0.991` | `Idle`, `Walk` (advance), `Attack` (heavy slam), `Special` (shield bash), `Hit`, `Death` |
| `./models/characters/boss_rift_warden.glb` | 552.8 | 3,576 | 0.1834 | `2.55` | `13.904` | `Idle`, `Run` (pursue), `Attack` (cleave), `Special` (leap slam / beam / phase2), `Hit` (stagger), `Death` |

### 3D Weapon & Citadel Environment (`./models/weapons/`, `./models/environment/`) — Original Blender 5.3 (MIT)
All 11 are pre-scaled in meters (`scale = 1.0`, `minY = 0`, `centerXZ = (0,0)`, zero Draco, zero animations):

| Relative Path | Size (KB) | Bounds `W × H × D` (m) | Usage & Transform Notes |
| --- | ---: | --- | --- |
| `./models/weapons/riftblade.glb` | 23.4 | `0.58 × 1.73 × 0.16` | Thrown/Planted/Recalling Rift Anchor (`pommel at Y=0, blade +Y`; tilt `90°` X + spin when Flying/Recalling, `~165°` X stabbed into stone when Planted!) |
| `./models/environment/pillar_ruin.glb` | 25.0 | `1.34 × 4.18 × 1.28` | `pillar` variant 0 (intact fluted sandstone cover column) |
| `./models/environment/pillar_broken.glb` | 19.8 | `2.20 × 2.21 × 1.59` | `pillar` variant 1 (sheared cover column w/ fallen drum) |
| `./models/environment/arch_gate.glb` | 53.4 | `5.81 × 5.07 × 1.52` | `gate` entity at `z = -14` and `z = -48` (scale X `1.28` to span bridge width; add glowing cyan rune barrier plane while `open === false`) |
| `./models/environment/rune_shrine.glb` | 44.3 | `2.30 × 3.03 × 2.30` | `shrine` entity at `(0, -10.5)` and `(0, -44.5)` (bright cyan beacon glow when `unlocked && !used`) |
| `./models/environment/brazier.glb` | 23.9 | `1.04 × 1.63 × 1.04` | Static decorative courtyard & bridge torches with warm amber PointLights + rising ember particles |
| `./models/environment/wall_ruin.glb` | 26.9 | `4.00 × 2.36 × 1.21` | Modular 4m sandstone walls framing the 3 courtyard perimeters |
| `./models/environment/tree_cypress.glb` | 9.4 | `1.62 × 4.62 × 1.64` | Sunlit stylized cypress lining outer ruin ledges |
| `./models/environment/tree_canopy.glb` | 14.5 | `3.01 × 4.27 × 2.51` | Gnarled courtyard canopy trees framing outer corners |
| `./models/environment/rock_cluster.glb` | 9.5 | `2.42 × 1.33 × 1.60` | Sandstone & moss outcrops anchoring outer edges |
| `./models/environment/crystal_pickup.glb` | 6.1 | `0.53 × 0.95 × 0.46` | `xp_shard` entity (uniform scale `0.6`, bobbing & spinning smoothly) |

### Audio (`./audio/` + Procedural SFX)
- `./audio/bgm-citadel.mp3` (2,247 KB, 191.7s, CC0 1.0 — Joth *Fantasy Orchestral Theme*) — Citadel exploration & combat loop.
- `./audio/bgm-boss.mp3` (1,448 KB, 123.4s, CC0 1.0 — SubspaceAudio *Epic Boss Battle*) — Seamless Sanctum boss loop.
- All 28 `SfxCue`s synthesized via `createProceduralSfx()` (0 KB external payload, unlocked on first `pointerdown` / `keydown`).

---

## 6. Juice Table (Smooth, Restrained, Event-Proportional)

Every feedback effect is **view-only**, driven strictly by `CombatFeedbackEvent` / `SfxEvent`, scaled by `AccessibilityController` (`effectiveShakeScale`, `reducedMotion`), and read from `tuning.json`'s `juice` block. **HUD and menu text remain static.**

| Event | Motion / 3D Visual | Flash / Tint | Particles | Camera Trauma | Hit-Stop | Audio (`sfx`/`ui` ±6% pitch) |
| --- | --- | --- | --- | --- | --- | --- |
| `MeleeSwing` (1–3) | Crisp crescent cyan slash ribbon along swing yaw | — | 6 blade sparks | — | — | `slash_1` / `slash_2` / `slash_3` |
| `MeleeSwing` (4 Cleave) | Wide double-layered golden-cyan cleave arc | Brief weapon glow | 12 arc sparks | `0.10` | — | `charged_cleave` |
| `DamageDealt` (normal) | Subtle enemy recoil (`1.06×` ease-out) + floating dmg drift | `0.11s` white hit-flash | `10` impact sparks | `0.08` (heavy: `0.18`) | Heavy: `32ms` | `hit_enemy` |
| `DamageDealt` (shielded) | Directional spark deflect off front shield | Metallic blue flash | `8` steel sparks | `0.05` | — | `hit_shield` (dull clang) |
| `RiftThrow` / `RiftPlant` | Spinning crystalline blade + translucent cyan tether beam | Ground rune ring pulse | `10` cyan shards on plant | `0.06` | — | `blade_throw` / `blade_plant` |
| `RiftRupture` (Recall-Rip) | Snapping cyan energy wave along return corridor | Bright violet-cyan flash on ruptured foes | `16` crystal burst | `0.18` | `32ms` | `blade_recall` + `rift_rupture` |
| `WarpStrikeNova` | Cyan blink streak from->to + expanding floor nova ring | Brief hero cyan rim | `22` radial nova shards | `0.24` | `32ms` | `warp_strike` |
| `ChronoBreakTriggered` | Expanding silver-cyan time-ripple sphere + cool screen edge vignette | Enemy cool cyan tint | `14` floating time motes | `0.12` | `40ms` | `chrono_break` (resonant gong/chime) |
| `PoiseBreak` | Golden fracture burst ring + enemy drops to staggered pose | Warm gold emissive pulse | `16` amber fracture shards | `0.28` | `58ms` | `poise_break` |
| `RiftExecute` | High-contrast cyan-gold shockwave sphere | Bright target flash | `24` burst shards | `0.30` | `72ms` | `rift_execute` |
| `HeroDamaged` | Subtle red screen-edge vignette fade (`0.25s`) | Brief hero hit-flash | `10` crimson sparks | `0.30` | `28ms` | `hero_hit` |
| `FlaskUsed` | Rising emerald-gold ring around hero | Soft green aura pulse | `14` rising motes | — | — | `flask_drink` |
| `EnemyDied` | `dissolveModel3D` (`0.65s`, glowing amber/cyan edge) | — | `18` ember/shard pop | `0.10` | — | `enemy_death` |
| `ShardCollected` | Smooth magnet curve into hero | — | `6` gold motes | — | — | `shard_pickup` (rising pitch) |
| `LevelUp` | Tall golden-cyan pillar of light around hero (`0.6s`) | — | `20` rising gold motes | — | — | `level_up` |
| `ShrineUnlocked` / `GateOpened` | Shrine obelisk ignites / Gate barrier dissolves smoothly | — | `16` cyan runes | `0.10` | — | `shrine_open` / `gate_open` |
| `BossPhaseShift` | Crimson-gold arena shockwave ring + boss crimson emissive aura | Brief boss flash | `28` crimson embers | `0.34` | `85ms` | `boss_phase2` + BGM intensity |
| `BossDefeated` | Dramatic `1.3s` `dissolveModel3D` with bright gold edge | — | `42` golden-cyan nova | `0.35` | `90ms` | `boss_defeat` |

---

## 7. Features, in Build Order (Parallel Wave 2 Tracks)

### Track A — Simulation & Headless Tests (`@sim-dev`: `src/sim/**`, `src/data/**`, `tests/**`)
1. **Arena Geometry, SpatialHash3D & Hero Locomotion/Dash (`src/sim/arena.ts`, `src/sim/systems.ts`, `tests/arena-movement.test.ts`)**:
   - Analytic containment across unlocked `zones` + `bridges`, closed `ZoneGate` blocking, smooth circular `Obstacle` pillar slide collision, `SpatialHash3D` broadphase, responsive acceleration/facing (`keyboard` + `gamepad.right` + mouse `SetAimPoint`), `ActionBuffer`/`CoyoteWindow` Rift Dash with i-frames and rechargeable charges.
2. **3-Hit Melee Combo, Charged Rift Cleave & Soft-Aim (`src/sim/combat.ts`, `src/sim/systems.ts`, `tests/combat-combo.test.ts`)**:
   - Full `HeroCombatState` transitions (`Idle` <-> `Charging` -> `Attacking` 1/2/3/4), combo window & `ActionBuffer` chaining, forward lunge, melee cone arc hits, `gale_cleave` piercing crescent projectile, `iron_aegis` hyper-armor during Charged Cleave.
3. **Signature Spectral Riftblade: Throw, Tether, Recall-Rip & Warp-Strike (`src/sim/combat.ts`, `src/sim/systems.ts`, `tests/riftblade-mechanics.test.ts`)**:
   - Complete `RiftbladeState` (`Stowed` -> `Flying` -> `Planted` -> `Recalling` -> `Stowed`), piercing throw applying `RiftTetherMark`, pillar/max-range planting, `Recall-Rip` return corridor rupturing tethered enemies (bonus crit dmg, poise, pull, Aether, `siphon_tether` heal, `twin_echo` delayed explosion), and `Warp-Strike` i-frame blink with **Rift Nova** AoE (`shatterstep` boost) plus stowed lunge fallback.
4. **Chrono-Break, Poise Break & Rift Execution (`src/sim/combat.ts`, `src/sim/systems.ts`, `tests/chrono-poise.test.ts`)**:
   - Perfect-dodge detection during `Dashing` / `WarpStriking` overlapping enemy active attacks or late telegraphs -> triggers deterministic `Chrono-Break` (`enemyTimeUnitsChrono: 1` vs `3`, refreshes dash/blade cooldowns, restores Aether, primes `chronoCritReady`, `chrono_edge` bonuses).
   - Poise depletion -> `EnemyState: 'Staggered'`, cancels active enemy telegraphs, `1.75×` vulnerability, heavy/finisher/warp **Rift Execution** shockwave + Flask charge progress, delayed Poise regen.
5. **Enemy Archetypes, Zone Director & Multi-Phase Rift Warden Boss (`src/sim/enemies.ts`, `tests/enemies-boss.test.ts`)**:
   - Wave spawner for Zone 0 (`causeway`: 2 waves), Zone 1 (`cloister`: 2 waves), Zone 2 (`sanctum`: Boss encounter).
   - Distinct AI behaviors: `stalker` (fast lunge + flank), `caster` (kite to preferred range + telegraphed `void_bolt`), `sentinel` (frontal shield mitigation `frontalShieldDot` + heavy slam), `boss` (Phase 1 Cleave Cone / Shatter Leap / Void Fan; Phase 2 <55% HP shockwave + 2 Stalker adds + Cross-Arena Rift Beam Lanes).
   - Zone clear unlocks `RuneShrine` and opens `ZoneGate`; defeating Boss transitions `GameFlow` -> `'Victory'`; Hero 0 HP transitions `'Dead'` -> `'Defeat'`.
6. **ARPG Progression, XP Shards, Flasks, 1-of-3 Rune Shrines & Clean Restart (`src/sim/progression.ts`, `tests/progression-save.test.ts`)**:
   - Enemy deaths drop magnetized `XpShard`s -> XP collection -> Level Up (`+Max HP`, `+Attack Power`, `+Max Aether`, `+1 Flask`).
   - Flask heal (`F`/`Y`) & kill/execution refill meter.
   - Shrine interaction (`E`/`B`) opens `GameFlow: 'ShrineChoice'` with 3 unique seeded Runes from `ALL_RUNE_IDS` (excluding already owned); picking 1 of 3 applies passive/active effects and heals 35% HP.
   - Full `RestartRun` clean world reset + `assertSaveMigrations` & `assertSnapshotRoundTrip` + `verifyDeterminism` across multi-zone scripted playthroughs!

### Track B — Stylized 3D View, VFX, HUD, Audio & Save/Log Host (`@view-dev`: `src/view/**`, `src/main.ts`, `index.html`)
1. **3D Asset Loader & Character Rig Wrapper (`src/view/assets.ts`)**:
   - `createAssetScope3D()` loading all 16 verified GLBs (`./models/...`) with zero Draco, caching `Scene3DSource`s, helper factory creating wrapper `Container3D` + child `Model3D({ source, autoUpdate: false })` normalized with exact target heights (`1.85 / 1.75 / 1.85 / 2.25 / 2.55`) and `createModelAnimator3D` registered in `createUpdatableScheduler()`.
2. **Sunlit Sunken Citadel Environment & Chase Camera (`src/view/scene.ts`)**:
   - Golden-hour directional sun + shadows + sky/ground hemisphere + warm sky-horizon `background2d` + subtle atmospheric fog.
   - Walkable sandstone courtyard floors & bridges (`castShadow: false, receiveShadow: true`), perimeter `wall_ruin.glb`, `brazier.glb` with warm amber `PointLight`s, `tree_cypress.glb`, `tree_canopy.glb`, `rock_cluster.glb`.
   - `createChaseCamera3D` following interpolated hero + mouse `unprojectPointerToRay3` ground-plane aiming emitting `HostIntentEvent { _tag: 'SetAimPoint', x, z }`.
3. **ECS 3D Entity Renderer, Animations & Dissolves (`src/view/render.ts`)**:
   - `Pixi3DNodeRegistry` syncing all `Renderable3D` entities (`hero`, 3 enemies, `boss_warden`, `riftblade`, projectiles, `xp_shard`, `shrine`, `pillar`, `gate`, `rift_echo`) with `RenderSync.interpolate` (`blendTransform3D` + `applyTransform3D`).
   - Drive character `ModelAnimator3D` cross-fades smoothly from `ViewStateSnapshot` (`Idle`, `Walk`, `Run`, `Attack`, `Special`, `Hit`, `Death`), tilt & spin `riftblade.glb` cleanly per `BladeStateName`, toggle gate barrier & shrine glow, and trigger `dissolveModel3D` on `EnemyDied` / `BossDefeated`.
4. **Combat VFX, Tether Beam & Ground Telegraphs (`src/view/vfx.ts`)**:
   - Glowing cyan 3D Rift Tether beam connecting Hero <-> Riftblade (+ enemy tether threads), dynamic flat ground Telegraphs (`circle`, `cone`, `line`) filling cleanly by `progress`, slash arc ribbons, Warp-Strike blink streak + Nova shockwave ring, Chrono-Break cool-blue vignette/pulse, floating damage callouts (`WorldLabelLayer`), and hit-stop/trauma hooks respecting `AccessibilityController`.
5. **Static HUD, World Health/Poise Bars & Focus-Managed Modals (`src/view/hud.ts`)**:
   - Responsive `HudAnchorContainer` layout (`800×600` to `1920×1080+`): Hero vitals + Aether + Dash + Flask + Level/XP + Rune icons, Boss HP/Poise bar, Zone banner, Ability Dock with live `createInputPromptResolver` (`keyboard` / `steamdeck` / `xbox` / `playstation`), `WorldLabelLayer` enemy micro-bars & Shrine interact prompt, and `createFocusManager`-backed Title, 1-of-3 Rune Shrine, Pause (with Settings, Save Slot, Copy Diagnostics, Desktop-only Quit), Victory, and Defeat modals.
6. **Audio Controller, Procedural SFX & Save/Logging Host (`src/view/audio.ts`, `src/main.ts`)**:
   - `createBroughtAudioService` + `createMusicController` (`bgm-citadel.mp3` <-> `bgm-boss.mp3` equal-power crossfade after first gesture unlock) + rich `createProceduralSfx()` bank for all 28 `SfxCue`s with pitch jitter.
   - Wire `createGameSaveCoordinator` (Lane A `settings.json`, Lane B `liveops.bsav` run stats/best time, Lane B `slot_autosave.bsav` Ritmo snapshot save/load), `drainSimLogEvents`, `mountFatalErrorOverlay`, `visibilitychange` + `pagehide` + `beforeunload`, and clean disposal order (loop -> controls -> audio -> view -> saveSystem -> logger).

---

## 8. Verification & Publish Plan

### Tier 1 — Exhaustive Headless Vitest Suite (`tests/*.test.ts`, run via `pnpm run check`)
Every simulation mechanic, edge case, and persistence contract is verified headlessly in Node:
- `tests/sim.test.ts`: Core contract boot, Title -> Playing -> Paused -> Playing flow, `verifyDeterminism`, `assertSnapshotRoundTrip`.
- `tests/arena-movement.test.ts`: Zone boundary clamping, bridge traversal, closed vs open `ZoneGate`, pillar collision slide, Gamepad + Keyboard movement parity, Dash charges & i-frames.
- `tests/combat-combo.test.ts`: 3-hit combo chaining with `ActionBuffer`, hold-to-charge `ChargedCleave`, soft-aim, knockback, `gale_cleave` wave, `iron_aegis` hyper-armor.
- `tests/riftblade-mechanics.test.ts`: Throw pierce + `RiftTetherMark`, pillar/max-range planting, `Recall-Rip` rupture crit/pull/Aether + `siphon_tether` + `twin_echo`, `Warp-Strike` i-frame blink + `Rift Nova` + `shatterstep`, stowed lunge fallback.
- `tests/chrono-poise.test.ts`: Perfect-dodge `Chrono-Break` trigger + `1/3` enemy cadence + guaranteed Rift Crit + cooldown refresh + `chrono_edge`; Poise depletion -> Staggered -> `Rift Execution` shockwave + delayed Poise regen.
- `tests/enemies-boss.test.ts`: Zone 0 & Zone 1 wave clears unlocking Shrines & opening Gates; Sentinel frontal shield vs rear flank damage; Caster projectile firing; Boss Phase 1 -> Phase 2 (<55% HP) transition + adds + beams -> Boss defeat (`Victory`) & Hero 0 HP (`Defeat`).
- `tests/progression-save.test.ts`: XP shard collection -> Level-Up stat scaling; Flask heal & refill; 1-of-3 Rune Shrine choice with seeded RNG (zero duplicates); `RestartRun` clean state reset; `createMemoryBackupStore` + `createUnifiedSaveSystem` + `createGameSaveCoordinator` Lane A/B + `.bak` recovery + `assertSaveMigrations`; `createRecordingAudioService()` asserting SFX cues fire on exact sim ticks.
- Static & determinism gates: `pnpm run check` (`tsc --noEmit` + `oxlint --type-aware` 0 warnings/0 errors + `ritmo-devtools lint src/lint.ts` 0 warnings + `vitest run`), `pnpm exec brought doctor` (0 fails), `pnpm exec brought scan src/sim/index.ts` (0 sim violations).

### Tier 2 — Quick Browser WebGPU Sanity QA + `cover.png`
- Build production bundle: `pnpm exec brought build` (verifies `dist-web/` has strictly relative `./` URLs).
- Run fast Playwright Chromium sanity check with `BROUGHT_WEBGPU_CHROMIUM_ARGS`:
  - Assert HTTP 200, zero `console.error`, zero `pageerror`, zero failed/404 network requests.
  - Assert active renderer backend is `'webgpu'` or `'webgl'` (NEVER `'canvas'`), visible non-empty canvas.
  - Press Start (`Enter` / click Play) -> move + throw Riftblade + slash -> confirm live 3D scene & HUD update cleanly.
  - Invoke `window.__broughtExportDiagnostics()` to verify redacted diagnostics bundle generation.
  - Inspect 1–2 quick screenshots (Title + Active Combat in Sunlit Causeway) and capture a crisp 16:9 `1280×720` `games/riftblade/cover.png`.

### Publish to `bratyxd/brought-games`
- Run `node scripts/publish-game.mjs games/riftblade --build` and `pnpm run validate`.
- Local subpath smoke check via `pnpm run preview` at `http://127.0.0.1:4173/brought-games/` -> click **Play** -> `http://127.0.0.1:4173/brought-games/games/riftblade/` (zero 404s or console errors).
- Commit specific paths (`games/riftblade`, `site/games/riftblade`, `site/games.json`), push to `origin main`, watch GitHub Pages workflow (`gh run watch`), and verify `https://bratyxd.github.io/brought-games/games/riftblade/` returns HTTP 200.

---

## Deviations

Minor implementation adjustments made cleanly during Wave 2 without breaking the shared contract (`SAVE_FINGERPRINT` remained `4ca86d1175587990`):

1. **Renderable Kind & Asset Mapping (`src/view/render.ts`)**: Aligned directly with the committed `src/sim/schema.ts` `Renderable3DKind` union (`enemy_sentinel` -> `./models/characters/enemy_brute.glb`, `projectile_gale` for hero Gale Cleave waves).
2. **Return to Title from Victory/Defeat (`src/main.ts`)**: Implemented "Title Screen" action via `Snapshot.restore` of the clean initial post-setup Title snapshot instead of adding a new `ReturnToTitle` variant to `HostIntentPayload`.
3. **Sunken Citadel Visual Polish (`src/view/scene.ts`)**: Elevated the 3 courtyards and 2 bridges on stone terrace skirts/buttresses above a shimmering sunlit azure-teal sunken basin (`y = -4.2`) with 12 flanking terrace ruin islands, and refined gameplay chase camera pitch to `0.72 rad` (`~41°`, `0.74 rad` during boss) / Title camera to `0.42 rad` for stronger 3D silhouette and horizon depth.
4. **Boss Phase 2 & Sentinel Flanking Tuning (`src/sim/enemies.ts`)**: Boss Phase 2 queues `attackPattern = 3` immediately upon Phase 2 awakening so the Cross-Arena Rift Beam Lanes showcase right away; Ironbound Sentinels require the Hero inside their front `0.75 rad` cone before winding up (no instant 180° snap) so Riftblade throw + Warp-Strike/Recall-Rip flanking plays tactically.

