import { Clock, Command, Ops, Random } from 'brought/core';
import type { CarIndex } from '../../data/schemas.ts';
import {
  clamp,
  distSq,
  getCarIndexForLocalX,
  getTrainLocalToWorld,
  ignoreTransitionResult,
  makeDuration,
} from '../helpers.ts';
import {
  CampaignState,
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
  LegEntities,
  ProjectileData,
  ProjectileRenderable,
  ProjectileTag,
  RaiderData,
  RaiderState,
  RaiderTag,
  RaiderVisual,
  Rng,
  Time,
  TrackEntityData,
  TrackEntityTag,
  TrackVisual,
  TrainState,
  Transform2D,
  Tuning,
} from '../schema.ts';
import { buildCrisisSpawnDraft } from './train.ts';

export const StepRaiders = Game.System(
  'Ashline/StepRaiders',
  {
    resources: {
      time: Game.System.readResource(Time),
      tuning: Game.System.readResource(Tuning),
      rng: Game.System.writeResource(Rng),
      train: Game.System.readResource(TrainState),
    },
    queries: {
      raiders: Game.Query({
        selection: {
          data: Game.Query.write(RaiderData),
          state: Game.Query.write(RaiderState),
          transform: Game.Query.write(Transform2D.Transform),
          visual: Game.Query.write(RaiderVisual),
        },
        with: [RaiderTag],
      }),
    },
    commands: Command.allow(
      Command.spawns(
        ProjectileTag,
        ProjectileData,
        Transform2D.Transform,
        Transform2D.PreviousTransform,
        ProjectileRenderable,
      ),
    ),
  },
  ({ resources, queries, commands }) => {
    const time = resources.time.get();
    const dt = time.dt;
    if (dt <= 0) {
      return;
    }

    const tuning = resources.tuning.get();
    const train = resources.train.get();
    const trainCenterX = tuning.world.trainCenterX;

    queries.raiders.eachById((batch, i) => {
      const r = batch.data[i]!;
      const tr = batch.transform[i]!;
      const st = batch.state[i]!;
      const vis = batch.visual[i]!;

      const speed =
        r.kind === 'skiff' ? tuning.enemiesAndLoot.skiffSpeed : tuning.enemiesAndLoot.gunTruckSpeed;
      const flankY =
        r.flank === 'top' ? tuning.world.raiderTopFlankY : tuning.world.raiderBottomFlankY;

      const dx = r.desiredX - tr.x;
      const dy = flankY - tr.y;
      const len = Math.sqrt(dx * dx + dy * dy);
      let nx = tr.x;
      let ny = tr.y;
      if (len > 2) {
        const step = Math.min(len, speed * dt);
        nx += (dx / len) * step;
        ny += (dy / len) * step;
      }

      const aimAngle = Ops.atan2(train.trainY - ny, trainCenterX - nx);
      batch.transform[i] = { x: nx, y: ny, rotation: 0, scaleX: 1, scaleY: 1 };
      batch.visual[i] = {
        hpRatio: r.maxHp > 0 ? clamp(r.hp / r.maxHp, 0, 1) : 0,
        flashUntil: vis.flashUntil,
        aimAngle,
      };

      if (st._tag === 'Approaching') {
        if (Math.abs(nx - r.desiredX) <= 24) {
          ignoreTransitionResult(
            batch.state.transition(i, { from: 'Approaching', to: 'Flanking' }),
          );
        }
      } else if (st._tag === 'Flanking') {
        if (Clock.reached(time, r.nextFireAt)) {
          const windupUntil = Clock.deadline(
            time,
            makeDuration(tuning.enemiesAndLoot.raiderWindupSec),
          );
          ignoreTransitionResult(
            batch.state.transition(i, { from: 'Flanking', to: 'Firing', data: { windupUntil } }),
          );
        }
      } else if (st._tag === 'Firing') {
        if (Clock.reached(time, st.windupUntil)) {
          const rand = Random.draw(resources.rng);
          const targetCarIdx = rand.integer(0, 4) as CarIndex;
          const car = tuning.trainLayout.cars[targetCarIdx];
          const targetLocalX = (car.minX + car.maxX) * 0.5;
          const targetWorld = getTrainLocalToWorld(tuning, train.trainY, targetLocalX, 0);

          const shotAngle = Ops.atan2(targetWorld.y - ny, targetWorld.x - nx);
          const projSpeed = tuning.enemiesAndLoot.raiderProjectileSpeed;
          const vx = Ops.cos(shotAngle) * projSpeed;
          const vy = Ops.sin(shotAngle) * projSpeed;
          const isSkiff = r.kind === 'skiff';
          const projKind = isSkiff ? 'raider_bolt' : 'raider_shell';
          const damage = isSkiff
            ? tuning.enemiesAndLoot.skiffDamage
            : tuning.enemiesAndLoot.gunTruckDamage;
          const fireChance = isSkiff ? tuning.enemiesAndLoot.skiffFireChance : 0.25;
          const breachChance = isSkiff ? 0.15 : tuning.enemiesAndLoot.gunTruckBreachChance;
          const projTr = { x: nx, y: ny, rotation: shotAngle, scaleX: 1, scaleY: 1 };

          commands.spawnIn(
            LegEntities,
            Game.Command.spawn(
              [ProjectileTag, {}],
              [
                ProjectileData,
                {
                  kind: projKind,
                  vx,
                  vy,
                  damage,
                  radius: tuning.enemiesAndLoot.raiderProjectileRadius,
                  expireAt: Clock.deadline(
                    time,
                    makeDuration(tuning.enemiesAndLoot.raiderProjectileLifeSec),
                  ),
                  targetCarIndex: targetCarIdx,
                  fireChance,
                  breachChance,
                },
              ],
              [Transform2D.Transform, projTr],
              [Transform2D.PreviousTransform, projTr],
              [ProjectileRenderable, { kind: projKind }],
            ),
          );

          const cdSec = isSkiff
            ? tuning.enemiesAndLoot.skiffFireCooldownSec
            : tuning.enemiesAndLoot.gunTruckFireCooldownSec;
          batch.data[i] = {
            ...r,
            nextFireAt: Clock.deadline(time, makeDuration(cdSec * rand.range(0.88, 1.14))),
          };
          ignoreTransitionResult(batch.state.transition(i, { from: 'Firing', to: 'Flanking' }));
        }
      }
    });
  },
);

export const StepProjectilesAndHits = Game.System(
  'Ashline/StepProjectilesAndHits',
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
      projectiles: Game.Query({
        selection: {
          data: Game.Query.read(ProjectileData),
          transform: Game.Query.write(Transform2D.Transform),
        },
        with: [ProjectileTag],
      }),
      raiders: Game.Query({
        selection: {
          data: Game.Query.write(RaiderData),
          transform: Game.Query.read(Transform2D.Transform),
          visual: Game.Query.write(RaiderVisual),
        },
        with: [RaiderTag],
      }),
      trackEntities: Game.Query({
        selection: {
          data: Game.Query.write(TrackEntityData),
          transform: Game.Query.read(Transform2D.Transform),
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
      crew: Game.Query({
        selection: {
          localPos: Game.Query.read(CrewLocalPos),
          vitals: Game.Query.write(CrewVitals),
          state: Game.Query.read(CrewState),
          visual: Game.Query.write(CrewVisual),
        },
        with: [CrewTag],
      }),
    },
    commands: Command.allow(
      Command.despawns(ProjectileTag, RaiderTag, TrackEntityTag),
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
    const flashDeadline = Clock.deadline(time, makeDuration(tuning.juice.hitFlashSec));

    // Snapshot raiders and rockfalls for hit checks
    const raiderHits = new Map<number, number>();
    const raiderList: Array<{
      readonly id: number;
      readonly x: number;
      readonly y: number;
      readonly radius: number;
      readonly hp: number;
    }> = [];
    for (const { count, entities, data, transform } of queries.raiders.each()) {
      for (let i = 0; i < count; i++) {
        const r = data[i]!;
        const tr = transform[i]!;
        raiderList.push({ id: entities[i]!, x: tr.x, y: tr.y, radius: r.radius, hp: r.hp });
      }
    }

    const rockHits = new Map<number, number>();
    const rockList: Array<{
      readonly id: number;
      readonly x: number;
      readonly y: number;
      readonly radius: number;
      readonly hp: number;
    }> = [];
    for (const { count, entities, data, transform } of queries.trackEntities.each()) {
      for (let i = 0; i < count; i++) {
        const te = data[i]!;
        if (te.kind !== 'rockfall') continue;
        const tr = transform[i]!;
        rockList.push({ id: entities[i]!, x: tr.x, y: tr.y, radius: te.radius, hp: te.hp });
      }
    }

    const trainMinX = tuning.world.trainCenterX + tuning.world.trainHitMinX;
    const trainMaxX = tuning.world.trainCenterX + tuning.world.trainHitMaxX;
    const trainMinY = train.trainY - tuning.world.trainHitHalfY;
    const trainMaxY = train.trainY + tuning.world.trainHitHalfY;
    let crisisCount = queries.crises.count();

    const blastLocations: Array<{ readonly localX: number; readonly localY: number }> = [];

    queries.projectiles.eachById((batch, i) => {
      const entity = batch.entities[i]!;
      const p = batch.data[i]!;
      const tr = batch.transform[i]!;

      if (Clock.reached(time, p.expireAt)) {
        commands.despawn(entity);
        return;
      }

      const nx = tr.x + p.vx * dt;
      const ny = tr.y + p.vy * dt;
      batch.transform[i] = { ...tr, x: nx, y: ny };

      if (p.kind === 'cannon_shell') {
        // Test against raiders
        for (const r of raiderList) {
          const hitR = r.radius + p.radius;
          if (distSq(nx, ny, r.x, r.y) <= hitR * hitR) {
            raiderHits.set(r.id, (raiderHits.get(r.id) ?? 0) + p.damage);
            commands.despawn(entity);
            events.feedback.emit({ kind: 'raider_hit', x: nx, y: ny, damage: p.damage });
            return;
          }
        }
        // Test against destructible rockfalls
        for (const rock of rockList) {
          const hitR = rock.radius + p.radius;
          if (distSq(nx, ny, rock.x, rock.y) <= hitR * hitR) {
            rockHits.set(rock.id, (rockHits.get(rock.id) ?? 0) + p.damage);
            commands.despawn(entity);
            events.feedback.emit({ kind: 'raider_hit', x: nx, y: ny, damage: p.damage });
            return;
          }
        }
      } else {
        // Raider projectile vs train hull
        if (nx >= trainMinX && nx <= trainMaxX && ny >= trainMinY && ny <= trainMaxY) {
          commands.despawn(entity);
          const localX = clamp(
            nx - tuning.world.trainCenterX,
            tuning.trainLayout.cars[0].minX + 12,
            tuning.trainLayout.cars[3].maxX - 12,
          );
          const localY = clamp(ny - train.trainY, -16, 16);
          const carIndex = getCarIndexForLocalX(tuning, localX);

          campaign = {
            ...campaign,
            hull: Math.max(0, campaign.hull - p.damage),
          };
          events.feedback.emit({
            kind: 'hull_impact',
            x: nx,
            y: ny,
            carIndex,
            damage: p.damage,
            major: p.kind === 'raider_shell',
          });
          blastLocations.push({ localX, localY });

          const armorReduction =
            (campaign.upgrades.armor - 1) * tuning.hull.breachChanceReductionPerArmorLevel;
          const rand = Random.draw(resources.rng);
          if (crisisCount < tuning.crew.maxActiveCrises) {
            const effBreach = Math.max(0.08, p.breachChance - armorReduction);
            const effFire = Math.max(0.1, p.fireChance - armorReduction * 0.5);
            if (rand.next() < effBreach) {
              commands.spawnIn(
                LegEntities,
                buildCrisisSpawnDraft(tuning, train.trainY, time, 'breach', carIndex, localX, localY),
              );
              crisisCount += 1;
            } else if (rand.next() < effFire) {
              commands.spawnIn(
                LegEntities,
                buildCrisisSpawnDraft(tuning, train.trainY, time, 'fire', carIndex, localX, localY),
              );
              events.feedback.emit({ kind: 'fire_ignited', x: nx, y: ny, carIndex });
              crisisCount += 1;
            }
          }
        }
      }
    });

    // Apply cannon damage to raiders
    if (raiderHits.size > 0) {
      for (const { count, entities, data, transform, visual } of queries.raiders.each()) {
        for (let i = 0; i < count; i++) {
          const id = entities[i]!;
          const dmg = raiderHits.get(id);
          if (dmg === undefined) continue;
          const r = data[i]!;
          const nextHp = Math.max(0, r.hp - dmg);
          if (nextHp <= 0) {
            const tr = transform[i]!;
            commands.despawn(id);
            campaign = {
              ...campaign,
              scrap: campaign.scrap + r.scrapBounty,
            };
            train = {
              ...train,
              legRaidersDestroyed: train.legRaidersDestroyed + 1,
              legScrapEarned: train.legScrapEarned + r.scrapBounty,
            };
            events.feedback.emit({
              kind: 'raider_destroyed',
              x: tr.x,
              y: tr.y,
              scrap: r.scrapBounty,
              raiderKind: r.kind,
            });
          } else {
            data[i] = { ...r, hp: nextHp };
            visual[i] = {
              ...visual[i]!,
              hpRatio: clamp(nextHp / r.maxHp, 0, 1),
              flashUntil: flashDeadline,
            };
          }
        }
      }
    }

    // Apply cannon damage to destructible rockfalls
    if (rockHits.size > 0) {
      for (const { count, entities, data, visual } of queries.trackEntities.each()) {
        for (let i = 0; i < count; i++) {
          const id = entities[i]!;
          const dmg = rockHits.get(id);
          if (dmg === undefined) continue;
          const te = data[i]!;
          const nextHp = Math.max(0, te.hp - dmg);
          if (nextHp <= 0) {
            commands.despawn(id);
          } else {
            data[i] = { ...te, hp: nextHp };
            visual[i] = {
              ...visual[i]!,
              hpRatio: clamp(nextHp / te.maxHp, 0, 1),
              flashUntil: flashDeadline,
            };
          }
        }
      }
    }

    // Apply blast splash damage to nearby awake crew
    if (blastLocations.length > 0) {
      const blastRadSq = 30 * 30;
      for (const { count, localPos, vitals, state, visual } of queries.crew.each()) {
        for (let i = 0; i < count; i++) {
          if (state[i]!._tag === 'Downed') continue;
          const pos = localPos[i]!;
          for (const blast of blastLocations) {
            if (distSq(pos.x, pos.y, blast.localX, blast.localY) <= blastRadSq) {
              const vit = vitals[i]!;
              vitals[i] = {
                ...vit,
                hp: Math.max(0, vit.hp - tuning.crew.raiderBlastCrewDamage),
              };
              visual[i] = { ...visual[i]!, flashUntil: flashDeadline };
              break;
            }
          }
        }
      }
    }

    resources.train.set(train);
    resources.campaign.set(campaign);
  },
);
