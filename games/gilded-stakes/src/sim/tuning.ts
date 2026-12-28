import { z } from 'zod';

const aiTuningSchema = z.object({
  stepSeconds: z.number().finite().min(1 / 60).max(5),
  immediateWinScore: z.number().finite().min(1),
  milestoneLockBonus: z.number().finite().min(0),
  vaultWeight: z.number().finite().min(0),
  wardBaseWeight: z.number().finite().min(0),
  wardExposedWeight: z.number().finite().min(0),
  highExposureThreshold: z.int().min(0),
  wastedWardPenalty: z.number().finite().max(0),
  raidBaseWeight: z.number().finite().min(0),
  raidUrgentWeight: z.number().finite().min(0),
  wastedRaidPenalty: z.number().finite().max(0),
  oppThreatGold: z.int().min(1),
  oppHighUnlockedGold: z.int().min(1),
  leadMargin: z.int().min(1),
  trailMargin: z.int().min(1),
  riskAversionLeading: z.number().finite().min(0.1),
  riskAversionEven: z.number().finite().min(0.1),
  riskAversionTrailing: z.number().finite().min(0.1),
  rescueThresholdNormal: z.number().finite().min(0),
  rescueThresholdTrailing: z.number().finite().min(0),
  desperateRerollMaxPip: z.int().min(1).max(6),
});

const boardTuningSchema = z.object({
  logicalWidth: z.int().min(320),
  logicalHeight: z.int().min(240),
  dieSpacingX: z.number().finite().min(16),
  dieTrayY: z.number().finite(),
  laneY: z.number().finite(),
  laneSpacingX: z.number().finite().min(60),
  laneTokenStartOffsetX: z.number().finite(),
  laneTokenStepX: z.number().finite().min(4),
  laneTokenOffsetY: z.number().finite(),
});

const juiceTuningSchema = z.object({
  rollTweenSeconds: z.number().finite().min(1 / 60).max(2),
  slotTweenSeconds: z.number().finite().min(1 / 60).max(2),
  bankFlashSeconds: z.number().finite().min(1 / 60).max(2),
  raidKickPixels: z.number().finite().min(0).max(32),
  bustKickPixels: z.number().finite().min(0).max(32),
  traumaDecayPerSecond: z.number().finite().min(0.5).max(30),
  calloutSeconds: z.number().finite().min(0.1).max(3),
  calloutDriftPixels: z.number().finite().min(0).max(120),
  particlesBank: z.int().min(0).max(48),
  particlesMilestone: z.int().min(0).max(48),
  particlesRaid: z.int().min(0).max(48),
  particlesCrownSweep: z.int().min(0).max(48),
  pitchJitter: z.number().finite().min(0).max(0.25),
});

export const tuningSchema = z
  .object({
    winGold: z.int().min(1),
    milestones: z.array(z.int().min(1)).max(8).readonly(),
    maxShield: z.int().min(0),
    startingLuckyCoins: z.int().min(0).max(10),
    vaultChainBonusPerExtra: z.int().min(0),
    raidChainBonusPerExtra: z.int().min(0),
    doublesSurgeBonus: z.int().min(0),
    crownSweepBonus: z.int().min(0),
    defaultSeed: z.int().min(0).max(0xffffffff),
    ai: aiTuningSchema,
    board: boardTuningSchema,
    juice: juiceTuningSchema,
  })
  .refine(
    (cfg) => {
      for (let i = 0; i < cfg.milestones.length; i++) {
        const cur = cfg.milestones[i]!;
        if (cur >= cfg.winGold) return false;
        if (i > 0 && cur <= cfg.milestones[i - 1]!) return false;
      }
      return true;
    },
    { message: 'milestones must be strictly ascending and strictly less than winGold' },
  );

export type TuningData = z.infer<typeof tuningSchema>;
export type BoardTuning = TuningData['board'];

/**
 * Returns the highest locked Vault Tier milestone reached for a banked gold total,
 * or 0 if no milestone has been reached.
 */
export function lockedTierFor(gold: number, milestones: readonly number[]): number {
  let highest = 0;
  for (let i = 0; i < milestones.length; i++) {
    const tier = milestones[i]!;
    if (gold >= tier && tier > highest) {
      highest = tier;
    }
  }
  return highest;
}
