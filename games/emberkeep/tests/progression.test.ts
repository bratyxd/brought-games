import { Debug, Events, HostClock, Inspector } from 'brought/core';
import { stepFixedTicks } from 'brought/testing';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TUNING,
  EnemyTag,
  FeedbackEvent,
  Game,
  Health,
  InspectViewState,
  PlayerStats,
  PlayerTag,
  Transform2D,
  UiIntent,
  WorldProgress,
  applyXpGain,
  computePlayerArmor,
  computePlayerAttack,
  computePotionHeal,
  getZoneDef,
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

const TeleportPlayer = (x: number, y: number) =>
  Game.Schedule(
    Game.System(
      'Emberkeep/TestTeleportPlayer',
      {
        queries: {
          players: Game.Query({
            selection: {
              transform: Game.Query.write(Transform2D.Transform2D),
              prev: Game.Query.write(Transform2D.PreviousTransform2D),
            },
            with: [PlayerTag],
          }),
        },
      },
      ({ queries }) => {
        for (const { count, transform, prev } of queries.players.each()) {
          if (count > 0) {
            const next = { x, y, rotation: 0, scaleX: 1, scaleY: 1 };
            transform[0] = next;
            prev[0] = next;
          }
        }
      },
    ),
  );

const SetPlayerResourcesForTest = (opts: {
  readonly gold?: number;
  readonly hp?: number;
  readonly potions?: number;
}) =>
  Game.Schedule(
    Game.System(
      'Emberkeep/TestSetPlayerResources',
      {
        queries: {
          players: Game.Query({
            selection: {
              health: Game.Query.write(Health),
              stats: Game.Query.write(PlayerStats),
            },
            with: [PlayerTag],
          }),
        },
      },
      ({ queries }) => {
        for (const { count, health, stats } of queries.players.each()) {
          if (count > 0) {
            const h = health[0]!;
            const s = stats[0]!;
            if (opts.hp !== undefined) {
              health[0] = { current: opts.hp, max: h.max };
            }
            stats[0] = {
              ...s,
              gold: opts.gold ?? s.gold,
              potions: opts.potions ?? s.potions,
            };
          }
        }
      },
    ),
  );

const MarkDefeatedSpawnForTest = (spawnId: string) =>
  Game.Schedule(
    Game.System(
      'Emberkeep/TestMarkDefeated',
      {
        resources: { progress: Game.System.writeResource(WorldProgress) },
      },
      ({ resources }) => {
        resources.progress.update((p) => ({
          ...p,
          defeatedSpawnIds: [...p.defeatedSpawnIds, spawnId],
        }));
      },
    ),
  );

const InspectEnemyCount = Game.Inspector(
  'Emberkeep/TestInspectEnemyCount',
  {
    queries: {
      enemies: Game.Query({ selection: {}, with: [EnemyTag] }),
    },
  },
  ({ queries }) => queries.enemies.count(),
);

describe('Emberkeep village shrine, blacksmith forge, chests, key gate, and zone portals', () => {
  it('opens starter chest once for gold + potion and prevents double-opening', () => {
    const runtime = bootPlaying();
    const feedback = Events.reader(runtime, FeedbackEvent);
    const chest = getZoneDef('village').chests[0]!;

    expect(runtime.tick(TeleportPlayer(chest.x, chest.y + 8)).ok).toBe(true);
    expect(Inspector.run(runtime, InspectViewState).player.nearbyInteract?.kind).toBe('chest');

    Events.send(runtime, UiIntent, { _tag: 'interact' });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    let view = Inspector.run(runtime, InspectViewState);
    expect(view.player.gold).toBe(15);
    expect(view.player.potions).toBe(3);
    expect(view.chests[0]!.opened).toBe(true);
    expect(feedback.take().some((e) => e.value._tag === 'chest_opened')).toBe(true);

    // Second interact on already-opened chest grants nothing
    Events.send(runtime, UiIntent, { _tag: 'interact' });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    view = Inspector.run(runtime, InspectViewState);
    expect(view.player.gold).toBe(15);
    expect(view.player.potions).toBe(3);
  });

  it('transitions seamlessly village <-> woods, claims Crypt Key, unlocks North Gate, and enters Sunken Crypt', () => {
    const runtime = bootPlaying();
    const feedback = Events.reader(runtime, FeedbackEvent);

    // Trying to unlock Crypt Gate without key fails with gate_locked toast
    const gate = getZoneDef('village').interactables.find((i) => i.kind === 'crypt_gate')!;
    expect(runtime.tick(TeleportPlayer(gate.x, gate.y)).ok).toBe(true);
    Events.send(runtime, UiIntent, { _tag: 'interact' });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    let view = Inspector.run(runtime, InspectViewState);
    expect(view.player.cryptGateUnlocked).toBe(false);
    expect(view.toast?.code).toBe('gate_locked');

    // Step into East portal -> Ashen Woods (spawns all 5 woods enemies!)
    expect(runtime.tick(TeleportPlayer(474, 160)).ok).toBe(true);
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    view = Inspector.run(runtime, InspectViewState);
    expect(view.zoneId).toBe('woods');
    expect(Inspector.run(runtime, InspectEnemyCount)).toBe(5);
    expect(feedback.take().some((e) => e.value._tag === 'zone_changed')).toBe(true);

    // Open Relic Chest in NE ruin to claim Crypt Key
    const keyChest = getZoneDef('woods').chests.find((c) => c.grantsCryptKey === true)!;
    expect(runtime.tick(TeleportPlayer(keyChest.x, keyChest.y + 8)).ok).toBe(true);
    Events.send(runtime, UiIntent, { _tag: 'interact' });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    view = Inspector.run(runtime, InspectViewState);
    expect(view.player.hasCryptKey).toBe(true);
    expect(view.questStage).toBe('unlock_gate');
    expect(feedback.take().some((e) => e.value._tag === 'key_obtained')).toBe(true);

    // Return west to Hearthglen Hamlet (ZoneScope despawns all 5 woods enemies!)
    expect(runtime.tick(TeleportPlayer(6, 160)).ok).toBe(true);
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    view = Inspector.run(runtime, InspectViewState);
    expect(view.zoneId).toBe('village');
    expect(Inspector.run(runtime, InspectEnemyCount)).toBe(0);

    // Unlock Crypt Gate permanently with Crypt Key
    expect(runtime.tick(TeleportPlayer(gate.x, gate.y)).ok).toBe(true);
    Events.send(runtime, UiIntent, { _tag: 'interact' });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    view = Inspector.run(runtime, InspectViewState);
    expect(view.player.cryptGateUnlocked).toBe(true);
    expect(view.questStage).toBe('enter_crypt');

    // Walk through unlocked North Gate into Sunken Crypt (spawns 6 crypt enemies)
    expect(runtime.tick(TeleportPlayer(240, 8)).ok).toBe(true);
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    view = Inspector.run(runtime, InspectViewState);
    expect(view.zoneId).toBe('crypt');
    expect(view.questStage).toBe('slay_warden');
    expect(Inspector.run(runtime, InspectEnemyCount)).toBe(6);
  });

  it('supports Blacksmith Forge Blade/Armor/Satchel tier upgrades and rejects insufficient gold or max tier', () => {
    const runtime = bootPlaying();
    const feedback = Events.reader(runtime, FeedbackEvent);
    const forge = getZoneDef('village').interactables.find((i) => i.kind === 'forge')!;

    expect(runtime.tick(TeleportPlayer(forge.x, forge.y + 8)).ok).toBe(true);
    Events.send(runtime, UiIntent, { _tag: 'interact' });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    let view = Inspector.run(runtime, InspectViewState);
    expect(view.flow.tag).toBe('Forge');
    const ticksAtOpen = view.ticks;

    // Attempt buy with 0 gold -> denied & Clock held
    Events.send(runtime, UiIntent, { _tag: 'buyUpgrade', track: 'blade' });
    expect(stepFixedTicks(runtime, update, 5).ok).toBe(true);
    view = Inspector.run(runtime, InspectViewState);
    expect(view.ticks).toBe(ticksAtOpen);
    expect(view.player.bladeTier).toBe(0);
    expect(view.toast?.code).toBe('insufficient_gold');
    expect(feedback.take().some((e) => e.value._tag === 'ui_denied')).toBe(true);

    // Grant 300 gold and buy Blade (30g), Armor (30g), Satchel (35g -> 80g max)
    expect(runtime.tick(SetPlayerResourcesForTest({ gold: 300, hp: 70 })).ok).toBe(true);

    Events.send(runtime, UiIntent, { _tag: 'buyUpgrade', track: 'blade' });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    Events.send(runtime, UiIntent, { _tag: 'buyUpgrade', track: 'armor' });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    Events.send(runtime, UiIntent, { _tag: 'buyUpgrade', track: 'satchel' });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    Events.send(runtime, UiIntent, { _tag: 'buyUpgrade', track: 'satchel' });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);

    view = Inspector.run(runtime, InspectViewState);
    expect(view.player.gold).toBe(300 - 30 - 30 - 35 - 80);
    expect(view.player.bladeTier).toBe(1);
    expect(view.player.armorTier).toBe(1);
    expect(view.player.satchelTier).toBe(2);
    expect(view.player.maxHp).toBe(120);
    expect(view.player.hp).toBe(90); // 70 + 20 immediate heal
    expect(view.player.maxPotions).toBe(4);
    expect(view.player.potions).toBe(4);
    expect(view.forge.satchelCost).toBeNull();
    expect(computePlayerAttack(1, view.player.bladeTier, DEFAULT_TUNING)).toBe(18);
    expect(computePlayerArmor(view.player.armorTier, DEFAULT_TUNING)).toBe(1);
    expect(computePotionHeal(view.player.satchelTier, DEFAULT_TUNING)).toBe(65);

    // Attempt third Satchel purchase -> upgrade_maxed
    Events.send(runtime, UiIntent, { _tag: 'buyUpgrade', track: 'satchel' });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    expect(Inspector.run(runtime, InspectViewState).toast?.code).toBe('upgrade_maxed');

    // Close Forge returns to Playing
    Events.send(runtime, UiIntent, { _tag: 'closeForge' });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    expect(Inspector.run(runtime, InspectViewState).flow.tag).toBe('Playing');
  });

  it('restores HP, refills potions, and respawns non-boss monsters at Ember Shrine while preserving chests', () => {
    const runtime = bootPlaying();
    const chest = getZoneDef('village').chests[0]!;
    const shrine = getZoneDef('village').interactables.find((i) => i.kind === 'shrine')!;

    // Open village chest, mark one woods goblin defeated, lower player HP and potions
    expect(runtime.tick(TeleportPlayer(chest.x, chest.y + 8)).ok).toBe(true);
    Events.send(runtime, UiIntent, { _tag: 'interact' });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    expect(runtime.tick(MarkDefeatedSpawnForTest('woods_goblin_1')).ok).toBe(true);
    expect(runtime.tick(SetPlayerResourcesForTest({ hp: 25, potions: 0 })).ok).toBe(true);

    // Rest at Ember Shrine
    expect(runtime.tick(TeleportPlayer(shrine.x, shrine.y + 8)).ok).toBe(true);
    Events.send(runtime, UiIntent, { _tag: 'interact' });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    const view = Inspector.run(runtime, InspectViewState);
    expect(view.player.hp).toBe(view.player.maxHp);
    expect(view.player.potions).toBe(view.player.maxPotions);
    expect(view.chests[0]!.opened).toBe(true); // Chest stays permanently opened!

    // Enter Ashen Woods -> all 5 enemies respawned (including woods_goblin_1)
    expect(runtime.tick(TeleportPlayer(474, 160)).ok).toBe(true);
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    expect(Inspector.run(runtime, InspectEnemyCount)).toBe(5);
  });

  it('scales Level 1 through Level 6 maxHP and base attack cleanly via applyXpGain', () => {
    const res = applyXpGain(1, 0, 80, 100, 650, DEFAULT_TUNING);
    expect(res.level).toBe(6);
    expect(res.levelsGained).toBe(5);
    expect(res.maxHp).toBe(100 + 5 * 15);
    expect(res.hp).toBe(175); // healed +20 per level, capped at 175
    expect(computePlayerAttack(res.level, 3, DEFAULT_TUNING)).toBe(14 + 5 * 3 + 3 * 4);
  });
});
