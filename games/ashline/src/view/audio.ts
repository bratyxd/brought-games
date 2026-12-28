import {
  createBroughtAudioService,
  createProceduralSfx,
  sound,
  type AudioBusChannel,
  type BroughtAudioService,
  type ProceduralSfx,
} from 'brought/audio';
import { Random } from 'brought/core';
import type { FeedbackEventPayload, ViewStateSnapshot } from '../sim/index.ts';

interface AudioTrackSpec {
  readonly alias: string;
  readonly src: string;
  readonly channel: AudioBusChannel;
  readonly loop: boolean;
  readonly volume: number;
  readonly singleInstance?: boolean;
}

const AUDIO_TRACKS: readonly AudioTrackSpec[] = [
  { alias: 'bgm-run', src: './audio/bgm-run.mp3', channel: 'music', loop: true, volume: 0.45, singleInstance: true },
  { alias: 'bgm-outpost', src: './audio/bgm-outpost.mp3', channel: 'music', loop: true, volume: 0.42, singleInstance: true },
  { alias: 'amb-engine', src: './audio/amb-engine.mp3', channel: 'ambient', loop: true, volume: 0.42, singleInstance: true },
  { alias: 'sfx-fire-loop', src: './audio/sfx-fire-loop.mp3', channel: 'ambient', loop: true, volume: 0.36, singleInstance: true },
  { alias: 'sfx-whistle', src: './audio/sfx-whistle.mp3', channel: 'sfx', loop: false, volume: 0.72 },
  { alias: 'sfx-steam-vent', src: './audio/sfx-steam-vent.mp3', channel: 'sfx', loop: false, volume: 0.65 },
  { alias: 'sfx-winch', src: './audio/sfx-winch.mp3', channel: 'sfx', loop: false, volume: 0.68 },
  { alias: 'sfx-cannon', src: './audio/sfx-cannon.mp3', channel: 'sfx', loop: false, volume: 0.72 },
  { alias: 'sfx-impact', src: './audio/sfx-impact.mp3', channel: 'sfx', loop: false, volume: 0.75 },
  { alias: 'sfx-repair-clank', src: './audio/sfx-repair-clank.mp3', channel: 'sfx', loop: false, volume: 0.68 },
  { alias: 'sfx-rail-switch', src: './audio/sfx-rail-switch.mp3', channel: 'sfx', loop: false, volume: 0.66 },
];

export interface AshlineAudioController {
  readonly audioService: BroughtAudioService;
  loadAll(): Promise<void>;
  syncState(view: ViewStateSnapshot): void;
  handleFeedback(event: FeedbackEventPayload): void;
  dispose(): void;
}

export function createAshlineAudio(): AshlineAudioController {
  const audioService = createBroughtAudioService({
    unlockOnKeyDown: true,
    disableAutoPause: false,
    volumes: {
      master: 0.85,
      music: 0.45,
      ambient: 0.42,
      sfx: 0.72,
      ui: 0.62,
    },
  });
  const sfx: ProceduralSfx = createProceduralSfx({ audioService });
  const rng = Random.make(0x91e5a10);

  let loaded = false;
  let unlocked = false;
  let activeMusic: 'bgm-outpost' | 'bgm-run' | null = null;
  let enginePlaying = false;
  let fireLoopPlaying = false;
  let lastView: ViewStateSnapshot | null = null;

  const pitch = (min = 0.94, max = 1.06): number => rng.range(min, max);

  const ensureLoops = (view: ViewStateSnapshot): void => {
    if (!unlocked || !loaded) {
      return;
    }

    const wantMusic: 'bgm-outpost' | 'bgm-run' =
      view.flow === 'Running' || view.flow === 'Paused' ? 'bgm-run' : 'bgm-outpost';
    if (activeMusic !== wantMusic) {
      if (activeMusic !== null) {
        audioService.stop(activeMusic);
      }
      audioService.play(wantMusic, { channel: 'music', loop: true, singleInstance: true });
      activeMusic = wantMusic;
    }

    const wantEngine = view.flow === 'Running';
    if (wantEngine && !enginePlaying) {
      audioService.play('amb-engine', { channel: 'ambient', loop: true, singleInstance: true });
      enginePlaying = true;
    } else if (!wantEngine && enginePlaying) {
      audioService.stop('amb-engine');
      enginePlaying = false;
    }

    if (enginePlaying) {
      const engineSound = sound.find('amb-engine');
      if (engineSound) {
        const throttleSpeeds = [0.78, 0.94, 1.08, 1.24] as const;
        engineSound.speed = throttleSpeeds[view.train.throttle];
      }
    }

    const wantFire = view.flow === 'Running' && view.activeFires > 0;
    if (wantFire && !fireLoopPlaying) {
      audioService.play('sfx-fire-loop', { channel: 'ambient', loop: true, singleInstance: true });
      fireLoopPlaying = true;
    } else if (!wantFire && fireLoopPlaying) {
      audioService.stop('sfx-fire-loop');
      fireLoopPlaying = false;
    }
  };

  const onUserGesture = (): void => {
    if (unlocked) {
      return;
    }
    unlocked = true;
    void sfx.unlock();
    if (lastView) {
      ensureLoops(lastView);
    }
    window.removeEventListener('pointerdown', onUserGesture);
    window.removeEventListener('keydown', onUserGesture);
  };

  window.addEventListener('pointerdown', onUserGesture, { passive: true });
  window.addEventListener('keydown', onUserGesture, { passive: true });

  return {
    audioService,

    async loadAll(): Promise<void> {
      await Promise.allSettled(
        AUDIO_TRACKS.map((track) =>
          audioService.load(track.alias, track.src, {
            channel: track.channel,
            loop: track.loop,
            volume: track.volume,
            singleInstance: track.singleInstance,
          }),
        ),
      );
      loaded = true;
      if (unlocked && lastView) {
        ensureLoops(lastView);
      }
    },

    syncState(view: ViewStateSnapshot): void {
      lastView = view;
      if (audioService.isMuted('master') !== view.settings.muted) {
        audioService.setMuted('master', view.settings.muted);
      }
      ensureLoops(view);
    },

    handleFeedback(event: FeedbackEventPayload): void {
      if (!unlocked) {
        return;
      }

      switch (event.kind) {
        case 'whistle':
          audioService.play('sfx-whistle', { channel: 'sfx', speed: pitch(0.97, 1.03) });
          break;
        case 'rail_switch':
          audioService.play('sfx-rail-switch', { channel: 'sfx', speed: pitch(0.95, 1.05) });
          break;
        case 'coal_feed':
          sfx.playTone({ freq: 145, endFreq: 75, duration: 0.14, type: 'triangle', gain: 0.24, channel: 'sfx' });
          break;
        case 'steam_vent':
          audioService.play('sfx-steam-vent', { channel: 'sfx', speed: pitch(0.94, 1.06), volume: 0.72 });
          break;
        case 'cannon_fire':
          audioService.play('sfx-cannon', { channel: 'sfx', speed: pitch(0.94, 1.06) });
          break;
        case 'harpoon_fire':
          audioService.play('sfx-winch', { channel: 'sfx', speed: pitch(0.96, 1.05) });
          break;
        case 'harpoon_snag':
          sfx.playTone({ freq: 520, endFreq: 780, duration: 0.16, type: 'triangle', gain: 0.22, channel: 'sfx' });
          break;
        case 'raider_hit':
          audioService.play('sfx-impact', { channel: 'sfx', volume: 0.62, speed: pitch(0.96, 1.06) });
          break;
        case 'raider_destroyed':
          audioService.play('sfx-impact', { channel: 'sfx', volume: 0.92, speed: pitch(0.86, 0.96) });
          sfx.playTone({ freq: 440, endFreq: 660, duration: 0.18, type: 'triangle', gain: 0.16, channel: 'sfx' });
          break;
        case 'hull_impact':
          audioService.play('sfx-impact', {
            channel: 'sfx',
            volume: event.major ? 0.95 : 0.72,
            speed: pitch(0.86, 0.95),
          });
          break;
        case 'fire_extinguished':
          audioService.play('sfx-steam-vent', { channel: 'sfx', volume: 0.55, speed: pitch(1.02, 1.12) });
          break;
        case 'breach_patched':
          audioService.play('sfx-repair-clank', { channel: 'sfx', speed: pitch(0.95, 1.06) });
          break;
        case 'crew_downed':
          sfx.playTone({ freq: 240, endFreq: 130, duration: 0.26, type: 'sawtooth', gain: 0.18, channel: 'sfx' });
          break;
        case 'crew_revived':
          sfx.playTone({ freq: 392, endFreq: 587, duration: 0.22, type: 'triangle', gain: 0.2, channel: 'sfx' });
          break;
        case 'rally_ping': {
          const roleFreq = event.botSlot === 1 ? 330 : event.botSlot === 2 ? 440 : 587;
          const wave = event.botSlot === 1 ? 'triangle' : event.botSlot === 2 ? 'square' : 'sine';
          sfx.playTone({ freq: roleFreq, endFreq: roleFreq * 1.18, duration: 0.1, type: wave, gain: 0.16, channel: 'ui' });
          break;
        }
        case 'overheat_warn':
          sfx.playTone({ freq: 680, endFreq: 520, duration: 0.12, type: 'square', gain: 0.15, channel: 'sfx' });
          break;
        case 'leg_complete':
          audioService.play('sfx-whistle', { channel: 'sfx', speed: 1.02 });
          sfx.playTone({ freq: 440, endFreq: 660, duration: 0.3, type: 'triangle', gain: 0.22, channel: 'sfx' });
          break;
        case 'train_wrecked':
          audioService.play('sfx-impact', { channel: 'sfx', volume: 1, speed: 0.78 });
          sfx.playTone({ freq: 180, endFreq: 62, duration: 0.45, type: 'sawtooth', gain: 0.24, channel: 'sfx' });
          break;
        case 'upgrade_bought':
          sfx.playTone({ freq: 440, endFreq: 660, duration: 0.16, type: 'triangle', gain: 0.2, channel: 'ui' });
          break;
        case 'ui_click':
          sfx.playTone({ freq: 540, endFreq: 480, duration: 0.045, type: 'triangle', gain: 0.12, channel: 'ui' });
          break;
        case 'fire_ignited':
        case 'autosave_ready':
          break;
      }
    },

    dispose(): void {
      window.removeEventListener('pointerdown', onUserGesture);
      window.removeEventListener('keydown', onUserGesture);
      sfx.dispose();
      audioService.dispose();
    },
  };
}
