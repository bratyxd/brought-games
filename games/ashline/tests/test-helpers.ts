import { Clock, Command, Debug, Events, HostClock, Inspector, createNoopAudioService } from 'brought/core';
import { stepFixedTicks } from 'brought/testing';
import { expect } from 'vitest';
import type { CarIndex, LaneIndex, RaiderKind, TrackEntityKind } from '../src/data/schemas.ts';
import {
  CampaignState,
  CrewIdentity,
  CrewLocalPos,
  CrewState,
  CrewTag,
  CrewVitals,
  CrisisData,
  CrisisRenderable,
  CrisisTag,
  CrisisVisual,
  Game,
  InspectViewState,
  LegEntities,
  RaiderData,
  RaiderRenderable,
  RaiderState,
  RaiderTag,
  RaiderVisual,
  Time,
  TrackEntityData,
  TrackEntityTag,
  TrackRenderable,
  TrackVisual,
  TrainState,
  Transform2D,
  Tuning,
  UiIntent,
  buildCrisisSpawnDraft,
  makeDuration,
  makeScriptedControls,
  makeSimulation,
  setup,
  transitionCrewToDowned,
  update,
  type CampaignStateData,
  type GameRuntime,
  type KeyboardTimeline,
  type TrainStateData,
} from '../src/sim/index.ts';

export function startTestLeg(options?: {
  readonly legId?: string;
  readonly seed?: number;
  readonly keyboard?: KeyboardTimeline;
}) {
  const audio = createNoopAudioService();
  const runtime = makeSimulation({
    seed: options?.seed ?? 0x2026,
    audio,
    controls: makeScriptedControls(options?.keyboard ?? []),
    debug: Debug.enable({ hostClock: HostClock.test() }),
  });
  expect(runtime.tick(setup).ok).toBe(true);
  Events.send(runtime, UiIntent, { kind: 'new_run' });
  expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
  if (options?.legId) {
    Events.send(runtime, UiIntent, { kind: 'select_leg', legId: options.legId });
  }
  Events.send(runtime, UiIntent, { kind: 'depart_leg' });
  expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
  return { runtime, audio };
}

const ReadTrainInspector = Game.Inspector(
  'Ashline/TestReadTrain',
  { resources: { train: Game.System.readResource(TrainState) } },
  ({ resources }) => resources.train.get(),
);

const ReadCampaignInspector = Game.Inspector(
  'Ashline/TestReadCampaign',
  { resources: { campaign: Game.System.readResource(CampaignState) } },
  ({ resources }) => resources.campaign.get(),
);

export function readTrainResource(runtime: GameRuntime): TrainStateData {
  return Inspector.run(runtime, ReadTrainInspector);
}

export function readCampaignResource(runtime: GameRuntime): CampaignStateData {
  return Inspector.run(runtime, ReadCampaignInspector);
}

function makePatchTrainSchedule(updater: (cur: TrainStateData) => TrainStateData) {
  const sys = Game.System(
    'Ashline/TestPatchTrain',
    { resources: { train: Game.System.writeResource(TrainState) } },
    ({ resources }) => {
      resources.train.set(updater(resources.train.get()));
    },
  );
  return Game.Schedule(sys);
}

function makePatchCampaignSchedule(updater: (cur: CampaignStateData) => CampaignStateData) {
  const sys = Game.System(
    'Ashline/TestPatchCampaign',
    { resources: { campaign: Game.System.writeResource(CampaignState) } },
    ({ resources }) => {
      resources.campaign.set(updater(resources.campaign.get()));
    },
  );
  return Game.Schedule(sys);
}

export function patchTrainResource(
  runtime: GameRuntime,
  updater: (cur: TrainStateData) => TrainStateData,
): void {
  const res = runtime.tick(makePatchTrainSchedule(updater));
  expect(res.ok).toBe(true);
}

export function patchCampaignResource(
  runtime: GameRuntime,
  updater: (cur: CampaignStateData) => CampaignStateData,
): void {
  const res = runtime.tick(makePatchCampaignSchedule(updater));
  expect(res.ok).toBe(true);
}

function makeSpawnCrisisSchedule(
  kind: 'fire' | 'breach',
  carIndex: CarIndex,
  localX: number,
  localY: number,
) {
  const sys = Game.System(
    'Ashline/TestSpawnCrisis',
    {
      resources: {
        time: Game.System.readResource(Time),
        tuning: Game.System.readResource(Tuning),
        train: Game.System.readResource(TrainState),
      },
      commands: Command.allow(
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
    ({ resources, commands }) => {
      commands.spawnIn(
        LegEntities,
        buildCrisisSpawnDraft(
          resources.tuning.get(),
          resources.train.get().trainY,
          resources.time.get(),
          kind,
          carIndex,
          localX,
          localY,
        ),
      );
    },
  );
  return Game.Schedule(sys, Game.Schedule.applyDeferred());
}

export function spawnTestCrisis(
  runtime: GameRuntime,
  kind: 'fire' | 'breach',
  carIndex: CarIndex,
  localX: number,
  localY: number,
): void {
  const res = runtime.tick(makeSpawnCrisisSchedule(kind, carIndex, localX, localY));
  expect(res.ok).toBe(true);
}

function makeSpawnTrackEntitySchedule(kind: TrackEntityKind, lane: LaneIndex, worldX: number) {
  const sys = Game.System(
    'Ashline/TestSpawnTrackEntity',
    {
      resources: { tuning: Game.System.readResource(Tuning) },
      commands: Command.allow(
        Command.spawns(
          TrackEntityTag,
          TrackEntityData,
          Transform2D.Transform,
          Transform2D.PreviousTransform,
          TrackRenderable,
          TrackVisual,
        ),
      ),
    },
    ({ resources, commands }) => {
      const tuning = resources.tuning.get();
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

      commands.spawnIn(
        LegEntities,
        Game.Command.spawn(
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
        ),
      );
    },
  );
  return Game.Schedule(sys, Game.Schedule.applyDeferred());
}

export function spawnTestTrackEntity(
  runtime: GameRuntime,
  kind: TrackEntityKind,
  lane: LaneIndex,
  worldX: number,
): void {
  const res = runtime.tick(makeSpawnTrackEntitySchedule(kind, lane, worldX));
  expect(res.ok).toBe(true);
}

function makeSpawnRaiderSchedule(
  kind: RaiderKind,
  flank: 'top' | 'bottom',
  worldX: number,
  worldY?: number,
) {
  const sys = Game.System(
    'Ashline/TestSpawnRaider',
    {
      resources: {
        time: Game.System.readResource(Time),
        tuning: Game.System.readResource(Tuning),
      },
      commands: Command.allow(
        Command.spawns(
          RaiderTag,
          RaiderData,
          RaiderState,
          Transform2D.Transform,
          Transform2D.PreviousTransform,
          RaiderRenderable,
          RaiderVisual,
        ),
      ),
    },
    ({ resources, commands }) => {
      const tuning = resources.tuning.get();
      const time = resources.time.get();
      const y =
        worldY ??
        (flank === 'top' ? tuning.world.raiderTopFlankY : tuning.world.raiderBottomFlankY);
      const transform = { x: worldX, y, rotation: 0, scaleX: 1, scaleY: 1 };
      const isSkiff = kind === 'skiff';
      const hp = isSkiff ? tuning.enemiesAndLoot.skiffHp : tuning.enemiesAndLoot.gunTruckHp;
      const radius = isSkiff
        ? tuning.enemiesAndLoot.skiffRadius
        : tuning.enemiesAndLoot.gunTruckRadius;
      const bounty = isSkiff
        ? tuning.enemiesAndLoot.skiffScrapBounty
        : tuning.enemiesAndLoot.gunTruckScrapBounty;
      const cd = isSkiff
        ? tuning.enemiesAndLoot.skiffFireCooldownSec
        : tuning.enemiesAndLoot.gunTruckFireCooldownSec;

      commands.spawnIn(
        LegEntities,
        Game.Command.spawn(
          [RaiderTag, {}],
          [
            RaiderData,
            {
              kind,
              flank,
              desiredX: worldX,
              hp,
              maxHp: hp,
              radius,
              nextFireAt: Clock.deadline(time, makeDuration(cd)),
              scrapBounty: bounty,
            },
          ],
          [RaiderState, { _tag: 'Flanking' }],
          [Transform2D.Transform, transform],
          [Transform2D.PreviousTransform, transform],
          [RaiderRenderable, { kind }],
          [RaiderVisual, { hpRatio: 1, flashUntil: null, aimAngle: 0 }],
        ),
      );
    },
  );
  return Game.Schedule(sys, Game.Schedule.applyDeferred());
}

export function spawnTestRaider(
  runtime: GameRuntime,
  kind: RaiderKind,
  flank: 'top' | 'bottom',
  worldX: number,
  worldY?: number,
): void {
  const res = runtime.tick(makeSpawnRaiderSchedule(kind, flank, worldX, worldY));
  expect(res.ok).toBe(true);
}

function makeDownBotsSchedule(slots: readonly (1 | 2 | 3)[]) {
  const sys = Game.System(
    'Ashline/TestDownBots',
    {
      queries: {
        crew: Game.Query({
          selection: {
            identity: Game.Query.read(CrewIdentity),
            vitals: Game.Query.write(CrewVitals),
            state: Game.Query.write(CrewState),
          },
          with: [CrewTag],
        }),
      },
    },
    ({ queries }) => {
      for (const { count, identity, vitals, state } of queries.crew.each()) {
        for (let i = 0; i < count; i++) {
          const slot = identity[i]!.slot;
          if (slot !== 0 && slots.includes(slot)) {
            vitals[i] = { ...vitals[i]!, hp: 0, reviveProgress: 0 };
            transitionCrewToDowned(state, i);
          }
        }
      }
    },
  );
  return Game.Schedule(sys);
}

export function downBots(runtime: GameRuntime, slots: readonly (1 | 2 | 3)[] = [1, 2, 3]): void {
  const res = runtime.tick(makeDownBotsSchedule(slots));
  expect(res.ok).toBe(true);
}

export function getView(runtime: GameRuntime) {
  return Inspector.run(runtime, InspectViewState);
}
