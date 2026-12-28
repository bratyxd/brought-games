import { Random } from 'brought/core';
import {
  createBroughtAudioService,
  createProceduralSfx,
  sound,
  type BroughtAudioService,
  type ProceduralSfx,
} from 'brought/audio';
import type { ZoneId } from '../data/schemas.ts';
import type { FeedbackPayload } from '../sim/index.ts';

const VILLAGE_MUSIC_ALIAS = 'emberkeep_village_theme';
const BATTLE_MUSIC_ALIAS = 'emberkeep_battle_theme';
const VILLAGE_MUSIC_URL = './audio/village-theme.mp3';
const BATTLE_MUSIC_URL = './audio/battle-theme.mp3';

export interface EmberkeepAudioController {
  readonly service: BroughtAudioService;
  readonly isMuted: () => boolean;
  preload(): Promise<void>;
  unlockAndStartMusic(zoneId: ZoneId): void;
  syncZoneMusic(zoneId: ZoneId): void;
  toggleMute(): boolean;
  handleFeedback(events: ReadonlyArray<{ readonly value: FeedbackPayload }>): void;
  dispose(): void;
}

function trackForZone(zoneId: ZoneId): string {
  return zoneId === 'crypt' || zoneId === 'sanctum' ? BATTLE_MUSIC_ALIAS : VILLAGE_MUSIC_ALIAS;
}

export function createEmberkeepAudio(): EmberkeepAudioController {
  const service = createBroughtAudioService({
    disableAutoPause: true,
    unlockOnKeyDown: true,
    volumes: {
      master: 0.85,
      music: 0.42,
      sfx: 0.8,
      ui: 0.7,
    },
  });

  const sfx: ProceduralSfx = createProceduralSfx({
    audioContext: () => sound.context?.audioContext,
    audioService: service,
  });

  const pitchRng = Random.make(0x0a0d10);
  let loadedVillage = false;
  let loadedBattle = false;
  let gestureUnlocked = false;
  let currentTrackAlias: string | null = null;
  let lastZoneId: ZoneId = 'village';
  let muted = false;

  const jitter = (base: number, spread = 0.05): number =>
    base * pitchRng.range(1 - spread, 1 + spread);

  const playNoiseBurst = (duration: number, gain: number, centerFreq: number): void => {
    if (muted || !gestureUnlocked) return;
    const ctx = sound.context?.audioContext;
    if (!ctx || ctx.state !== 'running') return;
    try {
      const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * duration));
      const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < sampleCount; i++) {
        data[i] = pitchRng.range(-1, 1);
      }
      const source = ctx.createBufferSource();
      source.buffer = buffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = centerFreq;
      filter.Q.value = 1.6;

      const env = ctx.createGain();
      const masterScale = service.getVolume('master') * service.getVolume('sfx');
      const peak = Math.max(0.001, gain * masterScale);
      const now = ctx.currentTime;
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(peak, now + 0.008);
      env.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      source.connect(filter);
      filter.connect(env);
      env.connect(ctx.destination);
      source.start(now);
      source.stop(now + duration + 0.01);
    } catch {
      // Safely ignore restricted audio context errors
    }
  };

  const ensureTrackPlaying = (zoneId: ZoneId): void => {
    lastZoneId = zoneId;
    if (!gestureUnlocked || muted) return;
    const desired = trackForZone(zoneId);
    const available =
      desired === VILLAGE_MUSIC_ALIAS ? loadedVillage : loadedBattle;
    if (!available) return;
    if (currentTrackAlias === desired) return;

    if (currentTrackAlias !== null) {
      service.stop(currentTrackAlias);
    }
    currentTrackAlias = desired;
    service.play(desired, { channel: 'music', loop: true, volume: 1 });
  };

  const playEventSfx = (ev: FeedbackPayload): void => {
    if (muted || !gestureUnlocked) return;

    switch (ev._tag) {
      case 'sword_swing':
        playNoiseBurst(0.09, 0.14, jitter(1450, 0.06));
        sfx.playTone({
          freq: jitter(360 + ev.bladeTier * 30),
          endFreq: 140,
          duration: 0.085,
          type: 'triangle',
          gain: 0.12,
          channel: 'sfx',
        });
        break;

      case 'attack_hit':
        sfx.playTone({
          freq: jitter(ev.isBoss ? 150 : 210),
          endFreq: 68,
          duration: 0.09,
          type: 'sawtooth',
          gain: ev.isBoss ? 0.24 : 0.18,
          channel: 'sfx',
        });
        playNoiseBurst(0.06, 0.12, 620);
        break;

      case 'shield_block':
        sfx.playTone({
          freq: jitter(320),
          endFreq: 170,
          duration: 0.09,
          type: 'square',
          gain: 0.16,
          channel: 'sfx',
        });
        break;

      case 'shield_parry':
        sfx.playTone({
          freq: 880,
          endFreq: 1320,
          duration: 0.16,
          type: 'triangle',
          gain: 0.24,
          channel: 'sfx',
        });
        sfx.playTone({
          freq: 1320,
          endFreq: 1760,
          duration: 0.22,
          type: 'sine',
          gain: 0.18,
          channel: 'sfx',
        });
        break;

      case 'player_dash':
        playNoiseBurst(0.11, 0.11, 900);
        sfx.playTone({
          freq: jitter(220, 0.04),
          endFreq: 480,
          duration: 0.1,
          type: 'sine',
          gain: 0.09,
          channel: 'sfx',
        });
        break;

      case 'player_damaged':
        sfx.playTone({
          freq: jitter(145, 0.04),
          endFreq: 52,
          duration: 0.16,
          type: 'sawtooth',
          gain: 0.24,
          channel: 'sfx',
        });
        break;

      case 'enemy_defeated':
        sfx.playTone({
          freq: jitter(ev.kind === 'warden' ? 120 : 240),
          endFreq: 60,
          duration: ev.kind === 'warden' ? 0.42 : 0.14,
          type: 'sawtooth',
          gain: ev.kind === 'warden' ? 0.28 : 0.16,
          channel: 'sfx',
        });
        sfx.playTone({
          freq: jitter(698),
          endFreq: 1046,
          duration: 0.14,
          type: 'sine',
          gain: 0.14,
          channel: 'sfx',
        });
        break;

      case 'projectile_fired':
        sfx.playTone({
          freq: jitter(ev.kind === 'shadow_bolt' ? 310 : 410),
          endFreq: ev.kind === 'shadow_bolt' ? 180 : 220,
          duration: 0.08,
          type: ev.kind === 'shadow_bolt' ? 'sawtooth' : 'triangle',
          gain: 0.11,
          channel: 'sfx',
        });
        break;

      case 'chest_opened':
        sfx.playTone({ freq: 587, endFreq: 880, duration: 0.13, type: 'triangle', gain: 0.18, channel: 'sfx' });
        sfx.playTone({ freq: 880, endFreq: 1175, duration: 0.18, type: 'sine', gain: 0.14, channel: 'sfx' });
        break;

      case 'key_obtained':
        sfx.playTone({ freq: 523, endFreq: 659, duration: 0.14, type: 'triangle', gain: 0.2, channel: 'sfx' });
        sfx.playTone({ freq: 784, endFreq: 1046, duration: 0.26, type: 'sine', gain: 0.2, channel: 'sfx' });
        break;

      case 'gate_unlocked':
        sfx.playTone({ freq: 135, endFreq: 82, duration: 0.26, type: 'square', gain: 0.2, channel: 'sfx' });
        sfx.playTone({ freq: 270, endFreq: 392, duration: 0.22, type: 'triangle', gain: 0.14, channel: 'sfx' });
        break;

      case 'potion_used':
        sfx.playTone({ freq: 440, endFreq: 660, duration: 0.15, type: 'sine', gain: 0.16, channel: 'sfx' });
        sfx.playTone({ freq: 660, endFreq: 880, duration: 0.2, type: 'triangle', gain: 0.14, channel: 'sfx' });
        break;

      case 'shrine_rested':
        sfx.playTone({ freq: 392, endFreq: 587, duration: 0.22, type: 'sine', gain: 0.18, channel: 'sfx' });
        sfx.playTone({ freq: 587, endFreq: 784, duration: 0.32, type: 'triangle', gain: 0.16, channel: 'sfx' });
        break;

      case 'upgrade_purchased':
        sfx.playTone({ freq: 1046, endFreq: 988, duration: 0.18, type: 'triangle', gain: 0.22, channel: 'sfx' });
        sfx.playTone({ freq: 1568, endFreq: 1318, duration: 0.22, type: 'sine', gain: 0.16, channel: 'sfx' });
        break;

      case 'level_up':
        sfx.playTone({ freq: 440, endFreq: 659, duration: 0.16, type: 'triangle', gain: 0.2, channel: 'sfx' });
        sfx.playTone({ freq: 659, endFreq: 880, duration: 0.28, type: 'sine', gain: 0.2, channel: 'sfx' });
        break;

      case 'boss_phase2':
        sfx.playTone({ freq: 110, endFreq: 55, duration: 0.48, type: 'sawtooth', gain: 0.28, channel: 'sfx' });
        break;

      case 'victory':
        sfx.playTone({ freq: 523, endFreq: 784, duration: 0.25, type: 'triangle', gain: 0.22, channel: 'sfx' });
        sfx.playTone({ freq: 784, endFreq: 1046, duration: 0.45, type: 'sine', gain: 0.22, channel: 'sfx' });
        break;

      case 'defeat':
        sfx.playTone({ freq: 294, endFreq: 196, duration: 0.45, type: 'triangle', gain: 0.22, channel: 'sfx' });
        break;

      case 'ui_click':
        sfx.playTone({ freq: 540, endFreq: 420, duration: 0.045, type: 'triangle', gain: 0.11, channel: 'ui' });
        break;

      case 'ui_denied':
        sfx.playTone({ freq: 185, endFreq: 135, duration: 0.09, type: 'square', gain: 0.11, channel: 'ui' });
        break;

      case 'zone_changed':
        ensureTrackPlaying(ev.to);
        break;

      case 'setting_toggled':
        break;
    }
  };

  return {
    service,
    isMuted: () => muted,
    async preload(): Promise<void> {
      try {
        await service.load(VILLAGE_MUSIC_ALIAS, VILLAGE_MUSIC_URL, {
          channel: 'music',
          loop: true,
          streaming: false,
        });
        loadedVillage = true;
      } catch {
        loadedVillage = false;
      }
      try {
        await service.load(BATTLE_MUSIC_ALIAS, BATTLE_MUSIC_URL, {
          channel: 'music',
          loop: true,
          streaming: false,
        });
        loadedBattle = true;
      } catch {
        loadedBattle = false;
      }
    },
    unlockAndStartMusic(zoneId: ZoneId): void {
      if (!gestureUnlocked) {
        gestureUnlocked = true;
        void sfx.unlock();
      }
      ensureTrackPlaying(zoneId);
    },
    syncZoneMusic(zoneId: ZoneId): void {
      ensureTrackPlaying(zoneId);
    },
    toggleMute(): boolean {
      muted = !muted;
      service.setMuted('master', muted);
      if (!muted && gestureUnlocked && currentTrackAlias === null) {
        ensureTrackPlaying(lastZoneId);
      }
      return muted;
    },
    handleFeedback(events): void {
      for (const record of events) {
        playEventSfx(record.value);
      }
    },
    dispose(): void {
      if (currentTrackAlias !== null) {
        service.stop(currentTrackAlias);
        currentTrackAlias = null;
      }
      sfx.dispose();
      service.dispose();
    },
  };
}
