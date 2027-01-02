# Riftblade — AI Agent Guide

> **MANDATORY RULE FOR ALL AI AGENTS**: Before designing or implementing any game feature, mechanic, rendering effect, or audio change, read and follow the official linked agent skills in `.agents/skills/` (auto-linked via `pnpm run sync-skills`):
> 1. **Brought Engine**: `.agents/skills/brought/SKILL.md` and `node_modules/brought/AGENTS.md`
> 2. **Ritmo ECS**: `node_modules/@typeonce/ritmo/SETUP.md` and `.agents/skills/ritmo/SKILL.md` (plus sibling `ritmo-*` skills)
> 3. **PixiJS v8 / `@pixi/3d` / `@pixi/sound`**: `.agents/skills/pixijs/SKILL.md`, `.agents/skills/pixijs-3d/SKILL.md`, and `.agents/skills/pixijs-sound/SKILL.md`

## How to Get / Install Brought

1. **Default (Recommended)**: Pin the latest GitHub Release `.tgz` tarball URL in `package.json`:
   ```json
   "brought": "https://github.com/bratyxd/brought/releases/download/v0.3.0/brought-0.3.0.tgz"
   ```
   Resolve the latest published release dynamically via `https://github.com/bratyxd/brought/releases/latest/download/release.json` or `gh release view --repo bratyxd/brought --json tagName,assets` (never hardcode an older release version). `brought create` defaults to the resolved immutable release URL automatically — **zero local clone of `engines/brought` is required** (pnpm caches and hardlinks it from its global store).
2. **Local Engine Development Override Only**: Pass `--engine "file:../../../../engines/brought"` (or a temporary `pnpm.overrides` entry) **ONLY** when actively modifying Brought itself, then switch back to the pinned GitHub Release tarball URL once tagged.

## Non-Negotiable Architecture Rules

1. **Strict 2-Layer Split (`src/sim/` <- `src/view/`)**
   - Put ALL deterministic gameplay state, components, resources, events, and fixed-step systems inside `src/sim/`.
   - `src/sim/` MUST remain 100% headless (NEVER import `brought/render`, `brought/render3d`, `brought/audio`, `brought/electron`, `brought/steam`, `brought/logging`, `brought/save`, `pixi.js`, `@pixi/3d`, `@pixi/sound`, or DOM/storage globals).
   - Use Ritmo `Clock` (never `Date.now` or float `dt` timers), `Ops` + unified `brought/core` math (`Vec2`/`Vec3`/`Quat`/`Box2`/`Box3`, never `Math.sin`/`cos`/`**`), `Random` (never `Math.random`), and Zod 4 schemas.
   - Put ALL PixiJS v8 / `@pixi/3d` / `@pixi/sound` / Steam / host code strictly inside `src/view/` and `src/main.ts`.

2. **Lean 2D Default & Opt-In Subsystems**
   - **2D vs 3D**: Import pure 2D WebGPU/WebGL2 rendering from `brought/render` (`createBroughtRenderer` — zero `@pixi/3d`). Import 3D rendering only via `brought/render3d` (`createBroughtRenderer3D` + optional peer `@pixi/3d`).
   - **Optional Peer Dependencies**: Install `@pixi/3d`, `@dimforge/rapier2d-compat`, `@dimforge/rapier3d-compat`, or `steamworks.js` only when this game uses them.
   - **Opt-In Logging & Saving**: Add `brought/logging` (`createBroughtLogger` + `exportDiagnosticBundle`) and `brought/save` (`createAutoSaveStore` + `createUnifiedSaveSystem`, or `createSteamCloudSaveStore` for Steam Cloud) when the game needs persistent saves or crash logs — never write game saves directly to raw `localStorage`.
   - **Steam & Web Parity**: Support both **Gamepad and Keyboard** controls, pause cleanly on `visibilitychange` / `pagehide`, and ship unpacked SteamPipe depots via `brought build --steam` and itch.io bundles via `brought build --web --zip`.

3. **Headless Simulation Regression Tests (Write on Every Mechanic, Refactor & Bug Fix)**
   - Always write or update headless Vitest tests under `tests/` whenever adding/changing mechanics, refactoring simulation systems, or fixing bugs.
   - Use `brought/testing` (`verifyDeterminism`, `assertSnapshotRoundTrip`, `stepFixedTicks`, `createRecordingAudioService`, `createMemorySaveStore`, `createNoopLogger`) with scripted Keyboard + Gamepad inputs to catch regressions immediately in Node without a browser or GPU.

4. **WebGPU Top Priority & Desktop Defaults**
   - WebGPU is top priority everywhere (`preference: ['webgpu', 'webgl']`, never `'canvas'`).
   - Electron desktop enables WebGPU out of the box with secure `brought://` serving, borderless fullscreen by default (`F11` toggles 1280×720 windowed mode), and VSync on by default.
   - Mount 3D nodes under `renderer.world3d` (never clear/hide `view3d.root`), mount 2D HUD under `renderer.hudLayer` after `view3d`, use `BitmapText` for per-frame counters, and pass `autoUpdate: false` on animated actors.

5. **Verification Gate (Run After Every Change)**
   ```sh
   pnpm run sync-skills
   pnpm run check
   ```
   `pnpm run check` enforces `tsc --noEmit`, flat `.oxlintrc.json` (all 22 `ritmo/*` rules), `ritmo-devtools lint src/lint.ts`, and headless Vitest tests (`tests/`).

6. **Git & Worktree Workflow for Game Development**
   - **Initialize Git Immediately**: Run `git init` immediately when starting a new standalone game (or work inside the target games repo) before making gameplay changes.
   - **Small Milestone Commits**: Make small, meaningful, milestone commits as you progress after each passing `pnpm run check` (e.g. scaffold, core sim mechanics, view/rendering, audio/juice, UI/save/logging, QA fixes) so full history is preserved and regressions can always be bisected or reverted cleanly.
   - **Parallel Feature Worktrees**: When building multiple independent features in parallel (or coordinating multiple agents), isolate each feature in its own **git worktree** (`git worktree add -b feat/<name> ../<game>-wt-<name> main`), commit cleanly in each worktree, merge or rebase back into `main` resolving any conflicts explicitly, re-run `pnpm run check`, and remove the merged temporary worktree (`git worktree remove ...`).
