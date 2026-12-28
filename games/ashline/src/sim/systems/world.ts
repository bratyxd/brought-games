import { Clock, Command, Random } from 'brought/core';
import type { CarIndex } from '../../data/schemas.ts';
import {
  clamp,
  clearEntityFromOccupancy,
  createEmptyOccupancy,
  distSq,
  getTrainLocalToWorld,
  ignoreTransitionResult,
  makeDuration,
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
  Game,
  GameFlow,
  LegEntities,
  Rng,
  StationOccupancy,
  Time,
  TrainState,
  Transform2D,
  Tuning,
} from '../schema.ts';
import { transitionCrewToDowned } from './crew.ts';
import { buildCrisisSpawnDraft } from './train.ts';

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

    // Update crew vitals from overlapping fires, expire bot orders, and sync world transforms/visuals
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

        // Expire old bot orders
        if (ord.kind !== 'none' && Clock.reached(time, ord.expireAt)) {
          ord = { kind: 'none' };
          order[i] = ord;
        }

        // Fire damage to overlapping awake crew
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
            if (nextHp <= 0) {
              transitionCrewToDowned(state, i);
              st = state[i]!;
              occupancy = clearEntityFromOccupancy(occupancy, id);
              const w = getTrainLocalToWorld(tuning, train.trainY, pos.x, pos.y);
              events.feedback.emit({ kind: 'crew_downed', x: w.x, y: w.y, role: ident.role });
            }
          }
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
