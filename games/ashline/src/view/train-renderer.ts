import { PIXI } from 'brought/render';
import {
  DEFAULT_TUNING,
  STATION_IDS,
  type CarIndex,
  type StationId,
  type ViewStateSnapshot,
} from '../sim/index.ts';
import type { AtlasFrameName } from './atlas-manifest.ts';

export interface TrainVisualRig {
  readonly trainContainer: PIXI.Container;
  readonly harpoonCableLayer: PIXI.Container;
  flashCar(carIndex: CarIndex): void;
  flareFurnace(): void;
  recoilCannon(): void;
  sync(view: ViewStateSnapshot, trainWorldY: number, dtSec: number): void;
  dispose(): void;
}

const STATION_LABELS: Readonly<Record<StationId, string>> = {
  coal_hopper: 'COAL',
  extinguisher_rack: 'EXT',
  wrench_bench: 'FIX',
  turret: 'GUN',
  harpoon: 'WINCH',
  furnace: 'BOILER',
  vent_valve: 'VENT',
  helm: 'HELM',
};

const STATION_ACCENTS: Readonly<Record<StationId, number>> = {
  coal_hopper: 0xf59e0b,
  extinguisher_rack: 0xef4444,
  wrench_bench: 0x2dd4bf,
  turret: 0x38bdf8,
  harpoon: 0x7dd3fc,
  furnace: 0xff6b2b,
  vent_valve: 0xe2e8f0,
  helm: 0xfacc15,
};

export function createTrainVisualRig(
  sheet: PIXI.Spritesheet,
  onStationClick: (station: StationId, isRightClick: boolean) => void,
): TrainVisualRig {
  const tex = (name: AtlasFrameName): PIXI.Texture => sheet.textures[name]!;

  const trainContainer = new PIXI.Container();
  const harpoonCableLayer = new PIXI.Container();
  harpoonCableLayer.eventMode = 'none';

  // Coupling gangways sit beneath car rims so transitions look bolted together
  const gangwayXs = [-242, -86, 70] as const;
  for (const gx of gangwayXs) {
    const gw = new PIXI.Sprite(tex('train_gangway'));
    gw.anchor.set(0.5, 0.5);
    gw.position.set(gx, 0);
    trainContainer.addChild(gw);
  }

  // Rear caboose bumper & front locomotive prow
  const bumper = new PIXI.Sprite(tex('train_bumper'));
  bumper.anchor.set(0.5, 0.5);
  bumper.position.set(-400, 0);
  trainContainer.addChild(bumper);

  const nose = new PIXI.Sprite(tex('train_nose'));
  nose.anchor.set(0.5, 0.5);
  nose.position.set(242, 0);
  trainContainer.addChild(nose);

  // 4 Cutaway Train Cars + per-car damage flash overlay + static car plate labels
  const carSprites: PIXI.Sprite[] = [];
  const carFlashes: PIXI.Graphics[] = [];
  const carFlashTimers = [0, 0, 0, 0];
  const carFrames: readonly AtlasFrameName[] = [
    'car_cargo',
    'car_weapons',
    'car_boiler',
    'car_cab',
  ];

  for (let idx = 0; idx < 4; idx++) {
    const car = DEFAULT_TUNING.trainLayout.cars[idx]!;
    const cx = (car.minX + car.maxX) * 0.5;
    const spr = new PIXI.Sprite(tex(carFrames[idx]!));
    spr.anchor.set(0.5, 0.5);
    spr.position.set(cx, 0);
    trainContainer.addChild(spr);
    carSprites.push(spr);

    const flash = new PIXI.Graphics()
      .roundRect(cx - 70, -38, 140, 76, 4)
      .fill({ color: 0xff3b30, alpha: 0.42 });
    flash.visible = false;
    trainContainer.addChild(flash);
    carFlashes.push(flash);

    const carTag = new PIXI.BitmapText({
      text: car.label,
      style: {
        fontFamily: 'monospace',
        fontSize: 10,
        fill: 0xcbd5e1,
      },
    });
    carTag.anchor.set(0.5, 0.5);
    carTag.position.set(cx, -50);
    trainContainer.addChild(carTag);
  }

  // Decorative salvage stack in Cargo Car lower-left corner
  const salvageStack = new PIXI.Sprite(tex('salvage_stack'));
  salvageStack.anchor.set(0.5, 0.5);
  salvageStack.position.set(-356, 14);
  salvageStack.scale.set(0.82);
  trainContainer.addChild(salvageStack);

  // Station interactive fixtures
  const stationRings = new Map<StationId, PIXI.Graphics>();
  let furnaceSprite!: PIXI.Sprite;
  let turretBarrel!: PIXI.Sprite;
  let harpoonClaw!: PIXI.Sprite;

  for (const stationId of STATION_IDS) {
    const cfg = DEFAULT_TUNING.trainLayout.stations[stationId];
    const node = new PIXI.Container();
    node.position.set(cfg.x, cfg.y);
    node.eventMode = 'static';
    node.cursor = 'pointer';
    node.hitArea = new PIXI.Circle(0, 0, cfg.radius * 0.88);
    node.on('pointertap', (e: PIXI.FederatedPointerEvent) => {
      if (e.button === 0) onStationClick(stationId, false);
    });
    node.on('rightclick', () => onStationClick(stationId, true));

    const ring = new PIXI.Graphics()
      .circle(0, 0, 17)
      .stroke({ width: 1.5, color: STATION_ACCENTS[stationId], alpha: 0.5 });
    node.addChild(ring);
    stationRings.set(stationId, ring);

    if (stationId === 'coal_hopper') {
      const s = new PIXI.Sprite(tex('station_coal_hopper'));
      s.anchor.set(0.5, 0.5);
      s.scale.set(0.86);
      node.addChild(s);
    } else if (stationId === 'extinguisher_rack') {
      const s = new PIXI.Sprite(tex('station_extinguisher_rack'));
      s.anchor.set(0.5, 0.5);
      s.scale.set(0.86);
      node.addChild(s);
    } else if (stationId === 'wrench_bench') {
      const s = new PIXI.Sprite(tex('station_wrench_bench'));
      s.anchor.set(0.5, 0.5);
      s.scale.set(0.86);
      node.addChild(s);
    } else if (stationId === 'turret') {
      const base = new PIXI.Sprite(tex('station_turret_base'));
      base.anchor.set(0.5, 0.5);
      base.scale.set(0.88);
      node.addChild(base);

      turretBarrel = new PIXI.Sprite(tex('station_turret_barrel'));
      turretBarrel.anchor.set(0.32, 0.5);
      turretBarrel.scale.set(0.88);
      node.addChild(turretBarrel);
    } else if (stationId === 'harpoon') {
      const base = new PIXI.Sprite(tex('station_harpoon_base'));
      base.anchor.set(0.5, 0.5);
      base.scale.set(0.86);
      node.addChild(base);

      harpoonClaw = new PIXI.Sprite(tex('station_harpoon_claw'));
      harpoonClaw.anchor.set(0.38, 0.5);
      harpoonClaw.scale.set(0.84);
      node.addChild(harpoonClaw);
    } else if (stationId === 'furnace') {
      furnaceSprite = new PIXI.Sprite(tex('station_furnace_idle'));
      furnaceSprite.anchor.set(0.5, 0.5);
      furnaceSprite.scale.set(0.88);
      node.addChild(furnaceSprite);
    } else if (stationId === 'vent_valve') {
      const s = new PIXI.Sprite(tex('station_vent'));
      s.anchor.set(0.5, 0.5);
      s.scale.set(0.86);
      node.addChild(s);
    } else if (stationId === 'helm') {
      const s = new PIXI.Sprite(tex('station_helm'));
      s.anchor.set(0.5, 0.5);
      s.scale.set(0.88);
      node.addChild(s);
    }

    const labelOffsetY = cfg.y < 0 ? -24 : cfg.y > 0 ? 24 : -24;
    const labelStr = STATION_LABELS[stationId];
    const pillW = labelStr.length * 6 + 6;
    const pill = new PIXI.Graphics()
      .roundRect(-pillW * 0.5, labelOffsetY - 6, pillW, 12, 3)
      .fill({ color: 0x12100f, alpha: 0.85 });
    const lbl = new PIXI.BitmapText({
      text: labelStr,
      style: {
        fontFamily: 'monospace',
        fontSize: 8,
        fill: 0xf5e6b8,
      },
    });
    lbl.anchor.set(0.5, 0.5);
    lbl.position.set(0, labelOffsetY);
    node.addChild(pill, lbl);

    trainContainer.addChild(node);
  }

  // Harpoon live steel tether cable + tethered claw sprite
  const cableGfx = new PIXI.Graphics();
  const extendedClaw = new PIXI.Sprite(tex('station_harpoon_claw'));
  extendedClaw.anchor.set(0.5, 0.5);
  extendedClaw.scale.set(0.85);
  extendedClaw.visible = false;
  harpoonCableLayer.addChild(cableGfx, extendedClaw);

  let furnaceFlareTimer = 0;
  let cannonRecoilTimer = 0;

  return {
    trainContainer,
    harpoonCableLayer,

    flashCar(carIndex: CarIndex): void {
      carFlashTimers[carIndex] = DEFAULT_TUNING.juice.hitFlashSec;
    },

    flareFurnace(): void {
      furnaceFlareTimer = 0.22;
    },

    recoilCannon(): void {
      cannonRecoilTimer = 0.14;
    },

    sync(view: ViewStateSnapshot, trainWorldY: number, dtSec: number): void {
      const trainCenterX = DEFAULT_TUNING.world.trainCenterX;
      trainContainer.position.set(trainCenterX, trainWorldY);

      // Car damage flash fade
      for (let i = 0; i < 4; i++) {
        if (carFlashTimers[i]! > 0) {
          carFlashTimers[i] = Math.max(0, carFlashTimers[i]! - dtSec);
          carFlashes[i]!.visible = carFlashTimers[i]! > 0;
          carFlashes[i]!.alpha = carFlashTimers[i]! / DEFAULT_TUNING.juice.hitFlashSec;
        } else {
          carFlashes[i]!.visible = false;
        }
      }

      // Furnace visual state & coal feed flare
      const heat = view.train.boilerHeat;
      const desiredFurnaceTex: AtlasFrameName =
        heat >= DEFAULT_TUNING.boiler.overheatThreshold
          ? 'station_furnace_crit'
          : heat >= 56
            ? 'station_furnace_hot'
            : 'station_furnace_idle';
      if (furnaceSprite.texture !== tex(desiredFurnaceTex)) {
        furnaceSprite.texture = tex(desiredFurnaceTex);
      }
      if (furnaceFlareTimer > 0) {
        furnaceFlareTimer = Math.max(0, furnaceFlareTimer - dtSec);
        const s = 0.88 * (1 + 0.1 * (furnaceFlareTimer / 0.22));
        furnaceSprite.scale.set(s);
      } else {
        furnaceSprite.scale.set(0.88);
      }

      // Turret barrel rotation + crisp recoil kickback
      turretBarrel.rotation = view.train.turretAimAngle;
      if (cannonRecoilTimer > 0) {
        cannonRecoilTimer = Math.max(0, cannonRecoilTimer - dtSec);
        const kick = 4.5 * (cannonRecoilTimer / 0.14);
        turretBarrel.position.set(
          -Math.cos(view.train.turretAimAngle) * kick,
          -Math.sin(view.train.turretAimAngle) * kick,
        );
      } else {
        turretBarrel.position.set(0, 0);
      }

      // Harpoon claw & live steel cable
      harpoonClaw.rotation = view.train.harpoonAimAngle;
      cableGfx.clear();
      if (view.train.harpoonState.active && view.flow === 'Running') {
        harpoonClaw.visible = false;
        const stCfg = DEFAULT_TUNING.trainLayout.stations.harpoon;
        const ox = trainCenterX + stCfg.x;
        const oy = trainWorldY + stCfg.y;
        const tx = view.train.harpoonState.targetX;
        const ty = view.train.harpoonState.targetY;
        cableGfx
          .moveTo(ox, oy)
          .lineTo(tx, ty)
          .stroke({ width: 3, color: 0x1e293b, alpha: 0.9 })
          .moveTo(ox, oy)
          .lineTo(tx, ty)
          .stroke({ width: 1.5, color: 0x7dd3fc, alpha: 0.95 });
        extendedClaw.visible = true;
        extendedClaw.position.set(tx, ty);
        extendedClaw.rotation = Math.atan2(ty - oy, tx - ox);
      } else {
        harpoonClaw.visible = true;
        extendedClaw.visible = false;
      }

      // Highlight occupied stations gently
      for (const stationId of STATION_IDS) {
        const ring = stationRings.get(stationId)!;
        const occupied = view.occupancy[stationId] !== null;
        ring.alpha = occupied ? 1.0 : 0.42;
      }
    },

    dispose(): void {
      trainContainer.destroy({ children: true });
      harpoonCableLayer.destroy({ children: true });
    },
  };
}
