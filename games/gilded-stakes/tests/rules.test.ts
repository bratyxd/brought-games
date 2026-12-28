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
  computeBustChancePercent,
  FlowIntent,
  type GameRuntime,
  InspectViewState,
  KEY_BINDINGS,
  type LaneId,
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

/** Finds a deterministic seed whose first N 2d6 rolls satisfy a predicate. */
function findSeed(predicate: (rolls: readonly (readonly [number, number])[]) => boolean, rollCount: number): number {
  for (let seed = 1; seed < 200000; seed++) {
    const rng = Random.make(seed);
    const rolls: Array<readonly [number, number]> = [];
    for (let i = 0; i < rollCount; i++) {
      rolls.push([rng.integer(1, 7), rng.integer(1, 7)]);
    }
    if (predicate(rolls)) return seed;
  }
  throw new Error('Could not find matching deterministic seed');
}

describe('Feature 2 — dice rolling, lane slotting, chain/doubles surge, banking, and milestones', () => {
  it('computes exact transparent bust percentages for 0..6 claimed faces', () => {
    expect(computeBustChancePercent(0)).toBe(0);
    expect(computeBustChancePercent(1)).toBe(3);
    expect(computeBustChancePercent(2)).toBe(11);
    expect(computeBustChancePercent(3)).toBe(25);
    expect(computeBustChancePercent(4)).toBe(44);
    expect(computeBustChancePercent(5)).toBe(69);
    expect(computeBustChancePercent(6)).toBe(100);
  });

  it('applies Vault chain bonuses (+0, +2, +4), Doubles +2 Surge, and Raid chain bonuses (+0, +1)', () => {
    // Roll 1: Doubles (4, 4) -> Vault gets 4 + 0 + 2 = 6
    // Roll 2: (5, 2) non-doubles -> select die 0 (5) -> Vault gets 5 + 2 + 0 = 7 (total 13)
    // Roll 3: (3, 6) non-doubles -> select die 1 (6) -> Vault gets 6 + 4 + 0 = 10 (total 23)
    const seed = findSeed(
      ([r0, r1, r2]) =>
        r0![0] === 4 &&
        r0![1] === 4 &&
        r1![0] === 5 &&
        r1![1] === 2 &&
        r2![0] === 3 &&
        r2![1] === 6,
      3,
    );

    const runtime = startMatch(seed);
    const events = Events.reader(runtime, TurnEvent);

    sendTurn(runtime, 'player', { _tag: 'Roll' });
    let view = Inspector.run(runtime, InspectViewState);
    expect(view.turnPhase).toEqual({
      _tag: 'ChooseSlot',
      d0: 4,
      d1: 4,
      selectedIndex: 0,
      isDoubles: true,
    });
    expect(view.previews?.vault.gain).toBe(6); // 4 + 2 surge
    expect(view.previews?.ward.gain).toBe(6);
    expect(view.previews?.raid.gain).toBe(6);
    expect(view.dice[0]!.visual.visible).toBe(true);
    expect(view.dice[0]!.visual.isDoubles).toBe(true);

    sendTurn(runtime, 'player', { _tag: 'AssignLane', lane: 'vault' });
    view = Inspector.run(runtime, InspectViewState);
    expect(view.turnPhase._tag).toBe('DecidePushOrBank');
    expect(view.turn.pendingVault).toBe(6);
    expect(view.turn.vaultCount).toBe(1);
    expect(view.turn.claimedFaces).toEqual([4]);
    expect(view.laneTokens).toHaveLength(1);
    expect(view.laneTokens[0]!.power).toBe(6);

    // Push -> (5, 2), slot 5 into Vault (+2 chain bonus -> +7)
    sendTurn(runtime, 'player', { _tag: 'Push' });
    view = Inspector.run(runtime, InspectViewState);
    expect(view.turnPhase._tag).toBe('ChooseSlot');
    expect(view.previews?.vault.gain).toBe(7); // 5 + 2 chain
    sendTurn(runtime, 'player', { _tag: 'AssignLane', lane: 'vault' });
    view = Inspector.run(runtime, InspectViewState);
    expect(view.turn.pendingVault).toBe(13);
    expect(view.turn.vaultCount).toBe(2);

    // Push -> (3, 6), switch selection to die 1 (6), slot into Vault (+4 chain bonus -> +10)
    sendTurn(runtime, 'player', { _tag: 'Push' });
    sendTurn(runtime, 'player', { _tag: 'SelectDie', dieIndex: 1 });
    view = Inspector.run(runtime, InspectViewState);
    expect(view.turnPhase._tag === 'ChooseSlot' && view.turnPhase.selectedIndex).toBe(1);
    expect(view.previews?.vault.gain).toBe(10); // 6 + 4 chain

    // Snapshot mid-turn preserves ChooseSlot, claimedFaces, and LaneToken entities
    const midRoundTrip = assertSnapshotRoundTrip(runtime);
    expect(midRoundTrip.checksumBefore).toBe(midRoundTrip.checksumAfter);

    sendTurn(runtime, 'player', { _tag: 'AssignLane', lane: 'vault' });
    view = Inspector.run(runtime, InspectViewState);
    expect(view.turn.pendingVault).toBe(23);
    expect(view.laneTokens).toHaveLength(3);

    // Bank -> locks Tier 15 milestone and passes turn to AI
    sendTurn(runtime, 'player', { _tag: 'Bank' });
    view = Inspector.run(runtime, InspectViewState);
    expect(view.match.player.bankedGold).toBe(23);
    expect(view.match.player.lockedTier).toBe(15);
    expect(view.turn.activeSide).toBe('ai');
    expect(view.turn.turnNumber).toBe(2);
    expect(view.turn.claimedFaces).toEqual([]);
    expect(view.laneTokens).toHaveLength(0);
    expect(view.turn.aiNextActionAt).not.toBeNull();

    const tags = events.take().map((e) => e.value._tag);
    expect(tags).toContain('TurnBanked');
    expect(tags).toContain('MilestoneLocked');
    events.close();
  });

  it('caps Ward shield at maxShield (12) and applies Raid to Shield first, then unlocked Gold without piercing locked milestones', () => {
    const hasNonDoublesFace = (r: readonly [number, number], face: number): boolean =>
      r[0] !== r[1] && (r[0] === face || r[1] === face);

    // Player Turn 1: Vault 6 (+6), Vault 5 (+7 -> 13), Vault 4 (+8 -> 21, locks Tier 15, unlocked 6), Ward 3 (+3 shield)
    // AI Turn 2: Raid 6 (+6), Raid 5 (+6 -> total Raid 12 against Player Shield 3 + Unlocked 6 = 9 max!)
    const seed = findSeed(
      ([r0, r1, r2, r3, r4, r5]) =>
        hasNonDoublesFace(r0!, 6) &&
        hasNonDoublesFace(r1!, 5) &&
        hasNonDoublesFace(r2!, 4) &&
        hasNonDoublesFace(r3!, 3) &&
        hasNonDoublesFace(r4!, 6) &&
        hasNonDoublesFace(r5!, 5),
      6,
    );

    const pickDieWithFace = (runtime: GameRuntime, face: number): 0 | 1 => {
      const phase = Inspector.run(runtime, InspectViewState).turnPhase;
      expect(phase._tag).toBe('ChooseSlot');
      if (phase._tag !== 'ChooseSlot') return 0;
      return phase.d0 === face ? 0 : 1;
    };

    const runtime = startMatch(seed);
    const events = Events.reader(runtime, TurnEvent);

    // Player Turn 1
    sendTurn(runtime, 'player', { _tag: 'Roll' });
    sendTurn(runtime, 'player', { _tag: 'AssignLane', lane: 'vault', dieIndex: pickDieWithFace(runtime, 6) }); // +6
    sendTurn(runtime, 'player', { _tag: 'Push' });
    sendTurn(runtime, 'player', { _tag: 'AssignLane', lane: 'vault', dieIndex: pickDieWithFace(runtime, 5) }); // +7 -> 13
    sendTurn(runtime, 'player', { _tag: 'Push' });
    sendTurn(runtime, 'player', { _tag: 'AssignLane', lane: 'vault', dieIndex: pickDieWithFace(runtime, 4) }); // +8 -> 21
    sendTurn(runtime, 'player', { _tag: 'Push' });
    sendTurn(runtime, 'player', { _tag: 'AssignLane', lane: 'ward', dieIndex: pickDieWithFace(runtime, 3) }); // +3 shield
    sendTurn(runtime, 'player', { _tag: 'Bank' });

    let view = Inspector.run(runtime, InspectViewState);
    expect(view.match.player.bankedGold).toBe(21);
    expect(view.match.player.lockedTier).toBe(15);
    expect(view.match.player.shield).toBe(3);

    // AI Turn 2: Raid 12 against Player (Shield 3 + Unlocked 6 = 9 max damage, Tier 15 protected!)
    sendTurn(runtime, 'ai', { _tag: 'Roll' });
    sendTurn(runtime, 'ai', { _tag: 'AssignLane', lane: 'raid', dieIndex: pickDieWithFace(runtime, 6) }); // +6
    sendTurn(runtime, 'ai', { _tag: 'Push' });
    sendTurn(runtime, 'ai', { _tag: 'AssignLane', lane: 'raid', dieIndex: pickDieWithFace(runtime, 5) }); // +5+1 = +6 -> 12
    sendTurn(runtime, 'ai', { _tag: 'Bank' });

    view = Inspector.run(runtime, InspectViewState);
    expect(view.match.player.shield).toBe(0);
    expect(view.match.player.bankedGold).toBe(15); // Locked at 15, cannot drop below!
    expect(view.match.player.lockedTier).toBe(15);
    expect(view.match.ai.raidsDealt).toBe(9); // 3 shield + 6 unlocked gold

    const raidHit = events.take().find((e) => e.value._tag === 'RaidHit');
    expect(raidHit?.value).toEqual({
      _tag: 'RaidHit',
      attacker: 'ai',
      target: 'player',
      shieldBroken: 3,
      goldDrained: 6,
    });
    events.close();

    // Separate Shield cap check (maxShield = 12)
    const wardSeed = findSeed(
      ([r0, r1, r2]) =>
        hasNonDoublesFace(r0!, 6) && hasNonDoublesFace(r1!, 5) && hasNonDoublesFace(r2!, 4),
      3,
    );
    const wardRt = startMatch(wardSeed);
    sendTurn(wardRt, 'player', { _tag: 'Roll' });
    sendTurn(wardRt, 'player', { _tag: 'AssignLane', lane: 'ward', dieIndex: pickDieWithFace(wardRt, 6) }); // +6
    sendTurn(wardRt, 'player', { _tag: 'Push' });
    sendTurn(wardRt, 'player', { _tag: 'AssignLane', lane: 'ward', dieIndex: pickDieWithFace(wardRt, 5) }); // +5 -> 11
    sendTurn(wardRt, 'player', { _tag: 'Push' });
    sendTurn(wardRt, 'player', { _tag: 'AssignLane', lane: 'ward', dieIndex: pickDieWithFace(wardRt, 4) }); // +4 -> pending 15
    sendTurn(wardRt, 'player', { _tag: 'Bank' });
    expect(Inspector.run(wardRt, InspectViewState).match.player.shield).toBe(12);
  });

  it('rejects illegal intents cleanly (wrong side, claimed face selection/slotting, wrong phase)', () => {
    // Roll 1: (4, 2) -> slot 4
    // Roll 2: (4, 5) -> die 0 (4) is ALREADY claimed; die 1 (5) is auto-selected
    const seed = findSeed(
      ([r0, r1]) => r0![0] === 4 && r0![1] === 2 && r1![0] === 4 && r1![1] === 5,
      2,
    );
    const runtime = startMatch(seed);

    // Wrong side ignored
    sendTurn(runtime, 'ai', { _tag: 'Roll' });
    expect(Inspector.run(runtime, InspectViewState).turnPhase._tag).toBe('ReadyToRoll');

    // Wrong phase ignored (Bank or AssignLane before Roll)
    sendTurn(runtime, 'player', { _tag: 'Bank' });
    sendTurn(runtime, 'player', { _tag: 'AssignLane', lane: 'vault' });
    expect(Inspector.run(runtime, InspectViewState).turnPhase._tag).toBe('ReadyToRoll');

    // Roll 1 -> (4, 2), slot 4
    sendTurn(runtime, 'player', { _tag: 'Roll' });
    sendTurn(runtime, 'player', { _tag: 'AssignLane', lane: 'vault', dieIndex: 0 });

    // Push -> (4, 5): die 0 (4) is invalid, die 1 (5) must be auto-selected
    sendTurn(runtime, 'player', { _tag: 'Push' });
    let view = Inspector.run(runtime, InspectViewState);
    expect(view.turnPhase).toEqual({
      _tag: 'ChooseSlot',
      d0: 4,
      d1: 5,
      selectedIndex: 1,
      isDoubles: false,
    });
    expect(view.dice[0]!.visual.valid).toBe(false);
    expect(view.dice[1]!.visual.valid).toBe(true);

    // Trying to select or assign claimed die 0 (4) must be ignored
    sendTurn(runtime, 'player', { _tag: 'SelectDie', dieIndex: 0 });
    sendTurn(runtime, 'player', { _tag: 'AssignLane', lane: 'vault', dieIndex: 0 });
    view = Inspector.run(runtime, InspectViewState);
    expect(view.turnPhase._tag).toBe('ChooseSlot');
    expect(view.turnPhase._tag === 'ChooseSlot' && view.turnPhase.selectedIndex).toBe(1);
    expect(view.turn.claimedFaces).toEqual([4]);
  });

  it('transitions to GameOver immediately upon banking >= winGold and replays deterministically', () => {
    const seed = findSeed(([r0, r1]) => r0![0] === 6 && r0![1] === 6 && r1![0] === 5 && r1![1] === 2, 2);
    const runtime = startMatch(seed, { winGold: 15, milestones: [8] });

    sendTurn(runtime, 'player', { _tag: 'Roll' });
    sendTurn(runtime, 'player', { _tag: 'AssignLane', lane: 'vault' }); // +8
    sendTurn(runtime, 'player', { _tag: 'Push' });
    sendTurn(runtime, 'player', { _tag: 'AssignLane', lane: 'vault', dieIndex: 0 }); // +5+2 = +7 -> 15
    sendTurn(runtime, 'player', { _tag: 'Bank' });

    const view = Inspector.run(runtime, InspectViewState);
    expect(view.flow).toEqual({
      _tag: 'GameOver',
      winner: 'player',
      playerGold: 15,
      aiGold: 0,
      turns: 1,
    });

    // Determinism across two independent runs with scripted keyboard input
    const timeline: Keyboard.Timeline<typeof KEY_BINDINGS> = [
      { frame: 0, press: ['primary'], release: ['primary'] }, // Start
      { frame: 2, press: ['primary'], release: ['primary'] }, // Roll
      { frame: 4, press: ['laneVault'], release: ['laneVault'] }, // Slot Vault
      { frame: 6, press: ['primary'], release: ['primary'] }, // Push
      { frame: 8, press: ['laneVault'], release: ['laneVault'] }, // Slot Vault
      { frame: 10, press: ['bank'], release: ['bank'] }, // Bank -> Win
    ];
    const report = assertDeterministicRun({
      createRuntime: () => {
        const rt = makeSimulation({
          tuning: { ...tuningJson, winGold: 15, milestones: [8] },
          seed,
          keyboard: Keyboard.scripted(KEY_BINDINGS, timeline),
          debug: Debug.enable({ hostClock: HostClock.test() }),
        });
        expect(rt.tick(setup).ok).toBe(true);
        return rt;
      },
      ticks: 16,
      step: (rt) => rt.tick(update),
      checkEveryTick: true,
      verifySnapshotRoundTrip: true,
    });
    expect(report.deterministic).toBe(true);

    // Unused LaneId type check guard
    const lanes: readonly LaneId[] = ['vault', 'ward', 'raid'];
    expect(lanes).toHaveLength(3);
  });
});
