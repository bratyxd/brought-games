import { Controls, Gamepad, Keyboard } from 'brought/core';

export const Actions = Controls.actions({
  buttons: [
    'attack',
    'shield',
    'dash',
    'interact',
    'potion',
    'pause',
    'confirm',
    'restart',
    'mute',
    'reducedMotion',
    'forgeBlade',
    'forgeArmor',
    'forgeSatchel',
  ],
  vectors: ['move'],
});

export const keyBindings = {
  move: Keyboard.vector({
    up: ['ArrowUp', 'w'],
    down: ['ArrowDown', 's'],
    left: ['ArrowLeft', 'a'],
    right: ['ArrowRight', 'd'],
  }),
  attack: [' ', 'j'],
  shield: ['Shift', 'k'],
  dash: ['q', 'l'],
  interact: ['e'],
  potion: ['f', 'h'],
  pause: ['p', 'Escape'],
  confirm: ['Enter'],
  restart: ['r'],
  mute: ['m'],
  reducedMotion: ['v'],
  forgeBlade: ['1'],
  forgeArmor: ['2'],
  forgeSatchel: ['3'],
} as const;

export const padBindings = {
  move: Gamepad.vector({
    stick: 'left',
    up: ['dpadUp'],
    down: ['dpadDown'],
    left: ['dpadLeft'],
    right: ['dpadRight'],
  }),
  attack: ['south', 'rightTrigger'],
  shield: ['west', 'leftTrigger'],
  dash: ['east', 'rightBumper'],
  interact: ['north'],
  potion: ['leftBumper'],
  pause: ['start'],
  confirm: ['south'],
  restart: ['select'],
  mute: ['leftStick'],
  reducedMotion: ['rightStick'],
  forgeBlade: ['west'],
  forgeArmor: ['north'],
  forgeSatchel: ['east'],
} as const;

export const makeControls = (devices: {
  readonly keyboard: Keyboard.Actions<typeof keyBindings>;
  readonly gamepad: Gamepad.Actions<typeof padBindings>;
}) => Actions.merge(devices);

export const makeIdleControlsSnapshot = () =>
  Actions.idle({
    keyboard: Keyboard.idle(keyBindings),
    gamepad: Gamepad.idle(padBindings),
  });

export const makeScriptedControls = (
  keyboardTimeline: Keyboard.Timeline<typeof keyBindings> = [],
  gamepadTimeline: Gamepad.Timeline = [],
) =>
  makeControls({
    keyboard: Keyboard.scripted(keyBindings, keyboardTimeline),
    gamepad: Gamepad.scripted(padBindings, gamepadTimeline),
  });
