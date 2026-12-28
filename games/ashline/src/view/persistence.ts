import { Snapshot } from 'brought/core';
import {
  CampaignState,
  DEFAULT_FRONTIER,
  SAVE_FINGERPRINT,
  findTownById,
  type GameRuntime,
  type TownId,
} from '../sim/index.ts';

export const SAVE_STORAGE_KEY = 'ashline.save.v1';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface SavedRunSummary {
  readonly townId: TownId;
  readonly townName: string;
  readonly legsCompleted: number;
  readonly scrap: number;
  readonly fuel: number;
  readonly hull: number;
  readonly maxHull: number;
  readonly frontierConnected: boolean;
}

function resolveStorage(override?: StorageLike): StorageLike | null {
  if (override) {
    return override;
  }
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function saveRunSnapshot(runtime: GameRuntime, storageOverride?: StorageLike): boolean {
  const storage = resolveStorage(storageOverride);
  if (!storage) {
    return false;
  }
  const saved = Snapshot.save(runtime);
  if (!saved.ok) {
    return false;
  }
  try {
    storage.setItem(SAVE_STORAGE_KEY, JSON.stringify(saved.value));
    return true;
  } catch {
    return false;
  }
}

export function peekSavedSnapshot(storageOverride?: StorageLike): SavedRunSummary | null {
  const storage = resolveStorage(storageOverride);
  if (!storage) {
    return null;
  }
  let rawText: string | null = null;
  try {
    rawText = storage.getItem(SAVE_STORAGE_KEY);
  } catch {
    return null;
  }
  if (!rawText) {
    return null;
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    return null;
  }

  const parsed = Snapshot.parse(parsedJson);
  if (!parsed.ok) {
    return null;
  }
  if (parsed.value.schema !== undefined && parsed.value.schema !== SAVE_FINGERPRINT) {
    return null;
  }

  const decodedCampaign = Snapshot.resource(parsed.value, CampaignState);
  if (!decodedCampaign.ok || decodedCampaign.value === undefined) {
    return null;
  }

  const c = decodedCampaign.value;
  const town = findTownById(DEFAULT_FRONTIER, c.currentTownId);
  return {
    townId: c.currentTownId,
    townName: town.name,
    legsCompleted: c.legsCompleted,
    scrap: c.scrap,
    fuel: c.fuel,
    hull: Math.round(c.hull),
    maxHull: Math.round(c.maxHull),
    frontierConnected: c.frontierConnected,
  };
}

export function restoreSavedSnapshot(
  runtime: GameRuntime,
  storageOverride?: StorageLike,
): boolean {
  const storage = resolveStorage(storageOverride);
  if (!storage) {
    return false;
  }
  let rawText: string | null = null;
  try {
    rawText = storage.getItem(SAVE_STORAGE_KEY);
  } catch {
    return false;
  }
  if (!rawText) {
    return false;
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    return false;
  }

  const parsed = Snapshot.parse(parsedJson);
  if (!parsed.ok) {
    return false;
  }

  const restored = Snapshot.restore(runtime, parsed.value);
  return restored.ok;
}

export function clearSavedSnapshot(storageOverride?: StorageLike): void {
  const storage = resolveStorage(storageOverride);
  if (!storage) {
    return;
  }
  try {
    storage.removeItem(SAVE_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors in restricted contexts
  }
}
