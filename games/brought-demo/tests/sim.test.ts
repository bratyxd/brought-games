import {
  Command,
  Debug,
  Events,
  HostClock,
  Inspector,
  QUAT_IDENTITY,
  Snapshot,
  VEC3_ONE,
} from 'brought';
import { createWorld3D, initPhysics3D, isPhysics3DInitialized, RAPIER } from 'brought/physics3d';
import {
  assertDeterministicRun,
  assertSnapshotRoundTrip,
  stepFixedTicks,
  verifyDeterminism,
} from 'brought/testing';
import { describe, expect, it } from 'vitest';
import {
  ARENA_RADIUS,
  Collider,
  ENEMY_RADIUS,
  Enemy,
  Game,
  GameSfxEvent,
  HostIntent,
  InspectHud,
  PILLAR_POSITIONS,
  PILLAR_RADIUS,
  PLAYER_RADIUS,
  PROJECTILE_SPEED,
  Player,
  Projectile,
  Renderable,
  T3D,
  Velocity3D,
  VisualState,
  createRapierArenaCollider,
  createScriptedAim,
  createScriptedKeyboard,
  makeSimulation,
  setup,
  simulateRapierArenaBounce,
  update,
  type PrismAimTimeline,
  type PrismKeyboardTimeline,
} from '../src/sim/index.ts';

function bootSim(
  timeline: PrismKeyboardTimeline = [],
  seed?: number,
  aimTimeline: PrismAimTimeline = [],
) {
  const runtime = makeSimulation({
    controls: createScriptedKeyboard(timeline),
    aim: createScriptedAim(aimTimeline),
    seed,
    debug: Debug.enable({ hostClock: HostClock.test() }),
  });
  const init = runtime.tick(setup);
  expect(init.ok).toBe(true);
  return runtime;
}

const InspectCombatState = Game.Inspector(
  'Test/InspectCombatState',
  {
    queries: {
      players: Game.Query({
        selection: {
          player: Game.Query.read(Player),
          transform: Game.Query.read(T3D.Transform),
        },
      }),
      enemies: Game.Query({
        selection: {
          transform: Game.Query.read(T3D.Transform),
        },
        with: [Enemy],
      }),
      projectiles: Game.Query({
        selection: {
          transform: Game.Query.read(T3D.Transform),
          velocity: Game.Query.read(Velocity3D),
        },
        with: [Projectile],
      }),
    },
  },
  ({ queries }) => {
    const enemies: Array<{ readonly x: number; readonly z: number }> = [];
    for (const batch of queries.enemies.each()) {
      for (let i = 0; i < batch.count; i++) {
        const pos = batch.transform[i]!.position;
        enemies.push({ x: pos.x, z: pos.z });
      }
    }

    const projectiles: Array<{
      readonly x: number;
      readonly z: number;
      readonly vx: number;
      readonly vz: number;
    }> = [];
    for (const batch of queries.projectiles.each()) {
      for (let i = 0; i < batch.count; i++) {
        const pos = batch.transform[i]!.position;
        const vel = batch.velocity[i]!;
        projectiles.push({ x: pos.x, z: pos.z, vx: vel.x, vz: vel.z });
      }
    }

    let playerX = 0;
    let playerZ = 0;
    let playerFacingYaw = 0;
    for (const batch of queries.players.each()) {
      if (batch.count > 0) {
        const pos = batch.transform[0]!.position;
        playerX = pos.x;
        playerZ = pos.z;
        playerFacingYaw = batch.player[0]!.facingYaw;
      }
    }

    return { playerX, playerZ, playerFacingYaw, enemies, projectiles };
  },
);

const PlaceSingleLeftEnemy = Game.System(
  'Test/PlaceSingleLeftEnemy',
  {
    queries: {
      enemies: Game.Query({ selection: { enemy: Game.Query.read(Enemy) } }),
    },
    commands: Command.allow(
      Command.despawns(Enemy),
      Command.spawns(
        Renderable,
        T3D.Transform,
        T3D.PreviousTransform,
        VisualState,
        Collider,
        Enemy,
      ),
    ),
  },
  ({ queries, commands }) => {
    for (const { count, entities } of queries.enemies.each()) {
      for (let i = 0; i < count; i++) {
        commands.despawn(entities[i]!);
      }
    }

    const leftTransform = {
      position: { x: -3.5, y: 0.82, z: 0 },
      rotation: QUAT_IDENTITY,
      scale: VEC3_ONE,
    };
    commands.spawn(
      Game.Command.spawn(
        [Renderable, { kind: 'drone-orbiter' }],
        [T3D.Transform, leftTransform],
        [T3D.PreviousTransform, leftTransform],
        [VisualState, { flashUntil: null, accent: 0.5 }],
        [Collider, { radius: ENEMY_RADIUS }],
        [
          Enemy,
          {
            variant: 'orbiter',
            hp: 2,
            maxHp: 2,
            orbitRadius: 3.5,
            orbitAngle: Math.PI,
            orbitSpeed: 0.01,
            points: 100,
            hoverHeight: 0.82,
          },
        ],
      ),
    );
  },
);

const placeSingleLeftEnemySchedule = Game.Schedule(
  PlaceSingleLeftEnemy,
  Game.Schedule.applyDeferred(),
);

describe('Prism Orbit deterministic ECS simulation', () => {
  it('replays bit-identically across independent headless runs with scripted keyboard and aim input', () => {
    const timeline: PrismKeyboardTimeline = [
      { frame: 1, press: ['move.right'] },
      { frame: 25, press: ['pulse'], release: ['pulse'] },
      { frame: 45, release: ['move.right'], press: ['move.up'] },
      { frame: 95, release: ['move.up'], press: ['move.left'] },
      { frame: 150, press: ['pulse'], release: ['pulse'] },
      { frame: 170, release: ['move.left'] },
    ];
    const aimTimeline: PrismAimTimeline = [
      { frame: 0, aim: { active: true, x: 8, z: 0 } },
      { frame: 40, aim: { active: true, x: -6, z: 5 } },
      { frame: 100, aim: { active: true, x: 0, z: -9 } },
      { frame: 160, aim: { active: true, x: 4, z: 7 } },
    ];

    const report = verifyDeterminism({
      createRuntime: () => bootSim(timeline, 0x1234abcd, aimTimeline),
      ticks: 210,
      step: (runtime) => runtime.tick(update),
      checkEveryTick: true,
      verifySnapshotRoundTrip: true,
    });

    expect(report.deterministic).toBe(true);
    expect(report.divergedAtTick).toBeNull();
    expect(report.checksumA).toBe(report.checksumB);
  });

  it('round-trips Zod 4 codecs, Deadlines, Random, and GameFlow state cleanly through JSON', () => {
    const timeline: PrismKeyboardTimeline = [
      { frame: 2, press: ['move.right', 'move.down'] },
      { frame: 15, press: ['pulse'], release: ['pulse'] },
      { frame: 60, release: ['move.right', 'move.down'] },
    ];
    const aimTimeline: PrismAimTimeline = [
      { frame: 0, aim: { active: true, x: 7, z: -3 } },
      { frame: 35, aim: { active: true, x: -5, z: 6 } },
    ];
    const runtime = bootSim(timeline, 0x778899aa, aimTimeline);
    const stepped = stepFixedTicks(runtime, update, 90);
    expect(stepped.ok).toBe(true);

    const before = Inspector.run(runtime, InspectHud);
    expect(before.step).toBe(90);
    expect(before.pulseBasisPoints).toBeGreaterThanOrEqual(0);
    expect(before.pulseBasisPoints).toBeLessThanOrEqual(1000);

    const report = assertSnapshotRoundTrip(runtime);
    expect(report.checksumBefore).toBe(report.checksumAfter);
    // PulseCharge codec encodes exact integer basisPoints in JSON.
    expect(report.json).toContain('Game/PulseCharge');

    // Restoring into a brand-new runtime produces identical Inspector output & checksum.
    const fresh = makeSimulation({ controls: createScriptedKeyboard([]), seed: 0x778899aa });
    const restored = Snapshot.restore(fresh, JSON.parse(report.json) as unknown);
    expect(restored.ok).toBe(true);
    const after = Inspector.run(fresh, InspectHud);
    expect(after).toEqual(before);
  });

  it('moves the player with WASD/Arrow vectors and clamps cleanly against arena perimeter', () => {
    const runtime = bootSim([{ frame: 0, press: ['move.right'] }]);
    const start = Inspector.run(runtime, InspectHud);
    expect(start.playerX).toBe(0);
    expect(start.playerZ).toBe(0);

    const shortMove = stepFixedTicks(runtime, update, 30);
    expect(shortMove.ok).toBe(true);
    const mid = Inspector.run(runtime, InspectHud);
    expect(mid.playerX).toBeGreaterThan(3.0);
    expect(Math.abs(mid.playerZ)).toBeLessThan(0.01);

    // Keep pushing right until hitting the outer boundary wall.
    const longMove = stepFixedTicks(runtime, update, 180);
    expect(longMove.ok).toBe(true);
    const clamped = Inspector.run(runtime, InspectHud);
    const maxAllowed = ARENA_RADIUS - PLAYER_RADIUS + 0.001;
    expect(Math.hypot(clamped.playerX, clamped.playerZ)).toBeLessThanOrEqual(maxAllowed);
  });

  it('fires directly toward mouse aim (+X) even when an enemy sits to the left (-X), with zero auto-aim', () => {
    const aimTimeline: PrismAimTimeline = [
      { frame: 0, aim: { active: true, x: 8, z: 0 } },
      { frame: 20, aim: { active: true, x: -6, z: -8 } },
    ];
    const runtime = bootSim([], 0x42424242, aimTimeline);
    expect(runtime.tick(placeSingleLeftEnemySchedule).ok).toBe(true);

    // Confirm enemy is positioned strictly on the left (-X).
    const beforeFire = Inspector.run(runtime, InspectCombatState);
    expect(beforeFire.enemies.length).toBe(1);
    expect(beforeFire.enemies[0]!.x).toBeLessThan(-3);

    // Step until the first shot fires (AUTO_FIRE_SECONDS = 0.24s => ~15 ticks at 60 Hz).
    expect(stepFixedTicks(runtime, update, 16).ok).toBe(true);
    const afterRightShot = Inspector.run(runtime, InspectCombatState);
    expect(afterRightShot.enemies.some((e) => e.x < -2)).toBe(true);
    expect(afterRightShot.playerFacingYaw).toBeCloseTo(Math.PI / 2, 4);
    expect(afterRightShot.projectiles.length).toBeGreaterThanOrEqual(1);

    const firstShot = afterRightShot.projectiles[0]!;
    expect(firstShot.x).toBeGreaterThan(0.5);
    expect(firstShot.vx).toBeCloseTo(PROJECTILE_SPEED, 3);
    expect(Math.abs(firstShot.vz)).toBeLessThan(1e-4);

    // Advance 6 more ticks and verify the projectile travelled further right (+X).
    expect(stepFixedTicks(runtime, update, 6).ok).toBe(true);
    const midFlight = Inspector.run(runtime, InspectCombatState);
    const movedRight = midFlight.projectiles.some(
      (p) => p.vx > PROJECTILE_SPEED * 0.99 && p.x > firstShot.x + 1.0,
    );
    expect(movedRight).toBe(true);

    // Aim switched at frame 20 to (-6, -8) => unit vector (-0.6, -0.8); verify next shot matches it.
    expect(stepFixedTicks(runtime, update, 16).ok).toBe(true);
    const afterDiagonalShot = Inspector.run(runtime, InspectCombatState);
    const diagonalShot = afterDiagonalShot.projectiles.find((p) => p.vx < -5 && p.vz < -5);
    expect(diagonalShot).toBeDefined();
    expect(diagonalShot!.vx).toBeCloseTo(-0.6 * PROJECTILE_SPEED, 3);
    expect(diagonalShot!.vz).toBeCloseTo(-0.8 * PROJECTILE_SPEED, 3);
  });

  it('falls back cleanly to player facing direction before mouse move or when cursor is on top of player', () => {
    // 1) Before any mouse move has occurred: initial facingYaw is 0 (+Z).
    const noMouseRuntime = bootSim([], 0x11112222, []);
    expect(stepFixedTicks(noMouseRuntime, update, 16).ok).toBe(true);
    const noMouseState = Inspector.run(noMouseRuntime, InspectCombatState);
    expect(noMouseState.projectiles.length).toBeGreaterThanOrEqual(1);
    expect(Math.abs(noMouseState.projectiles[0]!.vx)).toBeLessThan(1e-4);
    expect(noMouseState.projectiles[0]!.vz).toBeCloseTo(PROJECTILE_SPEED, 3);

    // 2) Aim right (+X) first so facingYaw = +PI/2, then place cursor directly on player (0, 0).
    const onPlayerRuntime = bootSim([], 0x11112222, [
      { frame: 0, aim: { active: true, x: 6, z: 0 } },
      { frame: 5, aim: { active: true, x: 0, z: 0 } },
    ]);
    expect(stepFixedTicks(onPlayerRuntime, update, 16).ok).toBe(true);
    const onPlayerState = Inspector.run(onPlayerRuntime, InspectCombatState);
    expect(onPlayerState.playerFacingYaw).toBeCloseTo(Math.PI / 2, 4);
    expect(onPlayerState.projectiles.length).toBeGreaterThanOrEqual(1);
    const fallbackShot = onPlayerState.projectiles[0]!;
    expect(Number.isFinite(fallbackShot.vx)).toBe(true);
    expect(Number.isFinite(fallbackShot.vz)).toBe(true);
    expect(fallbackShot.vx).toBeCloseTo(PROJECTILE_SPEED, 3);
    expect(Math.abs(fallbackShot.vz)).toBeLessThan(1e-4);
  });

  it('auto-fires projectiles, triggers Pulse bursts, destroys enemies, drops shards, and escalates waves', () => {
    const timeline: PrismKeyboardTimeline = [
      { frame: 5, press: ['move.right'] },
      { frame: 35, release: ['move.right'], press: ['move.down'] },
      { frame: 75, release: ['move.down'], press: ['move.left'] },
      { frame: 120, release: ['move.left'], press: ['move.up'] },
      { frame: 165, release: ['move.up'] },
    ];
    const runtime = bootSim(timeline, 0x50524953);
    const sfxReader = Events.reader(runtime, GameSfxEvent);

    let sawShoot = false;
    let sawPulse = false;
    let sawDestroy = false;
    let sawWaveUp = false;

    for (let tick = 0; tick < 900; tick++) {
      // Trigger periodic pulse bursts via HostIntent once recharged.
      if (tick === 20 || tick === 180 || tick === 340 || tick === 500 || tick === 660) {
        Events.send(runtime, HostIntent, { kind: 'pulse' });
      }

      const res = runtime.tick(update);
      expect(res.ok).toBe(true);

      for (const { value } of sfxReader.take()) {
        if (value.kind === 'shoot') {
          sawShoot = true;
        } else if (value.kind === 'pulse') {
          sawPulse = true;
        } else if (value.kind === 'enemyDestroyed') {
          sawDestroy = true;
        } else if (value.kind === 'waveUp') {
          sawWaveUp = true;
        }
      }

      const hud = Inspector.run(runtime, InspectHud);
      if (hud.wave >= 2) {
        break;
      }
    }

    sfxReader.close();
    const endHud = Inspector.run(runtime, InspectHud);
    expect(sawShoot).toBe(true);
    expect(sawPulse).toBe(true);
    expect(sawDestroy).toBe(true);
    expect(sawWaveUp).toBe(true);
    expect(endHud.score).toBeGreaterThan(0);
    expect(endHud.totalKills).toBeGreaterThanOrEqual(6);
    expect(endHud.wave).toBeGreaterThanOrEqual(2);
  });

  it('pauses time on P / HostIntent and resets arena cleanly on R / HostIntent', () => {
    const runtime = bootSim([
      { frame: 0, press: ['move.right'] },
      { frame: 20, release: ['move.right'] },
    ]);

    expect(stepFixedTicks(runtime, update, 25).ok).toBe(true);
    const beforePause = Inspector.run(runtime, InspectHud);
    expect(beforePause.phase).toBe('Playing');
    expect(beforePause.step).toBe(25);

    Events.send(runtime, HostIntent, { kind: 'togglePause' });
    expect(stepFixedTicks(runtime, update, 30).ok).toBe(true);
    const whilePaused = Inspector.run(runtime, InspectHud);
    expect(whilePaused.phase).toBe('Paused');
    expect(whilePaused.step).toBe(25); // Clock held while Paused!

    // Restart while paused returns cleanly to Playing at origin.
    Events.send(runtime, HostIntent, { kind: 'restart' });
    expect(stepFixedTicks(runtime, update, 2).ok).toBe(true);
    const afterRestart = Inspector.run(runtime, InspectHud);
    expect(afterRestart.phase).toBe('Playing');
    expect(afterRestart.score).toBe(0);
    expect(afterRestart.wave).toBe(1);
    expect(Math.abs(afterRestart.playerX)).toBeLessThan(0.05);
    expect(Math.abs(afterRestart.playerZ)).toBeLessThan(0.05);

    // Scripted keyboard P pauses and R restarts cleanly too.
    const kbRuntime = bootSim([
      { frame: 0, press: ['move.right'] },
      { frame: 10, press: ['pause'], release: ['move.right', 'pause'] },
      { frame: 25, press: ['restart'], release: ['restart'] },
    ]);
    expect(stepFixedTicks(kbRuntime, update, 15).ok).toBe(true);
    expect(Inspector.run(kbRuntime, InspectHud).phase).toBe('Paused');
    expect(stepFixedTicks(kbRuntime, update, 15).ok).toBe(true);
    const kbRestarted = Inspector.run(kbRuntime, InspectHud);
    expect(kbRestarted.phase).toBe('Playing');
    expect(kbRestarted.score).toBe(0);
  });
});

describe('Prism Orbit headless Rapier3D physics integration (brought/physics3d)', () => {
  it('initializes Rapier3D, resolves static arena pillar collisions, and runs deterministic 3D world steps', async () => {
    await initPhysics3D();
    expect(isPhysics3DInitialized()).toBe(true);

    // 1) Direct createWorld3D rigid-body drop & bounce verification.
    const world = createWorld3D({ x: 0, y: -9.81, z: 0 });
    try {
      const floor = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0));
      world.createCollider(RAPIER.ColliderDesc.cylinder(0.5, ARENA_RADIUS), floor);

      const prismBody = world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 6, 0),
      );
      world.createCollider(RAPIER.ColliderDesc.ball(0.5).setRestitution(0.25), prismBody);

      for (let i = 0; i < 120; i++) {
        world.step();
      }

      const settled = prismBody.translation();
      expect(settled.y).toBeGreaterThan(0.35);
      expect(settled.y).toBeLessThan(0.8);
    } finally {
      world.free();
    }

    // 2) Rapier3D ArenaCollider pillar push-out & deterministic ECS run.
    const pillar = PILLAR_POSITIONS[0]!;
    const colliderA = createRapierArenaCollider();
    const colliderB = createRapierArenaCollider();
    try {
      expect(colliderA.backend).toBe('rapier3d');
      const pushed = colliderA.resolveCircle(pillar.x + 0.2, pillar.z, PLAYER_RADIUS);
      expect(pushed.hitObstacle).toBe(true);
      const distFromPillar = Math.hypot(pushed.x - pillar.x, pushed.z - pillar.z);
      expect(distFromPillar).toBeCloseTo(PILLAR_RADIUS + PLAYER_RADIUS, 4);

      const report = assertDeterministicRun({
        createRuntime: () => {
          const collider = colliderA;
          const rt = makeSimulation({
            controls: createScriptedKeyboard([
              { frame: 0, press: ['move.right', 'move.down'] },
              { frame: 75, release: ['move.right', 'move.down'] },
            ]),
            collider,
            seed: 0xabcdef01,
          });
          const res = rt.tick(setup);
          expect(res.ok).toBe(true);
          return rt;
        },
        ticks: 90,
        step: (rt) => rt.tick(update),
        checkEveryTick: true,
        verifySnapshotRoundTrip: true,
      });
      expect(report.deterministic).toBe(true);
    } finally {
      colliderA.dispose();
      colliderB.dispose();
    }

    // 3) Deterministic Rapier3D bounce impulse probe matches across independent runs.
    const bounceA = await simulateRapierArenaBounce({
      startPosition: { x: 0, y: 2.5, z: 0 },
      linearImpulse: { x: 4.5, y: 2.0, z: 4.5 },
      steps: 90,
    });
    const bounceB = await simulateRapierArenaBounce({
      startPosition: { x: 0, y: 2.5, z: 0 },
      linearImpulse: { x: 4.5, y: 2.0, z: 4.5 },
      steps: 90,
    });
    expect(bounceA).toEqual(bounceB);
  });
});
