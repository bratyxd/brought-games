import {
  createBroughtAudioService,
  createMusicController,
  createProceduralSfx,
  type BroughtAudioService,
  type MusicController,
  type ProceduralSfx,
} from 'brought/audio';
import type { AudioService } from 'brought/core';
import {
  GAME_TUNING,
  type SfxCue,
  type ViewStateSnapshot,
} from '../sim/index.ts';

export interface GameAudioBundle {
  readonly service: AudioService;
  readonly rawService: BroughtAudioService;
  readonly music: MusicController;
  readonly procedural: ProceduralSfx;
  preloadMusic(): Promise<void>;
  update(dtSeconds: number, snapshot: ViewStateSnapshot): void;
  setMasterVolume(volume: number): void;
  setMuted(muted: boolean): void;
  dispose(): void;
}

const BGM_CITADEL_ALIAS = 'bgm-citadel';
const BGM_BOSS_ALIAS = 'bgm-boss';

const ALL_SFX_CUES: ReadonlySet<string> = new Set<SfxCue>([
  'slash_1',
  'slash_2',
  'slash_3',
  'charged_cleave',
  'blade_throw',
  'blade_plant',
  'blade_recall',
  'rift_rupture',
  'warp_strike',
  'dash',
  'chrono_break',
  'hit_enemy',
  'hit_shield',
  'poise_break',
  'rift_execute',
  'hero_hit',
  'hero_death',
  'enemy_death',
  'shard_pickup',
  'level_up',
  'flask_drink',
  'shrine_open',
  'shrine_pick',
  'gate_open',
  'boss_phase2',
  'boss_defeat',
  'ui_click',
  'ui_hover',
]);

function isSfxCue(alias: string): alias is SfxCue {
  return ALL_SFX_CUES.has(alias);
}

/**
 * View-only audio bundle backed by `@pixi/sound` (`createBroughtAudioService` +
 * `createMusicController`) for verified CC0 BGM crossfades (`./audio/bgm-citadel.mp3`
 * <-> `./audio/bgm-boss.mp3`) and expressive `createProceduralSfx()` recipes for all
 * 28 `SfxCue`s with pitch jitter.
 */
export function createGameAudio(): GameAudioBundle {
  const base = createBroughtAudioService({
    unlockOnKeyDown: true,
    volumes: {
      master: 0.8,
      music: 0.48,
      sfx: 0.85,
      ui: 0.72,
    },
  });
  const music = createMusicController(base, {
    channel: 'music',
    defaultCrossfadeSeconds: 1.2,
    defaultDuckAttackSeconds: 0.18,
    defaultUnduckReleaseSeconds: 0.32,
  });
  const procedural = createProceduralSfx({
    audioService: base,
  });

  const jitterHalfRange = GAME_TUNING.juice.audioPitchJitter;
  let shardPitchStreak = 0;
  let shardStreakResetTimer = 0;

  const jitter = (): number => 1 + (Math.random() * 2 - 1) * jitterHalfRange;

  const playProceduralCue = (cue: SfxCue, intensity = 1): void => {
    if (!base.isUnlocked()) return;
    const vol = Math.max(0.15, Math.min(1.25, intensity));
    const p = jitter();

    switch (cue) {
      case 'slash_1':
        procedural.playSequence([
          {
            kind: 'noise',
            color: 'white',
            duration: 0.11,
            gain: 0.16 * vol,
            filter: { type: 'bandpass', frequency: 1700 * p, endFrequency: 650 * p, q: 1.8 },
          },
          {
            kind: 'tone',
            type: 'triangle',
            freq: 360 * p,
            endFreq: 165 * p,
            duration: 0.09,
            gain: 0.11 * vol,
          },
        ]);
        break;

      case 'slash_2':
        procedural.playSequence([
          {
            kind: 'noise',
            color: 'white',
            duration: 0.12,
            gain: 0.17 * vol,
            filter: { type: 'bandpass', frequency: 2100 * p, endFrequency: 780 * p, q: 1.9 },
          },
          {
            kind: 'tone',
            type: 'triangle',
            freq: 430 * p,
            endFreq: 190 * p,
            duration: 0.1,
            gain: 0.12 * vol,
          },
        ]);
        break;

      case 'slash_3':
        procedural.playSequence([
          {
            kind: 'noise',
            color: 'pink',
            duration: 0.18,
            gain: 0.22 * vol,
            filter: { type: 'bandpass', frequency: 2400 * p, endFrequency: 420 * p, q: 1.4 },
          },
          {
            kind: 'tone',
            type: 'sawtooth',
            freq: 520 * p,
            endFreq: 130 * p,
            duration: 0.16,
            gain: 0.14 * vol,
            filter: { type: 'lowpass', frequency: 1800 },
          },
        ]);
        break;

      case 'charged_cleave':
        procedural.playSequence([
          {
            kind: 'noise',
            color: 'pink',
            duration: 0.26,
            gain: 0.24 * vol,
            filter: { type: 'bandpass', frequency: 2800 * p, endFrequency: 320 * p, q: 1.2 },
          },
          {
            kind: 'tone',
            type: 'sawtooth',
            freq: 620 * p,
            endFreq: 110 * p,
            duration: 0.24,
            gain: 0.17 * vol,
            filter: { type: 'lowpass', frequency: 2200 },
          },
          {
            kind: 'tone',
            type: 'sine',
            freq: 880 * p,
            endFreq: 440 * p,
            duration: 0.22,
            gain: 0.12 * vol,
          },
        ]);
        break;

      case 'blade_throw':
        procedural.playSequence([
          {
            kind: 'tone',
            type: 'sine',
            freq: 540 * p,
            endFreq: 1180 * p,
            duration: 0.16,
            gain: 0.15 * vol,
          },
          {
            kind: 'noise',
            color: 'white',
            duration: 0.14,
            gain: 0.13 * vol,
            filter: { type: 'highpass', frequency: 2400 * p },
          },
        ]);
        break;

      case 'blade_plant':
        procedural.playSequence([
          {
            kind: 'tone',
            type: 'triangle',
            freq: 220 * p,
            endFreq: 68 * p,
            duration: 0.18,
            gain: 0.2 * vol,
          },
          {
            kind: 'tone',
            type: 'sine',
            freq: 980 * p,
            endFreq: 660 * p,
            duration: 0.26,
            gain: 0.14 * vol,
          },
        ]);
        break;

      case 'blade_recall':
        procedural.playSequence([
          {
            kind: 'tone',
            type: 'sine',
            freq: 420 * p,
            endFreq: 1320 * p,
            duration: 0.2,
            gain: 0.16 * vol,
          },
          {
            kind: 'tone',
            type: 'triangle',
            freq: 640 * p,
            endFreq: 1580 * p,
            duration: 0.16,
            delay: 0.04,
            gain: 0.12 * vol,
          },
        ]);
        break;

      case 'rift_rupture':
        procedural.playSequence([
          {
            kind: 'tone',
            type: 'sawtooth',
            freq: 840 * p,
            endFreq: 180 * p,
            duration: 0.22,
            gain: 0.18 * vol,
            filter: { type: 'bandpass', frequency: 1400, q: 2.0 },
          },
          {
            kind: 'tone',
            type: 'sine',
            freq: 1240 * p,
            endFreq: 1860 * p,
            duration: 0.14,
            delay: 0.02,
            gain: 0.15 * vol,
          },
          {
            kind: 'noise',
            color: 'white',
            duration: 0.16,
            gain: 0.16 * vol,
            filter: { type: 'highpass', frequency: 1800 },
          },
        ]);
        break;

      case 'warp_strike':
        procedural.playSequence([
          {
            kind: 'tone',
            type: 'sine',
            freq: 150 * p,
            endFreq: 48 * p,
            duration: 0.24,
            gain: 0.26 * vol,
          },
          {
            kind: 'tone',
            type: 'triangle',
            freq: 1120 * p,
            endFreq: 320 * p,
            duration: 0.2,
            gain: 0.16 * vol,
          },
          {
            kind: 'noise',
            color: 'pink',
            duration: 0.18,
            gain: 0.18 * vol,
            filter: { type: 'lowpass', frequency: 1900, endFrequency: 350 },
          },
        ]);
        break;

      case 'dash':
        procedural.playSequence([
          {
            kind: 'noise',
            color: 'pink',
            duration: 0.13,
            gain: 0.16 * vol,
            filter: { type: 'bandpass', frequency: 1450 * p, endFrequency: 480 * p, q: 1.5 },
          },
          {
            kind: 'tone',
            type: 'sine',
            freq: 320 * p,
            endFreq: 560 * p,
            duration: 0.09,
            gain: 0.08 * vol,
          },
        ]);
        break;

      case 'chrono_break':
        // Resonant silver-cyan time-warp gong chord
        procedural.playSequence([
          {
            kind: 'tone',
            type: 'sine',
            freq: 523.25 * p,
            endFreq: 392.0 * p,
            duration: 0.55,
            gain: 0.2 * vol,
          },
          {
            kind: 'tone',
            type: 'triangle',
            freq: 783.99 * p,
            endFreq: 587.33 * p,
            duration: 0.48,
            delay: 0.03,
            gain: 0.14 * vol,
          },
          {
            kind: 'tone',
            type: 'sine',
            freq: 1567.98 * p,
            endFreq: 1174.66 * p,
            duration: 0.42,
            delay: 0.05,
            gain: 0.1 * vol,
          },
        ]);
        break;

      case 'hit_enemy':
        procedural.playSequence([
          {
            kind: 'noise',
            color: 'brown',
            duration: 0.09,
            gain: 0.22 * vol,
            filter: { type: 'lowpass', frequency: 1200 * p },
          },
          {
            kind: 'tone',
            type: 'triangle',
            freq: 210 * p,
            endFreq: 75 * p,
            duration: 0.09,
            gain: 0.16 * vol,
          },
        ]);
        break;

      case 'hit_shield':
        // Metallic clang deflect
        procedural.playSequence([
          {
            kind: 'tone',
            type: 'square',
            freq: 760 * p,
            endFreq: 690 * p,
            duration: 0.14,
            gain: 0.13 * vol,
            filter: { type: 'bandpass', frequency: 1650 * p, q: 4.5 },
          },
          {
            kind: 'tone',
            type: 'triangle',
            freq: 1180 * p,
            endFreq: 1020 * p,
            duration: 0.16,
            gain: 0.11 * vol,
          },
        ]);
        break;

      case 'poise_break':
        // Shattering amber glass + deep boom
        procedural.playSequence([
          {
            kind: 'tone',
            type: 'sine',
            freq: 180 * p,
            endFreq: 52 * p,
            duration: 0.28,
            gain: 0.26 * vol,
          },
          {
            kind: 'tone',
            type: 'triangle',
            freq: 1480 * p,
            endFreq: 920 * p,
            duration: 0.24,
            gain: 0.16 * vol,
          },
          {
            kind: 'noise',
            color: 'white',
            duration: 0.2,
            gain: 0.18 * vol,
            filter: { type: 'highpass', frequency: 2600 },
          },
        ]);
        break;

      case 'rift_execute':
        procedural.playSequence([
          {
            kind: 'tone',
            type: 'sawtooth',
            freq: 190 * p,
            endFreq: 46 * p,
            duration: 0.34,
            gain: 0.26 * vol,
            filter: { type: 'lowpass', frequency: 900 },
          },
          {
            kind: 'tone',
            type: 'sine',
            freq: 880 * p,
            endFreq: 1760 * p,
            duration: 0.28,
            delay: 0.03,
            gain: 0.16 * vol,
          },
          {
            kind: 'noise',
            color: 'pink',
            duration: 0.26,
            gain: 0.2 * vol,
            filter: { type: 'bandpass', frequency: 1800, q: 1.5 },
          },
        ]);
        break;

      case 'hero_hit':
        procedural.playSequence([
          {
            kind: 'tone',
            type: 'sawtooth',
            freq: 165 * p,
            endFreq: 58 * p,
            duration: 0.18,
            gain: 0.24 * vol,
            filter: { type: 'lowpass', frequency: 620 },
          },
          {
            kind: 'noise',
            color: 'brown',
            duration: 0.14,
            gain: 0.22 * vol,
          },
        ]);
        break;

      case 'hero_death':
        procedural.playSequence([
          { kind: 'tone', type: 'sawtooth', freq: 220, endFreq: 55, duration: 0.55, gain: 0.22 * vol, filter: { type: 'lowpass', frequency: 680 } },
          { kind: 'tone', type: 'triangle', freq: 164.8, endFreq: 73.4, duration: 0.65, delay: 0.12, gain: 0.16 * vol },
        ]);
        break;

      case 'enemy_death':
        procedural.playSequence([
          {
            kind: 'noise',
            color: 'pink',
            duration: 0.24,
            gain: 0.16 * vol,
            filter: { type: 'lowpass', frequency: 1600 * p, endFrequency: 240 },
          },
          {
            kind: 'tone',
            type: 'triangle',
            freq: 290 * p,
            endFreq: 90 * p,
            duration: 0.22,
            gain: 0.14 * vol,
          },
        ]);
        break;

      case 'shard_pickup': {
        const rise = 1 + Math.min(8, shardPitchStreak) * 0.06;
        shardPitchStreak = Math.min(8, shardPitchStreak + 1);
        shardStreakResetTimer = 0.75;
        procedural.playSequence([
          {
            kind: 'tone',
            type: 'sine',
            freq: 660 * rise * p,
            endFreq: 990 * rise * p,
            duration: 0.12,
            gain: 0.13 * vol,
          },
        ]);
        break;
      }

      case 'level_up':
        procedural.playSequence([
          { kind: 'tone', type: 'triangle', freq: 440, duration: 0.16, gain: 0.16 * vol },
          { kind: 'tone', type: 'triangle', freq: 554.37, duration: 0.16, delay: 0.09, gain: 0.16 * vol },
          { kind: 'tone', type: 'triangle', freq: 659.25, duration: 0.2, delay: 0.18, gain: 0.17 * vol },
          { kind: 'tone', type: 'sine', freq: 880, duration: 0.42, delay: 0.27, gain: 0.19 * vol },
        ]);
        break;

      case 'flask_drink':
        procedural.playSequence([
          { kind: 'tone', type: 'sine', freq: 420 * p, endFreq: 760 * p, duration: 0.18, gain: 0.15 * vol },
          { kind: 'tone', type: 'sine', freq: 630 * p, endFreq: 1050 * p, duration: 0.22, delay: 0.08, gain: 0.14 * vol },
        ]);
        break;

      case 'shrine_open':
        procedural.playSequence([
          { kind: 'tone', type: 'sine', freq: 392, duration: 0.3, gain: 0.16 * vol },
          { kind: 'tone', type: 'sine', freq: 587.33, duration: 0.36, delay: 0.08, gain: 0.15 * vol },
          { kind: 'tone', type: 'triangle', freq: 783.99, duration: 0.45, delay: 0.16, gain: 0.13 * vol },
        ]);
        break;

      case 'shrine_pick':
        procedural.playSequence([
          { kind: 'tone', type: 'triangle', freq: 523.25, duration: 0.18, gain: 0.16 * vol },
          { kind: 'tone', type: 'sine', freq: 659.25, duration: 0.2, delay: 0.08, gain: 0.16 * vol },
          { kind: 'tone', type: 'sine', freq: 1046.5, duration: 0.38, delay: 0.16, gain: 0.18 * vol },
        ]);
        break;

      case 'gate_open':
        procedural.playSequence([
          { kind: 'tone', type: 'sawtooth', freq: 120, endFreq: 190, duration: 0.42, gain: 0.15 * vol, filter: { type: 'lowpass', frequency: 520 } },
          { kind: 'tone', type: 'sine', freq: 480, endFreq: 720, duration: 0.38, delay: 0.08, gain: 0.14 * vol },
        ]);
        break;

      case 'boss_phase2':
        procedural.playSequence([
          { kind: 'tone', type: 'sawtooth', freq: 146.8, endFreq: 73.4, duration: 0.65, gain: 0.24 * vol, filter: { type: 'lowpass', frequency: 740 } },
          { kind: 'tone', type: 'sawtooth', freq: 220, endFreq: 110, duration: 0.6, delay: 0.05, gain: 0.18 * vol, filter: { type: 'bandpass', frequency: 600, q: 2 } },
          { kind: 'noise', color: 'brown', duration: 0.5, gain: 0.22 * vol },
        ]);
        break;

      case 'boss_defeat':
        procedural.playSequence([
          { kind: 'tone', type: 'sine', freq: 140, endFreq: 42, duration: 0.55, gain: 0.26 * vol },
          { kind: 'tone', type: 'triangle', freq: 392, duration: 0.24, delay: 0.12, gain: 0.16 * vol },
          { kind: 'tone', type: 'triangle', freq: 493.88, duration: 0.24, delay: 0.24, gain: 0.16 * vol },
          { kind: 'tone', type: 'triangle', freq: 587.33, duration: 0.28, delay: 0.36, gain: 0.18 * vol },
          { kind: 'tone', type: 'sine', freq: 783.99, duration: 0.68, delay: 0.48, gain: 0.22 * vol },
        ]);
        break;

      case 'ui_click':
        procedural.playPreset('click', { channel: 'ui', gain: 0.2 * vol, pitch: p });
        break;

      case 'ui_hover':
        procedural.playPreset('hover', { channel: 'ui', gain: 0.1 * vol, pitch: p });
        break;
    }
  };

  let bgmLoaded = false;
  let desiredTrack: string = BGM_CITADEL_ALIAS;
  let musicStarted = false;
  let ducked = false;

  const tryStartOrCrossfadeMusic = (): void => {
    if (!bgmLoaded || !base.isUnlocked()) return;
    if (!musicStarted) {
      musicStarted = music.play(desiredTrack, { loop: true, volume: 0.72, crossfadeSeconds: 0.8 });
    } else if (music.currentTrack !== desiredTrack) {
      music.crossfadeTo(desiredTrack, 1.2, { loop: true, volume: desiredTrack === BGM_BOSS_ALIAS ? 0.78 : 0.72 });
    }
  };

  const unsubUnlock = base.onUnlockChange((unlocked) => {
    if (unlocked) {
      void procedural.unlock();
      tryStartOrCrossfadeMusic();
    }
  });

  const service: AudioService = {
    ...base,
    play(alias, options) {
      if (isSfxCue(alias)) {
        playProceduralCue(alias, options?.volume ?? 1);
        return null;
      }
      return base.play(alias, options);
    },
  };

  return {
    service,
    rawService: base,
    music,
    procedural,
    async preloadMusic(): Promise<void> {
      try {
        await Promise.all([
          base.load(BGM_CITADEL_ALIAS, './audio/bgm-citadel.mp3', {
            channel: 'music',
            loop: true,
            streaming: true,
            volume: 0.72,
          }),
          base.load(BGM_BOSS_ALIAS, './audio/bgm-boss.mp3', {
            channel: 'music',
            loop: true,
            streaming: true,
            volume: 0.78,
          }),
        ]);
        bgmLoaded = true;
        tryStartOrCrossfadeMusic();
      } catch {
        // Non-fatal if browser blocks streaming decode before interaction
      }
    },
    update(dtSeconds, snapshot): void {
      if (shardStreakResetTimer > 0) {
        shardStreakResetTimer = Math.max(0, shardStreakResetTimer - dtSeconds);
        if (shardStreakResetTimer === 0) {
          shardPitchStreak = 0;
        }
      }

      const nextTrack =
        snapshot.boss.active && snapshot.flow === 'Playing'
          ? BGM_BOSS_ALIAS
          : BGM_CITADEL_ALIAS;
      if (nextTrack !== desiredTrack) {
        desiredTrack = nextTrack;
      }
      tryStartOrCrossfadeMusic();

      const shouldDuck = snapshot.flow === 'Paused' || snapshot.flow === 'ShrineChoice';
      if (shouldDuck && !ducked) {
        ducked = true;
        music.duck(0.32, 0.2, 'modal');
      } else if (!shouldDuck && ducked) {
        ducked = false;
        music.unduck(0.3, 'modal');
      }

      music.update(dtSeconds);
    },
    setMasterVolume(volume: number): void {
      base.setVolume('master', volume);
    },
    setMuted(muted: boolean): void {
      base.setMuted('master', muted);
    },
    dispose(): void {
      unsubUnlock();
      music.dispose();
      procedural.dispose();
      base.dispose();
    },
  };
}
