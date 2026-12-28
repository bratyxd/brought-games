import { Descriptor } from '@typeonce/ritmo';
import type { InputCapture, Keyboard } from '@typeonce/ritmo-browser';

export const KEY_BINDINGS = {
  primary: [' '],
  dieLeft: ['1', 'ArrowLeft'],
  dieRight: ['2', 'ArrowRight'],
  laneVault: ['a'],
  laneWard: ['s'],
  laneRaid: ['d'],
  bank: ['b', 'Enter'],
  coin: ['c'],
  pause: ['p', 'Escape'],
  restart: ['r'],
  mute: ['m'],
  reducedMotion: ['v'],
} as const;

export type KeyBindings = typeof KEY_BINDINGS;

export const KeyboardInput = Descriptor.Service<
  InputCapture.SourceOf<Keyboard.Actions<KeyBindings>>
>()('Game/KeyboardInput');

export const Input = Descriptor.TransientResource<
  InputCapture.SnapshotOf<typeof KeyboardInput>
>()('Game/Input');
