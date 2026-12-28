import { Debug, Events, HostClock, Inspector, Random } from '@typeonce/ritmo';
import { Keyboard } from '@typeonce/ritmo-browser';
import { createNoopAudioService } from 'brought/core';
import { stepFixedTicks } from 'brought/testing';
import { describe, expect, it } from 'vitest';
import tuningJson from '../src/data/tuning.json';
import {
  FlowIntent,
  type GameRuntime,
  InspectViewState,
  KEY_BINDINGS,
  makeSimulation,
  setup,
  type SfxCue,
  SfxEvent,
  type Side,
  type TuningData,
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

describe('Feature 6 — headless SfxEvent emission contract with createNoopAudioService', () => {
  it('emits exact SfxEvent cues on the matching simulation ticks across flow, lanes, milestones, raids, coins, busts, crown sweep, and win/loss', () => {
    const audio = createNoopAudioService();
    const observedCues = new Set<SfxCue>();

    const drainCues = (reader: Events.EventReader<{ readonly cue: SfxCue }>): SfxCue[] => {
      const cues: SfxCue[] = [];
      for (const { value } of reader.take()) {
        cues.push(value.cue);
        observedCues.add(value.cue);
        audio.play(value.cue);
      }
      return cues;
    };

    // Scenario A: uiClick, diceRoll, dieSelect, slotVault, slotWard, coinSpend, bank, milestoneLock, slotRaid, raidHit
    const hasNonDoublesFace = (r: readonly [number, number], face: number): boolean =>
      r[0] !== r[1] && (r[0] === face || r[1] === face);

    const seedA = findSeed(
      ([r0, r1, r2, r3, r4]) =>
        r0![0] === 1 &&
        r0![1] === 2 &&
        r1![0] === 5 &&
        r1![1] === 6 &&
        hasNonDoublesFace(r2!, 4) &&
        hasNonDoublesFace(r3!, 3) &&
        hasNonDoublesFace(r4!, 5),
      5,
    );
    const rtA = startMatch(seedA, { winGold: 45, milestones: [6, 30] });
    const sfxA = Events.reader(rtA, SfxEvent);

    Events.send(rtA, FlowIntent, { _tag: 'StartGame' });
    expect(stepFixedTicks(rtA, update, 1).ok).toBe(true);
    expect(drainCues(sfxA)).toEqual(['uiClick']);

    sendTurn(rtA, 'player', { _tag: 'Roll' }); // (1, 2)
    expect(drainCues(sfxA)).toEqual(['diceRoll']);

    sendTurn(rtA, 'player', { _tag: 'UseLuckyCoin' }); // rerolls -> (5, 6)
    expect(drainCues(sfxA)).toEqual(['coinSpend', 'diceRoll']);

    sendTurn(rtA, 'player', { _tag: 'SelectDie', dieIndex: 1 }); // selects 6
    expect(drainCues(sfxA)).toEqual(['dieSelect']);

    sendTurn(rtA, 'player', { _tag: 'AssignLane', lane: 'vault' }); // +6 (locks milestone 6 on bank)
    expect(drainCues(sfxA)).toEqual(['slotVault']);

    sendTurn(rtA, 'player', { _tag: 'Push' });
    expect(drainCues(sfxA)).toEqual(['diceRoll']);

    const phase2 = Inspector.run(rtA, InspectViewState).turnPhase;
    const wardIdx = phase2._tag === 'ChooseSlot' && phase2.d0 === 4 ? 0 : 1;
    sendTurn(rtA, 'player', { _tag: 'AssignLane', lane: 'ward', dieIndex: wardIdx });
    expect(drainCues(sfxA)).toEqual(['slotWard']);

    sendTurn(rtA, 'player', { _tag: 'Bank' }); // locks Tier 6!
    expect(drainCues(sfxA)).toEqual(['bank', 'milestoneLock']);

    // AI turn: Roll -> Raid -> Bank -> RaidHit against Player's Shield!
    sendTurn(rtA, 'ai', { _tag: 'Roll' });
    expect(drainCues(sfxA)).toEqual(['diceRoll']);
    sendTurn(rtA, 'ai', { _tag: 'AssignLane', lane: 'raid' });
    expect(drainCues(sfxA)).toEqual(['slotRaid']);
    sendTurn(rtA, 'ai', { _tag: 'Bank' });
    expect(drainCues(sfxA)).toEqual(['bank', 'raidHit']);
    sfxA.close();

    // Scenario B: bust
    const seedB = findSeed(
      ([r0, r1]) => r0![0] === 4 && r0![1] !== 4 && r1![0] === 4 && r1![1] === 4,
      2,
    );
    const rtB = startMatch(seedB, { startingLuckyCoins: 0 });
    const sfxB = Events.reader(rtB, SfxEvent);
    Events.send(rtB, FlowIntent, { _tag: 'StartGame' });
    expect(stepFixedTicks(rtB, update, 1).ok).toBe(true);
    drainCues(sfxB);

    sendTurn(rtB, 'player', { _tag: 'Roll' });
    drainCues(sfxB);
    sendTurn(rtB, 'player', { _tag: 'AssignLane', lane: 'vault', dieIndex: 0 });
    drainCues(sfxB);
    sendTurn(rtB, 'player', { _tag: 'Push' });
    expect(drainCues(sfxB)).toEqual(['diceRoll', 'bust']);
    sfxB.close();

    // Scenario C: crownSweep + victory
    const seedC = findSeed(
      ([r0, r1, r2, r3, r4, r5]) =>
        hasNonDoublesFace(r0!, 1) &&
        hasNonDoublesFace(r1!, 2) &&
        hasNonDoublesFace(r2!, 3) &&
        hasNonDoublesFace(r3!, 4) &&
        hasNonDoublesFace(r4!, 5) &&
        hasNonDoublesFace(r5!, 6),
      6,
    );
    const rtC = startMatch(seedC);
    const sfxC = Events.reader(rtC, SfxEvent);
    Events.send(rtC, FlowIntent, { _tag: 'StartGame' });
    expect(stepFixedTicks(rtC, update, 1).ok).toBe(true);
    drainCues(sfxC);

    const pickFace = (rt: GameRuntime, face: number): 0 | 1 => {
      const phase = Inspector.run(rt, InspectViewState).turnPhase;
      return phase._tag === 'ChooseSlot' && phase.d0 === face ? 0 : 1;
    };

    sendTurn(rtC, 'player', { _tag: 'Roll' });
    sendTurn(rtC, 'player', { _tag: 'AssignLane', lane: 'vault', dieIndex: pickFace(rtC, 1) });
    for (const face of [2, 3, 4, 5]) {
      sendTurn(rtC, 'player', { _tag: 'Push' });
      sendTurn(rtC, 'player', { _tag: 'AssignLane', lane: 'vault', dieIndex: pickFace(rtC, face) });
    }
    drainCues(sfxC);
    sendTurn(rtC, 'player', { _tag: 'Push' });
    drainCues(sfxC);
    sendTurn(rtC, 'player', { _tag: 'AssignLane', lane: 'ward', dieIndex: pickFace(rtC, 6) });
    const sweepCues = drainCues(sfxC);
    expect(sweepCues).toContain('slotWard');
    expect(sweepCues).toContain('crownSweep');
    expect(sweepCues).toContain('bank');
    expect(sweepCues).toContain('victory');
    sfxC.close();

    // Scenario D: defeat (AI reaches winGold)
    const rtD = startMatch(seedA, { winGold: 5, milestones: [2] });
    const sfxD = Events.reader(rtD, SfxEvent);
    Events.send(rtD, FlowIntent, { _tag: 'StartGame' });
    expect(stepFixedTicks(rtD, update, 1).ok).toBe(true);
    sendTurn(rtD, 'player', { _tag: 'Roll' });
    sendTurn(rtD, 'player', { _tag: 'AssignLane', lane: 'ward' });
    sendTurn(rtD, 'player', { _tag: 'Bank' }); // player has 0 gold -> AI turn
    drainCues(sfxD);
    sendTurn(rtD, 'ai', { _tag: 'Roll' }); // (5, 6)
    sendTurn(rtD, 'ai', { _tag: 'AssignLane', lane: 'vault', dieIndex: 0 }); // +5 >= winGold 5
    drainCues(sfxD);
    sendTurn(rtD, 'ai', { _tag: 'Bank' });
    expect(drainCues(sfxD)).toContain('defeat');
    sfxD.close();

    const expectedAll: readonly SfxCue[] = [
      'uiClick',
      'diceRoll',
      'dieSelect',
      'slotVault',
      'slotWard',
      'slotRaid',
      'coinSpend',
      'bank',
      'milestoneLock',
      'raidHit',
      'bust',
      'crownSweep',
      'victory',
      'defeat',
    ];
    for (const cue of expectedAll) {
      expect(observedCues.has(cue)).toBe(true);
    }
  });
});
