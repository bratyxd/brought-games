import type { Transform2DData } from 'brought/core';
import type {
  DieSlot,
  DieVisualData,
  LaneId,
  MatchStateData,
  SeatState,
  Side,
  TurnPhaseState,
  TurnStateData,
} from './schema.ts';
import type { BoardTuning, TuningData } from './tuning.ts';

export interface LaneGainCalculation {
  readonly lane: LaneId;
  readonly gain: number;
  readonly chainBonus: number;
  readonly doublesBonus: number;
  readonly effectiveDelta: number;
}

export interface EffectiveRaidResult {
  readonly shieldBroken: number;
  readonly goldDrained: number;
  readonly effectiveTotal: number;
}

export function opponentOf(side: Side): Side {
  return side === 'player' ? 'ai' : 'player';
}

export function seatOf(match: MatchStateData, side: Side): SeatState {
  return side === 'player' ? match.player : match.ai;
}

export function withUpdatedSeats(
  match: MatchStateData,
  side: Side,
  nextSeat: SeatState,
  nextOpponent: SeatState,
): MatchStateData {
  if (side === 'player') {
    return {
      player: nextSeat,
      ai: nextOpponent,
      matchIndex: match.matchIndex,
    };
  }
  return {
    player: nextOpponent,
    ai: nextSeat,
    matchIndex: match.matchIndex,
  };
}

export function isFaceValid(face: number, claimedFaces: readonly number[]): boolean {
  for (let i = 0; i < claimedFaces.length; i++) {
    if (claimedFaces[i] === face) return false;
  }
  return true;
}

export function computeBustChancePercent(claimedCount: number): number {
  const clamped = Math.max(0, Math.min(6, claimedCount));
  return Math.round(((clamped * clamped) / 36) * 100);
}

export function computeEffectiveRaid(
  pendingRaid: number,
  opponent: SeatState,
): EffectiveRaidResult {
  if (pendingRaid <= 0) {
    return { shieldBroken: 0, goldDrained: 0, effectiveTotal: 0 };
  }
  const shieldBroken = Math.min(opponent.shield, pendingRaid);
  const leftover = pendingRaid - shieldBroken;
  const oppUnlocked = Math.max(0, opponent.bankedGold - opponent.lockedTier);
  const goldDrained = Math.min(oppUnlocked, leftover);
  return {
    shieldBroken,
    goldDrained,
    effectiveTotal: shieldBroken + goldDrained,
  };
}

export function computeLaneGain(
  lane: LaneId,
  pip: number,
  isDoubles: boolean,
  turn: TurnStateData,
  match: MatchStateData,
  tuning: TuningData,
): LaneGainCalculation {
  const doublesBonus = isDoubles ? tuning.doublesSurgeBonus : 0;
  const activeSeat = seatOf(match, turn.activeSide);
  const opponentSeat = seatOf(match, opponentOf(turn.activeSide));

  if (lane === 'vault') {
    const chainBonus = tuning.vaultChainBonusPerExtra * turn.vaultCount;
    const gain = pip + chainBonus + doublesBonus;
    return { lane, gain, chainBonus, doublesBonus, effectiveDelta: gain };
  }

  if (lane === 'ward') {
    const chainBonus = 0;
    const gain = pip + doublesBonus;
    const beforeShield = Math.min(tuning.maxShield, activeSeat.shield + turn.pendingWard);
    const afterShield = Math.min(tuning.maxShield, activeSeat.shield + turn.pendingWard + gain);
    return {
      lane,
      gain,
      chainBonus,
      doublesBonus,
      effectiveDelta: Math.max(0, afterShield - beforeShield),
    };
  }

  // Raid lane
  const chainBonus = tuning.raidChainBonusPerExtra * turn.raidCount;
  const gain = pip + chainBonus + doublesBonus;
  const beforeRaid = computeEffectiveRaid(turn.pendingRaid, opponentSeat).effectiveTotal;
  const afterRaid = computeEffectiveRaid(turn.pendingRaid + gain, opponentSeat).effectiveTotal;
  return {
    lane,
    gain,
    chainBonus,
    doublesBonus,
    effectiveDelta: Math.max(0, afterRaid - beforeRaid),
  };
}

export function computeTurnPreviews(
  turn: TurnStateData,
  match: MatchStateData,
  phase: TurnPhaseState,
  tuning: TuningData,
): Readonly<Record<LaneId, LaneGainCalculation>> | null {
  if (phase._tag !== 'ChooseSlot') {
    return null;
  }
  const pip = phase.selectedIndex === 0 ? phase.d0 : phase.d1;
  return {
    vault: computeLaneGain('vault', pip, phase.isDoubles, turn, match, tuning),
    ward: computeLaneGain('ward', pip, phase.isDoubles, turn, match, tuning),
    raid: computeLaneGain('raid', pip, phase.isDoubles, turn, match, tuning),
  };
}

export function initialSeatState(tuning: TuningData): SeatState {
  return {
    bankedGold: 0,
    lockedTier: 0,
    shield: 0,
    luckyCoins: tuning.startingLuckyCoins,
    raidsDealt: 0,
    bustCount: 0,
    crownSweeps: 0,
  };
}

export function initialMatchState(tuning: TuningData, matchIndex = 1): MatchStateData {
  return {
    player: initialSeatState(tuning),
    ai: initialSeatState(tuning),
    matchIndex,
  };
}

export function initialTurnState(
  activeSide: Side = 'player',
  turnNumber = 1,
): TurnStateData {
  return {
    activeSide,
    turnNumber,
    claimedFaces: [],
    pendingVault: 0,
    vaultCount: 0,
    pendingWard: 0,
    wardCount: 0,
    pendingRaid: 0,
    raidCount: 0,
    coinUsedThisRoll: false,
    rollSerial: 0,
    aiNextActionAt: null,
    lastSummary: null,
  };
}

export function dieRestPosition(slot: DieSlot, board: BoardTuning): { readonly x: number; readonly y: number } {
  return {
    x: slot === 0 ? -board.dieSpacingX * 0.5 : board.dieSpacingX * 0.5,
    y: board.dieTrayY,
  };
}

export function dieRestTransform(slot: DieSlot, board: BoardTuning): Transform2DData {
  const pos = dieRestPosition(slot, board);
  return {
    x: pos.x,
    y: pos.y,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
  };
}

export function laneCenterX(lane: LaneId, board: BoardTuning): number {
  if (lane === 'vault') return -board.laneSpacingX;
  if (lane === 'raid') return board.laneSpacingX;
  return 0;
}

export function laneTokenPosition(
  lane: LaneId,
  slotIndex: number,
  board: BoardTuning,
): { readonly x: number; readonly y: number } {
  return {
    x: laneCenterX(lane, board) + board.laneTokenStartOffsetX + slotIndex * board.laneTokenStepX,
    y: board.laneY + board.laneTokenOffsetY,
  };
}

export function laneTokenTransform(
  lane: LaneId,
  slotIndex: number,
  board: BoardTuning,
): Transform2DData {
  const pos = laneTokenPosition(lane, slotIndex, board);
  return {
    x: pos.x,
    y: pos.y,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
  };
}

export function hiddenDieVisual(): DieVisualData {
  return {
    face: 1,
    visible: false,
    valid: false,
    selected: false,
    isDoubles: false,
    ownerSide: 'player',
    rollSerial: 0,
  };
}
