import { Debug, Events, HostClock, Inspector } from 'brought/core';
import { stepFixedTicks } from 'brought/testing';
import { describe, expect, it } from 'vitest';
import {
  AimActionIntent,
  DEFAULT_TUNING,
  EnemyAiState,
  EnemyData,
  EnemyTag,
  FeedbackEvent,
  Game,
  Health,
  InspectViewState,
  PlayerStats,
  PlayerTag,
  ProjectileTag,
  Transform2D,
  UiIntent,
  WorldProgress,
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

const EnterZoneDirect = (zoneId: 'village' | 'woods' | 'crypt' | 'sanctum', entry: string) =>
  Game.Schedule(
    Game.System(
      'Emberkeep/TestEnterZone',
      {
        resources: { progress: Game.System.writeResource(WorldProgress) },
      },
      ({ resources }) => {
        resources.progress.update((p) => ({
          ...p,
          hasCryptKey: true,
          cryptGateUnlocked: true,
          pendingZoneEntry: { zoneId, entry },
        }));
      },
    ),
  );

const EmpowerKnightForBossTest = (x: number, y: number, hp = 200, bladeTier = 3) =>
  Game.Schedule(
    Game.System(
      'Emberkeep/TestEmpowerKnight',
      {
        queries: {
          players: Game.Query({
            selection: {
              transform: Game.Query.write(Transform2D.Transform2D),
              prev: Game.Query.write(Transform2D.PreviousTransform2D),
              health: Game.Query.write(Health),
              stats: Game.Query.write(PlayerStats),
            },
            with: [PlayerTag],
          }),
        },
      },
      ({ queries }) => {
        for (const { count, transform, prev, health, stats } of queries.players.each()) {
          if (count > 0) {
            const nextPos = { x, y, rotation: 0, scaleX: 1, scaleY: 1 };
            transform[0] = nextPos;
            prev[0] = nextPos;
            health[0] = { current: hp, max: Math.max(hp, health[0]!.max) };
            stats[0] = {
              ...stats[0]!,
              level: 5,
              bladeTier,
            };
          }
        }
      },
    ),
  );

const InspectBossDetail = Game.Inspector(
  'Emberkeep/TestInspectBossDetail',
  {
    queries: {
      enemies: Game.Query({
        selection: {
          transform: Game.Query.read(Transform2D.Transform2D),
          health: Game.Query.read(Health),
          data: Game.Query.read(EnemyData),
          ai: Game.Query.read(EnemyAiState),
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
    for (const { count, transform, health, data, ai } of queries.enemies.each()) {
      for (let i = 0; i < count; i++) {
        if (data[i]!.kind === 'warden') {
          const state = ai[i]!;
          return {
            x: transform[i]!.x,
            y: transform[i]!.y,
            hp: health[i]!.current,
            maxHp: health[i]!.max,
            phase: data[i]!.phase,
            aiTag: state._tag,
            attackKind:
              state._tag === 'windup' || state._tag === 'active' ? state.attackKind : null,
            projectileCount: queries.projectiles.count(),
          };
        }
      }
    }
    return null;
  },
);

describe('Emberkeep Sanctum portcullis and two-phase Dark Warden boss', () => {
  it('seals Sanctum portcullis on entry and fires Phase 1 3-bolt Shadow Volley', () => {
    const runtime = bootPlaying([
      // Try walking south into portcullis while boss is alive
      { frame: 5, press: ['move.down'] },
      { frame: 75, release: ['move.down'] },
    ]);
    const feedback = Events.reader(runtime, FeedbackEvent);

    expect(runtime.tick(EnterZoneDirect('sanctum', 'fromSouth')).ok).toBe(true);
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);

    let view = Inspector.run(runtime, InspectViewState);
    expect(view.zoneId).toBe('sanctum');
    expect(view.boss).toEqual({
      active: true,
      hp: DEFAULT_TUNING.enemies.warden.maxHp,
      maxHp: DEFAULT_TUNING.enemies.warden.maxHp,
      phase: 1,
    });
    expect(view.toast?.code).toBe('sanctum_sealed');

    // Step 50 ticks: portcullis keeps player inside sanctum (cannot exit back to crypt while boss alive),
    // and Warden winds up & fires a 3-bolt Shadow Volley!
    let sawVolley3 = false;
    for (let t = 0; t < 65; t++) {
      expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
      const detail = Inspector.run(runtime, InspectBossDetail);
      if (detail && detail.projectileCount >= 3) {
        sawVolley3 = true;
      }
    }
    view = Inspector.run(runtime, InspectViewState);
    expect(view.zoneId).toBe('sanctum'); // sealed in!
    expect(sawVolley3).toBe(true);
    expect(
      feedback
        .take()
        .some((e) => e.value._tag === 'projectile_fired' && e.value.kind === 'shadow_bolt'),
    ).toBe(true);
  });

  it('transitions Dark Warden to Phase 2 below 50% HP, executes Warden Charge & 5-bolt Volley, and wins on defeat', () => {
    const runtime = bootPlaying();
    const feedback = Events.reader(runtime, FeedbackEvent);

    expect(runtime.tick(EnterZoneDirect('sanctum', 'fromSouth')).ok).toBe(true);
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);

    // Move empowered knight into melee range south of Warden and slash until Phase 2 triggers
    let enteredPhase2 = false;
    for (let cycle = 0; cycle < 10; cycle++) {
      const boss = Inspector.run(runtime, InspectBossDetail);
      expect(boss).not.toBeNull();
      if (boss!.phase === 2) {
        enteredPhase2 = true;
        break;
      }
      expect(runtime.tick(EmpowerKnightForBossTest(boss!.x, boss!.y + 22, 200, 3)).ok).toBe(true);
      Events.send(runtime, AimActionIntent, { _tag: 'attack', dirX: 0, dirY: -1 });
      expect(stepFixedTicks(runtime, update, 26).ok).toBe(true);
    }
    expect(enteredPhase2).toBe(true);
    expect(feedback.take().some((e) => e.value._tag === 'boss_phase2')).toBe(true);

    // Pull back to mid-range so Phase 2 Warden demonstrates Warden Charge + 5-bolt Shadow Volley
    let sawChargeWindup = false;
    let sawChargeActive = false;
    let sawVolley5 = false;
    const bossMid = Inspector.run(runtime, InspectBossDetail)!;
    expect(
      runtime.tick(EmpowerKnightForBossTest(bossMid.x, bossMid.y + 95, 200, 3)).ok,
    ).toBe(true);

    for (let t = 0; t < 320; t++) {
      expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
      const detail = Inspector.run(runtime, InspectBossDetail);
      if (!detail) break;
      if (detail.aiTag === 'windup' && detail.attackKind === 'warden_charge') {
        sawChargeWindup = true;
      }
      if (detail.aiTag === 'active' && detail.attackKind === 'warden_charge') {
        sawChargeActive = true;
      }
      if (detail.projectileCount >= 5) {
        sawVolley5 = true;
      }
      if (sawChargeWindup && sawChargeActive && sawVolley5) {
        break;
      }
      // Keep player at mid-range (90px away) when Warden recovers so he demonstrates both Charge and 5-bolt Volley
      if (detail.aiTag === 'recover' && t % 20 === 0) {
        const safeY = detail.y > 160 ? Math.max(52, detail.y - 95) : Math.min(270, detail.y + 95);
        expect(runtime.tick(EmpowerKnightForBossTest(detail.x, safeY, 200, 3)).ok).toBe(true);
      }
    }
    expect(sawChargeWindup).toBe(true);
    expect(sawChargeActive).toBe(true);
    expect(sawVolley5).toBe(true);

    // Finish off the Dark Warden -> transitions GameFlow to Won!
    for (let cycle = 0; cycle < 15; cycle++) {
      const boss = Inspector.run(runtime, InspectBossDetail);
      if (boss === null) break;
      expect(runtime.tick(EmpowerKnightForBossTest(boss.x, boss.y + 22, 200, 3)).ok).toBe(true);
      Events.send(runtime, AimActionIntent, { _tag: 'attack', dirX: 0, dirY: -1 });
      expect(stepFixedTicks(runtime, update, 26).ok).toBe(true);
    }

    const finalView = Inspector.run(runtime, InspectViewState);
    expect(finalView.flow.tag).toBe('Won');
    expect(finalView.questStage).toBe('victory');
    expect(finalView.boss).toBeNull();
    expect(finalView.runSummary.enemiesSlain).toBeGreaterThanOrEqual(1);
    expect(feedback.take().some((e) => e.value._tag === 'victory')).toBe(true);

    // Restart from Won screen starts a fresh run back in Hearthglen Hamlet
    Events.send(runtime, UiIntent, { _tag: 'restart' });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    const restarted = Inspector.run(runtime, InspectViewState);
    expect(restarted.flow.tag).toBe('Playing');
    expect(restarted.zoneId).toBe('village');
    expect(restarted.player.level).toBe(1);
    expect(restarted.player.gold).toBe(0);
    expect(restarted.player.hasCryptKey).toBe(false);
  });
});
