import {
  Clock,
  Command,
  Condition,
  InputCapture,
  Ops,
  QUAT_IDENTITY,
  Random,
  VEC3_ONE,
  quatFromAxisAngle,
  quatFromEulerY,
  type Entity,
  type Transform3DData,
} from 'brought';
import {
  AIM_MIN_DISTANCE,
  ARENA_RADIUS,
  AUTO_FIRE_SECONDS,
  COMBO_WINDOW_SECONDS,
  ENEMY_MAX_ACTIVE_BASE,
  ENEMY_MAX_ACTIVE_CAP,
  ENEMY_RADIUS,
  HIT_FLASH_SECONDS,
  INVULN_SECONDS,
  PILLAR_HEIGHT,
  PILLAR_POSITIONS,
  PLAYER_HEIGHT,
  PLAYER_MAX_HP,
  PLAYER_RADIUS,
  PLAYER_SPEED,
  PROJECTILE_DAMAGE,
  PROJECTILE_LIFETIME_SECONDS,
  PROJECTILE_RADIUS,
  PROJECTILE_SPEED,
  PULSE_COOLDOWN_SECONDS,
  PULSE_DAMAGE,
  PULSE_RADIUS,
  PULSE_RING_SECONDS,
  SHARD_BASE_POINTS,
  SHARD_HEIGHT,
  SHARD_LIFETIME_SECONDS,
  SHARD_MAGNET_RADIUS,
  SHARD_MAGNET_SPEED,
  SHARD_PICKUP_RADIUS,
  SHARD_RADIUS,
  WAVE_BASE_TARGET_KILLS,
} from './constants.ts';
import {
  Aim,
  AimInput,
  ArenaCollider,
  ArenaState,
  Collider,
  ControlsInput,
  Enemy,
  Game,
  GameFlow,
  GameSfxEvent,
  HostIntent,
  Input,
  Player,
  Projectile,
  PulseCharge,
  PulseTriggered,
  PulseWave,
  Renderable,
  Rng,
  Root,
  STEP,
  Shard,
  T3D,
  Time,
  Velocity3D,
  VisualState,
  makePulseCharge,
  type EnemyVariant,
} from './schema.ts';

const ONE_STEP = Clock.durationOfSteps(STEP, 1);
const AUTO_FIRE_DURATION = Clock.duration(STEP, AUTO_FIRE_SECONDS);
const PULSE_COOLDOWN_DURATION = Clock.duration(STEP, PULSE_COOLDOWN_SECONDS);
const PULSE_RING_DURATION = Clock.duration(STEP, PULSE_RING_SECONDS);
const INVULN_DURATION = Clock.duration(STEP, INVULN_SECONDS);
const HIT_FLASH_DURATION = Clock.duration(STEP, HIT_FLASH_SECONDS);
const PROJECTILE_LIFETIME_DURATION = Clock.duration(STEP, PROJECTILE_LIFETIME_SECONDS);
const SHARD_LIFETIME_DURATION = Clock.duration(STEP, SHARD_LIFETIME_SECONDS);
const COMBO_WINDOW_DURATION = Clock.duration(STEP, COMBO_WINDOW_SECONDS);
const INITIAL_SPAWN_DELAY = Clock.duration(STEP, 1.2);
const WAVE_MIN_SPAWN_DELAY = Clock.duration(STEP, 0.45);
const WAVE_MID_SPAWN_DELAY = Clock.duration(STEP, 0.85);
const WAVE_EARLY_SPAWN_DELAY = Clock.duration(STEP, 1.25);

const TAU = Math.PI * 2;
const AXIS_DIAG = Object.freeze({ x: 0.35, y: 1, z: 0.25 });
const AXIS_SHARD = Object.freeze({ x: 0.22, y: 1, z: 0.18 });

const isPlaying = Condition.inState(GameFlow, 'Playing');
const isNotPlaying = Condition.not(isPlaying);

function clampPan(worldX: number): number {
  const ratio = worldX / ARENA_RADIUS;
  if (ratio < -1) {
    return -1;
  }
  if (ratio > 1) {
    return 1;
  }
  return ratio;
}

function makeTransform(
  x: number,
  y: number,
  z: number,
  rotation = QUAT_IDENTITY,
  scale = VEC3_ONE,
): Transform3DData {
  return {
    position: { x, y, z },
    rotation,
    scale,
  };
}

function waveTargetFor(wave: number): number {
  return WAVE_BASE_TARGET_KILLS + (wave - 1) * 4;
}

function waveSpawnDuration(wave: number): Clock.Duration<60> {
  if (wave >= 5) {
    return WAVE_MIN_SPAWN_DELAY;
  }
  if (wave >= 3) {
    return WAVE_MID_SPAWN_DELAY;
  }
  return WAVE_EARLY_SPAWN_DELAY;
}

function maxActiveEnemiesFor(wave: number): number {
  return Math.min(ENEMY_MAX_ACTIVE_CAP, ENEMY_MAX_ACTIVE_BASE + (wave - 1) * 2);
}

function buildPlayerDraft(time: Clock.Time<60>) {
  const startTransform = makeTransform(0, PLAYER_HEIGHT, 0);
  return Game.Command.spawn(
    [Renderable, { kind: 'player' }],
    [T3D.Transform, startTransform],
    [T3D.PreviousTransform, startTransform],
    [VisualState, { flashUntil: null, accent: 1 }],
    [Collider, { radius: PLAYER_RADIUS }],
    [
      Player,
      {
        hp: PLAYER_MAX_HP,
        maxHp: PLAYER_MAX_HP,
        invulnUntil: null,
        nextFireAt: Clock.deadline(time, AUTO_FIRE_DURATION),
        nextPulseAt: Clock.deadline(time, ONE_STEP),
        facingYaw: 0,
      },
    ],
    [PulseCharge, makePulseCharge(1000)],
  );
}

function buildEnemyDraft(
  variant: EnemyVariant,
  wave: number,
  angle: number,
  orbitRadius: number,
  directionSign: number,
) {
  const x = Ops.cos(angle) * orbitRadius;
  const z = Ops.sin(angle) * orbitRadius;
  const hoverHeight = variant === 'striker' ? 0.96 : 0.82;
  const maxHp =
    variant === 'striker' ? 2 + Math.floor((wave - 1) / 2) : 1 + Math.floor((wave - 1) / 3);
  const orbitSpeed =
    directionSign *
    (variant === 'striker' ? 0.72 + wave * 0.06 : 0.95 + wave * 0.08);
  const points = variant === 'striker' ? 160 : 100;
  const startTransform = makeTransform(x, hoverHeight, z, quatFromEulerY(-angle));
  return Game.Command.spawn(
    [Renderable, { kind: variant === 'striker' ? 'drone-striker' : 'drone-orbiter' }],
    [T3D.Transform, startTransform],
    [T3D.PreviousTransform, startTransform],
    [VisualState, { flashUntil: null, accent: variant === 'striker' ? 1 : 0.45 }],
    [Collider, { radius: ENEMY_RADIUS }],
    [
      Enemy,
      {
        variant,
        hp: maxHp,
        maxHp,
        orbitRadius,
        orbitAngle: angle,
        orbitSpeed,
        points,
        hoverHeight,
      },
    ],
  );
}

function buildShardDraft(x: number, z: number, time: Clock.Time<60>, bobPhase: number) {
  const startTransform = makeTransform(x, SHARD_HEIGHT, z, quatFromAxisAngle(AXIS_SHARD, bobPhase));
  return Game.Command.spawn(
    [Renderable, { kind: 'shard' }],
    [T3D.Transform, startTransform],
    [T3D.PreviousTransform, startTransform],
    [VisualState, { flashUntil: null, accent: 0.9 }],
    [Collider, { radius: SHARD_RADIUS }],
    [
      Shard,
      {
        value: SHARD_BASE_POINTS,
        expiresAt: Clock.deadline(time, SHARD_LIFETIME_DURATION),
        bobPhase,
      },
    ],
  );
}

// ── Core Systems ────────────────────────────────────────────────────────

export const CaptureInput = InputCapture.system(Game, {
  name: 'Game/CaptureInput',
  source: ControlsInput,
  resource: Input,
});

export const CaptureAim = InputCapture.system(Game, {
  name: 'Game/CaptureAim',
  source: AimInput,
  resource: Aim,
});

export const AdvanceTime = Clock.system(Game, {
  name: 'Game/AdvanceTime',
  resource: Time,
  hold: [isNotPlaying],
});

export const SetupArena = Game.System(
  'Game/SetupArena',
  {
    resources: {
      time: Game.System.readResource(Time),
      rng: Game.System.writeResource(Rng),
      arena: Game.System.writeResource(ArenaState),
    },
    commands: Command.allow(
      Command.spawns(
        Renderable,
        T3D.Transform,
        T3D.PreviousTransform,
        VisualState,
        Collider,
        Player,
        PulseCharge,
        Enemy,
        Shard,
      ),
    ),
  },
  ({ resources, commands }) => {
    const time = resources.time.get();
    const random = Random.draw(resources.rng);

    for (let idx = 0; idx < PILLAR_POSITIONS.length; idx++) {
      const pos = PILLAR_POSITIONS[idx]!;
      const pillarTransform = makeTransform(pos.x, PILLAR_HEIGHT * 0.5, pos.z);
      commands.spawn(
        Game.Command.spawn(
          [Renderable, { kind: 'pillar' }],
          [T3D.Transform, pillarTransform],
          [T3D.PreviousTransform, pillarTransform],
          [VisualState, { flashUntil: null, accent: 0.6 }],
        ),
      );
    }

    commands.spawn(buildPlayerDraft(time));

    for (let i = 0; i < 4; i++) {
      const angle = (i / 4) * TAU + random.range(-0.18, 0.18);
      const radius = random.range(7.2, 8.9);
      const variant: EnemyVariant = i === 3 ? 'striker' : 'orbiter';
      const dir = i % 2 === 0 ? 1 : -1;
      commands.spawn(buildEnemyDraft(variant, 1, angle, radius, dir));
    }

    for (let i = 0; i < 2; i++) {
      const angle = 0.65 + i * Math.PI;
      const sx = Ops.cos(angle) * 3.4;
      const sz = Ops.sin(angle) * 3.4;
      commands.spawn(buildShardDraft(sx, sz, time, i * 1.4));
    }

    resources.arena.set({
      score: 0,
      highScore: resources.arena.get().highScore,
      wave: 1,
      waveKills: 0,
      waveTargetKills: waveTargetFor(1),
      shardsCollected: 0,
      totalKills: 0,
      nextSpawnAt: Clock.deadline(time, INITIAL_SPAWN_DELAY),
      combo: 0,
      comboExpiresAt: null,
    });
  },
);

export const HandleFlowIntents = Game.System(
  'Game/HandleFlowIntents',
  {
    resources: {
      input: Game.System.readResource(Input),
      time: Game.System.readResource(Time),
      rng: Game.System.writeResource(Rng),
      arena: Game.System.writeResource(ArenaState),
    },
    events: {
      intents: Game.System.readEvent(HostIntent),
      sfx: Game.System.writeEvent(GameSfxEvent),
    },
    machines: {
      flow: Game.System.machine(GameFlow),
    },
    nextMachines: {
      flow: Game.System.nextState(GameFlow),
    },
    queries: {
      players: Game.Query({ selection: { player: Game.Query.read(Player) } }),
      enemies: Game.Query({ selection: { enemy: Game.Query.read(Enemy) } }),
      projectiles: Game.Query({ selection: { projectile: Game.Query.read(Projectile) } }),
      shards: Game.Query({ selection: { shard: Game.Query.read(Shard) } }),
      pulseWaves: Game.Query({ selection: { wave: Game.Query.read(PulseWave) } }),
    },
    commands: Command.allow(
      Command.despawns(Player, Enemy, Projectile, Shard, PulseWave),
      Command.spawns(
        Renderable,
        T3D.Transform,
        T3D.PreviousTransform,
        VisualState,
        Collider,
        Player,
        PulseCharge,
        Enemy,
        Shard,
      ),
    ),
  },
  ({ resources, events, machines, nextMachines, queries, commands }) => {
    const input = resources.input.get();
    let wantsPause = input.actions.pause.pressed;
    let wantsRestart = input.actions.restart.pressed;

    for (const intent of events.intents.all()) {
      if (intent.kind === 'togglePause') {
        wantsPause = true;
      } else if (intent.kind === 'restart') {
        wantsRestart = true;
      }
    }

    const currentFlow = machines.flow.get();

    if (wantsRestart) {
      for (const { count, entities } of queries.players.each()) {
        for (let i = 0; i < count; i++) {
          commands.despawn(entities[i]!);
        }
      }
      for (const { count, entities } of queries.enemies.each()) {
        for (let i = 0; i < count; i++) {
          commands.despawn(entities[i]!);
        }
      }
      for (const { count, entities } of queries.projectiles.each()) {
        for (let i = 0; i < count; i++) {
          commands.despawn(entities[i]!);
        }
      }
      for (const { count, entities } of queries.shards.each()) {
        for (let i = 0; i < count; i++) {
          commands.despawn(entities[i]!);
        }
      }
      for (const { count, entities } of queries.pulseWaves.each()) {
        for (let i = 0; i < count; i++) {
          commands.despawn(entities[i]!);
        }
      }

      const time = resources.time.get();
      const random = Random.draw(resources.rng);
      const prevArena = resources.arena.get();

      commands.spawn(buildPlayerDraft(time));
      for (let i = 0; i < 4; i++) {
        const angle = (i / 4) * TAU + random.range(-0.18, 0.18);
        const radius = random.range(7.2, 8.9);
        const variant: EnemyVariant = i === 3 ? 'striker' : 'orbiter';
        commands.spawn(buildEnemyDraft(variant, 1, angle, radius, i % 2 === 0 ? 1 : -1));
      }
      for (let i = 0; i < 2; i++) {
        const angle = 0.65 + i * Math.PI;
        commands.spawn(
          buildShardDraft(Ops.cos(angle) * 3.4, Ops.sin(angle) * 3.4, time, i * 1.4),
        );
      }

      resources.arena.set({
        score: 0,
        highScore: Math.max(prevArena.highScore, prevArena.score),
        wave: 1,
        waveKills: 0,
        waveTargetKills: waveTargetFor(1),
        shardsCollected: 0,
        totalKills: 0,
        nextSpawnAt: Clock.deadline(time, INITIAL_SPAWN_DELAY),
        combo: 0,
        comboExpiresAt: null,
      });

      if (currentFlow._tag === 'Paused') {
        const moved = nextMachines.flow.transition({ from: 'Paused', to: 'Playing' });
        if (!moved.ok) {
          return;
        }
      } else if (currentFlow._tag === 'GameOver') {
        const moved = nextMachines.flow.transition({ from: 'GameOver', to: 'Playing' });
        if (!moved.ok) {
          return;
        }
      }
      events.sfx.emit({ kind: 'uiClick' });
      return;
    }

    if (wantsPause) {
      if (currentFlow._tag === 'Playing') {
        const moved = nextMachines.flow.transition({ from: 'Playing', to: 'Paused' });
        if (moved.ok) {
          events.sfx.emit({ kind: 'uiClick' });
        }
      } else if (currentFlow._tag === 'Paused') {
        const moved = nextMachines.flow.transition({ from: 'Paused', to: 'Playing' });
        if (moved.ok) {
          events.sfx.emit({ kind: 'uiClick' });
        }
      }
    }
  },
);

export const SnapshotPreviousTransforms = Game.System(
  'Game/SnapshotPreviousTransforms',
  {
    queries: {
      bodies: Game.Query({
        selection: {
          current: Game.Query.read(T3D.Transform),
          previous: Game.Query.write(T3D.PreviousTransform),
        },
      }),
    },
  },
  ({ queries }) => {
    for (const { count, current, previous } of queries.bodies.each()) {
      for (let i = 0; i < count; i++) {
        previous[i] = current[i]!;
      }
    }
  },
);

export const UpdatePlayerMovementAndPulse = Game.System(
  'Game/UpdatePlayerMovementAndPulse',
  {
    resources: {
      time: Game.System.readResource(Time),
      input: Game.System.readResource(Input),
      aim: Game.System.readResource(Aim),
    },
    services: {
      collider: Game.System.service(ArenaCollider),
    },
    events: {
      intents: Game.System.readEvent(HostIntent),
      pulse: Game.System.writeEvent(PulseTriggered),
      sfx: Game.System.writeEvent(GameSfxEvent),
    },
    queries: {
      players: Game.Query({
        selection: {
          player: Game.Query.write(Player),
          charge: Game.Query.write(PulseCharge),
          transform: Game.Query.write(T3D.Transform),
          visual: Game.Query.write(VisualState),
          collider: Game.Query.read(Collider),
        },
      }),
    },
    commands: Command.allow(
      Command.spawns(
        Renderable,
        T3D.Transform,
        T3D.PreviousTransform,
        VisualState,
        Velocity3D,
        Collider,
        Projectile,
        PulseWave,
      ),
    ),
  },
  ({ resources, services, events, queries, commands }) => {
    const time = resources.time.get();
    const input = resources.input.get();
    const aim = resources.aim.get();
    const dt = time.dt;
    const elapsed = Clock.elapsed(time);

    let wantsPulse = input.actions.pulse.pressed;
    for (const intent of events.intents.all()) {
      if (intent.kind === 'pulse') {
        wantsPulse = true;
      }
    }

    const move = input.vectors.move;

    for (const { count, player, charge, transform, visual, collider } of queries.players.each()) {
      for (let i = 0; i < count; i++) {
        const p = player[i]!;
        const t = transform[i]!;
        const col = collider[i]!;
        const vis = visual[i]!;

        const rawX = t.position.x + move.x * PLAYER_SPEED * dt;
        const rawZ = t.position.z + move.y * PLAYER_SPEED * dt;
        const resolved = services.collider.resolveCircle(rawX, rawZ, col.radius);

        let facingYaw = p.facingYaw;
        let aimDirX = Ops.sin(facingYaw);
        let aimDirZ = Ops.cos(facingYaw);

        if (aim.active && Number.isFinite(aim.x) && Number.isFinite(aim.z)) {
          const dx = aim.x - resolved.x;
          const dz = aim.z - resolved.z;
          const dist = Ops.hypot(dx, dz);
          if (dist > AIM_MIN_DISTANCE) {
            aimDirX = dx / dist;
            aimDirZ = dz / dist;
            facingYaw = Ops.atan2(aimDirX, aimDirZ);
          }
        } else if (move.x * move.x + move.y * move.y > 0.01) {
          facingYaw = Ops.atan2(move.x, move.y);
          aimDirX = Ops.sin(facingYaw);
          aimDirZ = Ops.cos(facingYaw);
        }

        const bobY = PLAYER_HEIGHT + Ops.sin(elapsed * 3.4) * 0.08;
        const rotation = quatFromEulerY(facingYaw);
        transform[i] = makeTransform(resolved.x, bobY, resolved.z, rotation);

        // Compute pulse energy charge deterministically from integer Clock steps.
        const pulseReady = Clock.reached(time, p.nextPulseAt);
        let nextPulseAt = p.nextPulseAt;
        let basisPoints = 1000;

        if (!pulseReady) {
          const remainingSteps = Math.max(0, p.nextPulseAt - time.step);
          const totalSteps = PULSE_COOLDOWN_DURATION.steps;
          const elapsedSteps = Math.max(0, totalSteps - remainingSteps);
          basisPoints = Math.round((elapsedSteps / totalSteps) * 1000);
        }

        const currentCharge = makePulseCharge(basisPoints);
        let finalCharge = currentCharge;

        if (wantsPulse && pulseReady && currentCharge.basisPoints >= 1000) {
          nextPulseAt = Clock.deadline(time, PULSE_COOLDOWN_DURATION);
          finalCharge = makePulseCharge(0);

          const ringTransform = makeTransform(
            resolved.x,
            0.35,
            resolved.z,
            QUAT_IDENTITY,
            { x: 0.4, y: 1, z: 0.4 },
          );
          commands.spawn(
            Game.Command.spawn(
              [Renderable, { kind: 'pulse-ring' }],
              [T3D.Transform, ringTransform],
              [T3D.PreviousTransform, ringTransform],
              [VisualState, { flashUntil: null, accent: 1 }],
              [
                PulseWave,
                {
                  startedAt: Clock.deadline(time, ONE_STEP),
                  expiresAt: Clock.deadline(time, PULSE_RING_DURATION),
                  maxRadius: PULSE_RADIUS,
                },
              ],
            ),
          );

          events.pulse.emit({
            originX: resolved.x,
            originZ: resolved.z,
            radius: PULSE_RADIUS,
          });
        }

        let nextFireAt = p.nextFireAt;
        if (Clock.reached(time, p.nextFireAt)) {
          const spawnX = resolved.x + aimDirX * (col.radius + 0.35);
          const spawnZ = resolved.z + aimDirZ * (col.radius + 0.35);
          const projYaw = Ops.atan2(aimDirX, aimDirZ);
          const projTransform = makeTransform(
            spawnX,
            PLAYER_HEIGHT,
            spawnZ,
            quatFromEulerY(projYaw),
          );
          commands.spawn(
            Game.Command.spawn(
              [Renderable, { kind: 'projectile' }],
              [T3D.Transform, projTransform],
              [T3D.PreviousTransform, projTransform],
              [VisualState, { flashUntil: null, accent: 1 }],
              [Velocity3D, { x: aimDirX * PROJECTILE_SPEED, y: 0, z: aimDirZ * PROJECTILE_SPEED }],
              [Collider, { radius: PROJECTILE_RADIUS }],
              [
                Projectile,
                {
                  damage: PROJECTILE_DAMAGE,
                  expiresAt: Clock.deadline(time, PROJECTILE_LIFETIME_DURATION),
                },
              ],
            ),
          );
          nextFireAt = Clock.deadline(time, AUTO_FIRE_DURATION);
          events.sfx.emit({ kind: 'shoot', pan: clampPan(resolved.x) });
        }

        charge[i] = finalCharge;
        player[i] = {
          hp: p.hp,
          maxHp: p.maxHp,
          invulnUntil: p.invulnUntil,
          nextFireAt,
          nextPulseAt,
          facingYaw,
        };
        visual[i] = {
          flashUntil: vis.flashUntil,
          accent: finalCharge.ratio,
        };
      }
    }
  },
);

export const SpawnEnemyWaves = Game.System(
  'Game/SpawnEnemyWaves',
  {
    resources: {
      time: Game.System.readResource(Time),
      rng: Game.System.writeResource(Rng),
      arena: Game.System.writeResource(ArenaState),
    },
    queries: {
      enemies: Game.Query({ selection: { enemy: Game.Query.read(Enemy) } }),
    },
    commands: Command.allow(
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
  ({ resources, queries, commands }) => {
    const time = resources.time.get();
    const arena = resources.arena.get();

    if (!Clock.reached(time, arena.nextSpawnAt)) {
      return;
    }

    let activeCount = 0;
    for (const batch of queries.enemies.each()) {
      activeCount += batch.count;
    }

    const cap = maxActiveEnemiesFor(arena.wave);
    if (activeCount >= cap) {
      return;
    }

    const random = Random.draw(resources.rng);
    const angle = random.range(0, TAU);
    const orbitRadius = random.range(6.8, ARENA_RADIUS - 1.0);
    const strikerChance = Math.min(0.6, 0.22 + (arena.wave - 1) * 0.08);
    const variant: EnemyVariant = random.next() < strikerChance ? 'striker' : 'orbiter';
    const dirSign = random.next() < 0.5 ? 1 : -1;

    commands.spawn(buildEnemyDraft(variant, arena.wave, angle, orbitRadius, dirSign));

    resources.arena.set({
      ...arena,
      nextSpawnAt: Clock.deadline(time, waveSpawnDuration(arena.wave)),
    });
  },
);

export const StepEnemies = Game.System(
  'Game/StepEnemies',
  {
    resources: {
      time: Game.System.readResource(Time),
    },
    services: {
      collider: Game.System.service(ArenaCollider),
    },
    queries: {
      players: Game.Query({
        selection: {
          transform: Game.Query.read(T3D.Transform),
        },
        with: [Player],
      }),
      enemies: Game.Query({
        selection: {
          enemy: Game.Query.write(Enemy),
          transform: Game.Query.write(T3D.Transform),
          collider: Game.Query.read(Collider),
        },
      }),
    },
  },
  ({ resources, services, queries }) => {
    const time = resources.time.get();
    const dt = time.dt;
    const elapsed = Clock.elapsed(time);

    let playerX = 0;
    let playerZ = 0;
    for (const batch of queries.players.each()) {
      if (batch.count > 0) {
        const pos = batch.transform[0]!.position;
        playerX = pos.x;
        playerZ = pos.z;
      }
    }

    for (const { count, enemy, transform, collider } of queries.enemies.each()) {
      for (let i = 0; i < count; i++) {
        const e = enemy[i]!;
        const t = transform[i]!;
        const radius = collider[i]!.radius;

        const nextAngle = e.orbitAngle + e.orbitSpeed * dt;
        let nextX: number;
        let nextZ: number;
        let nextOrbitRadius = e.orbitRadius;

        if (e.variant === 'striker') {
          const dx = playerX - t.position.x;
          const dz = playerZ - t.position.z;
          const dist = Math.sqrt(dx * dx + dz * dz);
          const chaseSpeed = 2.6 + Math.abs(e.orbitSpeed) * 1.1;
          if (dist > 0.05) {
            const inv = 1 / dist;
            const perpX = -dz * inv;
            const perpZ = dx * inv;
            const strafe = e.orbitSpeed >= 0 ? 1.05 : -1.05;
            nextX = t.position.x + (dx * inv * chaseSpeed + perpX * strafe) * dt;
            nextZ = t.position.z + (dz * inv * chaseSpeed + perpZ * strafe) * dt;
          } else {
            nextX = t.position.x;
            nextZ = t.position.z;
          }
        } else {
          // Orbiters spiral gently toward a comfortable combat band around the player.
          const targetRadius = 3.2 + Ops.sin(elapsed * 0.7 + e.orbitAngle) * 1.6;
          nextOrbitRadius = e.orbitRadius + (targetRadius - e.orbitRadius) * Math.min(1, dt * 0.45);
          const goalX = playerX * 0.35 + Ops.cos(nextAngle) * nextOrbitRadius;
          const goalZ = playerZ * 0.35 + Ops.sin(nextAngle) * nextOrbitRadius;
          const blend = Math.min(1, dt * 3.8);
          nextX = t.position.x + (goalX - t.position.x) * blend;
          nextZ = t.position.z + (goalZ - t.position.z) * blend;
        }

        const resolved = services.collider.resolveCircle(nextX, nextZ, radius);
        const bobY = e.hoverHeight + Ops.sin(elapsed * 4.2 + nextAngle * 2) * 0.14;
        const rot =
          e.variant === 'striker'
            ? quatFromEulerY(Ops.atan2(playerX - resolved.x, playerZ - resolved.z))
            : quatFromAxisAngle(AXIS_DIAG, elapsed * 2.2 + nextAngle);

        enemy[i] = {
          variant: e.variant,
          hp: e.hp,
          maxHp: e.maxHp,
          orbitRadius: nextOrbitRadius,
          orbitAngle: nextAngle,
          orbitSpeed: e.orbitSpeed,
          points: e.points,
          hoverHeight: e.hoverHeight,
        };
        transform[i] = makeTransform(resolved.x, bobY, resolved.z, rot);
      }
    }
  },
);

export const StepProjectiles = Game.System(
  'Game/StepProjectiles',
  {
    resources: {
      time: Game.System.readResource(Time),
    },
    services: {
      collider: Game.System.service(ArenaCollider),
    },
    queries: {
      projectiles: Game.Query({
        selection: {
          projectile: Game.Query.read(Projectile),
          transform: Game.Query.write(T3D.Transform),
          velocity: Game.Query.read(Velocity3D),
          collider: Game.Query.read(Collider),
        },
      }),
    },
    commands: Command.allow(Command.despawns(Projectile)),
  },
  ({ resources, services, queries, commands }) => {
    const time = resources.time.get();
    const dt = time.dt;

    for (const { count, entities, projectile, transform, velocity, collider } of queries.projectiles.each()) {
      for (let i = 0; i < count; i++) {
        const proj = projectile[i]!;
        if (Clock.reached(time, proj.expiresAt)) {
          commands.despawn(entities[i]!);
          continue;
        }

        const t = transform[i]!;
        const v = velocity[i]!;
        const nx = t.position.x + v.x * dt;
        const nz = t.position.z + v.z * dt;
        const check = services.collider.resolveCircle(nx, nz, collider[i]!.radius);

        if (check.hitObstacle) {
          commands.despawn(entities[i]!);
          continue;
        }

        transform[i] = makeTransform(nx, t.position.y, nz, t.rotation, t.scale);
      }
    }
  },
);

export const StepShards = Game.System(
  'Game/StepShards',
  {
    resources: {
      time: Game.System.readResource(Time),
    },
    queries: {
      players: Game.Query({
        selection: {
          transform: Game.Query.read(T3D.Transform),
        },
        with: [Player],
      }),
      shards: Game.Query({
        selection: {
          shard: Game.Query.read(Shard),
          transform: Game.Query.write(T3D.Transform),
        },
      }),
    },
    commands: Command.allow(Command.despawns(Shard)),
  },
  ({ resources, queries, commands }) => {
    const time = resources.time.get();
    const dt = time.dt;
    const elapsed = Clock.elapsed(time);

    let playerX = 0;
    let playerZ = 0;
    let hasPlayer = false;
    for (const batch of queries.players.each()) {
      if (batch.count > 0) {
        const pos = batch.transform[0]!.position;
        playerX = pos.x;
        playerZ = pos.z;
        hasPlayer = true;
      }
    }

    for (const { count, entities, shard, transform } of queries.shards.each()) {
      for (let i = 0; i < count; i++) {
        const s = shard[i]!;
        if (Clock.reached(time, s.expiresAt)) {
          commands.despawn(entities[i]!);
          continue;
        }

        const t = transform[i]!;
        let nx = t.position.x;
        let nz = t.position.z;

        if (hasPlayer) {
          const dx = playerX - nx;
          const dz = playerZ - nz;
          const distSq = dx * dx + dz * dz;
          if (distSq > 1e-6 && distSq < SHARD_MAGNET_RADIUS * SHARD_MAGNET_RADIUS) {
            const dist = Math.sqrt(distSq);
            const pull = SHARD_MAGNET_SPEED * dt;
            nx += (dx / dist) * pull;
            nz += (dz / dist) * pull;
          }
        }

        const bobY = SHARD_HEIGHT + Ops.sin(elapsed * 4.5 + s.bobPhase) * 0.16;
        const rot = quatFromAxisAngle(AXIS_SHARD, elapsed * 3.1 + s.bobPhase);
        transform[i] = makeTransform(nx, bobY, nz, rot);
      }
    }
  },
);

export const StepPulseWaves = Game.System(
  'Game/StepPulseWaves',
  {
    resources: {
      time: Game.System.readResource(Time),
    },
    queries: {
      waves: Game.Query({
        selection: {
          wave: Game.Query.read(PulseWave),
          transform: Game.Query.write(T3D.Transform),
          visual: Game.Query.write(VisualState),
        },
      }),
    },
    commands: Command.allow(Command.despawns(PulseWave)),
  },
  ({ resources, queries, commands }) => {
    const time = resources.time.get();

    for (const { count, entities, wave, transform, visual } of queries.waves.each()) {
      for (let i = 0; i < count; i++) {
        const w = wave[i]!;
        if (Clock.reached(time, w.expiresAt)) {
          commands.despawn(entities[i]!);
          continue;
        }

        const total = Math.max(1, w.expiresAt - w.startedAt);
        const progress = Math.max(0, Math.min(1, (time.step - w.startedAt) / total));
        const eased = 1 - (1 - progress) * (1 - progress);
        const scaleRadius = 0.4 + eased * (w.maxRadius - 0.4);
        const t = transform[i]!;
        transform[i] = makeTransform(
          t.position.x,
          0.32,
          t.position.z,
          QUAT_IDENTITY,
          { x: scaleRadius, y: 1 - progress * 0.6, z: scaleRadius },
        );
        visual[i] = {
          flashUntil: null,
          accent: Math.max(0, 1 - progress),
        };
      }
    }
  },
);

export const ResolveCombatAndPickups = Game.System(
  'Game/ResolveCombatAndPickups',
  {
    resources: {
      time: Game.System.readResource(Time),
      rng: Game.System.writeResource(Rng),
      arena: Game.System.writeResource(ArenaState),
    },
    events: {
      pulses: Game.System.readEvent(PulseTriggered),
      sfx: Game.System.writeEvent(GameSfxEvent),
    },
    nextMachines: {
      flow: Game.System.nextState(GameFlow),
    },
    queries: {
      players: Game.Query({
        selection: {
          player: Game.Query.write(Player),
          transform: Game.Query.read(T3D.Transform),
          collider: Game.Query.read(Collider),
          visual: Game.Query.write(VisualState),
        },
      }),
      enemies: Game.Query({
        selection: {
          enemy: Game.Query.write(Enemy),
          transform: Game.Query.write(T3D.Transform),
          collider: Game.Query.read(Collider),
          visual: Game.Query.write(VisualState),
        },
      }),
      projectiles: Game.Query({
        selection: {
          projectile: Game.Query.read(Projectile),
          transform: Game.Query.read(T3D.Transform),
          collider: Game.Query.read(Collider),
        },
      }),
      shards: Game.Query({
        selection: {
          shard: Game.Query.read(Shard),
          transform: Game.Query.read(T3D.Transform),
        },
      }),
    },
    commands: Command.allow(
      Command.despawns(Enemy, Projectile, Shard),
      Command.spawns(
        Renderable,
        T3D.Transform,
        T3D.PreviousTransform,
        VisualState,
        Collider,
        Shard,
      ),
    ),
  },
  ({ resources, events, nextMachines, queries, commands }) => {
    const time = resources.time.get();
    const random = Random.draw(resources.rng);
    let arena = resources.arena.get();

    // Expire combo if window elapsed.
    if (arena.combo > 0 && arena.comboExpiresAt !== null && Clock.reached(time, arena.comboExpiresAt)) {
      arena = {
        ...arena,
        combo: 0,
        comboExpiresAt: null,
      };
    }

    const pulseEvents = [...events.pulses.all()];
    const usedProjectiles = new Set<Entity.EntityId<typeof Root>>();

    // Gather live projectile snapshots for collision checks.
    const projectileList: Array<{
      readonly entity: Entity.EntityId<typeof Root>;
      readonly x: number;
      readonly z: number;
      readonly radius: number;
      readonly damage: number;
    }> = [];
    for (const batch of queries.projectiles.each()) {
      for (let i = 0; i < batch.count; i++) {
        const pos = batch.transform[i]!.position;
        projectileList.push({
          entity: batch.entities[i]!,
          x: pos.x,
          z: pos.z,
          radius: batch.collider[i]!.radius,
          damage: batch.projectile[i]!.damage,
        });
      }
    }

    // Track enemy pulse hits so SFX reports impact intensity accurately.
    let totalPulseHits = 0;
    const deadEnemies = new Set<Entity.EntityId<typeof Root>>();

    queries.enemies.eachById((batch, i) => {
      const entity = batch.entities[i]!;
      const e = batch.enemy[i]!;
      let t = batch.transform[i]!;
      const colRadius = batch.collider[i]!.radius;
      let hp = e.hp;
      let damaged = false;

      // 1) Pulse burst damage + radial knockback.
      for (const pulse of pulseEvents) {
        const dx = t.position.x - pulse.originX;
        const dz = t.position.z - pulse.originZ;
        const distSq = dx * dx + dz * dz;
        const maxDist = pulse.radius + colRadius;
        if (distSq <= maxDist * maxDist) {
          hp -= PULSE_DAMAGE;
          damaged = true;
          totalPulseHits += 1;
          const dist = Math.sqrt(Math.max(distSq, 1e-6));
          const pushX = (dx / dist) * 1.4;
          const pushZ = (dz / dist) * 1.4;
          t = makeTransform(t.position.x + pushX, t.position.y, t.position.z + pushZ, t.rotation, t.scale);
        }
      }

      // 2) Projectile hits.
      if (hp > 0) {
        for (const p of projectileList) {
          if (usedProjectiles.has(p.entity)) {
            continue;
          }
          const dx = t.position.x - p.x;
          const dz = t.position.z - p.z;
          const hitDist = colRadius + p.radius;
          if (dx * dx + dz * dz <= hitDist * hitDist) {
            usedProjectiles.add(p.entity);
            hp -= p.damage;
            damaged = true;
            if (hp <= 0) {
              break;
            }
          }
        }
      }

      if (!damaged) {
        return;
      }

      if (hp <= 0) {
        deadEnemies.add(entity);
        commands.despawn(entity);
        const comboBonus = 1 + Math.min(arena.combo, 8) * 0.1;
        const gained = Math.round(e.points * comboBonus);
        const nextScore = arena.score + gained;
        arena = {
          ...arena,
          score: nextScore,
          highScore: Math.max(arena.highScore, nextScore),
          waveKills: arena.waveKills + 1,
          totalKills: arena.totalKills + 1,
        };
        commands.spawn(
          buildShardDraft(t.position.x, t.position.z, time, random.range(0, TAU)),
        );
        events.sfx.emit({
          kind: 'enemyDestroyed',
          variant: e.variant,
          pan: clampPan(t.position.x),
        });
      } else {
        batch.enemy[i] = {
          ...e,
          hp,
        };
        batch.transform[i] = t;
        batch.visual[i] = {
          flashUntil: Clock.deadline(time, HIT_FLASH_DURATION),
          accent: batch.visual[i]!.accent,
        };
        events.sfx.emit({ kind: 'enemyHit', pan: clampPan(t.position.x) });
      }
    });

    if (pulseEvents.length > 0) {
      events.sfx.emit({ kind: 'pulse', hits: totalPulseHits });
    }

    // Despawn projectiles that struck enemies.
    for (const batch of queries.projectiles.each()) {
      for (let i = 0; i < batch.count; i++) {
        const entity = batch.entities[i]!;
        if (usedProjectiles.has(entity)) {
          commands.despawn(entity);
        }
      }
    }

    // Check shard pickups & enemy-player contact damage.
    let waveHealed = false;
    if (arena.waveKills >= arena.waveTargetKills) {
      const nextWave = arena.wave + 1;
      const waveBonus = arena.wave * 250;
      const nextScore = arena.score + waveBonus;
      arena = {
        ...arena,
        score: nextScore,
        highScore: Math.max(arena.highScore, nextScore),
        wave: nextWave,
        waveKills: 0,
        waveTargetKills: waveTargetFor(nextWave),
      };
      waveHealed = true;
      events.sfx.emit({ kind: 'waveUp', wave: nextWave });
    }

    for (const { count, player, transform, collider, visual } of queries.players.each()) {
      for (let i = 0; i < count; i++) {
        const p = player[i]!;
        const pPos = transform[i]!.position;
        const pRadius = collider[i]!.radius;
        let hp = waveHealed ? Math.min(p.maxHp, p.hp + 1) : p.hp;
        let invulnUntil = p.invulnUntil;
        let flashUntil = visual[i]!.flashUntil;

        // Pick up nearby energy shards.
        queries.shards.eachById((sBatch, sIdx) => {
          const sPos = sBatch.transform[sIdx]!.position;
          const dx = sPos.x - pPos.x;
          const dz = sPos.z - pPos.z;
          if (dx * dx + dz * dz <= SHARD_PICKUP_RADIUS * SHARD_PICKUP_RADIUS) {
            const nextCombo = arena.combo + 1;
            const shardPoints = sBatch.shard[sIdx]!.value + (nextCombo - 1) * 5;
            const nextScore = arena.score + shardPoints;
            arena = {
              ...arena,
              score: nextScore,
              highScore: Math.max(arena.highScore, nextScore),
              shardsCollected: arena.shardsCollected + 1,
              combo: nextCombo,
              comboExpiresAt: Clock.deadline(time, COMBO_WINDOW_DURATION),
            };
            commands.despawn(sBatch.entities[sIdx]!);
            events.sfx.emit({
              kind: 'shardPickup',
              combo: nextCombo,
              pan: clampPan(sPos.x),
            });
          }
        });

        // Contact damage from surviving enemies.
        const isInvuln = invulnUntil !== null && !Clock.reached(time, invulnUntil);
        if (!isInvuln && hp > 0) {
          let hit = false;
          for (const eBatch of queries.enemies.each()) {
            for (let j = 0; j < eBatch.count; j++) {
              const eId = eBatch.entities[j]!;
              if (deadEnemies.has(eId)) {
                continue;
              }
              const ePos = eBatch.transform[j]!.position;
              const touchDist = pRadius + eBatch.collider[j]!.radius;
              const dx = ePos.x - pPos.x;
              const dz = ePos.z - pPos.z;
              if (dx * dx + dz * dz <= touchDist * touchDist) {
                hit = true;
                break;
              }
            }
            if (hit) {
              break;
            }
          }

          if (hit) {
            hp = Math.max(0, hp - 1);
            invulnUntil = Clock.deadline(time, INVULN_DURATION);
            flashUntil = Clock.deadline(time, HIT_FLASH_DURATION);
            arena = {
              ...arena,
              combo: 0,
              comboExpiresAt: null,
            };
            events.sfx.emit({ kind: 'playerHit', remainingHp: hp });

            if (hp <= 0) {
              const moved = nextMachines.flow.transition({
                from: 'Playing',
                to: 'GameOver',
                data: {
                  finalScore: arena.score,
                  wavesCleared: Math.max(0, arena.wave - 1),
                },
              });
              if (moved.ok) {
                events.sfx.emit({ kind: 'gameOver', score: arena.score });
              }
            }
          }
        }

        player[i] = {
          ...p,
          hp,
          invulnUntil,
        };
        visual[i] = {
          flashUntil,
          accent: visual[i]!.accent,
        };
      }
    }

    resources.arena.set(arena);
  },
);

// ── Inspectors (Single Projection Boundary for HUD & Tests) ─────────────

export interface HudViewModel {
  readonly phase: 'Playing' | 'Paused' | 'GameOver';
  readonly step: number;
  readonly elapsedSeconds: number;
  readonly score: number;
  readonly highScore: number;
  readonly wave: number;
  readonly waveKills: number;
  readonly waveTargetKills: number;
  readonly totalKills: number;
  readonly shardsCollected: number;
  readonly combo: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly pulseRatio: number;
  readonly pulseBasisPoints: number;
  readonly enemyCount: number;
  readonly shardCount: number;
  readonly projectileCount: number;
  readonly playerX: number;
  readonly playerY: number;
  readonly playerZ: number;
  readonly playerFacingYaw: number;
}

export const InspectHud = Game.Inspector(
  'Game/InspectHud',
  {
    resources: {
      time: Game.System.readResource(Time),
      arena: Game.System.readResource(ArenaState),
    },
    machines: {
      flow: Game.System.machine(GameFlow),
    },
    queries: {
      players: Game.Query({
        selection: {
          player: Game.Query.read(Player),
          charge: Game.Query.read(PulseCharge),
          transform: Game.Query.read(T3D.Transform),
        },
      }),
      enemies: Game.Query({ selection: { enemy: Game.Query.read(Enemy) } }),
      shards: Game.Query({ selection: { shard: Game.Query.read(Shard) } }),
      projectiles: Game.Query({ selection: { projectile: Game.Query.read(Projectile) } }),
    },
  },
  ({ resources, machines, queries }): HudViewModel => {
    const time = resources.time.get();
    const arena = resources.arena.get();
    const flow = machines.flow.get();

    let hp = 0;
    let maxHp: number = PLAYER_MAX_HP;
    let pulseRatio = 0;
    let pulseBasisPoints = 0;
    let playerX = 0;
    let playerY: number = PLAYER_HEIGHT;
    let playerZ = 0;
    let playerFacingYaw = 0;

    for (const batch of queries.players.each()) {
      if (batch.count > 0) {
        const p = batch.player[0]!;
        const c = batch.charge[0]!;
        const t = batch.transform[0]!.position;
        hp = p.hp;
        maxHp = p.maxHp;
        pulseRatio = c.ratio;
        pulseBasisPoints = c.basisPoints;
        playerX = t.x;
        playerY = t.y;
        playerZ = t.z;
        playerFacingYaw = p.facingYaw;
      }
    }

    let enemyCount = 0;
    for (const batch of queries.enemies.each()) {
      enemyCount += batch.count;
    }

    let shardCount = 0;
    for (const batch of queries.shards.each()) {
      shardCount += batch.count;
    }

    let projectileCount = 0;
    for (const batch of queries.projectiles.each()) {
      projectileCount += batch.count;
    }

    return {
      phase: flow._tag,
      step: time.step,
      elapsedSeconds: Clock.elapsed(time),
      score: arena.score,
      highScore: arena.highScore,
      wave: arena.wave,
      waveKills: arena.waveKills,
      waveTargetKills: arena.waveTargetKills,
      totalKills: arena.totalKills,
      shardsCollected: arena.shardsCollected,
      combo: arena.combo,
      hp,
      maxHp,
      pulseRatio,
      pulseBasisPoints,
      enemyCount,
      shardCount,
      projectileCount,
      playerX,
      playerY,
      playerZ,
      playerFacingYaw,
    };
  },
);

// ── Schedules ───────────────────────────────────────────────────────────

export const setup = Game.Schedule(SetupArena, Game.Schedule.applyDeferred());

export const update = Game.Schedule(
  CaptureInput,
  CaptureAim,
  HandleFlowIntents,
  Game.Schedule.applyStateTransitions(),
  AdvanceTime,
  Game.Schedule.when(
    [isPlaying],
    SnapshotPreviousTransforms,
    UpdatePlayerMovementAndPulse,
    SpawnEnemyWaves,
    StepEnemies,
    StepProjectiles,
    StepShards,
    StepPulseWaves,
    ResolveCombatAndPickups,
  ),
  Game.Schedule.applyStateTransitions(),
);
