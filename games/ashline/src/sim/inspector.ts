import { Clock } from 'brought/core';
import type {
  CarIndex,
  CarryItem,
  ContextPromptCode,
  CrewRole,
  CrewSlot,
  CrisisKind,
  LaneIndex,
  StationId,
  ThrottleNotch,
  TownId,
  WreckCause,
} from '../data/schemas.ts';
import {
  distSq,
  findLegById,
  findOccupiedStation,
  findOutgoingLegs,
  findTownById,
  type RouteLegView,
  type TownView,
} from './helpers.ts';
import {
  BotOrder,
  CampaignState,
  CrewCarry,
  CrewIdentity,
  CrewLocalPos,
  CrewState,
  CrewTag,
  CrewVitals,
  CrisisData,
  CrisisTag,
  Frontier,
  Game,
  GameFlow,
  RaiderData,
  RaiderTag,
  Settings,
  StationOccupancy,
  Time,
  TrackEntityData,
  TrackEntityTag,
  TrainState,
  Transform2D,
  Tuning,
  type HarpoonState,
  type SettingsData,
  type StationOccupancyData,
  type TownProsperityMap,
  type UpgradesState,
} from './schema.ts';

export interface CrewSnapshotView {
  readonly id: number;
  readonly slot: CrewSlot;
  readonly role: CrewRole;
  readonly isPlayer: boolean;
  readonly localX: number;
  readonly localY: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly carried: CarryItem;
  readonly stateTag: 'Idle' | 'Moving' | 'Operating' | 'Working' | 'Downed';
  readonly operatingStation: StationId | null;
  readonly hasOrder: boolean;
  readonly orderStation: StationId | null;
  readonly reviveProgress: number;
}

export interface CrisisSnapshotView {
  readonly id: number;
  readonly kind: CrisisKind;
  readonly carIndex: CarIndex;
  readonly localX: number;
  readonly localY: number;
  readonly progress: number;
}

export interface ViewStateSnapshot {
  readonly step: number;
  readonly elapsed: number;
  readonly flow: 'Title' | 'RouteMap' | 'Running' | 'Workshop' | 'Paused' | 'Wrecked';
  readonly wreckCause: WreckCause | null;
  readonly campaign: {
    readonly currentTownId: TownId;
    readonly currentTownName: string;
    readonly selectedLegId: string;
    readonly scrap: number;
    readonly fuel: number;
    readonly maxFuel: number;
    readonly hull: number;
    readonly maxHull: number;
    readonly upgrades: UpgradesState;
    readonly townProsperity: TownProsperityMap;
    readonly legsCompleted: number;
    readonly totalRaidersDestroyed: number;
    readonly totalSalvageSnagged: number;
    readonly frontierConnected: boolean;
    readonly lastArrivalTownId: TownId | null;
    readonly lastRewardScrap: number;
    readonly lastRewardFuel: number;
  };
  readonly frontier: {
    readonly towns: readonly TownView[];
    readonly outgoingLegs: readonly RouteLegView[];
  };
  readonly train: {
    readonly activeLegId: string;
    readonly activeLegName: string;
    readonly destinationTownName: string;
    readonly lane: LaneIndex;
    readonly trainY: number;
    readonly prevTrainY: number;
    readonly throttle: ThrottleNotch;
    readonly speedWorldPerSec: number;
    readonly steamPressure: number;
    readonly maxSteam: number;
    readonly boilerHeat: number;
    readonly meltdownRemainingSec: number | null;
    readonly distanceMeters: number;
    readonly prevDistanceMeters: number;
    readonly targetDistanceMeters: number;
    readonly turretAimAngle: number;
    readonly harpoonAimAngle: number;
    readonly harpoonState: HarpoonState;
    readonly harpoonProgress: number;
    readonly ventingActive: boolean;
    readonly legRaidersDestroyed: number;
    readonly legSalvageSnagged: number;
    readonly legScrapEarned: number;
  };
  readonly occupancy: StationOccupancyData;
  readonly crew: readonly CrewSnapshotView[];
  readonly crises: readonly CrisisSnapshotView[];
  readonly activeFires: number;
  readonly activeBreaches: number;
  readonly activeRaiders: number;
  readonly activeTrackEntities: number;
  readonly settings: SettingsData;
  readonly contextPromptCode: ContextPromptCode;
}

export const InspectViewState = Game.Inspector(
  'Ashline/InspectViewState',
  {
    resources: {
      time: Game.System.readResource(Time),
      tuning: Game.System.readResource(Tuning),
      frontier: Game.System.readResource(Frontier),
      campaign: Game.System.readResource(CampaignState),
      train: Game.System.readResource(TrainState),
      occupancy: Game.System.readResource(StationOccupancy),
      settings: Game.System.readResource(Settings),
    },
    machines: {
      flow: Game.System.machine(GameFlow),
    },
    queries: {
      crew: Game.Query({
        selection: {
          identity: Game.Query.read(CrewIdentity),
          localPos: Game.Query.read(CrewLocalPos),
          vitals: Game.Query.read(CrewVitals),
          carry: Game.Query.read(CrewCarry),
          state: Game.Query.read(CrewState),
          order: Game.Query.read(BotOrder),
        },
        with: [CrewTag],
      }),
      crises: Game.Query({
        selection: {
          data: Game.Query.read(CrisisData),
        },
        with: [CrisisTag],
      }),
      raiders: Game.Query({
        selection: {
          data: Game.Query.read(RaiderData),
        },
        with: [RaiderTag, Transform2D.Transform],
      }),
      trackEntities: Game.Query({
        selection: {
          data: Game.Query.read(TrackEntityData),
        },
        with: [TrackEntityTag],
      }),
    },
  },
  ({ resources, machines, queries }): ViewStateSnapshot => {
    const time = resources.time.get();
    const tuning = resources.tuning.get();
    const frontier = resources.frontier.get();
    const campaign = resources.campaign.get();
    const train = resources.train.get();
    const occupancy = resources.occupancy.get();
    const settings = resources.settings.get();
    const flow = machines.flow.get();

    const currentTown = findTownById(frontier, campaign.currentTownId);
    const outgoingLegs = findOutgoingLegs(frontier, campaign.currentTownId);
    const activeLeg = findLegById(frontier, train.activeLegId);
    const destinationTown = findTownById(frontier, activeLeg.toTownId);

    const crewList: CrewSnapshotView[] = [];
    for (const {
      count,
      entities,
      identity,
      localPos,
      vitals,
      carry,
      state,
      order,
    } of queries.crew.each()) {
      for (let i = 0; i < count; i++) {
        const id = entities[i]!;
        const ident = identity[i]!;
        const pos = localPos[i]!;
        const vit = vitals[i]!;
        const car = carry[i]!;
        const st = state[i]!;
        const ord = order[i]!;
        crewList.push({
          id,
          slot: ident.slot,
          role: ident.role,
          isPlayer: ident.isPlayer,
          localX: pos.x,
          localY: pos.y,
          hp: vit.hp,
          maxHp: vit.maxHp,
          carried: car.item,
          stateTag: st._tag,
          operatingStation:
            st._tag === 'Operating' ? st.station : findOccupiedStation(occupancy, id),
          hasOrder: ord.kind !== 'none',
          orderStation: ord.kind === 'station' ? ord.station : null,
          reviveProgress: vit.reviveProgress,
        });
      }
    }
    crewList.sort((a, b) => a.slot - b.slot);

    const crisesList: CrisisSnapshotView[] = [];
    let activeFires = 0;
    let activeBreaches = 0;
    for (const { count, entities, data } of queries.crises.each()) {
      for (let i = 0; i < count; i++) {
        const c = data[i]!;
        if (c.kind === 'fire') activeFires += 1;
        else activeBreaches += 1;
        crisesList.push({
          id: entities[i]!,
          kind: c.kind,
          carIndex: c.carIndex,
          localX: c.localX,
          localY: c.localY,
          progress: c.progress,
        });
      }
    }

    const activeRaiders = queries.raiders.count();
    const activeTrackEntities = queries.trackEntities.count();

    let contextPromptCode: ContextPromptCode = 'none';
    const player = crewList.find((c) => c.isPlayer);
    if (flow._tag === 'Running' && player) {
      if (player.stateTag === 'Downed') {
        contextPromptCode = 'downed';
      } else if (player.operatingStation !== null) {
        switch (player.operatingStation) {
          case 'helm':
            contextPromptCode = 'operating_helm';
            break;
          case 'turret':
            contextPromptCode = 'operating_turret';
            break;
          case 'harpoon':
            contextPromptCode = 'operating_harpoon';
            break;
          case 'vent_valve':
            contextPromptCode = 'operating_vent';
            break;
          case 'furnace':
            contextPromptCode = 'operating_furnace';
            break;
          default:
            contextPromptCode = 'none';
            break;
        }
      } else {
        const reviveRadSq = tuning.crew.reviveRadius * tuning.crew.reviveRadius;
        const crisisRadSq = tuning.crew.crisisInteractRadius * tuning.crew.crisisInteractRadius;
        const nearDowned = crewList.some(
          (c) =>
            !c.isPlayer &&
            c.stateTag === 'Downed' &&
            distSq(player.localX, player.localY, c.localX, c.localY) <= reviveRadSq,
        );
        if (nearDowned) {
          contextPromptCode = 'revive_ally';
        } else {
          const nearCrisis = crisesList.find(
            (c) => distSq(player.localX, player.localY, c.localX, c.localY) <= crisisRadSq,
          );
          if (nearCrisis) {
            contextPromptCode = nearCrisis.kind === 'fire' ? 'extinguish_fire' : 'patch_breach';
          } else {
            const stations = tuning.trainLayout.stations;
            const checkStation = (id: StationId): boolean => {
              const s = stations[id];
              return distSq(player.localX, player.localY, s.x, s.y) <= s.radius * s.radius;
            };
            if (checkStation('coal_hopper')) {
              contextPromptCode = 'pickup_coal';
            } else if (checkStation('extinguisher_rack')) {
              contextPromptCode = 'pickup_extinguisher';
            } else if (checkStation('wrench_bench')) {
              contextPromptCode = 'pickup_wrench';
            } else if (checkStation('furnace')) {
              contextPromptCode =
                player.carried === 'coal' ? 'feed_furnace' : 'need_coal_for_furnace';
            } else if (checkStation('helm')) {
              contextPromptCode = 'enter_helm';
            } else if (checkStation('turret')) {
              contextPromptCode = 'enter_turret';
            } else if (checkStation('harpoon')) {
              contextPromptCode = 'enter_harpoon';
            } else if (checkStation('vent_valve')) {
              contextPromptCode = 'enter_vent';
            }
          }
        }
      }
    }

    const meltdownRemainingSec =
      train.meltdownAt !== null ? Clock.remaining(time, train.meltdownAt) / time.hz : null;

    let harpoonProgress = 0;
    if (train.harpoonState.active) {
      const rem = Clock.remaining(time, train.harpoonState.reelCompleteAt);
      harpoonProgress = Math.max(
        0,
        Math.min(1, 1 - rem / train.harpoonState.reelDurationSteps),
      );
    }

    return {
      step: time.step,
      elapsed: Clock.elapsed(time),
      flow: flow._tag,
      wreckCause: flow._tag === 'Wrecked' ? flow.cause : null,
      campaign: {
        currentTownId: campaign.currentTownId,
        currentTownName: currentTown.name,
        selectedLegId: campaign.selectedLegId,
        scrap: campaign.scrap,
        fuel: campaign.fuel,
        maxFuel: tuning.campaign.maxFuel,
        hull: campaign.hull,
        maxHull: campaign.maxHull,
        upgrades: campaign.upgrades,
        townProsperity: campaign.townProsperity,
        legsCompleted: campaign.legsCompleted,
        totalRaidersDestroyed: campaign.totalRaidersDestroyed,
        totalSalvageSnagged: campaign.totalSalvageSnagged,
        frontierConnected: campaign.frontierConnected,
        lastArrivalTownId: campaign.lastArrivalTownId,
        lastRewardScrap: campaign.lastRewardScrap,
        lastRewardFuel: campaign.lastRewardFuel,
      },
      frontier: {
        towns: frontier.towns,
        outgoingLegs,
      },
      train: {
        activeLegId: train.activeLegId,
        activeLegName: activeLeg.contractName,
        destinationTownName: destinationTown.name,
        lane: train.lane,
        trainY: train.trainY,
        prevTrainY: train.prevTrainY,
        throttle: train.throttle,
        speedWorldPerSec: train.speedWorldPerSec,
        steamPressure: train.steamPressure,
        maxSteam: train.maxSteam,
        boilerHeat: train.boilerHeat,
        meltdownRemainingSec,
        distanceMeters: train.distanceMeters,
        prevDistanceMeters: train.prevDistanceMeters,
        targetDistanceMeters: train.targetDistanceMeters,
        turretAimAngle: train.turretAimAngle,
        harpoonAimAngle: train.harpoonAimAngle,
        harpoonState: train.harpoonState,
        harpoonProgress,
        ventingActive: train.ventingActive,
        legRaidersDestroyed: train.legRaidersDestroyed,
        legSalvageSnagged: train.legSalvageSnagged,
        legScrapEarned: train.legScrapEarned,
      },
      occupancy,
      crew: crewList,
      crises: crisesList,
      activeFires,
      activeBreaches,
      activeRaiders,
      activeTrackEntities,
      settings,
      contextPromptCode,
    };
  },
);
