# Credits — Gilded Stakes

All visual and audio assets in **Gilded Stakes** are 100% original procedural art and Web Audio synthesis generated in code.

## Visuals & Typography

| Asset | Source / Generator | Licence | Author |
| --- | --- | --- | --- |
| Procedural Emerald Felt & Burnished Brass Tabletop Visuals (beveled ivory dice faces `1-6`, muted claimed die overlays, mini lane die chips, brass Lucky Coin discs, vault/ward/raid heraldic iconography, particle spark texture, and parlour felt/mahogany frame) | Original code-generated PixiJS v8 procedural textures & vector graphics (`src/view/palette.ts`, `src/view/renderSync.ts`, `src/view/tabletop.ts`, `src/view/hud.ts`, `src/view/fx.ts`) | MIT (Repository licence) | Gilded Stakes contributors |
| Runtime Bitmap Fonts (`ParlourDisplay`, `ParlourMono`) | Dynamic runtime `BitmapFont.install` over standard system serif/monospace font families (`src/view/palette.ts`) | MIT (Repository licence) | Gilded Stakes contributors |

## Audio

| Asset | Source / Generator | Licence | Author |
| --- | --- | --- | --- |
| Procedural Web Audio SFX Cues (`uiClick`, `dieSelect`, `diceRoll`, `slotVault`, `slotWard`, `slotRaid`, `coinSpend`, `bank`, `milestoneLock`, `raidHit`, `bust`, `crownSweep`, `victory`, `defeat`) | Original code-generated Web Audio synthesis via Brought `createProceduralSfx()` + `createBroughtAudioService()` (`src/view/audio.ts`) | MIT (Repository licence) | Gilded Stakes contributors |
