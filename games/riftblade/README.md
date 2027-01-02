# Riftblade

Deterministic 3D ECS game built with **Brought** (`@typeonce/ritmo` + `pixi.js` v8 + opt-in `@pixi/3d` (`brought/render3d`) + Vite 8 + Electron 45).

## How to Get / Install Brought

1. **Default (Recommended — Production & Standalone Games)**: Pin the immutable GitHub Release `.tgz` tarball URL in `package.json` (this is what `brought create` configures by default — zero local clone of `engines/brought` required, with pnpm global store hardlinking and reproducible CI builds):
   ```json
   "brought": "https://github.com/bratyxd/brought/releases/download/v0.3.0/brought-0.3.0.tgz"
   ```
   Resolve the latest published release dynamically via `https://github.com/bratyxd/brought/releases/latest/download/release.json` or `gh release view --repo bratyxd/brought --json tagName,assets` (never hardcode an older release version).
2. **Local Engine Development Override Only**: Pass `--engine "file:../../../../engines/brought"` (or add a temporary `pnpm.overrides` entry) **only** when actively modifying the Brought engine itself, then switch back to the pinned GitHub Release tarball URL once tagged.

## Architecture

- **`src/sim/`**: 100% headless deterministic Ritmo ECS simulation (`createBroughtClock` driven by `brought.config.json` `targetFps`, unified **Keyboard + Gamepad** `Controls` / `InputCapture`, event-driven `AudioService`, and optional Rapier `-compat` physics — zero PixiJS, DOM, GPU, Steam, logging-sink, or save-I/O imports).
- **`src/view/`**: WebGPU-first PixiJS v8 presentation (2D via `brought/render` + opt-in 3D via `brought/render3d`) using `RenderSync.system`, `RenderSync.interpolate`, `FixedLoop` `alpha` interpolation, `visibilitychange`/`pagehide` pause handling, and Vite HMR teardown.
- **Structured Logging & Diagnostics (`brought/logging`, opt-in)**: Wired in `src/main.ts` with `createBroughtLogger`, `installGlobalErrorCapture`, desktop rotating logs, and privacy-redacted `exportDiagnosticBundle`.
- **Crash-Safe Saving (`brought/save`, opt-in)**: Wired in `src/main.ts` with `createAutoSaveStore` + `createUnifiedSaveSystem` (CRC32/gzip/chunked + `.bak` recovery).
- **`tests/` (Headless Regression Tests)**: Write or update fast Node Vitest tests under `tests/` (using `brought/testing`: `verifyDeterminism`, `assertSnapshotRoundTrip`, `stepFixedTicks`, and scripted Keyboard + Gamepad inputs) whenever changing mechanics or fixing bugs.

## Quickstart

```sh
pnpm install
pnpm run sync-skills
pnpm run check
```

## Scripts

- `pnpm run dev` — Start Vite 8 web dev server (WebGPU-first, WebGL2 fallback)
- `pnpm run dev:desktop` — Launch Electron 45 desktop shell (borderless fullscreen by default, `F11` toggles 1280×720 windowed mode)
- `pnpm run preview` — Preview `dist-web/` locally (supports `--coop` and `--base /subpath/`)
- `pnpm run clean` — Remove build and replay artifacts (`dist-web/`, `release/`, `.replays/`; supports `--dry-run`)
- `pnpm run build` — Build lean static Web bundle to `dist-web/`
- `pnpm run build:web` — Build Web bundle + itch.io-ready ZIP in `release/`
- `pnpm run build:steam` — Build lean Vite web bundle + unpacked SteamPipe-ready Electron depot folder (`--dir`) with `steam_appid.txt` hygiene check
- `pnpm run build:desktop` — Build Web bundle + package desktop installer with `electron-builder`
- `pnpm run build:desktop:unpack` — Build unpacked desktop directory (`--dir`) for fast local smoke verification
- `pnpm run test:smoke` — Launch Electron desktop smoke harness (`BROUGHT_SMOKE_MS=3000`)
- `pnpm run test:browser` — Run Vitest + Playwright WebGPU/WebGL browser smoke tests
- `pnpm run sync-skills` — Link official Ritmo, PixiJS, and Brought skills into `.agents/skills/`
- `pnpm run doctor` — Validate Node, pnpm >= 12, TypeScript, locked Ritmo versions, skill links, `.oxlintrc.json`, and target readiness
- `pnpm run check` — Run `tsc --noEmit`, `oxlint --type-aware`, `ritmo-devtools lint src/lint.ts`, and `vitest run`
- Additional CLI tools: `pnpm exec brought draco [--check]` (self-host/verify Draco 1.5.7 decoders in `public/draco/`) and `pnpm exec brought scan | verify | keyboard | layout` (`@typeonce/ritmo-devtools` audits)

## AI Agents

Read [`AGENTS.md`](./AGENTS.md) before modifying any code.
