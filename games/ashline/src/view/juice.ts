import { Random } from 'brought/core';
import { PIXI } from 'brought/render';
import {
  DEFAULT_TUNING,
  type CarIndex,
  type FeedbackEventPayload,
  type ViewStateSnapshot,
} from '../sim/index.ts';
import type { AtlasFrameName } from './atlas-manifest.ts';

interface PooledParticle {
  readonly sprite: PIXI.Sprite;
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  startScale: number;
  endScale: number;
  startAlpha: number;
  spin: number;
}

interface FloatingCallout {
  readonly label: PIXI.BitmapText;
  active: boolean;
  startY: number;
  age: number;
  life: number;
}

interface RallyReticleFx {
  readonly sprite: PIXI.Sprite;
  active: boolean;
  age: number;
  life: number;
}

export interface JuiceStateCallbacks {
  onCarFlash(carIndex: CarIndex): void;
  onFurnaceFlare(): void;
  onCannonRecoil(): void;
}

export interface AshlineJuiceLayer {
  readonly container: PIXI.Container;
  handleFeedback(event: FeedbackEventPayload, reducedMotion: boolean): void;
  step(dtSec: number, view: ViewStateSnapshot, trainWorldY: number): {
    readonly shakeX: number;
    readonly shakeY: number;
    readonly hitStopActive: boolean;
  };
  clear(): void;
  dispose(): void;
}

const MAX_PARTICLES = 180;
const MAX_CALLOUTS = 14;
const MAX_RETICLES = 6;

const ROLE_TINTS: Readonly<Record<1 | 2 | 3, number>> = {
  1: 0xff6b2b, // Stoker Ember Orange
  2: 0x38bdf8, // Gunner Cobalt Cyan
  3: 0x2dd4bf, // Fixer Emerald Teal
};

export function createAshlineJuiceLayer(
  sheet: PIXI.Spritesheet,
  callbacks: JuiceStateCallbacks,
): AshlineJuiceLayer {
  const container = new PIXI.Container();
  container.eventMode = 'none';

  const particleContainer = new PIXI.Container();
  const reticleContainer = new PIXI.Container();
  const calloutContainer = new PIXI.Container();
  container.addChild(particleContainer, reticleContainer, calloutContainer);

  const rng = Random.make(0xfeed1234);
  const tex = (name: AtlasFrameName): PIXI.Texture => sheet.textures[name]!;

  const particles: PooledParticle[] = [];
  for (let i = 0; i < MAX_PARTICLES; i++) {
    const sprite = new PIXI.Sprite(tex('fx_spark'));
    sprite.anchor.set(0.5, 0.5);
    sprite.visible = false;
    particleContainer.addChild(sprite);
    particles.push({
      sprite,
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      age: 0,
      life: 0.3,
      startScale: 1,
      endScale: 0.2,
      startAlpha: 1,
      spin: 0,
    });
  }

  const reticles: RallyReticleFx[] = [];
  for (let i = 0; i < MAX_RETICLES; i++) {
    const sprite = new PIXI.Sprite(tex('fx_rally_reticle'));
    sprite.anchor.set(0.5, 0.5);
    sprite.visible = false;
    reticleContainer.addChild(sprite);
    reticles.push({ sprite, active: false, age: 0, life: 0.38 });
  }

  const callouts: FloatingCallout[] = [];
  for (let i = 0; i < MAX_CALLOUTS; i++) {
    const label = new PIXI.BitmapText({
      text: '',
      style: {
        fontFamily: 'monospace',
        fontSize: 13,
        fill: 0xfde047,
      },
    });
    label.anchor.set(0.5, 0.5);
    label.visible = false;
    calloutContainer.addChild(label);
    callouts.push({ label, active: false, startY: 0, age: 0, life: DEFAULT_TUNING.juice.calloutDurationSec });
  }

  let trauma = 0;
  let hitStopFrames = 0;
  let smokeAccum = 0;
  let sparkAccum = 0;

  const spawnParticle = (opts: {
    readonly frame: AtlasFrameName;
    readonly x: number;
    readonly y: number;
    readonly vx: number;
    readonly vy: number;
    readonly life: number;
    readonly tint?: number;
    readonly startScale?: number;
    readonly endScale?: number;
    readonly startAlpha?: number;
    readonly rotation?: number;
    readonly spin?: number;
  }): void => {
    for (const p of particles) {
      if (p.active) continue;
      p.active = true;
      p.x = opts.x;
      p.y = opts.y;
      p.vx = opts.vx;
      p.vy = opts.vy;
      p.age = 0;
      p.life = opts.life;
      p.startScale = opts.startScale ?? 1;
      p.endScale = opts.endScale ?? 0.25;
      p.startAlpha = opts.startAlpha ?? 0.95;
      p.spin = opts.spin ?? 0;
      p.sprite.texture = tex(opts.frame);
      p.sprite.tint = opts.tint ?? 0xffffff;
      p.sprite.rotation = opts.rotation ?? 0;
      p.sprite.position.set(p.x, p.y);
      p.sprite.scale.set(p.startScale);
      p.sprite.alpha = p.startAlpha;
      p.sprite.visible = true;
      return;
    }
  };

  const spawnBurst = (
    count: number,
    frame: AtlasFrameName,
    x: number,
    y: number,
    speedMin: number,
    speedMax: number,
    lifeMin: number,
    lifeMax: number,
    tint: number,
    startScale = 0.85,
    endScale = 0.2,
  ): void => {
    for (let i = 0; i < count; i++) {
      const ang = rng.range(0, Math.PI * 2);
      const spd = rng.range(speedMin, speedMax);
      spawnParticle({
        frame,
        x: x + rng.range(-4, 4),
        y: y + rng.range(-4, 4),
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life: rng.range(lifeMin, lifeMax),
        tint,
        startScale: startScale * rng.range(0.8, 1.2),
        endScale,
        spin: rng.range(-4, 4),
      });
    }
  };

  const spawnCallout = (x: number, y: number, text: string, tint: number): void => {
    for (const c of callouts) {
      if (c.active) continue;
      c.active = true;
      c.startY = y - 10;
      c.age = 0;
      c.life = DEFAULT_TUNING.juice.calloutDurationSec;
      c.label.text = text;
      c.label.tint = tint;
      c.label.position.set(x, c.startY);
      c.label.alpha = 1;
      c.label.visible = true;
      return;
    }
  };

  const spawnReticle = (x: number, y: number, tint: number): void => {
    for (const r of reticles) {
      if (r.active) continue;
      r.active = true;
      r.age = 0;
      r.life = 0.42;
      r.sprite.tint = tint;
      r.sprite.position.set(x, y);
      r.sprite.scale.set(1.35);
      r.sprite.alpha = 0.95;
      r.sprite.visible = true;
      return;
    }
  };

  const addTrauma = (amount: number, reducedMotion: boolean): void => {
    if (reducedMotion) return;
    trauma = Math.min(1, trauma + amount);
  };

  return {
    container,

    handleFeedback(event: FeedbackEventPayload, reducedMotion: boolean): void {
      switch (event.kind) {
        case 'rail_switch':
          spawnBurst(6, 'fx_spark', event.x - 40, event.y, 40, 120, 0.16, 0.3, 0xfacc15, 0.8);
          break;
        case 'coal_feed':
          callbacks.onFurnaceFlare();
          spawnBurst(8, 'fx_spark', event.x, event.y, 28, 90, 0.2, 0.42, 0xff7b29, 0.85);
          break;
        case 'steam_vent':
          spawnBurst(10, 'fx_steam_0', event.x, event.y, 25, 75, 0.35, 0.65, 0xf1f5f9, 0.65, 1.35);
          break;
        case 'cannon_fire':
          callbacks.onCannonRecoil();
          spawnParticle({
            frame: 'fx_muzzle',
            x: event.x + Math.cos(event.angle) * 26,
            y: event.y + Math.sin(event.angle) * 26,
            vx: 0,
            vy: 0,
            life: 0.085,
            rotation: event.angle,
            startScale: 1.0,
            endScale: 0.7,
          });
          spawnBurst(7, 'fx_spark', event.x + Math.cos(event.angle) * 22, event.y + Math.sin(event.angle) * 22, 50, 150, 0.12, 0.26, 0xfde047, 0.75);
          addTrauma(0.08, reducedMotion);
          break;
        case 'harpoon_fire':
          spawnBurst(6, 'fx_spark', event.x, event.y, 35, 110, 0.14, 0.28, 0x38bdf8, 0.75);
          break;
        case 'harpoon_snag':
          spawnBurst(10, 'fx_spark', event.x, event.y, 45, 130, 0.22, 0.42, 0x38bdf8, 0.85);
          spawnCallout(
            event.x,
            event.y - 12,
            event.fuel > 0 ? `+${event.scrap} SCRAP  +${event.fuel} COAL` : `+${event.scrap} SCRAP`,
            0x7dd3fc,
          );
          break;
        case 'raider_hit':
          spawnBurst(8, 'fx_spark', event.x, event.y, 50, 160, 0.14, 0.28, 0xfde047, 0.75);
          break;
        case 'raider_destroyed':
          spawnBurst(16, 'fx_spark', event.x, event.y, 60, 210, 0.22, 0.5, 0xff6b2b, 1.05);
          spawnBurst(6, 'fx_steam_1', event.x, event.y, 20, 60, 0.35, 0.65, 0x57534e, 0.8, 1.6);
          spawnCallout(event.x, event.y - 8, `+${event.scrap} SCRAP`, 0xfde047);
          addTrauma(DEFAULT_TUNING.juice.minorTrauma, reducedMotion);
          break;
        case 'hull_impact':
          callbacks.onCarFlash(event.carIndex);
          spawnBurst(14, 'fx_spark', event.x, event.y, 55, 185, 0.18, 0.38, 0xff4500, 0.95);
          addTrauma(
            event.major ? DEFAULT_TUNING.juice.majorTrauma : DEFAULT_TUNING.juice.minorTrauma,
            reducedMotion,
          );
          if (event.major && !reducedMotion) {
            hitStopFrames = DEFAULT_TUNING.juice.hitStopFramesMajor;
          }
          break;
        case 'fire_ignited':
          spawnBurst(8, 'fx_spark', event.x, event.y, 24, 75, 0.2, 0.42, 0xff6a1a, 0.8);
          break;
        case 'fire_extinguished':
          spawnBurst(10, 'fx_steam_0', event.x, event.y, 20, 65, 0.3, 0.55, 0xe2e8f0, 0.6, 1.2);
          break;
        case 'breach_patched':
          spawnBurst(8, 'fx_spark', event.x, event.y, 35, 110, 0.16, 0.32, 0xfacc15, 0.8);
          break;
        case 'crew_downed':
          spawnBurst(6, 'fx_spark', event.x, event.y, 30, 90, 0.2, 0.36, 0xf43f5e, 0.85);
          addTrauma(DEFAULT_TUNING.juice.minorTrauma, reducedMotion);
          break;
        case 'crew_revived':
          spawnBurst(8, 'fx_spark', event.x, event.y, 30, 95, 0.22, 0.4, 0x2dd4bf, 0.85);
          break;
        case 'rally_ping':
          spawnReticle(event.x, event.y, ROLE_TINTS[event.botSlot]);
          break;
        case 'overheat_warn':
          spawnBurst(8, 'fx_spark', event.x, event.y, 35, 100, 0.18, 0.35, 0xff3b30, 0.85);
          break;
        case 'leg_complete':
          spawnBurst(16, 'fx_steam_0', DEFAULT_TUNING.world.trainCenterX + 180, 0, 30, 110, 0.4, 0.8, 0xf5e6b8, 0.7, 1.5);
          break;
        case 'train_wrecked':
          spawnBurst(24, 'fx_spark', DEFAULT_TUNING.world.trainCenterX + 40, 0, 50, 220, 0.3, 0.65, 0xff4500, 1.1);
          addTrauma(DEFAULT_TUNING.juice.majorTrauma, reducedMotion);
          break;
        case 'whistle':
          spawnBurst(8, 'fx_steam_0', DEFAULT_TUNING.world.trainCenterX + 195, -24, 25, 65, 0.3, 0.55, 0xf8fafc, 0.5, 1.25);
          break;
        case 'upgrade_bought':
        case 'ui_click':
        case 'autosave_ready':
          break;
      }
    },

    step(dtSec: number, view: ViewStateSnapshot, trainWorldY: number) {
      const hitStopActive = hitStopFrames > 0;
      if (hitStopFrames > 0) {
        hitStopFrames -= 1;
      }

      // Ambient locomotive chimney smoke & rail sparks while moving
      if (view.flow === 'Running') {
        const smokeInterval = Math.max(0.08, 0.26 - view.train.throttle * 0.05);
        smokeAccum += dtSec;
        if (smokeAccum >= smokeInterval) {
          smokeAccum = 0;
          const stackX = DEFAULT_TUNING.world.trainCenterX + 128;
          const stackY = trainWorldY - 18;
          const hotTint = view.train.boilerHeat >= 80 ? 0x5c362c : 0x3b3634;
          spawnParticle({
            frame: rng.next() < 0.5 ? 'fx_steam_0' : 'fx_steam_1',
            x: stackX,
            y: stackY,
            vx: -(70 + view.train.speedWorldPerSec * 0.55),
            vy: rng.range(-18, -6),
            life: rng.range(0.55, 0.9),
            tint: hotTint,
            startScale: 0.48,
            endScale: 1.45,
            startAlpha: 0.52,
          });
        }

        if (view.train.throttle >= 2) {
          sparkAccum += dtSec;
          if (sparkAccum >= 0.16) {
            sparkAccum = 0;
            const wheelX = DEFAULT_TUNING.world.trainCenterX + rng.range(-360, 210);
            const sideY = trainWorldY + (rng.next() < 0.5 ? -34 : 34);
            spawnParticle({
              frame: 'fx_spark',
              x: wheelX,
              y: sideY,
              vx: -view.train.speedWorldPerSec * 0.8,
              vy: rng.range(-14, 14),
              life: 0.2,
              tint: 0xf59e0b,
              startScale: 0.45,
              endScale: 0.1,
              startAlpha: 0.78,
            });
          }
        }
      }

      // Step particles
      for (const p of particles) {
        if (!p.active) continue;
        p.age += dtSec;
        if (p.age >= p.life) {
          p.active = false;
          p.sprite.visible = false;
          continue;
        }
        const t = p.age / p.life;
        const ease = 1 - (1 - t) * (1 - t);
        p.x += p.vx * dtSec;
        p.y += p.vy * dtSec;
        p.sprite.position.set(p.x, p.y);
        p.sprite.scale.set(p.startScale + (p.endScale - p.startScale) * ease);
        p.sprite.alpha = p.startAlpha * (1 - t);
        if (p.spin !== 0) {
          p.sprite.rotation += p.spin * dtSec;
        }
      }

      // Step contracting rally reticles
      for (const r of reticles) {
        if (!r.active) continue;
        r.age += dtSec;
        if (r.age >= r.life) {
          r.active = false;
          r.sprite.visible = false;
          continue;
        }
        const t = r.age / r.life;
        const ease = 1 - (1 - t) * (1 - t);
        r.sprite.scale.set(1.35 - 0.5 * ease);
        r.sprite.alpha = (1 - t) * 0.95;
      }

      // Step upward-drifting fade callouts (strictly clean upward drift + alpha fade)
      for (const c of callouts) {
        if (!c.active) continue;
        c.age += dtSec;
        if (c.age >= c.life) {
          c.active = false;
          c.label.visible = false;
          continue;
        }
        const t = c.age / c.life;
        const ease = 1 - (1 - t) * (1 - t);
        c.label.y = c.startY - DEFAULT_TUNING.juice.calloutRisePx * ease;
        c.label.alpha = 1 - t * t;
      }

      // Camera trauma decay (damped, zero shake if reducedMotion)
      let shakeX = 0;
      let shakeY = 0;
      if (trauma > 0) {
        trauma = Math.max(0, trauma - DEFAULT_TUNING.juice.traumaDecayPerSec * dtSec);
        if (!view.settings.reducedMotion) {
          const mag = DEFAULT_TUNING.juice.maxShakePx * trauma * trauma;
          shakeX = rng.range(-mag, mag);
          shakeY = rng.range(-mag, mag);
        }
      }

      return { shakeX, shakeY, hitStopActive };
    },

    clear(): void {
      trauma = 0;
      hitStopFrames = 0;
      for (const p of particles) {
        p.active = false;
        p.sprite.visible = false;
      }
      for (const r of reticles) {
        r.active = false;
        r.sprite.visible = false;
      }
      for (const c of callouts) {
        c.active = false;
        c.label.visible = false;
      }
    },

    dispose(): void {
      container.destroy({ children: true });
    },
  };
}
