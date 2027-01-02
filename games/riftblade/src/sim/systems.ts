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
  isPointInTelegraph,
  isTargetInMeleeArc,
  nextMeleeComboStep,
  normalizeDirXZ,
  resolveSoftAimDirection,
  type SoftAimCandidate,
} from './combat.ts';
import { createEnemySystems } from './enemies.ts';
import { createProgressionSystems } from './progression.ts';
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
  RiftEcho,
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
        time: Game.System.readResource(gameClock.Time),
        input: Game.System.readResource(Input),
        tuning: Game.System.readResource(Tuning),
        director: Game.System.writeResource(Director),
      },
      events: {
        intents: Game.System.readEvent(HostIntentEvent),
        feedback: Game.System.writeEvent(CombatFeedbackEvent),
        sfx: Game.System.writeEvent(SfxEvent),
        simLog: Game.System.writeEvent(SimLogEventDescriptor),
      },
      commands: Command.allow(
        Command.despawns(Enemy, Projectile, Telegraph, XpShard, RiftEcho),
      ),
      queries: {
        heroes: Game.Query({
          selection: {
            hero: Game.Query.write(HeroTag),
            combat: Game.Query.write(HeroCombatState),
            progression: Game.Query.write(PlayerProgression),
            health: Game.Query.write(Health),
            velocity: Game.Query.write(Velocity3D),
            transform: Game.Query.write(transform3D.Transform),
            prevTransform: Game.Query.write(transform3D.PreviousTransform),
          },
        }),
        blades: Game.Query({
          selection: {
            blade: Game.Query.write(Riftblade),
            state: Game.Query.write(RiftbladeState),
            transform: Game.Query.write(transform3D.Transform),
            prevTransform: Game.Query.write(transform3D.PreviousTransform),
          },
        }),
        shrines: Game.Query({
          selection: {
            shrine: Game.Query.write(RuneShrine),
            transform: Game.Query.read(transform3D.Transform),
          },
        }),
        gates: Game.Query({
          selection: {
            gate: Game.Query.write(ZoneGate),
          },
        }),
        enemies: Game.Query({
          with: [Enemy],
          selection: {},
        }),
        projectiles: Game.Query({
          with: [Projectile],
          selection: {},
        }),
        telegraphs: Game.Query({
          with: [Telegraph],
          selection: {},
        }),
        shards: Game.Query({
          with: [XpShard],
          selection: {},
        }),
        echoes: Game.Query({
          with: [RiftEcho],
          selection: {},
        }),
      },
      machines: {
        flow: Game.System.machine(GameFlow),
      },
      nextMachines: {
        flow: Game.System.nextState(GameFlow),
      },
    },
    ({ resources, events, commands, queries, machines, nextMachines }) => {
      const time = resources.time.get();
      const input = resources.input.get();
      const tuning = resources.tuning.get();
      const director = resources.director.get();

      if (input.lastUsed === 'desktop' || input.lastUsed === 'gamepad') {
        if (director.lastInputDevice !== input.lastUsed) {
          resources.director.set({ ...director, lastInputDevice: input.lastUsed });
        }
      }

      const flowTag = machines.flow.get()._tag;
      let startRequested = false;
      let togglePauseRequested = false;
      let restartRequested = false;
      let shrinePickIndex: 0 | 1 | 2 | null = null;

      for (const intent of events.intents.all()) {
        if (intent._tag === 'StartRun') {
          startRequested = true;
        } else if (intent._tag === 'TogglePause') {
          togglePauseRequested = true;
        } else if (intent._tag === 'RestartRun') {
          restartRequested = true;
        } else if (intent._tag === 'PickShrineRune') {
          shrinePickIndex = intent.choiceIndex;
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

      // Keyboard / Gamepad choices inside ShrineChoice modal.
      if (flowTag === 'ShrineChoice' && shrinePickIndex === null) {
        if (input.actions.choice1.pressed) shrinePickIndex = 0;
        else if (input.actions.choice2.pressed) shrinePickIndex = 1;
        else if (input.actions.choice3.pressed) shrinePickIndex = 2;
      }

      // One-press restart on Victory / Defeat via R / Select or Enter / A.
      if (
        (flowTag === 'Victory' || flowTag === 'Defeat') &&
        (input.actions.restart.pressed || input.actions.confirm.pressed)
      ) {
        restartRequested = true;
      }

      // Clean world reset on RestartRun from Playing, Paused, Victory, or Defeat.
      if (
        restartRequested &&
        (flowTag === 'Playing' ||
          flowTag === 'Paused' ||
          flowTag === 'Victory' ||
          flowTag === 'Defeat')
      ) {
        for (const { count, entities } of queries.enemies.each()) {
          for (let i = 0; i < count; i++) commands.despawn(entities[i]!);
        }
        for (const { count, entities } of queries.projectiles.each()) {
          for (let i = 0; i < count; i++) commands.despawn(entities[i]!);
        }
        for (const { count, entities } of queries.telegraphs.each()) {
          for (let i = 0; i < count; i++) commands.despawn(entities[i]!);
        }
        for (const { count, entities } of queries.shards.each()) {
          for (let i = 0; i < count; i++) commands.despawn(entities[i]!);
        }
        for (const { count, entities } of queries.echoes.each()) {
          for (let i = 0; i < count; i++) commands.despawn(entities[i]!);
        }

        const spawn = tuning.arena.playerSpawn;
        const heroTf = {
          position: { x: spawn.x, y: spawn.y, z: spawn.z },
          rotation: quatFromAxisAngle({ x: 0, y: 1, z: 0 }, Math.PI),
          scale: { x: 1, y: 1, z: 1 },
        };
        for (const {
          count,
          hero,
          combat,
          progression,
          health,
          velocity,
          transform,
          prevTransform,
        } of queries.heroes.each()) {
          for (let i = 0; i < count; i++) {
            const curState = combat.get(i);
            if (curState._tag !== 'Idle') {
              const resetStateRes = combat.transition(i, {
                from: curState._tag,
                to: 'Idle',
              });
              if (!resetStateRes.ok) continue;
            }
            hero[i] = {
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
            };
            progression[i] = {
              level: 1,
              xp: 0,
              xpToNext: tuning.progression.baseXpToNext,
              flaskCharges: tuning.hero.maxFlaskCharges,
              maxFlaskCharges: tuning.hero.maxFlaskCharges,
              flaskProgress: 0,
              runes: [],
            };
            health[i] = {
              hp: tuning.hero.baseMaxHp,
              maxHp: tuning.hero.baseMaxHp,
            };
            velocity[i] = { vx: 0, vy: 0, vz: 0 };
            transform[i] = heroTf;
            prevTransform[i] = heroTf;
          }
        }

        const bladeTf = {
          position: { x: spawn.x, y: 1.0, z: spawn.z },
          rotation: QUAT_IDENTITY,
          scale: { x: 1, y: 1, z: 1 },
        };
        for (const { count, blade, state, transform, prevTransform } of queries.blades.each()) {
          for (let i = 0; i < count; i++) {
            const bState = state.get(i);
            if (bState._tag !== 'Stowed') {
              const stowRes = state.transition(i, {
                from: bState._tag,
                to: 'Stowed',
              });
              if (!stowRes.ok) continue;
            }
            blade[i] = { spinAngle: 0, tetheredCount: 0, hitEntityIds: [] };
            transform[i] = bladeTf;
            prevTransform[i] = bladeTf;
          }
        }

        for (const { count, shrine } of queries.shrines.each()) {
          for (let i = 0; i < count; i++) {
            const sh = shrine[i]!;
            shrine[i] = {
              zone: sh.zone,
              unlocked: false,
              used: false,
              interactRadius: sh.interactRadius,
            };
          }
        }
        for (const { count, gate } of queries.gates.each()) {
          for (let i = 0; i < count; i++) {
            const g = gate[i]!;
            gate[i] = {
              zone: g.zone,
              z: g.z,
              halfWidth: g.halfWidth,
              open: false,
            };
          }
        }

        const curDir = resources.director.get();
        resources.director.set({
          currentZone: 'causeway',
          highestZoneUnlocked: 'causeway',
          waveIndex: 0,
          zone0Cleared: false,
          zone1Cleared: false,
          zone2Cleared: false,
          chronoUntil: null,
          chronoDurationSteps: Math.max(1, Math.round(tuning.chrono.durationSec * gameClock.hz)),
          chronoTriggerCount: 0,
          kills: 0,
          poiseBreaks: 0,
          executions: 0,
          riftRuptures: 0,
          damageDealt: 0,
          damageTaken: 0,
          runStartStep: time.step,
          runEndStep: null,
          activeShrineZone: null,
          shrineChoices: [],
          bossActive: false,
          bossPhase: 1,
          bossSummonedAdds: false,
          playerAimX: 0,
          playerAimZ: -1,
          aimMode: 'keyboard',
          lastInputDevice: curDir.lastInputDevice,
        });

        if (flowTag !== 'Playing') {
          nextMachines.flow.transition({ from: flowTag, to: 'Playing' });
        }
        events.sfx.emit({ cue: 'ui_click' });
        events.simLog.emit({
          level: 'info',
          category: 'flow',
          message: 'Run restarted',
        });
        return;
      }

      // Apply selected 1-of-3 Rune relic inside ShrineChoice modal and resume Playing.
      if (flowTag === 'ShrineChoice' && shrinePickIndex !== null) {
        const curDir = resources.director.get();
        const chosenRune = curDir.shrineChoices[shrinePickIndex];
        if (chosenRune !== undefined) {
          let shrineX = 0;
          let shrineZ = 0;
          for (const { count, shrine, transform } of queries.shrines.each()) {
            for (let i = 0; i < count; i++) {
              const sh = shrine[i]!;
              if (sh.zone === curDir.activeShrineZone) {
                shrine[i] = { ...sh, used: true };
                shrineX = transform[i]!.position.x;
                shrineZ = transform[i]!.position.z;
              }
            }
          }

          for (const { count, progression, health } of queries.heroes.each()) {
            if (count === 0) break;
            const curProg = progression[0]!;
            const curHealth = health[0]!;
            const nextRunes = curProg.runes.includes(chosenRune)
              ? curProg.runes
              : [...curProg.runes, chosenRune];

            let nextMaxHp = curHealth.maxHp;
            let nextHp = curHealth.hp;
            let nextMaxFlasks = curProg.maxFlaskCharges;
            let nextFlasks = curProg.flaskCharges;

            if (chosenRune === 'iron_aegis') {
              nextMaxHp += tuning.runes.iron_aegis.maxHpBonus;
              nextHp += tuning.runes.iron_aegis.maxHpBonus;
              nextMaxFlasks += tuning.runes.iron_aegis.extraFlaskCharges;
              nextFlasks += tuning.runes.iron_aegis.extraFlaskCharges;
            }

            // Shrine Blessing: heal 35% Max HP + refill 1 Flask charge.
            const blessingHeal = Math.max(
              1,
              Math.round(nextMaxHp * tuning.progression.shrineHealPercent),
            );
            nextHp = Math.min(nextMaxHp, nextHp + blessingHeal);
            nextFlasks = Math.min(nextMaxFlasks, nextFlasks + 1);

            health[0] = { hp: nextHp, maxHp: nextMaxHp };
            progression[0] = {
              ...curProg,
              flaskCharges: nextFlasks,
              maxFlaskCharges: nextMaxFlasks,
              runes: nextRunes,
            };
            break;
          }

          resources.director.set({
            ...curDir,
            activeShrineZone: null,
            shrineChoices: [],
          });
          events.feedback.emit({
            _tag: 'ShrinePicked',
            rune: chosenRune,
            x: shrineX,
            z: shrineZ,
          });
          events.sfx.emit({
            cue: 'shrine_pick',
            position: { x: shrineX, y: 1.2, z: shrineZ },
          });
          events.simLog.emit({
            level: 'info',
            category: 'progression',
            message: `Shrine rune picked: ${chosenRune}`,
          });
          nextMachines.flow.transition({ from: 'ShrineChoice', to: 'Playing' });
          return;
        }
      }

      if (
        flowTag === 'Title' &&
        (startRequested || input.actions.confirm.pressed || input.actions.attack.pressed)
      ) {
        const curDir = resources.director.get();
        resources.director.set({
          ...curDir,
          runStartStep: time.step,
          runEndStep: null,
        });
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
        blades: Game.Query({
          selection: {
            blade: Game.Query.write(Riftblade),
            state: Game.Query.write(RiftbladeState),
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
            transform: Game.Query.write(transform3D.Transform),
          },
        }),
        telegraphs: Game.Query({
          selection: {
            telegraph: Game.Query.read(Telegraph),
          },
        }),
        projectiles: Game.Query({
          selection: {
            projectile: Game.Query.read(Projectile),
            transform: Game.Query.read(transform3D.Transform),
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
          let nextThrowCooldownUntil = curHero.throwCooldownUntil;
          if (nextThrowCooldownUntil !== null && Clock.reached(time, nextThrowCooldownUntil)) {
            nextThrowCooldownUntil = null;
          }
          let nextWarpCooldownUntil = curHero.warpCooldownUntil;
          if (nextWarpCooldownUntil !== null && Clock.reached(time, nextWarpCooldownUntil)) {
            nextWarpCooldownUntil = null;
          }
          let nextFlaskCharges = curProg.flaskCharges;
          let nextFlaskProgress = curProg.flaskProgress;

          // Read Riftblade anchor state once for Warp-Strike eligibility & landing stow.
          let bladeTag: 'Stowed' | 'Flying' | 'Planted' | 'Recalling' = 'Stowed';
          let bladeAnchorX = curTf.position.x;
          let bladeAnchorZ = curTf.position.z;
          for (const { count: bCount, state: bState, transform: bTf } of queries.blades.each()) {
            if (bCount > 0) {
              bladeTag = bState.get(0)._tag;
              bladeAnchorX = bTf[0]!.position.x;
              bladeAnchorZ = bTf[0]!.position.z;
              break;
            }
          }

          const stowPlantedBlade = (): boolean => {
            let wasPlanted = false;
            for (const { count: bCount, blade: bComp, state: bState } of queries.blades.each()) {
              if (bCount > 0) {
                const st = bState.get(0);
                if (st._tag === 'Planted') {
                  const stowRes = bState.transition(0, { from: 'Planted', to: 'Stowed' });
                  if (stowRes.ok) {
                    wasPlanted = true;
                    bComp[0] = { spinAngle: 0, tetheredCount: 0, hitEntityIds: [] };
                  }
                }
                break;
              }
            }
            return wasPlanted;
          };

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

          // 1. Complete expired Dashing / Hitstun / WarpStriking states.
          let warpLandPos: { readonly x: number; readonly z: number } | null = null;
          if (curCombat._tag === 'Dashing' && Clock.reached(time, curCombat.endAt)) {
            const endRes = combat.transition(i, { from: 'Dashing', to: 'Idle' });
            if (!endRes.ok) continue;
          } else if (curCombat._tag === 'Hitstun' && Clock.reached(time, curCombat.endAt)) {
            const endRes = combat.transition(i, { from: 'Hitstun', to: 'Idle' });
            if (!endRes.ok) continue;
          } else if (curCombat._tag === 'WarpStriking' && Clock.reached(time, curCombat.endAt)) {
            const fromX = curCombat.fromX;
            const fromZ = curCombat.fromZ;
            const landedPos = resolveArenaMovement(
              curCombat.targetX,
              curCombat.targetZ,
              curCol.radius,
              tuning.arena,
              openGates,
              pillars,
              pillarHash,
            );
            warpLandPos = { x: landedPos.x, z: landedPos.z };
            const wasPlantedWarp = stowPlantedBlade();
            const endWarpRes = combat.transition(i, { from: 'WarpStriking', to: 'Idle' });
            if (endWarpRes.ok && !curCombat.landed) {
              const hasShatterstep = hasRune(curProg.runes, 'shatterstep');
              const novaRadius = wasPlantedWarp
                ? tuning.riftblade.warpNovaRadius *
                  (hasShatterstep ? tuning.runes.shatterstep.novaRadiusMult : 1)
                : 2.2;
              const novaDmg = wasPlantedWarp
                ? curHero.attackPower * tuning.riftblade.warpNovaDamageMult
                : curHero.attackPower * tuning.riftblade.lungeDamageMult;
              const novaPoise = wasPlantedWarp
                ? tuning.riftblade.warpNovaPoise *
                  (hasShatterstep ? tuning.runes.shatterstep.novaPoiseMult : 1)
                : tuning.riftblade.lungePoise;
              const isChronoCrit = nextChronoCritReady;

              events.feedback.emit({
                _tag: 'WarpStrikeNova',
                fromX,
                fromZ,
                toX: landedPos.x,
                toZ: landedPos.z,
                radius: novaRadius,
              });
              events.sfx.emit({
                cue: 'warp_strike',
                position: { x: landedPos.x, y: curTf.position.y, z: landedPos.z },
              });

              let warpHitAny = false;
              const warpExecWaves: Array<{
                readonly originId: number;
                readonly x: number;
                readonly z: number;
                readonly damage: number;
              }> = [];

              queries.enemies.eachById((eBatch, eIdx) => {
                const eId = eBatch.entities[eIdx]! as number;
                const eState = eBatch.state.get(eIdx);
                if (eState._tag === 'Dead') return;
                const eTf = eBatch.transform[eIdx]!;
                const eCol = eBatch.collider[eIdx]!;
                const dx = eTf.position.x - landedPos.x;
                const dz = eTf.position.z - landedPos.z;
                const hitR = novaRadius + eCol.radius;
                if (dx * dx + dz * dz > hitR * hitR) return;

                warpHitAny = true;
                const eData = eBatch.enemy[eIdx]!;
                const eHealth = eBatch.health[eIdx]!;
                const ePoise = eBatch.poise[eIdx]!;
                const isStaggered = eState._tag === 'Staggered';

                const hit = calculateEnemyHit({
                  baseDamage: novaDmg,
                  basePoise: novaPoise,
                  attackerX: landedPos.x,
                  attackerZ: landedPos.z,
                  enemyX: eTf.position.x,
                  enemyZ: eTf.position.z,
                  enemyFacingYaw: eData.facingYaw,
                  archetype: eData.archetype,
                  isStaggered,
                  isChronoCrit,
                  canExecute: true,
                  bypassShield: wasPlantedWarp,
                  runes: curProg.runes,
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
                let nextExecutions = dirNow.executions;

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
                    x: eTf.position.x,
                    z: eTf.position.z,
                    radius: tuning.poise.executeShockwaveRadius,
                  });
                  events.sfx.emit({
                    cue: 'rift_execute',
                    position: { x: eTf.position.x, y: eTf.position.y, z: eTf.position.z },
                  });
                  warpExecWaves.push({
                    originId: eId,
                    x: eTf.position.x,
                    z: eTf.position.z,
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
                } else if (hit.isExecute) {
                  const recRes = eBatch.state.transition(eIdx, { from: 'Staggered', to: 'Chase' });
                  if (recRes.ok) {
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
                  executions: nextExecutions,
                  damageDealt: dirNow.damageDealt + hit.damage,
                });
              });

              for (let w = 0; w < warpExecWaves.length; w++) {
                const wave = warpExecWaves[w]!;
                const rSq =
                  tuning.poise.executeShockwaveRadius * tuning.poise.executeShockwaveRadius;
                queries.enemies.eachById((eBatch, eIdx) => {
                  const eId = eBatch.entities[eIdx]! as number;
                  if (eId === wave.originId) return;
                  const eState = eBatch.state.get(eIdx);
                  if (eState._tag === 'Dead') return;
                  const eTf = eBatch.transform[eIdx]!;
                  const dx = eTf.position.x - wave.x;
                  const dz = eTf.position.z - wave.z;
                  if (dx * dx + dz * dz > rSq) return;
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

              if (warpHitAny && isChronoCrit) {
                nextChronoCritReady = false;
              }
            }
          }

          let activeCombat = combat.get(i);

          // 1b. Initiate Warp-Strike (blink to Planted Riftblade or Stowed forward lunge).
          if (
            input.actions.warpStrike.pressed &&
            nextWarpCooldownUntil === null &&
            (bladeTag === 'Planted' || bladeTag === 'Stowed') &&
            (activeCombat._tag === 'Idle' ||
              activeCombat._tag === 'Charging' ||
              activeCombat._tag === 'Attacking' ||
              activeCombat._tag === 'Dashing')
          ) {
            let targetX = bladeAnchorX;
            let targetZ = bladeAnchorZ;
            if (bladeTag === 'Stowed') {
              const baseDirX = Ops.sin(facingYaw);
              const baseDirZ = Ops.cos(facingYaw);
              const aimed = resolveSoftAimDirection(
                curTf.position.x,
                curTf.position.z,
                baseDirX,
                baseDirZ,
                livingEnemyCandidates,
                tuning.hero.softAimRange,
                tuning.hero.softAimConeCos,
              );
              facingYaw = aimed.yaw;
              const rawDestX = curTf.position.x + aimed.dirX * tuning.riftblade.lungeDistance;
              const rawDestZ = curTf.position.z + aimed.dirZ * tuning.riftblade.lungeDistance;
              const sweptLunge = sweepSegmentAgainstArena(
                curTf.position.x,
                curTf.position.z,
                rawDestX,
                rawDestZ,
                curCol.radius,
                tuning.arena,
                openGates,
                pillars,
                pillarHash,
              );
              targetX = sweptLunge.x;
              targetZ = sweptLunge.z;
            } else {
              const safeAnchor = resolveArenaMovement(
                bladeAnchorX,
                bladeAnchorZ,
                curCol.radius,
                tuning.arena,
                openGates,
                pillars,
                pillarHash,
              );
              targetX = safeAnchor.x;
              targetZ = safeAnchor.z;
              const look = normalizeDirXZ(
                targetX - curTf.position.x,
                targetZ - curTf.position.z,
                facingYaw,
              );
              facingYaw = look.yaw;
            }

            const warpEnd = deadlineAfter(time, tuning.riftblade.warpDurationSec);
            const warpRes = combat.transition(i, {
              from: activeCombat._tag,
              to: 'WarpStriking',
              data: {
                endAt: warpEnd,
                fromX: curTf.position.x,
                fromZ: curTf.position.z,
                targetX,
                targetZ,
                landed: false,
              },
            });
            if (warpRes.ok) {
              activeCombat = combat.get(i);
              nextWarpCooldownUntil = deadlineAfter(time, tuning.riftblade.warpCooldownSec);
              const warpIFrame = deadlineAfter(time, tuning.riftblade.warpDurationSec + 0.08);
              if (nextInvulnUntil === null || (warpIFrame as number) > (nextInvulnUntil as number)) {
                nextInvulnUntil = warpIFrame;
              }
              nextDodgeCoyote = CoyoteWindow.refresh(nextDodgeCoyote, true, time, coyoteGrace);
            }
          }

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

          if (activeCombat._tag === 'WarpStriking') {
            const remSteps = Math.max(1, Clock.remaining(time, activeCombat.endAt));
            const remSec = remSteps / gameClock.hz;
            vx = (activeCombat.targetX - curTf.position.x) / remSec;
            vz = (activeCombat.targetZ - curTf.position.z) / remSec;
          } else if (activeCombat._tag === 'Dashing') {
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
          const candidateX = warpLandPos !== null ? warpLandPos.x : curTf.position.x + vx * dt;
          const candidateZ = warpLandPos !== null ? warpLandPos.z : curTf.position.z + vz * dt;
          const resolved = resolveArenaMovement(
            candidateX,
            candidateZ,
            curCol.radius,
            tuning.arena,
            openGates,
            pillars,
            pillarHash,
          );
          if ((resolved.hitWall || resolved.hitPillar) && dt > 0 && warpLandPos === null) {
            vx = (resolved.x - curTf.position.x) / dt;
            vz = (resolved.z - curTf.position.z) / dt;
          }
          if (warpLandPos !== null) {
            vx = 0;
            vz = 0;
          }

          // 5b. Perfect-Dodge Chrono-Break detection while Dashing or WarpStriking.
          const canCheckDashChrono =
            activeCombat._tag === 'Dashing' && !activeCombat.chronoTriggered;
          const latestDirForChrono = resources.director.get();
          const chronoCurrentlyActive =
            latestDirForChrono.chronoUntil !== null &&
            !Clock.reached(time, latestDirForChrono.chronoUntil);
          const canCheckWarpChrono =
            activeCombat._tag === 'WarpStriking' && !chronoCurrentlyActive;

          if (canCheckDashChrono || canCheckWarpChrono) {
            const pad = curCol.radius + tuning.chrono.dodgeDetectPadding;
            let dodgedThreat = false;

            // Check danger / late-windup telegraphs at start or end of this dodge step.
            for (const { count: tCount, telegraph } of queries.telegraphs.each()) {
              for (let t = 0; t < tCount; t++) {
                const tg = telegraph[t]!;
                if (!tg.danger && tg.progress < 0.55) continue;
                if (
                  isPointInTelegraph(resolved.x, resolved.z, tg, pad) ||
                  isPointInTelegraph(curTf.position.x, curTf.position.z, tg, pad)
                ) {
                  dodgedThreat = true;
                  break;
                }
              }
              if (dodgedThreat) break;
            }

            // Check enemy projectiles sweeping near the dodging Hero.
            if (!dodgedThreat) {
              for (const { count: pCount, projectile, transform: pTf } of queries.projectiles.each()) {
                for (let p = 0; p < pCount; p++) {
                  const pr = projectile[p]!;
                  if (pr.owner !== 'enemy') continue;
                  const pt = pTf[p]!;
                  const r = pr.radius + pad;
                  const seg = pointToSegmentDistSqXZ(
                    pt.position.x,
                    pt.position.z,
                    curTf.position.x,
                    curTf.position.z,
                    resolved.x,
                    resolved.z,
                  );
                  if (seg.distSq <= r * r) {
                    dodgedThreat = true;
                    break;
                  }
                }
                if (dodgedThreat) break;
              }
            }

            // Check enemies currently in Active or late-Windup frames within melee reach.
            if (!dodgedThreat) {
              for (const {
                count: eCount,
                enemy: eColData,
                state: eSt,
                collider: eCyl,
                transform: eTf,
              } of queries.enemies.each()) {
                for (let e = 0; e < eCount; e++) {
                  const st = eSt.get(e);
                  const en = eColData[e]!;
                  const isLateWindup =
                    st._tag === 'Windup' && en.phaseUnits * 100 >= en.phaseTargetUnits * 55;
                  if (st._tag !== 'Active' && !isLateWindup) continue;
                  const etf = eTf[e]!;
                  const spec = tuning.enemies[en.archetype];
                  const reach = spec.attackRange + eCyl[e]!.radius + pad;
                  const dx = resolved.x - etf.position.x;
                  const dz = resolved.z - etf.position.z;
                  if (dx * dx + dz * dz <= reach * reach) {
                    dodgedThreat = true;
                    break;
                  }
                }
                if (dodgedThreat) break;
              }
            }

            if (dodgedThreat) {
              const hasChronoEdge = hasRune(curProg.runes, 'chrono_edge');
              const chronoSec =
                tuning.chrono.durationSec *
                (hasChronoEdge ? tuning.runes.chrono_edge.durationMult : 1);
              const chronoDur = durationFromSec(chronoSec);
              const chronoUntil = Clock.deadline(time, chronoDur);

              const dirNow = resources.director.get();
              resources.director.set({
                ...dirNow,
                chronoUntil,
                chronoDurationSteps: Math.max(1, chronoDur.steps),
                chronoTriggerCount: dirNow.chronoTriggerCount + 1,
              });

              // Refresh dash & Riftblade cooldowns, restore Aether, and prime guaranteed Rift Crit.
              nextDashCharges = curHero.maxDashCharges;
              nextDashRechargeAt = null;
              nextThrowCooldownUntil = null;
              nextWarpCooldownUntil = null;
              nextAether = Math.min(curHero.maxAether, nextAether + tuning.chrono.aetherRestore);
              nextChronoCritReady = true;

              if (activeCombat._tag === 'Dashing') {
                const markRes = combat.update(i, {
                  state: 'Dashing',
                  data: (cur) => ({
                    endAt: cur.endAt,
                    dirX: cur.dirX,
                    dirZ: cur.dirZ,
                    chronoTriggered: true,
                  }),
                });
                if (markRes.ok) {
                  activeCombat = combat.get(i);
                }
              }

              events.feedback.emit({
                _tag: 'ChronoBreakTriggered',
                x: resolved.x,
                z: resolved.z,
                durationSec: chronoSec,
              });
              events.sfx.emit({
                cue: 'chrono_break',
                position: { x: resolved.x, y: curTf.position.y, z: resolved.z },
              });
            }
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
            throwCooldownUntil: nextThrowCooldownUntil,
            warpCooldownUntil: nextWarpCooldownUntil,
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

  const StepRiftblade = Game.System(
    'Game/StepRiftblade',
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
          RiftEcho,
          XpShard,
          Renderable3D,
          transform3D.Transform,
          transform3D.PreviousTransform,
        ),
        Command.despawns(RiftEcho, Telegraph),
      ),
      queries: {
        heroes: Game.Query({
          selection: {
            hero: Game.Query.write(HeroTag),
            combat: Game.Query.read(HeroCombatState),
            progression: Game.Query.write(PlayerProgression),
            health: Game.Query.write(Health),
            transform: Game.Query.read(transform3D.Transform),
          },
        }),
        blades: Game.Query({
          selection: {
            blade: Game.Query.write(Riftblade),
            state: Game.Query.write(RiftbladeState),
            transform: Game.Query.write(transform3D.Transform),
          },
        }),
        echoes: Game.Query({
          selection: {
            echo: Game.Query.read(RiftEcho),
            transform: Game.Query.read(transform3D.Transform),
          },
        }),
        enemies: Game.Query({
          selection: {
            enemy: Game.Query.write(Enemy),
            state: Game.Query.write(EnemyState),
            health: Game.Query.write(Health),
            poise: Game.Query.write(Poise),
            tether: Game.Query.write(RiftTetherMark),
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

      const cancelTelegraphsOwnedBy = (ownerId: number) => {
        for (const { count, entities, telegraph } of queries.telegraphs.each()) {
          for (let t = 0; t < count; t++) {
            if (telegraph[t]!.ownerEntityId === ownerId) {
              commands.despawn(entities[t]!);
            }
          }
        }
      };

      // Extract single hero snapshot & update refs cleanly on write-back.
      let heroExists = false;
      let heroX = 0;
      let heroY = 0;
      let heroZ = 0;
      let heroYaw = Math.PI;
      let heroAction: 'Idle' | 'Charging' | 'Attacking' | 'Dashing' | 'WarpStriking' | 'Hitstun' | 'Dead' = 'Idle';
      let heroAttackPower = tuning.hero.baseAttackPower;
      let heroAether = tuning.hero.baseMaxAether;
      let heroMaxAether = tuning.hero.baseMaxAether;
      let heroHp = tuning.hero.baseMaxHp;
      let heroMaxHp = tuning.hero.baseMaxHp;
      let heroThrowCd: Clock.Deadline<60> | null = null;
      let heroChronoCritReady = false;
      let heroRunes: readonly (typeof tuning.runes extends Record<infer K, unknown> ? K : never)[] = [];
      let heroFlaskCharges = 0;
      let heroMaxFlaskCharges = tuning.hero.maxFlaskCharges;
      let heroFlaskProgress = 0;

      for (const { count, hero, combat, progression, health, transform } of queries.heroes.each()) {
        if (count > 0) {
          heroExists = true;
          const h = hero[0]!;
          const c = combat[0]!;
          const p = progression[0]!;
          const hp = health[0]!;
          const tf = transform[0]!;
          heroX = tf.position.x;
          heroY = tf.position.y;
          heroZ = tf.position.z;
          heroYaw = h.facingYaw;
          heroAction = c._tag;
          heroAttackPower = h.attackPower;
          heroAether = h.aether;
          heroMaxAether = h.maxAether;
          heroHp = hp.hp;
          heroMaxHp = hp.maxHp;
          heroThrowCd =
            h.throwCooldownUntil !== null && Clock.reached(time, h.throwCooldownUntil)
              ? null
              : h.throwCooldownUntil;
          heroChronoCritReady = h.chronoCritReady;
          heroRunes = p.runes;
          heroFlaskCharges = p.flaskCharges;
          heroMaxFlaskCharges = p.maxFlaskCharges;
          heroFlaskProgress = p.flaskProgress;
          break;
        }
      }
      if (!heroExists) return;

      const heroModified = {
        aether: heroAether,
        hp: heroHp,
        throwCd: heroThrowCd,
        chronoCritReady: heroChronoCritReady,
        flaskCharges: heroFlaskCharges,
        flaskProgress: heroFlaskProgress,
        dirty: false,
      };

      const applyBladeEnemyDamage = (params: {
        readonly baseDamage: number;
        readonly basePoise: number;
        readonly attackerX: number;
        readonly attackerZ: number;
        readonly isRupture: boolean;
        readonly forceCrit: boolean;
        readonly canExecute: boolean;
        readonly bypassShield: boolean;
        readonly applyTether: boolean;
        readonly pullTowardHero: boolean;
        readonly eBatch: Parameters<Parameters<typeof queries.enemies.eachById>[0]>[0];
        readonly eIdx: number;
      }) => {
        const { eBatch, eIdx } = params;
        const eId = eBatch.entities[eIdx]! as number;
        const eState = eBatch.state.get(eIdx);
        if (eState._tag === 'Dead') return;

        const eData = eBatch.enemy[eIdx]!;
        const eHealth = eBatch.health[eIdx]!;
        const ePoise = eBatch.poise[eIdx]!;
        const eTether = eBatch.tether[eIdx]!;
        const eCol = eBatch.collider[eIdx]!;
        const eTf = eBatch.transform[eIdx]!;
        const isStaggered = eState._tag === 'Staggered';
        const useChronoCrit = heroModified.chronoCritReady;

        const hit = calculateEnemyHit({
          baseDamage: params.baseDamage,
          basePoise: params.basePoise,
          attackerX: params.attackerX,
          attackerZ: params.attackerZ,
          enemyX: eTf.position.x,
          enemyZ: eTf.position.z,
          enemyFacingYaw: eData.facingYaw,
          archetype: eData.archetype,
          isStaggered,
          isChronoCrit: useChronoCrit,
          canExecute: params.canExecute,
          bypassShield: params.bypassShield,
          runes: heroRunes,
          tuning,
        });

        if (useChronoCrit) {
          heroModified.chronoCritReady = false;
          heroModified.dirty = true;
        }

        const nextHp = Math.max(0, eHealth.hp - hit.damage);
        eBatch.health[eIdx] = { hp: nextHp, maxHp: eHealth.maxHp };
        eBatch.enemy[eIdx] = {
          ...eData,
          hitFlashUntil: deadlineAfter(time, tuning.juice.hitFlashDurationSec),
        };

        if (params.applyTether) {
          eBatch.tether[eIdx] = {
            markedUntil: deadlineAfter(time, tuning.riftblade.tetherDurationSec),
            stacks: eTether.stacks + 1,
          };
        } else if (params.isRupture) {
          eBatch.tether[eIdx] = {
            markedUntil: null,
            stacks: 0,
          };
        }

        let finalX = eTf.position.x;
        let finalZ = eTf.position.z;
        if (params.pullTowardHero && nextHp > 0) {
          const pullScale = eData.archetype === 'boss' ? 0.35 : 1;
          const pullDist = tuning.riftblade.recallPullDistance * pullScale;
          const dx = heroX - eTf.position.x;
          const dz = heroZ - eTf.position.z;
          const dist = Math.sqrt(dx * dx + dz * dz);
          if (dist > 1.2) {
            const moveDist = Math.min(pullDist, dist - 1.0);
            const pulled = resolveArenaMovement(
              eTf.position.x + (dx / dist) * moveDist,
              eTf.position.z + (dz / dist) * moveDist,
              eCol.radius,
              tuning.arena,
              openGates,
              pillars,
              pillarHash,
            );
            finalX = pulled.x;
            finalZ = pulled.z;
            eBatch.transform[eIdx] = {
              position: { x: finalX, y: eTf.position.y, z: finalZ },
              rotation: eTf.rotation,
              scale: eTf.scale,
            };
          }
        }

        const dirNow = resources.director.get();
        let nextKills = dirNow.kills;
        let nextPoiseBreaks = dirNow.poiseBreaks;
        let nextExecutions = dirNow.executions;
        let nextRuptures = dirNow.riftRuptures;

        events.feedback.emit({
          _tag: 'DamageDealt',
          targetId: eId,
          x: finalX,
          y: eTf.position.y + eCol.height * 0.65,
          z: finalZ,
          amount: hit.damage,
          isCrit: hit.isCrit || params.forceCrit,
          isRupture: params.isRupture,
          isExecute: hit.isExecute,
          isShieldBlocked: hit.isShieldBlocked,
        });
        events.sfx.emit({
          cue: params.isRupture
            ? 'rift_rupture'
            : hit.isShieldBlocked
              ? 'hit_shield'
              : 'hit_enemy',
          position: { x: finalX, y: eTf.position.y, z: finalZ },
        });

        if (params.isRupture) {
          nextRuptures += 1;
          heroModified.aether = Math.min(
            heroMaxAether,
            heroModified.aether + tuning.riftblade.aetherGainPerRupture,
          );
          if (hasRune(heroRunes, 'siphon_tether')) {
            const healAmt = Math.max(
              1,
              Math.round(heroMaxHp * tuning.runes.siphon_tether.healPercentPerRupture),
            );
            heroModified.hp = Math.min(heroMaxHp, heroModified.hp + healAmt);
            heroModified.aether = Math.min(
              heroMaxAether,
              heroModified.aether + tuning.runes.siphon_tether.bonusAetherPerRupture,
            );
          }
          heroModified.dirty = true;
        }

        if (hit.isExecute) {
          nextExecutions += 1;
          heroModified.aether = Math.min(
            heroMaxAether,
            heroModified.aether + tuning.poise.executeAetherGain,
          );
          heroModified.flaskProgress += tuning.progression.flaskProgressPerExecute;
          while (
            heroModified.flaskProgress >= tuning.progression.flaskProgressThreshold &&
            heroModified.flaskCharges < heroMaxFlaskCharges
          ) {
            heroModified.flaskProgress -= tuning.progression.flaskProgressThreshold;
            heroModified.flaskCharges += 1;
          }
          heroModified.dirty = true;
          events.feedback.emit({
            _tag: 'RiftExecute',
            targetId: eId,
            x: finalX,
            z: finalZ,
            radius: tuning.poise.executeShockwaveRadius,
          });
          events.sfx.emit({
            cue: 'rift_execute',
            position: { x: finalX, y: eTf.position.y, z: finalZ },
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
            heroModified.flaskProgress += tuning.progression.flaskProgressPerKill;
            while (
              heroModified.flaskProgress >= tuning.progression.flaskProgressThreshold &&
              heroModified.flaskCharges < heroMaxFlaskCharges
            ) {
              heroModified.flaskProgress -= tuning.progression.flaskProgressThreshold;
              heroModified.flaskCharges += 1;
            }
            heroModified.dirty = true;
            events.feedback.emit({
              _tag: 'EnemyDied',
              entityId: eId,
              archetype: eData.archetype,
              x: finalX,
              z: finalZ,
            });
            events.sfx.emit({
              cue: eData.archetype === 'boss' ? 'boss_defeat' : 'enemy_death',
              position: { x: finalX, y: eTf.position.y, z: finalZ },
            });
            const shardTf = {
              position: { x: finalX, y: 0.45, z: finalZ },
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
          const recRes = eBatch.state.transition(eIdx, { from: 'Staggered', to: 'Chase' });
          if (recRes.ok) {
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
                x: finalX,
                z: finalZ,
              });
              events.sfx.emit({
                cue: 'poise_break',
                position: { x: finalX, y: eTf.position.y, z: finalZ },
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
          riftRuptures: nextRuptures,
          damageDealt: dirNow.damageDealt + hit.damage,
        });
      };

      const countActiveTethers = (): number => {
        let total = 0;
        for (const { count, state, tether } of queries.enemies.each()) {
          for (let i = 0; i < count; i++) {
            if (state.get(i)._tag === 'Dead') continue;
            const m = tether[i]!;
            if (m.markedUntil !== null && !Clock.reached(time, m.markedUntil)) {
              total += 1;
            }
          }
        }
        return total;
      };

      // Step Riftblade state machine.
      for (const { count, blade, state, transform } of queries.blades.each()) {
        for (let i = 0; i < count; i++) {
          const curBlade = blade[i]!;
          const curState = state.get(i);
          const curTf = transform[i]!;

          if (curState._tag === 'Stowed') {
            const canThrow =
              heroAction !== 'Dead' &&
              heroAction !== 'Hitstun' &&
              heroModified.throwCd === null &&
              heroModified.aether >= tuning.riftblade.aetherCostThrow;

            if (input.actions.riftThrow.pressed && canThrow) {
              const baseDirX = Ops.sin(heroYaw);
              const baseDirZ = Ops.cos(heroYaw);
              const aimed = resolveSoftAimDirection(
                heroX,
                heroZ,
                baseDirX,
                baseDirZ,
                livingEnemyCandidates,
                tuning.riftblade.maxRange,
                tuning.hero.softAimConeCos,
              );
              const throwRes = state.transition(i, {
                from: 'Stowed',
                to: 'Flying',
                data: {
                  dirX: aimed.dirX,
                  dirZ: aimed.dirZ,
                  distanceTraveled: 0,
                  maxDistance: tuning.riftblade.maxRange,
                },
              });
              if (throwRes.ok) {
                heroModified.aether = Math.max(
                  0,
                  heroModified.aether - tuning.riftblade.aetherCostThrow,
                );
                heroModified.throwCd = deadlineAfter(time, tuning.riftblade.throwCooldownSec);
                heroModified.dirty = true;
                const startX = heroX + aimed.dirX * 0.7;
                const startZ = heroZ + aimed.dirZ * 0.7;
                blade[i] = { spinAngle: 0, tetheredCount: 0, hitEntityIds: [] };
                transform[i] = {
                  position: { x: startX, y: 1.0, z: startZ },
                  rotation: quatFromAxisAngle({ x: 0, y: 1, z: 0 }, aimed.yaw),
                  scale: curTf.scale,
                };
                events.sfx.emit({
                  cue: 'blade_throw',
                  position: { x: startX, y: 1.0, z: startZ },
                });
                events.feedback.emit({
                  _tag: 'RiftThrow',
                  x: startX,
                  z: startZ,
                  dirX: aimed.dirX,
                  dirZ: aimed.dirZ,
                });
                continue;
              }
            }

            // Stay stowed cleanly at Hero's position.
            transform[i] = {
              position: { x: heroX, y: heroY + 1.0, z: heroZ },
              rotation: quatFromAxisAngle({ x: 0, y: 1, z: 0 }, heroYaw),
              scale: curTf.scale,
            };
          } else if (curState._tag === 'Flying') {
            // Optional early Recall-Rip mid-flight after initial throw distance.
            if (
              input.actions.riftThrow.pressed &&
              heroAction !== 'Dead' &&
              heroAction !== 'WarpStriking' &&
              curState.distanceTraveled > 1.5
            ) {
              const recRes = state.transition(i, {
                from: 'Flying',
                to: 'Recalling',
                data: {
                  originX: curTf.position.x,
                  originZ: curTf.position.z,
                  ripBonus: tuning.riftblade.recallRuptureMult,
                },
              });
              if (recRes.ok) {
                blade[i] = {
                  spinAngle: curBlade.spinAngle,
                  tetheredCount: countActiveTethers(),
                  hitEntityIds: [],
                };
                events.sfx.emit({
                  cue: 'blade_recall',
                  position: { x: curTf.position.x, y: 1.0, z: curTf.position.z },
                });
                continue;
              }
            }

            const remainingDist = Math.max(0, curState.maxDistance - curState.distanceTraveled);
            const stepDist = Math.min(remainingDist, tuning.riftblade.throwSpeed * dt);
            const prevX = curTf.position.x;
            const prevZ = curTf.position.z;
            const candX = prevX + curState.dirX * stepDist;
            const candZ = prevZ + curState.dirZ * stepDist;

            const swept = sweepSegmentAgainstArena(
              prevX,
              prevZ,
              candX,
              candZ,
              0.25,
              tuning.arena,
              openGates,
              pillars,
              pillarHash,
            );
            const endX = swept.x;
            const endZ = swept.z;
            const movedDist = Math.sqrt(
              (endX - prevX) * (endX - prevX) + (endZ - prevZ) * (endZ - prevZ),
            );
            const nextDist = curState.distanceTraveled + movedDist;

            let hitIds = curBlade.hitEntityIds;
            queries.enemies.eachById((eBatch, eIdx) => {
              const eId = eBatch.entities[eIdx]! as number;
              if (eBatch.state.get(eIdx)._tag === 'Dead') return;
              if (hitIds.includes(eId)) return;
              const eTf = eBatch.transform[eIdx]!;
              const eCol = eBatch.collider[eIdx]!;
              const hitR = tuning.riftblade.hitRadius + eCol.radius;
              const seg = pointToSegmentDistSqXZ(
                eTf.position.x,
                eTf.position.z,
                prevX,
                prevZ,
                endX,
                endZ,
              );
              if (seg.distSq > hitR * hitR) return;

              hitIds = [...hitIds, eId];
              applyBladeEnemyDamage({
                baseDamage: heroAttackPower * tuning.riftblade.throwDamageMult,
                basePoise: tuning.riftblade.throwPoise,
                attackerX: prevX,
                attackerZ: prevZ,
                isRupture: false,
                forceCrit: false,
                canExecute: false,
                bypassShield: false,
                applyTether: true,
                pullTowardHero: false,
                eBatch,
                eIdx,
              });
            });

            const nextSpin = (curBlade.spinAngle + 18 * dt) % (Math.PI * 2);
            const activeTethers = countActiveTethers();

            if (swept.hit || nextDist >= curState.maxDistance - 1e-4) {
              const plantRes = state.transition(i, {
                from: 'Flying',
                to: 'Planted',
                data: {
                  plantedAtStep: time.step,
                  expiresAt: deadlineAfter(time, tuning.riftblade.plantDurationSec),
                },
              });
              if (plantRes.ok) {
                blade[i] = {
                  spinAngle: 0,
                  tetheredCount: activeTethers,
                  hitEntityIds: [],
                };
                transform[i] = {
                  position: { x: endX, y: 0.15, z: endZ },
                  rotation: quatFromAxisAngle(
                    { x: 0, y: 1, z: 0 },
                    Ops.atan2(curState.dirX, curState.dirZ),
                  ),
                  scale: curTf.scale,
                };
                events.sfx.emit({
                  cue: 'blade_plant',
                  position: { x: endX, y: 0.2, z: endZ },
                });
                events.feedback.emit({
                  _tag: 'RiftPlant',
                  x: endX,
                  z: endZ,
                  tetheredCount: activeTethers,
                });
              }
            } else {
              const updRes = state.update(i, {
                state: 'Flying',
                data: (cur) => ({
                  dirX: cur.dirX,
                  dirZ: cur.dirZ,
                  distanceTraveled: nextDist,
                  maxDistance: cur.maxDistance,
                }),
              });
              if (updRes.ok) {
                blade[i] = {
                  spinAngle: nextSpin,
                  tetheredCount: activeTethers,
                  hitEntityIds: hitIds,
                };
                transform[i] = {
                  position: { x: endX, y: 1.0, z: endZ },
                  rotation: quatFromAxisAngle({ x: 0, y: 1, z: 0 }, nextSpin),
                  scale: curTf.scale,
                };
              }
            }
          } else if (curState._tag === 'Planted') {
            const activeTethers = countActiveTethers();

            if (Clock.reached(time, curState.expiresAt) && heroAction !== 'WarpStriking') {
              const expRes = state.transition(i, { from: 'Planted', to: 'Stowed' });
              if (expRes.ok) {
                blade[i] = { spinAngle: 0, tetheredCount: 0, hitEntityIds: [] };
                transform[i] = {
                  position: { x: heroX, y: heroY + 1.0, z: heroZ },
                  rotation: quatFromAxisAngle({ x: 0, y: 1, z: 0 }, heroYaw),
                  scale: curTf.scale,
                };
              }
            } else if (
              input.actions.riftThrow.pressed &&
              heroAction !== 'Dead' &&
              heroAction !== 'WarpStriking'
            ) {
              const anchorX = curTf.position.x;
              const anchorZ = curTf.position.z;
              const recallRes = state.transition(i, {
                from: 'Planted',
                to: 'Recalling',
                data: {
                  originX: anchorX,
                  originZ: anchorZ,
                  ripBonus: tuning.riftblade.recallRuptureMult,
                },
              });
              if (recallRes.ok) {
                blade[i] = {
                  spinAngle: 0,
                  tetheredCount: activeTethers,
                  hitEntityIds: [],
                };
                events.sfx.emit({
                  cue: 'blade_recall',
                  position: { x: anchorX, y: 1.0, z: anchorZ },
                });

                // Twin Echo rune: leave a crackling delayed Rift Echo at the anchor point.
                if (hasRune(heroRunes, 'twin_echo')) {
                  const echoSpec = tuning.runes.twin_echo;
                  const echoTf = {
                    position: { x: anchorX, y: 0.4, z: anchorZ },
                    rotation: QUAT_IDENTITY,
                    scale: { x: 1, y: 1, z: 1 },
                  };
                  commands.spawn(
                    Game.Command.spawn(
                      [
                        RiftEcho,
                        {
                          detonateAt: deadlineAfter(time, echoSpec.echoDelaySec),
                          radius: echoSpec.echoRadius,
                          damage: Math.max(
                            1,
                            Math.round(heroAttackPower * echoSpec.echoDamageMult),
                          ),
                          poiseDamage: echoSpec.echoPoise,
                        },
                      ],
                      [Renderable3D, { kind: 'rift_echo', variant: 0 }],
                      [transform3D.Transform, echoTf],
                      [transform3D.PreviousTransform, echoTf],
                    ),
                  );
                }
              }
            } else if (curBlade.tetheredCount !== activeTethers) {
              blade[i] = {
                spinAngle: curBlade.spinAngle,
                tetheredCount: activeTethers,
                hitEntityIds: curBlade.hitEntityIds,
              };
            }
          } else if (curState._tag === 'Recalling') {
            const prevX = curTf.position.x;
            const prevZ = curTf.position.z;
            const toHeroX = heroX - prevX;
            const toHeroZ = heroZ - prevZ;
            const distToHero = Math.sqrt(toHeroX * toHeroX + toHeroZ * toHeroZ);
            const stepDist = tuning.riftblade.recallSpeed * dt;
            const arrived = distToHero <= stepDist + 0.65;
            const endX = arrived ? heroX : prevX + (toHeroX / distToHero) * stepDist;
            const endZ = arrived ? heroZ : prevZ + (toHeroZ / distToHero) * stepDist;

            let hitIds = curBlade.hitEntityIds;
            let rupturedThisTick = 0;
            let lastRuptureX = endX;
            let lastRuptureZ = endZ;

            queries.enemies.eachById((eBatch, eIdx) => {
              const eId = eBatch.entities[eIdx]! as number;
              if (eBatch.state.get(eIdx)._tag === 'Dead') return;
              if (hitIds.includes(eId)) return;
              const eTf = eBatch.transform[eIdx]!;
              const eCol = eBatch.collider[eIdx]!;
              const eTether = eBatch.tether[eIdx]!;
              const isTethered =
                eTether.markedUntil !== null && !Clock.reached(time, eTether.markedUntil);
              const corridorR = tuning.riftblade.recallWidth + eCol.radius;
              const seg = pointToSegmentDistSqXZ(
                eTf.position.x,
                eTf.position.z,
                prevX,
                prevZ,
                endX,
                endZ,
              );
              // Tethered targets snap cleanly when the blade returns near them or finishes recall.
              const hitCorridor = seg.distSq <= corridorR * corridorR;
              if (!hitCorridor && !(isTethered && arrived)) return;

              hitIds = [...hitIds, eId];
              if (isTethered) {
                rupturedThisTick += 1;
                lastRuptureX = eTf.position.x;
                lastRuptureZ = eTf.position.z;
                applyBladeEnemyDamage({
                  baseDamage: heroAttackPower * curState.ripBonus,
                  basePoise: tuning.riftblade.recallPoise,
                  attackerX: curState.originX,
                  attackerZ: curState.originZ,
                  isRupture: true,
                  forceCrit: true,
                  canExecute: true,
                  bypassShield: true,
                  applyTether: false,
                  pullTowardHero: true,
                  eBatch,
                  eIdx,
                });
              } else {
                applyBladeEnemyDamage({
                  baseDamage: heroAttackPower * tuning.riftblade.recallBaseDamageMult,
                  basePoise: Math.round(tuning.riftblade.recallPoise * 0.5),
                  attackerX: curState.originX,
                  attackerZ: curState.originZ,
                  isRupture: false,
                  forceCrit: false,
                  canExecute: false,
                  bypassShield: false,
                  applyTether: false,
                  pullTowardHero: false,
                  eBatch,
                  eIdx,
                });
              }
            });

            if (rupturedThisTick > 0) {
              events.feedback.emit({
                _tag: 'RiftRupture',
                x: lastRuptureX,
                z: lastRuptureZ,
                count: rupturedThisTick,
              });
            }

            if (arrived) {
              const stowRes = state.transition(i, { from: 'Recalling', to: 'Stowed' });
              if (stowRes.ok) {
                blade[i] = { spinAngle: 0, tetheredCount: 0, hitEntityIds: [] };
                transform[i] = {
                  position: { x: heroX, y: heroY + 1.0, z: heroZ },
                  rotation: quatFromAxisAngle({ x: 0, y: 1, z: 0 }, heroYaw),
                  scale: curTf.scale,
                };
              }
            } else {
              const nextSpin = (curBlade.spinAngle + 24 * dt) % (Math.PI * 2);
              blade[i] = {
                spinAngle: nextSpin,
                tetheredCount: countActiveTethers(),
                hitEntityIds: hitIds,
              };
              transform[i] = {
                position: { x: endX, y: 1.0, z: endZ },
                rotation: quatFromAxisAngle({ x: 0, y: 1, z: 0 }, nextSpin),
                scale: curTf.scale,
              };
            }
          }
        }
      }

      // Detonate matured Twin Echo anchors.
      queries.echoes.eachById((echoBatch, idx) => {
        const echoEntity = echoBatch.entities[idx]!;
        const echo = echoBatch.echo[idx]!;
        if (!Clock.reached(time, echo.detonateAt)) return;
        const echoTf = echoBatch.transform[idx]!;

        let echoHits = 0;
        queries.enemies.eachById((eBatch, eIdx) => {
          if (eBatch.state.get(eIdx)._tag === 'Dead') return;
          const eTf = eBatch.transform[eIdx]!;
          const eCol = eBatch.collider[eIdx]!;
          const dx = eTf.position.x - echoTf.position.x;
          const dz = eTf.position.z - echoTf.position.z;
          const r = echo.radius + eCol.radius;
          if (dx * dx + dz * dz > r * r) return;

          echoHits += 1;
          applyBladeEnemyDamage({
            baseDamage: echo.damage,
            basePoise: echo.poiseDamage,
            attackerX: echoTf.position.x,
            attackerZ: echoTf.position.z,
            isRupture: false,
            forceCrit: false,
            canExecute: true,
            bypassShield: true,
            applyTether: false,
            pullTowardHero: false,
            eBatch,
            eIdx,
          });
        });

        events.feedback.emit({
          _tag: 'RiftRupture',
          x: echoTf.position.x,
          z: echoTf.position.z,
          count: Math.max(1, echoHits),
        });
        events.sfx.emit({
          cue: 'rift_rupture',
          position: { x: echoTf.position.x, y: 0.5, z: echoTf.position.z },
        });
        commands.despawn(echoEntity);
      });

      // Flush any hero stat changes (Aether cost/gain, siphon_tether heal, throw cooldown, flask).
      if (heroModified.dirty) {
        for (const { count, hero, progression, health } of queries.heroes.each()) {
          if (count > 0) {
            const curH = hero[0]!;
            hero[0] = {
              ...curH,
              aether: heroModified.aether,
              throwCooldownUntil: heroModified.throwCd,
              chronoCritReady: heroModified.chronoCritReady,
            };
            const curHp = health[0]!;
            if (curHp.hp !== heroModified.hp) {
              health[0] = { hp: heroModified.hp, maxHp: curHp.maxHp };
            }
            const curP = progression[0]!;
            if (
              curP.flaskCharges !== heroModified.flaskCharges ||
              curP.flaskProgress !== heroModified.flaskProgress
            ) {
              progression[0] = {
                ...curP,
                flaskCharges: heroModified.flaskCharges,
                flaskProgress: heroModified.flaskProgress,
              };
            }
            break;
          }
        }
      }
    },
  );

  const { StepZoneAndBossDirector, StepEnemiesAndBoss } = createEnemySystems(Game, GameFlow);
  const { StepProgressionAndShrines } = createProgressionSystems(Game, GameFlow);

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
    StepRiftblade,
    StepZoneAndBossDirector,
    StepEnemiesAndBoss,
    StepProjectilesAndShards,
    StepProgressionAndShrines,
    Game.Schedule.applyDeferred(),
    Game.Schedule.applyStateTransitions(),
  );

  return {
    setup,
    update,
    InspectViewState,
  };
}
