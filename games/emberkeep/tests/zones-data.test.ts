import { Box2 } from 'brought/core';
import { describe, expect, it } from 'vitest';
import tuningJson from '../src/data/tuning.json' with { type: 'json' };
import zonesJson from '../src/data/zones.json' with { type: 'json' };
import { tuningSchema, zonesSchema } from '../src/data/schemas.ts';
import {
  ALL_ZONE_IDS,
  DEFAULT_TUNING,
  getTileAtPixel,
  getZoneDef,
  getZoneWalls,
  isTileSolid,
} from '../src/sim/zones.ts';

describe('Emberkeep data schemas, tuning, and 4-zone medieval maps', () => {
  it('validates tuning.json against tuningSchema with sensible progression bounds', () => {
    const parsed = tuningSchema.parse(tuningJson);
    expect(parsed.tileSize).toBe(16);
    expect(parsed.zoneCols).toBe(30);
    expect(parsed.zoneRows).toBe(20);
    expect(parsed.progression.xpThresholds.length).toBe(6);
    expect(parsed.progression.bladeCosts.length).toBe(3);
    expect(parsed.progression.armorCosts.length).toBe(3);
    expect(parsed.progression.satchelCosts.length).toBe(2);
    expect(parsed.enemies.warden.maxHp).toBeGreaterThan(parsed.enemies.sentinel.maxHp);
  });

  it('validates zones.json with all 4 interconnected zones at 30x20 tiles', () => {
    const parsed = zonesSchema.parse(zonesJson);
    expect(parsed.zones.map((z) => z.id)).toEqual(['village', 'woods', 'crypt', 'sanctum']);
    for (const zone of parsed.zones) {
      expect(zone.grid.length).toBe(DEFAULT_TUNING.zoneRows);
      for (const row of zone.grid) {
        expect(row.length).toBe(DEFAULT_TUNING.zoneCols);
      }
    }
  });

  it('places every spawn, entry, chest, interactable, and enemy on walkable tiles clear of walls', () => {
    const unlockedFlags = { cryptGateUnlocked: true, bossDefeated: true };
    const defaultFlags = { cryptGateUnlocked: false, bossDefeated: false };

    for (const zoneId of ALL_ZONE_IDS) {
      const zone = getZoneDef(zoneId);
      const lockedWalls = getZoneWalls(zoneId, defaultFlags);

      // Default spawn must be clear of locked walls
      const spawnTile = getTileAtPixel(zoneId, zone.playerSpawn.x, zone.playerSpawn.y);
      expect(spawnTile, `${zoneId} default spawn tile`).not.toBeNull();
      expect(isTileSolid(spawnTile!, defaultFlags), `${zoneId} default spawn walkable`).toBe(false);
      for (const wall of lockedWalls) {
        expect(
          Box2.overlapsCircle(wall, zone.playerSpawn, DEFAULT_TUNING.player.radius),
          `${zoneId} playerSpawn overlaps wall`,
        ).toBe(false);
      }

      // Named entries
      for (const [entryName, pt] of Object.entries(zone.entries)) {
        const tile = getTileAtPixel(zoneId, pt.x, pt.y);
        expect(tile, `${zoneId}.${entryName} tile`).not.toBeNull();
        expect(isTileSolid(tile!, defaultFlags), `${zoneId}.${entryName} walkable`).toBe(false);
        for (const wall of lockedWalls) {
          expect(
            Box2.overlapsCircle(wall, pt, DEFAULT_TUNING.player.radius),
            `${zoneId}.${entryName} overlaps wall`,
          ).toBe(false);
        }
      }

      // Interactables
      for (const item of zone.interactables) {
        const tile = getTileAtPixel(zoneId, item.x, item.y);
        expect(tile, `${zoneId} interactable ${item.id} tile`).not.toBeNull();
        expect(isTileSolid(tile!, defaultFlags), `${zoneId} interactable ${item.id} walkable`).toBe(
          false,
        );
      }

      // Chests
      for (const chest of zone.chests) {
        const tile = getTileAtPixel(zoneId, chest.x, chest.y);
        expect(tile, `${zoneId} chest ${chest.id} tile`).not.toBeNull();
        expect(isTileSolid(tile!, defaultFlags), `${zoneId} chest ${chest.id} walkable`).toBe(
          false,
        );
      }

      // Enemy spawns
      for (const spawn of zone.enemySpawns) {
        const tile = getTileAtPixel(zoneId, spawn.x, spawn.y);
        expect(tile, `${zoneId} enemy ${spawn.spawnId} tile`).not.toBeNull();
        expect(isTileSolid(tile!, unlockedFlags), `${zoneId} enemy ${spawn.spawnId} walkable`).toBe(
          false,
        );
        const radius = DEFAULT_TUNING.enemies[spawn.kind].radius;
        for (const wall of lockedWalls) {
          expect(
            Box2.overlapsCircle(wall, spawn, radius),
            `${zoneId} enemy ${spawn.spawnId} overlaps wall`,
          ).toBe(false);
        }
      }
    }
  });

  it('connects portals reciprocally with valid target entries and expected world loot', () => {
    for (const zoneId of ALL_ZONE_IDS) {
      const zone = getZoneDef(zoneId);
      for (const portal of zone.portals) {
        const target = getZoneDef(portal.targetZone);
        expect(
          target.entries[portal.targetEntry],
          `portal ${portal.id} -> ${portal.targetZone}.${portal.targetEntry}`,
        ).toBeDefined();

        // Reciprocal link back exists
        const hasBack = target.portals.some((p) => p.targetZone === zoneId);
        expect(hasBack, `reciprocal portal from ${portal.targetZone} to ${zoneId}`).toBe(true);
      }
    }

    // Check Crypt Gate locks/unlocks dynamically in wall colliders
    const villageLocked = getZoneWalls('village', { cryptGateUnlocked: false, bossDefeated: false });
    const villageUnlocked = getZoneWalls('village', { cryptGateUnlocked: true, bossDefeated: false });
    const gatePoint = { x: 240, y: 8 };
    expect(villageLocked.some((w) => Box2.overlapsCircle(w, gatePoint, 4))).toBe(true);
    expect(villageUnlocked.some((w) => Box2.overlapsCircle(w, gatePoint, 4))).toBe(false);

    // Check Sanctum Portcullis seals while boss alive and opens when defeated
    const sanctumSealed = getZoneWalls('sanctum', { cryptGateUnlocked: true, bossDefeated: false });
    const sanctumOpen = getZoneWalls('sanctum', { cryptGateUnlocked: true, bossDefeated: true });
    const portcullisPoint = { x: 240, y: 312 };
    expect(sanctumSealed.some((w) => Box2.overlapsCircle(w, portcullisPoint, 4))).toBe(true);
    expect(sanctumOpen.some((w) => Box2.overlapsCircle(w, portcullisPoint, 4))).toBe(false);

    // Confirm Crypt Key chest exists in Ashen Woods and Dark Warden exists in Sanctum
    const keyChests = getZoneDef('woods').chests.filter((c) => c.grantsCryptKey === true);
    expect(keyChests.length).toBe(1);
    expect(getZoneDef('sanctum').enemySpawns.map((e) => e.kind)).toEqual(['warden']);
  });
});
