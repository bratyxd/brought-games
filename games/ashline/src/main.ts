import { defineGameConfig, type BroughtGameConfig } from 'brought';
import gameConfigJson from '../brought.config.json';
import { mountAshlineGame } from './view/index.ts';

async function bootstrap(): Promise<void> {
  const container = document.getElementById('app');
  if (!container) {
    throw new Error('Missing #app root element');
  }

  const config = defineGameConfig(gameConfigJson as unknown as BroughtGameConfig);
  const handle = await mountAshlineGame(container, config);

  window.addEventListener('beforeunload', () => {
    handle.dispose();
  });
}

void bootstrap();
