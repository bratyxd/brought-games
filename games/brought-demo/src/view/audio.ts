import { createProceduralSfx, type ProceduralSfx } from 'brought/audio';
import type { GameSfxPayload } from '../sim/index.ts';

export type PrismSfxPayload = GameSfxPayload;

export interface PrismAudioHandle {
  unlock(): void;
  playEvent(event: PrismSfxPayload): void;
  dispose(): void;
}

export function createPrismAudio(): PrismAudioHandle {
  const sfx: ProceduralSfx = createProceduralSfx();
  let unlocked = false;
  let disposed = false;

  const tryUnlock = (): void => {
    if (disposed || unlocked) {
      return;
    }
    void sfx.unlock().then((ok) => {
      if (ok) {
        unlocked = true;
      }
    });
  };

  const onGesture = (): void => {
    tryUnlock();
    if (unlocked && typeof window !== 'undefined') {
      window.removeEventListener('pointerdown', onGesture);
      window.removeEventListener('keydown', onGesture);
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('pointerdown', onGesture, { passive: true });
    window.addEventListener('keydown', onGesture, { passive: true });
  }

  const playEvent = (event: PrismSfxPayload): void => {
    if (disposed || !unlocked) {
      return;
    }
    switch (event.kind) {
      case 'shoot': {
        sfx.playTone({
          freq: 760,
          endFreq: 440,
          duration: 0.048,
          type: 'triangle',
          gain: 0.055,
          pan: event.pan * 0.6,
        });
        break;
      }
      case 'pulse': {
        sfx.playTone({
          freq: 250,
          endFreq: 78,
          duration: 0.24,
          type: 'sawtooth',
          gain: 0.14,
        });
        sfx.playTone({
          freq: 520 + Math.min(event.hits, 5) * 45,
          endFreq: 860,
          duration: 0.18,
          type: 'sine',
          gain: 0.08,
        });
        break;
      }
      case 'enemyHit': {
        sfx.playTone({
          freq: 360,
          endFreq: 210,
          duration: 0.045,
          type: 'square',
          gain: 0.045,
          pan: event.pan * 0.7,
        });
        break;
      }
      case 'enemyDestroyed': {
        const startFreq = event.variant === 'striker' ? 280 : 220;
        sfx.playTone({
          freq: startFreq,
          endFreq: 64,
          duration: 0.16,
          type: 'sawtooth',
          gain: 0.11,
          pan: event.pan * 0.75,
        });
        break;
      }
      case 'shardPickup': {
        const base = 520 + Math.min(event.combo, 10) * 52;
        sfx.playTone({
          freq: base,
          endFreq: base * 1.38,
          duration: 0.11,
          type: 'sine',
          gain: 0.095,
          pan: event.pan * 0.65,
        });
        break;
      }
      case 'playerHit': {
        sfx.playTone({
          freq: 170,
          endFreq: 52,
          duration: 0.24,
          type: 'sawtooth',
          gain: 0.16,
        });
        break;
      }
      case 'waveUp': {
        sfx.playTone({
          freq: 440,
          endFreq: 660,
          duration: 0.14,
          type: 'triangle',
          gain: 0.11,
        });
        sfx.playTone({
          freq: 660,
          endFreq: 990,
          duration: 0.22,
          type: 'sine',
          gain: 0.09,
        });
        break;
      }
      case 'gameOver': {
        sfx.playTone({
          freq: 240,
          endFreq: 74,
          duration: 0.42,
          type: 'sawtooth',
          gain: 0.14,
        });
        break;
      }
      case 'uiClick': {
        sfx.playTone({
          freq: 680,
          endFreq: 920,
          duration: 0.036,
          type: 'triangle',
          gain: 0.07,
        });
        break;
      }
    }
  };

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointerdown', onGesture);
      window.removeEventListener('keydown', onGesture);
    }
    sfx.dispose();
  };

  return {
    unlock: tryUnlock,
    playEvent,
    dispose,
  };
}
