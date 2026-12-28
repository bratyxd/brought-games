import { Clock, Command, Ops, type Descriptor, type Query } from 'brought/core';
import type { CarIndex, CrewSlot, StationId } from '../../data/schemas.ts';
import {
  clamp,
  clampToTrainInterior,
  clearEntityFromOccupancy,
  distSq,
  getCarIndexForLocalX,
  getStationWorldPos,
  getTrainLocalToWorld,
  ignoreTransitionResult,
  makeDuration,
  setStationOwner,
  type TuningView,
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
  Input,
  LegEntities,
  PointerAim,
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
  UiIntent,
  type BotOrderData,
} from '../schema.ts';
import {
  applyVentBoilerTick,
  feedCoalToBoiler,
  stepTrainThrottle,
  trySwitchTrainLane,
} from './train.ts';
import {
  findBestHarpoonTarget,
  findBestTurretTarget,
  tryFireTurret,
  tryLaunchHarpoon,
  type SalvageTargetSnapshot,
  type WeaponTargetSnapshot,
} from './weapons.ts';

type CrewStateSlot = Query.EntityStateBatchSlot<
  (typeof CrewState)['states'],
  (typeof CrewState)['transitions']
>;

export function transitionCrewToIdle(stateCol: CrewStateSlot, i: number): void {
  const cur = stateCol[i]!;
  switch (cur._tag) {
    case 'Idle':
      return;
    case 'Moving':
      ignoreTransitionResult(stateCol.transition(i, { from: 'Moving', to: 'Idle' }));
      return;
    case 'Operating':
      ignoreTransitionResult(stateCol.transition(i, { from: 'Operating', to: 'Idle' }));
      return;
    case 'Working':
      ignoreTransitionResult(stateCol.transition(i, { from: 'Working', to: 'Idle' }));
      return;
    case 'Downed':
      ignoreTransitionResult(stateCol.transition(i, { from: 'Downed', to: 'Idle' }));
      return;
  }
}

export function transitionCrewToMoving(
  stateCol: CrewStateSlot,
  i: number,
  targetX: number,
  targetY: number,
): void {
  const cur = stateCol[i]!;
  switch (cur._tag) {
    case 'Moving':
      ignoreTransitionResult(
        stateCol.update(i, { state: 'Moving', data: () => ({ targetX, targetY }) }),
      );
      return;
    case 'Idle':
      ignoreTransitionResult(
        stateCol.transition(i, { from: 'Idle', to: 'Moving', data: { targetX, targetY } }),
      );
      return;
    case 'Operating':
      ignoreTransitionResult(
        stateCol.transition(i, { from: 'Operating', to: 'Moving', data: { targetX, targetY } }),
      );
      return;
    case 'Working':
      ignoreTransitionResult(
        stateCol.transition(i, { from: 'Working', to: 'Moving', data: { targetX, targetY } }),
      );
      return;
    case 'Downed':
      return;
  }
}

export function transitionCrewToOperating(
  stateCol: CrewStateSlot,
  i: number,
  station: StationId,
): void {
  const cur = stateCol[i]!;
  switch (cur._tag) {
    case 'Operating':
      if (cur.station !== station) {
        ignoreTransitionResult(
          stateCol.update(i, { state: 'Operating', data: () => ({ station }) }),
        );
      }
      return;
    case 'Idle':
      ignoreTransitionResult(
        stateCol.transition(i, { from: 'Idle', to: 'Operating', data: { station } }),
      );
      return;
    case 'Moving':
      ignoreTransitionResult(
        stateCol.transition(i, { from: 'Moving', to: 'Operating', data: { station } }),
      );
      return;
    case 'Working':
      ignoreTransitionResult(stateCol.transition(i, { from: 'Working', to: 'Idle' }));
      ignoreTransitionResult(
        stateCol.transition(i, { from: 'Idle', to: 'Operating', data: { station } }),
      );
      return;
    case 'Downed':
      return;
  }
}

export function transitionCrewToWorking(
  stateCol: CrewStateSlot,
  i: number,
  task: 'extinguish' | 'repair' | 'revive',
  targetId: number,
): void {
  const cur = stateCol[i]!;
  switch (cur._tag) {
    case 'Working':
      ignoreTransitionResult(
        stateCol.update(i, { state: 'Working', data: () => ({ task, targetId }) }),
      );
      return;
    case 'Idle':
      ignoreTransitionResult(
        stateCol.transition(i, { from: 'Idle', to: 'Working', data: { task, targetId } }),
      );
      return;
    case 'Moving':
      ignoreTransitionResult(
        stateCol.transition(i, { from: 'Moving', to: 'Working', data: { task, targetId } }),
      );
      return;
    case 'Operating':
      ignoreTransitionResult(stateCol.transition(i, { from: 'Operating', to: 'Idle' }));
      ignoreTransitionResult(
        stateCol.transition(i, { from: 'Idle', to: 'Working', data: { task, targetId } }),
      );
      return;
    case 'Downed':
      return;
  }
}

export function transitionCrewToDowned(stateCol: CrewStateSlot, i: number): void {
  const cur = stateCol[i]!;
  switch (cur._tag) {
    case 'Downed':
      return;
    case 'Idle':
      ignoreTransitionResult(stateCol.transition(i, { from: 'Idle', to: 'Downed' }));
      return;
    case 'Moving':
      ignoreTransitionResult(stateCol.transition(i, { from: 'Moving', to: 'Downed' }));
      return;
    case 'Operating':
      ignoreTransitionResult(stateCol.transition(i, { from: 'Operating', to: 'Downed' }));
      return;
    case 'Working':
      ignoreTransitionResult(stateCol.transition(i, { from: 'Working', to: 'Downed' }));
      return;
  }
}

const OPERABLE_STATIONS: readonly StationId[] = ['helm', 'turret', 'harpoon', 'vent_valve'];

function findNearestStationInRadius(
  tuning: TuningView,
  localX: number,
  localY: number,
  stations: readonly StationId[],
  radiusScale = 1,
): StationId | null {
  let best: StationId | null = null;
  let bestD2 = Number.MAX_SAFE_INTEGER;
  for (const id of stations) {
    const st = tuning.trainLayout.stations[id];
    const r = st.radius * radiusScale;
    const d2 = distSq(localX, localY, st.x, st.y);
    if (d2 <= r * r && d2 < bestD2) {
      bestD2 = d2;
      best = id;
    }
  }
  return best;
}

function defaultSpecialtyStation(slot: 1 | 2 | 3): StationId {
  if (slot === 1) return 'furnace';
  if (slot === 2) return 'turret';
  return 'wrench_bench';
}

function preferredSlotForTarget(
  targetKind: 'station' | 'crisis' | 'revive',
  station?: StationId,
): 1 | 2 | 3 {
  if (targetKind === 'crisis' || targetKind === 'revive') {
    return 3; // Fixer
  }
  if (station === 'furnace' || station === 'vent_valve' || station === 'coal_hopper') {
    return 1; // Stoker
  }
  if (station === 'turret' || station === 'harpoon') {
    return 2; // Gunner
  }
  return 3; // Fixer or closest fallback
}

export const HandleRallyOrders = Game.System(
  'Ashline/HandleRallyOrders',
  {
    resources: {
      time: Game.System.readResource(Time),
      tuning: Game.System.readResource(Tuning),
      input: Game.System.readResource(Input),
      pointer: Game.System.readResource(PointerAim),
      train: Game.System.readResource(TrainState),
      occupancy: Game.System.writeResource(StationOccupancy),
    },
    events: {
      intents: Game.System.readEvent(UiIntent),
      feedback: Game.System.writeEvent(FeedbackEvent),
    },
    queries: {
      crew: Game.Query({
        selection: {
          identity: Game.Query.read(CrewIdentity),
          localPos: Game.Query.read(CrewLocalPos),
          state: Game.Query.write(CrewState),
          order: Game.Query.write(BotOrder),
        },
        with: [CrewTag],
      }),
      crises: Game.Query({
        selection: {
          data: Game.Query.read(CrisisData),
        },
        with: [CrisisTag],
      }),
    },
  },
  ({ resources, events, queries }) => {
    const time = resources.time.get();
    const tuning = resources.tuning.get();
    const input = resources.input.get();
    const pointer = resources.pointer.get();
    const train = resources.train.get();

    // Collect snapshots of crew & crises for target selection (plain data only, no kept batches)
    let playerX = 0;
    let playerY = 0;
    const bots: Array<{
      readonly id: number;
      readonly slot: 1 | 2 | 3;
      readonly x: number;
      readonly y: number;
      readonly downed: boolean;
    }> = [];
    const downedCrew: Array<{ readonly id: number; readonly x: number; readonly y: number }> = [];

    for (const { count, entities, identity, localPos, state } of queries.crew.each()) {
      for (let i = 0; i < count; i++) {
        const id = entities[i]!;
        const ident = identity[i]!;
        const pos = localPos[i]!;
        const st = state[i]!;
        if (ident.isPlayer) {
          playerX = pos.x;
          playerY = pos.y;
        } else if (ident.slot === 1 || ident.slot === 2 || ident.slot === 3) {
          bots.push({
            id,
            slot: ident.slot,
            x: pos.x,
            y: pos.y,
            downed: st._tag === 'Downed',
          });
        }
        if (st._tag === 'Downed') {
          downedCrew.push({ id, x: pos.x, y: pos.y });
        }
      }
    }

    const crises: Array<{
      readonly id: number;
      readonly x: number;
      readonly y: number;
      readonly kind: 'fire' | 'breach';
    }> = [];
    for (const { count, entities, data } of queries.crises.each()) {
      for (let i = 0; i < count; i++) {
        const c = data[i]!;
        crises.push({ id: entities[i]!, x: c.localX, y: c.localY, kind: c.kind });
      }
    }

    const expireAt = Clock.deadline(time, makeDuration(tuning.crew.botOrderDurationSec));

    interface PendingRally {
      readonly botSlot: 1 | 2 | 3;
      readonly order: BotOrderData;
      readonly pingX: number;
      readonly pingY: number;
    }

    const pendingRallies: PendingRally[] = [];

    const buildContextualRally = (slot: 1 | 2 | 3) => {
      // Anchor at pointer if inside train interior, else player's position
      let anchorX = playerX;
      let anchorY = playerY;
      if (pointer.active) {
        const ptrLocalX = pointer.worldX - tuning.world.trainCenterX;
        const ptrLocalY = pointer.worldY - train.trainY;
        const cars = tuning.trainLayout.cars;
        if (
          ptrLocalX >= cars[0].minX - 24 &&
          ptrLocalX <= cars[3].maxX + 24 &&
          Math.abs(ptrLocalY) <= tuning.trainLayout.carHeight * 0.65
        ) {
          anchorX = ptrLocalX;
          anchorY = ptrLocalY;
        }
      }

      // 1. Nearby downed ally
      let bestDowned: { readonly id: number; readonly x: number; readonly y: number } | null = null;
      let bestD2 = 60 * 60;
      for (const ally of downedCrew) {
        const d2 = distSq(anchorX, anchorY, ally.x, ally.y);
        if (d2 <= bestD2) {
          bestD2 = d2;
          bestDowned = ally;
        }
      }
      if (bestDowned) {
        const world = getTrainLocalToWorld(tuning, train.trainY, bestDowned.x, bestDowned.y);
        pendingRallies.push({
          botSlot: slot,
          order: { kind: 'revive', targetEntityId: bestDowned.id, expireAt },
          pingX: world.x,
          pingY: world.y,
        });
        return;
      }

      // 2. Nearby crisis
      let bestCrisis: { readonly id: number; readonly x: number; readonly y: number } | null = null;
      let bestC2 = 64 * 64;
      for (const crisis of crises) {
        const d2 = distSq(anchorX, anchorY, crisis.x, crisis.y);
        if (d2 <= bestC2) {
          bestC2 = d2;
          bestCrisis = crisis;
        }
      }
      if (bestCrisis) {
        const world = getTrainLocalToWorld(tuning, train.trainY, bestCrisis.x, bestCrisis.y);
        pendingRallies.push({
          botSlot: slot,
          order: { kind: 'crisis', targetEntityId: bestCrisis.id, expireAt },
          pingX: world.x,
          pingY: world.y,
        });
        return;
      }

      // 3. Nearby station
      const allStations: readonly StationId[] = [
        'helm',
        'furnace',
        'vent_valve',
        'turret',
        'harpoon',
        'coal_hopper',
        'extinguisher_rack',
        'wrench_bench',
      ];
      const nearStation = findNearestStationInRadius(tuning, anchorX, anchorY, allStations, 1.5);
      if (nearStation) {
        const world = getStationWorldPos(tuning, train.trainY, nearStation);
        pendingRallies.push({
          botSlot: slot,
          order: { kind: 'station', station: nearStation, expireAt },
          pingX: world.x,
          pingY: world.y,
        });
        return;
      }

      // 4. Fallback: Fixer checks any active crisis first; others return to default station
      if (slot === 3 && crises[0]) {
        const c = crises[0];
        const world = getTrainLocalToWorld(tuning, train.trainY, c.x, c.y);
        pendingRallies.push({
          botSlot: slot,
          order: { kind: 'crisis', targetEntityId: c.id, expireAt },
          pingX: world.x,
          pingY: world.y,
        });
        return;
      }

      const fallbackStation = defaultSpecialtyStation(slot);
      const world = getStationWorldPos(tuning, train.trainY, fallbackStation);
      pendingRallies.push({
        botSlot: slot,
        order: { kind: 'station', station: fallbackStation, expireAt },
        pingX: world.x,
        pingY: world.y,
      });
    };

    if (input.actions.rallyStoker.pressed) buildContextualRally(1);
    if (input.actions.rallyGunner.pressed) buildContextualRally(2);
    if (input.actions.rallyFixer.pressed) buildContextualRally(3);

    if (events.intents.lagged()) {
      // Drain remaining intents safely
    }
    for (const intent of events.intents.all()) {
      if (intent.kind !== 'rally_bot') continue;

      let targetLocalX = 0;
      let targetLocalY = 0;
      let order: BotOrderData | null = null;

      if (intent.targetKind === 'station' && intent.station) {
        const st = tuning.trainLayout.stations[intent.station];
        targetLocalX = st.x;
        targetLocalY = st.y;
        order = { kind: 'station', station: intent.station, expireAt };
      } else if (intent.targetKind === 'crisis' && intent.targetEntityId !== undefined) {
        const found = crises.find((c) => c.id === intent.targetEntityId);
        if (found) {
          targetLocalX = found.x;
          targetLocalY = found.y;
          order = { kind: 'crisis', targetEntityId: found.id, expireAt };
        }
      } else if (intent.targetKind === 'revive' && intent.targetEntityId !== undefined) {
        const found = downedCrew.find((c) => c.id === intent.targetEntityId);
        if (found) {
          targetLocalX = found.x;
          targetLocalY = found.y;
          order = { kind: 'revive', targetEntityId: found.id, expireAt };
        }
      }

      if (!order) continue;

      let chosenSlot: 1 | 2 | 3 | null = null;
      if (intent.botSlot === 1 || intent.botSlot === 2 || intent.botSlot === 3) {
        const candidate = bots.find((b) => b.slot === intent.botSlot && !b.downed);
        if (candidate) chosenSlot = candidate.slot;
      } else {
        // Smart dispatch: specialty bot if awake, else closest awake bot
        const preferred = preferredSlotForTarget(intent.targetKind, intent.station);
        const specialty =
          intent.station !== 'helm'
            ? bots.find((b) => b.slot === preferred && !b.downed)
            : undefined;
        if (specialty) {
          chosenSlot = specialty.slot;
        } else {
          let bestDist = Number.MAX_SAFE_INTEGER;
          for (const b of bots) {
            if (b.downed) continue;
            const d2 = distSq(b.x, b.y, targetLocalX, targetLocalY);
            if (d2 < bestDist) {
              bestDist = d2;
              chosenSlot = b.slot;
            }
          }
        }
      }

      if (chosenSlot !== null) {
        const world = getTrainLocalToWorld(tuning, train.trainY, targetLocalX, targetLocalY);
        pendingRallies.push({
          botSlot: chosenSlot,
          order,
          pingX: world.x,
          pingY: world.y,
        });
      }
    }

    if (pendingRallies.length === 0) {
      return;
    }

    let occupancy = resources.occupancy.get();
    for (const rally of pendingRallies) {
      for (const { count, entities, identity, state, order } of queries.crew.each()) {
        for (let i = 0; i < count; i++) {
          const ident = identity[i]!;
          if (ident.slot !== rally.botSlot) continue;
          const st = state[i]!;
          if (st._tag === 'Downed') continue;
          const botId = entities[i]!;
          order[i] = rally.order;
          if (
            st._tag === 'Operating' &&
            (rally.order.kind !== 'station' || rally.order.station !== st.station)
          ) {
            transitionCrewToIdle(state, i);
            occupancy = clearEntityFromOccupancy(occupancy, botId);
          }
          events.feedback.emit({
            kind: 'rally_ping',
            x: rally.pingX,
            y: rally.pingY,
            botSlot: rally.botSlot,
          });
        }
      }
    }
    resources.occupancy.set(occupancy);
  },
);

export const StepPlayerControl = Game.System(
  'Ashline/StepPlayerControl',
  {
    resources: {
      time: Game.System.readResource(Time),
      tuning: Game.System.readResource(Tuning),
      input: Game.System.readResource(Input),
      pointer: Game.System.readResource(PointerAim),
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
    const input = resources.input.get();
    const pointer = resources.pointer.get();
    let train = resources.train.get();
    let campaign = resources.campaign.get();
    let occupancy = resources.occupancy.get();

    // Check whether Car 1 (weapons) or Car 2 (boiler) has a breach
    let boilerCarHasBreach = false;
    let weaponsCarHasBreach = false;
    for (const { count, data } of queries.crises.each()) {
      for (let i = 0; i < count; i++) {
        const c = data[i]!;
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
    for (const { count, entities, data, transform } of queries.trackEntities.each()) {
      for (let i = 0; i < count; i++) {
        const te = data[i]!;
        const tr = transform[i]!;
        if (te.kind === 'rockfall') {
          turretTargets.push({ id: entities[i]!, worldX: tr.x, worldY: tr.y, kind: 'rockfall' });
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

    let harpoonedTrackId: number | null = null;

    let claimedStation: { readonly station: StationId; readonly playerId: number } | null = null;
    let reviveTarget: { readonly id: number; readonly dtRate: number } | null = null;
    let workCrisis: { readonly id: number; readonly rate: number; readonly isFire: boolean } | null =
      null;

    // Gather downed allies for revive proximity check
    const downedAllies: Array<{ readonly id: number; readonly x: number; readonly y: number }> = [];
    for (const { count, entities, identity, localPos, state } of queries.crew.each()) {
      for (let i = 0; i < count; i++) {
        if (!identity[i]!.isPlayer && state[i]!._tag === 'Downed') {
          const pos = localPos[i]!;
          downedAllies.push({ id: entities[i]!, x: pos.x, y: pos.y });
        }
      }
    }

    // Gather crises for proximity check
    const crisisList: Array<{
      readonly id: number;
      readonly kind: 'fire' | 'breach';
      readonly x: number;
      readonly y: number;
    }> = [];
    for (const { count, entities, data } of queries.crises.each()) {
      for (let i = 0; i < count; i++) {
        const c = data[i]!;
        crisisList.push({ id: entities[i]!, kind: c.kind, x: c.localX, y: c.localY });
      }
    }

    for (const { count, entities, identity, localPos, carry, state, visual } of queries.crew.each()) {
      for (let i = 0; i < count; i++) {
        const ident = identity[i]!;
        if (!ident.isPlayer) continue;

        const playerId = entities[i]!;
        const st = state[i]!;
        const pos = localPos[i]!;
        const held = carry[i]!;
        const vis = visual[i]!;

        if (st._tag === 'Downed') {
          break;
        }

        if (st._tag === 'Operating') {
          if (input.actions.dismount.pressed || input.actions.interact.pressed) {
            transitionCrewToIdle(state, i);
            occupancy = clearEntityFromOccupancy(occupancy, playerId);
            break;
          }

          const stationId = st.station;
          const stationCfg = tuning.trainLayout.stations[stationId];
          localPos[i] = { x: stationCfg.x, y: stationCfg.y, facingX: pos.facingX, facingY: pos.facingY };

          if (stationId === 'helm') {
            const move = input.vectors.move;
            if (move.y < -0.5) {
              const switched = trySwitchTrainLane(train, -1, time, tuning);
              if (switched.switched) {
                train = switched.train;
                const w = getStationWorldPos(tuning, train.trainY, 'helm');
                events.feedback.emit({ kind: 'rail_switch', lane: train.lane, x: w.x, y: w.y });
              }
            } else if (move.y > 0.5) {
              const switched = trySwitchTrainLane(train, 1, time, tuning);
              if (switched.switched) {
                train = switched.train;
                const w = getStationWorldPos(tuning, train.trainY, 'helm');
                events.feedback.emit({ kind: 'rail_switch', lane: train.lane, x: w.x, y: w.y });
              }
            }

            const throttleReady =
              train.throttleReadyAt === null || Clock.reached(time, train.throttleReadyAt);
            if (throttleReady && Math.abs(move.x) > 0.5) {
              const delta: -1 | 1 = move.x > 0 ? 1 : -1;
              const stepped = stepTrainThrottle(train, delta);
              if (stepped.changed) {
                train = {
                  ...stepped.train,
                  throttleReadyAt: Clock.deadline(time, makeDuration(0.22)),
                };
                events.feedback.emit({ kind: 'ui_click' });
              }
            }
          } else if (stationId === 'vent_valve') {
            if (input.actions.primary.held || pointer.fireHeld) {
              train = applyVentBoilerTick(train, dt, tuning, boilerCarHasBreach);
              if (Clock.every(time, makeDuration(0.35))) {
                const w = getStationWorldPos(tuning, train.trainY, 'vent_valve');
                events.feedback.emit({ kind: 'steam_vent', x: w.x, y: w.y });
              }
            }
          } else if (stationId === 'turret') {
            const move = input.vectors.move;
            const turretWorld = getStationWorldPos(tuning, train.trainY, 'turret');
            let aimAngle = train.turretAimAngle;
            if (pointer.active) {
              aimAngle = Ops.atan2(
                pointer.worldY - turretWorld.y,
                pointer.worldX - turretWorld.x,
              );
            } else if (Math.abs(move.x) > 0.2 || Math.abs(move.y) > 0.2) {
              aimAngle = Ops.atan2(move.y, move.x);
            } else {
              const autoTarget = findBestTurretTarget(tuning, train.trainY, turretTargets);
              if (autoTarget) {
                aimAngle = Ops.atan2(
                  autoTarget.worldY - turretWorld.y,
                  autoTarget.worldX - turretWorld.x,
                );
              }
            }
            train = { ...train, turretAimAngle: aimAngle };

            if (input.actions.primary.held || pointer.fireHeld || pointer.firePressed) {
              const shot = tryFireTurret({
                train,
                campaign,
                time,
                tuning,
                aimAngle,
                rateScale: 1,
                weaponsCarHasBreach,
              });
              if (shot.fired && shot.shellDraft && shot.event) {
                train = shot.train;
                commands.spawnIn(LegEntities, shot.shellDraft);
                events.feedback.emit(shot.event);
              }
            }
          } else if (stationId === 'harpoon') {
            const move = input.vectors.move;
            const harpoonWorld = getStationWorldPos(tuning, train.trainY, 'harpoon');
            let aimAngle = train.harpoonAimAngle;
            if (pointer.active) {
              aimAngle = Ops.atan2(
                pointer.worldY - harpoonWorld.y,
                pointer.worldX - harpoonWorld.x,
              );
            } else if (Math.abs(move.x) > 0.2 || Math.abs(move.y) > 0.2) {
              aimAngle = Ops.atan2(move.y, move.x);
            }
            train = { ...train, harpoonAimAngle: aimAngle };

            if (
              input.actions.primary.pressed ||
              input.actions.primary.held ||
              pointer.firePressed ||
              pointer.fireHeld
            ) {
              const target = findBestHarpoonTarget(
                tuning,
                campaign.upgrades,
                train.trainY,
                salvageTargets,
                pointer.active || Math.abs(move.x) > 0.2 || Math.abs(move.y) > 0.2
                  ? aimAngle
                  : undefined,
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
                  harpoonedTrackId = target.id;
                  events.feedback.emit(res.event);
                }
              }
            }
          }
          break;
        }

        // Free walking / working mode
        const move = input.vectors.move;
        const speed = tuning.crew.playerSpeed;
        const moveLenSq = move.x * move.x + move.y * move.y;

        let curX = pos.x;
        let curY = pos.y;
        let facingX = pos.facingX;
        let facingY = pos.facingY;
        let walkPhase = vis.walkPhase;

        if (moveLenSq > 0.0025) {
          const clamped = clampToTrainInterior(
            tuning,
            curX + move.x * speed * dt,
            curY + move.y * speed * dt,
          );
          curX = clamped.x;
          curY = clamped.y;
          facingX = move.x;
          facingY = move.y;
          walkPhase = (walkPhase + tuning.crew.walkAnimRate * dt) % (Math.PI * 2);
          localPos[i] = { x: curX, y: curY, facingX, facingY };
          visual[i] = { ...vis, walkPhase };
          transitionCrewToMoving(state, i, curX, curY);
        } else if (st._tag === 'Moving' || st._tag === 'Working') {
          transitionCrewToIdle(state, i);
        }

        if (input.actions.dismount.pressed && held.item !== 'none') {
          carry[i] = { item: 'none' };
        }

        const workHeld = input.actions.interact.held || input.actions.primary.held;
        const interactPressed = input.actions.interact.pressed;

        // 1. Continuous Revive nearby downed ally
        let didContinuousWork = false;
        if (workHeld) {
          const reviveRadSq = tuning.crew.reviveRadius * tuning.crew.reviveRadius;
          for (const ally of downedAllies) {
            if (distSq(curX, curY, ally.x, ally.y) <= reviveRadSq) {
              reviveTarget = { id: ally.id, dtRate: tuning.crew.reviveRate * dt };
              transitionCrewToWorking(state, i, 'revive', ally.id);
              didContinuousWork = true;
              break;
            }
          }
        }

        // 2. Continuous Extinguish Fire / Patch Breach
        if (workHeld && !didContinuousWork) {
          const crisisRadSq = tuning.crew.crisisInteractRadius * tuning.crew.crisisInteractRadius;
          let bestCrisis: (typeof crisisList)[number] | null = null;
          let bestD2 = crisisRadSq;
          for (const c of crisisList) {
            const d2 = distSq(curX, curY, c.x, c.y);
            if (d2 <= bestD2) {
              bestD2 = d2;
              bestCrisis = c;
            }
          }
          if (bestCrisis) {
            const isFire = bestCrisis.kind === 'fire';
            const rate = isFire
              ? held.item === 'extinguisher'
                ? tuning.crew.extinguishRateTool
                : tuning.crew.extinguishRateBare
              : held.item === 'wrench'
                ? tuning.crew.repairRateTool
                : tuning.crew.repairRateBare;
            workCrisis = { id: bestCrisis.id, rate: rate * dt, isFire };
            transitionCrewToWorking(state, i, isFire ? 'extinguish' : 'repair', bestCrisis.id);
            didContinuousWork = true;
          }
        }

        // 3. Discrete Press Interactions (`E`)
        if (interactPressed && !didContinuousWork) {
          const pickupStation = findNearestStationInRadius(tuning, curX, curY, [
            'coal_hopper',
            'extinguisher_rack',
            'wrench_bench',
            'furnace',
          ]);

          if (pickupStation === 'coal_hopper') {
            if (campaign.fuel > 0) {
              carry[i] = { item: held.item === 'coal' ? 'none' : 'coal' };
              events.feedback.emit({ kind: 'ui_click' });
            }
          } else if (pickupStation === 'extinguisher_rack') {
            carry[i] = { item: held.item === 'extinguisher' ? 'none' : 'extinguisher' };
            events.feedback.emit({ kind: 'ui_click' });
          } else if (pickupStation === 'wrench_bench') {
            carry[i] = { item: held.item === 'wrench' ? 'none' : 'wrench' };
            events.feedback.emit({ kind: 'ui_click' });
          } else if (pickupStation === 'furnace') {
            if (held.item === 'coal' && campaign.fuel > 0) {
              const fed = feedCoalToBoiler(train, campaign, tuning);
              train = fed.train;
              campaign = { ...campaign, fuel: campaign.fuel - 1 };
              carry[i] = { item: 'none' };
              const w = getStationWorldPos(tuning, train.trainY, 'furnace');
              events.feedback.emit({
                kind: 'coal_feed',
                x: w.x,
                y: w.y,
                steamGain: fed.steamGain,
              });
            }
          } else {
            const operable = findNearestStationInRadius(tuning, curX, curY, OPERABLE_STATIONS);
            if (operable) {
              transitionCrewToOperating(state, i, operable);
              const stCfg = tuning.trainLayout.stations[operable];
              localPos[i] = { x: stCfg.x, y: stCfg.y, facingX, facingY };
              claimedStation = { station: operable, playerId };
              events.feedback.emit({ kind: 'ui_click' });
            }
          }
        }
      }
    }

    // Apply player station takeover — immediately evicting any bot occupying that station
    if (claimedStation !== null) {
      const prevOwner = occupancy[claimedStation.station];
      if (prevOwner !== null && prevOwner !== claimedStation.playerId) {
        for (const { count, entities, state } of queries.crew.each()) {
          for (let i = 0; i < count; i++) {
            if (entities[i] === prevOwner) {
              transitionCrewToIdle(state, i);
            }
          }
        }
      }
      occupancy = setStationOwner(occupancy, claimedStation.station, claimedStation.playerId);
    }

    // Apply player revive progress
    if (reviveTarget !== null) {
      for (const { count, entities, identity, localPos, vitals, state } of queries.crew.each()) {
        for (let i = 0; i < count; i++) {
          if (entities[i] !== reviveTarget.id) continue;
          const vit = vitals[i]!;
          const nextProg = vit.reviveProgress + reviveTarget.dtRate;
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

    // Apply player crisis extinguish/repair progress
    if (workCrisis !== null) {
      for (const { count, entities, data } of queries.crises.each()) {
        for (let i = 0; i < count; i++) {
          if (entities[i] !== workCrisis.id) continue;
          const c = data[i]!;
          const nextProg = c.progress + workCrisis.rate;
          if (nextProg >= 1) {
            const w = getTrainLocalToWorld(tuning, train.trainY, c.localX, c.localY);
            commands.despawn(entities[i]!);
            if (workCrisis.isFire) {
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

    // Mark harpooned salvage crate/wreck
    if (harpoonedTrackId !== null) {
      for (const { count, entities, data } of queries.trackEntities.each()) {
        for (let i = 0; i < count; i++) {
          if (entities[i] === harpoonedTrackId) {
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

export type CrewStateValue = Descriptor.EntityStateOf<typeof CrewState>;
export type CarIndexHelper = CarIndex;
export type CrewSlotHelper = CrewSlot;
export { getCarIndexForLocalX };
