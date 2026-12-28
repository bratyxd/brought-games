import { Random } from '@typeonce/ritmo';
import { PIXI } from 'brought/render';
import {
  laneCenterX,
  type LaneId,
  type Side,
  type TuningData,
  type TurnEventPayload,
} from '../sim/index.ts';
import type { HudView } from './hud.ts';
import { FONT_MONO, PALETTE, type ProceduralTextures } from './palette.ts';
import type { TabletopView } from './tabletop.ts';

interface PooledSpark {
  readonly particle: PIXI.Particle;
  active: boolean;
  vx: number;
  vy: number;
  age: number;
  life: number;
  startScale: number;
}

interface ScaleTween {
  readonly node: PIXI.Container;
  age: number;
  readonly duration: number;
  readonly from: number;
  readonly peak: number;
}

interface CalloutItem {
  readonly text: PIXI.BitmapText;
  readonly startY: number;
  age: number;
  readonly duration: number;
}

export interface FxController {
  onDieRolled(node: PIXI.Container): void;
  onTokenSpawned(node: PIXI.Container): void;
  handleTurnEvent(event: TurnEventPayload): void;
  setReducedMotion(enabled: boolean): void;
  step(dtSeconds: number): void;
  dispose(): void;
}

const POOL_SIZE = 48;

export function createFxController(
  tuning: TuningData,
  textures: ProceduralTextures,
  tabletop: TabletopView,
  hud: HudView,
): FxController {
  const rng = Random.make(0xfeed);
  const juice = tuning.juice;
  const board = tuning.board;

  const sparkContainer = new PIXI.ParticleContainer<PIXI.Particle>({
    texture: textures.sparkDot,
    boundsArea: new PIXI.Rectangle(-400, -260, 800, 520),
    dynamicProperties: {
      position: true,
      color: true,
      vertex: true,
    },
  });
  sparkContainer.eventMode = 'none';
  sparkContainer.visible = false;
  tabletop.fxLayer.addChild(sparkContainer);

  const pool: PooledSpark[] = [];
  for (let i = 0; i < POOL_SIZE; i++) {
    const particle = new PIXI.Particle({
      texture: textures.sparkDot,
      x: 0,
      y: 0,
      anchorX: 0.5,
      anchorY: 0.5,
      scaleX: 0,
      scaleY: 0,
      tint: PALETTE.brassBright,
      alpha: 0,
    });
    sparkContainer.addParticle(particle);
    pool.push({
      particle,
      active: false,
      vx: 0,
      vy: 0,
      age: 0,
      life: 0.4,
      startScale: 1,
    });
  }

  const calloutLayer = new PIXI.Container();
  calloutLayer.eventMode = 'none';
  tabletop.fxLayer.addChild(calloutLayer);

  const tweens: ScaleTween[] = [];
  const callouts: CalloutItem[] = [];
  const laneFlash: Record<LaneId, number> = { vault: 0, ward: 0, raid: 0 };
  const seatFlash: Record<Side, { alpha: number; color: number }> = {
    player: { alpha: 0, color: PALETTE.goldFill },
    ai: { alpha: 0, color: PALETTE.aiCrimson },
  };

  let traumaPixels = 0;
  let reducedMotion = false;
  let disposed = false;

  const spawnBurst = (x: number, y: number, count: number, color: number): void => {
    if (disposed || count <= 0) return;
    const actualCount = reducedMotion ? Math.min(6, Math.ceil(count * 0.4)) : count;
    let spawned = 0;
    for (let i = 0; i < pool.length && spawned < actualCount; i++) {
      const slot = pool[i]!;
      if (slot.active) continue;
      slot.active = true;
      slot.age = 0;
      slot.life = rng.range(0.32, 0.58);
      const angle = rng.range(0, Math.PI * 2);
      const speed = rng.range(42, 132);
      slot.vx = Math.cos(angle) * speed;
      slot.vy = Math.sin(angle) * speed - 22;
      slot.startScale = rng.range(0.55, 1.05);
      slot.particle.x = x;
      slot.particle.y = y;
      slot.particle.tint = color;
      slot.particle.alpha = 0.95;
      slot.particle.scaleX = slot.startScale;
      slot.particle.scaleY = slot.startScale;
      spawned += 1;
    }
    if (spawned > 0) {
      sparkContainer.visible = true;
    }
  };

  const spawnCallout = (label: string, x: number, y: number, color: number): void => {
    if (disposed) return;
    const text = new PIXI.BitmapText({
      text: label,
      style: {
        fontFamily: FONT_MONO,
        fontSize: 16,
        fill: color,
      },
    });
    text.anchor.set(0.5);
    text.position.set(x, y);
    calloutLayer.addChild(text);
    callouts.push({
      text,
      startY: y,
      age: 0,
      duration: juice.calloutSeconds,
    });
  };

  const addTween = (node: PIXI.Container, duration: number, from: number, peak: number): void => {
    if (disposed || reducedMotion || duration <= 0) {
      node.scale.set(1);
      return;
    }
    node.scale.set(from);
    tweens.push({ node, age: 0, duration, from, peak });
  };

  return {
    onDieRolled(node: PIXI.Container): void {
      addTween(node, juice.rollTweenSeconds, 0.88, 1.06);
    },
    onTokenSpawned(node: PIXI.Container): void {
      addTween(node, juice.slotTweenSeconds, 0.82, 1.03);
    },
    setReducedMotion(enabled: boolean): void {
      reducedMotion = enabled;
      if (enabled) {
        traumaPixels = 0;
        tabletop.setBoardOffset(0, 0);
      }
    },
    handleTurnEvent(event: TurnEventPayload): void {
      if (disposed) return;

      switch (event._tag) {
        case 'RollResolved':
          if (event.isDoubles && !event.busted) {
            spawnCallout('DOUBLES +2!', 0, board.dieTrayY - 46, PALETTE.brassBright);
            spawnBurst(0, board.dieTrayY, 8, PALETTE.brassBright);
          }
          break;

        case 'DieSlotted': {
          laneFlash[event.lane] = 1;
          const lx = laneCenterX(event.lane, board);
          const color =
            event.lane === 'vault'
              ? PALETTE.brassBright
              : event.lane === 'ward'
                ? PALETTE.wardTeal
                : PALETTE.aiCrimsonBright;
          const tag =
            event.lane === 'vault' ? 'VAULT' : event.lane === 'ward' ? 'WARD' : 'RAID';
          spawnCallout(`+${event.gain} ${tag}`, lx, board.laneY - 46, color);
          break;
        }

        case 'CoinSpent':
          spawnBurst(246, board.dieTrayY, 8, PALETTE.brassBright);
          spawnCallout(
            event.wasRescue ? 'BUST RESCUED!' : 'LUCKY REROLL!',
            0,
            board.dieTrayY - 46,
            PALETTE.brassBright,
          );
          break;

        case 'TurnBanked':
          seatFlash[event.side] = {
            alpha: 1,
            color: event.side === 'player' ? PALETTE.goldFill : PALETTE.aiCrimson,
          };
          spawnBurst(0, 128, juice.particlesBank, PALETTE.goldFill);
          if (event.goldAdded > 0) {
            spawnCallout(`+${event.goldAdded} GOLD`, -board.laneSpacingX, board.laneY - 22, PALETTE.brassBright);
          }
          break;

        case 'MilestoneLocked':
          seatFlash[event.side] = { alpha: 1, color: PALETTE.brassBright };
          spawnBurst(0, -140, juice.particlesMilestone, PALETTE.brassBright);
          spawnCallout(`TIER ${event.tier} LOCKED!`, 0, -128, PALETTE.brassBright);
          break;

        case 'RaidHit':
          seatFlash[event.target] = { alpha: 1, color: PALETTE.raidCrimson };
          spawnBurst(board.laneSpacingX, board.laneY, juice.particlesRaid, PALETTE.raidCrimson);
          if (!reducedMotion) {
            traumaPixels = Math.max(traumaPixels, juice.raidKickPixels);
          }
          if (event.goldDrained > 0) {
            spawnCallout(`-${event.goldDrained} GOLD`, board.laneSpacingX, board.laneY - 64, PALETTE.aiCrimsonBright);
          } else if (event.shieldBroken > 0) {
            spawnCallout(`-${event.shieldBroken} SHIELD`, board.laneSpacingX, board.laneY - 64, PALETTE.wardTeal);
          }
          break;

        case 'CrownSweep':
          spawnBurst(0, -40, juice.particlesCrownSweep, PALETTE.brassBright);
          spawnCallout(`CROWN SWEEP +${event.bonusGold}!`, 0, -140, PALETTE.brassBright);
          break;

        case 'TurnBusted':
          if (!reducedMotion) {
            traumaPixels = Math.max(traumaPixels, juice.bustKickPixels);
          }
          spawnCallout('BUST!', 0, board.dieTrayY - 46, PALETTE.aiCrimsonBright);
          break;

        case 'MatchEnded':
          if (event.winner === 'player') {
            spawnBurst(0, -40, Math.min(20, juice.particlesCrownSweep), PALETTE.brassBright);
          }
          break;

        case 'MatchStarted':
        case 'DieSelected':
          break;
      }
    },
    step(dtSeconds: number): void {
      if (disposed || dtSeconds <= 0) return;

      // 1. Particles
      let activeCount = 0;
      for (let i = 0; i < pool.length; i++) {
        const slot = pool[i]!;
        if (!slot.active) continue;
        slot.age += dtSeconds;
        if (slot.age >= slot.life) {
          slot.active = false;
          slot.particle.alpha = 0;
          slot.particle.scaleX = 0;
          slot.particle.scaleY = 0;
          continue;
        }
        const t = slot.age / slot.life;
        slot.vy += 120 * dtSeconds;
        slot.particle.x += slot.vx * dtSeconds;
        slot.particle.y += slot.vy * dtSeconds;
        slot.particle.alpha = (1 - t) * 0.95;
        const s = slot.startScale * (1 - t * 0.65);
        slot.particle.scaleX = s;
        slot.particle.scaleY = s;
        activeCount += 1;
      }
      sparkContainer.visible = activeCount > 0;

      // 2. Ease-out scale tweens on dice & lane tokens
      for (let i = tweens.length - 1; i >= 0; i--) {
        const tw = tweens[i]!;
        if (tw.node.destroyed) {
          tweens.splice(i, 1);
          continue;
        }
        tw.age += dtSeconds;
        const p = Math.min(1, tw.age / tw.duration);
        let scale: number;
        if (p < 0.55) {
          const u = p / 0.55;
          const ease = 1 - (1 - u) * (1 - u);
          scale = tw.from + (tw.peak - tw.from) * ease;
        } else {
          const u = (p - 0.55) / 0.45;
          const ease = 1 - (1 - u) * (1 - u);
          scale = tw.peak + (1 - tw.peak) * ease;
        }
        tw.node.scale.set(scale);
        if (p >= 1) {
          tw.node.scale.set(1);
          tweens.splice(i, 1);
        }
      }

      // 3. Lane & Seat flashes
      const laneFadeRate = 1 / 0.16;
      const lanes: readonly LaneId[] = ['vault', 'ward', 'raid'];
      for (let i = 0; i < lanes.length; i++) {
        const lane = lanes[i]!;
        if (laneFlash[lane] > 0) {
          laneFlash[lane] = Math.max(0, laneFlash[lane] - dtSeconds * laneFadeRate);
          tabletop.flashLane(lane, laneFlash[lane]);
        }
      }

      const seatFadeRate = 1 / Math.max(0.05, juice.bankFlashSeconds);
      const sides: readonly Side[] = ['player', 'ai'];
      for (let i = 0; i < sides.length; i++) {
        const side = sides[i]!;
        const sf = seatFlash[side];
        if (sf.alpha > 0) {
          sf.alpha = Math.max(0, sf.alpha - dtSeconds * seatFadeRate);
          hud.flashSeat(side, sf.color, sf.alpha);
        }
      }

      // 4. Damped board trauma kick (strictly 0 when reducedMotion)
      if (traumaPixels > 0.05 && !reducedMotion) {
        traumaPixels = Math.max(0, traumaPixels - traumaPixels * Math.min(1, dtSeconds * juice.traumaDecayPerSecond * 2.2) - dtSeconds * 4);
        const ox = rng.range(-traumaPixels, traumaPixels);
        const oy = rng.range(-traumaPixels * 0.7, traumaPixels * 0.7);
        tabletop.setBoardOffset(ox, oy);
      } else if (traumaPixels > 0) {
        traumaPixels = 0;
        tabletop.setBoardOffset(0, 0);
      }

      // 5. Ephemeral floating callouts (upward drift + alpha fade; fade-only under reducedMotion)
      for (let i = callouts.length - 1; i >= 0; i--) {
        const c = callouts[i]!;
        c.age += dtSeconds;
        const p = Math.min(1, c.age / c.duration);
        const easeOut = 1 - (1 - p) * (1 - p);
        const drift = Math.min(juice.calloutDriftPixels, 18);
        c.text.y = reducedMotion ? c.startY : c.startY - easeOut * drift;
        c.text.alpha = p < 0.7 ? 1 : 1 - (p - 0.7) / 0.3;
        if (p >= 1) {
          calloutLayer.removeChild(c.text);
          c.text.destroy();
          callouts.splice(i, 1);
        }
      }
    },
    dispose(): void {
      disposed = true;
      tweens.length = 0;
      for (let i = 0; i < callouts.length; i++) {
        callouts[i]!.text.destroy();
      }
      callouts.length = 0;
      calloutLayer.destroy({ children: true });
      sparkContainer.destroy();
    },
  };
}
