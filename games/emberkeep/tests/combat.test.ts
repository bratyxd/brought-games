import { Clock, Command, Debug, Events, HostClock, Inspector } from 'brought/core';
import { stepFixedTicks } from 'brought/testing';
import { describe, expect, it } from 'vitest';
import {
  ActorRenderable,
  ActorVisual,
  AimActionIntent,
  Collider,
  DEFAULT_TUNING,
  EnemyAiState,
  EnemyData,
  EnemyTag,
  FeedbackEvent,
  Game,
  Health,
  InspectViewState,
  PlayerTag,
  STEP,
  Transform2D,
  UiIntent,
  ZoneScope,
  buildEnemyDraft,
  evaluateIncomingHit,
  makeScriptedControls,
  makeSimulation,
  setup,
  update,
} from '../src/sim/index.ts';

function bootPlaying(keyboardTimeline: Parameters<typeof makeScriptedControls>[0] = []) {
  const runtime = makeSimulation({
    controls: makeScriptedControls(keyboardTimeline),
    debug: Debug.enable({ hostClock: HostClock.test() }),
  });
  expect(runtime.tick(setup).ok).toBe(true);
  Events.send(runtime, UiIntent, { _tag: 'startGame' });
  expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
  return runtime;
}

const SpawnTestGoblin = (x: number, y: number) =>
  Game.Schedule(
    Game.System(
      'Emberkeep/TestSpawnGoblin',
      {
        commands: Command.allow(
          Command.spawns(
            EnemyTag,
            Transform2D.Transform2D,
            Transform2D.PreviousTransform2D,
            ActorRenderable,
            ActorVisual,
            Collider,
            Health,
            EnemyData,
            EnemyAiState,
          ),
        ),
      },
      ({ commands }) => {
        commands.spawnIn(
          ZoneScope,
          buildEnemyDraft({ spawnId: 'test_goblin_1', kind: 'goblin', x, y }, DEFAULT_TUNING),
        );
      },
    ),
    Game.Schedule.applyDeferred(),
  );

const DamagePlayerForTest = (newHp: number) =>
  Game.Schedule(
    Game.System(
      'Emberkeep/TestDamagePlayer',
      {
        queries: {
          players: Game.Query({
            selection: { health: Game.Query.write(Health) },
            with: [PlayerTag],
          }),
        },
      },
      ({ queries }) => {
        for (const { count, health } of queries.players.each()) {
          if (count > 0) {
            health[0] = { current: newHp, max: health[0]!.max };
          }
        }
      },
    ),
  );

describe('Emberkeep sword slash, shield block, timed parry, and potion healing', () => {
  it('transitions idle -> windup -> active -> recover -> idle and prevents double-hitting per swing via attackSeq', () => {
    const runtime = bootPlaying();
    const feedback = Events.reader(runtime, FeedbackEvent);
    const view0 = Inspector.run(runtime, InspectViewState);

    // Spawn a goblin right in front of the knight (knight faces +Y: (0, 1))
    expect(runtime.tick(SpawnTestGoblin(view0.player.x, view0.player.y + 18)).ok).toBe(true);

    // Aimed slash directly downward (+Y)
    Events.send(runtime, AimActionIntent, { _tag: 'attack', dirX: 0, dirY: 1 });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    expect(Inspector.run(runtime, InspectViewState).player.combatTag).toBe('windup');

    // Advance past 0.06s (4 ticks) windup into active arc
    expect(stepFixedTicks(runtime, update, 4).ok).toBe(true);
    expect(Inspector.run(runtime, InspectViewState).player.combatTag).toBe('active');

    // Step through entire active duration (0.10s = 6 ticks) into recover
    expect(stepFixedTicks(runtime, update, 8).ok).toBe(true);
    expect(Inspector.run(runtime, InspectViewState).player.combatTag).toBe('recover');

    // Step through recover (0.18s = 11 ticks) back to idle
    expect(stepFixedTicks(runtime, update, 14).ok).toBe(true);
    expect(Inspector.run(runtime, InspectViewState).player.combatTag).toBe('idle');

    // Verify exactly ONE sword_swing and ONE attack_hit occurred across the 6-tick active window
    const events = feedback.take().map((e) => e.value);
    const swings = events.filter((e) => e._tag === 'sword_swing');
    const hits = events.filter((e) => e._tag === 'attack_hit');
    expect(swings.length).toBe(1);
    expect(hits.length).toBe(1);
    expect(hits[0]!.damage).toBe(DEFAULT_TUNING.player.baseAttack);
  });

  it('enforces timed parry window (<= 0.20s), parry rearm cooldown (0.35s), and 75% frontal guard reduction', () => {
    const runtime = bootPlaying([
      // Frame 1: raise shield
      { frame: 1, press: ['shield'] },
      // Frame 16 (after 0.20s = 12 ticks parry window expires): still holding shield
      // Frame 20: release shield
      { frame: 20, release: ['shield'] },
      // Frame 22: mash shield immediately during 0.35s rearm cooldown
      { frame: 22, press: ['shield'] },
      { frame: 26, release: ['shield'] },
      // Frame 42 (after 0.20 + 0.35 = 0.55s = 33 ticks from frame 1): raise shield again -> parry rearmed!
      { frame: 42, press: ['shield'] },
      { frame: 46, release: ['shield'] },
    ]);

    // Tick 1 (frame 1): shield raised, parry is active
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    let view = Inspector.run(runtime, InspectViewState);
    expect(view.player.combatTag).toBe('guarding');
    expect(view.player.isParryActive).toBe(true);

    // Tick 16: still guarding, parry window expired
    expect(stepFixedTicks(runtime, update, 15).ok).toBe(true);
    view = Inspector.run(runtime, InspectViewState);
    expect(view.player.combatTag).toBe('guarding');
    expect(view.player.isParryActive).toBe(false);

    // Tick 23 (frame 22 mash): guarding, but parry is NOT active (cooldown prevents button-mashing)
    expect(stepFixedTicks(runtime, update, 7).ok).toBe(true);
    view = Inspector.run(runtime, InspectViewState);
    expect(view.player.combatTag).toBe('guarding');
    expect(view.player.isParryActive).toBe(false);

    // Tick 43 (frame 42): parry rearmed!
    expect(stepFixedTicks(runtime, update, 20).ok).toBe(true);
    view = Inspector.run(runtime, InspectViewState);
    expect(view.player.combatTag).toBe('guarding');
    expect(view.player.isParryActive).toBe(true);

    // Pure math verification for parry, frontal block (75% cut), arrow block (0 dmg), and rear hit
    const time = Clock.start(STEP);
    const activeParryUntil = Clock.deadline(time, Clock.duration(STEP, 0.2));

    // Frontal hit during active parry -> parry (0 damage)
    const parryRes = evaluateIncomingHit({
      playerPos: { x: 100, y: 100 },
      attackerPos: { x: 100, y: 115 },
      rawDamage: 28,
      isProjectile: false,
      isHeavy: true,
      armorTier: 0,
      invulnUntil: null,
      combatState: { _tag: 'guarding', parryUntil: activeParryUntil, dirX: 0, dirY: 1 },
      time,
      tuning: DEFAULT_TUNING,
    });
    expect(parryRes).toEqual({ outcome: 'parry', damage: 0 });

    // Frontal melee hit after parry expires -> 75% reduction (floor(20 * 0.25) = 5)
    const blockMelee = evaluateIncomingHit({
      playerPos: { x: 100, y: 100 },
      attackerPos: { x: 100, y: 115 },
      rawDamage: 20,
      isProjectile: false,
      isHeavy: false,
      armorTier: 0,
      invulnUntil: null,
      combatState: { _tag: 'guarding', parryUntil: null, dirX: 0, dirY: 1 },
      time,
      tuning: DEFAULT_TUNING,
    });
    expect(blockMelee).toEqual({ outcome: 'block', damage: 5 });

    // Frontal standard arrow while guarding -> 0 damage
    const blockArrow = evaluateIncomingHit({
      playerPos: { x: 100, y: 100 },
      attackerPos: { x: 100, y: 115 },
      rawDamage: 11,
      isProjectile: true,
      isHeavy: false,
      armorTier: 0,
      invulnUntil: null,
      combatState: { _tag: 'guarding', parryUntil: null, dirX: 0, dirY: 1 },
      time,
      tuning: DEFAULT_TUNING,
    });
    expect(blockArrow).toEqual({ outcome: 'block', damage: 0 });

    // Attack from behind while guarding -> full direct hit minus flat armor
    const rearHit = evaluateIncomingHit({
      playerPos: { x: 100, y: 100 },
      attackerPos: { x: 100, y: 80 },
      rawDamage: 20,
      isProjectile: false,
      isHeavy: false,
      armorTier: 2,
      invulnUntil: null,
      combatState: { _tag: 'guarding', parryUntil: activeParryUntil, dirX: 0, dirY: 1 },
      time,
      tuning: DEFAULT_TUNING,
    });
    expect(rearHit).toEqual({ outcome: 'hit', damage: 18 });
  });

  it('heals up to maxHp on potion use, enforces cooldown, and rejects drinking at full HP or empty satchel', () => {
    const runtime = bootPlaying();
    const feedback = Events.reader(runtime, FeedbackEvent);

    // Full HP drink rejected
    Events.send(runtime, UiIntent, { _tag: 'usePotion' });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    let view = Inspector.run(runtime, InspectViewState);
    expect(view.player.potions).toBe(2);
    expect(view.toast?.code).toBe('hp_full');
    expect(feedback.take().some((e) => e.value._tag === 'ui_denied')).toBe(true);

    // Lower HP to 50 and drink potion -> heals +35 to 85, potions 2 -> 1
    expect(runtime.tick(DamagePlayerForTest(50)).ok).toBe(true);
    Events.send(runtime, UiIntent, { _tag: 'usePotion' });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    view = Inspector.run(runtime, InspectViewState);
    expect(view.player.hp).toBe(85);
    expect(view.player.potions).toBe(1);
    expect(feedback.take().some((e) => e.value._tag === 'potion_used')).toBe(true);

    // Immediate second drink during 0.50s cooldown is ignored
    Events.send(runtime, UiIntent, { _tag: 'usePotion' });
    expect(stepFixedTicks(runtime, update, 2).ok).toBe(true);
    view = Inspector.run(runtime, InspectViewState);
    expect(view.player.hp).toBe(85);
    expect(view.player.potions).toBe(1);

    // After cooldown expires (35 ticks), second drink caps cleanly at maxHp (100)
    expect(stepFixedTicks(runtime, update, 35).ok).toBe(true);
    Events.send(runtime, UiIntent, { _tag: 'usePotion' });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    view = Inspector.run(runtime, InspectViewState);
    expect(view.player.hp).toBe(100);
    expect(view.player.potions).toBe(0);

    // Damage again and attempt drink with 0 potions -> rejected with no_potions toast
    expect(runtime.tick(DamagePlayerForTest(40)).ok).toBe(true);
    expect(stepFixedTicks(runtime, update, 35).ok).toBe(true);
    Events.send(runtime, UiIntent, { _tag: 'usePotion' });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    view = Inspector.run(runtime, InspectViewState);
    expect(view.player.hp).toBe(40);
    expect(view.toast?.code).toBe('no_potions');
  });
});
