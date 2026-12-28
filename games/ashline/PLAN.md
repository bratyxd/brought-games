# Ashline — Implementation Plan

> Authoritative design and engineering blueprint for **Ashline** (`D:\personal\games\brought-games\games\ashline`).
> Built on the **Brought Engine** (`@typeonce/ritmo@0.30.0` deterministic ECS + WebGPU-first PixiJS v8 + `@pixi/sound@6.2.0` + Vite 8 + Electron 45).
> Every rule in `D:\personal\engines\brought\AGENTS.md`, `.agents/skills/brought/SKILL.md`, `.agents/skills/ritmo/SKILL.md`, `.agents/skills/pixijs/SKILL.md`, and `.agents/skills/pixijs-sound/SKILL.md` is binding.

---

## 1. Brief & Acceptance Checklist

### User Brief (Binding Requirements)
Build a session-based **Moving Frontier Steam Train** game inspired by *Barotrauma* / *Lovers in a Dangerous Spacetime* meets *Snowpiercer* / *FTL* — proving the core real-time multi-station train-crew chaos and between-leg persistent train/frontier loop.
- **NO SpacetimeDB and NO multiplayer networking.**
- **Replace the 3 co-op human friends with 3 smart, readable AI Crew Bots** (**Stoker**, **Gunner**, **Fixer**) so Player + 3 bots = 4-person crew aboard the moving train.
- **Keep train/frontier progression locally persistent across route legs** (using Ritmo `Snapshot` + `localStorage` strictly in `src/view/` persistence helper, keeping `src/sim/` 100% pure headless ECS with ZERO `localStorage` or DOM!).
- **Core requirements**:
  1. Cutaway top-down 2D moving armored steam train: 4 connected train cars (**Locomotive Cab**, **Boiler/Furnace Car**, **Gun & Harpoon Deck**, **Cargo/Supply Car**) racing along multi-lane frontier tracks (3 lanes) through the Ash Wastes with scrolling parallax terrain, sleepers/sparks, and clear sightlines.
  2. Real-time multi-station crew scramble:
     - **Helm / Track Switch & Throttle (Cab)**: switch between track lanes to dodge rockfalls, broken rails, hazards, and line up trackside loot/wrecks; adjust throttle (faster = quicker arrival & momentum, slower = safer dodging & grappling).
     - **Boiler / Furnace**: feed coal/fuel to maintain steam pressure (powers speed and weapon/harpoon recharge) and vent/cool overheating before furnace fires break out.
     - **Turrets & Harpoon Deck**: aim & fire cannons at pursuing frontier raiders / track hazards / obstacles, and fire a trackside **Harpoon/Grapple** to snag passing scrap crates and salvage wrecks before the train leaves them behind.
     - **Repair & Fire Fighting**: grab tools/extinguisher (or interact at damaged/burning sections) to patch hull breaches, put out spreading fires, and revive downed bots.
  3. **3 Readable, Smart AI Crew Bots** (Stoker, Gunner, Fixer): distinct role silhouettes/badges, physically walk through train cars carrying coal/repair items, operate unattended stations, yield smoothly when player takes over a station, and react immediately to player quick station ping / rally orders (`1`/`2`/`3` or clicking a station/crisis). Helpful yet keep runs thrilling and reactive.
  4. **Session-Based Route Legs + Persistent Outpost Workshop Loop**:
     - Frontier Route Map: pick a short, punchy route leg (~2–3 minutes per leg, playable & crisp) between Frontier Outpost Towns with distinct hazard profiles, raider waves, and cargo contracts.
     - Persistent Outpost & Train Upgrades: arriving completes the contract, upgrades destination town prosperity/supply status, and opens the **Station Workshop** (spend Scrap/Fuel to repair hull, upgrade Boiler / Turrets / Armor / Harpoon, pick next contract, auto-save persistent train/frontier state via Ritmo `Snapshot` in `src/view/`). Title screen supports Continue Saved Train (when valid snapshot exists) & New Run.
     - Reaching 0 Hull or catastrophic Boiler Meltdown triggers a dramatic Wrecked screen with instant Retry Leg / New Run.

### Binding Acceptance Checklist (Verified at Final Gate)
- [ ] **No multiplayer / no SpacetimeDB**: 100% single-player + 3 deterministic ECS AI bots (`Stoker`, `Gunner`, `Fixer`).
- [ ] **Cutaway 4-car moving train on 3-lane tracks**: Rear-to-front cars (**Cargo/Supply Car**, **Gun & Harpoon Deck**, **Boiler/Furnace Car**, **Locomotive Cab**) linked by passable coupling gangways, scrolling left-to-right across 3 horizontal rail lanes with parallax Ash Wastes terrain, sleepers, sparks, and clear forward sightlines.
- [ ] **Helm station (Cab)**: switch across 3 track lanes with smooth transition + adjust 4 throttle notches (`0` Crawl -> `3` Overdrive) trading speed/heat vs dodge/grapple window.
- [ ] **Boiler & Vent stations (Boiler Car)**: physically fetch Coal from Cargo Car hopper -> feed Furnace for Steam Pressure (+ heat); vent excess heat at Steam Vent Valve before overheat ignites Furnace Fires or triggers Boiler Meltdown.
- [ ] **Turret & Harpoon stations (Gun/Harpoon Deck)**: aim & fire Cannon Turret at Sand-Skiff & Gun-Truck raiders and destructible Rockfalls; aim & fire tethered Harpoon Winch to snag passing Salvage Crates & Derelict Wrecks for Scrap + Fuel.
- [ ] **Repair, Firefighting & Revive**: grab Extinguisher / Wrench in Cargo Car (or work slower bare-handed) to extinguish spreading Fires, patch Hull Breaches, and revive Downed bots/player.
- [ ] **3 Smart AI Crew Bots + Rally Orders**: Stoker (`[1]` Ember Orange `◆`), Gunner (`[2]` Cobalt Cyan `▲`), Fixer (`[3]` Emerald Teal `+`) visibly walk cars carrying items, operate unattended stations, yield immediately when player enters their station, and obey `1`/`2`/`3` or click/right-click rally pings.
- [ ] **Frontier Route Map & Persistent Outpost Workshop**: 5 interconnected Outposts, punchy ~2-minute legs with distinct hazard/raider profiles, town prosperity upgrades (`0 -> 3`), Workshop repairs/fuel/4 upgrade tracks (Boiler/Turret/Armor/Harpoon), local Ritmo `Snapshot` persistence (`src/view/persistence.ts`) with Title **Continue Saved Train** & **New Run**.
- [ ] **Wrecked State & Instant Retry**: 0 Hull or Boiler Meltdown transitions cleanly to `Wrecked` screen naming the cause with instant **Retry Leg** and **New Run**.
- [ ] **Strict Architecture & Verification**: Zero DOM/Pixi/Audio/`localStorage` imports in `src/sim/` & `src/data/`; flat `.oxlintrc.json` with all 22 `ritmo/*` rules; WebGPU-first PixiJS v8 (`['webgpu', 'webgl']`); dedicated `PixiNodeRegistry` per `RenderSync.system`; `BitmapText` dynamic counters; static HUD/menu text; responsive `800×600` & `1280×720+` layout with zero overlap; Mute (`M`) & Reduced Motion (`V`); `pnpm exec brought doctor`, `pnpm run check`, and Tier 2 WebGPU browser sanity + `cover.png` all green.

---

## 2. Design

### Core Gameplay Loop
Pick a ~2-minute cargo contract between Frontier Outpost Towns on the **Frontier Route Map**, blow the departure whistle, and launch your 4-car armored steam train onto the 3-lane Ash Wastes rails. Sprint between **Cargo**, **Gun & Harpoon Deck**, **Boiler Car**, and **Locomotive Cab** alongside 3 autonomous AI crew bots — switching tracks around broken rails and rockfalls, stoking coal and venting steam pressure, blasting pursuing raiders, harpooning trackside salvage wrecks, extinguishing spreading fires, patching hull breaches, and rallying bots (`1`/`2`/`3` or clicking crises/stations) — then arrive at the destination Outpost to raise town prosperity, spend Scrap & Fuel on permanent train upgrades at the **Station Workshop**, auto-save via Ritmo `Snapshot`, and depart on the next frontier leg.

### Controls

| Action | Keyboard / Mouse | Gamepad | Notes |
| --- | --- | --- | --- |
| Move Crew (free) / Helm Lane (`W/S`) & Throttle (`A/D`) / Keyboard Aim | `WASD` or `Arrow Keys` | Left Stick / D-Pad | At Helm: `Up/Down` switches rail lane; `Left/Right` steps throttle `0..3`. At Turret/Harpoon: keyboard adjusts aim angle if mouse hasn't moved. |
| Enter / Leave Station, Pick Up Tool/Coal, Feed Boiler, Extinguish/Repair/Revive | `E` | `north` (Y/Triangle) | Contextual single-button interaction within station/crisis radius. Pressing `E` while operating a station dismounts immediately. |
| Station Primary Action (Fire Cannon / Launch Harpoon / Hold Vent Steam / Quick Interact) | `Space` or `Left Click` | `south` (A/Cross) or `rightTrigger` | At Turret: fires cannon toward mouse/aim angle. At Harpoon: launches tether toward mouse/nearest salvage. At Vent Valve: vents boiler heat. |
| Dismount Station / Drop Carried Item | `Q` | `east` (B/Circle) | Immediately steps off current station or drops held item without needing to reach a rack. |
| Rally Stoker / Gunner / Fixer | `1` / `2` / `3` | `leftBumper` / `rightBumper` / `west` | Pings named bot to hovered/nearest station, fire, breach, or downed ally (or their default specialty station if none highlighted). |
| Smart Click-to-Rally | `Right Click` (always) or `Left Click` on station/crisis/bot while walking | — | Dispatches best available non-downed bot (matching specialty first, else closest) to the clicked station, fire, breach, or downed crew member. |
| Pause / Resume | `P` or `Escape` | `start` | Halts simulation clock cleanly (`Clock.system` `hold`). |
| Confirm Menu / Quick Depart / Quick Retry | `Enter` | `south` | Confirms highlighted button on Title / Route Map / Workshop / Wrecked screens. |
| Mute / Unmute Audio | `M` | `leftStick` | Toggles master mute in `AudioService` + HUD indicator. |
| Reduced Motion Toggle | `V` | `rightStick` | Disables camera kick/trauma and screen-flash pulses (persisted in view settings). |
| Toggle Borderless / Windowed | `F11` | — | Electron desktop only (guarded behind `isDesktopRuntime()`). |

### Rules: Win, Lose, Pause, Restart & Persistence
- **Leg Victory (`Running -> Workshop`)**: Train `distanceMeters >= activeLeg.distanceMeters`. Awards `leg.rewardScrap` + `leg.rewardFuel`, increments destination town prosperity (`min(3, prosperity + 1)`), increments `legsCompleted`, restores crew vitals to full & clears leg crises, sets `currentTownId = leg.toTownId`, emits `leg_complete` + `autosave_ready`. Reaching prosperity >= 1 on all 4 non-starting outposts awards the **Frontier Network Restored** campaign milestone badge (players may keep running contracts and maxing upgrades).
- **Leg Defeat (`Running -> Wrecked`)**:
  - `hull <= 0` -> `Wrecked({ cause: 'hull_zero' })`
  - `boilerHeat >= 100` sustained continuously past `meltdownGraceSeconds` (`5.0 s`, tracked via `Clock.deadline`) -> `Wrecked({ cause: 'meltdown' })`
- **Pause (`Running <-> Paused`)**: Holds `Time` clock (`hold: [isPaused]`), pauses engine/fire audio loops, displays static Pause overlay with **Resume**, **Retry Leg**, **Return to Outpost Map**, **Return to Title**, and desktop-only **Quit** (`isDesktopRuntime()`).
- **Retry Leg (`Wrecked | Paused -> Running`)**: Deterministically restores `hull`, `fuel`, `scrap` to the leg-start snapshot stored in `CampaignState` (`legStartHull`, `legStartFuel`, `legStartScrap`), resets train lane/distance/boiler/crew/crises/raiders/hazards, keeping all persistent Outpost upgrades & town prosperity intact!
- **New Run (`Title | Wrecked | Workshop -> RouteMap`)**: Resets `CampaignState` cleanly to Cinderpost starting values and opens the Frontier Route Map.
- **Continue Saved Train (`Title -> Workshop | RouteMap`)**: Enabled whenever `src/view/persistence.ts` finds a schema-valid Ritmo `Snapshot` in `localStorage` (`ashline.save.v1`). Restores the entire deterministic ECS world via `Snapshot.restore(runtime, data)`.

### Screen Flow
```text
Title (Continue Saved Train [if valid] / New Run)
  ├─ Continue ──▶ Workshop or RouteMap (exact restored Ritmo Snapshot state)
  └─ New Run  ──▶ RouteMap (5-town frontier rail network; pick outgoing contract -> Depart)
                     │
                     ▼
                  Running (real-time 4-car cutaway train + 3 AI bots + 3-lane track chaos)
                     ├── P / Esc ──▶ Paused (Resume / Retry Leg / Outpost Map / Title)
                     ├── Arrive  ──▶ Workshop (Contract summary, town prosperity +1, Hull/Fuel/4 Upgrade tracks, auto-save) ──▶ RouteMap
                     └── 0 Hull / Meltdown ──▶ Wrecked (Cause + Leg stats + Retry Leg / Outpost Map / New Run)
```

### Reference Adaptations
- **Barotrauma**: Cutaway multi-compartment hull with cascading crises (fires that spread, hull breaches that degrade car efficiency, boiler meltdown, downed crew revives), physical coal/extinguisher/wrench carrying, and autonomous role-specialized bots obeying immediate override orders.
- **Lovers in a Dangerous Spacetime**: High-contrast color-coded stations (Helm, Boiler, Vent, Turret, Harpoon) and crew silhouettes, smooth station takeover/yield, and rapid one-tap bot rally pings.
- **Snowpiercer**: Unstoppable horizontal armored locomotive cutting through the Ash Wastes with sequential cars (Cargo -> Gun/Harpoon -> Boiler -> Cab), riveted steel plates, and glowing firebox core.
- **FTL: Faster Than Light**: Compact ~2-minute route legs across an interconnected frontier node map with distinct hazard/raider profiles, room-level crisis triage, Scrap + Fuel economy, and persistent Workshop upgrades.

### Assumptions
- Single-player + 3 deterministic ECS bots; zero multiplayer or SpacetimeDB dependencies.
- Left-to-right horizontal 3-lane rail layout (`laneY = [-104, 0, +104]`) fits all 4 train cars (`length = 608`) plus ~342 units of forward warning sightlines cleanly inside both `800×600` and `1280×720+` viewports.
- Zero-fuel anti-softlock: if coal fuel hits `0` mid-leg, emergency ember creep keeps the train moving at `20%` base speed so players can still harpoon fuel crates or retry.
- Manual aiming at Turret/Harpoon uses pointer world position when mouse is moved, OR keyboard aim / automatic nearest-target lock fallback when playing keyboard/gamepad-only so every input scheme feels crisp.

---

## 3. Data, Tuning & Config

### `brought.config.json` (Verified)
- `id: "ashline"`, `name: "Ashline"`, `targetFps: 60`
- `renderer`: `preference: ["webgpu", "webgl"]`, `antialias: true`, `autoDensity: true`, `backgroundColor: "#1c1816"`, `powerPreference: "high-performance"`
- `desktop`: `windowMode: "borderless"`, `width: 1280`, `height: 720`, `toggleFullscreenKey: "F11"`, `backgroundColor: "#1c1816"`
- `web`: `base: "./"`, `outDir: "dist-web"`

### `game-meta.json` (Committed)
- `slug: "ashline"`, `title: "Ashline"`, `cover: "cover.png"`, tags `["2d", "action", "strategy", "management", "steampunk", "train", "webgpu"]`.

### `.oxlintrc.json` (Committed)
- Flat config (NO `"extends"`), all 10 top-level `ritmo/*` rules + all 12 simulation override rules covering `["src/sim/**", "src/data/**"]`.

### JSON Data Files & Zod 4 Validation Schemas (`src/data/`)
**Zero hardcoded gameplay numbers in `src/sim/` systems.** All gameplay constants live in two JSON files validated at load via Zod 4 in `src/data/schemas.ts` (imported with Node 24 ESM `with { type: 'json' }`) and stored inside `Tuning` / `FrontierCatalog` `Descriptor.ConstructedResource`s:

#### `src/data/tuning.json` (decoded by `tuningSchema` -> `Tuning` resource)
```json
{
  "world": {
    "logicalWidth": 1120,
    "logicalHeight": 540,
    "laneYs": [-104, 0, 104],
    "trainCenterX": -86,
    "spawnAheadX": 620,
    "despawnBehindX": -620,
    "raiderMinX": -480,
    "raiderMaxX": 420,
    "raiderTopFlankY": -182,
    "raiderBottomFlankY": 182,
    "metersPerWorldUnit": 0.12
  },
  "trainLayout": {
    "carHeight": 76,
    "interiorHalfY": 25,
    "gangwayHalfY": 11,
    "cars": [
      { "index": 0, "id": "cargo", "label": "CARGO", "minX": -390, "maxX": -250 },
      { "index": 1, "id": "weapons", "label": "GUNS", "minX": -234, "maxX": -94 },
      { "index": 2, "id": "boiler", "label": "BOILER", "minX": -78, "maxX": 62 },
      { "index": 3, "id": "cab", "label": "CAB", "minX": 78, "maxX": 218 }
    ],
    "stations": {
      "coal_hopper": { "carIndex": 0, "x": -356, "y": -13, "radius": 28 },
      "extinguisher_rack": { "carIndex": 0, "x": -314, "y": 14, "radius": 26 },
      "wrench_bench": { "carIndex": 0, "x": -274, "y": -13, "radius": 26 },
      "turret": { "carIndex": 1, "x": -194, "y": -11, "radius": 28 },
      "harpoon": { "carIndex": 1, "x": -130, "y": 11, "radius": 28 },
      "furnace": { "carIndex": 2, "x": -32, "y": -10, "radius": 28 },
      "vent_valve": { "carIndex": 2, "x": 30, "y": 12, "radius": 28 },
      "helm": { "carIndex": 3, "x": 168, "y": 0, "radius": 30 }
    }
  },
  "propulsion": {
    "baseSpeedWorldPerSec": 135,
    "throttleMultipliers": [0.28, 0.65, 1.0, 1.32],
    "zeroFuelSpeedFloor": 0.22,
    "minSteamSpeedFactor": 0.35,
    "laneSwitchCooldownSec": 0.75,
    "laneSlideSpeedWorldPerSec": 250
  },
  "boiler": {
    "startSteam": 72,
    "baseMaxSteam": 100,
    "steamCapPerBoilerLevel": 15,
    "startHeat": 24,
    "maxHeat": 100,
    "steamDrainByThrottle": [1.4, 3.0, 5.2, 8.2],
    "heatRateByThrottle": [-5.0, -1.2, 2.8, 7.6],
    "coalSteamGain": 30,
    "coalSteamBonusPerLevel": 6,
    "coalHeatGain": 17,
    "coalHeatReductionPerLevel": 2,
    "ventHeatPerSec": 34,
    "ventSteamCostPerSec": 4.5,
    "overheatThreshold": 84,
    "overheatFireIntervalSec": 5.5,
    "meltdownGraceSec": 5.0
  },
  "hull": {
    "baseMaxHull": 100,
    "hullPerArmorLevel": 30,
    "breachChanceReductionPerArmorLevel": 0.14,
    "rockfallDamage": 22,
    "brokenRailDamage": 28,
    "fireHullDps": 1.6,
    "breachHullDps": 2.1,
    "breachStationSlowFactor": 0.65,
    "breachPatchHullRestore": 4
  },
  "crew": {
    "playerSpeed": 136,
    "botSpeed": 114,
    "crewMaxHp": 100,
    "fireCrewDps": 15,
    "raiderBlastCrewDamage": 24,
    "extinguishRateTool": 0.62,
    "extinguishRateBare": 0.22,
    "repairRateTool": 0.52,
    "repairRateBare": 0.18,
    "reviveRate": 0.5,
    "crisisInteractRadius": 34,
    "reviveRadius": 32,
    "fireSpreadSec": 11.0,
    "maxActiveCrises": 8,
    "botOrderDurationSec": 12.0,
    "botStokerTargetSteam": 74,
    "botStokerVentHeat": 76,
    "botStokerVentStopHeat": 42,
    "botGunnerFireRateScale": 0.78,
    "botHelmDodgeAheadWorld": 290
  },
  "weapons": {
    "turretRange": 470,
    "turretDamageBase": 24,
    "turretDamagePerLevel": 8,
    "turretCooldownBaseSec": 0.44,
    "turretCooldownReductionPerLevel": 0.05,
    "turretSteamCost": 3.0,
    "turretShellSpeed": 560,
    "turretShellRadius": 8,
    "harpoonRangeBase": 260,
    "harpoonRangePerLevel": 38,
    "harpoonCooldownSec": 1.15,
    "harpoonSteamCost": 4.0,
    "harpoonReelDurationBaseSec": 1.05,
    "harpoonReelReductionPerLevel": 0.14,
    "harpoonScrapBonusPerLevel": 0.25
  },
  "enemiesAndLoot": {
    "rockfallHp": 36,
    "rockfallRadius": 28,
    "brokenRailRadius": 30,
    "salvageCrateScrap": 22,
    "salvageCrateFuel": 1,
    "salvageCrateRadius": 22,
    "derelictWreckScrap": 44,
    "derelictWreckFuel": 2,
    "derelictWreckRadius": 28,
    "skiffHp": 44,
    "skiffSpeed": 110,
    "skiffFireCooldownSec": 3.4,
    "skiffDamage": 9,
    "skiffFireChance": 0.48,
    "skiffScrapBounty": 18,
    "gunTruckHp": 92,
    "gunTruckSpeed": 82,
    "gunTruckFireCooldownSec": 4.2,
    "gunTruckDamage": 15,
    "gunTruckBreachChance": 0.62,
    "gunTruckScrapBounty": 34,
    "raiderProjectileSpeed": 290
  },
  "campaign": {
    "startTownId": "cinderpost",
    "startScrap": 45,
    "startFuel": 14,
    "maxFuel": 30,
    "maxUpgradeLevel": 4,
    "maxProsperity": 3,
    "repairHullCost": 20,
    "repairHullAmount": 35,
    "buyFuelCost": 15,
    "buyFuelAmount": 4,
    "prosperityDiscountPerTier": 0.1,
    "upgradeCosts": {
      "boiler": [45, 85, 135],
      "turret": [50, 95, 150],
      "armor": [45, 90, 145],
      "harpoon": [40, 80, 130]
    }
  },
  "juice": {
    "hitFlashSec": 0.12,
    "minorTrauma": 0.16,
    "majorTrauma": 0.42,
    "traumaDecayPerSec": 1.85,
    "maxShakePx": 7,
    "hitStopFramesMajor": 3,
    "calloutRisePx": 26,
    "calloutDurationSec": 0.75
  }
}
```

#### `src/data/frontier.json` (decoded by `frontierCatalogSchema` -> `FrontierCatalog` resource)
5 interconnected Frontier Outpost Towns and 6 punchy route legs (each ~105–145 s at Cruise/Full Steam, bidirectional connections so players never get dead-ended!):
- **Towns** (`towns` array):
  1. `cinderpost`: **Cinderpost** (`x: 0.14, y: 0.52`, startProsperity `1`, tagline `"Smelter railhead on the edge of the Wastes"`)
  2. `rustwater`: **Rustwater Crossing** (`x: 0.38, y: 0.28`, startProsperity `0`, tagline `"Canyon aquifer choked with slate slides"`)
  3. `slagworks`: **Slagworks Depot** (`x: 0.44, y: 0.74`, startProsperity `0`, tagline `"Foundry yard beset by sand-skiff raiders"`)
  4. `brimstone`: **Brimstone Junction** (`x: 0.68, y: 0.36`, startProsperity `0`, tagline `"Geothermal fissures and shattered trestles"`)
  5. `ironspire`: **Ironspire Citadel** (`x: 0.86, y: 0.56`, startProsperity `0`, tagline `"Armored frontier terminus at the end of the line"`)
- **Legs** (`legs` array — `fromTownId` <-> `toTownId` or explicit directed/reversible contracts; using explicit outgoing contracts from every town ensures 2–3 choices at every stop!):
  1. `cinder_to_rustwater` (`Cinderpost -> Rustwater Crossing`, `1550 m`, diff `1`, Contract `"Aquifer Pipe Parts"`, Reward `+65 Scrap, +4 Fuel`, Profile: frequent rockfalls `5.8 s`, rare broken rails `14 s`, rich salvage `6.5 s`, light skiff waves `16 s`, ambientHeat `0`)
  2. `cinder_to_slagworks` (`Cinderpost -> Slagworks Depot`, `1700 m`, diff `1`, Contract `"Foundry Coal Manifest"`, Reward `+80 Scrap, +4 Fuel`, Profile: moderate rockfalls `7.2 s`, broken rails `11.5 s`, salvage `7.5 s`, active raiders `12.5 s`, gunTruckRatio `0.25`, ambientHeat `0.6`)
  3. `rustwater_to_brimstone` (`Rustwater Crossing -> Brimstone Junction`, `1900 m`, diff `2`, Contract `"Coolant Core Delivery"`, Reward `+105 Scrap, +5 Fuel`, Profile: rockfalls `6.0 s`, frequent broken rails `9.5 s`, derelict wrecks `6.8 s`, raiders `11.5 s`, gunTruckRatio `0.35`, ambientHeat `1.6`)
  4. `slagworks_to_brimstone` (`Slagworks Depot -> Brimstone Junction`, `1850 m`, diff `2`, Contract `"Armored Plate Convoy"`, Reward `+105 Scrap, +5 Fuel`, Profile: rockfalls `6.5 s`, broken rails `10.0 s`, salvage `7.2 s`, heavy raiders `10.0 s`, gunTruckRatio `0.45`, ambientHeat `1.2`)
  5. `brimstone_to_ironspire` (`Brimstone Junction -> Ironspire Citadel`, `2250 m`, diff `3`, Contract `"Citadel Relief Express"`, Reward `+155 Scrap, +6 Fuel`, Profile: intense rockfalls `5.2 s`, broken rails `8.2 s`, high-value wrecks `6.5 s`, siege raiders `9.2 s`, gunTruckRatio `0.55`, ambientHeat `2.0`)
  6. `slagworks_to_ironspire` (`Slagworks Depot -> Ironspire Citadel`, `2150 m`, diff `3`, Contract `"Slagline Heavy Freight"`, Reward `+145 Scrap, +6 Fuel`, Profile: rockfalls `5.6 s`, broken rails `8.8 s`, salvage `7.0 s`, heavy gun-truck ambush `8.8 s`, gunTruckRatio `0.6`, ambientHeat `1.4`)
  - Plus **Return / Supply Loop Contracts** (generated deterministically from `frontier.json` so departing from `rustwater`, `slagworks`, `brimstone`, or `ironspire` always offers both forward contracts AND a return supply run back along connected tracks, ensuring replayability after reaching Ironspire!).

---

## 4. Strict ECS Architecture (`src/sim/` vs `src/view/`)

### 4.1 Headless Simulation (`src/sim/`) — 100% Pure ECS

**Strict Imports Rule**: `src/sim/` and `src/data/` import ONLY `brought/core`, `@typeonce/ritmo`, `@typeonce/ritmo-math`, `@typeonce/ritmo-browser` (pure `Controls`/`Keyboard`/`Gamepad`/`InputCapture` types/factories only — no `window`/`document`), and `zod`. NEVER import `brought/render`, `brought/audio`, `brought/electron`, `pixi.js`, `@pixi/sound`, or DOM/`localStorage`.

#### Schema Root, Bound Interface & Clock (`src/sim/schema.ts`)
```ts
export const STEP = Clock.hz(60);
export const Root = Schema.defineRoot('Ashline');
export const Transform2D = createTransform2DFragment('Ashline');
// ... descriptors ...
type SchemaOf = typeof schema;
export interface GameSchema extends SchemaOf {}
const named: GameSchema = schema;
export const Game = Schema.bind(named, Root);
```
Pin `SAVE_FINGERPRINT` in `src/sim/index.ts` via `Snapshot.migrations(SAVE_FINGERPRINT)` and update it to the exact literal reported by `pnpm run lint:ritmo` whenever saved shapes change.

#### Resources
| Resource | Kind | Schema / Type | Purpose |
| --- | --- | --- | --- |
| `Time` | `Clock.resource('Ashline/Time', STEP)` | `Clock.Time<60>` | Deterministic fixed-step simulation clock (held while `Paused` / non-`Running`). |
| `Rng` | `ConstructedResource(Random.codec)` | `Random.State` | Single deterministic PRNG for hazard/raider spawns, fire/breach rolls, salvage picks. |
| `Tuning` | `ConstructedResource(tuningSchema)` | `TuningData` | Validated gameplay constants from `tuning.json`. |
| `Frontier` | `ConstructedResource(frontierCatalogSchema)` | `FrontierCatalogData` | Validated 5 towns + route legs from `frontier.json`. |
| `CampaignState` | `ConstructedResource(campaignStateSchema)` | `{ currentTownId, selectedLegId, scrap, fuel, hull, maxHull, upgrades: { boiler, turret, armor, harpoon }, townProsperity: Record<TownId, number>, legsCompleted, totalRaidersDestroyed, totalSalvageSnagged, frontierConnected, legStartScrap, legStartFuel, legStartHull }` | **Persistent campaign progression** saved/restored verbatim by Ritmo `Snapshot.save` / `Snapshot.restore`! |
| `TrainState` | `ConstructedResource(trainStateSchema)` | `{ activeLegId, distanceMeters, prevDistanceMeters, targetDistanceMeters, lane: 0\|1\|2, trainY, prevTrainY, throttle: 0\|1\|2\|3, speedWorldPerSec, steamPressure, maxSteam, boilerHeat, laneSwitchReadyAt, overheatFireAt, meltdownAt, turretAimAngle, turretReadyAt, harpoonAimAngle, harpoonReadyAt, harpoonState: { active, targetEntityId, targetX, targetY, progress, scrapValue, fuelValue }, nextHazardAt, nextSalvageAt, nextRaiderAt, legRaidersDestroyed, legSalvageSnagged, legScrapEarned }` | Live moving-train physics, boiler, helm, turret/harpoon state, and deterministic leg spawner deadlines. |
| `StationOccupancy` | `ConstructedResource(stationOccupancySchema)` | `Record<StationId, number \| null>` (entity ids or `null`) | Authoritative single-owner lock per station (`helm`, `furnace`, `vent_valve`, `turret`, `harpoon`, `coal_hopper`, `extinguisher_rack`, `wrench_bench`). |
| `PointerAim` | `TransientResource<PointerAimState>()` | `{ worldX, worldY, active, fireHeld, firePressed }` | Unsaved frame aim/fire state fed from `UiIntent` (`set_pointer_aim`). |
| `Input` | `TransientResource<InputCapture.SnapshotOf<typeof ControlsInput>>()` | Merged `Controls` snapshot | Captured once per tick by `InputCapture.system`. |
| `Settings` | `ConstructedResource(settingsSchema)` | `{ muted: boolean, reducedMotion: boolean }` | Synced player preferences toggled via `M` / `V`. |

#### Services & Events
- **Services**:
  - `ControlsInput`: `Descriptor.Service<InputCapture.SourceOf<ReturnType<typeof makeControls>>>()('Ashline/Controls')`
  - `AudioServiceDesc`: `Descriptor.Service<AudioService>()('Ashline/Audio')` (`createNoopAudioService()` in tests; `createBroughtAudioService()` in view)
- **Host-to-Sim Event**:
  - `UiIntent`: `Descriptor.Event<UiIntentPayload>()('Ashline/UiIntent')` — sent via `Events.send(runtime, UiIntent, ...)` for menu actions, route selection, workshop purchases, rally clicks, and pointer aim.
- **Sim-to-View Event**:
  - `FeedbackEvent`: `Descriptor.Event<FeedbackEventPayload>()('Ashline/Feedback')` — emitted by sim systems via `Game.System.writeEvent(FeedbackEvent)` and drained by view via `Events.reader(runtime, FeedbackEvent)` to drive audio, particles, camera trauma, hit-stop, and local `Snapshot` auto-save (`autosave_ready`) on the exact tick!

#### Game State Machine (`GameFlow`)
```ts
export const GameFlow = Machine.make(
  Game,
  'Ashline/GameFlow',
  {
    Title: {},
    RouteMap: {},
    Running: {},
    Workshop: {},
    Paused: {},
    Wrecked: z.object({ cause: wreckCauseSchema }), // 'hull_zero' | 'meltdown'
  },
  {
    transitions: {
      Title: ['RouteMap', 'Workshop', 'Running'],
      RouteMap: ['Running', 'Workshop', 'Title'],
      Running: ['Paused', 'Workshop', 'Wrecked'],
      Paused: ['Running', 'RouteMap', 'Title'],
      Workshop: ['RouteMap', 'Title'],
      Wrecked: ['Running', 'RouteMap', 'Title'],
    },
  },
);
```
Conditions: `isRunning = Condition.inState(GameFlow, 'Running')`, `isNotRunning = Condition.not(isRunning)`.
`AdvanceTime = Clock.system(Game, { name: 'Ashline/AdvanceTime', resource: Time, hold: [isNotRunning] })`.

#### Entity Scopes (`EntityScope`)
- `LegEntities = Game.EntityScope('Ashline/LegEntities')`: all crew, track hazards, salvage items, raiders, projectiles, and interior car crises spawn into `LegEntities` so arriving at an Outpost, retrying a leg, or starting a New Run cleanly tears down all leg entities with a single `commands.despawnScope(LegEntities)`!

#### Components & `Descriptor.EntityState`s
Every moving entity carries `Transform2D.Transform` & `Transform2D.PreviousTransform` (from `createTransform2DFragment('Ashline')`) for smooth `RenderSync.interpolate` rendering!

1. **Crew Entities** (`CrewTag` + `CrewIdentity` + `CrewLocalPos` + `CrewVitals` + `CrewCarry` + `CrewState` + `BotOrder` + `Transform2D` + `CrewRenderable` + `CrewVisual`):
   - `CrewIdentity`: `{ slot: 0 | 1 | 2 | 3, role: 'conductor' | 'stoker' | 'gunner' | 'fixer', isPlayer: boolean }`
   - `CrewLocalPos`: `{ x: number, y: number, facingX: number, facingY: number }` (train-local interior coords)
   - `CrewVitals`: `{ hp: number, maxHp: number, reviveProgress: number }`
   - `CrewCarry`: `{ item: 'none' | 'coal' | 'extinguisher' | 'wrench' }`
   - `CrewState = Descriptor.EntityState('Ashline/CrewState', { Idle: {}, Moving: z.object({ targetX: z.number(), targetY: z.number() }), Operating: z.object({ station: stationIdSchema }), Working: z.object({ task: z.enum(['extinguish', 'repair', 'revive']), targetId: z.int().min(1) }), Downed: {} }, { transitions: { Idle: ['Moving', 'Operating', 'Working', 'Downed'], Moving: ['Idle', 'Operating', 'Working', 'Downed'], Operating: ['Idle', 'Moving', 'Downed'], Working: ['Idle', 'Moving', 'Downed'], Downed: ['Idle'] } })`
   - `BotOrder`: `{ kind: 'none' | 'station' | 'crisis' | 'revive', station: StationId | null, targetEntityId: number | null, expireAt: Deadline | null }`
   - `CrewRenderable`: `{ role: CrewRole }` (immutable node-identity only!)
   - `CrewVisual`: `{ carried: CarryItem, stateTag: string, hpRatio: number, flashUntil: Deadline | null, walkPhase: number, hasOrder: boolean }` (listed in `redrawOn`)
2. **Track Entities** (`TrackEntityTag` + `TrackEntityData` + `Transform2D` + `TrackRenderable` + `TrackVisual`):
   - `TrackEntityData`: `{ kind: 'rockfall' | 'broken_rail' | 'salvage_crate' | 'derelict_wreck', lane: 0 | 1 | 2, hp: number, maxHp: number, radius: number, scrapValue: number, fuelValue: number, harpooned: boolean, collided: boolean }`
   - `TrackRenderable`: `{ kind: TrackEntityKind }`
   - `TrackVisual`: `{ hpRatio: number, flashUntil: Deadline | null, harpooned: boolean }`
3. **Raider Entities** (`RaiderTag` + `RaiderData` + `RaiderState` + `Transform2D` + `RaiderRenderable` + `RaiderVisual`):
   - `RaiderData`: `{ kind: 'skiff' | 'gun_truck', flank: 'top' | 'bottom', desiredX: number, hp: number, maxHp: number, radius: number, nextFireAt: Deadline, scrapBounty: number }`
   - `RaiderState = Descriptor.EntityState('Ashline/RaiderState', { Approaching: {}, Flanking: {}, Firing: z.object({ windupUntil: deadlineSchema(STEP) }), Retreating: {} }, { transitions: { Approaching: ['Flanking'], Flanking: ['Firing', 'Retreating'], Firing: ['Flanking', 'Retreating'], Retreating: [] } })`
   - `RaiderRenderable`: `{ kind: RaiderKind }`
   - `RaiderVisual`: `{ hpRatio: number, flashUntil: Deadline | null, aimAngle: number }`
4. **Projectile Entities** (`ProjectileTag` + `ProjectileData` + `Transform2D` + `ProjectileRenderable`):
   - `ProjectileData`: `{ kind: 'cannon_shell' | 'raider_bolt' | 'raider_shell', vx: number, vy: number, damage: number, radius: number, expireAt: Deadline, targetCarIndex: number, fireChance: number, breachChance: number }`
   - `ProjectileRenderable`: `{ kind: ProjectileKind }`
5. **Interior Car Crisis Entities** (`CrisisTag` + `CrisisData` + `Transform2D` + `CrisisRenderable` + `CrisisVisual`):
   - `CrisisData`: `{ kind: 'fire' | 'breach', carIndex: 0 | 1 | 2 | 3, localX: number, localY: number, progress: number, spreadAt: Deadline | null }`
   - `CrisisRenderable`: `{ kind: CrisisKind }`
   - `CrisisVisual`: `{ progress: number, intensity: number }`

#### Systems & Deterministic Update Schedule (`src/sim/systems/`)
1. `src/sim/systems/flow.ts`:
   - `CaptureInput`: `InputCapture.system(Game, { name: 'Ashline/CaptureInput', source: ControlsInput, resource: Input })`
   - `HandleFlowAndIntents`: reads `Input` + `UiIntent` events; handles Title (`new_run`), RouteMap (`select_leg`, `depart_leg`), Workshop (`buy_upgrade`, `open_route_map`, `return_title`), Paused (`toggle_pause`, `retry_leg`, `open_route_map`, `return_title`), Wrecked (`retry_leg`, `open_route_map`, `return_title`), Mute (`M`) / Reduced Motion (`V`), and `set_pointer_aim` -> `PointerAim`. When departing/retrying a leg: despawns `LegEntities`, spawns 4 crew entities (`conductor` at Cab/Helm area, `stoker` in Boiler Car, `gunner` in Gun Deck, `fixer` in Cargo Car), resets `TrainState` & `StationOccupancy`, transitions `GameFlow -> Running`, emits `whistle` + `autosave_ready` (on new depart).
2. `src/sim/systems/train.ts`:
   - `SnapshotPrevTransforms`: copies `Transform2D.Transform -> PreviousTransform`, `trainY -> prevTrainY`, `distanceMeters -> prevDistanceMeters`.
   - `StepTrainPropulsionAndBoiler`: computes speed from `throttle` × steam factor (with `zeroFuelSpeedFloor` if `fuel === 0 && steamPressure <= 1`), advances `distanceMeters`, slides `trainY` smoothly toward `laneYs[lane]`, drains `steamPressure`, updates `boilerHeat` (+ leg `ambientHeat`), checks overheat threshold -> emits `overheat_warn` and spawns Furnace Fire in Car 2 at `overheatFireAt`, checks `boilerHeat >= 100` meltdown deadline -> transitions `GameFlow -> Wrecked({ cause: 'meltdown' })`, checks `distanceMeters >= targetDistanceMeters` -> awards contract scrap/fuel, upgrades destination town prosperity, updates `currentTownId`, despawns `LegEntities`, transitions `GameFlow -> Workshop`, emits `leg_complete` + `autosave_ready`!
3. `src/sim/systems/crew.ts`:
   - `StepPlayerControl`: processes player `CrewIdentity.isPlayer`:
     - If `Downed`: waits for bot revive.
     - If `Operating`: `E` or `Q` dismounts (`Operating -> Idle`, clears `StationOccupancy`).
       - At `helm`: `Up/Down` switches `lane` (respecting `laneSwitchReadyAt`, emits `rail_switch`); `Left/Right` adjusts `throttle`.
       - At `turret`: aims toward `PointerAim` (or keyboard vector / nearest raider/rockfall auto-lead); `Space`/Left-Click fires `cannon_shell` if `turretReadyAt` reached & steam >= cost (emits `cannon_fire`).
       - At `harpoon`: aims toward `PointerAim` (or nearest in-range salvage crate/wreck); `Space`/Left-Click fires harpoon tether latching onto salvage target within range & arc (emits `harpoon_fire`).
       - At `vent_valve`: holding `Space`/`E`/Click cools `boilerHeat` rapidly and emits `steam_vent`.
       - At `furnace`: feeds carried `'coal'` (deducting `1` fuel if available, boosting steam & heat, clearing carried item, emitting `coal_feed`, then releasing station cleanly).
     - If free (`Idle` / `Moving` / `Working`):
       - Moves smoothly via `Input.vectors.move` clamped inside the 4-car + 3-gangway walkable interior (`clampToTrainInterior`).
       - Pressing `Q` drops carried item.
       - Pressing `E` (or `Space` near crisis/pickup): priority check -> (a) revive nearby Downed bot, (b) fight nearby Fire / patch nearby Breach (faster with matching tool), (c) scoop `'coal'` / `'extinguisher'` / `'wrench'` at Cargo Car racks, (d) feed `'coal'` at `furnace`, (e) claim nearby station (`helm`, `turret`, `harpoon`, `vent_valve`) — **immediately evicting any bot occupying that station!**
   - `HandleRallyOrders`: handles keyboard `1`/`2`/`3` and `UiIntent` `{ kind: 'rally_bot' }`. Assigns explicit `BotOrder` (with `expireAt = Clock.deadline(time, botOrderDurationSec)`) to the specified bot (or best role-matched non-downed bot if `botSlot === 0`), clearing any conflicting station occupancy and emitting `rally_ping`.
4. `src/sim/systems/bots.ts`:
   - `StepBotAI`: uses `queries.crew.eachById(...)` for deterministic tie-breaking! For each non-player bot (`stoker`, `gunner`, `fixer`):
     - If `Downed`, skip.
     - If `Operating` a station now owned by the Player -> immediately yield (`Operating -> Idle`) and step aside!
     - Resolve goal in strict priority: (1) active non-expired player `BotOrder`, (2) autonomous role routine:
       - **Stoker**: Vent if `heat >= botStokerVentHeat` (until `<= botStokerVentStopHeat`); else if `steam < botStokerTargetSteam` & `fuel > 0`, walk to `coal_hopper` -> pick up `'coal'` -> walk to `furnace` -> feed coal; else help extinguish Car 2 fire or standby near boiler.
       - **Gunner**: If `harpoon` free & unharpooned salvage in range (and no urgent close raider) -> operate `harpoon` & snag salvage; else if `turret` free & raider or same-lane rockfall in range -> operate `turret` & fire at `botGunnerFireRateScale`; else standby in Gun Deck.
       - **Fixer**: Revive any `Downed` crew (player first!); else extinguish active Fire (fetching `'extinguisher'` first if empty-handed); else patch active Breach (fetching `'wrench'` first if empty-handed); else standby in Cargo/Mid car.
     - If any bot is assigned via `BotOrder` to `helm`, automatically switches lanes away from imminent obstacles (`distanceAhead <= botHelmDodgeAheadWorld`) in the train's current lane!
     - Pathing across cars uses deterministic `stepTowardTrainPoint(cur, target, speed * dt)` routing cleanly through gangway y=0 thresholds.
5. `src/sim/systems/world.ts`:
   - `StepSpawners`: driven by `TrainState` deadlines + `Random.draw(resources.rng)` + active leg's `hazardProfile`. Spawns `rockfall` / `broken_rail` (guaranteeing at least 1 of the 3 lanes remains passable at every obstacle band so unfair unavoidable walls NEVER occur!), `salvage_crate` / `derelict_wreck`, and `skiff` / `gun_truck` raiders.
   - `StepTrackAndHarpoon`: scrolls track entities leftward by `speedWorldPerSec * dt`; resolves harpoon reeling progress -> on completion awards `scrapValue * (1 + harpoonLevelBonus)` & `fuelValue`, emits `harpoon_snag`, despawns crate/wreck; checks train nose/body collision on train's current lane (`|entityY - trainY| < 36`) -> applies rockfall/broken-rail damage, spawns Breach/Fire in Car 3/2, emits `hull_impact`; despawns offscreen entities.
   - `StepCrisesAndCrewSync`: applies active fire & breach hull DPS, fire damage to overlapping crew (transitioning crew to `Downed` at 0 HP and emitting `crew_downed`), checks `fire.spreadAt` to ignite adjacent spot if `< maxActiveCrises`, syncs every crew & crisis entity's world `Transform2D` to `(trainCenterX + localX, trainY + localY)`, checks `hull <= 0` -> transitions `GameFlow -> Wrecked({ cause: 'hull_zero' })` and emits `train_wrecked`!
6. `src/sim/systems/combat.ts`:
   - `StepRaiders`: advances `RaiderState` (`Approaching -> Flanking -> Firing -> Flanking`), steers raiders smoothly alongside top/bottom wasteland flanks, fires `raider_bolt` or `raider_shell` aimed at a train car on windup completion.
   - `StepProjectilesAndHits`: integrates projectile positions, checks `cannon_shell` vs raiders & rockfalls (applies damage, awards scrap bounty on raider kill, emits `raider_hit` / `raider_destroyed`), checks raider projectiles vs train hull (applies damage, rolls breach/fire chance reduced by Armor level, damages crew in struck car, emits `hull_impact` / `fire_ignited`), despawns expired/impacted projectiles.

#### Schedule Order (`src/sim/index.ts`)
```ts
export const setup = Game.Schedule(InitCampaign, Game.Schedule.applyDeferred());

export const update = Game.Schedule(
  CaptureInput,
  HandleFlowAndIntents,
  Game.Schedule.applyDeferred(),
  Game.Schedule.applyStateTransitions(),
  AdvanceTime,
  Game.Schedule.when(
    [isRunning],
    SnapshotPrevTransforms,
    HandleRallyOrders,
    StepPlayerControl,
    StepBotAI,
    StepTrainPropulsionAndBoiler,
    StepSpawners,
    Game.Schedule.applyDeferred(),
    StepTrackAndHarpoon,
    StepRaiders,
    Game.Schedule.applyDeferred(),
    StepProjectilesAndHits,
    StepCrisesAndCrewSync,
    Game.Schedule.applyDeferred(),
  ),
  Game.Schedule.applyStateTransitions(),
);
```

#### Read-Only Inspector (`src/sim/inspector.ts`)
`InspectViewState = Game.Inspector('Ashline/InspectViewState', ...)` returns a single plain read-only view snapshot covering:
- `flow` (`Title | RouteMap | Running | Workshop | Paused | Wrecked`), `wreckCause`
- `campaign` (current town, scrap, fuel, hull, maxHull, upgrades, town prosperity map, legsCompleted, frontierConnected)
- `frontier` (towns, outgoing legs from current town)
- `train` (lane, trainY, prevTrainY, throttle, speed, steam, maxSteam, heat, distance, prevDistance, targetDistance, turretAimAngle, harpoonState, activeLegName)
- `crew` array (id, slot, role, isPlayer, localX, localY, hp, maxHp, carried, stateTag, operatingStation, hasOrder, reviveProgress)
- `crises` summary (activeFires, activeBreaches)
- `settings` (`muted`, `reducedMotion`), `contextPromptCode` (tagged prompt code, never an English sentence inside sim; view maps code -> static string!).

---

### 4.2 WebGPU-First PixiJS v8 View (`src/view/`)

#### Renderer & Layer Architecture (`createBroughtRenderer`)
- `createBroughtRenderer({ ...config.renderer, mount: container, resizeTo: container, enable3D: false })` -> WebGPU first (`['webgpu', 'webgl']`), `autoStart: false`, VSync driven via Ritmo `FixedLoop` (`BrowserTickSource.make(window)`).
- Canonical stage layers:
  1. `renderer.background2d`:
     - Sky/dust gradient backdrop (`#231E1C` -> `#3E3835`)
     - Parallax layer 1 (`0.35×` train scroll): distant silhouette mesas & ash plumes
     - Parallax layer 2 (`0.65×` train scroll): ash dunes, telegraph poles, ruined iron trestles
  2. `renderer.world2d`:
     - `worldCameraContainer` (positioned & scaled cleanly into the safe viewport band between top/bottom HUD bars; receives damped camera kick when `!reducedMotion`)
     - `trackLayer`: 3 horizontal ballast beds, scrolling timber sleepers & bright iron rails, glowing amber lane-switch chevrons ahead of lane changes
     - `trackEntitiesLayer` (**dedicated `TrackEntitiesRegistry = PixiNodeRegistry.make(trackEntitiesLayer)`** + `RenderTrackEntities` + `InterpolateTrackEntities`)
     - `raidersLayer` (**dedicated `RaiderRegistry = PixiNodeRegistry.make(raidersLayer)`** + `RenderRaiders` + `InterpolateRaiders`)
     - `trainContainer` (smoothly placed at interpolated `trainY`):
       - Cutaway 4-car hulls & interior floor plates (`car_cargo`, `car_weapons`, `car_boiler`, `car_cab`), cowcatcher nose, caboose bumper, 3 hazard-striped coupling gangways, live furnace glow sprite (shifts idle -> hot -> critical), rotating cannon barrel, harpoon winch + live taut steel cable Graphics line while reeling!
       - Station interaction rings & crisp static 1-word labels (`HELM`, `VENT`, `BOILER`, `GUN`, `WINCH`, `COAL`, `TOOLS`)
       - `trainCrisisLayer` (**dedicated `CrisisRegistry = PixiNodeRegistry.make(trainCrisisLayer)`** + `RenderCrises`)
       - `trainCrewLayer` (**dedicated `CrewRegistry = PixiNodeRegistry.make(trainCrewLayer)`** + `RenderCrew` + `InterpolateCrew`): 4 distinct silhouette sprites + role badge (`★` / `◆` / `▲` / `+`) + carried item mini-sprite in front of hands + downed halo/revive arc + active rally target reticle
     - `projectilesLayer` (**dedicated `ProjectileRegistry = PixiNodeRegistry.make(projectilesLayer)`** + `RenderProjectiles` + `InterpolateProjectiles`)
     - `fxLayer`: pooled lightweight `ParticleContainer` / `Graphics` pool for chimney coal smoke, wheel rail sparks, steam vent plumes, cannon muzzle flash, fire embers, and upward-drifting fade-out scrap callouts (`+25 SCRAP`).
  3. `renderer.hudLayer`:
     - Mounted strictly ABOVE `world2d` (`eventMode = 'static'` on clickable buttons/bot cards, `eventMode = 'none'` on passive readouts).
     - **Dynamic per-frame counters use `BitmapText`** (`HULL`, `STEAM`, `HEAT`, `DIST`, `COAL`, `SCRAP`, `SPD`, bot status).
     - **Strictly static text**: zero pulsing, bouncing, shaking, or rainbow text loops!
     - Responsive `app.renderer.on('resize', layout)` pins top bar (`54px`), bottom bar (`52px`), and centered modal overlays (`Title`, `RouteMap`, `Workshop`, `Paused`, `Wrecked`) cleanly at both `800×600` and `1280×720+` with zero overlap!
     - Desktop-only controls (Quit button, `F11` hint) strictly wrapped in `isDesktopRuntime()`.

#### Local Persistence Helper (`src/view/persistence.ts`)
- Storage key: `'ashline.save.v1'`.
- Purely view-layer (never imported by `src/sim/`).
- Functions:
  - `saveRunSnapshot(runtime)`: runs `Snapshot.save(runtime)` -> checks `.ok` -> `localStorage.setItem(KEY, JSON.stringify(res.value))`.
  - `peekSavedSnapshot()`: reads `localStorage`, safely parses JSON, validates with `Snapshot.parse(raw)` + decodes `CampaignState` summary via `Snapshot.resource(snapshot, CampaignState)` so Title screen displays `"Continue: <TownName> (Leg <N>)"` without unsafe casts!
  - `restoreSavedSnapshot(runtime)`: runs `Snapshot.restore(runtime, parsed)` -> checks `.ok`, returns `boolean`.
  - `clearSavedSnapshot()`: removes `'ashline.save.v1'`.
- Auto-triggered immediately whenever `FeedbackEvent` emits `{ kind: 'autosave_ready' }`.

#### Audio Wiring (`src/view/audio.ts`)
- Uses `createBroughtAudioService({ unlockOnKeyDown: true, disableAutoPause: false, volumes: { master: 0.85, music: 0.45, ambient: 0.4, sfx: 0.72, ui: 0.6 } })` + `createProceduralSfx({ audioService })` from `brought/audio`.
- Unlocks Web Audio on first `pointerdown` or `keydown` BEFORE starting looping music/ambient beds (`bgm-outpost.mp3` in menus/workshop, `bgm-run.mp3` + `amb-engine.mp3` in `Running`, `sfx-fire-loop.mp3` while active fire count > 0).
- Scales `amb-engine` speed smoothly (`0.78..1.25`) with train throttle.
- Never plays gameplay SFX before first user gesture.

---

## 5. Assets & Audio (Fetch & Generation Plan)

### Cohesive Visual Art Direction & Palette ("Scorched Iron, Molten Brass & Ash Wastes")
- **Pipeline**: Zero-dependency Node script `scripts/build-atlas.mjs` (using built-in `node:zlib` CRC32/deflate PNG encoder) generates a single crisp 2D sprite atlas `public/art/ashline-atlas.png` + PixiJS v8 `Spritesheet` descriptor `public/art/ashline-atlas.json` AND exports typed frame constants in `src/view/atlas-manifest.ts`.
- **Style**: Crisp illustrated pixel-hybrid top-down cutaway (32×32 base tile grid, consistent `#151419` 1–2px ink outline, top-left warm key light, riveted iron plates, subtle 15% bulkhead bevel for readable doorways and interior sightlines).
- **Palette**:
  - Ash Wastes Exterior (low-contrast mid-dark so train/threats pop): Ash `#3E3835`, dune `#554C46`, shadow `#262220`, mesa `#2C2726`, ballast `#2F2B2E`/`#453F43`, sleeper `#4A372B`, rail `#A8B0B8`/`#565D66`, chevron `#E6A835`.
  - Train Armor & Rooms: Hull `#3A3F47`, bevel `#5A636E`, seam `#1D2026`, brass `#C9953B`; Cab deck `#2A3038` + windshield `#8ED8E8`; Boiler deck `#2E2726` + firebox `#FF6A1A`/`#FFD166`/`#FF2E2E` + copper `#B87333`; Gun deck `#2C332F`; Cargo deck `#383028`; Gangway `#4B4F57` + `#E5A93B` stripes.
  - 4 Crew Silhouettes & Color-Blind-Safe Badges:
    - Player Conductor: Ivory-Gold coat `#F5E6B8` / `#F2B705`, white ring, `★`
    - Stoker `[1]`: Ember Orange apron `#FF6B2B` / `#FFD080`, `◆`
    - Gunner `[2]`: Cobalt Cyan armor `#38BDF8` / `#BAE6FD`, `▲`
    - Fixer `[3]`: Emerald Teal vest `#2DD4BF` / `#A7F3D0`, `+`
  - Semantic Hazards & Loot: Track danger `#FF3B30` + `#FACC15` warning; Raiders `#B91C1C`/`#7F1D1D` + amber lights; Salvage `#F59E0B` + `#38BDF8` ring; Fire `#FF4500`/`#FFA500`/`#FFF3B0`; Breach dark tear + `#38BDF8`/`#FDE047` sparks; Downed `#F43F5E` halo.

### Exact `AtlasFrameName` Contract (`public/art/ashline-atlas.json` & `src/view/atlas-manifest.ts`)
Both `art-audio` (producer) and `implementer` (consumer) bind to this exact closed frame list:
- **Train Cars & Fixtures**: `car_cargo`, `car_weapons`, `car_boiler`, `car_cab`, `train_nose`, `train_bumper`, `train_gangway`, `station_helm`, `station_furnace_idle`, `station_furnace_hot`, `station_furnace_crit`, `station_vent`, `station_turret_base`, `station_turret_barrel`, `station_harpoon_base`, `station_harpoon_claw`, `station_coal_hopper`, `station_extinguisher_rack`, `station_wrench_bench`, `salvage_stack`
- **4 Crew (each: `walk_0`, `walk_1`, `work`, `downed`)**:
  - `crew_conductor_walk_0`, `crew_conductor_walk_1`, `crew_conductor_work`, `crew_conductor_downed`
  - `crew_stoker_walk_0`, `crew_stoker_walk_1`, `crew_stoker_work`, `crew_stoker_downed`
  - `crew_gunner_walk_0`, `crew_gunner_walk_1`, `crew_gunner_work`, `crew_gunner_downed`
  - `crew_fixer_walk_0`, `crew_fixer_walk_1`, `crew_fixer_work`, `crew_fixer_downed`
- **Held Items**: `item_coal`, `item_extinguisher`, `item_wrench`, `item_scrap`
- **Track, Terrain & Props**: `track_tile`, `switch_chevron`, `prop_mesa_0`, `prop_mesa_1`, `prop_ruin_0`, `prop_dune_0`
- **Hazards, Salvage & Raiders**: `hazard_rockfall`, `hazard_broken_rail`, `loot_crate`, `loot_wreck`, `raider_skiff`, `raider_gun_truck`, `proj_cannon`, `proj_raider_bolt`, `proj_raider_shell`
- **Crises & FX**: `fx_fire_0`, `fx_fire_1`, `fx_fire_2`, `fx_breach`, `fx_steam_0`, `fx_steam_1`, `fx_spark`, `fx_muzzle`, `fx_rally_reticle`

### Licence-Verified CC0 Audio Catalog (`public/audio/`, relative `./audio/...` paths)
Fetched and transcoded via local `ffmpeg` (`-b:a 96k`, ~2.2 MB total bundle budget, zero NC, zero raw Sonniss):
| Target File | Bus | Verified CC0 Direct URL | Author | Transcode Spec |
| --- | --- | --- | --- | --- |
| `public/audio/bgm-run.mp3` | `music` (loop) | `https://opengameart.org/sites/default/files/allin.ogg` | bertsz | Stereo 96k mp3 |
| `public/audio/bgm-outpost.mp3` | `music` (loop) | `https://opengameart.org/sites/default/files/desert_settlement_0.mp3` | vitalezzz | Seamless 80s trim, stereo 96k mp3 |
| `public/audio/amb-engine.mp3` | `ambient` (loop) | `https://opengameart.org/sites/default/files/steamboat_engine.wav` | Spring Spring | Mono 96k mp3 |
| `public/audio/sfx-whistle.mp3` | `sfx` | `https://opengameart.org/sites/default/files/steam_whistle.wav` | bart | Mono 96k mp3 |
| `public/audio/sfx-steam-vent.mp3` | `sfx` | `https://opengameart.org/sites/default/files/steam_hisses.zip` | bart | Pick crisp 0.7s hiss -> mono 96k mp3 |
| `public/audio/sfx-winch.mp3` | `sfx` | `https://opengameart.org/sites/default/files/winch.zip` | bart | Pick short chain reel -> mono 96k mp3 |
| `public/audio/sfx-cannon.mp3` | `sfx` | `https://opengameart.org/sites/default/files/cannon_fire_0.ogg` | Thimras | Trim tight onset -> mono 96k mp3 |
| `public/audio/sfx-impact.mp3` | `sfx` | `https://opengameart.org/sites/default/files/cannon_hit_0.ogg` | Thimras | Trim punchy 0.8s burst -> mono 96k mp3 |
| `public/audio/sfx-repair-clank.mp3` | `sfx` | `https://opengameart.org/sites/default/files/clink1_0.wav` | BMacZero (Brian MacIntosh) | Mono 96k mp3 |
| `public/audio/sfx-rail-switch.mp3` | `sfx` | `https://opengameart.org/sites/default/files/thud2.wav` | BMacZero (Brian MacIntosh) | Mono 96k mp3 |
| `public/audio/sfx-fire-loop.mp3` | `ambient` (loop) | `https://opengameart.org/sites/default/files/fire.wav` | PagDev | Seamless 4s trim -> mono 96k mp3 |

**Hybrid Procedural Micro-SFX (`createProceduralSfx({ audioService })`)**:
- `ui`: hover/click tick, route select click, Workshop upgrade rising 2-note brass chime, distinct rally pips (Stoker 330 Hz triangle, Gunner 440 Hz square, Fixer 587 Hz sine).
- `sfx`: coal shovel feed thump, overheat warning double-pip, salvage snag tally chime, bot revive warm chord, contract-clear fanfare, train-wrecked low drop.

### Asset Lifecycle & `CREDITS.md`
- Load `public/art/ashline-atlas.json` via `Assets.load('./art/ashline-atlas.json')` on startup; load audio via `audioService.load(alias, './audio/<file>.mp3', { channel, loop })` on startup; unload cleanly via `Assets.unload` and `audioService.dispose()` on teardown.
- `art-audio` commits complete `games/ashline/CREDITS.md` listing every CC0 audio track (exact OpenGameArt page URL, CC0 1.0, author), the procedural atlas script, and Brought's `createProceduralSfx`.

---

## 6. Juice (Smooth, Restrained, Event-Proportional)

Every feedback effect is **100% view-only**, driven on the exact simulation tick from `FeedbackEvent`, uses ease-out motion, keeps **ALL HUD/menu/world text strictly static**, and respects Reduced Motion (`V`). Unneeded channels are intentionally left blank.

| Event (`FeedbackEvent.kind`) | Motion / Visual | Flash / Tint | Particles | Camera / Hit-Stop | Audio (Bus & Variation) | Tuning Key (`tuning.json`) |
| --- | --- | --- | --- | --- | --- | --- |
| `rail_switch` | Smooth train ease to target lane + amber rail chevron highlight | — | 6 rail wheel sparks | — | `sfx-rail-switch` (`sfx`, speed `0.95–1.05`) | `propulsion.laneSlideSpeedWorldPerSec` |
| `coal_feed` | Brief furnace flare (`1.08×` ease-out) | Warm orange glow pulse on firebox | 8 orange embers | — | Procedural shovel thump (`sfx`) | `juice.hitFlashSec` |
| `steam_vent` | Valve gauge drop | — | 12 soft white steam puffs | — | `sfx-steam-vent` (`sfx`, speed `0.94–1.06`) | — |
| `cannon_fire` | Crisp barrel recoil kickback (`4px` ease-out) | Bright yellow muzzle sprite (`0.08s`) | 8 sparks & smoke | Light trauma (`0.08`, off if `reducedMotion`) | `sfx-cannon` (`sfx`, speed `0.94–1.06`) | `juice.minorTrauma` |
| `harpoon_fire` | Extending taut steel chain line to target | — | 6 launch sparks | — | `sfx-winch` (`sfx`) | — |
| `harpoon_snag` | Salvage crate pulls into Cargo rack | Cyan rim flash on crate | 10 brass/cyan glints + upward fade callout (`+22 SCRAP`) | — | Procedural salvage chime (`sfx`) | `juice.calloutRisePx`, `juice.calloutDurationSec` |
| `raider_hit` | — | White hit flash (`0.12s`) on raider | 8 metal sparks | — | `sfx-impact` (`sfx`, vol `0.65`, speed `0.96–1.06`) | `juice.hitFlashSec` |
| `raider_destroyed` | Smooth collapse/fade (`0.22s`) | Warm orange burst | 18 debris/ember particles + `+18 SCRAP` drift fade | Minor trauma (`0.16`) | `sfx-impact` (`sfx`, vol `0.95`) | `juice.minorTrauma` |
| `hull_impact` | Brief car jolt | Red tint flash (`0.12s`) on struck car | 14 iron sparks & dust | Major trauma (`0.42`) + `3`-frame hit-stop (off if `reducedMotion`) | `sfx-impact` (`sfx`, speed `0.88–0.96`) | `juice.majorTrauma`, `juice.hitStopFramesMajor` |
| `fire_ignited` | 3-frame flame anim begins in car | Warm floor glow | 8 rising embers | — | Start/sustain `sfx-fire-loop` (`ambient`) | — |
| `fire_extinguished` | Smooth flame scale-out (`0.18s`) | — | 10 cool steam puffs | — | `sfx-steam-vent` (`sfx`, vol `0.55`) | — |
| `breach_patched` | Plate welds shut cleanly | — | 8 gold weld sparks | — | `sfx-repair-clank` (`sfx`, speed `0.95–1.06`) | — |
| `crew_downed` | Crew switches to downed frame + rose halo | Brief red ring flash | 6 warning sparks | Minor trauma (`0.16`) | Procedural low warning tone (`sfx`) | `juice.minorTrauma` |
| `crew_revived` | Crew stands up cleanly | Brief teal flash | 8 emerald glints | — | Procedural warm revive chord (`sfx`) | — |
| `rally_ping` | Crisp contracting reticle at target (`0.35s`) | Role-color tint | — | — | Role-distinct pip (330/440/587 Hz, `ui`) | — |
| `overheat_warn` | Furnace shifts to critical red sprite | — | 8 red sparks | — | `sfx-whistle` (`sfx`, short) | — |
| `leg_complete` | Train brakes cleanly into Outpost station | — | 16 celebratory steam puffs | — | `sfx-whistle` + procedural brass fanfare (`sfx`) | — |
| `train_wrecked` | Smoke billows from engine | Brief dim vignette | 24 ash/ember particles | Major trauma (`0.42`) | `sfx-impact` + procedural low drop (`sfx`) | `juice.majorTrauma` |
| `upgrade_bought` / `ui_click` | Crisp button press state | — | — | — | Procedural chime / tick (`ui`) | — |

---

## 7. Features, in Build Order & Parallel File Ownership

### Non-Colliding File Ownership Split (`art-audio` vs `implementer`)

| Agent | Exclusive Files Owned (NEVER edited by the other agent) |
| --- | --- |
| **`art-audio`** | `scripts/build-atlas.mjs`, `scripts/fetch-audio.mjs`, `public/art/ashline-atlas.png`, `public/art/ashline-atlas.json`, `public/audio/*.mp3` (11 files), `src/view/atlas-manifest.ts`, `CREDITS.md` |
| **`implementer`** | `index.html`, `src/data/schemas.ts`, `src/data/tuning.json`, `src/data/frontier.json`, `src/sim/**`, `src/view/audio.ts`, `src/view/persistence.ts`, `src/view/juice.ts`, `src/view/train-renderer.ts`, `src/view/world-renderer.ts`, `src/view/hud.ts`, `src/view/overlays.ts`, `src/view/index.ts`, `src/lint.ts`, `src/main.ts`, `tests/**`, `cover.png` |

> **Integration Rule**: `implementer` starts immediately on Features 1–6 (all headless data + ECS simulation + Tier 1 Vitest suites — zero dependency on art/audio files!). By the time `implementer` reaches Features 7–9 (`src/view/`), `art-audio`'s `src/view/atlas-manifest.ts`, `public/art/ashline-atlas.json`, and `public/audio/*.mp3` will be landed on disk; `implementer` imports `ATLAS_FRAMES` from `./atlas-manifest.ts` and loads `./art/ashline-atlas.json` + `./audio/*.mp3` directly.

### Ordered Feature Commits (1 Feature = 1 Commit Passing `pnpm run check`)

1. **`art-audio` Commit — `games(ashline): add sprite atlas, cc0 audio, and credits`**:
   - Build `scripts/build-atlas.mjs` -> generate `public/art/ashline-atlas.png` + `public/art/ashline-atlas.json` covering all exact `AtlasFrameName` keys in Section 5 + export `src/view/atlas-manifest.ts`.
   - Download & transcode all 11 verified CC0 OpenGameArt audio tracks into compact 96 kbps `.mp3` files under `public/audio/` (~2.2 MB total).
   - Write complete `CREDITS.md` with exact source URLs, CC0 1.0 / MIT licences, and authors.
2. **Feature 1 (`implementer`) — `games(ashline): add tuning data, frontier map, and ecs schema`**:
   - Create `src/data/schemas.ts`, `src/data/tuning.json`, `src/data/frontier.json`.
   - Implement `src/sim/schema.ts`, `src/sim/controls.ts`, `src/sim/data.ts`, `src/sim/helpers.ts`, `src/sim/inspector.ts`, `src/sim/systems/flow.ts`, and `src/sim/index.ts` (wiring `GameFlow` machine, `CampaignState`, `TrainState`, `LegEntities` scope, `CaptureInput`, `HandleFlowAndIntents`, pinned `SAVE_FINGERPRINT`).
   - Update `src/lint.ts` and `tests/sim.test.ts` testing `Title -> RouteMap -> Running -> Paused -> Running`, `verifyDeterminism`, and `assertSnapshotRoundTrip`.
3. **Feature 2 (`implementer`) — `games(ashline): add helm, boiler propulsion, and leg arrival/meltdown`**:
   - Implement `src/sim/systems/train.ts` (`SnapshotPrevTransforms`, `StepTrainPropulsionAndBoiler`): 3-lane track switching + smooth `trainY` slide, 4 throttle notches, steam pressure draw & coal gain, boiler heat buildup/venting, overheat furnace fires, `5.0 s` meltdown grace deadline (`Wrecked({ cause: 'meltdown' })`), zero-fuel crawl floor, and leg completion (`Running -> Workshop` + town prosperity +1 + contract rewards).
   - Add `tests/train-boiler.test.ts` verifying throttle speed scaling, lane switching cooldown/bounds, coal vs vent heat balance, overheat fire spawn, meltdown trigger, and leg arrival rewards.
4. **Feature 3 (`implementer`) — `games(ashline): add cutaway crew movement, tools, crises, and revives`**:
   - Implement `src/sim/systems/crew.ts` (`StepPlayerControl`, `HandleRallyOrders`) and crisis/vitals portions of `src/sim/systems/world.ts` (`StepCrisesAndCrewSync`): 4-car + 3-gangway walkable clamping, Coal/Extinguisher/Wrench pickup & drop (`E`/`Q`), station claiming & dismounting, fire hull/crew DPS & `Clock.deadline` fire spreading, breach hull DPS & station slow, extinguishing, patching, downed state & revives, and `hull <= 0` -> `Wrecked({ cause: 'hull_zero' })`.
   - Add `tests/crew-bots.test.ts` (Part 1: player movement across all 4 cars/gangways, carrying coal to furnace, extinguishing spreading fires, patching breaches, reviving downed crew).
5. **Feature 4 (`implementer`) — `games(ashline): add smart ai crew bots and rally orders`**:
   - Implement `src/sim/systems/bots.ts` (`StepBotAI`): deterministic `eachById` AI for **Stoker** (fetches coal from Car 0 -> feeds Furnace; vents on high heat), **Gunner** (operates Harpoon for salvage & Turret for raiders/rockfalls), **Fixer** (revives downed crew -> extinguishes fires w/ extinguisher -> patches breaches w/ wrench), immediate station yield when player takes over, and `1`/`2`/`3` / click `BotOrder` overrides (including bot-manned Helm hazard dodging!).
   - Expand `tests/crew-bots.test.ts` verifying Stoker coal loop & venting, Fixer revive/fire/breach triage, Gunner targeting, instant player station yield, and `1`/`2`/`3` rally override + expiry.
6. **Feature 5 (`implementer`) — `games(ashline): add track hazards, raiders, turret, and harpoon salvage`**:
   - Implement `StepSpawners` & `StepTrackAndHarpoon` in `src/sim/systems/world.ts`, and `src/sim/systems/combat.ts` (`StepRaiders`, `StepProjectilesAndHits`): fair multi-lane obstacle spawner (always >= 1 open lane), rockfall & broken-rail collision damage/breaches, destructible rockfalls, Sand-Skiff & Gun-Truck flank AI + projectiles, Turret cannon aiming/firing/bounties, and Harpoon tether latching/reeling Salvage Crates & Derelict Wrecks with Scrap + Fuel yields.
   - Add `tests/combat-salvage.test.ts` verifying fair lane guarantee, turret destroying rockfall & raiders, harpoon snagging crate/wreck with upgrade multiplier, raider breach/fire hits, and full-combat `verifyDeterminism`.
7. **Feature 6 (`implementer`) — `games(ashline): add workshop upgrades, retry leg, and snapshot persistence`**:
   - Finalize Workshop purchase rules (`repair_hull`, `buy_fuel`, `boiler`/`turret`/`armor`/`harpoon` Lv 1–4 upgrades with town prosperity discount), leg-start retry snapshot (`Retry Leg` from `Wrecked` or `Paused`), and Frontier Network Restored milestone.
   - Implement `src/view/persistence.ts` (`saveRunSnapshot`, `peekSavedSnapshot`, `restoreSavedSnapshot`, `clearSavedSnapshot`).
   - Add `tests/campaign-workshop.test.ts` verifying every upgrade's gameplay stat effect, prosperity discount, multi-leg progression + `assertSnapshotRoundTrip` across Workshop/RouteMap/Running, and `Wrecked -> Retry Leg` restoration.
8. **Feature 7 (`implementer`) — `games(ashline): add webgpu cutaway train, parallax wastes, and rendersync`**:
   - Implement `src/view/world-renderer.ts`, `src/view/train-renderer.ts`, and `src/view/juice.ts`: parallax Ash Wastes terrain (`background2d`), 3-lane scrolling tracks/sleepers/chevrons, cutaway 4-car train with live furnace/turret/harpoon cable, 5 dedicated `PixiNodeRegistry`s + `RenderSync.system` + `RenderSync.interpolate`, pooled sparks/steam/fire/smoke particles, damped camera trauma, and Reduced Motion (`V`).
   - Wire `src/view/audio.ts` (`createBroughtAudioService` + `createProceduralSfx` + first-gesture unlock + `M` mute + throttle-pitched engine loop).
9. **Feature 8 (`implementer`) — `games(ashline): add responsive hud, route map, workshop ui, and main loop`**:
   - Implement `src/view/hud.ts`, `src/view/overlays.ts`, `src/view/index.ts`, and `src/main.ts` + `index.html`: static `BitmapText` top telemetry bar + bottom 3-bot clickable rally bar + context prompt, clickable train stations/crises for rally pings, responsive `Title` (Continue Saved Train / New Run), interactive `RouteMap` (5-town frontier graph + leg cards), `Workshop` (repairs/fuel/4 upgrade tracks), `Paused` (with `isDesktopRuntime()` Quit guard), and `Wrecked` screens — cleanly laid out at both `800×600` and `1280×720+` with zero overlap and strictly static text.
   - Run full Tier 1 checks + Tier 2 Playwright WebGPU browser sanity check + capture crisp 16:9 `cover.png`.

---

## 8. Verification & Publish Plan

### Tier 1 — Exhaustive Headless ECS Verification (`pnpm run check` in Node)
Every commit runs `tsc --noEmit` + `oxlint --type-aware` (flat 22 `ritmo/*` rules) + `ritmo-devtools lint src/lint.ts` (pinned `SAVE_FINGERPRINT`) + `vitest run` across:
- `tests/sim.test.ts`: full flow state machine transitions, scripted keyboard/gamepad controls, `assertDeterministicRun` (300+ active chaotic ticks), `assertSnapshotRoundTrip` (mid-leg & in Workshop).
- `tests/train-boiler.test.ts`: throttle speeds, lane switch bounds & cooldown, coal steam/heat math, venting, overheat furnace fire, 5 s meltdown -> `Wrecked({ cause: 'meltdown' })`, zero-fuel crawl floor, leg completion & prosperity increment.
- `tests/crew-bots.test.ts`: 4-car + gangway movement clamping, carrying coal/tools, fire spread & extinguish, breach slow & patch, crew downed & revive, autonomous Stoker/Gunner/Fixer routines, instant player station yield, `1`/`2`/`3` & click rally overrides (including bot Helm dodging).
- `tests/combat-salvage.test.ts`: multi-lane open-lane invariant across 100+ spawns, turret destroying rockfall & Sand-Skiff/Gun-Truck raiders, harpoon tether latching & reeling Salvage Crates/Wrecks, hull impact -> `Wrecked({ cause: 'hull_zero' })`.
- `tests/campaign-workshop.test.ts`: all 6 Workshop purchases & prosperity discounts, stat scaling for Boiler/Turret/Armor/Harpoon Lv 1–4, `Wrecked -> Retry Leg` state restoration, multi-leg progression + JSON save/restore parity, `createNoopAudioService()` verification.

### Tier 2 — Quick Browser Sanity QA & `cover.png` (Playwright Chromium)
- Build standalone web bundle (`pnpm exec brought build` -> `dist-web/` with strictly relative `./` URLs).
- Serve `dist-web/` and launch Playwright Chromium with `BROUGHT_WEBGPU_CHROMIUM_ARGS` (`--enable-gpu`, `--enable-unsafe-webgpu`).
- Assert: HTTP 200, zero `console.error`, zero `pageerror`, zero failed/404 network requests, active renderer backend is `'webgpu'` or `'webgl'` (NEVER `'canvas'`), canvas visible at both `800×600` and `1280×720`.
- Sanity interaction: verify Title -> New Run -> Route Map -> Depart -> live moving train + HUD telemetry updates + station/rally input response; visually inspect 1–2 quick screenshots (`800×600` & `1280×720`) confirming clean cutaway readability, zero HUD overlap, and static text; capture crisp `1280×720` `games/ashline/cover.png`.

### Publish & Final Gate (Coordinator / Final Gate)
1. Confirm zero forbidden imports in `src/sim/` & `src/data/`, flat 22-rule `.oxlintrc.json`, `pnpm exec brought doctor` (0 FAIL, 12/12 skills linked), `pnpm run check` (exit 0), `pnpm exec brought build` (strictly relative `./` paths).
2. From `D:\personal\games\brought-games`:
   ```powershell
   node scripts/publish-game.mjs games/ashline --build
   pnpm run validate
   ```
3. Run `pnpm run preview` and smoke-test `http://127.0.0.1:4173/brought-games/` -> click **Ashline** -> `http://127.0.0.1:4173/brought-games/games/ashline/` (0 404s, 0 console errors, live canvas).
4. Commit specific paths (`games/ashline`, `site/games/ashline`, `site/games.json`), push to `origin main`, watch GitHub Pages workflow (`gh run watch`), and verify HTTP 200 at `https://bratyxd.github.io/brought-games/games/ashline/`.


---

## Deviations

- Added `throttleReadyAt` (`Clock.Deadline<60> | null`) to `TrainState` and `reelCompleteAt`/`reelDurationSteps` step-exact deadlines to `harpoonState` so Helm throttle stepping and Harpoon reeling are 100% step-exact across saves/restores (pinned `SAVE_FINGERPRINT = "bb4a1edb3fb2f022"`).
- Expanded `src/data/frontier.json` with explicit bidirectional return/supply loop contracts (12 total route legs across the 5 towns) so every outpost (including Ironspire Citadel) always exposes at least 2 outgoing contracts.
- Added `makeSimulationWithServices` in `src/sim/index.ts` so `src/view/` injects the 5 dedicated `PixiNodeRegistry`s, `RenderClock`, `Atlas`, and click-callback services cleanly into `RenderSync` while keeping `src/sim/` 100% pure headless with zero Pixi/DOM imports.
- Added a narrow `window.__ASHLINE_DEBUG__` diagnostic handle in `src/view/index.ts` exposing `{ backend, getView, sendIntent }` for Tier 2 WebGPU Playwright sanity assertions.
