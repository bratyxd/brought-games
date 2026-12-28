# Prism Orbit

A playable mixed 3D + 2D deterministic ECS arena mini-game built with **Brought** (`@typeonce/ritmo@0.30.0`, `pixi.js@8.24.0`, `@pixi/3d@0.2.1` WebGPU-first, `@dimforge/rapier3d-compat`, Vite 8, and Electron 45).

## Controls

- **Move**: `WASD` or `Arrow Keys`
- **Aim & Shoot**: Move the `Mouse` over the arena — your prism aims and fires continuously toward the 3D aim reticle
- **Pulse Burst**: `Space` or `Right Click` on the arena
- **Pause / Resume**: `P`, `Escape`, or the 2D HUD `PAUSE` button
- **Restart**: `R` or the 2D HUD `RESET` button
- **Window Mode (Electron Desktop)**: `F11` toggles borderless fullscreen and `1280×720` windowed mode

## Architecture & Headless Simulation Testing

- **`src/sim/`**: 100% headless deterministic 60 Hz Ritmo ECS simulation (`Clock.hz(60)`, Zod 4 `codec()`, pinned `Snapshot.migrations`, `Ops` math, deterministic `Random`, `GameFlow` state machine, static Rapier3D monolith collider via `brought/physics3d`).
- **`src/view/`**: WebGPU-first (`['webgpu', 'webgl']`) `@pixi/3d` lit 3D arena with `DirectionalLight` shadows, `Pixi3DNodeRegistry` + `RenderSync.interpolate` (`blendTransform3D` + `applyTransform3D`), crisp PixiJS v8 `BitmapText` 2D HUD & interactive buttons on `hudLayer`, and procedural WebAudio SFX via `brought/audio`.
- **`tests/sim.test.ts` (Headless Regression Tests)**: Because `src/sim/` and `src/view/` are strictly split with zero browser or GPU dependencies, AI agents and developers **can and should write or update headless Vitest tests** under `tests/` (using `brought/testing`: `verifyDeterminism`, `assertSnapshotRoundTrip`, `stepFixedTicks`, plus scripted inputs) whenever adding/changing mechanics, fixing bugs, or refactoring — catching movement, combat, wave escalation, pause/restart, Rapier3D physics, JSON snapshot round-trip, and determinism regressions immediately via `pnpm run check` without needing a browser or GPU.

## Quickstart

```sh
pnpm install
pnpm run sync-skills
pnpm run check
```

## Scripts

- `pnpm run dev` — Start Vite 8 web dev server (WebGPU-first, WebGL2 fallback)
- `pnpm run dev:desktop` — Launch Electron 45 desktop shell (borderless fullscreen by default, `F11` toggles 1280×720 windowed mode)
- `pnpm run build` — Build standalone Web bundle to `dist-web/`
- `pnpm run build:desktop` — Build Web bundle + package desktop app with `electron-builder`
- `pnpm run build:desktop:unpack` — Build unpacked desktop directory (`--dir`) for fast local smoke verification
- `pnpm run sync-skills` — Link official Ritmo, PixiJS / `@pixi/3d` / `@pixi/sound`, and Brought skills into `.agents/skills/`
- `pnpm run doctor` — Validate Node, pnpm, TypeScript, locked Ritmo versions, skill links, `.oxlintrc.json`, and Electron readiness
- `pnpm run check` — Run `tsc --noEmit`, `oxlint --type-aware`, `ritmo-devtools lint src/lint.ts`, and `vitest run`

## AI Agents

Read [`AGENTS.md`](./AGENTS.md) before modifying any code.
