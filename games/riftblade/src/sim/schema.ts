import {
  Controls,
  Descriptor,
  Gamepad,
  InputCapture,
  Keyboard,
  Schema,
  createBroughtClock,
  createTransform3DFragment,
  type AudioService,
  z,
} from 'brought/core';

export const DEFAULT_TARGET_FPS = 60 as const;

export const Actions = Controls.actions({
  buttons: ['pulse'],
  vectors: ['move'],
});

export const keyBindings = {
  move: Keyboard.vector({
    up: ['ArrowUp', 'w'],
    down: ['ArrowDown', 's'],
    left: ['ArrowLeft', 'a'],
    right: ['ArrowRight', 'd'],
  }),
  pulse: [' '],
} as const;

export const padBindings = {
  move: Gamepad.vector({
    stick: 'left',
    up: ['dpadUp'],
    down: ['dpadDown'],
    left: ['dpadLeft'],
    right: ['dpadRight'],
  }),
  pulse: ['south'],
} as const;

export function makeControls(devices: {
  readonly keyboard: Keyboard.Actions<typeof keyBindings>;
  readonly gamepad: Gamepad.Actions<typeof padBindings>;
}) {
  return Actions.merge(devices);
}

export function createIdleControlsSnapshot() {
  return Actions.idle({
    keyboard: Keyboard.idle(keyBindings),
    gamepad: Gamepad.idle(padBindings),
  });
}

export const ControlsInput = Descriptor.Service<
  InputCapture.SourceOf<ReturnType<typeof makeControls>>
>()('Game/Controls');

export const Audio = Descriptor.Service<AudioService>()('Game/Audio');

export const Input = Descriptor.TransientResource<
  InputCapture.SnapshotOf<typeof ControlsInput>
>()('Game/Input');

export const TickCount = Descriptor.ConstructedResource(z.int().min(0))('Game/TickCount');
export const Offset = Descriptor.ConstructedResource(
  z.object({ x: z.number(), y: z.number() }),
)('Game/Offset');

export const SfxEvent = Descriptor.Event<{ readonly cue: string }>()('Game/SfxEvent');

export const transform3D = createTransform3DFragment('Game');

export const Actor = Descriptor.ConstructedComponent(
  z.object({ label: z.string() }),
)('Game/Actor');

export const Renderable3D = Descriptor.ConstructedComponent(
  z.object({ kind: z.enum(['beacon-3d']) }),
)('Game/Renderable3D');

export const Orbit3D = Descriptor.ConstructedComponent(
  z.object({
    radius: z.number().min(0),
    speed: z.number(),
    phase: z.number(),
  }),
)('Game/Orbit3D');

export const Root = Schema.defineRoot('Game');

export function createGameClock(targetFps: number = DEFAULT_TARGET_FPS) {
  return createBroughtClock(targetFps, 'Game/Time');
}

export type GameClock = ReturnType<typeof createGameClock>;

export function bindGame(clock: GameClock) {
  const coreFragment = Schema.fragment({
    components: {
      Actor,
      Renderable3D,
      Orbit3D,
    },
    resources: {
      Time: clock.Time,
      TickCount,
      Offset,
      Input,
    },
    events: {
      SfxEvent,
    },
  });
  return Schema.bind(transform3D, coreFragment, Root);
}

export type BoundGame = ReturnType<typeof bindGame>;
type SchemaOf = BoundGame['schema'];
export interface GameSchema extends SchemaOf {}
