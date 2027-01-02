import {
  ActionBuffer,
  Clock,
  Command,
  Condition,
  CoyoteWindow,
  InputCapture,
  Ops,
  QUAT_IDENTITY,
  quatFromAxisAngle,
} from 'brought/core';
import {
  CombatFeedbackEvent,
  HostIntentEvent,
  SfxEvent,
  SimLogEventDescriptor,
  type EnemyHudSnapshot,
  type ShrineViewSnapshot,
  type TelegraphViewSnapshot,
  type ViewStateSnapshot,
} from './events.ts';
import {
  ColliderCylinder,
  ControlsInput,
  Director,
  Enemy,
  EnemyState,
  Health,
  HeroCombatState,
  HeroTag,
  Input,
  Obstacle,
  PlayerProgression,
  Poise,
  Renderable3D,
  RiftTetherMark,
  Riftblade,
  RiftbladeState,
  RuneShrine,
  Telegraph,
  TickCount,
  Tuning,
  Velocity3D,
  ZoneGate,
  gameClock,
  transform3D,
  uiClock,
  type BoundGame,
  type GameFlowMachine,
} from './schema.ts';

/**
 * Wave 1 shared simulation schedule contract.
 * Wave 2 (`@sim-dev`) expands this module and its submodules (`arena.ts`, `combat.ts`,
 * `enemies.ts`, `progression.ts`) with full ARPG mechanics while keeping `InspectViewState`,
 * `setup`, `update`, and all exported descriptors backwards-compatible with `src/view/`.
 */
export function createGameSystems(Game: BoundGame, GameFlow: GameFlowMachine) {
  const isPlaying = Condition.inState(GameFlow, 'Playing');
  const notPlaying = Condition.not(isPlaying);

  const CaptureInput = InputCapture.system(Game, {
    name: 'Game/CaptureInput',
    source: ControlsInput,
    resource: Input,
  });

  const AdvanceTime = Clock.system(Game, {
    name: 'Game/AdvanceTime',
    resource: gameClock.Time,
    hold: [notPlaying],
  });

  const AdvanceUiTime = Clock.system(Game, {
    name: 'Game/AdvanceUiTime',
    resource: uiClock.Time,
  });

  const IncrementTick = Game.System(
    'Game/IncrementTick',
    {
      resources: {
        ticks: Game.System.writeResource(TickCount),
      },
      when: [isPlaying],
    },
    ({ resources }) => {
      resources.ticks.update((value) => value + 1);
    },
  );

  const HandleFlowAndIntents = Game.System(
    'Game/HandleFlowAndIntents',
    {
      resources: {
        input: Game.System.readResource(Input),
        director: Game.System.writeResource(Director),
      },
      events: {
        intents: Game.System.readEvent(HostIntentEvent),
        sfx: Game.System.writeEvent(SfxEvent),
        simLog: Game.System.writeEvent(SimLogEventDescriptor),
      },
      machines: {
        flow: Game.System.machine(GameFlow),
      },
      nextMachines: {
        flow: Game.System.nextState(GameFlow),
      },
    },
    ({ resources, events, machines, nextMachines }) => {
      const input = resources.input.get();
      const director = resources.director.get();

      if (input.lastUsed === 'desktop' || input.lastUsed === 'gamepad') {
        if (director.lastInputDevice !== input.lastUsed) {
          resources.director.set({ ...director, lastInputDevice: input.lastUsed });
        }
      }

      const flowTag = machines.flow.get()._tag;
      let startRequested = false;
      let togglePauseRequested = false;

      for (const intent of events.intents.all()) {
        if (intent._tag === 'StartRun') {
          startRequested = true;
        } else if (intent._tag === 'TogglePause') {
          togglePauseRequested = true;
        } else if (intent._tag === 'SetAimPoint') {
          const cur = resources.director.get();
          resources.director.set({
            ...cur,
            playerAimX: intent.x,
            playerAimZ: intent.z,
            aimMode: 'mouse',
          });
        }
      }

      if (
        flowTag === 'Title' &&
        (startRequested || input.actions.confirm.pressed || input.actions.attack.pressed)
      ) {
        nextMachines.flow.transition({ from: 'Title', to: 'Playing' });
        events.sfx.emit({ cue: 'ui_click' });
        events.simLog.emit({
          level: 'info',
          category: 'flow',
          message: 'Run started',
        });
      } else if (
        flowTag === 'Playing' &&
        (togglePauseRequested || input.actions.pause.pressed)
      ) {
        nextMachines.flow.transition({ from: 'Playing', to: 'Paused' });
        events.sfx.emit({ cue: 'ui_click' });
      } else if (
        flowTag === 'Paused' &&
        (togglePauseRequested || input.actions.pause.pressed || input.actions.confirm.pressed)
      ) {
        nextMachines.flow.transition({ from: 'Paused', to: 'Playing' });
        events.sfx.emit({ cue: 'ui_click' });
      }
    },
  );

  const SpawnInitialWorld = Game.System(
    'Game/SpawnInitialWorld',
    {
      resources: {
        tuning: Game.System.readResource(Tuning),
      },
      commands: Command.allow(
        Command.spawns(
          HeroTag,
          HeroCombatState,
          PlayerProgression,
          Health,
          Velocity3D,
          ColliderCylinder,
          Renderable3D,
          transform3D.Transform,
          transform3D.PreviousTransform,
          Riftblade,
          RiftbladeState,
          RuneShrine,
          ZoneGate,
          Obstacle,
        ),
      ),
    },
    ({ resources, commands }) => {
      const tuning = resources.tuning.get();
      const spawn = tuning.arena.playerSpawn;
      const heroTransform = {
        position: { x: spawn.x, y: spawn.y, z: spawn.z },
        rotation: quatFromAxisAngle({ x: 0, y: 1, z: 0 }, Math.PI),
        scale: { x: 1, y: 1, z: 1 },
      };

      commands.spawn(
        Game.Command.spawn(
          [
            HeroTag,
            {
              facingYaw: Math.PI,
              aether: tuning.hero.baseMaxAether,
              maxAether: tuning.hero.baseMaxAether,
              attackPower: tuning.hero.baseAttackPower,
              dashCharges: tuning.hero.dashMaxCharges,
              maxDashCharges: tuning.hero.dashMaxCharges,
              dashRechargeAt: null,
              invulnUntil: null,
              hyperArmorUntil: null,
              throwCooldownUntil: null,
              warpCooldownUntil: null,
              comboStep: 0,
              comboResetAt: null,
              attackBuffer: ActionBuffer.empty(),
              dashBuffer: ActionBuffer.empty(),
              dodgeCoyote: CoyoteWindow.empty(),
              chronoCritReady: false,
              hitFlashUntil: null,
            },
          ],
          [HeroCombatState, { _tag: 'Idle' }],
          [
            PlayerProgression,
            {
              level: 1,
              xp: 0,
              xpToNext: tuning.progression.baseXpToNext,
              flaskCharges: tuning.hero.maxFlaskCharges,
              maxFlaskCharges: tuning.hero.maxFlaskCharges,
              flaskProgress: 0,
              runes: [],
            },
          ],
          [Health, { hp: tuning.hero.baseMaxHp, maxHp: tuning.hero.baseMaxHp }],
          [Velocity3D, { vx: 0, vy: 0, vz: 0 }],
          [ColliderCylinder, { radius: tuning.hero.radius, height: tuning.hero.height }],
          [Renderable3D, { kind: 'hero', variant: 0 }],
          [transform3D.Transform, heroTransform],
          [transform3D.PreviousTransform, heroTransform],
        ),
      );

      const bladeTransform = {
        position: { x: spawn.x, y: 1.0, z: spawn.z },
        rotation: QUAT_IDENTITY,
        scale: { x: 1, y: 1, z: 1 },
      };
      commands.spawn(
        Game.Command.spawn(
          [Riftblade, { spinAngle: 0, tetheredCount: 0, hitEntityIds: [] }],
          [RiftbladeState, { _tag: 'Stowed' }],
          [Renderable3D, { kind: 'riftblade', variant: 0 }],
          [transform3D.Transform, bladeTransform],
          [transform3D.PreviousTransform, bladeTransform],
        ),
      );

      for (const shrine of tuning.arena.shrines) {
        const shrineTransform = {
          position: { x: shrine.x, y: 0, z: shrine.z },
          rotation: QUAT_IDENTITY,
          scale: { x: 1, y: 1, z: 1 },
        };
        commands.spawn(
          Game.Command.spawn(
            [
              RuneShrine,
              {
                zone: shrine.zone,
                unlocked: false,
                used: false,
                interactRadius: shrine.interactRadius,
              },
            ],
            [Renderable3D, { kind: 'shrine', variant: 0 }],
            [transform3D.Transform, shrineTransform],
            [transform3D.PreviousTransform, shrineTransform],
          ),
        );
      }

      for (const gate of tuning.arena.gates) {
        const gateTransform = {
          position: { x: 0, y: 0, z: gate.z },
          rotation: QUAT_IDENTITY,
          scale: { x: 1, y: 1, z: 1 },
        };
        commands.spawn(
          Game.Command.spawn(
            [
              ZoneGate,
              {
                zone: gate.zone,
                z: gate.z,
                halfWidth: gate.halfWidth,
                open: false,
              },
            ],
            [Renderable3D, { kind: 'gate', variant: 0 }],
            [transform3D.Transform, gateTransform],
            [transform3D.PreviousTransform, gateTransform],
          ),
        );
      }

      for (let i = 0; i < tuning.arena.pillars.length; i++) {
        const pillar = tuning.arena.pillars[i]!;
        const pillarTransform = {
          position: { x: pillar.x, y: 0, z: pillar.z },
          rotation: QUAT_IDENTITY,
          scale: { x: 1, y: 1, z: 1 },
        };
        commands.spawn(
          Game.Command.spawn(
            [
              Obstacle,
              {
                zone: pillar.zone,
                radius: pillar.radius,
                height: pillar.height,
              },
            ],
            [Renderable3D, { kind: 'pillar', variant: i % 2 }],
            [transform3D.Transform, pillarTransform],
            [transform3D.PreviousTransform, pillarTransform],
          ),
        );
      }
    },
  );

  const SnapshotPrevTransform3D = Game.System(
    'Game/SnapshotPrevTransform3D',
    {
      queries: {
        actors: Game.Query({
          selection: {
            prev: Game.Query.write(transform3D.PreviousTransform),
            current: Game.Query.read(transform3D.Transform),
          },
        }),
      },
      when: [isPlaying],
    },
    ({ queries }) => {
      for (const { count, prev, current } of queries.actors.each()) {
        for (let i = 0; i < count; i++) {
          prev[i] = current[i]!;
        }
      }
    },
  );

  const StepHeroMovementStub = Game.System(
    'Game/StepHeroMovementStub',
    {
      resources: {
        time: Game.System.readResource(gameClock.Time),
        input: Game.System.readResource(Input),
        tuning: Game.System.readResource(Tuning),
      },
      events: {
        feedback: Game.System.writeEvent(CombatFeedbackEvent),
        sfx: Game.System.writeEvent(SfxEvent),
      },
      queries: {
        heroes: Game.Query({
          selection: {
            hero: Game.Query.write(HeroTag),
            velocity: Game.Query.write(Velocity3D),
            transform: Game.Query.write(transform3D.Transform),
          },
        }),
      },
      when: [isPlaying],
    },
    ({ resources, events, queries }) => {
      const dt = resources.time.get().dt;
      const input = resources.input.get();
      const tuning = resources.tuning.get();
      const move = input.vectors.move;
      const moveSpeed = tuning.hero.moveSpeed;

      for (const { count, hero, velocity, transform } of queries.heroes.each()) {
        for (let i = 0; i < count; i++) {
          const curHero = hero[i]!;
          const curTf = transform[i]!;
          const vx = move.x * moveSpeed;
          const vz = move.y * moveSpeed;
          velocity[i] = { vx, vy: 0, vz };

          const nextX = Math.max(-10.4, Math.min(10.4, curTf.position.x + vx * dt));
          const nextZ = Math.max(-13.4, Math.min(9.4, curTf.position.z + vz * dt));
          let facingYaw = curHero.facingYaw;
          if (move.x !== 0 || move.y !== 0) {
            facingYaw = Ops.atan2(move.x, move.y);
          }

          hero[i] = { ...curHero, facingYaw };
          transform[i] = {
            position: { x: nextX, y: curTf.position.y, z: nextZ },
            rotation: quatFromAxisAngle({ x: 0, y: 1, z: 0 }, facingYaw),
            scale: curTf.scale,
          };

          if (input.actions.dash.pressed) {
            events.sfx.emit({ cue: 'dash' });
            events.feedback.emit({
              _tag: 'DashBurst',
              x: nextX,
              z: nextZ,
              dirX: Ops.sin(facingYaw),
              dirZ: Ops.cos(facingYaw),
            });
          }
        }
      }
    },
  );

  const InspectViewState = Game.Inspector(
    'Game/InspectViewState',
    {
      resources: {
        time: Game.System.readResource(gameClock.Time),
        ticks: Game.System.readResource(TickCount),
        director: Game.System.readResource(Director),
        tuning: Game.System.readResource(Tuning),
      },
      machines: {
        flow: Game.System.machine(GameFlow),
      },
      queries: {
        heroes: Game.Query({
          selection: {
            hero: Game.Query.read(HeroTag),
            combat: Game.Query.read(HeroCombatState),
            progression: Game.Query.read(PlayerProgression),
            health: Game.Query.read(Health),
            velocity: Game.Query.read(Velocity3D),
            transform: Game.Query.read(transform3D.Transform),
          },
        }),
        blades: Game.Query({
          selection: {
            blade: Game.Query.read(Riftblade),
            state: Game.Query.read(RiftbladeState),
            transform: Game.Query.read(transform3D.Transform),
          },
        }),
        enemies: Game.Query({
          selection: {
            enemy: Game.Query.read(Enemy),
            state: Game.Query.read(EnemyState),
            health: Game.Query.read(Health),
            poise: Game.Query.read(Poise),
            tether: Game.Query.read(RiftTetherMark),
            transform: Game.Query.read(transform3D.Transform),
          },
        }),
        telegraphs: Game.Query({
          selection: {
            telegraph: Game.Query.read(Telegraph),
          },
        }),
        shrines: Game.Query({
          selection: {
            shrine: Game.Query.read(RuneShrine),
            transform: Game.Query.read(transform3D.Transform),
          },
        }),
      },
    },
    ({ resources, machines, queries }): ViewStateSnapshot => {
      const time = resources.time.get();
      const director = resources.director.get();
      const tuning = resources.tuning.get();
      const flow = machines.flow.get()._tag;

      let heroView: ViewStateSnapshot['hero'] = {
        x: 0,
        y: 0,
        z: 0,
        yaw: Math.PI,
        speed: 0,
        hp: tuning.hero.baseMaxHp,
        maxHp: tuning.hero.baseMaxHp,
        aether: tuning.hero.baseMaxAether,
        maxAether: tuning.hero.baseMaxAether,
        dashCharges: tuning.hero.dashMaxCharges,
        maxDashCharges: tuning.hero.dashMaxCharges,
        flaskCharges: tuning.hero.maxFlaskCharges,
        maxFlaskCharges: tuning.hero.maxFlaskCharges,
        flaskProgress: 0,
        level: 1,
        xp: 0,
        xpToNext: tuning.progression.baseXpToNext,
        attackPower: tuning.hero.baseAttackPower,
        action: 'Idle',
        comboStep: 0,
        chargeRatio: 0,
        chronoCritReady: false,
        runes: [],
      };
      let heroThrowReady = true;
      let heroWarpReady = true;

      for (const { count, hero, combat, progression, health, velocity, transform } of queries.heroes.each()) {
        if (count > 0) {
          const h = hero[0]!;
          const c = combat[0]!;
          const p = progression[0]!;
          const hp = health[0]!;
          const v = velocity[0]!;
          const tf = transform[0]!;
          const speed = Math.sqrt(v.vx * v.vx + v.vz * v.vz);
          const chargeSteps = Math.max(1, Math.round(tuning.hero.chargeThresholdSec * gameClock.hz));
          const chargeRatio =
            c._tag === 'Charging' ? Math.min(1, Math.max(0, (time.step - c.startedStep) / chargeSteps)) : 0;

          heroThrowReady =
            (h.throwCooldownUntil === null || Clock.reached(time, h.throwCooldownUntil)) &&
            h.aether >= tuning.riftblade.aetherCostThrow;
          heroWarpReady = h.warpCooldownUntil === null || Clock.reached(time, h.warpCooldownUntil);

          heroView = {
            x: tf.position.x,
            y: tf.position.y,
            z: tf.position.z,
            yaw: h.facingYaw,
            speed,
            hp: hp.hp,
            maxHp: hp.maxHp,
            aether: h.aether,
            maxAether: h.maxAether,
            dashCharges: h.dashCharges,
            maxDashCharges: h.maxDashCharges,
            flaskCharges: p.flaskCharges,
            maxFlaskCharges: p.maxFlaskCharges,
            flaskProgress: p.flaskProgress / tuning.progression.flaskProgressThreshold,
            level: p.level,
            xp: p.xp,
            xpToNext: p.xpToNext,
            attackPower: h.attackPower,
            action: c._tag,
            comboStep: c._tag === 'Attacking' ? c.comboStep : h.comboStep,
            chargeRatio,
            chronoCritReady: h.chronoCritReady,
            runes: p.runes,
          };
          break;
        }
      }

      let bladeView: ViewStateSnapshot['blade'] = {
        state: 'Stowed',
        x: heroView.x,
        y: heroView.y + 1,
        z: heroView.z,
        remainingRatio: 0,
        tetheredCount: 0,
        canThrow: heroThrowReady,
        canWarp: heroWarpReady,
        canRecall: false,
      };
      for (const { count, blade, state, transform } of queries.blades.each()) {
        if (count > 0) {
          const b = blade[0]!;
          const s = state[0]!;
          const tf = transform[0]!;
          let remainingRatio = 0;
          if (s._tag === 'Planted') {
            const totalSteps = Math.max(1, Math.round(tuning.riftblade.plantDurationSec * gameClock.hz));
            const left = Math.max(0, (s.expiresAt as number) - time.step);
            remainingRatio = Math.min(1, left / totalSteps);
          }
          bladeView = {
            state: s._tag,
            x: tf.position.x,
            y: tf.position.y,
            z: tf.position.z,
            remainingRatio,
            tetheredCount: b.tetheredCount,
            canThrow: s._tag === 'Stowed' && heroThrowReady,
            canWarp: (s._tag === 'Planted' || s._tag === 'Stowed') && heroWarpReady,
            canRecall: s._tag === 'Planted',
          };
          break;
        }
      }

      const enemies: EnemyHudSnapshot[] = [];
      let bossView: ViewStateSnapshot['boss'] = {
        active: director.bossActive,
        phase: director.bossPhase,
        hp: 0,
        maxHp: tuning.enemies.boss.maxHp,
        poise: 0,
        maxPoise: tuning.enemies.boss.maxPoise,
        staggered: false,
      };

      for (const { count, entities, enemy, state, health, poise, tether, transform } of queries.enemies.each()) {
        for (let i = 0; i < count; i++) {
          const en = enemy[i]!;
          const st = state[i]!;
          if (st._tag === 'Dead') continue;
          const hp = health[i]!;
          const ps = poise[i]!;
          const tm = tether[i]!;
          const tf = transform[i]!;
          const isTethered = tm.markedUntil !== null && !Clock.reached(time, tm.markedUntil);
          const isStaggered = st._tag === 'Staggered';

          enemies.push({
            id: entities[i]! as number,
            archetype: en.archetype,
            x: tf.position.x,
            y: tf.position.y,
            z: tf.position.z,
            hp: hp.hp,
            maxHp: hp.maxHp,
            poise: ps.poise,
            maxPoise: ps.maxPoise,
            state: st._tag,
            tethered: isTethered,
            staggered: isStaggered,
          });

          if (en.archetype === 'boss') {
            bossView = {
              active: director.bossActive,
              phase: director.bossPhase,
              hp: hp.hp,
              maxHp: hp.maxHp,
              poise: ps.poise,
              maxPoise: ps.maxPoise,
              staggered: isStaggered,
            };
          }
        }
      }

      const telegraphs: TelegraphViewSnapshot[] = [];
      for (const { count, entities, telegraph } of queries.telegraphs.each()) {
        for (let i = 0; i < count; i++) {
          const t = telegraph[i]!;
          telegraphs.push({
            id: entities[i]! as number,
            shape: t.shape,
            x: t.x,
            z: t.z,
            yaw: t.yaw,
            radius: t.radius,
            length: t.length,
            width: t.width,
            angleRad: t.angleRad,
            progress: t.progress,
            danger: t.danger,
          });
        }
      }

      const shrines: ShrineViewSnapshot[] = [];
      let shrinePromptZone: ViewStateSnapshot['shrinePromptZone'] = null;
      for (const { count, shrine, transform } of queries.shrines.each()) {
        for (let i = 0; i < count; i++) {
          const sh = shrine[i]!;
          const tf = transform[i]!;
          const dx = heroView.x - tf.position.x;
          const dz = heroView.z - tf.position.z;
          const inRange = dx * dx + dz * dz <= sh.interactRadius * sh.interactRadius;
          if (sh.unlocked && !sh.used && inRange) {
            shrinePromptZone = sh.zone;
          }
          shrines.push({
            zone: sh.zone,
            x: tf.position.x,
            z: tf.position.z,
            unlocked: sh.unlocked,
            used: sh.used,
            playerInRange: sh.unlocked && !sh.used && inRange,
          });
        }
      }

      const chronoActive = director.chronoUntil !== null && !Clock.reached(time, director.chronoUntil);
      const chronoRemaining = chronoActive
        ? Math.min(1, Math.max(0, ((director.chronoUntil as number) - time.step) / director.chronoDurationSteps))
        : 0;

      const endStep = director.runEndStep ?? time.step;
      const runDurationSec = Math.max(0, (endStep - director.runStartStep) / gameClock.hz);

      return {
        ticks: resources.ticks.get(),
        elapsed: Clock.elapsed(time),
        flow,
        currentZone: director.currentZone,
        highestZoneUnlocked: director.highestZoneUnlocked,
        waveIndex: director.waveIndex,
        lastInputDevice: director.lastInputDevice,
        hero: heroView,
        blade: bladeView,
        chrono: {
          active: chronoActive,
          remainingRatio: chronoRemaining,
          triggerCount: director.chronoTriggerCount,
        },
        boss: bossView,
        shrinePromptZone,
        shrineChoices: director.shrineChoices,
        shrines,
        enemies,
        telegraphs,
        stats: {
          kills: director.kills,
          poiseBreaks: director.poiseBreaks,
          executions: director.executions,
          riftRuptures: director.riftRuptures,
          chronoBreaks: director.chronoTriggerCount,
          damageDealt: director.damageDealt,
          damageTaken: director.damageTaken,
          runDurationSec,
        },
      };
    },
  );

  const setup = Game.Schedule(SpawnInitialWorld, Game.Schedule.applyDeferred());
  const update = Game.Schedule(
    CaptureInput,
    AdvanceUiTime,
    HandleFlowAndIntents,
    Game.Schedule.applyStateTransitions(),
    AdvanceTime,
    IncrementTick,
    SnapshotPrevTransform3D,
    StepHeroMovementStub,
    Game.Schedule.applyDeferred(),
  );

  return {
    setup,
    update,
    InspectViewState,
  };
}
