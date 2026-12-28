import { Debug, HostClock, NodeRegistry, Snapshot } from 'brought';
import type { PIXI3D } from 'brought/render';
import {
  AimInput,
  ArenaCollider,
  ControlsInput,
  Game,
  GameSfxEvent,
  HostIntent,
  SAVE_FINGERPRINT,
  createAnalyticArenaCollider,
  createInitialMachines,
  createInitialResources,
  createScriptedAim,
  createScriptedKeyboard,
  setup,
  update,
} from './sim/index.ts';
import type { PrismSceneKit } from './view/sceneSync.ts';

export const lintTarget = async () => {
  // Import render schedule dynamically inside lintTarget so simulation coverage stays strictly headless.
  const { Nodes3D, RenderClock, SceneKitService, renderSchedule } = await import(
    './view/sceneSync.ts'
  );

  const noopNodes = NodeRegistry.make<PIXI3D.Container3D>({
    attach: () => {},
    attachChild: () => {},
    detach: () => {},
  });

  const noopKit: PrismSceneKit = {
    geometries: {} as PrismSceneKit['geometries'],
    materials: {} as PrismSceneKit['materials'],
    dispose: () => {},
  };

  const made = Game.Runtime.make({
    services: Game.Runtime.services(
      Game.Runtime.service(ControlsInput, createScriptedKeyboard([])),
      Game.Runtime.service(AimInput, createScriptedAim([])),
      Game.Runtime.service(ArenaCollider, createAnalyticArenaCollider()),
      Game.Runtime.service(Nodes3D, noopNodes),
      Game.Runtime.service(RenderClock, { alpha: 0 }),
      Game.Runtime.service(SceneKitService, noopKit),
    ),
    resources: createInitialResources(),
    machines: createInitialMachines(),
    saves: Snapshot.migrations(SAVE_FINGERPRINT),
    debug: Debug.enable({ hostClock: HostClock.test() }),
  });

  if (!made.ok) {
    throw new Error('Failed to build Prism Orbit lintTarget runtime');
  }

  return {
    runtime: made.value,
    schedules: { setup, update },
    describe: { render: renderSchedule },
    hostEvents: [HostIntent],
    hostReads: [GameSfxEvent],
  };
};
