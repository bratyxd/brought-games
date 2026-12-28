import {
  computeEffectiveRaid,
  computeLaneGain,
  isFaceValid,
  opponentOf,
  seatOf,
} from './rules.ts';
import type {
  DieSlot,
  LaneId,
  MatchStateData,
  SeatState,
  TurnIntentAction,
  TurnPhaseState,
  TurnStateData,
} from './schema.ts';
import { lockedTierFor, type TuningData } from './tuning.ts';

const LANE_ORDER: readonly LaneId[] = ['vault', 'raid', 'ward'];

function lanePriority(lane: LaneId): number {
  if (lane === 'vault') return 3;
  if (lane === 'raid') return 2;
  return 1;
}

export function computeAiPotValue(
  turn: TurnStateData,
  me: SeatState,
  opp: SeatState,
  tuning: TuningData,
): number {
  const ai = tuning.ai;
  const effectivePendingWard = Math.max(
    0,
    Math.min(tuning.maxShield, me.shield + turn.pendingWard) - me.shield,
  );
  const effectivePendingRaid = computeEffectiveRaid(turn.pendingRaid, opp).effectiveTotal;
  const locksNewMilestone =
    lockedTierFor(me.bankedGold + turn.pendingVault, tuning.milestones) > me.lockedTier;

  return (
    turn.pendingVault * ai.vaultWeight +
    effectivePendingWard * ai.wardBaseWeight +
    effectivePendingRaid * ai.raidBaseWeight +
    (locksNewMilestone ? ai.milestoneLockBonus : 0)
  );
}

/**
 * Pure deterministic decision engine for "The Broker" AI rival.
 * Zero Math.random(), zero float trig/pow, deterministic tie-breaking,
 * and exact 36-pair 2d6 EV math for Push vs. Bank.
 */
export function decideBrokerAction(
  turn: TurnStateData,
  match: MatchStateData,
  phase: TurnPhaseState,
  tuning: TuningData,
): TurnIntentAction {
  const ai = tuning.ai;
  const me = seatOf(match, turn.activeSide);
  const opp = seatOf(match, opponentOf(turn.activeSide));

  if (phase._tag === 'ReadyToRoll') {
    return { _tag: 'Roll' };
  }

  if (phase._tag === 'BustRescue') {
    if (!turn.coinUsedThisRoll && me.luckyCoins > 0) {
      const potValue = computeAiPotValue(turn, me, opp, tuning);
      const trailingOrUrgent =
        opp.bankedGold >= ai.oppThreatGold || opp.bankedGold - me.bankedGold >= ai.trailMargin;
      const threshold = trailingOrUrgent
        ? ai.rescueThresholdTrailing
        : ai.rescueThresholdNormal;
      if (potValue >= threshold) {
        return { _tag: 'UseLuckyCoin' };
      }
    }
    return { _tag: 'AcceptBust' };
  }

  if (phase._tag === 'ChooseSlot') {
    const validIndices: DieSlot[] = [];
    if (phase.isDoubles) {
      validIndices.push(0);
    } else {
      if (isFaceValid(phase.d0, turn.claimedFaces)) validIndices.push(0);
      if (isFaceValid(phase.d1, turn.claimedFaces)) validIndices.push(1);
    }

    const currentProjectedGold = me.bankedGold + turn.pendingVault;
    const currentProjectedTier = Math.max(
      me.lockedTier,
      lockedTierFor(currentProjectedGold, tuning.milestones),
    );
    const myExposedGold = Math.max(
      me.bankedGold - me.lockedTier,
      currentProjectedGold - currentProjectedTier,
    );
    const oppUnlocked = Math.max(0, opp.bankedGold - opp.lockedTier);
    const oppUrgentThreat =
      opp.bankedGold >= ai.oppThreatGold || oppUnlocked >= ai.oppHighUnlockedGold;
    const isSixthFace = turn.claimedFaces.length === 5;
    const sweepGold = isSixthFace ? tuning.crownSweepBonus : 0;

    let bestScore = -1_000_000;
    let bestPip = 0;
    let bestLane: LaneId = 'vault';
    let bestDieIndex: DieSlot = validIndices[0] ?? 0;
    let bestValidPip = 0;

    for (let i = 0; i < validIndices.length; i++) {
      const dieIndex = validIndices[i]!;
      const pip = dieIndex === 0 ? phase.d0 : phase.d1;
      if (pip > bestValidPip) bestValidPip = pip;

      for (let j = 0; j < LANE_ORDER.length; j++) {
        const lane = LANE_ORDER[j]!;
        const calc = computeLaneGain(lane, pip, phase.isDoubles, turn, match, tuning);
        let score = 0;

        if (lane === 'vault') {
          const projectedGold = currentProjectedGold + calc.gain + sweepGold;
          const projectedTier = lockedTierFor(projectedGold, tuning.milestones);
          const locksNewMilestone = projectedTier > currentProjectedTier;
          score =
            calc.gain * ai.vaultWeight +
            (projectedGold >= tuning.winGold ? ai.immediateWinScore : 0) +
            (locksNewMilestone ? ai.milestoneLockBonus : 0);
        } else if (lane === 'ward') {
          const usefulShield = calc.effectiveDelta;
          const sweepWin =
            isSixthFace && currentProjectedGold + sweepGold >= tuning.winGold
              ? ai.immediateWinScore
              : 0;
          score =
            (usefulShield <= 0
              ? ai.wastedWardPenalty
              : usefulShield *
                (myExposedGold >= ai.highExposureThreshold
                  ? ai.wardExposedWeight
                  : ai.wardBaseWeight)) + sweepWin;
        } else {
          const effectiveNewDamage = calc.effectiveDelta;
          const sweepWin =
            isSixthFace && currentProjectedGold + sweepGold >= tuning.winGold
              ? ai.immediateWinScore
              : 0;
          score =
            (effectiveNewDamage <= 0
              ? ai.wastedRaidPenalty
              : effectiveNewDamage *
                (oppUrgentThreat ? ai.raidUrgentWeight : ai.raidBaseWeight)) + sweepWin;
        }

        const better =
          score > bestScore ||
          (score === bestScore &&
            (pip > bestPip ||
              (pip === bestPip &&
                (lanePriority(lane) > lanePriority(bestLane) ||
                  (lane === bestLane && dieIndex < bestDieIndex)))));

        if (better) {
          bestScore = score;
          bestPip = pip;
          bestLane = lane;
          bestDieIndex = dieIndex;
        }
      }
    }

    const projectedWin = bestScore >= ai.immediateWinScore;
    if (
      !turn.coinUsedThisRoll &&
      me.luckyCoins > 0 &&
      opp.bankedGold >= ai.oppThreatGold &&
      bestValidPip <= ai.desperateRerollMaxPip &&
      !projectedWin
    ) {
      return { _tag: 'UseLuckyCoin' };
    }

    return {
      _tag: 'AssignLane',
      lane: bestLane,
      dieIndex: bestDieIndex,
    };
  }

  // DecidePushOrBank
  if (me.bankedGold + turn.pendingVault >= tuning.winGold) {
    return { _tag: 'Bank' };
  }

  let safePairs = 0;
  let sumBestPip = 0;
  for (let a = 1; a <= 6; a++) {
    const va = isFaceValid(a, turn.claimedFaces);
    for (let b = 1; b <= 6; b++) {
      const vb = isFaceValid(b, turn.claimedFaces);
      if (va || vb) {
        safePairs += 1;
        const maxPip = va && vb ? (a >= b ? a : b) : va ? a : b;
        const surge = va && vb && a === b ? tuning.doublesSurgeBonus : 0;
        sumBestPip += maxPip + surge;
      }
    }
  }

  if (safePairs === 0) {
    return { _tag: 'Bank' };
  }

  const pBust = (36 - safePairs) / 36;
  const expectedBestPip = sumBestPip / safePairs;
  const expectedNextGain =
    expectedBestPip + (turn.vaultCount > 0 ? tuning.vaultChainBonusPerExtra * 0.5 : 0);

  const potValue = computeAiPotValue(turn, me, opp, tuning);
  const locksNewMilestone =
    lockedTierFor(me.bankedGold + turn.pendingVault, tuning.milestones) > me.lockedTier;

  let riskAversion = ai.riskAversionEven;
  if (locksNewMilestone || me.bankedGold - opp.bankedGold >= ai.leadMargin) {
    riskAversion = ai.riskAversionLeading;
  } else if (
    opp.bankedGold >= ai.oppThreatGold ||
    opp.bankedGold - me.bankedGold >= ai.trailMargin
  ) {
    riskAversion = ai.riskAversionTrailing;
  }

  if ((1 - pBust) * expectedNextGain > pBust * potValue * riskAversion) {
    return { _tag: 'Push' };
  }
  return { _tag: 'Bank' };
}
