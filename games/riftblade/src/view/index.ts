import type { BroughtGameConfig } from 'brought/core';
import {
  PIXI,
} from 'brought/render';
import {
  PIXI3D,
  Pixi3DNodeRegistry,
  createBroughtRenderer3D,
} from 'brought/render3d';

export { createRenderSchedule, RenderClock, Nodes3D } from './render.ts';

export async function createGameView(
  container: HTMLElement,
  config: BroughtGameConfig,
) {
  const renderer = await createBroughtRenderer3D({
    ...config.renderer,
    mount: container,
    resizeTo: container,
    enable3D: true,
  });

  if (renderer.view3d && renderer.world3d) {
    renderer.view3d.camera.position.set(0, 3.2, 6.5);
    renderer.view3d.camera.lookAt({ x: 0, y: 0.5, z: 0 });

    const sun = new PIXI3D.DirectionalLight({ color: 0xffffff, intensity: 3.0 });
    sun.position.set(4, 6, 4);
    sun.lookAt({ x: 0, y: 0, z: 0 });
    renderer.world3d.addChild(sun);

    const ambient = new PIXI3D.AmbientLight({ color: 0x6b8cff, intensity: 0.7 });
    renderer.world3d.addChild(ambient);
  }

  const renderClock = { alpha: 0 };
  if (!renderer.world3d) {
    throw new Error('Expected 3D world container when enable3D is true');
  }
  const nodes3D = Pixi3DNodeRegistry.make(renderer.world3d);

  const hudLabel = new PIXI.BitmapText({
    text: "Riftblade",
    style: {
      fontFamily: 'monospace',
      fontSize: 16,
      fill: 0xe2e8f0,
    },
  });
  hudLabel.position.set(16, 14);
  renderer.hudLayer.addChild(hudLabel);

  return {
    backend: renderer.backend,
    renderClock,
    nodes3D,
    prepareFrame(alpha: number): void {
      renderClock.alpha = alpha;
      
    },
    present(ticks: number): void {
      hudLabel.text = `Riftblade | ${renderer.backend.toUpperCase()} | tick ${ticks}`;
      renderer.renderFrame();
    },
    dispose(): void {
      nodes3D.clear();
      renderer.dispose();
    },
  };
}
