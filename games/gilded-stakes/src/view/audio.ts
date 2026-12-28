import { Random } from '@typeonce/ritmo';
import {
  createBroughtAudioService,
  createProceduralSfx,
  type ProceduralToneOptions,
} from 'brought/audio';
import type { SfxEventPayload, TuningData } from '../sim/index.ts';

interface ScheduledTone {
  delay: number;
  readonly tone: ProceduralToneOptions;
}

export interface AudioController {
  isMuted(): boolean;
  toggleMute(): boolean;
  play(event: SfxEventPayload): void;
  step(dtSeconds: number): void;
  dispose(): void;
}

const VAULT_CHIME_NOTES = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5] as const;

export function createAudioController(tuning: TuningData): AudioController {
  const audioService = createBroughtAudioService({
    disableAutoPause: false,
    unlockOnKeyDown: true,
    volumes: {
      master: 0.85,
      sfx: 0.9,
      ui: 0.7,
    },
  });
  const synth = createProceduralSfx({ audioService });
  const rng = Random.make(0xc0ffee);
  const queue: ScheduledTone[] = [];

  let muted = false;
  let unlocked = false;
  let disposed = false;

  const unlockFromGesture = () => {
    if (disposed || unlocked) return;
    unlocked = true;
    void synth.unlock();
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('pointerdown', unlockFromGesture, { passive: true });
    window.addEventListener('keydown', unlockFromGesture, { passive: true });
  }

  const jitter = (): number => {
    const spread = tuning.juice.pitchJitter;
    if (spread <= 0) return 1;
    return 1 + rng.range(-spread, spread);
  };

  const schedule = (delay: number, tone: ProceduralToneOptions): void => {
    if (disposed || muted || !unlocked) return;
    if (delay <= 0) {
      synth.playTone(tone);
      return;
    }
    queue.push({ delay, tone });
  };

  return {
    isMuted(): boolean {
      return muted;
    },
    toggleMute(): boolean {
      muted = !muted;
      audioService.setMuted('master', muted);
      if (muted) {
        queue.length = 0;
      }
      return muted;
    },
    play(event: SfxEventPayload): void {
      if (disposed || muted || !unlocked) return;
      const j = jitter();

      switch (event.cue) {
        case 'uiClick':
          schedule(0, {
            freq: 560 * j,
            endFreq: 680 * j,
            duration: 0.036,
            type: 'triangle',
            gain: 0.12,
            channel: 'ui',
          });
          break;

        case 'dieSelect':
          schedule(0, {
            freq: 620 * j,
            endFreq: 760 * j,
            duration: 0.042,
            type: 'triangle',
            gain: 0.14,
            channel: 'ui',
          });
          break;

        case 'diceRoll':
          schedule(0, {
            freq: 260 * j,
            endFreq: 180 * j,
            duration: 0.045,
            type: 'triangle',
            gain: 0.16,
            channel: 'sfx',
          });
          schedule(0.045, {
            freq: 295 * j,
            endFreq: 195 * j,
            duration: 0.045,
            type: 'triangle',
            gain: 0.14,
            channel: 'sfx',
          });
          schedule(0.09, {
            freq: 245 * j,
            endFreq: 165 * j,
            duration: 0.05,
            type: 'triangle',
            gain: 0.15,
            channel: 'sfx',
          });
          break;

        case 'slotVault': {
          const idx = Math.max(0, Math.min(VAULT_CHIME_NOTES.length - 1, (event.combo ?? 1) - 1));
          const base = VAULT_CHIME_NOTES[idx]! * j;
          schedule(0, {
            freq: base,
            endFreq: base * 1.02,
            duration: 0.12,
            type: 'sine',
            gain: 0.18,
            channel: 'sfx',
          });
          schedule(0.025, {
            freq: base * 1.5,
            duration: 0.09,
            type: 'triangle',
            gain: 0.08,
            channel: 'sfx',
          });
          break;
        }

        case 'slotWard':
          schedule(0, {
            freq: 440 * j,
            endFreq: 660 * j,
            duration: 0.11,
            type: 'sine',
            gain: 0.16,
            channel: 'sfx',
          });
          break;

        case 'slotRaid':
          schedule(0, {
            freq: 210 * j,
            endFreq: 115 * j,
            duration: 0.12,
            type: 'sawtooth',
            gain: 0.11,
            channel: 'sfx',
          });
          break;

        case 'coinSpend':
          schedule(0, {
            freq: 987.77 * j,
            duration: 0.085,
            type: 'sine',
            gain: 0.16,
            channel: 'sfx',
          });
          schedule(0.065, {
            freq: 1318.51 * j,
            duration: 0.11,
            type: 'sine',
            gain: 0.17,
            channel: 'sfx',
          });
          break;

        case 'bank':
          schedule(0, { freq: 440 * j, duration: 0.11, type: 'sine', gain: 0.15, channel: 'sfx' });
          schedule(0.035, { freq: 554.37 * j, duration: 0.12, type: 'sine', gain: 0.14, channel: 'sfx' });
          schedule(0.07, { freq: 659.25 * j, duration: 0.16, type: 'triangle', gain: 0.15, channel: 'sfx' });
          break;

        case 'milestoneLock':
          schedule(0, {
            freq: 220 * j,
            endFreq: 330 * j,
            duration: 0.14,
            type: 'triangle',
            gain: 0.18,
            channel: 'sfx',
          });
          schedule(0.065, {
            freq: 880 * j,
            duration: 0.2,
            type: 'sine',
            gain: 0.16,
            channel: 'sfx',
          });
          break;

        case 'raidHit':
          schedule(0, {
            freq: 310 * j,
            endFreq: 140 * j,
            duration: 0.13,
            type: 'triangle',
            gain: 0.19,
            channel: 'sfx',
          });
          schedule(0.05, {
            freq: 720 * j,
            endFreq: 420 * j,
            duration: 0.08,
            type: 'triangle',
            gain: 0.1,
            channel: 'sfx',
          });
          break;

        case 'bust':
          schedule(0, {
            freq: 330 * j,
            endFreq: 196 * j,
            duration: 0.24,
            type: 'triangle',
            gain: 0.18,
            channel: 'sfx',
          });
          break;

        case 'crownSweep':
          schedule(0, { freq: 523.25, duration: 0.11, type: 'sine', gain: 0.16, channel: 'sfx' });
          schedule(0.055, { freq: 659.25, duration: 0.11, type: 'sine', gain: 0.16, channel: 'sfx' });
          schedule(0.11, { freq: 783.99, duration: 0.12, type: 'sine', gain: 0.16, channel: 'sfx' });
          schedule(0.165, { freq: 1046.5, duration: 0.22, type: 'triangle', gain: 0.17, channel: 'sfx' });
          break;

        case 'victory':
          schedule(0, { freq: 523.25, duration: 0.13, type: 'sine', gain: 0.16, channel: 'sfx' });
          schedule(0.07, { freq: 659.25, duration: 0.13, type: 'sine', gain: 0.16, channel: 'sfx' });
          schedule(0.14, { freq: 783.99, duration: 0.15, type: 'sine', gain: 0.17, channel: 'sfx' });
          schedule(0.21, { freq: 1046.5, duration: 0.28, type: 'triangle', gain: 0.18, channel: 'sfx' });
          break;

        case 'defeat':
          schedule(0, { freq: 392.0, duration: 0.15, type: 'triangle', gain: 0.14, channel: 'sfx' });
          schedule(0.09, { freq: 349.23, duration: 0.15, type: 'triangle', gain: 0.14, channel: 'sfx' });
          schedule(0.18, { freq: 293.66, duration: 0.26, type: 'triangle', gain: 0.15, channel: 'sfx' });
          break;
      }
    },
    step(dtSeconds: number): void {
      if (disposed || queue.length === 0 || dtSeconds <= 0) return;
      for (let i = queue.length - 1; i >= 0; i--) {
        const item = queue[i]!;
        item.delay -= dtSeconds;
        if (item.delay <= 0) {
          queue.splice(i, 1);
          if (!muted && unlocked) {
            synth.playTone(item.tone);
          }
        }
      }
    },
    dispose(): void {
      disposed = true;
      queue.length = 0;
      if (typeof window !== 'undefined') {
        window.removeEventListener('pointerdown', unlockFromGesture);
        window.removeEventListener('keydown', unlockFromGesture);
      }
      synth.dispose();
      audioService.dispose();
    },
  };
}
