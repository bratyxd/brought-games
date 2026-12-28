import { Controls, Gamepad, Keyboard } from '@typeonce/ritmo-browser';

export const Actions = Controls.actions({
  vectors: ['move'],
  buttons: [
    'interact',
    'primary',
    'dismount',
    'rallyStoker',
    'rallyGunner',
    'rallyFixer',
    'pause',
    'confirm',
    'mute',
    'reducedMotion',
  ],
});

export const keyBindings = {
  move: Keyboard.vector({
    up: ['ArrowUp', 'w'],
    down: ['ArrowDown', 's'],
    left: ['ArrowLeft', 'a'],
    right: ['ArrowRight', 'd'],
  }),
  interact: ['e'],
  primary: [' '],
  dismount: ['q'],
  rallyStoker: ['1'],
  rallyGunner: ['2'],
  rallyFixer: ['3'],
  pause: ['p', 'Escape'],
  confirm: ['Enter'],
  mute: ['m'],
  reducedMotion: ['v'],
} as const;

export const padBindings = {
  move: Gamepad.vector({
    stick: 'left',
    up: ['dpadUp'],
    down: ['dpadDown'],
    left: ['dpadLeft'],
    right: ['dpadRight'],
  }),
  interact: ['north'],
  primary: ['south', 'rightTrigger'],
  dismount: ['east'],
  rallyStoker: ['leftBumper'],
  rallyGunner: ['rightBumper'],
  rallyFixer: ['west'],
  pause: ['start'],
  confirm: ['select'],
  mute: ['leftStick'],
  reducedMotion: ['rightStick'],
} as const;

export const makeControls = (devices: {
  readonly keyboard: Keyboard.Actions<typeof keyBindings>;
  readonly gamepad: Gamepad.Actions<typeof padBindings>;
}) => Actions.merge(devices);

export const makeIdleInput = () =>
  Actions.idle({
    keyboard: Keyboard.idle(keyBindings),
    gamepad: Gamepad.idle(padBindings),
  });

export type KeyboardTimeline = Parameters<typeof Keyboard.scripted<typeof keyBindings>>[1];
export type GamepadTimeline = Parameters<typeof Gamepad.scripted<typeof padBindings>>[1];

export const makeScriptedControls = (
  keyboardTimeline: KeyboardTimeline = [],
  gamepadTimeline: GamepadTimeline = [],
) =>
  makeControls({
    keyboard: Keyboard.scripted(keyBindings, keyboardTimeline),
    gamepad: Gamepad.scripted(padBindings, gamepadTimeline),
  });
