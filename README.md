# Brought Games

Playable WebGPU-first deterministic ECS games built with the [**Brought Engine**](https://github.com/bratyxd/brought).

- **Live Playable Hub**: https://bratyxd.github.io/brought-games/
- **Engine Repository**: https://github.com/bratyxd/brought

---

## Repository Layout

```text
brought-games/
├── .github/workflows/deploy-pages.yml  # Validates catalog & deploys site/ to GitHub Pages
├── games/
│   └── <slug>/                         # Full Brought game source project
│       ├── brought.config.json         # Must set "web": { "base": "./", "outDir": "dist-web" }
│       ├── game-meta.json              # Optional hub metadata (title, description, tags, controls, cover)
│       ├── cover.png                   # Optional 16:9 cover screenshot
│       └── src/                        # Strict headless src/sim/ + WebGPU-first src/view/
├── scripts/
│   ├── publish-game.mjs                # Builds (optional), checks relative paths, copies dist-web/ -> site/games/<slug>/, updates site/games.json
│   ├── validate-catalog.mjs            # Validates site/games.json schema, bundles, covers, and relative asset URLs
│   └── preview.mjs                     # Local static server mirroring both / and /brought-games/
└── site/                               # Static GitHub Pages root (deployed directly by Actions)
    ├── .nojekyll
    ├── index.html                      # Brought Games launcher hub
    ├── styles.css
    ├── app.js
    ├── games.json                      # Canonical game catalog manifest (v1)
    └── games/
        └── <slug>/                     # Self-contained built web bundle copied from games/<slug>/dist-web/
```

---

## Publishing a Game to the Hub

1. Place your Brought game project in `games/<slug>/` (with `"web": { "base": "./", "outDir": "dist-web" }` in `brought.config.json` and `broughtViteConfig()` in `vite.config.ts`).
2. *(Optional)* Add `games/<slug>/game-meta.json` and a 16:9 `cover.png`:
   ```json
   {
     "slug": "my-game",
     "title": "My Game",
     "description": "One-to-two sentence summary shown on the hub card.",
     "tags": ["3d", "arcade", "ecs", "webgpu"],
     "controls": "WASD Move · Mouse Aim · Space Dash · P Pause · R Restart",
     "cover": "cover.png"
   }
   ```
3. Publish the game into `site/` and update `site/games.json`:
   ```sh
   node scripts/publish-game.mjs games/<slug> --build
   ```
   Or override fields directly via CLI flags:
   ```sh
   pnpm run publish-game -- games/<slug> --build \
     --title "My Game" \
     --description "Short description." \
     --tags "3d,arcade,webgpu" \
     --controls "WASD Move · Mouse Aim · Space Dash" \
     --cover games/<slug>/cover.png
   ```
4. Preview locally at the exact GitHub Pages subpath:
   ```sh
   pnpm run preview
   # Open http://127.0.0.1:4173/brought-games/
   ```
5. Commit `games/<slug>/`, `site/games/<slug>/`, and `site/games.json`, then push to `main`. GitHub Actions validates `site/games.json` and deploys `site/` automatically.

---

## Scripts

- `pnpm run publish-game -- <game-dir> [options]` — Copy a game's built `dist-web/` bundle (optionally running `pnpm exec brought build` with `--build`) into `site/games/<slug>/`, copy optional cover image, upsert `site/games.json`, and run catalog validation.
- `pnpm run validate` — Validate `site/games.json` schema, check every listed `index.html` exists with relative asset URLs (no root-absolute `/assets/` or `/draco/` paths), verify cover images, and warn on unlisted `site/games/*/` folders.
- `pnpm run preview` — Start a local zero-dependency static server for `site/` on `http://127.0.0.1:4173/` and `http://127.0.0.1:4173/brought-games/`.

---

## Relative Path Requirement (`web.base: "./"`)

Because GitHub Pages hosts this repository under the `/brought-games/` subpath (and each game at `/brought-games/games/<slug>/`), root-absolute URLs like `/assets/index.js` or `/draco/draco_decoder.wasm` will 404. Always set `"web": { "base": "./", "outDir": "dist-web" }` in `brought.config.json` and load public assets with relative `./` paths. Both `publish-game.mjs` and `validate-catalog.mjs` fail fast if root-absolute paths are detected in `index.html`.
