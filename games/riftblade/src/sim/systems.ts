import { Clock, Command, InputCapture, Ops, quatFromAxisAngle } from 'brought/core';
import {
  Actor,
  ControlsInput,
  Input,
  Offset,
  Orbit3D,
  Renderable3D,
  SfxEvent,
  TickCount,
  transform3D,
  type BoundGame,
  type GameClock,
} from './schema.ts';

export function createGameSystems(Game: BoundGame, clock: GameClock) {
  const CaptureInput = InputCapture.system(Game, {
    name: 'Game/CaptureInput',
    source: ControlsInput,
    resource: Input,
  });

  const AdvanceTime = Clock.system(Game, {
    name: 'Game/AdvanceTime',
    resource: clock.Time,
  });

  const IncrementTick = Game.System(
    'Game/IncrementTick',
    {
      resources: {
        ticks: Game.System.writeResource(TickCount),
      },
    },
    ({ resources }) => {
      resources.ticks.update((value) => value + 1);
    },
  );

  const ApplyControls = Game.System(
    'Game/ApplyControls',
    {
      resources: {
        time: Game.System.readResource(clock.Time),
        input: Game.System.readResource(Input),
        offset: Game.System.writeResource(Offset),
      },
      events: {
        sfx: Game.System.writeEvent(SfxEvent),
      },
    },
    ({ resources, events }) => {
      const snapshot = resources.input.get();
      const move = snapshot.vectors.move;
      const dt = resources.time.get().dt;
      if (move.x !== 0 || move.y !== 0) {
        const current = resources.offset.get();
        const speed = 160;
        resources.offset.set({
          x: current.x + move.x * speed * dt,
          y: current.y + move.y * speed * dt,
        });
      }
      if (snapshot.actions.pulse.pressed) {
        events.sfx.emit({ cue: 'pulse' });
      }
    },
  );

  const SpawnStarter = Game.System(
    'Game/SpawnStarter',
    {
      commands: Command.allow(Command.spawns(Actor, Renderable3D, transform3D.Transform, transform3D.PreviousTransform, Orbit3D)),
    },
    ({ commands }) => {
      const initial3D = {
        position: { x: 2.2, y: 0.6, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        scale: { x: 1, y: 1, z: 1 },
      };
      commands.spawn(
        Game.Command.spawn(
          [Actor, { label: 'beacon-3d' }],
          [Renderable3D, { kind: 'beacon-3d' }],
          [transform3D.Transform, initial3D],
          [transform3D.PreviousTransform, initial3D],
          [Orbit3D, { radius: 2.2, speed: 1.1, phase: 0 }],
        ),
      );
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
    },
    ({ queries }) => {
      for (const { count, prev, current } of queries.actors.each()) {
        for (let i = 0; i < count; i++) {
          prev[i] = current[i]!;
        }
      }
    },
  );

  const StepOrbit3D = Game.System(
    'Game/StepOrbit3D',
    {
      resources: {
        time: Game.System.readResource(clock.Time),
        offset: Game.System.readResource(Offset),
      },
      queries: {
        orbiters: Game.Query({
          selection: {
            transform: Game.Query.write(transform3D.Transform),
            orbit: Game.Query.read(Orbit3D),
          },
          with: [Actor],
        }),
      },
    },
    ({ resources, queries }) => {
      const elapsed = Clock.elapsed(resources.time.get());
      const offset = resources.offset.get();
      for (const { count, transform, orbit } of queries.orbiters.each()) {
        for (let i = 0; i < count; i++) {
          const cfg = orbit[i]!;
          const angle = cfg.phase + elapsed * cfg.speed;
          transform[i] = {
            position: {
              x: offset.x * 0.02 + Ops.cos(angle) * cfg.radius,
              y: 0.6 + Ops.sin(angle * 2) * 0.25,
              z: offset.y * 0.02 + Ops.sin(angle) * cfg.radius,
            },
            rotation: quatFromAxisAngle({ x: 0, y: 1, z: 0 }, angle),
            scale: { x: 1, y: 1, z: 1 },
          };
        }
      }
    },
  );

  const InspectViewState = Game.Inspector(
    'Game/InspectViewState',
    {
      resources: {
        time: Game.System.readResource(clock.Time),
        ticks: Game.System.readResource(TickCount),
        offset: Game.System.readResource(Offset),
      },
      queries: {
        actors3D: Game.Query({
          selection: {
            actor: Game.Query.read(Actor),
            transform: Game.Query.read(transform3D.Transform),
          },
        }),
      },
    },
    ({ resources, queries }) => {
      const actors3D: Array<{ readonly label: string; readonly x: number; readonly y: number; readonly z: number }> = [];
      for (const { count, actor, transform } of queries.actors3D.each()) {
        for (let i = 0; i < count; i++) {
          const pos = transform[i]!.position;
          actors3D.push({ label: actor[i]!.label, x: pos.x, y: pos.y, z: pos.z });
        }
      }
      return {
        ticks: resources.ticks.get(),
        elapsed: Clock.elapsed(resources.time.get()),
        offset: resources.offset.get(),
        actors3D,
      };
    },
  );

  const setup = Game.Schedule(SpawnStarter, Game.Schedule.applyDeferred());
  const update = Game.Schedule(CaptureInput, AdvanceTime, IncrementTick, ApplyControls, SnapshotPrevTransform3D, StepOrbit3D);

  return {
    setup,
    update,
    InspectViewState,
  };
}
