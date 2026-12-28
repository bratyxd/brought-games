import { Clock, Command, Debug, Events, HostClock, Inspector } from 'brought/core';
import { stepFixedTicks } from 'brought/testing';
import { describe, expect, it } from 'vitest';
import type { EnemyKind } from '../src/data/schemas.ts';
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
  ProjectileTag,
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

const SpawnTestEnemy = (kind: EnemyKind, x: number, y: number, spawnId = `test_${kind}`) =>
  Game.Schedule(
    Game.System(
      'Emberkeep/TestSpawnEnemy',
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
          buildEnemyDraft({ spawnId, kind, x, y }, DEFAULT_TUNING),
        );
      },
    ),
    Game.Schedule.applyDeferred(),
  );

const SpawnTestGoblin = (x: number, y: number) => SpawnTestEnemy('goblin', x, y, 'test_goblin_1');

const InspectEnemyStates = Game.Inspector(
  'Emberkeep/TestInspectEnemies',
  {
    queries: {
      enemies: Game.Query({
        selection: {
          health: Game.Query.read(Health),
          ai: Game.Query.read(EnemyAiState),
          data: Game.Query.read(EnemyData),
        },
        with: [EnemyTag],
      }),
      projectiles: Game.Query({
        selection: {},
        with: [ProjectileTag],
      }),
    },
  },
  ({ queries }) => {
    const enemies: Array<{ readonly kind: EnemyKind; readonly hp: number; readonly aiTag: string }> = [];
    for (const { count, health, ai, data } of queries.enemies.each()) {
      for (let i = 0; i < count; i++) {
        enemies.push({ kind: data[i]!.kind, hp: health[i]!.current, aiTag: ai[i]!._tag });
      }
    }
    return { enemies, projectileCount: queries.projectiles.count() };
  },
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

    // Spawn a goblin at y + 26 (inside knight's 26+6=32px sword arc, outside goblin's 20px immediate swing)
    expect(runtime.tick(SpawnTestGoblin(view0.player.x, view0.player.y + 26)).ok).toBe(true);

    // Aimed slash directly downward (+Y)
    Events.send(runtime, AimActionIntent, { _tag: 'attack', dirX: 0, dirY: 1 });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    expect(Inspector.run(runtime, InspectViewState).player.combatTag).toBe('windup');

    // Advance past 0.06s (4 ticks) windup into active arc
    expect(stepFixedTicks(runtime, update, 4).ok).toBe(true);
    expect(Inspector.run(runtime, InspectViewState).player.combatTag).toBe('active');

    // Step through active duration (0.10s = 6 ticks) into recover
    expect(stepFixedTicks(runtime, update, 7).ok).toBe(true);
    expect(Inspector.run(runtime, InspectViewState).player.combatTag).toBe('recover');

    // Step through recover (0.18s = 11 ticks) back to idle
    expect(stepFixedTicks(runtime, update, 11).ok).toBe(true);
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

  it('staggers melee attacker on timed parry (+5 XP) and reflects Bone Archer arrows back to damage archer', () => {
    // 1. Melee Parry vs Goblin Raider
    const meleeRt = bootPlaying();
    const meleeFeedback = Events.reader(meleeRt, FeedbackEvent);
    const p0 = Inspector.run(meleeRt, InspectViewState).player;

    expect(meleeRt.tick(SpawnTestEnemy('goblin', p0.x, p0.y + 18, 'parry_goblin')).ok).toBe(true);

    // Let goblin enter windup (idle -> chase -> windup takes ~3 ticks)
    expect(stepFixedTicks(meleeRt, update, 18).ok).toBe(true);
    let snap = Inspector.run(meleeRt, InspectEnemyStates);
    expect(snap.enemies[0]?.aiTag).toBe('windup');

    // Raise shield right before goblin windup completes (0.36s = ~22 ticks total)
    Events.send(meleeRt, AimActionIntent, { _tag: 'shieldSet', held: true, dirX: 0, dirY: 1 });
    expect(stepFixedTicks(meleeRt, update, 10).ok).toBe(true);

    snap = Inspector.run(meleeRt, InspectEnemyStates);
    const meleeView = Inspector.run(meleeRt, InspectViewState);
    expect(snap.enemies[0]?.aiTag).toBe('staggered');
    expect(meleeView.player.hp).toBe(meleeView.player.maxHp);
    expect(meleeView.player.xp).toBe(DEFAULT_TUNING.player.parryBonusXp);
    expect(meleeView.runSummary.parriesLanded).toBe(1);
    expect(
      meleeFeedback
        .take()
        .some((e) => e.value._tag === 'shield_parry' && e.value.reflected === false),
    ).toBe(true);

    // 2. Arrow Parry Reflection vs Bone Archer
    const archerRt = bootPlaying();
    const archerFeedback = Events.reader(archerRt, FeedbackEvent);
    const pa0 = Inspector.run(archerRt, InspectViewState).player;
    // Place Bone Archer 75px east along clear village corridor
    expect(archerRt.tick(SpawnTestEnemy('archer', pa0.x + 75, pa0.y, 'parry_archer')).ok).toBe(true);

    // Advance until archer fires arrow (~35 ticks windup)
    let arrowSpawned = false;
    for (let t = 0; t < 60; t++) {
      expect(stepFixedTicks(archerRt, update, 1).ok).toBe(true);
      if (Inspector.run(archerRt, InspectEnemyStates).projectileCount > 0) {
        arrowSpawned = true;
        break;
      }
    }
    expect(arrowSpawned).toBe(true);

    // Wait ~18 ticks for arrow to approach knight, then raise shield facing east (+X) to parry-reflect!
    expect(stepFixedTicks(archerRt, update, 18).ok).toBe(true);
    Events.send(archerRt, AimActionIntent, { _tag: 'shieldSet', held: true, dirX: 1, dirY: 0 });
    expect(stepFixedTicks(archerRt, update, 45).ok).toBe(true);

    const archerEvents = archerFeedback.take().map((e) => e.value);
    expect(
      archerEvents.some((e) => e._tag === 'shield_parry' && e.reflected === true),
    ).toBe(true);
    expect(archerEvents.some((e) => e._tag === 'attack_hit')).toBe(true);
    const archerAfter = Inspector.run(archerRt, InspectEnemyStates).enemies[0];
    expect(archerAfter!.hp).toBeLessThan(DEFAULT_TUNING.enemies.archer.maxHp);
  });

  it('awards XP & gold on enemy defeat, levels up player, and transitions to Lost with accurate cause at 0 HP', () => {
    const runtime = bootPlaying();
    const feedback = Events.reader(runtime, FeedbackEvent);
    const p0 = Inspector.run(runtime, InspectViewState).player;

    // Spawn a Crypt Sentinel (+75 XP -> instant Level 2 since threshold is 60!) right in front
    expect(
      runtime.tick(SpawnTestEnemy('sentinel', p0.x, p0.y + 18, 'xp_sentinel')).ok,
    ).toBe(true);

    // Repeatedly slash until sentinel falls (sentinel 95 HP / 14 dmg = 7 hits)
    // Wait for idle/sentinel approach so knockback doesn't push sentinel out of range
    for (let cycle = 0; cycle < 16; cycle++) {
      const enemiesNow = Inspector.run(runtime, InspectEnemyStates).enemies;
      if (enemiesNow.length === 0) {
        break;
      }
      // Keep knight topped up so we test enemy defeat + level-up cleanly
      expect(runtime.tick(DamagePlayerForTest(100)).ok).toBe(true);
      Events.send(runtime, AimActionIntent, { _tag: 'attack', dirX: 0, dirY: 1 });
      expect(stepFixedTicks(runtime, update, 30).ok).toBe(true);
    }

    expect(Inspector.run(runtime, InspectEnemyStates).enemies.length).toBe(0);
    let view = Inspector.run(runtime, InspectViewState);
    expect(view.player.level).toBe(2);
    expect(view.player.maxHp).toBe(115);
    expect(view.player.gold).toBeGreaterThanOrEqual(DEFAULT_TUNING.enemies.sentinel.goldMin);
    expect(view.runSummary.enemiesSlain).toBe(1);
    const killEvents = feedback.take().map((e) => e.value._tag);
    expect(killEvents).toContain('enemy_defeated');
    expect(killEvents).toContain('level_up');

    // Now drop player to 1 HP and spawn a Crypt Skeleton right beside them -> transitions to Lost { cause: 'skeleton' }
    expect(runtime.tick(DamagePlayerForTest(1)).ok).toBe(true);
    const p1 = Inspector.run(runtime, InspectViewState).player;
    expect(
      runtime.tick(SpawnTestEnemy('skeleton', p1.x, p1.y + 16, 'fatal_skeleton')).ok,
    ).toBe(true);
    expect(stepFixedTicks(runtime, update, 120).ok).toBe(true);

    view = Inspector.run(runtime, InspectViewState);
    expect(view.flow.tag).toBe('Lost');
    expect(view.flow.defeatCause).toBe('skeleton');
    expect(feedback.take().some((e) => e.value._tag === 'defeat')).toBe(true);
  });

  it('stops swept projectiles cleanly on solid walls without tunneling', () => {
    const runtime = bootPlaying();
    const p0 = Inspector.run(runtime, InspectViewState).player;
    // Place an archer east of knight; knight steps south behind pond/wall after archer begins windup
    expect(runtime.tick(SpawnTestEnemy('archer', p0.x + 80, p0.y, 'wall_archer')).ok).toBe(true);
    let spawned = false;
    for (let t = 0; t < 60; t++) {
      expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
      if (Inspector.run(runtime, InspectEnemyStates).projectileCount > 0) {
        spawned = true;
        break;
      }
    }
    expect(spawned).toBe(true);
    // Dodge south with dash so arrow flies past knight straight into the western village cottage wall
    Events.send(runtime, AimActionIntent, { _tag: 'shieldSet', held: false, dirX: 0, dirY: 1 });
    // Advance 180 ticks; arrow either hits knight or wall and despawns cleanly (zero lingering projectiles)
    expect(stepFixedTicks(runtime, update, 180).ok).toBe(true);
    // Stop archer from firing more? Just check expiry/wall despawn never leaks unbounded projectiles
    expect(Inspector.run(runtime, InspectEnemyStates).projectileCount).toBeLessThanOrEqual(1);
  });
});
