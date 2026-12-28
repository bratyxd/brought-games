# Gilded Stakes

A crisp, deterministic 2D turn-based luck & strategy dice duel built with the **Brought Engine** (`@typeonce/ritmo` ECS + PixiJS v8 WebGPU-first + Web Audio + Vite 8 + Electron 45).

Outmaneuver **The Broker** on an emerald felt parlour table in a race to **45 Gold**. Roll 2d6, slot an unclaimed face into **Vault** (Gold + chain bonus), **Ward** (persistent Shield), or **Raid** (break Shields & drain unlocked Gold), lock permanent Vault Tiers at **15** and **30** Gold, push your luck against transparent bust odds `(k/6)²`, and spend **Lucky Coins** for clutch rerolls or bust rescues.

## Controls

| Action | Mouse / Pointer | Keyboard |
| --- | --- | --- |
| Start / Roll / Push | Click **Play** / **Roll** / **Push** | `Space` |
| Select Rolled Die | Click Die 1 or Die 2 | `1` / `2` or `←` / `→` |
| Slot Die into Lane | Click **Vault** / **Ward** / **Raid** | `A` (Vault) · `S` (Ward) · `D` (Raid) |
| Bank Turn Progress | Click **Bank** | `B` or `Enter` |
| Lucky Coin Reroll / Bust Rescue | Click **Lucky Coin** | `C` |
| Accept Bust (when Coin available) | Click **Accept Bust** | `Space` or `Enter` |
| Pause / Resume | Click **Pause** | `P` or `Esc` |
| Restart Match | Click **Restart** | `R` |
| Mute / Unmute Audio | Click **Sound** | `M` |
| Reduced Motion Toggle | Click **Motion** | `V` |
| Fullscreen (Desktop Only) | — | `F11` |

## Architecture & Verification

- **`src/sim/`**: 100% headless deterministic Ritmo ECS simulation (`Clock`, `Ops`, `Random`, `Machine.make`, Zod 4 schemas, `Snapshot.migrations`). Zero PixiJS, audio, or DOM imports.
- **`src/view/`**: WebGPU-first PixiJS v8 procedural tabletop renderer (`createBroughtRenderer`), dedicated `PixiNodeRegistry`, `BitmapText` HUD counters, gesture-unlocked `createProceduralSfx()` + `createBroughtAudioService()`, and `@typeonce/ritmo-browser` input capture.
- **`tests/`**: Fast headless Node Vitest simulation regression tests (`verifyDeterminism`, `assertSnapshotRoundTrip`, `stepFixedTicks`, scripted inputs, and `createNoopAudioService()`).

```sh
pnpm install
pnpm run sync-skills
pnpm run doctor
pnpm run check
pnpm run dev
pnpm run build
```

## Assumptions

The brief requested a `"simple turn based luck/strategy game"`. Every unspecified detail was filled in as follows:

- **View & Template**: 2D (`--template 2d`) stylized top-down Emerald Felt & Burnished Brass parlour tabletop rather than 3D, prioritizing instant legibility of dice faces, action lanes, live bust probability, and responsive `800×600` to `1280×720+` layouts.
- **Mode & Opponent**: Single-player duel against a deterministic AI rival (**The Broker**) with fixed-step pacing (`0.45s` per AI action via `Clock.deadline`) so every opponent decision is transparent and readable without needing pass-and-play or online multiplayer.
- **Match Length & Anti-Stalemate Rule**: First to **45 Gold** banked wins, with permanent **Vault Tier milestones at 15 and 30 Gold** that opponent Raids cannot drain below, ensuring tense 6–10 turn matches with zero endless tug-of-war stalemates.
- **Luck Mitigation**: Both sides receive **2 Lucky Coins** per match (max 1 spent per roll) to reroll both dice or rescue a bust, preventing pure-RNG frustration while rewarding timing.
- **Controls**: Full mouse/pointer click support paired with non-conflicting keyboard shortcuts (`Space`, `1/2`, `A/S/D`, `B`/`Enter`, `C`, `P`/`Esc`, `R`, `M`, `V`, plus desktop-only `F11`).
- **Art & Audio**: 100% original code-generated procedural PixiJS v8 tabletop visuals (cached textures/shapes) and layered `createProceduralSfx()` Web Audio synth cues (gesture-unlocked), keeping GitHub Pages loading instantaneous with zero external binary or licence risk.
- **Accessibility & Comfort**: Static HUD/menu/world text by default (zero pulsing/bouncing text loops), transparent live bust odds (`0% → 3% → 11% → 25% → 44% → 69%`), audio mute toggle (`M`), and reduced-motion toggle (`V`).

## References

References informed gameplay pacing, push-your-luck math, and risk-reward structure only; the title, theme, ruleset, board, art, and audio of **Gilded Stakes** are 100% original.

- **Can't Stop** — <https://en.wikipedia.org/wiki/Can%27t_Stop_(board_game)> — Adapted escalating push-your-luck bust risk and tactical multi-die selection.
- **Farkle** — <https://en.wikipedia.org/wiki/Farkle> — Adapted unbanked turn stash risk-vs-bank tension and full-set sweep bonus ("Crown Sweep").
- **Pig (Dice Game) & Optimal Play** — <https://en.wikipedia.org/wiki/Pig_(dice_game)> and <https://cs.gettysburg.edu/projects/pig/> — Adapted score-state-dependent expected-value risk aversion for the AI's push/bank decision curve.
- **Las Vegas (Board Game)** — <https://en.wikipedia.org/wiki/Las_Vegas_(board_game)> — Adapted compact multi-lane dice commitment and head-to-head pressure.
- **Cult of the Lamb (Knucklebones)** — <https://en.wikipedia.org/wiki/Cult_of_the_Lamb> — Adapted direct opponent disruption (Raid vs. Ward) and same-turn lane combo bonuses.
- **Dicey Dungeons** — <https://diceydungeons.com/> — Adapted slotting rolled dice into distinct action lanes with clean tactile board readability.
- **Slice & Dice** — <https://tann.itch.io/slice-dice> — Adapted transparent probability cues and limited reroll mitigation (Lucky Coins).
