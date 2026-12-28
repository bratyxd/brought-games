# Gilded Stakes — AI Agent Guide

> **MANDATORY RULE FOR ALL AI AGENTS**: Before designing or implementing any game feature, mechanic, rendering effect, or audio change, you MUST read and follow the official linked agent skills in `.agents/skills/` (auto-linked via `pnpm run sync-skills`):
> 1. **Brought Engine**: `.agents/skills/brought/SKILL.md` and `node_modules/brought/AGENTS.md`
> 2. **Ritmo ECS**: `node_modules/@typeonce/ritmo/SETUP.md` and `.agents/skills/ritmo/SKILL.md` (plus sibling `ritmo-*` skills)
> 3. **PixiJS v8 / `@pixi/3d` / `@pixi/sound`**: `.agents/skills/pixijs/SKILL.md`, `.agents/skills/pixijs-3d/SKILL.md`, and `.agents/skills/pixijs-sound/SKILL.md`

## Non-Negotiable Architecture Rules

1. **Strict ECS Simulation vs. View Split**
   - Put ALL deterministic gameplay state, components, resources, events, and fixed-step systems inside `src/sim/`.
   - `src/sim/` MUST remain 100% headless (NEVER import `brought/render`, `brought/audio`, `brought/electron`, `pixi.js`, `@pixi/3d`, `@pixi/sound`, or DOM globals).
   - Use Ritmo `Clock` (never `Date.now` or float `dt` timers), `Ops` (never `Math.sin`/`cos`/`**`), `Random` (never `Math.random`), and Zod 4 schemas.
   - Put ALL PixiJS v8 / `@pixi/3d` / `@pixi/sound` code strictly inside `src/view/`.

2. **Headless Simulation Regression Tests (Write on Every Mechanic, Refactor & Bug Fix)**
   - Because `src/sim/` and `src/view/` are strictly split with zero browser or GPU dependencies, **always write or update headless Vitest tests under `tests/`** whenever adding/changing mechanics, refactoring simulation systems, or fixing bugs.
   - Use `brought/testing` (`verifyDeterminism`, `assertSnapshotRoundTrip`, `stepFixedTicks`) with scripted inputs (and `createNoopAudioService()` from `brought/core` when testing audio events) to verify mechanics, physics, save/restore round-trips, and determinism — catching regressions immediately in Node without needing a browser or GPU.

3. **WebGPU Top Priority & Desktop Defaults**
   - WebGPU is top priority everywhere (`preference: ['webgpu', 'webgl']`, never `'canvas'`).
   - Electron desktop always enables WebGPU out of the box with secure `brought://` serving and borderless fullscreen by default (`F11` toggles 1280×720 windowed mode).
   - Mount 3D nodes under `renderer.world3d` (never clear/hide `view3d.root`) and mount 2D HUD under `renderer.hudLayer` after `view3d`.
   - Use `BitmapText` for per-frame counters and pass `autoUpdate: false` on animated Pixi/`@pixi/3d` actors.

4. **Verification Gate (Run After Every Change)**
   ```sh
   pnpm run sync-skills
   pnpm run check
   ```
   `pnpm run check` enforces `tsc --noEmit`, flat `.oxlintrc.json` (all 22 `ritmo/*` rules), `ritmo-devtools lint src/lint.ts`, and headless Vitest simulation & determinism tests (`tests/`).
