import { createBroughtAudioService, createProceduralSfx } from 'brought/audio';
import type { AudioService } from 'brought/core';

export interface GameAudioBundle {
  readonly service: AudioService;
  readonly procedural: ReturnType<typeof createProceduralSfx>;
  dispose(): void;
}

/**
 * View-only audio bundle backed by `@pixi/sound` with procedural Web Audio fallback
 * for starter SFX cues (`'pulse'`).
 */
export function createGameAudio(): GameAudioBundle {
  const base = createBroughtAudioService();
  const procedural = createProceduralSfx();

  const service: AudioService = {
    ...base,
    play(alias, options) {
      const handle = base.play(alias, options);
      if (handle === null && alias === 'pulse') {
        procedural.playPreset('coin');
      }
      return handle;
    },
  };

  return {
    service,
    procedural,
    dispose(): void {
      procedural.dispose();
      base.dispose();
    },
  };
}
