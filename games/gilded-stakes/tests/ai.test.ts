import { Debug, Events, HostClock, Inspector } from '@typeonce/ritmo';
import { Keyboard } from '@typeonce/ritmo-browser';
import {
  assertDeterministicRun,
  assertSnapshotRoundTrip,
  stepFixedTicks,
} from 'brought/testing';
import { describe, expect, it } from 'vitest';
import tuningJson from '../src/data/tuning.json';
import {
  decideBrokerAction,
  FlowIntent,
  type GameRuntime,
  initialMatchState,
  initialTurnState,
  InspectViewState,
  KEY_BINDINGS,
  makeSimulation,
  type MatchStateData,
  setup,
  type TurnPhaseState,
  type TurnStateData,
  TurnIntent,
  update,
} from '../src/sim/index.ts';

function startMatch(seed: number): GameRuntime {
  const runtime = makeSimulation({
    tuning: tuningJson,
    seed,
    keyboard: Keyboard.scripted(KEY_BINDINGS, []),
    debug: Debug.enable({ hostClock: HostClock.test() }),
  });
  expect(runtime.tick(setup).ok).toBe(true);
  Events.send(runtime, FlowIntent, { _tag: 'StartGame' });
  expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
  return runtime;
}

describe('Feature 4 — deterministic Broker AI rival', () => {
  it('banks immediately when pending Vault reaches winGold and chooses winning Vault slot over other lanes', () => {
    const baseMatch = initialMatchState(tuningJson, 1);
    const matchNearWin: MatchStateData = {
      ...baseMatch,
      ai: { ...baseMatch.ai, bankedGold: 40, lockedTier: 30 },
      player: { ...baseMatch.player, bankedGold: 38, lockedTier: 30, shield: 0 },
    };

    const decideTurn: TurnStateData = {
      ...initialTurnState('ai', 4),
      claimedFaces: [5],
      pendingVault: 5,
      vaultCount: 1,
    };
    expect(
      decideBrokerAction(decideTurn, matchNearWin, { _tag: 'DecidePushOrBank' }, tuningJson),
    ).toEqual({ _tag: 'Bank' });

    const choosePhase: TurnPhaseState = {
      _tag: 'ChooseSlot',
      d0: 6,
      d1: 3,
      selectedIndex: 0,
      isDoubles: false,
    };
    const chooseTurn = initialTurnState('ai', 4);
    expect(decideBrokerAction(chooseTurn, matchNearWin, choosePhase, tuningJson)).toEqual({
      _tag: 'AssignLane',
      lane: 'vault',
      dieIndex: 0,
    });
  });

  it('never wastes Raid on a locked-milestone zero-shield player, and prioritizes Raid when player threatens >= 36 Gold with unlocked gold', () => {
    const baseMatch = initialMatchState(tuningJson, 1);
    // Player is sitting exactly at locked Tier 15 with 0 shield -> Raid deals 0 effective damage
    const lockedMatch: MatchStateData = {
      ...baseMatch,
      player: { ...baseMatch.player, bankedGold: 15, lockedTier: 15, shield: 0 },
      ai: { ...baseMatch.ai, bankedGold: 10, lockedTier: 0, shield: 12 },
    };
    const turn = initialTurnState('ai', 4);
    const phase: TurnPhaseState = {
      _tag: 'ChooseSlot',
      d0: 5,
      d1: 4,
      selectedIndex: 0,
      isDoubles: false,
    };
    const safeAction = decideBrokerAction(turn, lockedMatch, phase, tuningJson);
    expect(safeAction._tag).toBe('AssignLane');
    if (safeAction._tag === 'AssignLane') {
      expect(safeAction.lane).not.toBe('raid');
      expect(safeAction.lane).toBe('vault'); // Ward is also maxed at 12
    }

    // Player at 38 Gold (lockedTier 30 -> 8 unlocked Gold, >= oppThreatGold 36): Raid weight 1.35 beats Vault 1.15
    const urgentMatch: MatchStateData = {
      ...baseMatch,
      player: { ...baseMatch.player, bankedGold: 38, lockedTier: 30, shield: 0 },
      ai: { ...baseMatch.ai, bankedGold: 18, lockedTier: 15, shield: 4 },
    };
    const urgentAction = decideBrokerAction(turn, urgentMatch, phase, tuningJson);
    expect(urgentAction).toEqual({
      _tag: 'AssignLane',
      lane: 'raid',
      dieIndex: 0,
    });
  });

  it('uses BustRescue Lucky Coin on high pots (>= 10) and skips on tiny pots', () => {
    const baseMatch = initialMatchState(tuningJson, 1);
    const rescuePhase: TurnPhaseState = { _tag: 'BustRescue', d0: 4, d1: 4 };

    const tinyPotTurn: TurnStateData = {
      ...initialTurnState('ai', 2),
      claimedFaces: [4],
      pendingVault: 4,
      vaultCount: 1,
    };
    expect(decideBrokerAction(tinyPotTurn, baseMatch, rescuePhase, tuningJson)).toEqual({
      _tag: 'AcceptBust',
    });

    const bigPotTurn: TurnStateData = {
      ...initialTurnState('ai', 2),
      claimedFaces: [6, 5],
      pendingVault: 13,
      vaultCount: 2,
    };
    expect(decideBrokerAction(bigPotTurn, baseMatch, rescuePhase, tuningJson)).toEqual({
      _tag: 'UseLuckyCoin',
    });
  });

  it('paces Broker actions on Clock.deadline and freezes AI pacing cleanly during Pause', () => {
    const runtime = startMatch(20261228);
    // Player takes a quick 1-roll turn and banks to hand turn to AI
    Events.send(runtime, TurnIntent, { side: 'player', action: { _tag: 'Roll' } });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    Events.send(runtime, TurnIntent, { side: 'player', action: { _tag: 'AssignLane', lane: 'vault' } });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    Events.send(runtime, TurnIntent, { side: 'player', action: { _tag: 'Bank' } });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);

    let view = Inspector.run(runtime, InspectViewState);
    expect(view.turn.activeSide).toBe('ai');
    expect(view.turnPhase._tag).toBe('ReadyToRoll');
    expect(view.turn.aiNextActionAt).not.toBeNull();

    // Advance 10 ticks (< 27 ticks = 0.45s): AI must still be waiting in ReadyToRoll
    expect(stepFixedTicks(runtime, update, 10).ok).toBe(true);
    view = Inspector.run(runtime, InspectViewState);
    expect(view.turnPhase._tag).toBe('ReadyToRoll');

    // Pause for 60 ticks: AI MUST NOT act while paused
    Events.send(runtime, FlowIntent, { _tag: 'TogglePause' });
    expect(stepFixedTicks(runtime, update, 60).ok).toBe(true);
    view = Inspector.run(runtime, InspectViewState);
    expect(view.flow._tag).toBe('Paused');
    expect(view.turnPhase._tag).toBe('ReadyToRoll');

    // Snapshot round-trip mid-AI-turn (paused)
    const pausedRt = assertSnapshotRoundTrip(runtime);
    expect(pausedRt.checksumBefore).toBe(pausedRt.checksumAfter);

    // Resume and advance remaining ticks -> AI rolls cleanly!
    Events.send(runtime, FlowIntent, { _tag: 'TogglePause' });
    expect(stepFixedTicks(runtime, update, 20).ok).toBe(true);
    view = Inspector.run(runtime, InspectViewState);
    expect(view.flow._tag).toBe('Playing');
    expect(view.turnPhase._tag).toBe('ChooseSlot');

    // Snapshot round-trip mid-AI-turn (playing, ChooseSlot)
    const activeRt = assertSnapshotRoundTrip(runtime);
    expect(activeRt.checksumBefore).toBe(activeRt.checksumAfter);
  });

  it('completes full multi-turn matches to GameOver without deadlocks across 10 seeds and replays bit-identically', () => {
    const seeds = [101, 202, 303, 404, 505, 606, 707, 808, 909, 1010];

    for (const seed of seeds) {
      const runtime = startMatch(seed);
      let ticks = 0;
      const maxTicks = 24000;

      while (ticks < maxTicks) {
        const view = Inspector.run(runtime, InspectViewState);
        if (view.flow._tag === 'GameOver') break;

        if (view.turn.activeSide === 'player') {
          // Drive player with the same legal decision function to simulate complete games quickly
          const action = decideBrokerAction(view.turn, view.match, view.turnPhase, tuningJson);
          Events.send(runtime, TurnIntent, { side: 'player', action });
        }
        expect(runtime.tick(update).ok).toBe(true);
        ticks += 1;
      }

      const end = Inspector.run(runtime, InspectViewState);
      expect(end.flow._tag).toBe('GameOver');
      if (end.flow._tag === 'GameOver') {
        const winningGold = end.flow.winner === 'player' ? end.flow.playerGold : end.flow.aiGold;
        expect(winningGold).toBeGreaterThanOrEqual(tuningJson.winGold);
      }
    }

    // Determinism check over a full AI + scripted player match
    const detReport = assertDeterministicRun({
      createRuntime: () => startMatch(505),
      ticks: 400,
      step: (rt) => {
        const view = Inspector.run(rt, InspectViewState);
        if (view.flow._tag === 'Playing' && view.turn.activeSide === 'player') {
          const action = decideBrokerAction(view.turn, view.match, view.turnPhase, tuningJson);
          Events.send(rt, TurnIntent, { side: 'player', action });
        }
        return rt.tick(update);
      },
      checkEveryTick: true,
      verifySnapshotRoundTrip: true,
    });
    expect(detReport.deterministic).toBe(true);
  });
});
