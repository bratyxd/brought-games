import { createBroughtRenderer3D } from 'brought/render3d';
import { describe, expect, it } from 'vitest';

describe('WebGPU-first 3D browser renderer smoke test', () => {
  it('initializes a hardware-accelerated 3D renderer backend and mounts a canvas', async () => {
    const container = document.createElement('div');
    container.style.width = '800px';
    container.style.height = '600px';
    document.body.appendChild(container);

    const renderer = await createBroughtRenderer3D({
      mount: container,
      resizeTo: container,
      enable3D: true,
    });

    try {
      expect(['webgpu', 'webgl']).toContain(renderer.backend);
      expect(renderer.app.renderer.name).toBe(renderer.backend);
      expect(container.querySelectorAll('canvas').length).toBeGreaterThan(0);
      renderer.renderFrame();
    } finally {
      renderer.dispose();
      container.remove();
    }
  });
});
