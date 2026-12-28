import { z } from 'zod';

export const zoneIdSchema = z.enum(['village', 'woods', 'crypt', 'sanctum']);
export type ZoneId = z.infer<typeof zoneIdSchema>;

export const enemyKindSchema = z.enum(['goblin', 'archer', 'skeleton', 'sentinel', 'warden']);
export type EnemyKind = z.infer<typeof enemyKindSchema>;

export const actorKindSchema = z.enum(['player', 'goblin', 'archer', 'skeleton', 'sentinel', 'warden']);
export type ActorKind = z.infer<typeof actorKindSchema>;

export const projectileKindSchema = z.enum(['arrow', 'shadow_bolt']);
export type ProjectileKind = z.infer<typeof projectileKindSchema>;

export const defeatCauseSchema = z.enum([
  'goblin',
  'archer',
  'skeleton',
  'sentinel',
  'warden',
  'arrow',
  'shadow_bolt',
]);
export type DefeatCause = z.infer<typeof defeatCauseSchema>;

export const upgradeTrackSchema = z.enum(['blade', 'armor', 'satchel']);
export type UpgradeTrack = z.infer<typeof upgradeTrackSchema>;

export const interactableKindSchema = z.enum(['shrine', 'forge', 'crypt_gate']);
export type InteractableKind = z.infer<typeof interactableKindSchema>;

export const toastCodeSchema = z.enum([
  'shrine_rested',
  'chest_opened',
  'key_obtained',
  'gate_unlocked',
  'gate_locked',
  'hp_full',
  'no_potions',
  'upgrade_bought',
  'insufficient_gold',
  'upgrade_maxed',
  'level_up',
  'boss_phase2',
  'sanctum_sealed',
]);
export type ToastCode = z.infer<typeof toastCodeSchema>;

export const questStageSchema = z.enum([
  'find_key',
  'unlock_gate',
  'enter_crypt',
  'slay_warden',
  'victory',
]);
export type QuestStage = z.infer<typeof questStageSchema>;

const meleeEnemyTuningSchema = z.object({
  maxHp: z.int().min(1),
  radius: z.number().positive(),
  moveSpeed: z.number().positive(),
  aggroRange: z.number().positive(),
  attackRange: z.number().positive(),
  windupSec: z.number().positive(),
  activeSec: z.number().positive(),
  recoverSec: z.number().positive(),
  damage: z.int().min(1),
  knockback: z.number().nonnegative(),
  xp: z.int().min(1),
  goldMin: z.int().min(0),
  goldMax: z.int().min(0),
});

const rangedEnemyTuningSchema = meleeEnemyTuningSchema.extend({
  preferredDist: z.number().positive(),
});

const wardenTuningSchema = z.object({
  maxHp: z.int().min(1),
  phase2HpRatio: z.number().gt(0).lt(1),
  radius: z.number().positive(),
  moveSpeed: z.number().positive(),
  phase2SpeedFactor: z.number().positive(),
  aggroRange: z.number().positive(),
  cleaveRange: z.number().positive(),
  cleaveArcDeg: z.number().positive().max(360),
  cleaveWindupSec: z.number().positive(),
  cleaveActiveSec: z.number().positive(),
  cleaveDamage: z.int().min(1),
  volleyWindupSec: z.number().positive(),
  volleyCountP1: z.int().min(1),
  volleyCountP2: z.int().min(1),
  volleySpreadDeg: z.number().positive().max(360),
  volleyDamage: z.int().min(1),
  chargeWindupSec: z.number().positive(),
  chargeSpeed: z.number().positive(),
  chargeActiveSec: z.number().positive(),
  chargeRecoverSec: z.number().positive(),
  chargeDamage: z.int().min(1),
  recoverSecP1: z.number().positive(),
  recoverSecP2: z.number().positive(),
  knockback: z.number().nonnegative(),
  xp: z.int().min(1),
  goldMin: z.int().min(0),
  goldMax: z.int().min(0),
});

export const tuningSchema = z.object({
  tileSize: z.int().min(8),
  zoneCols: z.int().min(10),
  zoneRows: z.int().min(10),
  player: z.object({
    radius: z.number().positive(),
    moveSpeed: z.number().positive(),
    guardMoveFactor: z.number().gt(0).lte(1),
    dashSpeed: z.number().positive(),
    dashDurationSec: z.number().positive(),
    dashCooldownSec: z.number().positive(),
    baseMaxHp: z.int().min(1),
    baseAttack: z.int().min(1),
    swordRange: z.number().positive(),
    swordArcDeg: z.number().positive().max(360),
    swordWindupSec: z.number().positive(),
    swordActiveSec: z.number().positive(),
    swordRecoverSec: z.number().positive(),
    swordKnockback: z.number().nonnegative(),
    parryWindowSec: z.number().positive(),
    parryCooldownSec: z.number().positive(),
    parryStaggerSec: z.number().positive(),
    parryBonusXp: z.int().min(0),
    guardArcDeg: z.number().positive().max(360),
    guardDamageMultiplier: z.number().gte(0).lte(1),
    hurtDurationSec: z.number().positive(),
    invulnAfterHitSec: z.number().positive(),
    interactRadius: z.number().positive(),
    basePotions: z.int().min(0),
    basePotionHeal: z.int().min(1),
    potionCooldownSec: z.number().positive(),
  }),
  progression: z.object({
    xpThresholds: z.array(z.int().min(0)).min(2),
    hpPerLevel: z.int().min(1),
    healOnLevel: z.int().min(0),
    attackPerLevel: z.int().min(1),
    bladeCosts: z.array(z.int().min(1)).min(1),
    bladeAttackBonus: z.int().min(1),
    armorCosts: z.array(z.int().min(1)).min(1),
    armorHpBonus: z.int().min(1),
    armorDefenseBonus: z.int().min(0),
    satchelCosts: z.array(z.int().min(1)).min(1),
    satchelPotionBonus: z.int().min(1),
    satchelHealBonus: z.int().min(0),
  }),
  enemies: z.object({
    goblin: meleeEnemyTuningSchema,
    archer: rangedEnemyTuningSchema,
    skeleton: meleeEnemyTuningSchema,
    sentinel: meleeEnemyTuningSchema,
    warden: wardenTuningSchema,
  }),
  projectiles: z.object({
    arrowSpeed: z.number().positive(),
    arrowRadius: z.number().positive(),
    arrowLifeSec: z.number().positive(),
    shadowBoltSpeed: z.number().positive(),
    shadowBoltRadius: z.number().positive(),
    shadowBoltLifeSec: z.number().positive(),
    reflectedSpeedMultiplier: z.number().positive(),
    reflectedDamageMultiplier: z.number().positive(),
  }),
  juice: z.object({
    hitFlashSec: z.number().positive(),
    hitStopParryFrames: z.int().min(0),
    hitStopBossKillFrames: z.int().min(0),
    traumaPlayerHit: z.number().min(0).max(1),
    traumaParry: z.number().min(0).max(1),
    traumaBossHit: z.number().min(0).max(1),
    traumaBossDeath: z.number().min(0).max(1),
    maxShakePixels: z.number().min(0),
    traumaDecayPerSec: z.number().positive(),
    cameraFollowRate: z.number().positive(),
    calloutDurationSec: z.number().positive(),
    calloutRisePixels: z.number().min(0),
  }),
});

export type GameTuning = z.infer<typeof tuningSchema>;

const pointSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
});

const rectSchema = z.object({
  minX: z.number().finite(),
  minY: z.number().finite(),
  maxX: z.number().finite(),
  maxY: z.number().finite(),
});

export const zonePortalSchema = z.object({
  id: z.string().min(1),
  rect: rectSchema,
  targetZone: zoneIdSchema,
  targetEntry: z.string().min(1),
  requiresCryptGate: z.boolean().optional(),
});
export type ZonePortal = z.infer<typeof zonePortalSchema>;

export const zoneInteractableSchema = z.object({
  id: z.string().min(1),
  kind: interactableKindSchema,
  x: z.number().finite(),
  y: z.number().finite(),
});
export type ZoneInteractable = z.infer<typeof zoneInteractableSchema>;

export const zoneChestSchema = z.object({
  id: z.string().min(1),
  x: z.number().finite(),
  y: z.number().finite(),
  gold: z.int().min(0),
  potions: z.int().min(0),
  grantsCryptKey: z.boolean().optional(),
});
export type ZoneChest = z.infer<typeof zoneChestSchema>;

export const zoneEnemySpawnSchema = z.object({
  spawnId: z.string().min(1),
  kind: enemyKindSchema,
  x: z.number().finite(),
  y: z.number().finite(),
});
export type ZoneEnemySpawn = z.infer<typeof zoneEnemySpawnSchema>;

export const zoneDefSchema = z.object({
  id: zoneIdSchema,
  theme: zoneIdSchema,
  grid: z
    .array(z.string().regex(/^[.,#TWGP]{30}$/, 'Each zone row must be 30 valid tile chars'))
    .length(20),
  playerSpawn: pointSchema,
  entries: z.record(z.string(), pointSchema),
  portals: z.array(zonePortalSchema),
  interactables: z.array(zoneInteractableSchema),
  chests: z.array(zoneChestSchema),
  enemySpawns: z.array(zoneEnemySpawnSchema),
  braziers: z.array(pointSchema),
});
export type ZoneDef = z.infer<typeof zoneDefSchema>;

export const zonesSchema = z.object({
  zones: z.array(zoneDefSchema).length(4),
});
export type ZonesFile = z.infer<typeof zonesSchema>;
