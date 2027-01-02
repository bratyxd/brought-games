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
  buildPillarSpatialHash,
  pointToSegmentDistSqXZ,
  resolveArenaMovement,
  resolveZoneAt,
  sweepSegmentAgainstArena,
  type OpenGatesState,
  type PillarObstacle,
} from './arena.ts';
import {
  buildTargetSpatialHash,
  calculateEnemyHit,
  evaluateHeroIncomingDamage,
  getComboSpec,
  hasRune,
  isTargetInMeleeArc,
  nextMeleeComboStep,
  normalizeDirXZ,
  resolveSoftAimDirection,
  type SoftAimCandidate,
} from './combat.ts';
import {
  CombatFeedbackEvent,
  HostIntentEvent,
  SfxEvent,
  SimLogEventDescriptor,
  type EnemyHudSnapshot,
  type SfxCue,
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
  Projectile,
  Renderable3D,
  RiftTetherMark,
  Riftblade,
  RiftbladeState,
  RuneShrine,
  Telegraph,
  TickCount,
  Tuning,
  Velocity3D,
  XpShard,
  ZoneGate,
  deadlineAfter,
  durationFromSec,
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

  const StepHeroControlAndCombat = Game.System(
    'Game/StepHeroControlAndCombat',
    {
      resources: {
        time: Game.System.readResource(gameClock.Time),
        input: Game.System.readResource(Input),
        tuning: Game.System.readResource(Tuning),
        director: Game.System.writeResource(Director),
      },
      events: {
        feedback: Game.System.writeEvent(CombatFeedbackEvent),
        sfx: Game.System.writeEvent(SfxEvent),
      },
      commands: Command.allow(
        Command.spawns(
          Projectile,
          XpShard,
          Renderable3D,
          transform3D.Transform,
          transform3D.PreviousTransform,
        ),
        Command.despawns(Telegraph),
      ),
      queries: {
        heroes: Game.Query({
          selection: {
            hero: Game.Query.write(HeroTag),
            combat: Game.Query.write(HeroCombatState),
            progression: Game.Query.write(PlayerProgression),
            collider: Game.Query.read(ColliderCylinder),
            velocity: Game.Query.write(Velocity3D),
            transform: Game.Query.write(transform3D.Transform),
          },
        }),
        enemies: Game.Query({
          selection: {
            enemy: Game.Query.write(Enemy),
            state: Game.Query.write(EnemyState),
            health: Game.Query.write(Health),
            poise: Game.Query.write(Poise),
            collider: Game.Query.read(ColliderCylinder),
            transform: Game.Query.write(transform3D.Transform),
          },
        }),
        telegraphs: Game.Query({
          selection: {
            telegraph: Game.Query.read(Telegraph),
          },
        }),
        gates: Game.Query({
          selection: {
            gate: Game.Query.read(ZoneGate),
          },
        }),
        pillars: Game.Query({
          selection: {
            obstacle: Game.Query.read(Obstacle),
            transform: Game.Query.read(transform3D.Transform),
          },
        }),
      },
      when: [isPlaying],
    },
    ({ resources, events, commands, queries }) => {
      const time = resources.time.get();
      const dt = time.dt;
      const input = resources.input.get();
      const tuning = resources.tuning.get();
      const director = resources.director.get();

      let causewayOpen = false;
      let cloisterOpen = false;
      for (const { count, gate } of queries.gates.each()) {
        for (let i = 0; i < count; i++) {
          const g = gate[i]!;
          if (g.zone === 'causeway' && g.open) causewayOpen = true;
          if (g.zone === 'cloister' && g.open) cloisterOpen = true;
        }
      }
      const openGates: OpenGatesState = { causewayOpen, cloisterOpen };

      const pillars: PillarObstacle[] = [];
      for (const { count, entities, obstacle, transform } of queries.pillars.each()) {
        for (let i = 0; i < count; i++) {
          const ob = obstacle[i]!;
          const tf = transform[i]!;
          pillars.push({
            id: entities[i]! as number,
            x: tf.position.x,
            z: tf.position.z,
            radius: ob.radius,
          });
        }
      }
      const pillarHash = buildPillarSpatialHash(pillars, 4);

      // Snapshot living enemies for soft-aim and SpatialHash3D broadphase queries.
      const livingEnemyCandidates: SoftAimCandidate[] = [];
      queries.enemies.eachById((batch, idx) => {
        if (batch.state.get(idx)._tag === 'Dead') return;
        const tf = batch.transform[idx]!;
        const col = batch.collider[idx]!;
        livingEnemyCandidates.push({
          id: batch.entities[idx]! as number,
          x: tf.position.x,
          z: tf.position.z,
          radius: col.radius,
        });
      });
      const enemyHash = buildTargetSpatialHash(livingEnemyCandidates, 4);

      const move = input.vectors.move;
      const moveLenSq = move.x * move.x + move.y * move.y;
      const rightStick = input.devices.gamepad.right;
      const rightLenSq = rightStick.x * rightStick.x + rightStick.y * rightStick.y;

      let aimMode = director.aimMode;
      if (rightLenSq > 0.04) {
        aimMode = 'gamepad';
      } else if (input.lastUsed === 'gamepad' && moveLenSq > 0.01 && aimMode === 'mouse') {
        aimMode = 'gamepad';
      }
      if (aimMode !== director.aimMode) {
        resources.director.set({ ...director, aimMode });
      }

      const bufferWindow = durationFromSec(tuning.hero.actionBufferSec);
      const coyoteGrace = durationFromSec(tuning.hero.coyoteGraceSec);
      const chargeSteps = Math.max(1, Math.round(tuning.hero.chargeThresholdSec * gameClock.hz));
      const chronoActive =
        director.chronoUntil !== null && !Clock.reached(time, director.chronoUntil);

      const cancelTelegraphsOwnedBy = (ownerId: number) => {
        for (const { count, entities, telegraph } of queries.telegraphs.each()) {
          for (let t = 0; t < count; t++) {
            if (telegraph[t]!.ownerEntityId === ownerId) {
              commands.despawn(entities[t]!);
            }
          }
        }
      };

      for (const { count, hero, combat, progression, collider, velocity, transform } of queries.heroes.each()) {
        for (let i = 0; i < count; i++) {
          const curHero = hero[i]!;
          const curCombat = combat.get(i);
          const curProg = progression[i]!;
          const curCol = collider[i]!;
          const curVel = velocity[i]!;
          const curTf = transform[i]!;

          if (curCombat._tag === 'Dead') {
            velocity[i] = { vx: 0, vy: 0, vz: 0 };
            continue;
          }

          // Passive Aether regeneration & dash charge cooldown recovery.
          let nextAether = Math.min(curHero.maxAether, curHero.aether + tuning.hero.aetherRegenPerSec * dt);
          let nextDashCharges = curHero.dashCharges;
          let nextDashRechargeAt = curHero.dashRechargeAt;
          if (nextDashCharges < curHero.maxDashCharges) {
            if (nextDashRechargeAt === null) {
              nextDashRechargeAt = deadlineAfter(time, tuning.hero.dashCooldownSec);
            } else if (Clock.reached(time, nextDashRechargeAt)) {
              nextDashCharges += 1;
              nextDashRechargeAt =
                nextDashCharges < curHero.maxDashCharges
                  ? deadlineAfter(time, tuning.hero.dashCooldownSec)
                  : null;
            }
          } else if (nextDashRechargeAt !== null) {
            nextDashRechargeAt = null;
          }

          // Buffer attack & dash inputs, expire combo reset / i-frames / hyper-armor.
          let nextAttackBuffer = input.actions.attack.pressed
            ? ActionBuffer.trigger(time, bufferWindow)
            : curHero.attackBuffer;
          let nextDashBuffer = input.actions.dash.pressed
            ? ActionBuffer.trigger(time, bufferWindow)
            : curHero.dashBuffer;
          let nextDodgeCoyote = CoyoteWindow.refresh(
            curHero.dodgeCoyote,
            curCombat._tag === 'Dashing' || curCombat._tag === 'WarpStriking',
            time,
            coyoteGrace,
          );
          let nextInvulnUntil = curHero.invulnUntil;
          if (nextInvulnUntil !== null && Clock.reached(time, nextInvulnUntil)) {
            nextInvulnUntil = null;
          }
          let nextHyperArmorUntil = curHero.hyperArmorUntil;
          if (nextHyperArmorUntil !== null && Clock.reached(time, nextHyperArmorUntil)) {
            nextHyperArmorUntil = null;
          }
          let nextComboStep = curHero.comboStep;
          let nextComboResetAt = curHero.comboResetAt;
          if (nextComboResetAt !== null && Clock.reached(time, nextComboResetAt)) {
            nextComboStep = 0;
            nextComboResetAt = null;
          }
          let nextChronoCritReady = curHero.chronoCritReady;
          let nextFlaskCharges = curProg.flaskCharges;
          let nextFlaskProgress = curProg.flaskProgress;

          // Resolve desired facing yaw from mouse aim, gamepad right stick, or move vector.
          let facingYaw = curHero.facingYaw;
          if (aimMode === 'mouse') {
            const adx = director.playerAimX - curTf.position.x;
            const adz = director.playerAimZ - curTf.position.z;
            if (adx * adx + adz * adz > 0.0025) {
              facingYaw = Ops.atan2(adx, adz);
            }
          } else if (rightLenSq > 0.04) {
            facingYaw = Ops.atan2(rightStick.x, rightStick.y);
          } else if (moveLenSq > 0.0004 && curCombat._tag !== 'Attacking') {
            facingYaw = Ops.atan2(move.x, move.y);
          }

          // Helper to launch a melee combo attack (steps 1..4) with soft-aim cone.
          const beginAttack = (
            fromTag: 'Idle' | 'Charging' | 'Attacking' | 'Dashing',
            step: 1 | 2 | 3 | 4,
          ): boolean => {
            const spec = getComboSpec(tuning, step);
            let aimDirX = Ops.sin(facingYaw);
            let aimDirZ = Ops.cos(facingYaw);
            if (aimMode !== 'mouse' && rightLenSq <= 0.04 && moveLenSq > 0.0004) {
              const norm = normalizeDirXZ(move.x, move.y, facingYaw);
              aimDirX = norm.dirX;
              aimDirZ = norm.dirZ;
            }
            const aimed = resolveSoftAimDirection(
              curTf.position.x,
              curTf.position.z,
              aimDirX,
              aimDirZ,
              livingEnemyCandidates,
              tuning.hero.softAimRange,
              tuning.hero.softAimConeCos,
            );
            const windupEnd = deadlineAfter(time, spec.windupSec);
            const activeEnd = deadlineAfter(time, spec.windupSec + spec.activeSec);
            const recoveryEnd = deadlineAfter(time, spec.windupSec + spec.activeSec + spec.recoverySec);
            const res = combat.transition(i, {
              from: fromTag,
              to: 'Attacking',
              data: {
                comboStep: step,
                hitApplied: false,
                windupEnd,
                activeEnd,
                recoveryEnd,
                dirX: aimed.dirX,
                dirZ: aimed.dirZ,
              },
            });
            if (!res.ok) return false;

            facingYaw = aimed.yaw;
            nextComboStep = step === 4 ? 0 : step;
            nextComboResetAt =
              step === 3 || step === 4
                ? null
                : deadlineAfter(
                    time,
                    spec.windupSec + spec.activeSec + spec.recoverySec + tuning.hero.comboResetWindowSec,
                  );

            if (step === 4 && hasRune(curProg.runes, 'iron_aegis')) {
              nextHyperArmorUntil = recoveryEnd;
            }
            return true;
          };

          // 1. Complete expired Dashing / Hitstun states.
          if (curCombat._tag === 'Dashing' && Clock.reached(time, curCombat.endAt)) {
            const endRes = combat.transition(i, { from: 'Dashing', to: 'Idle' });
            if (!endRes.ok) continue;
          } else if (curCombat._tag === 'Hitstun' && Clock.reached(time, curCombat.endAt)) {
            const endRes = combat.transition(i, { from: 'Hitstun', to: 'Idle' });
            if (!endRes.ok) continue;
          }

          let activeCombat = combat.get(i);

          // 2. Priority dash cancel from buffered dash input.
          if (
            nextDashCharges > 0 &&
            (activeCombat._tag === 'Idle' ||
              activeCombat._tag === 'Charging' ||
              activeCombat._tag === 'Attacking' ||
              activeCombat._tag === 'Hitstun' ||
              activeCombat._tag === 'WarpStriking')
          ) {
            const consumedDash = ActionBuffer.consume(nextDashBuffer, time);
            nextDashBuffer = consumedDash.next;
            if (consumedDash.consumed) {
              let dirX = Ops.sin(facingYaw);
              let dirZ = Ops.cos(facingYaw);
              if (moveLenSq > 0.0004) {
                const moveLen = Math.sqrt(moveLenSq);
                dirX = move.x / moveLen;
                dirZ = move.y / moveLen;
                facingYaw = Ops.atan2(dirX, dirZ);
              }
              const dashEnd = deadlineAfter(time, tuning.hero.dashDurationSec);
              const dashRes = combat.transition(i, {
                from: activeCombat._tag,
                to: 'Dashing',
                data: {
                  endAt: dashEnd,
                  dirX,
                  dirZ,
                  chronoTriggered: false,
                },
              });
              if (dashRes.ok) {
                activeCombat = combat.get(i);
                nextDashCharges -= 1;
                if (nextDashRechargeAt === null) {
                  nextDashRechargeAt = deadlineAfter(time, tuning.hero.dashCooldownSec);
                }
                const dashIFrame = deadlineAfter(time, tuning.hero.dashIFrameSec);
                if (nextInvulnUntil === null || (dashIFrame as number) > (nextInvulnUntil as number)) {
                  nextInvulnUntil = dashIFrame;
                }
                nextDodgeCoyote = CoyoteWindow.refresh(nextDodgeCoyote, true, time, coyoteGrace);
                events.sfx.emit({
                  cue: 'dash',
                  position: { x: curTf.position.x, y: curTf.position.y, z: curTf.position.z },
                });
                events.feedback.emit({
                  _tag: 'DashBurst',
                  x: curTf.position.x,
                  z: curTf.position.z,
                  dirX,
                  dirZ,
                });
              }
            }
          }

          // 3. Process Charging & Melee Combo transitions.
          if (activeCombat._tag === 'Idle') {
            const consumedAttack = ActionBuffer.consume(nextAttackBuffer, time);
            nextAttackBuffer = consumedAttack.next;
            if (consumedAttack.consumed) {
              if (input.actions.attack.held) {
                const chargeRes = combat.transition(i, {
                  from: 'Idle',
                  to: 'Charging',
                  data: { startedStep: time.step },
                });
                if (chargeRes.ok) {
                  activeCombat = combat.get(i);
                }
              } else {
                const step = nextMeleeComboStep(nextComboStep);
                if (beginAttack('Idle', step)) {
                  activeCombat = combat.get(i);
                }
              }
            }
          } else if (activeCombat._tag === 'Charging') {
            const heldSteps = time.step - activeCombat.startedStep;
            if (heldSteps >= chargeSteps) {
              if (beginAttack('Charging', 4)) {
                activeCombat = combat.get(i);
              }
            } else if (!input.actions.attack.held) {
              const step = nextMeleeComboStep(nextComboStep);
              if (beginAttack('Charging', step)) {
                activeCombat = combat.get(i);
              }
            }
          } else if (activeCombat._tag === 'Attacking') {
            // Execute melee arc hitbox once windup completes.
            if (!activeCombat.hitApplied && Clock.reached(time, activeCombat.windupEnd)) {
              const atkStep = activeCombat.comboStep;
              const atkDirX = activeCombat.dirX;
              const atkDirZ = activeCombat.dirZ;
              const atkYaw = Ops.atan2(atkDirX, atkDirZ);
              const spec = getComboSpec(tuning, atkStep);
              const isChronoCrit = nextChronoCritReady;

              const upd = combat.update(i, {
                state: 'Attacking',
                data: (cur) => ({
                  comboStep: cur.comboStep,
                  hitApplied: true,
                  windupEnd: cur.windupEnd,
                  activeEnd: cur.activeEnd,
                  recoveryEnd: cur.recoveryEnd,
                  dirX: cur.dirX,
                  dirZ: cur.dirZ,
                }),
              });
              if (upd.ok) {
                activeCombat = combat.get(i);
              }

              const swingCue: SfxCue =
                atkStep === 1
                  ? 'slash_1'
                  : atkStep === 2
                    ? 'slash_2'
                    : atkStep === 3
                      ? 'slash_3'
                      : 'charged_cleave';
              events.sfx.emit({
                cue: swingCue,
                position: { x: curTf.position.x, y: curTf.position.y, z: curTf.position.z },
              });
              events.feedback.emit({
                _tag: 'MeleeSwing',
                comboStep: atkStep,
                x: curTf.position.x,
                z: curTf.position.z,
                yaw: atkYaw,
                range: spec.range,
                arcHalfRad: spec.arcHalfRad,
                isChronoCrit,
              });

              const nearbyIndices = enemyHash.queryRadius(
                { x: curTf.position.x, y: 0, z: curTf.position.z },
                spec.range + 2.0,
              );
              const nearbyIds = new Set<number>();
              for (let n = 0; n < nearbyIndices.length; n++) {
                nearbyIds.add(livingEnemyCandidates[nearbyIndices[n]!]!.id);
              }

              let landedAnyHit = false;
              const executeShockwaves: Array<{
                readonly originId: number;
                readonly x: number;
                readonly z: number;
                readonly damage: number;
              }> = [];

              if (nearbyIds.size > 0) {
                queries.enemies.eachById((eBatch, eIdx) => {
                  const eId = eBatch.entities[eIdx]! as number;
                  if (!nearbyIds.has(eId)) return;
                  const eState = eBatch.state.get(eIdx);
                  if (eState._tag === 'Dead') return;

                  const eTf = eBatch.transform[eIdx]!;
                  const eCol = eBatch.collider[eIdx]!;
                  if (
                    !isTargetInMeleeArc(
                      curTf.position.x,
                      curTf.position.z,
                      atkDirX,
                      atkDirZ,
                      eTf.position.x,
                      eTf.position.z,
                      eCol.radius,
                      spec.range,
                      spec.arcHalfRad,
                    )
                  ) {
                    return;
                  }

                  landedAnyHit = true;
                  const eData = eBatch.enemy[eIdx]!;
                  const eHealth = eBatch.health[eIdx]!;
                  const ePoise = eBatch.poise[eIdx]!;
                  const isStaggered = eState._tag === 'Staggered';
                  const canExecute = atkStep === 3 || atkStep === 4;

                  const hit = calculateEnemyHit({
                    baseDamage: curHero.attackPower * spec.damageMult,
                    basePoise: spec.poiseDamage,
                    attackerX: curTf.position.x,
                    attackerZ: curTf.position.z,
                    enemyX: eTf.position.x,
                    enemyZ: eTf.position.z,
                    enemyFacingYaw: eData.facingYaw,
                    archetype: eData.archetype,
                    isStaggered,
                    isChronoCrit,
                    canExecute,
                    bypassShield: false,
                    runes: curProg.runes,
                    tuning,
                  });

                  const nextHp = Math.max(0, eHealth.hp - hit.damage);
                  eBatch.health[eIdx] = { hp: nextHp, maxHp: eHealth.maxHp };
                  nextAether = Math.min(curHero.maxAether, nextAether + spec.aetherGain);

                  const dirNow = resources.director.get();
                  let nextKills = dirNow.kills;
                  let nextPoiseBreaks = dirNow.poiseBreaks;
                  let nextExecutions = dirNow.executions;
                  const nextDamageDealt = dirNow.damageDealt + hit.damage;

                  events.feedback.emit({
                    _tag: 'DamageDealt',
                    targetId: eId,
                    x: eTf.position.x,
                    y: eTf.position.y + eCol.height * 0.65,
                    z: eTf.position.z,
                    amount: hit.damage,
                    isCrit: hit.isCrit,
                    isRupture: false,
                    isExecute: hit.isExecute,
                    isShieldBlocked: hit.isShieldBlocked,
                  });
                  events.sfx.emit({
                    cue: hit.isShieldBlocked ? 'hit_shield' : 'hit_enemy',
                    position: { x: eTf.position.x, y: eTf.position.y, z: eTf.position.z },
                  });

                  // Knockback push away from hero resolved cleanly inside arena bounds.
                  const kbMult = hit.isShieldBlocked ? 0.35 : eData.archetype === 'boss' ? 0.25 : 1;
                  const kbDist = spec.knockback * 0.14 * kbMult;
                  const kbDir = normalizeDirXZ(
                    eTf.position.x - curTf.position.x,
                    eTf.position.z - curTf.position.z,
                    atkYaw,
                  );
                  const pushed = resolveArenaMovement(
                    eTf.position.x + kbDir.dirX * kbDist,
                    eTf.position.z + kbDir.dirZ * kbDist,
                    eCol.radius,
                    tuning.arena,
                    openGates,
                    pillars,
                    pillarHash,
                  );
                  eBatch.transform[eIdx] = {
                    position: { x: pushed.x, y: eTf.position.y, z: pushed.z },
                    rotation: eTf.rotation,
                    scale: eTf.scale,
                  };
                  eBatch.enemy[eIdx] = {
                    ...eData,
                    hitFlashUntil: deadlineAfter(time, tuning.juice.hitFlashDurationSec),
                  };

                  if (hit.isExecute) {
                    nextExecutions += 1;
                    nextAether = Math.min(curHero.maxAether, nextAether + tuning.poise.executeAetherGain);
                    nextFlaskProgress += tuning.progression.flaskProgressPerExecute;
                    while (
                      nextFlaskProgress >= tuning.progression.flaskProgressThreshold &&
                      nextFlaskCharges < curProg.maxFlaskCharges
                    ) {
                      nextFlaskProgress -= tuning.progression.flaskProgressThreshold;
                      nextFlaskCharges += 1;
                    }
                    events.feedback.emit({
                      _tag: 'RiftExecute',
                      targetId: eId,
                      x: pushed.x,
                      z: pushed.z,
                      radius: tuning.poise.executeShockwaveRadius,
                    });
                    events.sfx.emit({
                      cue: 'rift_execute',
                      position: { x: pushed.x, y: eTf.position.y, z: pushed.z },
                    });
                    executeShockwaves.push({
                      originId: eId,
                      x: pushed.x,
                      z: pushed.z,
                      damage: Math.max(
                        1,
                        Math.round(curHero.attackPower * tuning.poise.executeShockwaveDamageMult),
                      ),
                    });
                  }

                  if (nextHp <= 0) {
                    const deadRes = eBatch.state.transition(eIdx, {
                      from: eState._tag,
                      to: 'Dead',
                      data: { diedAtStep: time.step },
                    });
                    if (deadRes.ok) {
                      cancelTelegraphsOwnedBy(eId);
                      nextKills += 1;
                      nextFlaskProgress += tuning.progression.flaskProgressPerKill;
                      while (
                        nextFlaskProgress >= tuning.progression.flaskProgressThreshold &&
                        nextFlaskCharges < curProg.maxFlaskCharges
                      ) {
                        nextFlaskProgress -= tuning.progression.flaskProgressThreshold;
                        nextFlaskCharges += 1;
                      }
                      events.feedback.emit({
                        _tag: 'EnemyDied',
                        entityId: eId,
                        archetype: eData.archetype,
                        x: pushed.x,
                        z: pushed.z,
                      });
                      events.sfx.emit({
                        cue: eData.archetype === 'boss' ? 'boss_defeat' : 'enemy_death',
                        position: { x: pushed.x, y: eTf.position.y, z: pushed.z },
                      });
                      const shardTf = {
                        position: { x: pushed.x, y: 0.45, z: pushed.z },
                        rotation: QUAT_IDENTITY,
                        scale: { x: 1, y: 1, z: 1 },
                      };
                      commands.spawn(
                        Game.Command.spawn(
                          [
                            XpShard,
                            {
                              xpValue: tuning.enemies[eData.archetype].xpValue,
                              createdAtStep: time.step,
                            },
                          ],
                          [Renderable3D, { kind: 'xp_shard', variant: 0 }],
                          [transform3D.Transform, shardTf],
                          [transform3D.PreviousTransform, shardTf],
                        ),
                      );
                    }
                  } else if (hit.isExecute) {
                    // Execution consumes Stagger state and resets enemy poise.
                    const recoverRes = eBatch.state.transition(eIdx, {
                      from: 'Staggered',
                      to: 'Chase',
                    });
                    if (recoverRes.ok) {
                      eBatch.poise[eIdx] = {
                        poise: ePoise.maxPoise,
                        maxPoise: ePoise.maxPoise,
                        staggeredUntil: null,
                        regenAfter: null,
                      };
                    }
                  } else if (!isStaggered && hit.poiseDamage > 0) {
                    const nextPoise = Math.max(0, ePoise.poise - hit.poiseDamage);
                    if (nextPoise <= 0) {
                      const staggerEnd = deadlineAfter(time, tuning.poise.staggerDurationSec);
                      const stagRes = eBatch.state.transition(eIdx, {
                        from: eState._tag,
                        to: 'Staggered',
                        data: { endAt: staggerEnd },
                      });
                      if (stagRes.ok) {
                        cancelTelegraphsOwnedBy(eId);
                        nextPoiseBreaks += 1;
                        eBatch.poise[eIdx] = {
                          poise: 0,
                          maxPoise: ePoise.maxPoise,
                          staggeredUntil: staggerEnd,
                          regenAfter: staggerEnd,
                        };
                        events.feedback.emit({
                          _tag: 'PoiseBreak',
                          targetId: eId,
                          archetype: eData.archetype,
                          x: pushed.x,
                          z: pushed.z,
                        });
                        events.sfx.emit({
                          cue: 'poise_break',
                          position: { x: pushed.x, y: eTf.position.y, z: pushed.z },
                        });
                      }
                    } else {
                      eBatch.poise[eIdx] = {
                        poise: nextPoise,
                        maxPoise: ePoise.maxPoise,
                        staggeredUntil: ePoise.staggeredUntil,
                        regenAfter: deadlineAfter(time, tuning.poise.regenDelaySec),
                      };
                    }
                  }

                  resources.director.set({
                    ...dirNow,
                    kills: nextKills,
                    poiseBreaks: nextPoiseBreaks,
                    executions: nextExecutions,
                    damageDealt: nextDamageDealt,
                  });
                });
              }

              // Apply Rift Execution AoE shockwave damage to surrounding living enemies.
              for (let s = 0; s < executeShockwaves.length; s++) {
                const wave = executeShockwaves[s]!;
                const radiusSq =
                  tuning.poise.executeShockwaveRadius * tuning.poise.executeShockwaveRadius;
                queries.enemies.eachById((eBatch, eIdx) => {
                  const eId = eBatch.entities[eIdx]! as number;
                  if (eId === wave.originId) return;
                  const eState = eBatch.state.get(eIdx);
                  if (eState._tag === 'Dead') return;
                  const eTf = eBatch.transform[eIdx]!;
                  const dx = eTf.position.x - wave.x;
                  const dz = eTf.position.z - wave.z;
                  if (dx * dx + dz * dz > radiusSq) return;

                  const eHealth = eBatch.health[eIdx]!;
                  const eData = eBatch.enemy[eIdx]!;
                  const nextHp = Math.max(0, eHealth.hp - wave.damage);
                  eBatch.health[eIdx] = { hp: nextHp, maxHp: eHealth.maxHp };
                  const dirNow = resources.director.get();
                  let nextKills = dirNow.kills;

                  events.feedback.emit({
                    _tag: 'DamageDealt',
                    targetId: eId,
                    x: eTf.position.x,
                    y: eTf.position.y + 1.1,
                    z: eTf.position.z,
                    amount: wave.damage,
                    isCrit: false,
                    isRupture: false,
                    isExecute: true,
                    isShieldBlocked: false,
                  });

                  if (nextHp <= 0) {
                    const deadRes = eBatch.state.transition(eIdx, {
                      from: eState._tag,
                      to: 'Dead',
                      data: { diedAtStep: time.step },
                    });
                    if (deadRes.ok) {
                      cancelTelegraphsOwnedBy(eId);
                      nextKills += 1;
                      events.feedback.emit({
                        _tag: 'EnemyDied',
                        entityId: eId,
                        archetype: eData.archetype,
                        x: eTf.position.x,
                        z: eTf.position.z,
                      });
                    }
                  }
                  resources.director.set({
                    ...dirNow,
                    kills: nextKills,
                    damageDealt: dirNow.damageDealt + wave.damage,
                  });
                });
              }

              if (landedAnyHit && isChronoCrit) {
                nextChronoCritReady = false;
              }

              // Gale Cleave rune: 3rd combo finisher and Charged Rift Cleave launch a piercing wave.
              if ((atkStep === 3 || atkStep === 4) && hasRune(curProg.runes, 'gale_cleave')) {
                const gale = tuning.runes.gale_cleave;
                const spawnX = curTf.position.x + atkDirX * 1.1;
                const spawnZ = curTf.position.z + atkDirZ * 1.1;
                const projTf = {
                  position: { x: spawnX, y: 0.95, z: spawnZ },
                  rotation: quatFromAxisAngle({ x: 0, y: 1, z: 0 }, atkYaw),
                  scale: { x: 1, y: 1, z: 1 },
                };
                const flightSec = gale.waveRange / gale.waveSpeed;
                commands.spawn(
                  Game.Command.spawn(
                    [
                      Projectile,
                      {
                        owner: 'hero',
                        kind: 'gale_wave',
                        dirX: atkDirX,
                        dirZ: atkDirZ,
                        speed: gale.waveSpeed,
                        damage: Math.max(1, Math.round(curHero.attackPower * gale.waveDamageMult)),
                        poiseDamage: gale.wavePoise,
                        radius: gale.waveRadius,
                        expiresAt: deadlineAfter(time, flightSec),
                        pierce: true,
                        hitIds: [],
                      },
                    ],
                    [Renderable3D, { kind: 'projectile_gale', variant: 0 }],
                    [transform3D.Transform, projTf],
                    [transform3D.PreviousTransform, projTf],
                  ),
                );
              }
            }

            // Recovery completion: chain buffered combo or return cleanly to Idle.
            if (activeCombat._tag === 'Attacking' && Clock.reached(time, activeCombat.recoveryEnd)) {
              const consumedNext = ActionBuffer.consume(nextAttackBuffer, time);
              nextAttackBuffer = consumedNext.next;
              if (consumedNext.consumed) {
                if (input.actions.attack.held) {
                  const chargeRes = combat.transition(i, {
                    from: 'Attacking',
                    to: 'Charging',
                    data: { startedStep: time.step },
                  });
                  if (chargeRes.ok) {
                    activeCombat = combat.get(i);
                  }
                } else {
                  const nextStep = nextMeleeComboStep(nextComboStep);
                  if (beginAttack('Attacking', nextStep)) {
                    activeCombat = combat.get(i);
                  }
                }
              } else {
                const doneRes = combat.transition(i, { from: 'Attacking', to: 'Idle' });
                if (doneRes.ok) {
                  activeCombat = combat.get(i);
                }
              }
            }
          }

          // 4. Compute velocity for current combat state.
          let vx = curVel.vx;
          let vz = curVel.vz;
          const speedMult =
            chronoActive && hasRune(curProg.runes, 'chrono_edge')
              ? tuning.runes.chrono_edge.moveSpeedMult
              : 1;

          if (activeCombat._tag === 'Dashing') {
            vx = activeCombat.dirX * tuning.hero.dashSpeed;
            vz = activeCombat.dirZ * tuning.hero.dashSpeed;
          } else if (activeCombat._tag === 'Attacking') {
            const spec = getComboSpec(tuning, activeCombat.comboStep);
            if (!Clock.reached(time, activeCombat.activeEnd)) {
              vx = activeCombat.dirX * spec.lungeSpeed;
              vz = activeCombat.dirZ * spec.lungeSpeed;
            } else {
              const drag = Math.max(0, 1 - 14 * dt);
              vx *= drag;
              vz *= drag;
            }
          } else if (activeCombat._tag === 'Hitstun') {
            const drag = Math.max(0, 1 - 12 * dt);
            vx *= drag;
            vz *= drag;
          } else {
            const chargeSlow = activeCombat._tag === 'Charging' ? 0.45 : 1;
            const maxSpeed = tuning.hero.moveSpeed * speedMult * chargeSlow;
            const targetVx = move.x * maxSpeed;
            const targetVz = move.y * maxSpeed;
            const dvx = targetVx - vx;
            const dvz = targetVz - vz;
            const dvLenSq = dvx * dvx + dvz * dvz;
            const maxDelta = tuning.hero.acceleration * dt;
            if (dvLenSq <= maxDelta * maxDelta) {
              vx = targetVx;
              vz = targetVz;
            } else {
              const dvLen = Math.sqrt(dvLenSq);
              vx += (dvx / dvLen) * maxDelta;
              vz += (dvz / dvLen) * maxDelta;
            }
          }

          // 5. Integrate position & resolve arena walls, closed gates, and pillars.
          const candidateX = curTf.position.x + vx * dt;
          const candidateZ = curTf.position.z + vz * dt;
          const resolved = resolveArenaMovement(
            candidateX,
            candidateZ,
            curCol.radius,
            tuning.arena,
            openGates,
            pillars,
            pillarHash,
          );
          if ((resolved.hitWall || resolved.hitPillar) && dt > 0) {
            vx = (resolved.x - curTf.position.x) / dt;
            vz = (resolved.z - curTf.position.z) / dt;
          }

          velocity[i] = { vx, vy: 0, vz };
          hero[i] = {
            ...curHero,
            facingYaw,
            aether: nextAether,
            dashCharges: nextDashCharges,
            dashRechargeAt: nextDashRechargeAt,
            invulnUntil: nextInvulnUntil,
            hyperArmorUntil: nextHyperArmorUntil,
            comboStep: nextComboStep,
            comboResetAt: nextComboResetAt,
            attackBuffer: nextAttackBuffer,
            dashBuffer: nextDashBuffer,
            dodgeCoyote: nextDodgeCoyote,
            chronoCritReady: nextChronoCritReady,
          };
          if (
            nextFlaskCharges !== curProg.flaskCharges ||
            nextFlaskProgress !== curProg.flaskProgress
          ) {
            progression[i] = {
              ...curProg,
              flaskCharges: nextFlaskCharges,
              flaskProgress: nextFlaskProgress,
            };
          }
          transform[i] = {
            position: { x: resolved.x, y: curTf.position.y, z: resolved.z },
            rotation: quatFromAxisAngle({ x: 0, y: 1, z: 0 }, facingYaw),
            scale: curTf.scale,
          };

          // Update active zone indicator as Hero traverses bridges between courtyards.
          const latestDirector = resources.director.get();
          const detectedZone = resolveZoneAt(
            resolved.x,
            resolved.z,
            tuning.arena,
            latestDirector.currentZone,
          );
          if (detectedZone !== latestDirector.currentZone) {
            resources.director.set({ ...latestDirector, currentZone: detectedZone });
            events.feedback.emit({ _tag: 'ZoneEntered', zone: detectedZone });
          }
        }
      }
    },
  );

  const StepProjectilesAndShards = Game.System(
    'Game/StepProjectilesAndShards',
    {
      resources: {
        time: Game.System.readResource(gameClock.Time),
        tuning: Game.System.readResource(Tuning),
        director: Game.System.writeResource(Director),
      },
      events: {
        feedback: Game.System.writeEvent(CombatFeedbackEvent),
        sfx: Game.System.writeEvent(SfxEvent),
      },
      commands: Command.allow(
        Command.despawns(Projectile, Telegraph),
        Command.spawns(XpShard, Renderable3D, transform3D.Transform, transform3D.PreviousTransform),
      ),
      queries: {
        projectiles: Game.Query({
          selection: {
            projectile: Game.Query.write(Projectile),
            transform: Game.Query.write(transform3D.Transform),
          },
        }),
        heroes: Game.Query({
          selection: {
            hero: Game.Query.write(HeroTag),
            combat: Game.Query.write(HeroCombatState),
            progression: Game.Query.read(PlayerProgression),
            health: Game.Query.write(Health),
            collider: Game.Query.read(ColliderCylinder),
            transform: Game.Query.read(transform3D.Transform),
          },
        }),
        enemies: Game.Query({
          selection: {
            enemy: Game.Query.write(Enemy),
            state: Game.Query.write(EnemyState),
            health: Game.Query.write(Health),
            poise: Game.Query.write(Poise),
            collider: Game.Query.read(ColliderCylinder),
            transform: Game.Query.read(transform3D.Transform),
          },
        }),
        telegraphs: Game.Query({
          selection: {
            telegraph: Game.Query.read(Telegraph),
          },
        }),
        gates: Game.Query({
          selection: {
            gate: Game.Query.read(ZoneGate),
          },
        }),
        pillars: Game.Query({
          selection: {
            obstacle: Game.Query.read(Obstacle),
            transform: Game.Query.read(transform3D.Transform),
          },
        }),
      },
      when: [isPlaying],
    },
    ({ resources, events, commands, queries }) => {
      const time = resources.time.get();
      const dt = time.dt;
      const tuning = resources.tuning.get();
      const director = resources.director.get();

      let causewayOpen = false;
      let cloisterOpen = false;
      for (const { count, gate } of queries.gates.each()) {
        for (let i = 0; i < count; i++) {
          const g = gate[i]!;
          if (g.zone === 'causeway' && g.open) causewayOpen = true;
          if (g.zone === 'cloister' && g.open) cloisterOpen = true;
        }
      }
      const openGates: OpenGatesState = { causewayOpen, cloisterOpen };

      const pillars: PillarObstacle[] = [];
      for (const { count, entities, obstacle, transform } of queries.pillars.each()) {
        for (let i = 0; i < count; i++) {
          const ob = obstacle[i]!;
          const tf = transform[i]!;
          pillars.push({
            id: entities[i]! as number,
            x: tf.position.x,
            z: tf.position.z,
            radius: ob.radius,
          });
        }
      }
      const pillarHash = buildPillarSpatialHash(pillars, 4);

      const chronoActive =
        director.chronoUntil !== null && !Clock.reached(time, director.chronoUntil);
      const enemySpeedScale = chronoActive
        ? tuning.chrono.enemyTimeUnitsChrono / tuning.chrono.enemyTimeUnitsNormal
        : 1;

      const cancelTelegraphsOwnedBy = (ownerId: number) => {
        for (const { count, entities, telegraph } of queries.telegraphs.each()) {
          for (let t = 0; t < count; t++) {
            if (telegraph[t]!.ownerEntityId === ownerId) {
              commands.despawn(entities[t]!);
            }
          }
        }
      };

      queries.projectiles.eachById((pBatch, pIdx) => {
        const pEntity = pBatch.entities[pIdx]!;
        const proj = pBatch.projectile[pIdx]!;
        const tf = pBatch.transform[pIdx]!;

        if (Clock.reached(time, proj.expiresAt)) {
          commands.despawn(pEntity);
          return;
        }

        const stepSpeed = proj.owner === 'enemy' ? proj.speed * enemySpeedScale : proj.speed;
        const prevX = tf.position.x;
        const prevZ = tf.position.z;
        const nextX = prevX + proj.dirX * stepSpeed * dt;
        const nextZ = prevZ + proj.dirZ * stepSpeed * dt;

        const swept = sweepSegmentAgainstArena(
          prevX,
          prevZ,
          nextX,
          nextZ,
          proj.radius * 0.5,
          tuning.arena,
          openGates,
          pillars,
          pillarHash,
        );

        const endX = swept.x;
        const endZ = swept.z;

        if (proj.owner === 'hero') {
          let hitIds = proj.hitIds;
          let shouldDespawn = swept.hit;

          queries.enemies.eachById((eBatch, eIdx) => {
            if (shouldDespawn && !proj.pierce) return;
            const eId = eBatch.entities[eIdx]! as number;
            const eState = eBatch.state.get(eIdx);
            if (eState._tag === 'Dead') return;
            if (hitIds.includes(eId)) return;

            const eTf = eBatch.transform[eIdx]!;
            const eCol = eBatch.collider[eIdx]!;
            const hitRadius = proj.radius + eCol.radius;
            const seg = pointToSegmentDistSqXZ(
              eTf.position.x,
              eTf.position.z,
              prevX,
              prevZ,
              endX,
              endZ,
            );
            if (seg.distSq > hitRadius * hitRadius) return;

            hitIds = [...hitIds, eId];
            if (!proj.pierce) shouldDespawn = true;

            const eData = eBatch.enemy[eIdx]!;
            const eHealth = eBatch.health[eIdx]!;
            const ePoise = eBatch.poise[eIdx]!;
            const hit = calculateEnemyHit({
              baseDamage: proj.damage,
              basePoise: proj.poiseDamage,
              attackerX: prevX,
              attackerZ: prevZ,
              enemyX: eTf.position.x,
              enemyZ: eTf.position.z,
              enemyFacingYaw: eData.facingYaw,
              archetype: eData.archetype,
              isStaggered: eState._tag === 'Staggered',
              isChronoCrit: false,
              canExecute: false,
              bypassShield: false,
              runes: [],
              tuning,
            });

            const nextHp = Math.max(0, eHealth.hp - hit.damage);
            eBatch.health[eIdx] = { hp: nextHp, maxHp: eHealth.maxHp };
            eBatch.enemy[eIdx] = {
              ...eData,
              hitFlashUntil: deadlineAfter(time, tuning.juice.hitFlashDurationSec),
            };

            const dirNow = resources.director.get();
            let nextKills = dirNow.kills;
            let nextPoiseBreaks = dirNow.poiseBreaks;

            events.feedback.emit({
              _tag: 'DamageDealt',
              targetId: eId,
              x: eTf.position.x,
              y: eTf.position.y + eCol.height * 0.65,
              z: eTf.position.z,
              amount: hit.damage,
              isCrit: hit.isCrit,
              isRupture: false,
              isExecute: false,
              isShieldBlocked: hit.isShieldBlocked,
            });
            events.sfx.emit({
              cue: hit.isShieldBlocked ? 'hit_shield' : 'hit_enemy',
              position: { x: eTf.position.x, y: eTf.position.y, z: eTf.position.z },
            });

            if (nextHp <= 0) {
              const deadRes = eBatch.state.transition(eIdx, {
                from: eState._tag,
                to: 'Dead',
                data: { diedAtStep: time.step },
              });
              if (deadRes.ok) {
                cancelTelegraphsOwnedBy(eId);
                nextKills += 1;
                events.feedback.emit({
                  _tag: 'EnemyDied',
                  entityId: eId,
                  archetype: eData.archetype,
                  x: eTf.position.x,
                  z: eTf.position.z,
                });
                events.sfx.emit({
                  cue: eData.archetype === 'boss' ? 'boss_defeat' : 'enemy_death',
                  position: { x: eTf.position.x, y: eTf.position.y, z: eTf.position.z },
                });
                const shardTf = {
                  position: { x: eTf.position.x, y: 0.45, z: eTf.position.z },
                  rotation: QUAT_IDENTITY,
                  scale: { x: 1, y: 1, z: 1 },
                };
                commands.spawn(
                  Game.Command.spawn(
                    [
                      XpShard,
                      {
                        xpValue: tuning.enemies[eData.archetype].xpValue,
                        createdAtStep: time.step,
                      },
                    ],
                    [Renderable3D, { kind: 'xp_shard', variant: 0 }],
                    [transform3D.Transform, shardTf],
                    [transform3D.PreviousTransform, shardTf],
                  ),
                );
              }
            } else if (eState._tag !== 'Staggered' && hit.poiseDamage > 0) {
              const nextPoise = Math.max(0, ePoise.poise - hit.poiseDamage);
              if (nextPoise <= 0) {
                const staggerEnd = deadlineAfter(time, tuning.poise.staggerDurationSec);
                const stagRes = eBatch.state.transition(eIdx, {
                  from: eState._tag,
                  to: 'Staggered',
                  data: { endAt: staggerEnd },
                });
                if (stagRes.ok) {
                  cancelTelegraphsOwnedBy(eId);
                  nextPoiseBreaks += 1;
                  eBatch.poise[eIdx] = {
                    poise: 0,
                    maxPoise: ePoise.maxPoise,
                    staggeredUntil: staggerEnd,
                    regenAfter: staggerEnd,
                  };
                  events.feedback.emit({
                    _tag: 'PoiseBreak',
                    targetId: eId,
                    archetype: eData.archetype,
                    x: eTf.position.x,
                    z: eTf.position.z,
                  });
                  events.sfx.emit({
                    cue: 'poise_break',
                    position: { x: eTf.position.x, y: eTf.position.y, z: eTf.position.z },
                  });
                }
              } else {
                eBatch.poise[eIdx] = {
                  poise: nextPoise,
                  maxPoise: ePoise.maxPoise,
                  staggeredUntil: ePoise.staggeredUntil,
                  regenAfter: deadlineAfter(time, tuning.poise.regenDelaySec),
                };
              }
            }

            resources.director.set({
              ...dirNow,
              kills: nextKills,
              poiseBreaks: nextPoiseBreaks,
              damageDealt: dirNow.damageDealt + hit.damage,
            });
          });

          if (shouldDespawn) {
            commands.despawn(pEntity);
            return;
          }
          if (hitIds !== proj.hitIds) {
            pBatch.projectile[pIdx] = { ...proj, hitIds };
          }
        } else {
          // Enemy projectile vs Hero
          let hitHero = false;
          for (const { count, hero, combat, progression, health, collider, transform } of queries.heroes.each()) {
            for (let hIdx = 0; hIdx < count; hIdx++) {
              const hCombat = combat.get(hIdx);
              if (hCombat._tag === 'Dead') continue;
              const hTf = transform[hIdx]!;
              const hCol = collider[hIdx]!;
              const hitRadius = proj.radius + hCol.radius;
              const seg = pointToSegmentDistSqXZ(
                hTf.position.x,
                hTf.position.z,
                prevX,
                prevZ,
                endX,
                endZ,
              );
              if (seg.distSq > hitRadius * hitRadius) continue;

              const hData = hero[hIdx]!;
              const hProg = progression[hIdx]!;
              const evalDmg = evaluateHeroIncomingDamage({
                rawDamage: proj.damage,
                time,
                invulnUntil: hData.invulnUntil,
                hyperArmorUntil: hData.hyperArmorUntil,
                runes: hProg.runes,
                tuning,
              });
              if (!evalDmg.applied) continue;

              hitHero = true;
              const hHealth = health[hIdx]!;
              const nextHp = Math.max(0, hHealth.hp - evalDmg.damage);
              health[hIdx] = { hp: nextHp, maxHp: hHealth.maxHp };
              hero[hIdx] = {
                ...hData,
                invulnUntil: deadlineAfter(time, tuning.hero.postHitInvulnSec),
                hitFlashUntil: deadlineAfter(time, tuning.juice.hitFlashDurationSec),
              };

              const dirNow = resources.director.get();
              resources.director.set({
                ...dirNow,
                damageTaken: dirNow.damageTaken + evalDmg.damage,
              });
              events.feedback.emit({
                _tag: 'HeroDamaged',
                x: hTf.position.x,
                z: hTf.position.z,
                amount: evalDmg.damage,
                remainingHp: nextHp,
              });

              if (nextHp <= 0) {
                const dieRes = combat.transition(hIdx, {
                  from: hCombat._tag,
                  to: 'Dead',
                  data: { diedAtStep: time.step },
                });
                if (dieRes.ok) {
                  events.sfx.emit({
                    cue: 'hero_death',
                    position: { x: hTf.position.x, y: hTf.position.y, z: hTf.position.z },
                  });
                }
              } else {
                events.sfx.emit({
                  cue: 'hero_hit',
                  position: { x: hTf.position.x, y: hTf.position.y, z: hTf.position.z },
                });
                if (
                  evalDmg.causesHitstun &&
                  (hCombat._tag === 'Idle' ||
                    hCombat._tag === 'Charging' ||
                    hCombat._tag === 'Attacking')
                ) {
                  const stunRes = combat.transition(hIdx, {
                    from: hCombat._tag,
                    to: 'Hitstun',
                    data: { endAt: deadlineAfter(time, tuning.hero.hitstunSec) },
                  });
                  if (!stunRes.ok) {
                    continue;
                  }
                }
              }
            }
          }

          if (hitHero || swept.hit) {
            commands.despawn(pEntity);
            return;
          }
        }

        pBatch.transform[pIdx] = {
          position: { x: endX, y: tf.position.y, z: endZ },
          rotation: tf.rotation,
          scale: tf.scale,
        };
      });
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
    StepHeroControlAndCombat,
    StepProjectilesAndShards,
    Game.Schedule.applyDeferred(),
    Game.Schedule.applyStateTransitions(),
  );

  return {
    setup,
    update,
    InspectViewState,
  };
}
