import { Clock, Command, Random } from 'brought/core';
import type { CarIndex, LaneIndex, TrackEntityKind } from '../../data/schemas.ts';
import {
  clamp,
  clearEntityFromOccupancy,
  createEmptyOccupancy,
  distSq,
  findLegById,
  getCarIndexForLocalX,
  getHarpoonScrapMultiplier,
  getStationWorldPos,
  getTrainLocalToWorld,
  ignoreTransitionResult,
  makeDuration,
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
  CrisisRenderable,
  CrisisTag,
  CrisisVisual,
  FeedbackEvent,
  Frontier,
  Game,
  GameFlow,
  LegEntities,
  RaiderData,
  RaiderRenderable,
  RaiderState,
  RaiderTag,
  RaiderVisual,
  Rng,
  StationOccupancy,
  Time,
  TrackEntityData,
  TrackEntityTag,
  TrackRenderable,
  TrackVisual,
  TrainState,
  Transform2D,
  Tuning,
} from '../schema.ts';
import { transitionCrewToDowned } from './crew.ts';
import { buildCrisisSpawnDraft } from './train.ts';

function buildTrackEntityDraft(
  tuning: TuningView,
  kind: TrackEntityKind,
  lane: LaneIndex,
  worldX: number,
) {
  const y = tuning.world.laneYs[lane];
  const transform = { x: worldX, y, rotation: 0, scaleX: 1, scaleY: 1 };
  const isRock = kind === 'rockfall';
  const isBroken = kind === 'broken_rail';
  const isWreck = kind === 'derelict_wreck';
  const hp = isRock ? tuning.enemiesAndLoot.rockfallHp : 1;
  const radius = isRock
    ? tuning.enemiesAndLoot.rockfallRadius
    : isBroken
      ? tuning.enemiesAndLoot.brokenRailRadius
      : isWreck
        ? tuning.enemiesAndLoot.derelictWreckRadius
        : tuning.enemiesAndLoot.salvageCrateRadius;
  const scrapValue = isWreck
    ? tuning.enemiesAndLoot.derelictWreckScrap
    : kind === 'salvage_crate'
      ? tuning.enemiesAndLoot.salvageCrateScrap
      : 0;
  const fuelValue = isWreck
    ? tuning.enemiesAndLoot.derelictWreckFuel
    : kind === 'salvage_crate'
      ? tuning.enemiesAndLoot.salvageCrateFuel
      : 0;

  return Game.Command.spawn(
    [TrackEntityTag, {}],
    [
      TrackEntityData,
      {
        kind,
        lane,
        hp,
        maxHp: hp,
        radius,
        scrapValue,
        fuelValue,
        harpooned: false,
        collided: false,
      },
    ],
    [Transform2D.Transform, transform],
    [Transform2D.PreviousTransform, transform],
    [TrackRenderable, { kind }],
    [TrackVisual, { hpRatio: 1, flashUntil: null, harpooned: false }],
  );
}

export const StepSpawners = Game.System(
  'Ashline/StepSpawners',
  {
    resources: {
      time: Game.System.readResource(Time),
      tuning: Game.System.readResource(Tuning),
      frontier: Game.System.readResource(Frontier),
      rng: Game.System.writeResource(Rng),
      train: Game.System.writeResource(TrainState),
    },
    queries: {
      trackEntities: Game.Query({
        selection: {
          data: Game.Query.read(TrackEntityData),
          transform: Game.Query.read(Transform2D.Transform),
        },
        with: [TrackEntityTag],
      }),
      raiders: Game.Query({
        selection: {
          data: Game.Query.read(RaiderData),
        },
        with: [RaiderTag],
      }),
    },
    commands: Command.allow(
      Command.spawns(
        TrackEntityTag,
        TrackEntityData,
        TrackRenderable,
        TrackVisual,
        RaiderTag,
        RaiderData,
        RaiderState,
        RaiderRenderable,
        RaiderVisual,
        Transform2D.Transform,
        Transform2D.PreviousTransform,
      ),
    ),
  },
  ({ resources, queries, commands }) => {
    const time = resources.time.get();
    if (time.dt <= 0) {
      return;
    }

    const tuning = resources.tuning.get();
    const frontier = resources.frontier.get();
    let train = resources.train.get();
    const leg = findLegById(frontier, train.activeLegId);
    const profile = leg.hazardProfile;
    const spawnX = tuning.world.spawnAheadX;

    // Track which lanes already have an obstacle near spawnX (guaranteeing >= 1 open lane)
    const blockedNearSpawn = new Set<LaneIndex>();
    const occupiedNearSpawn = new Set<LaneIndex>();
    let trackCount = 0;

    for (const { count, data, transform } of queries.trackEntities.each()) {
      trackCount += count;
      for (let i = 0; i < count; i++) {
        const te = data[i]!;
        const tr = transform[i]!;
        if (Math.abs(tr.x - spawnX) <= 270) {
          occupiedNearSpawn.add(te.lane);
          if (te.kind === 'rockfall' || te.kind === 'broken_rail') {
            blockedNearSpawn.add(te.lane);
          }
        }
      }
    }

    // 1. Fair Multi-Lane Hazard Spawner (ALWAYS leaves >= 1 open lane)
    if (
      train.nextHazardAt !== null &&
      Clock.reached(time, train.nextHazardAt) &&
      trackCount < tuning.enemiesAndLoot.maxActiveTrackEntities
    ) {
      const rand = Random.draw(resources.rng);
      const openLanes: LaneIndex[] = ([0, 1, 2] as const).filter((l) => !blockedNearSpawn.has(l));

      // Can block at most (openLanes.length - 1) so >= 1 lane ALWAYS stays clear!
      const maxToSpawn = Math.max(0, openLanes.length - 1);
      if (maxToSpawn >= 1) {
        const wantTwo = leg.difficulty >= 2 && maxToSpawn >= 2 && rand.next() < 0.35;
        const countToSpawn = wantTwo ? 2 : 1;
        const shuffled = rand.shuffle(openLanes);
        for (let k = 0; k < countToSpawn; k++) {
          const lane = shuffled[k]!;
          const kind: TrackEntityKind =
            rand.next() < profile.brokenRailRatio ? 'broken_rail' : 'rockfall';
          commands.spawnIn(LegEntities, buildTrackEntityDraft(tuning, kind, lane, spawnX));
          blockedNearSpawn.add(lane);
          occupiedNearSpawn.add(lane);
          trackCount += 1;
        }
      }

      const nextInterval = profile.hazardIntervalSec * rand.range(0.84, 1.16);
      train = {
        ...train,
        nextHazardAt: Clock.deadline(time, makeDuration(nextInterval)),
      };
    }

    // 2. Salvage Spawner
    if (
      train.nextSalvageAt !== null &&
      Clock.reached(time, train.nextSalvageAt) &&
      trackCount < tuning.enemiesAndLoot.maxActiveTrackEntities
    ) {
      const rand = Random.draw(resources.rng);
      const freeLanes: LaneIndex[] = ([0, 1, 2] as const).filter((l) => !occupiedNearSpawn.has(l));
      const candidateLanes: readonly LaneIndex[] = freeLanes.length > 0 ? freeLanes : [0, 1, 2];
      const lane = rand.pick(candidateLanes) ?? 1;
      const kind: TrackEntityKind =
        rand.next() < profile.wreckRatio ? 'derelict_wreck' : 'salvage_crate';
      commands.spawnIn(LegEntities, buildTrackEntityDraft(tuning, kind, lane, spawnX + 36));
      train = {
        ...train,
        nextSalvageAt: Clock.deadline(
          time,
          makeDuration(profile.salvageIntervalSec * rand.range(0.86, 1.16)),
        ),
      };
    }

    // 3. Raider Spawner
    if (
      train.nextRaiderAt !== null &&
      Clock.reached(time, train.nextRaiderAt) &&
      queries.raiders.count() < tuning.enemiesAndLoot.maxActiveRaiders
    ) {
      const rand = Random.draw(resources.rng);
      const isGunTruck = rand.next() < profile.gunTruckRatio;
      const kind = isGunTruck ? 'gun_truck' : 'skiff';
      const flank = rand.next() < 0.5 ? 'top' : 'bottom';
      const flankY =
        flank === 'top' ? tuning.world.raiderTopFlankY : tuning.world.raiderBottomFlankY;
      const desiredX = rand.range(tuning.world.raiderMinX + 160, tuning.world.raiderMaxX - 110);
      const startX = spawnX + 55;
      const tr = { x: startX, y: flankY, rotation: 0, scaleX: 1, scaleY: 1 };
      const hp = isGunTruck ? tuning.enemiesAndLoot.gunTruckHp : tuning.enemiesAndLoot.skiffHp;
      const radius = isGunTruck
        ? tuning.enemiesAndLoot.gunTruckRadius
        : tuning.enemiesAndLoot.skiffRadius;
      const bounty = isGunTruck
        ? tuning.enemiesAndLoot.gunTruckScrapBounty
        : tuning.enemiesAndLoot.skiffScrapBounty;
      const firstFireCd = isGunTruck
        ? tuning.enemiesAndLoot.gunTruckFireCooldownSec
        : tuning.enemiesAndLoot.skiffFireCooldownSec;

      commands.spawnIn(
        LegEntities,
        Game.Command.spawn(
          [RaiderTag, {}],
          [
            RaiderData,
            {
              kind,
              flank,
              desiredX,
              hp,
              maxHp: hp,
              radius,
              nextFireAt: Clock.deadline(time, makeDuration(firstFireCd * rand.range(0.7, 1.05))),
              scrapBounty: bounty,
            },
          ],
          [RaiderState, { _tag: 'Approaching' }],
          [Transform2D.Transform, tr],
          [Transform2D.PreviousTransform, tr],
          [RaiderRenderable, { kind }],
          [RaiderVisual, { hpRatio: 1, flashUntil: null, aimAngle: 0 }],
        ),
      );

      train = {
        ...train,
        nextRaiderAt: Clock.deadline(
          time,
          makeDuration(profile.raiderIntervalSec * rand.range(0.86, 1.18)),
        ),
      };
    }

    resources.train.set(train);
  },
);

export const StepTrackAndHarpoon = Game.System(
  'Ashline/StepTrackAndHarpoon',
  {
    resources: {
      time: Game.System.readResource(Time),
      tuning: Game.System.readResource(Tuning),
      rng: Game.System.writeResource(Rng),
      train: Game.System.writeResource(TrainState),
      campaign: Game.System.writeResource(CampaignState),
    },
    events: {
      feedback: Game.System.writeEvent(FeedbackEvent),
    },
    queries: {
      trackEntities: Game.Query({
        selection: {
          data: Game.Query.write(TrackEntityData),
          transform: Game.Query.write(Transform2D.Transform),
          visual: Game.Query.write(TrackVisual),
        },
        with: [TrackEntityTag],
      }),
      crises: Game.Query({
        selection: {
          data: Game.Query.read(CrisisData),
        },
        with: [CrisisTag],
      }),
    },
    commands: Command.allow(
      Command.despawns(TrackEntityTag),
      Command.spawns(
        CrisisTag,
        CrisisData,
        Transform2D.Transform,
        Transform2D.PreviousTransform,
        CrisisRenderable,
        CrisisVisual,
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
    let train = resources.train.get();
    let campaign = resources.campaign.get();
    const harpoonOrigin = getStationWorldPos(tuning, train.trainY, 'harpoon');
    const trainMinX = tuning.world.trainCenterX + tuning.world.trainHitMinX;
    const trainMaxX = tuning.world.trainCenterX + tuning.world.trainHitMaxX;
    const trainHitHalfY = tuning.world.trainHitHalfY;
    let crisisCount = queries.crises.count();

    let harpoonTargetFound = false;

    queries.trackEntities.eachById((batch, i) => {
      const entity = batch.entities[i]!;
      const te = batch.data[i]!;
      const tr = batch.transform[i]!;
      const vis = batch.visual[i]!;

      // Active harpoon reel pull
      if (train.harpoonState.active && train.harpoonState.targetEntityId === entity) {
        harpoonTargetFound = true;
        const hs = train.harpoonState;
        const rem = Clock.remaining(time, hs.reelCompleteAt);
        const progress = clamp(1 - rem / hs.reelDurationSteps, 0, 1);
        const nx = hs.startX + (harpoonOrigin.x - hs.startX) * progress;
        const ny = hs.startY + (harpoonOrigin.y - hs.startY) * progress;

        if (Clock.reached(time, hs.reelCompleteAt)) {
          const scrapMult = getHarpoonScrapMultiplier(tuning, campaign.upgrades);
          const scrapGain = Math.round(hs.scrapValue * scrapMult);
          const fuelGain = hs.fuelValue;
          campaign = {
            ...campaign,
            scrap: campaign.scrap + scrapGain,
            fuel: Math.min(tuning.campaign.maxFuel, campaign.fuel + fuelGain),
          };
          train = {
            ...train,
            harpoonState: { active: false },
            legSalvageSnagged: train.legSalvageSnagged + 1,
            legScrapEarned: train.legScrapEarned + scrapGain,
          };
          commands.despawn(entity);
          events.feedback.emit({
            kind: 'harpoon_snag',
            x: harpoonOrigin.x,
            y: harpoonOrigin.y,
            scrap: scrapGain,
            fuel: fuelGain,
          });
          return;
        }

        batch.transform[i] = { ...tr, x: nx, y: ny };
        batch.visual[i] = {
          hpRatio: te.maxHp > 0 ? clamp(te.hp / te.maxHp, 0, 1) : 1,
          flashUntil: vis.flashUntil,
          harpooned: true,
        };
        train = {
          ...train,
          harpoonState: { ...hs, targetX: nx, targetY: ny },
        };
        return;
      }

      // Standard leftward scroll relative to moving train
      const nx = tr.x - train.speedWorldPerSec * dt;
      const ny = tr.y;

      if (nx < tuning.world.despawnBehindX) {
        commands.despawn(entity);
        return;
      }

      batch.transform[i] = { ...tr, x: nx, y: ny };
      batch.visual[i] = {
        hpRatio: te.maxHp > 0 ? clamp(te.hp / te.maxHp, 0, 1) : 1,
        flashUntil: vis.flashUntil,
        harpooned: te.harpooned,
      };

      // Hazard collision with armored train hull
      if (
        !te.collided &&
        (te.kind === 'rockfall' || te.kind === 'broken_rail') &&
        nx + te.radius >= trainMinX &&
        nx - te.radius <= trainMaxX &&
        Math.abs(ny - train.trainY) <= trainHitHalfY
      ) {
        const damage =
          te.kind === 'rockfall' ? tuning.hull.rockfallDamage : tuning.hull.brokenRailDamage;
        campaign = {
          ...campaign,
          hull: Math.max(0, campaign.hull - damage),
        };

        const impactLocalX = clamp(
          nx - tuning.world.trainCenterX,
          tuning.trainLayout.cars[0].minX + 14,
          tuning.trainLayout.cars[3].maxX - 14,
        );
        const carIndex: CarIndex =
          te.kind === 'broken_rail' ? 2 : getCarIndexForLocalX(tuning, impactLocalX);

        events.feedback.emit({
          kind: 'hull_impact',
          x: nx,
          y: ny,
          carIndex,
          damage,
          major: true,
        });

        const rand = Random.draw(resources.rng);
        const armorRed =
          (campaign.upgrades.armor - 1) * tuning.hull.breachChanceReductionPerArmorLevel;
        if (crisisCount < tuning.crew.maxActiveCrises && rand.next() < Math.max(0.25, 0.72 - armorRed)) {
          const car = tuning.trainLayout.cars[carIndex];
          const cx = rand.range(car.minX + 16, car.maxX - 16);
          const cy = rand.range(-14, 14);
          const crisisKind = te.kind === 'broken_rail' ? 'breach' : rand.next() < 0.65 ? 'breach' : 'fire';
          commands.spawnIn(
            LegEntities,
            buildCrisisSpawnDraft(tuning, train.trainY, time, crisisKind, carIndex, cx, cy),
          );
          if (crisisKind === 'fire') {
            const fw = getTrainLocalToWorld(tuning, train.trainY, cx, cy);
            events.feedback.emit({ kind: 'fire_ignited', x: fw.x, y: fw.y, carIndex });
          }
          crisisCount += 1;
        }

        if (te.kind === 'rockfall') {
          commands.despawn(entity);
        } else {
          batch.data[i] = { ...te, collided: true };
        }
      }
    });

    if (train.harpoonState.active && !harpoonTargetFound) {
      train = { ...train, harpoonState: { active: false } };
    }

    resources.train.set(train);
    resources.campaign.set(campaign);
  },
);

export const StepCrisesAndCrewSync = Game.System(
  'Ashline/StepCrisesAndCrewSync',
  {
    resources: {
      time: Game.System.readResource(Time),
      tuning: Game.System.readResource(Tuning),
      rng: Game.System.writeResource(Rng),
      train: Game.System.readResource(TrainState),
      campaign: Game.System.writeResource(CampaignState),
      occupancy: Game.System.writeResource(StationOccupancy),
    },
    nextMachines: {
      flow: Game.System.nextState(GameFlow),
    },
    events: {
      feedback: Game.System.writeEvent(FeedbackEvent),
    },
    queries: {
      crises: Game.Query({
        selection: {
          data: Game.Query.write(CrisisData),
          transform: Game.Query.write(Transform2D.Transform),
          visual: Game.Query.write(CrisisVisual),
        },
        with: [CrisisTag],
      }),
      crew: Game.Query({
        selection: {
          identity: Game.Query.read(CrewIdentity),
          localPos: Game.Query.read(CrewLocalPos),
          vitals: Game.Query.write(CrewVitals),
          carry: Game.Query.read(CrewCarry),
          state: Game.Query.write(CrewState),
          order: Game.Query.write(BotOrder),
          transform: Game.Query.write(Transform2D.Transform),
          visual: Game.Query.write(CrewVisual),
        },
        with: [CrewTag],
      }),
    },
    commands: Command.allow(
      Command.despawnsScope(LegEntities),
      Command.spawns(
        CrisisTag,
        CrisisData,
        Transform2D.Transform,
        Transform2D.PreviousTransform,
        CrisisRenderable,
        CrisisVisual,
      ),
    ),
  },
  ({ resources, nextMachines, events, queries, commands }) => {
    const time = resources.time.get();
    const dt = time.dt;
    if (dt <= 0) {
      return;
    }

    const tuning = resources.tuning.get();
    const train = resources.train.get();
    let campaign = resources.campaign.get();
    let occupancy = resources.occupancy.get();

    const activeFires: Array<{ readonly x: number; readonly y: number }> = [];
    let crisisCount = queries.crises.count();
    let hullDamage = 0;

    queries.crises.eachById((batch, i) => {
      const c = batch.data[i]!;
      const world = getTrainLocalToWorld(tuning, train.trainY, c.localX, c.localY);
      batch.transform[i] = { x: world.x, y: world.y, rotation: 0, scaleX: 1, scaleY: 1 };
      batch.visual[i] = { progress: c.progress, intensity: Math.max(0.25, 1 - c.progress * 0.7) };

      if (c.kind === 'fire') {
        hullDamage += tuning.hull.fireHullDps * dt;
        activeFires.push({ x: c.localX, y: c.localY });

        if (c.spreadAt !== null && Clock.reached(time, c.spreadAt)) {
          if (crisisCount < tuning.crew.maxActiveCrises) {
            const rand = Random.draw(resources.rng);
            const carDelta = rand.integer(-1, 2);
            const nextCarIdx = clamp(c.carIndex + carDelta, 0, 3) as CarIndex;
            const car = tuning.trainLayout.cars[nextCarIdx];
            const fx = rand.range(car.minX + 16, car.maxX - 16);
            const fy = rand.range(-16, 16);
            commands.spawnIn(
              LegEntities,
              buildCrisisSpawnDraft(tuning, train.trainY, time, 'fire', nextCarIdx, fx, fy),
            );
            const fw = getTrainLocalToWorld(tuning, train.trainY, fx, fy);
            events.feedback.emit({
              kind: 'fire_ignited',
              x: fw.x,
              y: fw.y,
              carIndex: nextCarIdx,
            });
            crisisCount += 1;
          }
          batch.data[i] = {
            ...c,
            spreadAt: Clock.deadline(time, makeDuration(tuning.crew.fireSpreadSec)),
          };
        }
      } else {
        hullDamage += tuning.hull.breachHullDps * dt;
      }
    });

    const fireBurnRad = tuning.crew.crisisInteractRadius * 0.78;
    const fireBurnRadSq = fireBurnRad * fireBurnRad;

    for (const {
      count,
      entities,
      identity,
      localPos,
      vitals,
      carry,
      state,
      order,
      transform,
      visual,
    } of queries.crew.each()) {
      for (let i = 0; i < count; i++) {
        const id = entities[i]!;
        const ident = identity[i]!;
        const pos = localPos[i]!;
        let vit = vitals[i]!;
        let st = state[i]!;
        let ord = order[i]!;

        if (ord.kind !== 'none' && Clock.reached(time, ord.expireAt)) {
          ord = { kind: 'none' };
          order[i] = ord;
        }

        if (st._tag !== 'Downed' && activeFires.length > 0) {
          let burned = false;
          for (const f of activeFires) {
            if (distSq(pos.x, pos.y, f.x, f.y) <= fireBurnRadSq) {
              burned = true;
              break;
            }
          }
          if (burned) {
            const nextHp = Math.max(0, vit.hp - tuning.crew.fireCrewDps * dt);
            vit = { ...vit, hp: nextHp };
            vitals[i] = vit;
          }
        }

        if (st._tag !== 'Downed' && vit.hp <= 0) {
          transitionCrewToDowned(state, i);
          st = state[i]!;
          occupancy = clearEntityFromOccupancy(occupancy, id);
          const w = getTrainLocalToWorld(tuning, train.trainY, pos.x, pos.y);
          events.feedback.emit({ kind: 'crew_downed', x: w.x, y: w.y, role: ident.role });
        }

        const world = getTrainLocalToWorld(tuning, train.trainY, pos.x, pos.y);
        transform[i] = { x: world.x, y: world.y, rotation: 0, scaleX: 1, scaleY: 1 };

        const curVis = visual[i]!;
        visual[i] = {
          carried: carry[i]!.item,
          stateTag: st._tag,
          hpRatio: vit.maxHp > 0 ? clamp(vit.hp / vit.maxHp, 0, 1) : 0,
          flashUntil: curVis.flashUntil,
          walkPhase: curVis.walkPhase,
          hasOrder: ord.kind !== 'none',
          reviveProgress: vit.reviveProgress,
        };
      }
    }

    if (hullDamage > 0) {
      campaign = {
        ...campaign,
        hull: Math.max(0, campaign.hull - hullDamage),
      };
    }

    if (campaign.hull <= 0) {
      resources.campaign.set({ ...campaign, hull: 0 });
      resources.occupancy.set(createEmptyOccupancy());
      commands.despawnScope(LegEntities);
      ignoreTransitionResult(
        nextMachines.flow.transition({ from: 'Running', to: 'Wrecked', data: { cause: 'hull_zero' } }),
      );
      events.feedback.emit({ kind: 'train_wrecked', cause: 'hull_zero' });
      return;
    }

    resources.campaign.set(campaign);
    resources.occupancy.set(occupancy);
  },
);
