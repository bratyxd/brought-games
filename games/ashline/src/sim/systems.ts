import { Clock, Command, Ops } from '@typeonce/ritmo';
import {
  Actor,
  Game,
  Orbit2D,
  Position2D,
  TickCount,
  Time,
} from './schema.ts';

export const AdvanceTime = Clock.system(Game, {
  name: 'Game/AdvanceTime',
  resource: Time,
});

export const IncrementTick = Game.System(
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

export const SpawnStarter = Game.System(
  'Game/SpawnStarter',
  {
    commands: Command.allow(Command.spawns(Actor, Position2D, Orbit2D)),
  },
  ({ commands }) => {
    commands.spawn(
      Game.Command.spawn(
        [Actor, { label: 'beacon-2d' }],
        [Position2D, { x: 140, y: 0 }],
        [Orbit2D, { centerX: 0, centerY: 0, radius: 140, speed: 1.5, phase: 0 }],
      ),
    );
  },
);

export const StepOrbit2D = Game.System(
  'Game/StepOrbit2D',
  {
    resources: {
      time: Game.System.readResource(Time),
    },
    queries: {
      orbiters: Game.Query({
        selection: {
          position: Game.Query.write(Position2D),
          orbit: Game.Query.read(Orbit2D),
        },
        with: [Actor],
      }),
    },
  },
  ({ resources, queries }) => {
    const elapsed = Clock.elapsed(resources.time.get());
    for (const { count, position, orbit } of queries.orbiters.each()) {
      for (let i = 0; i < count; i++) {
        const cfg = orbit[i]!;
        const angle = cfg.phase + elapsed * cfg.speed;
        position[i] = {
          x: cfg.centerX + Ops.cos(angle) * cfg.radius,
          y: cfg.centerY + Ops.sin(angle) * cfg.radius,
        };
      }
    }
  },
);

export const InspectViewState = Game.Inspector(
  'Game/InspectViewState',
  {
    resources: {
      time: Game.System.readResource(Time),
      ticks: Game.System.readResource(TickCount),
    },
    queries: {
      actors2D: Game.Query({
        selection: {
          actor: Game.Query.read(Actor),
          position: Game.Query.read(Position2D),
        },
      }),
    },
  },
  ({ resources, queries }) => {
    const actors2D: Array<{ readonly label: string; readonly x: number; readonly y: number }> = [];
    for (const { count, actor, position } of queries.actors2D.each()) {
      for (let i = 0; i < count; i++) {
        const pos = position[i]!;
        actors2D.push({ label: actor[i]!.label, x: pos.x, y: pos.y });
      }
    }
    return {
      ticks: resources.ticks.get(),
      elapsed: Clock.elapsed(resources.time.get()),
      actors2D,
    };
  },
);

export const setup = Game.Schedule(SpawnStarter, Game.Schedule.applyDeferred());
export const update = Game.Schedule(AdvanceTime, IncrementTick, StepOrbit2D);
