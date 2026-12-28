import { Random } from 'brought/core';
import {
  BitmapText,
  Container,
  Particle,
  ParticleContainer,
  Rectangle,
} from 'brought/render';
import { DEFAULT_TUNING, type FeedbackPayload } from '../sim/index.ts';
import { PIXEL_BITMAP_FONT, type EmberkeepAtlas } from './assets.ts';

interface PooledParticle {
  readonly particle: Particle;
  active: boolean;
  vx: number;
  vy: number;
  age: number;
  life: number;
  baseScale: number;
}

interface PooledCallout {
  readonly text: BitmapText;
  active: boolean;
  startY: number;
  age: number;
  duration: number;
}

export interface FxViewHandle {
  handleFeedback(
    events: ReadonlyArray<{ readonly value: FeedbackPayload }>,
    callbacks: {
      readonly onParryPulse: (x: number, y: number) => void;
      readonly onZoneCurtain: () => void;
      readonly onTrauma: (amount: number) => void;
    },
  ): void;
  consumeHitStopFrame(): boolean;
  setReducedMotion(enabled: boolean): void;
  update(dtSec: number): void;
  clear(): void;
  dispose(): void;
}

const PARTICLE_POOL_SIZE = 160;
const CALLOUT_POOL_SIZE = 24;

export function createFxView(fxLayer: Container, atlas: EmberkeepAtlas): FxViewHandle {
  const fxRng = Random.make(0xf00dbabe);
  const pixelTex = atlas.frame('particle_pixel');

  const particleContainer = new ParticleContainer<Particle>({
    texture: pixelTex,
    boundsArea: new Rectangle(0, 0, 480, 320),
    dynamicProperties: {
      position: true,
      color: true,
      vertex: true,
    },
  });
  particleContainer.eventMode = 'none';
  particleContainer.visible = false;
  fxLayer.addChild(particleContainer);

  const particlePool: PooledParticle[] = [];
  for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
    const p = new Particle({
      texture: pixelTex,
      x: -100,
      y: -100,
      anchorX: 0.5,
      anchorY: 0.5,
      alpha: 0,
      scaleX: 0.5,
      scaleY: 0.5,
      tint: 0xffffff,
    });
    particleContainer.addParticle(p);
    particlePool.push({
      particle: p,
      active: false,
      vx: 0,
      vy: 0,
      age: 0,
      life: 0.25,
      baseScale: 0.5,
    });
  }

  const calloutLayer = new Container();
  calloutLayer.eventMode = 'none';
  fxLayer.addChild(calloutLayer);

  const calloutPool: PooledCallout[] = [];
  for (let i = 0; i < CALLOUT_POOL_SIZE; i++) {
    const text = new BitmapText({
      text: '',
      style: {
        fontFamily: PIXEL_BITMAP_FONT,
        fontSize: 8,
        fill: 0xffffff,
      },
    });
    text.anchor.set(0.5, 0.5);
    text.visible = false;
    calloutLayer.addChild(text);
    calloutPool.push({
      text,
      active: false,
      startY: 0,
      age: 0,
      duration: DEFAULT_TUNING.juice.calloutDurationSec,
    });
  }

  let particleCursor = 0;
  let calloutCursor = 0;
  let activeParticleCount = 0;
  let hitStopFrames = 0;
  let reducedMotion = false;

  const emitParticles = (
    x: number,
    y: number,
    count: number,
    colors: readonly number[],
    speedMin: number,
    speedMax: number,
    lifeMin: number,
    lifeMax: number,
    riseBias = 0,
  ): void => {
    for (let n = 0; n < count; n++) {
      const slot = particlePool[particleCursor]!;
      particleCursor = (particleCursor + 1) % PARTICLE_POOL_SIZE;
      if (!slot.active) {
        activeParticleCount += 1;
      }
      const angle = fxRng.range(0, Math.PI * 2);
      const spd = fxRng.range(speedMin, speedMax);
      const scale = fxRng.range(0.45, 0.85);
      slot.active = true;
      slot.vx = Math.cos(angle) * spd;
      slot.vy = Math.sin(angle) * spd - riseBias;
      slot.age = 0;
      slot.life = fxRng.range(lifeMin, lifeMax);
      slot.baseScale = scale;

      slot.particle.x = x + fxRng.range(-3, 3);
      slot.particle.y = y + fxRng.range(-3, 3);
      slot.particle.tint = fxRng.pick(colors) ?? 0xffffff;
      slot.particle.alpha = 1;
      slot.particle.scaleX = scale;
      slot.particle.scaleY = scale;
    }
    particleContainer.visible = activeParticleCount > 0;
  };

  const emitCallout = (x: number, y: number, label: string, tint: number): void => {
    const slot = calloutPool[calloutCursor]!;
    calloutCursor = (calloutCursor + 1) % CALLOUT_POOL_SIZE;
    slot.active = true;
    slot.startY = y - 10;
    slot.age = 0;
    slot.duration = DEFAULT_TUNING.juice.calloutDurationSec;
    slot.text.text = label;
    slot.text.tint = tint;
    slot.text.position.set(x, slot.startY);
    slot.text.alpha = 1;
    slot.text.visible = true;
  };

  return {
    handleFeedback(events, callbacks): void {
      const j = DEFAULT_TUNING.juice;
      for (const record of events) {
        const ev = record.value;
        switch (ev._tag) {
          case 'sword_swing':
            emitParticles(
              ev.x + ev.dirX * 12,
              ev.y + ev.dirY * 12,
              4,
              [0xc0cbdc, 0xffffff, 0xfeae34],
              18,
              42,
              0.12,
              0.22,
            );
            break;

          case 'attack_hit':
            emitParticles(
              ev.x,
              ev.y,
              ev.isBoss ? 11 : 8,
              [0xfeae34, 0xf77622, 0xffffff],
              25,
              65,
              0.15,
              0.3,
            );
            emitCallout(ev.x, ev.y, `-${ev.damage}`, 0xfee761);
            if (ev.isBoss) {
              callbacks.onTrauma(j.traumaBossHit * 0.45);
            }
            break;

          case 'shield_block':
            emitParticles(ev.x, ev.y, 6, [0x8b9bb4, 0xc0cbdc, 0xffffff], 22, 55, 0.14, 0.25);
            emitCallout(ev.x, ev.y, 'BLOCK', 0xc0cbdc);
            break;

          case 'shield_parry':
            emitParticles(ev.x, ev.y, 14, [0x2ce8f5, 0x0099db, 0xffffff], 35, 85, 0.18, 0.34);
            emitCallout(ev.x, ev.y, ev.reflected ? 'REFLECT!' : 'PARRY!', 0x2ce8f5);
            callbacks.onParryPulse(ev.x, ev.y);
            callbacks.onTrauma(j.traumaParry);
            if (!reducedMotion) {
              hitStopFrames = Math.max(hitStopFrames, j.hitStopParryFrames);
            }
            break;

          case 'player_dash':
            emitParticles(ev.x, ev.y + 4, 6, [0x8b9bb4, 0xc0cbdc], 10, 30, 0.14, 0.24);
            break;

          case 'player_damaged':
            emitParticles(ev.x, ev.y, 8, [0xe43b44, 0xa22633, 0xfee761], 28, 65, 0.16, 0.3);
            emitCallout(ev.x, ev.y, `-${ev.damage}`, 0xe43b44);
            callbacks.onTrauma(j.traumaPlayerHit);
            break;

          case 'enemy_defeated': {
            const isBoss = ev.kind === 'warden';
            emitParticles(
              ev.x,
              ev.y,
              isBoss ? 24 : 12,
              isBoss ? [0xb55088, 0xfeae34, 0xfee761, 0xffffff] : [0xead4aa, 0xfeae34, 0x8b9bb4],
              30,
              isBoss ? 105 : 70,
              0.22,
              isBoss ? 0.55 : 0.38,
              12,
            );
            emitCallout(ev.x, ev.y, `+${ev.gold}G +${ev.xp}XP`, 0xfee761);
            if (isBoss) {
              callbacks.onTrauma(j.traumaBossDeath);
              if (!reducedMotion) {
                hitStopFrames = Math.max(hitStopFrames, j.hitStopBossKillFrames);
              }
            } else if (ev.kind === 'sentinel') {
              callbacks.onTrauma(j.traumaBossHit);
            }
            break;
          }

          case 'projectile_fired':
            emitParticles(
              ev.x,
              ev.y,
              3,
              ev.kind === 'shadow_bolt' ? [0xb55088, 0x68386c] : [0xead4aa, 0xe4a672],
              14,
              32,
              0.12,
              0.2,
            );
            break;

          case 'chest_opened':
            emitParticles(ev.x, ev.y, 12, [0xfee761, 0xfeae34, 0xffffff], 22, 56, 0.22, 0.42, 24);
            emitCallout(ev.x, ev.y, `+${ev.gold}G`, 0xfee761);
            break;

          case 'key_obtained':
            emitParticles(ev.x, ev.y, 14, [0xfee761, 0x2ce8f5, 0xffffff], 28, 72, 0.24, 0.48, 22);
            emitCallout(ev.x, ev.y - 6, 'CRYPT KEY', 0x2ce8f5);
            break;

          case 'gate_unlocked':
            emitParticles(ev.x, ev.y, 12, [0xfeae34, 0x8b9bb4, 0xffffff], 24, 62, 0.2, 0.4);
            callbacks.onTrauma(0.14);
            break;

          case 'potion_used':
            emitParticles(ev.x, ev.y, 10, [0x63c74d, 0xe43b44, 0xffffff], 14, 38, 0.22, 0.4, 28);
            emitCallout(ev.x, ev.y, `+${ev.healed} HP`, 0x63c74d);
            break;

          case 'shrine_rested':
            emitParticles(ev.x, ev.y, 16, [0x2ce8f5, 0xfeae34, 0xfee761], 22, 60, 0.25, 0.5, 26);
            emitCallout(ev.x, ev.y, 'RESTORED', 0x2ce8f5);
            break;

          case 'upgrade_purchased':
            emitParticles(104, 136, 14, [0xfee761, 0xfeae34, 0xf77622], 25, 70, 0.2, 0.4, 20);
            break;

          case 'level_up':
            emitParticles(ev.x, ev.y, 18, [0xfee761, 0xfeae34, 0xffffff], 26, 75, 0.26, 0.52, 28);
            emitCallout(ev.x, ev.y - 4, `LEVEL ${ev.level}!`, 0xfee761);
            break;

          case 'boss_phase2':
            emitParticles(ev.x, ev.y, 20, [0xb55088, 0xe43b44, 0xfee761], 36, 95, 0.25, 0.5);
            callbacks.onTrauma(j.traumaBossHit);
            break;

          case 'zone_changed':
            callbacks.onZoneCurtain();
            break;

          case 'victory':
            emitParticles(ev.x, ev.y, 24, [0xfee761, 0xfeae34, 0x2ce8f5, 0xffffff], 30, 95, 0.3, 0.7, 24);
            break;

          default:
            break;
        }
      }
    },
    consumeHitStopFrame(): boolean {
      if (reducedMotion || hitStopFrames <= 0) {
        hitStopFrames = 0;
        return false;
      }
      hitStopFrames -= 1;
      return true;
    },
    setReducedMotion(enabled: boolean): void {
      reducedMotion = enabled;
      if (enabled) {
        hitStopFrames = 0;
      }
    },
    update(dtSec: number): void {
      if (activeParticleCount > 0) {
        for (const slot of particlePool) {
          if (!slot.active) continue;
          slot.age += dtSec;
          if (slot.age >= slot.life) {
            slot.active = false;
            slot.particle.alpha = 0;
            activeParticleCount -= 1;
            continue;
          }
          const t = slot.age / slot.life;
          slot.particle.x += slot.vx * dtSec;
          slot.particle.y += slot.vy * dtSec;
          slot.vx *= 0.94;
          slot.vy *= 0.94;
          slot.particle.alpha = Math.max(0, 1 - t);
          const s = slot.baseScale * (1 - t * 0.45);
          slot.particle.scaleX = s;
          slot.particle.scaleY = s;
        }
        particleContainer.visible = activeParticleCount > 0;
      }

      const risePx = DEFAULT_TUNING.juice.calloutRisePixels;
      for (const slot of calloutPool) {
        if (!slot.active) continue;
        slot.age += dtSec;
        if (slot.age >= slot.duration) {
          slot.active = false;
          slot.text.visible = false;
          continue;
        }
        const t = slot.age / slot.duration;
        slot.text.y = slot.startY - t * risePx;
        slot.text.alpha = t < 0.65 ? 1 : Math.max(0, 1 - (t - 0.65) / 0.35);
      }
    },
    clear(): void {
      for (const slot of particlePool) {
        slot.active = false;
        slot.particle.alpha = 0;
      }
      activeParticleCount = 0;
      particleContainer.visible = false;
      for (const slot of calloutPool) {
        slot.active = false;
        slot.text.visible = false;
      }
    },
    dispose(): void {
      particleContainer.destroy();
      calloutLayer.destroy({ children: true });
    },
  };
}
