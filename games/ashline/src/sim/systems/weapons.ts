import { Clock, Ops } from 'brought/core';
import {
  clamp,
  dist,
  getHarpoonRange,
  getHarpoonReelSec,
  getStationWorldPos,
  getTurretCooldownSec,
  getTurretDamage,
  makeDuration,
  type TuningView,
} from '../helpers.ts';
import {
  Game,
  ProjectileData,
  ProjectileRenderable,
  ProjectileTag,
  Transform2D,
  type CampaignStateData,
  type FeedbackEventPayload,
  type TrainStateData,
} from '../schema.ts';

export interface WeaponTargetSnapshot {
  readonly id: number;
  readonly worldX: number;
  readonly worldY: number;
  readonly kind: 'raider' | 'rockfall';
}

export interface SalvageTargetSnapshot {
  readonly id: number;
  readonly worldX: number;
  readonly worldY: number;
  readonly scrapValue: number;
  readonly fuelValue: number;
}

export function findBestTurretTarget(
  tuning: TuningView,
  trainY: number,
  targets: readonly WeaponTargetSnapshot[],
): WeaponTargetSnapshot | null {
  const origin = getStationWorldPos(tuning, trainY, 'turret');
  const maxRange = tuning.weapons.turretRange;
  let best: WeaponTargetSnapshot | null = null;
  let bestScore = Number.MAX_SAFE_INTEGER;
  for (const t of targets) {
    const d = dist(origin.x, origin.y, t.worldX, t.worldY);
    if (d > maxRange) continue;
    // Slightly prioritize rockfalls blocking the train's lane, else closest raider
    const score = t.kind === 'rockfall' ? d * 0.85 : d;
    if (score < bestScore) {
      bestScore = score;
      best = t;
    }
  }
  return best;
}

export function findBestHarpoonTarget(
  tuning: TuningView,
  upgrades: CampaignStateData['upgrades'],
  trainY: number,
  salvage: readonly SalvageTargetSnapshot[],
  preferredAngle?: number,
): SalvageTargetSnapshot | null {
  const origin = getStationWorldPos(tuning, trainY, 'harpoon');
  const maxRange = getHarpoonRange(tuning, upgrades);
  let best: SalvageTargetSnapshot | null = null;
  let bestScore = Number.MAX_SAFE_INTEGER;
  for (const s of salvage) {
    const d = dist(origin.x, origin.y, s.worldX, s.worldY);
    if (d > maxRange) continue;
    let score = d;
    if (preferredAngle !== undefined) {
      const ang = Ops.atan2(s.worldY - origin.y, s.worldX - origin.x);
      let diff = Math.abs(ang - preferredAngle);
      if (diff > Math.PI) diff = Math.PI * 2 - diff;
      score = d + diff * 120;
    }
    if (score < bestScore) {
      bestScore = score;
      best = s;
    }
  }
  return best;
}

export function buildCannonShellDraft(
  originX: number,
  originY: number,
  angle: number,
  damage: number,
  time: Clock.Time<60>,
  tuning: TuningView,
) {
  const vx = Ops.cos(angle) * tuning.weapons.turretShellSpeed;
  const vy = Ops.sin(angle) * tuning.weapons.turretShellSpeed;
  const spawnX = originX + Ops.cos(angle) * 18;
  const spawnY = originY + Ops.sin(angle) * 18;
  const transform = { x: spawnX, y: spawnY, rotation: angle, scaleX: 1, scaleY: 1 };
  return Game.Command.spawn(
    [ProjectileTag, {}],
    [
      ProjectileData,
      {
        kind: 'cannon_shell',
        vx,
        vy,
        damage,
        radius: tuning.weapons.turretShellRadius,
        expireAt: Clock.deadline(time, makeDuration(tuning.weapons.turretShellLifeSec)),
        targetCarIndex: 1,
        fireChance: 0,
        breachChance: 0,
      },
    ],
    [Transform2D.Transform, transform],
    [Transform2D.PreviousTransform, transform],
    [ProjectileRenderable, { kind: 'cannon_shell' }],
  );
}

export function tryFireTurret(options: {
  readonly train: TrainStateData;
  readonly campaign: CampaignStateData;
  readonly time: Clock.Time<60>;
  readonly tuning: TuningView;
  readonly aimAngle: number;
  readonly rateScale: number;
  readonly weaponsCarHasBreach: boolean;
}): {
  readonly fired: boolean;
  readonly train: TrainStateData;
  readonly shellDraft?: ReturnType<typeof buildCannonShellDraft>;
  readonly event?: FeedbackEventPayload;
} {
  const { train, campaign, time, tuning, aimAngle, rateScale, weaponsCarHasBreach } = options;
  if (train.turretReadyAt !== null && !Clock.reached(time, train.turretReadyAt)) {
    return { fired: false, train };
  }
  if (train.steamPressure < tuning.weapons.turretSteamCost) {
    return { fired: false, train };
  }

  const origin = getStationWorldPos(tuning, train.trainY, 'turret');
  const damage = getTurretDamage(tuning, campaign.upgrades);
  const baseCd = getTurretCooldownSec(tuning, campaign.upgrades);
  const breachScale = weaponsCarHasBreach ? 1 / tuning.hull.breachStationSlowFactor : 1;
  const cdSec = baseCd * (1 / Math.max(0.2, rateScale)) * breachScale;

  const shellDraft = buildCannonShellDraft(origin.x, origin.y, aimAngle, damage, time, tuning);
  const nextTrain: TrainStateData = {
    ...train,
    turretAimAngle: aimAngle,
    steamPressure: clamp(train.steamPressure - tuning.weapons.turretSteamCost, 0, train.maxSteam),
    turretReadyAt: Clock.deadline(time, makeDuration(cdSec)),
  };

  return {
    fired: true,
    train: nextTrain,
    shellDraft,
    event: { kind: 'cannon_fire', x: origin.x, y: origin.y, angle: aimAngle },
  };
}

export function tryLaunchHarpoon(options: {
  readonly train: TrainStateData;
  readonly campaign: CampaignStateData;
  readonly time: Clock.Time<60>;
  readonly tuning: TuningView;
  readonly target: SalvageTargetSnapshot;
  readonly weaponsCarHasBreach: boolean;
}): {
  readonly launched: boolean;
  readonly train: TrainStateData;
  readonly event?: FeedbackEventPayload;
} {
  const { train, campaign, time, tuning, target, weaponsCarHasBreach } = options;
  if (train.harpoonState.active) {
    return { launched: false, train };
  }
  if (train.harpoonReadyAt !== null && !Clock.reached(time, train.harpoonReadyAt)) {
    return { launched: false, train };
  }
  if (train.steamPressure < tuning.weapons.harpoonSteamCost) {
    return { launched: false, train };
  }

  const origin = getStationWorldPos(tuning, train.trainY, 'harpoon');
  const range = getHarpoonRange(tuning, campaign.upgrades);
  if (dist(origin.x, origin.y, target.worldX, target.worldY) > range) {
    return { launched: false, train };
  }

  const angle = Ops.atan2(target.worldY - origin.y, target.worldX - origin.x);
  const breachScale = weaponsCarHasBreach ? 1 / tuning.hull.breachStationSlowFactor : 1;
  const reelSec = getHarpoonReelSec(tuning, campaign.upgrades) * breachScale;
  const reelDur = makeDuration(reelSec);
  const cooldownDur = makeDuration(tuning.weapons.harpoonCooldownSec * breachScale);

  const nextTrain: TrainStateData = {
    ...train,
    harpoonAimAngle: angle,
    steamPressure: clamp(train.steamPressure - tuning.weapons.harpoonSteamCost, 0, train.maxSteam),
    harpoonReadyAt: Clock.deadline(time, cooldownDur),
    harpoonState: {
      active: true,
      targetEntityId: target.id,
      startX: target.worldX,
      startY: target.worldY,
      targetX: target.worldX,
      targetY: target.worldY,
      reelCompleteAt: Clock.deadline(time, reelDur),
      reelDurationSteps: Math.max(1, reelDur.steps),
      scrapValue: target.scrapValue,
      fuelValue: target.fuelValue,
    },
  };

  return {
    launched: true,
    train: nextTrain,
    event: {
      kind: 'harpoon_fire',
      x: origin.x,
      y: origin.y,
      targetX: target.worldX,
      targetY: target.worldY,
    },
  };
}
