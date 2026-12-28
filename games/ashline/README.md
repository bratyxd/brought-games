# Ashline

**Ashline** is a cutaway top-down 2D moving frontier steam train action-management game built with the **Brought Engine** (deterministic `@typeonce/ritmo` ECS + WebGPU-first PixiJS v8 + `@pixi/sound`).

Command a 4-car armored steam train — **Locomotive Cab**, **Boiler/Furnace Car**, **Gun & Harpoon Deck**, and **Cargo/Supply Car** — racing across 3-lane frontier tracks through the Ash Wastes alongside **3 smart, readable AI Crew Bots** (**Stoker**, **Gunner**, **Fixer**). Scramble between stations in real time, dodge rockfalls and broken rails, keep steam pressure up without melting down the boiler, blast pursuing raiders, harpoon trackside salvage wrecks, fight spreading fires and hull breaches, and deliver contracts between persistent Frontier Outposts to upgrade your train at the Station Workshop.

## Controls

| Action | Keyboard / Mouse | Gamepad |
| --- | --- | --- |
| Move Crew / Aim Turret & Harpoon / Helm Switch & Throttle | `WASD` or `Arrow Keys` (+ Mouse Aim at Turret/Harpoon) | Left Stick / D-Pad |
| Enter / Leave Station, Pick Up Item, Feed Boiler, Repair/Extinguish, Revive | `E` | `Y` / North |
| Primary Station Action (Fire Cannon / Launch Harpoon / Vent Steam) | `Space` or `Left Click` | `A` / South or `RT` |
| Dismount Station / Drop Carried Item | `Q` | `B` / East |
| Rally **Stoker** (`[1]`), **Gunner** (`[2]`), **Fixer** (`[3]`) to Station/Crisis | `1` / `2` / `3` or `Right Click` (or click station/crisis while walking) | `LB` / `RB` / `X` |
| Pause / Resume | `P` or `Escape` | `Start` |
| Confirm Menu / Retry | `Enter` | `A` / South |
| Mute / Unmute Audio | `M` | `L3` |
| Toggle Reduced Motion (Camera Shake & Flashes) | `V` | `R3` |
| Toggle Borderless / Windowed (Desktop Only) | `F11` | — |

## Assumptions

- **Single-player + 3 AI Crew Bots**: Multiplayer networking and SpacetimeDB are explicitly excluded; the 4-person crew consists of 1 human Conductor plus 3 deterministic AI bots (**Stoker**, **Gunner**, **Fixer**) that physically carry coal/tools through the train, operate unattended stations, yield immediately when the player takes over a station, and respond to `1`/`2`/`3` or click rally orders.
- **2D Cutaway Orientation**: The train travels left-to-right across 3 horizontal track lanes so players have generous forward sightlines for incoming rockfalls, broken rails, and salvage crates while still seeing the full 4-car cutaway interior at both `800×600` and `1280×720+`.
- **Route Leg Pacing**: Route legs are tuned to ~105–145 seconds (~2 minutes) at Cruise/Full Steam so every session is crisp and punchy, with 5 interconnected Frontier Outposts (**Cinderpost**, **Rustwater Crossing**, **Slagworks Depot**, **Brimstone Junction**, **Ironspire Citadel**) whose prosperity upgrades as contracts are completed.
- **Local Persistent Save**: Campaign progression (current town, outpost prosperity, scrap, fuel, hull, and Boiler/Turret/Armor/Harpoon upgrade tiers) is serialized via Ritmo `Snapshot.save` and stored in browser `localStorage` strictly inside `src/view/persistence.ts`, keeping `src/sim/` 100% pure headless ECS.
- **Zero-Fuel Anti-Softlock**: Coal feeding draws from train fuel reserves; if fuel reaches `0` mid-leg, the train retains minimal emergency ember crawl speed (`20%`) and players can still salvage fuel from trackside crates/wrecks or retry the leg cleanly.
- **WebGPU-First & VSync**: Renders with `preference: ['webgpu', 'webgl']` (never `'canvas'`), fixed 60 Hz deterministic simulation ticks, and VSync-locked `requestAnimationFrame` presentation with interpolated transforms.

## References

Mechanics, pacing, and mood inspirations only — title, characters, art, audio, and frontier routes are original:

- **Barotrauma** — [Official Site](https://barotraumagame.com/) · [Steam](https://store.steampowered.com/app/602960/Barotrauma/) · [Wikipedia](https://en.wikipedia.org/wiki/Barotrauma_(video_game)): Cutaway multi-compartment hull with cascading crises (fires, hull breaches, boiler meltdown, downed crew revives), physical carry logistics, and role-specialized AI crew bots that obey instant player overrides.
- **Lovers in a Dangerous Spacetime** — [Official Site](https://www.loversinadangerousspacetime.com/) · [Steam](https://store.steampowered.com/app/252110/Lovers_in_a_Dangerous_Spacetime/): Real-time interior scramble between color-coded vehicle stations (Helm, Boiler, Turret, Harpoon), immediate station takeover/yield, and rapid solo AI station pings.
- **Snowpiercer** — [Wikipedia](https://en.wikipedia.org/wiki/Snowpiercer): Linear armored locomotive cutting across a hostile wasteland with sequential car architecture, riveted dark iron, and a glowing furnace core.
- **FTL: Faster Than Light** — [Steam](https://store.steampowered.com/app/212680/FTL_Faster_Than_Light/) · [Wikipedia](https://en.wikipedia.org/wiki/FTL:_Faster_Than_Light): Punchy route legs across a frontier node map with distinct hazard/raider profiles, room-level crisis triage, Scrap + Fuel economy, and between-leg workshop upgrades.

## Development & Verification

```powershell
pnpm install
pnpm exec brought sync-skills
pnpm exec brought doctor
pnpm run check
pnpm run dev
```
