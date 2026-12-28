import type { InputCapture } from 'brought';
import { Keyboard } from '@typeonce/ritmo-browser';

export const prismKeyBindings = {
  move: Keyboard.vector({
    up: ['w', 'ArrowUp'],
    down: ['s', 'ArrowDown'],
    left: ['a', 'ArrowLeft'],
    right: ['d', 'ArrowRight'],
  }),
  pulse: [' '],
  pause: ['p', 'Escape'],
  restart: ['r'],
} as const;

export type PrismKeyBindings = typeof prismKeyBindings;
export type PrismKeyboardDevice = Keyboard.Actions<PrismKeyBindings>;
export type PrismKeyboardTimeline = Parameters<typeof Keyboard.scripted<PrismKeyBindings>>[1];

export type PrismAimSnapshot =
  | { readonly active: false }
  | { readonly active: true; readonly x: number; readonly z: number };

export interface PrismAimTimelineEntry {
  readonly frame: number;
  readonly aim: PrismAimSnapshot;
}

export type PrismAimTimeline = readonly PrismAimTimelineEntry[];

export function createIdleKeyboardSnapshot() {
  return Keyboard.idle(prismKeyBindings);
}

export function createScriptedKeyboard(
  timeline: PrismKeyboardTimeline = [],
): PrismKeyboardDevice {
  return Keyboard.scripted(prismKeyBindings, timeline);
}

export function createIdleAimSnapshot(): PrismAimSnapshot {
  return { active: false };
}

export function createScriptedAim(
  timeline: PrismAimTimeline = [],
  initial: PrismAimSnapshot = createIdleAimSnapshot(),
): InputCapture.Source<PrismAimSnapshot> {
  let frame = 0;
  let current = initial;
  return {
    snapshot(): PrismAimSnapshot {
      for (let i = 0; i < timeline.length; i++) {
        const entry = timeline[i]!;
        if (entry.frame === frame) {
          current = entry.aim;
        }
      }
      frame += 1;
      return current;
    },
  };
}
