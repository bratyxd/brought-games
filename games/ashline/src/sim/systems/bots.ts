import { Clock, Command, Ops } from 'brought/core';
import type { LaneIndex, StationId } from '../../data/schemas.ts';
import {
  clamp,
  clearEntityFromOccupancy,
  dist,
  distSq,
  getStationWorldPos,
  getTrainLocalToWorld,
  makeDuration,
  setStationOwner,
  stepTowardTrainPoint,
} from '../helpers.ts';
import {
  BotOrder,
  CampaignState,
  CrewCarry,
  CrewIdentity,
  CrewLocalPos,
  CrewState,
  CrewTag,
  CrewVisual,
  CrewVitals,
  CrisisData,
  CrisisTag,
  FeedbackEvent,
  Game,
  LegEntities,
  ProjectileData,
  ProjectileRenderable,
  ProjectileTag,
  RaiderData,
  RaiderTag,
  StationOccupancy,
  Time,
  TrackEntityData,
  TrackEntityTag,
  TrainState,
  Transform2D,
  Tuning,
} from '../schema.ts';
import {
  transitionCrewToIdle,
  transitionCrewToMoving,
  transitionCrewToOperating,
  transitionCrewToWorking,
} from './crew.ts';
import { applyVentBoilerTick, feedCoalToBoiler, trySwitchTrainLane } from './train.ts';
import {
  findBestHarpoonTarget,
  findBestTurretTarget,
  tryFireTurret,
  tryLaunchHarpoon,
  type SalvageTargetSnapshot,
  type WeaponTargetSnapshot,
} from './weapons.ts';

interface CrewMemberSnap {
  readonly id: number;
  readonly isPlayer: boolean;
  readonly x: number;
  readonly y: number;
  readonly downed: boolean;
}

interface CrisisSnap {
  readonly id: number;
  readonly kind: 'fire' | 'breach';
  readonly carIndex: number;
  readonly x: number;
  readonly y: number;
}

interface HazardLaneSnap {
  readonly lane: LaneIndex;
  readonly worldX: number;
}

export const StepBotAI = Game.System(
  'Ashline/StepBotAI',
  {
    resources: {
      time: Game.System.readResource(Time),
      tuning: Game.System.readResource(Tuning),
      campaign: Game.System.writeResource(CampaignState),
      train: Game.System.writeResource(TrainState),
      occupancy: Game.System.writeResource(StationOccupancy),
    },
    events: {
      feedback: Game.System.writeEvent(FeedbackEvent),
    },
    queries: {
      crew: Game.Query({
        selection: {
          identity: Game.Query.read(CrewIdentity),
          localPos: Game.Query.write(CrewLocalPos),
          vitals: Game.Query.write(CrewVitals),
          carry: Game.Query.write(CrewCarry),
          state: Game.Query.write(CrewState),
          order: Game.Query.write(BotOrder),
          visual: Game.Query.write(CrewVisual),
        },
        with: [CrewTag],
      }),
      crises: Game.Query({
        selection: {
          data: Game.Query.write(CrisisData),
        },
        with: [CrisisTag],
      }),
      raiders: Game.Query({
        selection: {
          data: Game.Query.read(RaiderData),
          transform: Game.Query.read(Transform2D.Transform),
        },
        with: [RaiderTag],
      }),
      trackEntities: Game.Query({
        selection: {
          data: Game.Query.write(TrackEntityData),
          transform: Game.Query.read(Transform2D.Transform),
        },
        with: [TrackEntityTag],
      }),
    },
    commands: Command.allow(
      Command.despawns(CrisisTag),
      Command.spawns(
        ProjectileTag,
        ProjectileData,
        Transform2D.Transform,
        Transform2D.PreviousTransform,
        ProjectileRenderable,
      ),
    ),
  },
  ({ resources, events, queries, commands }) => {
    const time = resources.time.get();
    const dt = time.dt;
    if (dt <= 0) {
      return;
    }

    const tuning = resources.tuning.get();
    let campaign = resources.campaign.get();
    let train = resources.train.get();
    let occupancy = resources.occupancy.get();

    // 1. Gather plain snapshots for deterministic decision making
    let playerId = -1;
    const downedList: CrewMemberSnap[] = [];
    for (const { count, entities, identity, localPos, state } of queries.crew.each()) {
      for (let i = 0; i < count; i++) {
        const id = entities[i]!;
        const ident = identity[i]!;
        const pos = localPos[i]!;
        const downed = state[i]!._tag === 'Downed';
        if (ident.isPlayer) {
          playerId = id;
        }
        if (downed) {
          downedList.push({ id, isPlayer: ident.isPlayer, x: pos.x, y: pos.y, downed: true });
        }
      }
    }

    const crises: CrisisSnap[] = [];
    let boilerCarHasBreach = false;
    let weaponsCarHasBreach = false;
    for (const { count, entities, data } of queries.crises.each()) {
      for (let i = 0; i < count; i++) {
        const c = data[i]!;
        crises.push({ id: entities[i]!, kind: c.kind, carIndex: c.carIndex, x: c.localX, y: c.localY });
        if (c.kind === 'breach') {
          if (c.carIndex === 2) boilerCarHasBreach = true;
          if (c.carIndex === 1) weaponsCarHasBreach = true;
        }
      }
    }

    const turretTargets: WeaponTargetSnapshot[] = [];
    for (const { count, entities, transform } of queries.raiders.each()) {
      for (let i = 0; i < count; i++) {
        const tr = transform[i]!;
        turretTargets.push({ id: entities[i]!, worldX: tr.x, worldY: tr.y, kind: 'raider' });
      }
    }

    const salvageTargets: SalvageTargetSnapshot[] = [];
    const hazardLanes: HazardLaneSnap[] = [];
    for (const { count, entities, data, transform } of queries.trackEntities.each()) {
      for (let i = 0; i < count; i++) {
        const te = data[i]!;
        const tr = transform[i]!;
        if (te.kind === 'rockfall') {
          turretTargets.push({ id: entities[i]!, worldX: tr.x, worldY: tr.y, kind: 'rockfall' });
          hazardLanes.push({ lane: te.lane, worldX: tr.x });
        } else if (te.kind === 'broken_rail') {
          hazardLanes.push({ lane: te.lane, worldX: tr.x });
        } else if (
          (te.kind === 'salvage_crate' || te.kind === 'derelict_wreck') &&
          !te.harpooned
        ) {
          salvageTargets.push({
            id: entities[i]!,
            worldX: tr.x,
            worldY: tr.y,
            scrapValue: te.scrapValue,
            fuelValue: te.fuelValue,
          });
        }
      }
    }

    const reviveProgressAdds = new Map<number, number>();
    const crisisProgressAdds = new Map<number, { readonly rate: number; readonly isFire: boolean }>();
    const harpoonedIds = new Set<number>();
    const botSpeed = tuning.crew.botSpeed;
    const stepMax = botSpeed * dt;

    // 2. Evaluate each AI bot in deterministic ascending entity-id order
    queries.crew.eachById((batch, i) => {
      const ident = batch.identity[i]!;
      if (ident.isPlayer) return;

      const botId = batch.entities[i]!;
      const st = batch.state[i]!;
      if (st._tag === 'Downed') return;

      const pos = batch.localPos[i]!;
      let held = batch.carry[i]!.item;
      let order = batch.order[i]!;
      const vis = batch.visual[i]!;

      // Immediate yield if player took over this bot's station
      if (st._tag === 'Operating' && occupancy[st.station] !== botId) {
        transitionCrewToIdle(batch.state, i);
      }

      // Clear expired order
      if (order.kind !== 'none' && Clock.reached(time, order.expireAt)) {
        order = { kind: 'none' };
        batch.order[i] = order;
      }

      const releaseStationIfAny = () => {
        if (batch.state[i]!._tag === 'Operating') {
          transitionCrewToIdle(batch.state, i);
        }
        occupancy = clearEntityFromOccupancy(occupancy, botId);
      };

      const walkTo = (tx: number, ty: number): boolean => {
        if (batch.state[i]!._tag === 'Operating') {
          releaseStationIfAny();
        }
        const moved = stepTowardTrainPoint(tuning, pos.x, pos.y, tx, ty, stepMax);
        const facingX = Math.abs(moved.dx) > 0.01 ? moved.dx : pos.facingX;
        const facingY = Math.abs(moved.dy) > 0.01 ? moved.dy : pos.facingY;
        batch.localPos[i] = { x: moved.x, y: moved.y, facingX, facingY };
        if (!moved.arrived) {
          const walkPhase = (vis.walkPhase + tuning.crew.walkAnimRate * dt) % (Math.PI * 2);
          batch.visual[i] = { ...vis, walkPhase };
          transitionCrewToMoving(batch.state, i, tx, ty);
        } else {
          transitionCrewToIdle(batch.state, i);
        }
        return moved.arrived;
      };

      const doRevive = (target: CrewMemberSnap): boolean => {
        if (dist(pos.x, pos.y, target.x, target.y) > tuning.crew.reviveRadius * 0.85) {
          walkTo(target.x, target.y);
          return false;
        }
        releaseStationIfAny();
        transitionCrewToWorking(batch.state, i, 'revive', target.id);
        reviveProgressAdds.set(
          target.id,
          (reviveProgressAdds.get(target.id) ?? 0) + tuning.crew.reviveRate * dt,
        );
        return true;
      };

      const doCrisis = (crisis: CrisisSnap, fetchToolFirst: boolean): void => {
        const isFire = crisis.kind === 'fire';
        const wantedTool = isFire ? 'extinguisher' : 'wrench';
        if (fetchToolFirst && held !== wantedTool) {
          const rackId: StationId = isFire ? 'extinguisher_rack' : 'wrench_bench';
          const rack = tuning.trainLayout.stations[rackId];
          if (walkTo(rack.x, rack.y)) {
            held = wantedTool;
            batch.carry[i] = { item: held };
          }
          return;
        }
        if (dist(pos.x, pos.y, crisis.x, crisis.y) > tuning.crew.crisisInteractRadius * 0.85) {
          walkTo(crisis.x, crisis.y);
          return;
        }
        releaseStationIfAny();
        transitionCrewToWorking(batch.state, i, isFire ? 'extinguish' : 'repair', crisis.id);
        const rate = isFire
          ? held === 'extinguisher'
            ? tuning.crew.extinguishRateTool
            : tuning.crew.extinguishRateBare
          : held === 'wrench'
            ? tuning.crew.repairRateTool
            : tuning.crew.repairRateBare;
        const prev = crisisProgressAdds.get(crisis.id);
        crisisProgressAdds.set(crisis.id, {
          rate: (prev?.rate ?? 0) + rate * dt,
          isFire,
        });
      };

      const doCoalFeedCycle = (): void => {
        if (campaign.fuel <= 0) {
          if (order.kind === 'station' && order.station === 'furnace') {
            batch.order[i] = { kind: 'none' };
          }
          return;
        }
        if (held !== 'coal') {
          const hopper = tuning.trainLayout.stations.coal_hopper;
          if (walkTo(hopper.x, hopper.y)) {
            held = 'coal';
            batch.carry[i] = { item: 'coal' };
          }
          return;
        }
        const furnace = tuning.trainLayout.stations.furnace;
        if (walkTo(furnace.x, furnace.y)) {
          const fed = feedCoalToBoiler(train, campaign, tuning);
          train = fed.train;
          campaign = { ...campaign, fuel: campaign.fuel - 1 };
          held = 'none';
          batch.carry[i] = { item: 'none' };
          const w = getStationWorldPos(tuning, train.trainY, 'furnace');
          events.feedback.emit({
            kind: 'coal_feed',
            x: w.x,
            y: w.y,
            steamGain: fed.steamGain,
          });
        }
      };

      const operateStation = (station: StationId, forceClaimFromBot: boolean): boolean => {
        const owner = occupancy[station];
        if (owner === playerId) {
          // NEVER steal station from player — yield smoothly
          releaseStationIfAny();
          return false;
        }
        if (owner !== null && owner !== botId && !forceClaimFromBot) {
          return false;
        }
        const stCfg = tuning.trainLayout.stations[station];
        if (dist(pos.x, pos.y, stCfg.x, stCfg.y) > 8) {
          walkTo(stCfg.x, stCfg.y);
          return false;
        }
        batch.localPos[i] = { x: stCfg.x, y: stCfg.y, facingX: pos.facingX, facingY: pos.facingY };
        transitionCrewToOperating(batch.state, i, station);
        occupancy = setStationOwner(occupancy, station, botId);
        return true;
      };

      const executeStationBehavior = (station: StationId): void => {
        if (station === 'vent_valve') {
          if (train.boilerHeat > 10) {
            train = applyVentBoilerTick(train, dt, tuning, boilerCarHasBreach);
            if (Clock.every(time, makeDuration(0.38))) {
              const w = getStationWorldPos(tuning, train.trainY, 'vent_valve');
              events.feedback.emit({ kind: 'steam_vent', x: w.x, y: w.y });
            }
          }
        } else if (station === 'turret') {
          const target = findBestTurretTarget(tuning, train.trainY, turretTargets);
          if (target) {
            const origin = getStationWorldPos(tuning, train.trainY, 'turret');
            const aimAngle = Ops.atan2(target.worldY - origin.y, target.worldX - origin.x);
            train = { ...train, turretAimAngle: aimAngle };
            const shot = tryFireTurret({
              train,
              campaign,
              time,
              tuning,
              aimAngle,
              rateScale: tuning.crew.botGunnerFireRateScale,
              weaponsCarHasBreach,
            });
            if (shot.fired && shot.shellDraft && shot.event) {
              train = shot.train;
              commands.spawnIn(LegEntities, shot.shellDraft);
              events.feedback.emit(shot.event);
            }
          }
        } else if (station === 'harpoon') {
          const available = salvageTargets.filter((s) => !harpoonedIds.has(s.id));
          const target = findBestHarpoonTarget(
            tuning,
            campaign.upgrades,
            train.trainY,
            available,
          );
          if (target) {
            const res = tryLaunchHarpoon({
              train,
              campaign,
              time,
              tuning,
              target,
              weaponsCarHasBreach,
            });
            if (res.launched && res.event) {
              train = res.train;
              harpoonedIds.add(target.id);
              events.feedback.emit(res.event);
            }
          }
        } else if (station === 'helm') {
          // Smart Helm autopilot: dodge imminent obstacles in current lane!
          const noseWorldX = tuning.world.trainCenterX + tuning.trainLayout.cars[3].maxX;
          const dangerAhead = (lane: LaneIndex): boolean =>
            hazardLanes.some(
              (h) =>
                h.lane === lane &&
                h.worldX >= noseWorldX - 40 &&
                h.worldX <= noseWorldX + tuning.crew.botHelmDodgeAheadWorld,
            );
          if (dangerAhead(train.lane)) {
            const candidates: readonly (-1 | 1)[] =
              train.lane === 0 ? [1] : train.lane === 2 ? [-1] : [-1, 1];
            let chosenDelta: -1 | 1 | null = null;
            for (const d of candidates) {
              const candLane = (train.lane + d) as LaneIndex;
              if (!dangerAhead(candLane)) {
                chosenDelta = d;
                break;
              }
            }
            if (chosenDelta !== null) {
              const switched = trySwitchTrainLane(train, chosenDelta, time, tuning);
              if (switched.switched) {
                train = switched.train;
                const w = getStationWorldPos(tuning, train.trainY, 'helm');
                events.feedback.emit({ kind: 'rail_switch', lane: train.lane, x: w.x, y: w.y });
              }
            }
          }
        }
      };

      // ── Priority 1: Explicit Player Rally Order ───────────────────────
      if (order.kind === 'revive') {
        const target = downedList.find((d) => d.id === order.targetEntityId);
        if (target) {
          doRevive(target);
          return;
        }
        batch.order[i] = { kind: 'none' };
      } else if (order.kind === 'crisis') {
        const target = crises.find((c) => c.id === order.targetEntityId);
        if (target) {
          doCrisis(target, ident.role === 'fixer');
          return;
        }
        batch.order[i] = { kind: 'none' };
      } else if (order.kind === 'station') {
        const stId = order.station;
        if (stId === 'furnace') {
          doCoalFeedCycle();
          return;
        }
        if (stId === 'coal_hopper' || stId === 'extinguisher_rack' || stId === 'wrench_bench') {
          const stCfg = tuning.trainLayout.stations[stId];
          if (walkTo(stCfg.x, stCfg.y)) {
            const item =
              stId === 'coal_hopper'
                ? 'coal'
                : stId === 'extinguisher_rack'
                  ? 'extinguisher'
                  : 'wrench';
            if (item !== 'coal' || campaign.fuel > 0) {
              batch.carry[i] = { item };
            }
            batch.order[i] = { kind: 'none' };
          }
          return;
        }
        if (operateStation(stId, true)) {
          executeStationBehavior(stId);
        }
        return;
      }

      // ── Priority 2: Autonomous Role Routine ──────────────────────────
      if (ident.role === 'stoker') {
        const currentlyVenting =
          st._tag === 'Operating' && st.station === 'vent_valve' && occupancy.vent_valve === botId;
        const shouldVent =
          train.boilerHeat >= tuning.crew.botStokerVentHeat ||
          (currentlyVenting && train.boilerHeat > tuning.crew.botStokerVentStopHeat);

        if (shouldVent && occupancy.vent_valve !== playerId) {
          if (operateStation('vent_valve', false)) {
            executeStationBehavior('vent_valve');
          }
          return;
        }
        if (currentlyVenting) {
          releaseStationIfAny();
        }
        if (train.steamPressure < tuning.crew.botStokerTargetSteam && campaign.fuel > 0) {
          doCoalFeedCycle();
          return;
        }
        const boilerFire = crises.find((c) => c.kind === 'fire' && c.carIndex === 2);
        if (boilerFire) {
          doCrisis(boilerFire, false);
          return;
        }
        walkTo(-6, 10);
      } else if (ident.role === 'gunner') {
        const availableSalvage = salvageTargets.filter((s) => !harpoonedIds.has(s.id));
        const bestSalvage = !train.harpoonState.active
          ? findBestHarpoonTarget(tuning, campaign.upgrades, train.trainY, availableSalvage)
          : null;
        const bestTurret = findBestTurretTarget(tuning, train.trainY, turretTargets);

        // Prefer harpoon when salvage is in range and no immediate close threat, else turret
        if (bestSalvage && occupancy.harpoon !== playerId && turretTargets.length <= 1) {
          if (operateStation('harpoon', false)) {
            executeStationBehavior('harpoon');
          }
          return;
        }
        if (bestTurret && occupancy.turret !== playerId) {
          if (operateStation('turret', false)) {
            executeStationBehavior('turret');
          }
          return;
        }
        if (bestSalvage && occupancy.harpoon !== playerId) {
          if (operateStation('harpoon', false)) {
            executeStationBehavior('harpoon');
          }
          return;
        }
        releaseStationIfAny();
        walkTo(-164, 0);
      } else if (ident.role === 'fixer') {
        // 1. Revive downed crew (player first!)
        const downedPlayer = downedList.find((d) => d.isPlayer);
        const reviveChoice = downedPlayer ?? downedList[0];
        if (reviveChoice) {
          doRevive(reviveChoice);
          return;
        }

        // 2. Extinguish closest fire
        let bestFire: CrisisSnap | null = null;
        let bestFireD2 = Number.MAX_SAFE_INTEGER;
        for (const c of crises) {
          if (c.kind !== 'fire') continue;
          const d2 = distSq(pos.x, pos.y, c.x, c.y);
          if (d2 < bestFireD2) {
            bestFireD2 = d2;
            bestFire = c;
          }
        }
        if (bestFire) {
          doCrisis(bestFire, true);
          return;
        }

        // 3. Patch closest breach
        let bestBreach: CrisisSnap | null = null;
        let bestBreachD2 = Number.MAX_SAFE_INTEGER;
        for (const c of crises) {
          if (c.kind !== 'breach') continue;
          const d2 = distSq(pos.x, pos.y, c.x, c.y);
          if (d2 < bestBreachD2) {
            bestBreachD2 = d2;
            bestBreach = c;
          }
        }
        if (bestBreach) {
          doCrisis(bestBreach, true);
          return;
        }

        releaseStationIfAny();
        walkTo(-292, 0);
      }
    });

    // 3. Apply accumulated bot revive progress
    if (reviveProgressAdds.size > 0) {
      for (const { count, entities, identity, localPos, vitals, state } of queries.crew.each()) {
        for (let i = 0; i < count; i++) {
          const add = reviveProgressAdds.get(entities[i]!);
          if (add === undefined) continue;
          const vit = vitals[i]!;
          const nextProg = vit.reviveProgress + add;
          if (nextProg >= 1) {
            vitals[i] = {
              ...vit,
              hp: vit.maxHp * tuning.crew.reviveRestoreHpRatio,
              reviveProgress: 0,
            };
            transitionCrewToIdle(state, i);
            const pos = localPos[i]!;
            const w = getTrainLocalToWorld(tuning, train.trainY, pos.x, pos.y);
            events.feedback.emit({
              kind: 'crew_revived',
              x: w.x,
              y: w.y,
              role: identity[i]!.role,
            });
          } else {
            vitals[i] = { ...vit, reviveProgress: nextProg };
          }
        }
      }
    }

    // 4. Apply accumulated bot crisis work
    if (crisisProgressAdds.size > 0) {
      for (const { count, entities, data } of queries.crises.each()) {
        for (let i = 0; i < count; i++) {
          const work = crisisProgressAdds.get(entities[i]!);
          if (!work) continue;
          const c = data[i]!;
          const nextProg = c.progress + work.rate;
          if (nextProg >= 1) {
            const w = getTrainLocalToWorld(tuning, train.trainY, c.localX, c.localY);
            commands.despawn(entities[i]!);
            if (work.isFire) {
              events.feedback.emit({ kind: 'fire_extinguished', x: w.x, y: w.y });
            } else {
              campaign = {
                ...campaign,
                hull: clamp(campaign.hull + tuning.hull.breachPatchHullRestore, 0, campaign.maxHull),
              };
              events.feedback.emit({ kind: 'breach_patched', x: w.x, y: w.y });
            }
          } else {
            data[i] = { ...c, progress: nextProg };
          }
        }
      }
    }

    // 5. Mark harpooned salvage targets
    if (harpoonedIds.size > 0) {
      for (const { count, entities, data } of queries.trackEntities.each()) {
        for (let i = 0; i < count; i++) {
          if (harpoonedIds.has(entities[i]!)) {
            data[i] = { ...data[i]!, harpooned: true };
          }
        }
      }
    }

    resources.train.set(train);
    resources.campaign.set(campaign);
    resources.occupancy.set(occupancy);
  },
);
