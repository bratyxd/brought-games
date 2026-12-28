# Gilded Stakes — Implementation Plan

> Authoritative blueprint for building **Gilded Stakes** (`games/gilded-stakes/`) on the **Brought Engine** (`@typeonce/ritmo@0.30.0` + `pixi.js@8.24.0` WebGPU-first + `@pixi/sound@6.2.0` + Vite 8 + Electron 45).
> Every Ritmo, Brought, PixiJS v8, and `@pixi/sound` API signature below has been verified against `node_modules/@typeonce/*/src` and `node_modules/brought/dist/`.

---

## 1. Brief

**User brief (word-for-word):**
> `"simple turn based luck/strategy game"`

### Binding Acceptance Checklist (Step 8 Gate)

- [ ] **Turn-based core**: Discrete alternating turns between Player (Gold) and deterministic AI rival **The Broker** (Crimson); no real-time twitch execution required.
- [ ] **Genuine luck element**: Deterministic seeded 2d6 dice rolls (`Random.draw`) with escalating per-turn bust probability `P(bust) = (k / 6)²` (`0% → 3% → 11% → 25% → 44% → 69%`) displayed transparently on the table.
- [ ] **Genuine strategy & counterplay**: Every roll offers meaningful choices — which valid die to pick, which of 3 distinct lanes (**Vault**, **Ward**, **Raid**) to commit it to, whether to **Push** or **Bank** around permanent **15 / 30 Gold Vault Tier milestones**, and when to spend limited **Lucky Coins** (2 per match) for rerolls or bust rescues.
- [ ] **Simple & immediately readable**: Learnable in seconds from the live board alone (clear lane icons, hotkey labels, exact gain previews on each lane, live bust %, and single-line status prompt).
- [ ] **Complete match flow**: Title -> Playing -> Paused -> Game Over (Win / Loss) -> 1-input Restart, with full mouse/pointer AND keyboard controls.
- [ ] **Smart deterministic AI opponent**: **The Broker** plays legally through the exact same `TurnIntent` pipeline as the player, paced with `Clock.deadline` (`0.45s` per action) and exact 36-pair 2d6 expected-value push/bank math (zero `Math.random()`).
- [ ] **Strict ECS & Headless Simulation**: 100% pure `src/sim/` (zero DOM, PixiJS, audio, or Electron imports), flat `.oxlintrc.json` with all 22 `ritmo/*` rules, `Machine.make` with explicit `transitions`, `Clock`, `Random.codec`, `Snapshot.migrations(SAVE_FINGERPRINT)`, and exhaustive Tier 1 headless Vitest tests (`verifyDeterminism`, `assertSnapshotRoundTrip`, `stepFixedTicks`, scripted inputs, `createNoopAudioService()`).
- [ ] **WebGPU-first 2D rendering & responsive UX**: `createBroughtRenderer({ enable3D: false })` (`['webgpu', 'webgl']`, never `'canvas'`), dedicated `PixiNodeRegistry` per `RenderSync.system`, `BitmapText` for all dynamic counters, **static text by default**, responsive layout at both `800×600` and `1280×720+`, gesture-unlocked procedural Web Audio SFX + mute toggle (`M`), reduced-motion toggle (`V`), and `isDesktopRuntime()` guards for desktop-only UI.
- [ ] **Zero-404 portability & clean hub publish**: `"web": { "base": "./", "outDir": "dist-web" }`, strictly relative `./` paths, `CREDITS.md`, `game-meta.json`, crisp 16:9 `cover.png`, and `pnpm run check` + `brought doctor` + Tier 2 quick browser sanity green.

---

## 2. Design

### Core Gameplay Loop

On an emerald felt parlour table, you duel **The Broker** in a turn-based race to **45 banked Gold**, with permanent **Vault Tier milestones at 15 and 30 Gold** that opponent Raids cannot drain below. On your turn you roll **2d6** and must claim **1 die showing a face value (`1`–`6`) you have not yet claimed this turn**, slotting it into **Vault** (pending Gold + `+2` chain bonus per extra Vault die this turn), **Ward** (persistent Shield up to cap `12` that absorbs Raids 1-for-1), or **Raid** (strike power + `+1` per extra Raid die that breaks opponent Shield then drains unlocked Gold on Bank); rolling unclaimed **Doubles** adds a `+2` Surge bonus to whichever lane you pick. After slotting, you either **Bank** to lock in all pending effects and pass the turn, or **Push** to roll 2d6 again against rising bust odds `(k/6)²`—busting forfeits all unbanked turn progress unless you spend one of your **2 match Lucky Coins** (max 1 per roll) to reroll, while claiming all 6 faces (`1`–`6`) triggers an automatic **Crown Sweep** bank with a **+10 Gold** jackpot.

### Exact Turn Rules & Edge Cases

1. **Seat Starting State**: Player (`'player'`) and The Broker (`'ai'`) each start with `bankedGold = 0`, `lockedTier = 0`, `shield = 0`, `luckyCoins = 2`. Player always takes Turn 1.
2. **Roll Resolution (`2d6`)**: Draw `d0 = rng.integer(1, 7)` and `d1 = rng.integer(1, 7)`. A die is **valid** iff its face is not in `turn.claimedFaces`.
   - **Both dice invalid (Bust)**: Only possible when `claimedFaces.length >= 1`.
     - If `!turn.coinUsedThisRoll && activeSeat.luckyCoins > 0`: enter `BustRescue` phase (player/AI chooses `UseLuckyCoin` or `AcceptBust`).
     - Else: immediately bust (clear all pending Vault/Ward/Raid, emit `TurnBusted`, despawn lane tokens, advance `turnNumber`, switch `activeSide`, enter `ReadyToRoll`).
   - **At least one die valid**: `isDoubles = (d0 === d1)` (automatically both valid). Auto-select `selectedIndex = valid0 ? 0 : 1`. Enter `ChooseSlot`.
3. **Lucky Coin Reroll / Bust Rescue**:
   - Legal during `ChooseSlot` OR `BustRescue` iff `!turn.coinUsedThisRoll && activeSeat.luckyCoins > 0`.
   - Decrements `luckyCoins` by 1, sets `turn.coinUsedThisRoll = true`, draws 2 fresh dice, and re-runs Roll Resolution (if the reroll also busts, `coinUsedThisRoll === true` guarantees immediate Bust — strictly max 1 coin per roll).
4. **Slotting into a Lane (`vault` | `ward` | `raid`)**:
   - Uses `pip = dice[selectedIndex]` (or explicit `dieIndex` if provided and valid).
   - `doublesBonus = isDoubles ? tuning.doublesSurgeBonus : 0` (`+2`).
   - **Vault**: `chainBonus = tuning.vaultChainBonusPerExtra * turn.vaultCount` (`0, +2, +4, ...`); `gain = pip + chainBonus + doublesBonus`; `pendingVault += gain`; `vaultCount += 1`.
   - **Ward**: `chainBonus = 0`; `gain = pip + doublesBonus`; `pendingWard += gain`; `wardCount += 1`.
   - **Raid**: `chainBonus = tuning.raidChainBonusPerExtra * turn.raidCount` (`0, +1, +2, ...`); `gain = pip + chainBonus + doublesBonus`; `pendingRaid += gain`; `raidCount += 1`.
   - Appends `pip` to `turn.claimedFaces` and spawns a `LaneToken` ECS entity.
   - **Crown Sweep (`claimedFaces.length === 6`)**: Automatically adds `tuning.crownSweepBonus` (`+10`) to `pendingVault`, emits `CrownSweep`, and executes **Bank** immediately (impossible to roll a 7th unique face on a d6).
   - Otherwise (`1..5` faces claimed): enter `DecidePushOrBank`.
5. **Bank Resolution**:
   - `newGold = seat.bankedGold + turn.pendingVault`.
   - `newLockedTier = Math.max(seat.lockedTier, highestMilestoneReached(newGold, tuning.milestones))` (`0`, `15`, or `30`). If `newLockedTier > seat.lockedTier`, emit `MilestoneLocked`.
   - `newShield = Math.min(tuning.maxShield, seat.shield + turn.pendingWard)` (`maxShield = 12`).
   - If `turn.pendingRaid > 0`:
     - `shieldBroken = Math.min(opponent.shield, turn.pendingRaid)`
     - `leftover = turn.pendingRaid - shieldBroken`
     - `oppUnlocked = Math.max(0, opponent.bankedGold - opponent.lockedTier)`
     - `goldDrained = Math.min(oppUnlocked, leftover)`
     - Apply `opponent.shield -= shieldBroken`, `opponent.bankedGold -= goldDrained`, emit `RaidHit`.
   - Emit `TurnBanked`.
   - **Win check**: If `newGold >= tuning.winGold` (`45`), transition `GameFlow` to `GameOver({ winner: activeSide, playerGold, aiGold, turns: turnNumber })`.
   - Else: clear pending turn totals & `claimedFaces`, despawn all `LaneToken` entities, toggle `activeSide`, increment `turnNumber`, reset `coinUsedThisRoll = false`, enter `ReadyToRoll` (setting AI pacing deadline when `activeSide === 'ai'`).
6. **Push**: Legal during `DecidePushOrBank`. Sets `coinUsedThisRoll = false` and executes Roll Resolution.

### Controls (Mouse + Keyboard; Zero Collisions with `P` / `R` / `F11`)

| Action | Mouse / Pointer | Keyboard (`Keyboard.actions`) | Active In |
| --- | --- | --- | --- |
| Start / Roll / Push / Accept Bust / Play Again | Click primary action button | `Space` (`primary`) | Title, ReadyToRoll, DecidePushOrBank, BustRescue, GameOver |
| Pick Die 1 / Die 2 | Click Die 1 or Die 2 | `1` / `ArrowLeft` (`dieLeft`), `2` / `ArrowRight` (`dieRight`) | ChooseSlot (Player turn) |
| Slot into Vault / Ward / Raid | Click Vault / Ward / Raid lane | `A` (`laneVault`), `S` (`laneWard`), `D` (`laneRaid`) | ChooseSlot (Player turn) |
| Bank Turn (or Accept Bust) | Click Bank button | `B` / `Enter` (`bank`) | DecidePushOrBank, BustRescue |
| Spend Lucky Coin (Reroll / Rescue) | Click Coin button | `C` (`coin`) | ChooseSlot, BustRescue (when coin available) |
| Pause / Resume | Click Pause button | `P` / `Escape` (`pause`) | Playing, Paused |
| Restart Match | Click Restart button | `R` (`restart`) | Playing, Paused, GameOver |
| Mute / Unmute Audio | Click Sound toggle | `M` (`mute`) | All screens |
| Toggle Reduced Motion | Click Motion toggle | `V` (`reducedMotion`) | All screens |
| Fullscreen Toggle (Desktop Only) | — | `F11` (Electron shell) | Desktop (`isDesktopRuntime()`) |

### Screen Flow

```text
Title ──(Start / Space / Click Play)──► Playing ◄──(Pause / P / Esc)──► Paused
                                           │                               │
                                   (Gold >= 45)                   (Restart / R)
                                           ▼                               │
                                       GameOver ──(Restart / Space / R)────┘
```

- **Pause preserves exact turn state**: `TurnPhase` is a top-level sibling machine to `GameFlow` (NOT `within: [GameFlow, 'Playing']`), and `Clock.system` holds whenever `GameFlow !== 'Playing'`. Pausing mid-roll, mid-choice, or mid-AI-turn freezes timers and resumes cleanly without losing dice or pending scores.
- **Restart**: Resets both seats, clears `TurnState`, despawns all `LaneToken` entities, resets `RolledDice` visibility, transitions `TurnPhase -> ReadyToRoll` and `GameFlow -> Playing`, while advancing `Rng` deterministically (no identical-seed repetition across rematches, yet bit-exact deterministic from initial seed).

### Deterministic AI Rival ("The Broker")

Implemented purely in `src/sim/ai.ts` (zero `Math.random()`, zero floats from `Math.sin`/`pow`, deterministic tie-breaking) and driven by `StepBrokerAi` using `Clock.deadline` (`tuning.ai.stepSeconds = 0.45s`, 27 ticks at 60 Hz) so every AI move is visibly legible:

1. **`ReadyToRoll`**: Emits `{ _tag: 'Roll' }`.
2. **`ChooseSlot`**:
   - Evaluates every valid `(dieIndex, lane)` pair (skipping duplicate index on Doubles):
     - **Vault score**: `gain * ai.vaultWeight + (projectedGold >= winGold ? ai.immediateWinScore : 0) + (locksNewMilestone ? ai.milestoneLockBonus : 0)`
     - **Ward score**: `usefulShield <= 0 ? ai.wastedWardPenalty : usefulShield * (myExposedGold >= ai.highExposureThreshold ? ai.wardExposedWeight : ai.wardBaseWeight)`
     - **Raid score**: `effectiveNewDamage <= 0 ? ai.wastedRaidPenalty : effectiveNewDamage * (oppUrgentThreat ? ai.raidUrgentWeight : ai.raidBaseWeight)` where `oppUrgentThreat = opp.bankedGold >= ai.oppThreatGold || oppUnlocked >= ai.oppHighUnlockedGold`
   - Tie-breaker: higher score -> higher die `pip` -> lane priority (`vault` > `raid` > `ward`) -> `dieIndex 0`.
   - Desperate pre-slot reroll check: if `!coinUsedThisRoll && ai.luckyCoins > 0 && opp.bankedGold >= ai.oppThreatGold && bestValidPip <= ai.desperateRerollMaxPip && projectedWin === false`, emits `{ _tag: 'UseLuckyCoin' }`; otherwise emits `{ _tag: 'AssignLane', lane: best.lane, dieIndex: best.dieIndex }`.
3. **`DecidePushOrBank`**:
   - Immediately emits `{ _tag: 'Bank' }` if `me.bankedGold + pendingVault >= tuning.winGold`.
   - Otherwise computes **exact 2d6 statistics** by looping all 36 ordered pairs `(a, b) ∈ {1..6}²`:
     - `safePairs` = count where `!claimed.includes(a) || !claimed.includes(b)`
     - `pBust = (36 - safePairs) / 36`
     - `expectedBestPip = sum(maxValidPip(a, b) + (a === b ? doublesSurgeBonus : 0)) / safePairs`
     - `expectedNextGain = expectedBestPip + (vaultCount > 0 ? vaultChainBonusPerExtra * 0.5 : 0)`
   - Computes `potValue = pendingVault * ai.vaultWeight + effectivePendingWard * ai.wardBaseWeight + effectivePendingRaid * ai.raidBaseWeight + (locksNewMilestone ? ai.milestoneLockBonus : 0)`.
   - Selects `riskAversion`:
     - `ai.riskAversionLeading` (`1.25`) if `locksNewMilestone` OR `me.bankedGold - opp.bankedGold >= ai.leadMargin`
     - `ai.riskAversionTrailing` (`0.65`) if `opp.bankedGold >= ai.oppThreatGold` OR `opp.bankedGold - me.bankedGold >= ai.trailMargin`
     - `ai.riskAversionEven` (`1.0`) otherwise
   - Emits `{ _tag: 'Push' }` iff `(1 - pBust) * expectedNextGain > pBust * potValue * riskAversion`; else `{ _tag: 'Bank' }`.
4. **`BustRescue`**:
   - Computes `potValue` (same formula as above).
   - Threshold = `(opp.bankedGold >= ai.oppThreatGold || opp.bankedGold - me.bankedGold >= ai.trailMargin) ? ai.rescueThresholdTrailing : ai.rescueThresholdNormal` (`6` vs `10`).
   - Emits `{ _tag: 'UseLuckyCoin' }` if `potValue >= threshold`, else `{ _tag: 'AcceptBust' }`.

### Adapted References & Originality

- **Can't Stop** (`https://en.wikipedia.org/wiki/Can%27t_Stop_(board_game)`): Escalating per-turn bust probability and multi-die selection.
- **Farkle** (`https://en.wikipedia.org/wiki/Farkle`): Unbanked turn pot push-vs-bank tension and full-set sweep jackpot ("Crown Sweep").
- **Pig & Optimal Play** (`https://en.wikipedia.org/wiki/Pig_(dice_game)`, `https://cs.gettysburg.edu/projects/pig/`): Score-state-dependent EV risk-aversion curve for The Broker AI.
- **Las Vegas / Knucklebones** (`https://en.wikipedia.org/wiki/Las_Vegas_(board_game)`, `https://en.wikipedia.org/wiki/Cult_of_the_Lamb`): Compact 3-lane commitment, combo bonuses, and Raid-vs-Ward disruption.
- **Dicey Dungeons & Slice & Dice** (`https://diceydungeons.com/`, `https://tann.itch.io/slice-dice`): Slotting dice into distinct action lanes, transparent risk telemetry, and limited reroll mitigation (Lucky Coins).

All titles, rulesets, tabletop visual styling, and procedural audio cues are 100% original.

### Assumptions

Documented in `README.md` under `Assumptions`: 2D emerald-felt parlour theme (`--template 2d`), single-player duel vs. deterministic AI rival ("The Broker"), 45 Gold win target with 15/30 Vault Tier milestone locks, 2 Lucky Coins per match, full Mouse + Keyboard controls, 100% original procedural PixiJS v8 art + `createProceduralSfx()` Web Audio, static text by default, and Mute (`M`) + Reduced Motion (`V`) toggles.

---

## 3. Data, Tuning & Config

### `brought.config.json`

Update `renderer.backgroundColor` and `desktop.backgroundColor` from `#0b1020` to `#0b1f17` (deep mahogany-emerald bezel matching `index.html` body background). Keep:
- `id: "gilded-stakes"`, `name: "Gilded Stakes"`, `targetFps: 60`
- `renderer: { preference: ["webgpu", "webgl"], antialias: true, autoDensity: true, backgroundColor: "#0b1f17", powerPreference: "high-performance", requireWebGpu: false, webgpuRequiredOnDesktop: false }`
- `web: { base: "./", outDir: "dist-web" }`
- `desktop: { windowMode: "borderless", width: 1280, height: 720, toggleFullscreenKey: "F11", backgroundColor: "#0b1f17", ... }`
- Also update `index.html` inline style `background: #0b1f17;` so there is zero white/blue flash before WebGPU mounts.

### `game-meta.json`

Already created and committed (verify unchanged):
```json
{
  "slug": "gilded-stakes",
  "title": "Gilded Stakes",
  "description": "Push-your-luck emerald felt dice duel against The Broker. Roll 2d6, slot unclaimed faces into Vault, Ward, or Raid, lock Gold milestones at 15 and 30, and race to 45 Gold.",
  "tags": ["2d", "strategy", "dice", "turn-based", "push-your-luck", "webgpu"],
  "controls": "Click / Space Roll · 1/2 Pick Die · A/S/D Vault/Ward/Raid · B Bank · C Coin · P Pause · R Restart",
  "cover": "cover.png"
}
```

### `src/data/tuning.json` (Single Source of Truth — Zero Hardcoded Gameplay Numbers in Systems)

```json
{
  "winGold": 45,
  "milestones": [15, 30],
  "maxShield": 12,
  "startingLuckyCoins": 2,
  "vaultChainBonusPerExtra": 2,
  "raidChainBonusPerExtra": 1,
  "doublesSurgeBonus": 2,
  "crownSweepBonus": 10,
  "defaultSeed": 20261228,
  "ai": {
    "stepSeconds": 0.45,
    "immediateWinScore": 1000,
    "milestoneLockBonus": 6,
    "vaultWeight": 1.15,
    "wardBaseWeight": 0.72,
    "wardExposedWeight": 1.05,
    "highExposureThreshold": 6,
    "wastedWardPenalty": -20,
    "raidBaseWeight": 1.0,
    "raidUrgentWeight": 1.35,
    "wastedRaidPenalty": -10,
    "oppThreatGold": 36,
    "oppHighUnlockedGold": 8,
    "leadMargin": 10,
    "trailMargin": 8,
    "riskAversionLeading": 1.25,
    "riskAversionEven": 1.0,
    "riskAversionTrailing": 0.65,
    "rescueThresholdNormal": 10,
    "rescueThresholdTrailing": 6,
    "desperateRerollMaxPip": 2
  },
  "board": {
    "logicalWidth": 760,
    "logicalHeight": 440,
    "dieSpacingX": 96,
    "dieTrayY": -82,
    "laneY": 54,
    "laneSpacingX": 236,
    "laneTokenStartOffsetX": -68,
    "laneTokenStepX": 27,
    "laneTokenOffsetY": 36
  },
  "juice": {
    "rollTweenSeconds": 0.18,
    "slotTweenSeconds": 0.16,
    "bankFlashSeconds": 0.24,
    "raidKickPixels": 5,
    "bustKickPixels": 6,
    "traumaDecayPerSecond": 4.2,
    "calloutSeconds": 0.75,
    "calloutDriftPixels": 28,
    "particlesBank": 12,
    "particlesMilestone": 16,
    "particlesRaid": 10,
    "particlesCrownSweep": 22,
    "pitchJitter": 0.05
  }
}
```

### Zod 4 Validation Schema (`src/sim/tuning.ts`)

- Define `tuningSchema = z.object({ ... })` validating all fields strictly (`.int().min(1)`, `.min(0)`, finite numbers, sorted strictly ascending `milestones`, positive durations `>= 1 / 60`).
- Export `export type TuningData = z.infer<typeof tuningSchema>;`
- Register `Tuning = Descriptor.ConstructedResource(tuningSchema)('Game/Tuning')` in `src/sim/schema.ts`.
- **Important Simulation Coverage Rule**: `src/sim/` MUST NOT statically import `../data/tuning.json` (which sits outside `.oxlintrc.json`'s `src/sim/**` override and would trigger `uncovered-simulation-module` in `ritmo-devtools lint`). Instead:
  - `src/main.ts` imports `tuningJson from './data/tuning.json'` and passes it into `createBrowserRuntime({ tuning: tuningJson, ... })`.
  - `src/lint.ts` loads `const { default: tuning } = await import('./data/tuning.json', { with: { type: 'json' } })` INSIDE `export const lintTarget = async () => { ... }` and passes it into `makeSimulation({ tuning, debug })`.
  - `tests/*.test.ts` imports `tuningJson from '../src/data/tuning.json'` and passes it into `makeSimulation({ tuning: tuningJson, ... })` (and can override fields like `{ ...tuningJson, winGold: 12 }` for targeted edge-case tests).

---

## 4. Strict ECS Architecture (`src/sim/` vs `src/view/`)

### Import Boundary (Enforced by `oxlint` + `ritmo-devtools lint`)

- **`src/sim/**`**: ONLY imports `@typeonce/ritmo`, `@typeonce/ritmo-browser` (headless `Keyboard`, `InputCapture`), `brought` / `brought/core`, and `zod`. **ZERO** imports from `brought/render`, `brought/audio`, `brought/electron`, `pixi.js`, `@pixi/3d`, `@pixi/sound`, `@typeonce/ritmo-render`, `@typeonce/ritmo-pixi`, or DOM globals.
- **`src/view/**`**: Owns `createBroughtRenderer`, PixiJS v8 containers/graphics/textures/`BitmapText`, `RenderSync.system` + dedicated `PixiNodeRegistry` services, `AudioService` + `createProceduralSfx()`, `Keyboard.actions(window, KEY_BINDINGS)`, pointer listeners, and `isDesktopRuntime()` guards. Never mutates ECS state directly — only sends `FlowIntent` / `TurnIntent` via `Events.send(runtime, ...)` and reads state via `Inspector.run(runtime, InspectViewState)` and `Events.reader(runtime, ...)`.

### `src/sim/` File Map

1. **`src/sim/tuning.ts`**: `tuningSchema`, `TuningData`, pure helper `lockedTierFor(gold, milestones)`.
2. **`src/sim/controls.ts`**: Single source of truth `KEY_BINDINGS` for `@typeonce/ritmo-browser` `Keyboard`:
   ```ts
   export const KEY_BINDINGS = {
     primary: [' '],
     dieLeft: ['1', 'ArrowLeft'],
     dieRight: ['2', 'ArrowRight'],
     laneVault: ['a'],
     laneWard: ['s'],
     laneRaid: ['d'],
     bank: ['b', 'Enter'],
     coin: ['c'],
     pause: ['p', 'Escape'],
     restart: ['r'],
     mute: ['m'],
     reducedMotion: ['v'],
   } as const;
   ```
   - `KeyboardInput = Descriptor.Service<InputCapture.SourceOf<Keyboard.Actions<typeof KEY_BINDINGS>>>()('Game/KeyboardInput')`
   - `Input = Descriptor.TransientResource<InputCapture.SnapshotOf<typeof KeyboardInput>>()('Game/Input')`
3. **`src/sim/schema.ts`**:
   - `STEP = Clock.hz(60)`
   - `Time = Clock.resource('Game/Time', STEP)`
   - `Rng = Descriptor.ConstructedResource(Random.codec)('Game/Rng')`
   - `Tuning = Descriptor.ConstructedResource(tuningSchema)('Game/Tuning')`
   - `Transform2DFrag = createTransform2DFragment('Game')` (`Transform2D`, `PreviousTransform2D`)
   - **Constructed Resources (Saved)**:
     - `MatchState = Descriptor.ConstructedResource(matchStateSchema)('Game/MatchState')`:
       ```ts
       seatSchema = z.object({
         bankedGold: z.int().min(0),
         lockedTier: z.int().min(0),
         shield: z.int().min(0),
         luckyCoins: z.int().min(0),
         raidsDealt: z.int().min(0),
         bustCount: z.int().min(0),
         crownSweeps: z.int().min(0),
       });
       matchStateSchema = z.object({
         player: seatSchema,
         ai: seatSchema,
         matchIndex: z.int().min(1),
       });
       ```
     - `TurnState = Descriptor.ConstructedResource(turnStateSchema)('Game/TurnState')`:
       ```ts
       turnStateSchema = z.object({
         activeSide: z.enum(['player', 'ai']),
         turnNumber: z.int().min(1),
         claimedFaces: z.array(z.int().min(1).max(6)).max(6),
         pendingVault: z.int().min(0),
         vaultCount: z.int().min(0),
         pendingWard: z.int().min(0),
         wardCount: z.int().min(0),
         pendingRaid: z.int().min(0),
         raidCount: z.int().min(0),
         coinUsedThisRoll: z.boolean(),
         rollSerial: z.int().min(0),
         aiNextActionAt: deadlineSchema(STEP).nullable(),
         lastSummary: lastSummarySchema.nullable(),
       });
       ```
       (`lastSummary` is a strict tagged union with ids & numbers only — NEVER prose sentences: `{ _tag: 'Rolled', side, d0, d1, isDoubles } | { _tag: 'Slotted', side, pip, lane, gain, doublesBonus, chainBonus } | { _tag: 'Banked', side, goldAdded, shieldAdded, raidDealt, shieldBroken, goldDrained, milestoneLocked, crownSweep } | { _tag: 'Busted', side, lostVault, lostWard, lostRaid } | { _tag: 'CoinReroll', side, wasRescue }`.)
   - **Constructed Components (Saved)**:
     - `DieActor = Descriptor.ConstructedComponent(z.object({ slot: z.union([z.literal(0), z.literal(1)]) }))('Game/DieActor')` (node-identity renderable; never rewritten after spawn)
     - `DieVisual = Descriptor.ConstructedComponent(z.object({ face: z.int().min(1).max(6), visible: z.boolean(), valid: z.boolean(), selected: z.boolean(), isDoubles: z.boolean(), ownerSide: z.enum(['player', 'ai']), rollSerial: z.int().min(0) }))('Game/DieVisual')` (updated on roll/select/phase changes; listed in `redrawOn`)
     - `LaneToken = Descriptor.ConstructedComponent(z.object({ lane: z.enum(['vault', 'ward', 'raid']), slotIndex: z.int().min(0).max(5), pip: z.int().min(1).max(6), power: z.int().min(1), ownerSide: z.enum(['player', 'ai']), isDoubles: z.boolean() }))('Game/LaneToken')` (spawned on slot, despawned on bank/bust/restart)
   - **Events**:
     - `FlowIntent = Descriptor.Event<FlowIntentPayload>()('Game/FlowIntent')` — `{ _tag: 'StartGame' } | { _tag: 'TogglePause' } | { _tag: 'RestartGame' }`
     - `TurnIntent = Descriptor.Event<TurnIntentPayload>()('Game/TurnIntent')` — `{ side: Side, action: { _tag: 'Roll' } | { _tag: 'SelectDie', dieIndex: 0 | 1 } | { _tag: 'AssignLane', lane: LaneId, dieIndex?: 0 | 1 } | { _tag: 'Push' } | { _tag: 'Bank' } | { _tag: 'UseLuckyCoin' } | { _tag: 'AcceptBust' } }`
     - `TurnEvent = Descriptor.Event<TurnEventPayload>()('Game/TurnEvent')` — tagged domain events consumed by view juice/FX (`MatchStarted`, `RollResolved`, `DieSelected`, `DieSlotted`, `CoinSpent`, `TurnBanked`, `MilestoneLocked`, `RaidHit`, `CrownSweep`, `TurnBusted`, `MatchEnded`)
     - `SfxEvent = Descriptor.Event<SfxEventPayload>()('Game/SfxEvent')` — `{ cue: 'uiClick' | 'diceRoll' | 'dieSelect' | 'slotVault' | 'slotWard' | 'slotRaid' | 'coinSpend' | 'bank' | 'milestoneLock' | 'raidHit' | 'bust' | 'crownSweep' | 'victory' | 'defeat', combo?: number, intensity?: number }`
     - `UiToggleEvent = Descriptor.Event<{ _tag: 'ToggleMute' } | { _tag: 'ToggleReducedMotion' }>()('Game/UiToggleEvent')`
   - **Named Schema Binding**:
     ```ts
     const Root = Schema.defineRoot('Game');
     const coreFragment = Schema.fragment({
       components: { DieActor, DieVisual, LaneToken },
       resources: { Time, Rng, Tuning, MatchState, TurnState, Input },
       events: { FlowIntent, TurnIntent, TurnEvent, SfxEvent, UiToggleEvent },
     });
     const bound = Schema.bind(coreFragment, Transform2DFrag, Root);
     type SchemaOf = typeof bound.schema;
     export interface GameSchema extends SchemaOf {}
     const named: GameSchema = bound.schema;
     export const Game = Schema.bind(named, Root);
     ```
   - **Finite State Machines (`Machine.make` with Explicit Compile-Time `transitions`)**:
     - `GameFlow = Machine.make(Game, 'Game/GameFlow', { Title: {}, Playing: {}, Paused: {}, GameOver: z.object({ winner: z.enum(['player', 'ai']), playerGold: z.int().min(0), aiGold: z.int().min(0), turns: z.int().min(1) }) }, { transitions: { Title: ['Playing'], Playing: ['Paused', 'GameOver'], Paused: ['Playing'], GameOver: ['Playing'] } })`
     - `TurnPhase = Machine.make(Game, 'Game/TurnPhase', { ReadyToRoll: {}, ChooseSlot: z.object({ d0: z.int().min(1).max(6), d1: z.int().min(1).max(6), selectedIndex: z.union([z.literal(0), z.literal(1)]), isDoubles: z.boolean() }), DecidePushOrBank: {}, BustRescue: z.object({ d0: z.int().min(1).max(6), d1: z.int().min(1).max(6) }) }, { transitions: { ReadyToRoll: ['ChooseSlot', 'BustRescue', 'ReadyToRoll'], ChooseSlot: ['DecidePushOrBank', 'ChooseSlot', 'BustRescue', 'ReadyToRoll'], DecidePushOrBank: ['ChooseSlot', 'BustRescue', 'ReadyToRoll'], BustRescue: ['ChooseSlot', 'ReadyToRoll'] } })`
4. **`src/sim/rules.ts`**: Pure helper functions (no module state, no mutation of inputs):
   - `computeBustChancePercent(claimedCount)` -> `Math.round(((k * k) / 36) * 100)` (`0, 3, 11, 25, 44, 69`)
   - `computeLaneGain(lane, pip, isDoubles, turn, tuning)` -> `{ gain, chainBonus, doublesBonus, effectiveDelta }`
   - `computeTurnPreviews(turn, match, phase, tuning)` -> exact lane gain previews for UI & AI
   - `computeEffectiveRaid(pendingRaid, opponent)` -> `{ shieldBroken, goldDrained, effectiveTotal }`
   - `initialMatchState(tuning, matchIndex)` & `initialTurnState(activeSide, turnNumber, aiNextActionAt)`
   - `dieRestPosition(slot, board)` & `laneTokenPosition(lane, slotIndex, board)`
5. **`src/sim/ai.ts`**: Pure deterministic AI decision helper `decideBrokerAction(turn, match, phase, tuning): TurnIntentAction` using the exact 36-pair 2d6 EV formula in §2.
6. **`src/sim/systems.ts`**:
   - **`CaptureInput`**: `InputCapture.system(Game, { name: 'Game/CaptureInput', source: KeyboardInput, resource: Input })`
   - **`AdvanceTime`**: `Clock.system(Game, { name: 'Game/AdvanceTime', resource: Time, hold: [Condition.not(Condition.inState(GameFlow, 'Playing'))] })`
   - **`SpawnTabletopActors`** (in `setup` schedule): spawns the 2 persistent `DieActor` entities (`slot: 0`, `slot: 1`) with initial `DieVisual` (`visible: false`) and `Transform2D` / `PreviousTransform2D` from `Tuning.board`.
   - **`TranslateKeyboardIntents`**: reads `Input` (`thisTick`), `GameFlow`, `TurnPhase`, `TurnState`, `MatchState`; translates pressed key edges into `FlowIntent` (`StartGame`, `TogglePause`, `RestartGame`), `TurnIntent` (only when `GameFlow === 'Playing'` and `turnState.activeSide === 'player'`), and `UiToggleEvent` (`ToggleMute`, `ToggleReducedMotion`).
   - **`HandleMatchFlow`**: reads `FlowIntent` (`thisTick`), `GameFlow`, `TurnPhase`, writes `MatchState`, `TurnState`, `nextMachines: { flow, turnPhase }`, queries `LaneToken` entities (`commands.despawn`) and `DieVisual` entities (hides dice), emits `TurnEvent` (`MatchStarted`) & `SfxEvent` (`uiClick`). Handles `Title -> Playing`, `Playing <-> Paused`, and `RestartGame` (from `Playing`, `Paused`, or `GameOver`).
   - **`StepBrokerAi`** (gated `when: [Condition.inState(GameFlow, 'Playing')]`): reads `Time`, `Tuning`, `MatchState`, `TurnPhase`, writes `TurnState` (to schedule/clear `aiNextActionAt`), emits `TurnIntent` (`{ side: 'ai', action }`) when `turnState.activeSide === 'ai'` and `Clock.reached(time, deadline)`.
   - **`ProcessTurnIntent`** (gated `when: [Condition.inState(GameFlow, 'Playing')]`): reads `TurnIntent` (`thisTick`), `Time`, `Tuning`, writes `Rng`, `MatchState`, `TurnState`, `machines: { turnPhase: Game.System.updateMachine(TurnPhase) }`, `nextMachines: { flow: Game.System.nextState(GameFlow), turnPhase: Game.System.nextState(TurnPhase) }`, queries `LaneToken` (for despawning on turn end) and `DieActor` + `DieVisual` (updates `DieVisual` on roll/select/clear), `commands: Command.allow(Command.spawns(LaneToken, Transform2DFrag.Transform2D, Transform2DFrag.PreviousTransform2D), Command.despawns())`, emits `TurnEvent` & `SfxEvent`.
   - **`SyncDieTransforms`** (gated `when: [Condition.inState(GameFlow, 'Playing')]`): copies `Transform2D -> PreviousTransform2D` and updates `DieVisual` / resting board position (`dieRestPosition`) cleanly on every tick so `RenderSync` stays exact across restores.
   - **`InspectViewState`** (`Game.Inspector('Game/InspectViewState', ...)`): single read-only projection returning plain view data: `{ flow, turnPhase, match, turn, bustPercent, previews, elapsed, dice, laneTokens }` (NO query iteration in view/UI code!).
   - **Schedules**:
     - `setup = Game.Schedule(SpawnTabletopActors, Game.Schedule.applyDeferred())`
     - `update = Game.Schedule(CaptureInput, AdvanceTime, TranslateKeyboardIntents, HandleMatchFlow, Game.Schedule.applyStateTransitions(), Game.Schedule.when([Condition.inState(GameFlow, 'Playing')], StepBrokerAi, ProcessTurnIntent, SyncDieTransforms), Game.Schedule.applyStateTransitions())`
       *(Note: `applyStateTransitions()` also flushes deferred commands like `applyDeferred()`, so `LaneToken` spawns/despawns and `GameFlow`/`TurnPhase` moves commit cleanly at each boundary!)*
7. **`src/sim/index.ts`**: Exports `SAVE_FINGERPRINT` (updated after every schema change to match `ritmo-devtools lint src/lint.ts`), `createInitialResources(tuning, seed?)`, `createInitialMachines()`, `makeSimulation(options)` (headless runtime with `Keyboard.scripted` default if `keyboard` omitted), `setup`, `update`, `InspectViewState`, and re-exports `schema`, `systems`, `tuning`, `controls`, `rules`, `ai`.
8. **`src/lint.ts`**:
   ```ts
   import { Debug, HostClock } from '@typeonce/ritmo';
   import { FlowIntent, makeSimulation, setup, SfxEvent, TurnEvent, TurnIntent, UiToggleEvent, update } from './sim/index.ts';

   export const lintTarget = async () => {
     const { default: tuning } = await import('./data/tuning.json', { with: { type: 'json' } });
     return {
       runtime: makeSimulation({
         tuning,
         debug: Debug.enable({ hostClock: HostClock.test() }),
       }),
       schedules: { setup, update },
       hostEvents: [FlowIntent, TurnIntent],
       hostReads: [TurnEvent, SfxEvent, UiToggleEvent],
     };
   };
   ```

### `src/view/` File Map

1. **`src/view/palette.ts`**: Cohesive Emerald Felt & Burnished Brass color constants, typography presets (`BitmapFont.install` for `'ParlourDisplay'` and `'ParlourMono'`), and cached procedural textures (`generateTexture` for 6 ivory die faces `1..6`, locked-out muted die faces, brass coin disc, spark particle dot) — created once on init, destroyed cleanly on `dispose()`.
2. **`src/view/renderSync.ts`**:
   - Declares TWO separate registry services (strictly 1 registry per `RenderSync.system`):
     - `DiceRegistryService = Descriptor.Service<NodeRegistry.HierarchicalNodeRegistry<PIXI.Container>>()('Game/DiceRegistry')`
     - `LaneTokenRegistryService = Descriptor.Service<NodeRegistry.HierarchicalNodeRegistry<PIXI.Container>>()('Game/LaneTokenRegistry')`
   - `SyncRolledDice = RenderSync.system(Game, { name: 'Game/SyncRolledDice', renderable: DieActor, transform: Transform2DFrag.Transform2D, registry: DiceRegistryService, select: { visual: Game.Query.read(DieVisual) }, redrawOn: [DieVisual], create: ..., apply: ... })`
     - Each die node is a `PIXI.Container` holding cached ivory face sprite + selection brass border + clickable `eventMode = 'static'`, `cursor = 'pointer'`, dispatching `{ _tag: 'SelectDie', dieIndex: slot }` via callback -> `Events.send(runtime, TurnIntent, ...)`.
   - `SyncLaneTokens = RenderSync.system(Game, { name: 'Game/SyncLaneTokens', renderable: LaneToken, transform: Transform2DFrag.Transform2D, registry: LaneTokenRegistryService, create: ..., apply: ... })`
     - Renders crisp mini die-pip chips with lane tint & power pill (`+6`) sitting neatly inside the Vault / Ward / Raid lanes.
   - `renderSchedule = Game.Schedule(SyncRolledDice, SyncLaneTokens)`
3. **`src/view/audio.ts`**:
   - Wraps `createBroughtAudioService({ disableAutoPause: false, unlockOnKeyDown: true, volumes: { master: 0.85, sfx: 0.9, ui: 0.7 } })` + `createProceduralSfx({ audioService })`.
   - Gesture-unlocks cleanly on first `pointerdown` (no `preventDefault`) in addition to `unlockOnKeyDown: true`.
   - Plays layered, crisp Web Audio cues mapped to every `SfxEvent.cue` with subtle pitch jitter (`1 ± tuning.juice.pitchJitter` drawn from view-only `Random.make(0xc0ffee)`):
     - `diceRoll`: triple staggered short wood-tap `triangle` bursts (`260 → 180 Hz`, `0.045s`)
     - `dieSelect` / `uiClick`: crisp brass tick (`620 → 740 Hz`, `triangle`, `0.04s`)
     - `slotVault`: warm major chime ascending with `combo` (`523 / 587 / 659 / 784 Hz`, `sine` + soft harmonic)
     - `slotWard`: resonant teal bell (`440 → 660 Hz`, `sine`, `0.11s`)
     - `slotRaid`: assertive low brass punch (`210 → 115 Hz`, `sawtooth` low gain `0.11`, `0.12s`)
     - `coinSpend`: sparkling two-note gold coin ring (`988 Hz` -> `1319 Hz`, `sine`, `0.09s`)
     - `bank`: rich three-note lock chord (`440`, `554`, `659 Hz`)
     - `milestoneLock`: deep vault latch + high brass chime (`220 → 330 Hz` + `880 Hz`)
     - `raidHit`: metallic shield clang (`310 → 140 Hz`, `triangle`) + gold scatter click
     - `bust`: clean descending minor slide (`330 → 196 Hz`, `triangle`, `0.24s`)
     - `crownSweep` / `victory`: bright 4-note rising arpeggio (`523, 659, 784, 1046 Hz`)
     - `defeat`: subdued 3-note descending cadence (`392, 349, 294 Hz`)
   - Supports `toggleMute()` (updates `audioService.setMuted('master', ...)`).
4. **`src/view/fx.ts`**:
   - View-only `FxController` (uses its own `Random.make(0xfeed)` for cosmetic particle scatter; zero impact on simulation determinism).
   - Manages:
     - Single pooled `PIXI.ParticleContainer<PIXI.Particle>` (`48` reusable particles, `dynamicProperties: { position: true, color: true, vertex: true }`, `visible = false` when active count is `0`, `eventMode = 'none'`).
     - Brief board trauma kick (damped offset applied only to `boardRoot` resting position, decaying to zero; strictly `0` when `reducedMotion === true`).
     - Short ease-out scale emphasis on newly rolled dice (`1.0 → 1.08 → 1.0` over `0.18s`) and newly slotted lane tokens (`0.82 → 1.0` over `0.16s`); instant when `reducedMotion === true`.
     - Ephemeral floating world callouts (`+8 GOLD`, `TIER 15 LOCKED!`, `-5 RAID`, `BUST!`, `CROWN SWEEP +10!`) with clean upward drift + alpha fade (fade-only when `reducedMotion === true`).
5. **`src/view/tabletop.ts`**:
   - Builds the Emerald Felt & Burnished Brass board inside `world2d` (`boardRoot` centered & uniformly scaled for any viewport `800×600` to `1920×1080`):
     - `1–6` Claimed Faces Strip + live `BitmapText` Bust Risk badge (`BUST 0%`..`69%`)
     - Recessed Dice Tray + Lucky Coin button (`COIN [C]` + remaining coin discs) + single-line static turn prompt
     - 3 interactive Action Lane panels (`VAULT [A]`, `WARD [S]`, `RAID [D]`) with icons, gain previews, and `BitmapText` pending subtotals
     - 2 large tactile bottom buttons (`ROLL / PUSH / ACCEPT BUST [Space]`, `BANK / RESCUE [B / C]`)
     - Dedicated child layers `diceLayer` (owned by `DiceRegistry`) and `laneTokenLayer` (owned by `LaneTokenRegistry`) mounted cleanly above the tray/lanes.
6. **`src/view/hud.ts`**:
   - Mounted in `renderer.hudLayer` (always above `world2d`).
   - Top-Left **YOU** panel (Gold bar with locked `15`/`30` ticks + padlock glyph, `BitmapText` Gold `00/45`, `BitmapText` Shield `00/12`, 2 Coin pips).
   - Top-Right **THE BROKER** panel (mirror Crimson bar + `15`/`30` ticks, `BitmapText` Gold `00/45`, `BitmapText` Shield `00/12`, 2 Coin pips).
   - Top-Center utility bar (`TURN 01` `BitmapText`, `PAUSE [P]`, `SFX [M]`, `MOTION [V]`, `RESTART [R]`, plus desktop-only `QUIT` guarded by `isDesktopRuntime()`).
   - Static, crisp centered modal overlays for **Title**, **Paused**, and **Game Over** (`eventMode = 'static'` on backdrop while visible so clicks don't bleed to the table; `visible = false` when closed).
   - **Static text rule**: Zero pulsing, shaking, bouncing, or rainbow loops on any HUD/menu/button text.
7. **`src/view/index.ts`**:
   - `createGameView(container, config, tuning)`:
     - Calls `createBroughtRenderer({ ...config.renderer, mount: container, resizeTo: container, enable3D: false })`.
     - Initializes `BitmapFont`, cached textures, `TabletopView`, `HudView`, `FxController`, `AudioController`, `Keyboard.actions(window, KEY_BINDINGS)`, `DiceRegistry`, `LaneTokenRegistry`.
     - Constructs the browser Ritmo runtime via `Game.Runtime.make` (sharing `createInitialResources` & `createInitialMachines` from `src/sim/index.ts`, adding `KeyboardInput`, `DiceRegistryService`, `LaneTokenRegistryService`).
     - Attaches `Events.reader(runtime, TurnEvent)`, `Events.reader(runtime, SfxEvent)`, `Events.reader(runtime, UiToggleEvent)`.
     - Attaches `renderer.app.renderer.on('resize', (w, h) => relayout(w, h))` + `ResizeObserver` on `container` calling `renderer.app.queueResize()`.
     - Exposes `window.__BROUGHT_DEBUG__` (read-only telemetry `{ backend, width, height, getState() }` ONLY — zero mutation hooks — aiding clean Tier 2 backend assertion).
     - `render(dtSeconds)`: ticks `renderSchedule`, drains `TurnEvent`/`SfxEvent`/`UiToggleEvent`, updates `TabletopView`, `HudView`, `FxController`, and calls `renderer.renderFrame()`.
     - `dispose()`: closes event readers, disposes keyboard, audio, registries, cached textures (`destroy(true)` ONLY on textures owned by `palette.ts`), `ResizeObserver`, and `renderer.dispose()`.

---

## 5. Assets & Audio (Fetch & Generation Plan)

### Strategy: 100% Original Procedural PixiJS v8 Art + Brought `createProceduralSfx()` Web Audio

- **Why procedural-first wins for Gilded Stakes**:
  - Tabletop felt, stitched brass borders, beveled ivory dice with crisp geometric pips, shield/vault/raid iconography, milestone padlocks, and gold coins render razor-sharp at arbitrary HiDPI DPR (`1×`/`2×`) across both `800×600` and `1280×720+` with zero blurriness.
  - **0 KB external binary overhead** -> instantaneous GitHub Pages load, zero subpath 404 risk, 100% original IP, and zero licence ambiguity.
- **Texture Caching & Performance Discipline**:
  - Bake die faces (`1..6` active ivory + `1..6` muted claimed), brass coin disc, lane icons, and particle dot **once** at init via `renderer.app.renderer.generateTexture(...)` or shared `GraphicsContext`. NEVER clear and redraw static shapes inside per-frame loops.
  - Pre-install `BitmapFont` once at init for all dynamic `BitmapText` counters.
- **Audio Pipeline**:
  - Client-only `createBroughtAudioService({ unlockOnKeyDown: true })` + `createProceduralSfx({ audioService })` from `brought/audio`.
  - Unlocks cleanly on first `pointerdown` or `keydown`; never plays before user gesture.
  - Headless Node tests inject `createNoopAudioService()` from `brought/core` (never importing `brought/audio` or `@pixi/sound`).
- **Optional CC0 Fallback (only if external Foley is desired later)**: Kenney *Casino Audio* (`https://kenney.nl/assets/casino-audio`, CC0 1.0) & *Interface Sounds* (`https://kenney.nl/assets/interface-sounds`, CC0 1.0) under `public/audio/` referenced via `./audio/...`. Not required for v1.
- **`games/gilded-stakes/CREDITS.md`**:
  - Created alongside the procedural art & audio commits, explicitly documenting:
    - Procedural Emerald Felt & Burnished Brass Tabletop Visuals (`src/view/palette.ts`, `src/view/tabletop.ts`, `src/view/hud.ts`) — Original code-generated PixiJS v8 art, author: Gilded Stakes contributors, licence: MIT / Repository licence.
    - Procedural Web Audio Synth Cues (`src/view/audio.ts`) — Original code-generated Web Audio synthesis via Brought `createProceduralSfx()`, author: Gilded Stakes contributors, licence: MIT / Repository licence.

---

## 6. Juice

Every feedback cue is **view-only**, driven strictly by committed simulation `TurnEvent` / `SfxEvent` streams on the same tick, smooth and restrained, and respects the **Reduced Motion (`V`)** toggle. All HUD/menu/button text remains **strictly static**.

| Gameplay Event | Motion / Scale Tween | Flash / Tint | Particles (Pooled) | Camera / Board Kick | Audio (`createProceduralSfx`) | Floating Callout | Tuning Keys (`tuning.json`) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `uiClick` / `dieSelect` | Subtle `1.04×` press settle | Brief brass border highlight | — | — | Crisp brass tick (`pitch ±5%`) | — | `juice.pitchJitter` |
| `RollResolved` | Ease-out settle (`0.88× → 1.06× → 1.0×`, `0.18s`) | Warm gold gleam on Doubles (`+2 SURGE`) | — | — | Triple staggered wooden dice taps | `DOUBLES +2!` (Doubles only) | `juice.rollTweenSeconds`, `juice.pitchJitter` |
| `DieSlotted` | Lane token pops smoothly (`0.82× → 1.0×`, `0.16s`) | Brief lane inlay highlight (`0.15s`) | — | — | Lane-specific tone (`slotVault` ascending w/ combo, `slotWard` bell, `slotRaid` low brass) | `+N VAULT / WARD / RAID` | `juice.slotTweenSeconds`, `juice.calloutSeconds` |
| `CoinSpent` | Coin icon glint fade | Brief gold tray shimmer (`0.18s`) | `8` gold sparks | — | Two-note bright coin ring | `LUCKY REROLL!` | `juice.bankFlashSeconds` |
| `TurnBanked` | — | Subtle gold bar flash (`0.24s`) | `12` gold sparks (`particlesBank`) | — | Warm 3-note bank chord | `+N GOLD` | `juice.bankFlashSeconds`, `juice.particlesBank` |
| `MilestoneLocked` | Padlock stamp settle (`1.12× → 1.0×`, `0.2s`) | Gold milestone flash (`0.28s`) | `16` brass sparks (`particlesMilestone`) | — | Vault latch + high brass chime | `TIER 15 / 30 LOCKED!` | `juice.particlesMilestone`, `juice.bankFlashSeconds` |
| `RaidHit` | Target bar subtle nudge | Brief crimson flash on opponent panel | `10` crimson/teal sparks (`particlesRaid`) | Light `5px` damped kick (off if Reduced Motion) | Metallic shield clang + drain click | `-N SHIELD` / `-N GOLD` | `juice.raidKickPixels`, `juice.particlesRaid`, `juice.traumaDecayPerSecond` |
| `TurnBusted` | — | Brief muted red vignette (`0.25s`) | — | Light `6px` damped kick (off if Reduced Motion) | Descending minor slide (`330 → 196 Hz`) | `BUST!` | `juice.bustKickPixels`, `juice.traumaDecayPerSecond` |
| `CrownSweep` | All 6 face badges flash gold | Bright emerald-gold mat shimmer | `22` gold sparks (`particlesCrownSweep`) | — | Rising 4-note fanfare arpeggio | `CROWN SWEEP +10!` | `juice.particlesCrownSweep` |
| `MatchEnded` (`victory`/`defeat`) | Clean modal fade-in (`0.2s`) | — | `20` gold sparks on Victory only | — | Victory arpeggio / subdued defeat cadence | — | `juice.particlesCrownSweep` |

---

## 7. Features, in Build Order (1 Feature = 1 Clean Commit)

Each feature below is implemented inside `D:\personal\games\brought-games\games\gilded-stakes\`, verified with `pnpm run check` (updating `SAVE_FINGERPRINT` whenever saved schemas change), and committed individually inside `D:\personal\games\brought-games` using specific paths (`git add games/gilded-stakes/...`).

1. **Feature 1 — Tuning Data, Core Schemas, State Machines & Tabletop Entities** (`games(gilded-stakes): add tuning data, core schemas, and state machines`)
   - Update `brought.config.json` & `index.html` background to `#0b1f17`.
   - Add `src/data/tuning.json`, `src/sim/tuning.ts` (`tuningSchema`, `lockedTierFor`), `src/sim/controls.ts` (`KEY_BINDINGS`, `KeyboardInput`, `Input`).
   - Replace starter schema in `src/sim/schema.ts` with `GameFlow`, `TurnPhase` (both with explicit `transitions`), `MatchState`, `TurnState`, `Tuning`, `Rng` (`Random.codec`), `Time` (`Clock`), `Transform2DFrag` (`createTransform2DFragment('Game')`), `DieActor`, `DieVisual`, `LaneToken`, `FlowIntent`, `TurnIntent`, `TurnEvent`, `SfxEvent`, `UiToggleEvent`.
   - Implement `SpawnTabletopActors`, `CaptureInput`, `AdvanceTime`, `TranslateKeyboardIntents`, `HandleMatchFlow`, `InspectViewState`, updated `src/sim/index.ts` (pinned `SAVE_FINGERPRINT`), and updated `src/lint.ts` (`hostEvents`, `hostReads`).
   - **Tier 1 Tests (`tests/flow.test.ts`)**: verify `tuning.json` validates against `tuningSchema`, Title -> Playing -> Paused -> Playing -> Restart transitions via both `Events.send(FlowIntent)` and `Keyboard.scripted`, clock holds while Paused, `assertSnapshotRoundTrip`, and `assertDeterministicRun`.

2. **Feature 2 — Core Dice Roll, Lane Slotting, Chain/Doubles Surge, Bank & Milestones** (`games(gilded-stakes): add dice roll, lane slotting, banking, and milestones`)
   - Add `src/sim/rules.ts` (`computeBustChancePercent`, `computeLaneGain`, `computeEffectiveRaid`, `computeTurnPreviews`, board layout coordinates).
   - Implement `ProcessTurnIntent` and `SyncDieTransforms` in `src/sim/systems.ts`: 2d6 deterministic rolling, `SelectDie`, `AssignLane` (`vault`/`ward`/`raid`) with Vault `+2*(n-1)` chain bonus, Raid `+1*(n-1)` chain bonus, Doubles `+2` surge, `LaneToken` entity spawning/despawning, `Push`, `Bank` (Gold + Milestone locks at `15`/`30` + Shield cap `12` + Raid breaking Shield then unlocked Gold only + Win at `45`), and illegal-intent rejection (wrong side, claimed face, wrong phase).
   - **Tier 1 Tests (`tests/rules.test.ts`)**: exhaustive deterministic tests for Vault chain math, Raid chain math, Doubles surge, Ward cap `12`, Raid hitting Shield first then unlocked Gold without ever piercing locked `15`/`30` milestones, immediate Win at `>= 45`, illegal-action no-ops, `assertSnapshotRoundTrip` mid-turn (preserving `rolledDice`, `claimedFaces`, `LaneToken` entities), and `assertDeterministicRun`.

3. **Feature 3 — Bust, Lucky Coin Reroll/Rescue & Crown Sweep** (`games(gilded-stakes): add bust rescue, lucky coins, and crown sweep`)
   - Complete `BustRescue` state handling in `ProcessTurnIntent`: rolling two already-claimed faces with `!coinUsedThisRoll && luckyCoins > 0` transitions to `BustRescue`; `UseLuckyCoin` in `ChooseSlot` or `BustRescue` spends 1 coin, sets `coinUsedThisRoll = true`, and rerolls (second bust on same roll busts immediately without re-entering `BustRescue`); `AcceptBust` forfeits all pending progress and passes turn.
   - Complete `CrownSweep`: claiming the 6th unique face (`1`–`6`) adds `+10` Gold jackpot, emits `CrownSweep`, and auto-banks (triggering milestones, raid, and win check).
   - **Tier 1 Tests (`tests/luck-mechanics.test.ts`)**: seeded deterministic tests forcing exact Bust (with & without coin), `BustRescue -> UseLuckyCoin` recovery, `BustRescue -> UseLuckyCoin -> Bust` enforcing max-1-coin-per-roll, `BustRescue -> AcceptBust` forfeiting pending pot, pre-slot `ChooseSlot -> UseLuckyCoin` reroll, and 6-face `CrownSweep` `+10` auto-bank + win trigger, plus snapshot round-trip during `BustRescue`.

4. **Feature 4 — Deterministic AI Rival ("The Broker")** (`games(gilded-stakes): add deterministic Broker AI rival`)
   - Add `src/sim/ai.ts` (`decideBrokerAction` with exact 36-pair 2d6 EV push/bank calculation, utility scoring for immediate win / milestone lock / Raid threat / Ward exposure, and BustRescue coin heuristic).
   - Implement `StepBrokerAi` in `src/sim/systems.ts` paced by `Clock.deadline(time, aiStepDuration)` (`0.45s`), emitting `TurnIntent` (`{ side: 'ai', ... }`) into `ProcessTurnIntent`.
   - **Tier 1 Tests (`tests/ai.test.ts`)**: verify AI waits for `Clock.deadline` (frozen during `Paused`), always banks an immediate win, never wastes Raid on a locked-milestone zero-shield player, prioritizes Raid when player `>= 36` Gold, uses BustRescue coin on high pots (`>= 10`) and skips on tiny pots, plays complete multi-turn matches to GameOver without deadlocks across 10 different seeds, and passes `assertDeterministicRun` + `assertSnapshotRoundTrip` mid-AI-turn.

5. **Feature 5 — WebGPU-First Tabletop Renderer, `RenderSync` & Responsive HUD** (`games(gilded-stakes): add WebGPU tabletop renderer, RenderSync, and responsive HUD`)
   - Add `src/view/palette.ts` (Emerald Felt & Burnished Brass palette, `BitmapFont.install`, cached procedural die/coin/icon/particle textures), `src/view/renderSync.ts` (`DiceRegistryService` + `SyncRolledDice`, `LaneTokenRegistryService` + `SyncLaneTokens`), `src/view/tabletop.ts` (`1–6` Claimed Faces Strip, Bust %, Dice Tray, Lucky Coin control, Vault/Ward/Raid interactive lanes with live gain previews, Roll/Push/Bank buttons), `src/view/hud.ts` (Player & Broker Gold/Milestone/Shield/Coin panels using `BitmapText`, top utility bar with `isDesktopRuntime()` guard, static Title / Paused / Game Over modals), and wire `src/view/index.ts` & `src/main.ts` (`FixedLoop.start`, `Keyboard.actions`, resize observer, clean `dispose()`).
   - Add `games/gilded-stakes/CREDITS.md` crediting procedural visuals.
   - Verify `pnpm run check` and `pnpm run build` (`dist-web/` with strictly relative `./` paths).

6. **Feature 6 — Procedural Web Audio, Event-Driven Juice & Reduced Motion** (`games(gilded-stakes): add procedural audio, event-driven juice, and reduced motion`)
   - Add `src/view/audio.ts` (`createBroughtAudioService({ unlockOnKeyDown: true })` + `createProceduralSfx({ audioService })` layered synth cues for all 14 `SfxEvent` cues, mute toggle `M`).
   - Add `src/view/fx.ts` (pooled 48-particle `ParticleContainer<Particle>`, restrained die/token settle tweens, light damped board trauma kick on Raid/Bust, floating fade-out world callouts, full `reducedMotion` toggle `V`).
   - Update `src/view/index.ts` to drain `SfxEvent`, `TurnEvent`, and `UiToggleEvent` via `Events.reader(runtime, ...)` on the same tick.
   - Update `games/gilded-stakes/CREDITS.md` with procedural Web Audio credit.
   - **Tier 1 Test (`tests/audio-events.test.ts`)**: verify using `createNoopAudioService()` (`brought/core`) and `Events.reader(runtime, SfxEvent)` that every key gameplay event (`diceRoll`, `slotVault`, `slotWard`, `slotRaid`, `coinSpend`, `bank`, `milestoneLock`, `raidHit`, `bust`, `crownSweep`, `victory`) emits on the exact simulation tick with zero view/audio imports.

7. **Feature 7 — Quick Browser Sanity QA & Hub Cover Capture** (`games(gilded-stakes): capture hub cover and finalize docs`)
   - Run `pnpm run build` (`dist-web/`), launch a fast Playwright Chromium sanity check with `BROUGHT_WEBGPU_CHROMIUM_ARGS`:
     - Assert HTTP 200, `0` console errors, `0` page errors, `0` failed requests.
     - Assert active renderer backend is `'webgpu'` or `'webgl'` (never `'canvas'`) and canvas has non-zero bounding box.
     - Click Play (or press `Space`), roll dice, slot a die into a lane, verify scene/HUD updates cleanly at both `800×600` and `1280×720`.
     - Inspect 1–2 quick screenshots to verify crisp alignment, static text readability, and zero overlapping elements.
     - Capture clean 16:9 `1280×720` **`games/gilded-stakes/cover.png`** showcasing an active mid-turn parlour board (emerald felt, crisp rolled dice, populated lanes, gold/milestone meters).
   - Update `README.md` if any details/controls changed and verify `pnpm run check` + `pnpm exec brought doctor` pass 100%.

---

## 8. Verification & Publish Plan

### Tier 1 — Exhaustive Headless ECS Verification (`pnpm run check`, Node)

Run before **every** commit:
1. `tsc --noEmit` — zero TypeScript errors (`strict: true`, `noErrorTruncation: false`).
2. `oxlint --type-aware` — zero warnings/errors across all **22 `ritmo/*` rules** in flat `.oxlintrc.json`.
3. `ritmo-devtools lint src/lint.ts` — zero warnings/errors (schedule validity, `SAVE_FINGERPRINT`, simulation coverage, version parity).
4. `vitest run` — fast headless Node simulation suite covering:
   - `tests/flow.test.ts`: tuning JSON validation, Title/Playing/Paused/GameOver/Restart transitions, keyboard scripted controls (`Keyboard.scripted`), clock hold on pause.
   - `tests/rules.test.ts`: 2d6 rolling, Vault/Ward/Raid gains, chain bonuses, Doubles surge, Shield cap, Raid piercing Shield then unlocked Gold while respecting `15`/`30` milestone locks, Win at `45`, invalid-intent rejection.
   - `tests/luck-mechanics.test.ts`: Bust, BustRescue, Lucky Coin reroll, max-1-coin-per-roll enforcement, AcceptBust pot loss, 6-face Crown Sweep `+10` auto-bank.
   - `tests/ai.test.ts`: Broker AI pacing (`Clock.deadline`), exact EV push/bank, immediate-win banking, milestone defense, urgent Raid targeting, 10-seed full-match completion without deadlocks.
   - `tests/audio-events.test.ts`: `SfxEvent` & `TurnEvent` emission on exact simulation ticks with `createNoopAudioService()`.
   - Determinism & Save/Restore across all suites via `assertDeterministicRun` and `assertSnapshotRoundTrip` from `brought/testing`.

### Tier 2 — Quick Browser Sanity QA (Playwright Chromium, NOT a Full Playthrough)

- Serve built `dist-web/` locally; launch Playwright Chromium with `BROUGHT_WEBGPU_CHROMIUM_ARGS` (`['--enable-gpu', '--enable-unsafe-webgpu']`).
- Verify HTTP 200, zero `console.error`/`pageerror`/404s, active backend (`'webgpu'` or `'webgl'`, never `'canvas'`), visible responsive canvas at `800×600` and `1280×720`, one basic Play -> Roll -> Slot -> Bank interaction updating HUD/board cleanly, inspect 1–2 quick screenshots, and capture `games/gilded-stakes/cover.png` (`1280×720`).

### Publish & Final Gate (Owned by Coordinator / Final Reviewer)

1. Inside `D:\personal\games\brought-games\games\gilded-stakes`:
   - `pnpm exec brought doctor` (0 FAILs, 12/12 skills linked)
   - `pnpm run check` (all 4 gates pass)
   - `pnpm exec brought build` (`dist-web/` relative `./` URLs verified)
2. Inside `D:\personal\games\brought-games`:
   - `node scripts/publish-game.mjs games/gilded-stakes --build`
   - `pnpm run validate`
   - Quick subpath preview sanity check (`pnpm run preview` -> `http://127.0.0.1:4173/brought-games/` -> click Play -> `http://127.0.0.1:4173/brought-games/games/gilded-stakes/` -> zero 404s/errors, live canvas renders).
   - Stage specific paths (`git add games/gilded-stakes site/games/gilded-stakes site/games.json`), commit `games(gilded-stakes): publish Gilded Stakes`, push `origin main`, watch GitHub Pages workflow (`gh run watch`), and confirm HTTP 200 at `https://bratyxd.github.io/brought-games/games/gilded-stakes/`.

---

## Deviations

- **Inline SVG favicon (`index.html`)**: Added a zero-dependency inline SVG `data:image/svg+xml` die favicon to `index.html` so Chromium never logs `/favicon.ico` 404 console errors when serving `dist-web/`.
- **Crown Sweep deferred token guard (`src/sim/systems.ts`)**: When claiming the 6th unique face triggers an immediate Crown Sweep auto-bank, `ProcessTurnIntent` skips queueing a deferred `LaneToken` spawn for the 6th die so the simultaneous `clearLaneTokens()` despawn leaves zero stray lane tokens on the board.
- **Readonly schema arrays (`src/sim/tuning.ts`, `src/sim/schema.ts`)**: Marked `milestones` and `claimedFaces` `.readonly()` in Zod 4 schemas to match Ritmo's `ReadonlyValue<T>` read cells cleanly under strict TypeScript 7.1; pinned `SAVE_FINGERPRINT = '4691bb9ef4633070'`.
- **Frame-stepped procedural audio queue (`src/view/audio.ts`)**: Scheduled staggered multi-note synth tones through `audio.step(dtSeconds)` instead of `setTimeout` so notes cancel cleanly on mute or `dispose()`.
- **Playwright Chromium launch channel (Tier 2 sanity)**: Local Playwright `chromium_headless_shell-1260` binary was not pre-downloaded on this machine, so the quick Tier 2 browser sanity check launched system Google Chrome (`channel: 'chrome'`) with `BROUGHT_WEBGPU_CHROMIUM_ARGS`, confirming live hardware `'webgpu'` backend with 0 errors.
