import { Debug, Events, HostClock, Inspector, Random } from '@typeonce/ritmo';
import { Keyboard } from '@typeonce/ritmo-browser';
import {
  assertDeterministicRun,
  assertSnapshotRoundTrip,
  stepFixedTicks,
} from 'brought/testing';
import { describe, expect, it } from 'vitest';
import tuningJson from '../src/data/tuning.json';
import {
  FlowIntent,
  type GameRuntime,
  InspectViewState,
  KEY_BINDINGS,
  makeSimulation,
  setup,
  type Side,
  type TuningData,
  TurnEvent,
  TurnIntent,
  type TurnIntentAction,
  update,
} from '../src/sim/index.ts';

function startMatch(seed: number, tuningOverrides: Partial<TuningData> = {}): GameRuntime {
  const tuning: TuningData = { ...tuningJson, ...tuningOverrides };
  const runtime = makeSimulation({
    tuning,
    seed,
    keyboard: Keyboard.scripted(KEY_BINDINGS, []),
    debug: Debug.enable({ hostClock: HostClock.test() }),
  });
  expect(runtime.tick(setup).ok).toBe(true);
  Events.send(runtime, FlowIntent, { _tag: 'StartGame' });
  expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
  return runtime;
}

function sendTurn(runtime: GameRuntime, side: Side, action: TurnIntentAction): void {
  Events.send(runtime, TurnIntent, { side, action });
  expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
}

function findSeed(
  predicate: (rolls: readonly (readonly [number, number])[]) => boolean,
  rollCount: number,
): number {
  for (let seed = 1; seed < 300000; seed++) {
    const rng = Random.make(seed);
    const rolls: Array<readonly [number, number]> = [];
    for (let i = 0; i < rollCount; i++) {
      rolls.push([rng.integer(1, 7), rng.integer(1, 7)]);
    }
    if (predicate(rolls)) return seed;
  }
  throw new Error('Could not find matching deterministic seed');
}

describe('Feature 3 — bust rescue, lucky coins, and crown sweep', () => {
  it('busts immediately when no Lucky Coins remain and forfeits all unbanked pending totals', () => {
    // Roll 0: has face 4 -> claim 4 into Vault
    // Roll 1: (4, 4) -> immediate bust when startingLuckyCoins = 0
    const seed = findSeed(
      ([r0, r1]) => r0![0] === 4 && r0![1] !== 4 && r1![0] === 4 && r1![1] === 4,
      2,
    );
    const runtime = startMatch(seed, { startingLuckyCoins: 0 });
    const events = Events.reader(runtime, TurnEvent);

    sendTurn(runtime, 'player', { _tag: 'Roll' });
    sendTurn(runtime, 'player', { _tag: 'AssignLane', lane: 'vault', dieIndex: 0 }); // +4 pending
    expect(Inspector.run(runtime, InspectViewState).turn.pendingVault).toBe(4);

    sendTurn(runtime, 'player', { _tag: 'Push' });
    const view = Inspector.run(runtime, InspectViewState);
    expect(view.turnPhase._tag).toBe('ReadyToRoll');
    expect(view.turn.activeSide).toBe('ai');
    expect(view.turn.turnNumber).toBe(2);
    expect(view.turn.pendingVault).toBe(0);
    expect(view.match.player.bankedGold).toBe(0);
    expect(view.match.player.bustCount).toBe(1);
    expect(view.laneTokens).toHaveLength(0);

    const busted = events.take().find((e) => e.value._tag === 'TurnBusted');
    expect(busted?.value).toEqual({
      _tag: 'TurnBusted',
      side: 'player',
      lostVault: 4,
      lostWard: 0,
      lostRaid: 0,
    });
    events.close();
  });

  it('offers BustRescue with Lucky Coin, round-trips cleanly mid-rescue, and recovers via UseLuckyCoin', () => {
    // Roll 0: (6, 2) -> slot 6
    // Roll 1: (6, 6) -> BustRescue!
    // Roll 2 (coin rescue): (5, 3) -> recovers into ChooseSlot with 6 still claimed!
    const seed = findSeed(
      ([r0, r1, r2]) =>
        r0![0] === 6 &&
        r0![1] === 2 &&
        r1![0] === 6 &&
        r1![1] === 6 &&
        r2![0] === 5 &&
        r2![1] === 3,
      3,
    );
    const runtime = startMatch(seed);
    const events = Events.reader(runtime, TurnEvent);

    sendTurn(runtime, 'player', { _tag: 'Roll' });
    sendTurn(runtime, 'player', { _tag: 'AssignLane', lane: 'vault', dieIndex: 0 }); // +6 pending
    sendTurn(runtime, 'player', { _tag: 'Push' });

    let view = Inspector.run(runtime, InspectViewState);
    expect(view.turnPhase).toEqual({ _tag: 'BustRescue', d0: 6, d1: 6 });
    expect(view.dice[0]!.visual.visible).toBe(true);
    expect(view.dice[0]!.visual.valid).toBe(false);
    expect(view.dice[1]!.visual.valid).toBe(false);

    // Snapshot round-trip during BustRescue
    const rtReport = assertSnapshotRoundTrip(runtime);
    expect(rtReport.checksumBefore).toBe(rtReport.checksumAfter);

    // Spend Lucky Coin to rescue
    sendTurn(runtime, 'player', { _tag: 'UseLuckyCoin' });
    view = Inspector.run(runtime, InspectViewState);
    expect(view.turnPhase).toEqual({
      _tag: 'ChooseSlot',
      d0: 5,
      d1: 3,
      selectedIndex: 0,
      isDoubles: false,
    });
    expect(view.match.player.luckyCoins).toBe(1);
    expect(view.turn.coinUsedThisRoll).toBe(true);
    expect(view.turn.pendingVault).toBe(6);
    expect(view.turn.claimedFaces).toEqual([6]);
    expect(view.turn.lastSummary).toEqual({
      _tag: 'CoinReroll',
      side: 'player',
      wasRescue: true,
    });

    // Attempting a second coin on the same roll must be rejected
    sendTurn(runtime, 'player', { _tag: 'UseLuckyCoin' });
    expect(Inspector.run(runtime, InspectViewState).match.player.luckyCoins).toBe(1);

    const coinSpent = events.take().find((e) => e.value._tag === 'CoinSpent');
    expect(coinSpent?.value).toEqual({
      _tag: 'CoinSpent',
      side: 'player',
      wasRescue: true,
      coinsRemaining: 1,
    });
    events.close();
  });

  it('enforces max 1 Lucky Coin per roll when a BustRescue reroll also busts', () => {
    // Roll 0: claim 3; Roll 1: (3, 3) -> BustRescue; Roll 2 (coin): (3, 3) -> immediate Bust despite 1 coin remaining!
    const seed = findSeed(
      ([r0, r1, r2]) =>
        r0![0] === 3 &&
        r0![1] !== 3 &&
        r1![0] === 3 &&
        r1![1] === 3 &&
        r2![0] === 3 &&
        r2![1] === 3,
      3,
    );
    const runtime = startMatch(seed); // starts with 2 coins

    sendTurn(runtime, 'player', { _tag: 'Roll' });
    sendTurn(runtime, 'player', { _tag: 'AssignLane', lane: 'vault', dieIndex: 0 });
    sendTurn(runtime, 'player', { _tag: 'Push' });
    expect(Inspector.run(runtime, InspectViewState).turnPhase._tag).toBe('BustRescue');

    sendTurn(runtime, 'player', { _tag: 'UseLuckyCoin' });
    const view = Inspector.run(runtime, InspectViewState);
    expect(view.turnPhase._tag).toBe('ReadyToRoll');
    expect(view.turn.activeSide).toBe('ai');
    expect(view.match.player.luckyCoins).toBe(1); // 2nd coin preserved, never offered twice on one roll
    expect(view.match.player.bustCount).toBe(1);
    expect(view.match.player.bankedGold).toBe(0);
  });

  it('allows AcceptBust in BustRescue without spending a Lucky Coin and allows pre-slot reroll in ChooseSlot', () => {
    const acceptSeed = findSeed(
      ([r0, r1]) => r0![0] === 2 && r0![1] !== 2 && r1![0] === 2 && r1![1] === 2,
      2,
    );
    const rtAccept = startMatch(acceptSeed);
    sendTurn(rtAccept, 'player', { _tag: 'Roll' });
    sendTurn(rtAccept, 'player', { _tag: 'AssignLane', lane: 'ward', dieIndex: 0 });
    sendTurn(rtAccept, 'player', { _tag: 'Push' });
    expect(Inspector.run(rtAccept, InspectViewState).turnPhase._tag).toBe('BustRescue');

    sendTurn(rtAccept, 'player', { _tag: 'AcceptBust' });
    const afterAccept = Inspector.run(rtAccept, InspectViewState);
    expect(afterAccept.turnPhase._tag).toBe('ReadyToRoll');
    expect(afterAccept.turn.activeSide).toBe('ai');
    expect(afterAccept.match.player.luckyCoins).toBe(2); // Coin saved!
    expect(afterAccept.match.player.shield).toBe(0);

    // Pre-slot ChooseSlot -> UseLuckyCoin reroll
    const rerollSeed = findSeed(
      ([r0, r1]) => r0![0] === 1 && r0![1] === 2 && r1![0] === 6 && r1![1] === 6,
      2,
    );
    const rtReroll = startMatch(rerollSeed);
    sendTurn(rtReroll, 'player', { _tag: 'Roll' });
    expect(Inspector.run(rtReroll, InspectViewState).turnPhase).toEqual({
      _tag: 'ChooseSlot',
      d0: 1,
      d1: 2,
      selectedIndex: 0,
      isDoubles: false,
    });

    sendTurn(rtReroll, 'player', { _tag: 'UseLuckyCoin' });
    const afterReroll = Inspector.run(rtReroll, InspectViewState);
    expect(afterReroll.turnPhase).toEqual({
      _tag: 'ChooseSlot',
      d0: 6,
      d1: 6,
      selectedIndex: 0,
      isDoubles: true,
    });
    expect(afterReroll.match.player.luckyCoins).toBe(1);
    expect(afterReroll.turn.coinUsedThisRoll).toBe(true);
    expect(afterReroll.turn.lastSummary).toEqual({
      _tag: 'CoinReroll',
      side: 'player',
      wasRescue: false,
    });
  });

  it('triggers Crown Sweep (+10 Gold jackpot + auto-bank + win check) when claiming all 6 unique faces', () => {
    const hasNonDoublesFace = (r: readonly [number, number], face: number): boolean =>
      r[0] !== r[1] && (r[0] === face || r[1] === face);

    // 6 consecutive non-doubles rolls containing faces 1, 2, 3, 4, 5, 6 in order
    const seed = findSeed(
      ([r0, r1, r2, r3, r4, r5]) =>
        hasNonDoublesFace(r0!, 1) &&
        hasNonDoublesFace(r1!, 2) &&
        hasNonDoublesFace(r2!, 3) &&
        hasNonDoublesFace(r3!, 4) &&
        hasNonDoublesFace(r4!, 5) &&
        hasNonDoublesFace(r5!, 6),
      6,
    );

    const pickFace = (rt: GameRuntime, face: number): 0 | 1 => {
      const phase = Inspector.run(rt, InspectViewState).turnPhase;
      if (phase._tag !== 'ChooseSlot') throw new Error(`Expected ChooseSlot, got ${phase._tag}`);
      return phase.d0 === face ? 0 : 1;
    };

    const runtime = startMatch(seed);
    const events = Events.reader(runtime, TurnEvent);

    // Slot 1..5 into Vault:
    // 1 (+0) = 1
    // 2 (+2) = 4 -> 5
    // 3 (+4) = 7 -> 12
    // 4 (+6) = 10 -> 22
    // 5 (+8) = 13 -> 35
    // Slot 6 into Ward (+6 shield) + Crown Sweep (+10 Gold -> 35 + 10 = 45 -> instant WIN!)
    sendTurn(runtime, 'player', { _tag: 'Roll' });
    sendTurn(runtime, 'player', { _tag: 'AssignLane', lane: 'vault', dieIndex: pickFace(runtime, 1) });
    for (const face of [2, 3, 4, 5]) {
      sendTurn(runtime, 'player', { _tag: 'Push' });
      sendTurn(runtime, 'player', {
        _tag: 'AssignLane',
        lane: 'vault',
        dieIndex: pickFace(runtime, face),
      });
    }
    sendTurn(runtime, 'player', { _tag: 'Push' });
    sendTurn(runtime, 'player', { _tag: 'AssignLane', lane: 'ward', dieIndex: pickFace(runtime, 6) });

    const view = Inspector.run(runtime, InspectViewState);
    expect(view.flow).toEqual({
      _tag: 'GameOver',
      winner: 'player',
      playerGold: 45,
      aiGold: 0,
      turns: 1,
    });
    expect(view.match.player.lockedTier).toBe(30);
    expect(view.match.player.shield).toBe(6);
    expect(view.match.player.crownSweeps).toBe(1);
    expect(view.laneTokens).toHaveLength(0);

    const evList = events.take().map((e) => e.value._tag);
    expect(evList).toContain('CrownSweep');
    expect(evList).toContain('TurnBanked');
    expect(evList).toContain('MilestoneLocked');
    expect(evList).toContain('MatchEnded');
    events.close();

    // Determinism check across Crown Sweep run
    const report = assertDeterministicRun({
      createRuntime: () => startMatch(seed),
      ticks: 13,
      step: (rt, tick) => {
        if (tick === 0) Events.send(rt, TurnIntent, { side: 'player', action: { _tag: 'Roll' } });
        else if (tick === 1) Events.send(rt, TurnIntent, { side: 'player', action: { _tag: 'AssignLane', lane: 'vault', dieIndex: pickFace(rt, 1) } });
        else if (tick === 2) Events.send(rt, TurnIntent, { side: 'player', action: { _tag: 'Push' } });
        else if (tick === 3) Events.send(rt, TurnIntent, { side: 'player', action: { _tag: 'AssignLane', lane: 'vault', dieIndex: pickFace(rt, 2) } });
        else if (tick === 4) Events.send(rt, TurnIntent, { side: 'player', action: { _tag: 'Push' } });
        else if (tick === 5) Events.send(rt, TurnIntent, { side: 'player', action: { _tag: 'AssignLane', lane: 'vault', dieIndex: pickFace(rt, 3) } });
        else if (tick === 6) Events.send(rt, TurnIntent, { side: 'player', action: { _tag: 'Push' } });
        else if (tick === 7) Events.send(rt, TurnIntent, { side: 'player', action: { _tag: 'AssignLane', lane: 'vault', dieIndex: pickFace(rt, 4) } });
        else if (tick === 8) Events.send(rt, TurnIntent, { side: 'player', action: { _tag: 'Push' } });
        else if (tick === 9) Events.send(rt, TurnIntent, { side: 'player', action: { _tag: 'AssignLane', lane: 'vault', dieIndex: pickFace(rt, 5) } });
        else if (tick === 10) Events.send(rt, TurnIntent, { side: 'player', action: { _tag: 'Push' } });
        else if (tick === 11) Events.send(rt, TurnIntent, { side: 'player', action: { _tag: 'AssignLane', lane: 'ward', dieIndex: pickFace(rt, 6) } });
        return rt.tick(update);
      },
      checkEveryTick: true,
      verifySnapshotRoundTrip: true,
    });
    expect(report.deterministic).toBe(true);
  });
});
