import { Clock, Descriptor, Schema } from '@typeonce/ritmo';
import { z } from 'zod';

export const STEP = Clock.hz(60);

export const Time = Clock.resource('Game/Time', STEP);
export const TickCount = Descriptor.ConstructedResource(z.int().min(0))('Game/TickCount');

export const Actor = Descriptor.ConstructedComponent(
  z.object({ label: z.string() }),
)('Game/Actor');

export const Position2D = Descriptor.ConstructedComponent(
  z.object({ x: z.number(), y: z.number() }),
)('Game/Position2D');

export const Orbit2D = Descriptor.ConstructedComponent(
  z.object({
    centerX: z.number(),
    centerY: z.number(),
    radius: z.number().min(0),
    speed: z.number(),
    phase: z.number(),
  }),
)('Game/Orbit2D');

const Root = Schema.defineRoot('Game');

const schema = Schema.fragment({
  components: {
    Actor,
    Position2D,
    Orbit2D,
  },
  resources: {
    Time,
    TickCount,
  },
});

type SchemaOf = typeof schema;
export interface GameSchema extends SchemaOf {}

const named: GameSchema = schema;
export const Game = Schema.bind(named, Root);
