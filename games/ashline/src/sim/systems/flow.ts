import { Clock, Command, type Entity } from 'brought/core';
import { InputCapture } from '@typeonce/ritmo-browser';
import type { CarIndex, CrewRole, CrewSlot } from '../../data/schemas.ts';
import {
  clamp,
  createEmptyOccupancy,
  createInitialCampaignState,
  createInitialTrainState,
  findLegById,
  findOutgoingLegs,
  getDiscountedCost,
  getMaxHull,
  getTrainLocalToWorld,
  getUpgradeBaseCost,
  ignoreTransitionResult,
  type TuningView,
} from '../helpers.ts';
import {
  AudioServiceDesc,
  BotOrder,
  CampaignState,
  ControlsInput,
  CrewCarry,
  CrewIdentity,
  CrewLocalPos,
  CrewRenderable,
  CrewState,
  CrewTag,
  CrewVisual,
  CrewVitals,
  FeedbackEvent,
  Frontier,
  Game,
  GameFlow,
  Input,
  LegEntities,
  PointerAim,
  Settings,
  StationOccupancy,
  Time,
  TrainState,
  Transform2D,
  Tuning,
  UiIntent,
  isNotRunning,
} from '../schema.ts';

export const CaptureInput = InputCapture.system(Game, {
  name: 'Ashline/CaptureInput',
  source: ControlsInput,
  resource: Input,
});

export const AdvanceTime = Clock.system(Game, {
  name: 'Ashline/AdvanceTime',
  resource: Time,
  hold: [isNotRunning],
});

interface CrewSpawnSpec {
  readonly slot: CrewSlot;
  readonly role: CrewRole;
  readonly isPlayer: boolean;
  readonly localX: number;
  readonly localY: number;
}

const CREW_SPAWN_SPECS: readonly CrewSpawnSpec[] = [
  { slot: 0, role: 'conductor', isPlayer: true, localX: 132, localY: 0 },
  { slot: 1, role: 'stoker', isPlayer: false, localX: -6, localY: 8 },
  { slot: 2, role: 'gunner', isPlayer: false, localX: -164, localY: 0 },
  { slot: 3, role: 'fixer', isPlayer: false, localX: -316, localY: -2 },
];

export function buildCrewSpawnDraft(
  tuning: TuningView,
  trainY: number,
  spec: CrewSpawnSpec,
) {
  const world = getTrainLocalToWorld(tuning, trainY, spec.localX, spec.localY);
  const transform = { x: world.x, y: world.y, rotation: 0, scaleX: 1, scaleY: 1 };
  const maxHp = tuning.crew.crewMaxHp;
  return Game.Command.spawn(
    [CrewTag, {}],
    [CrewIdentity, { slot: spec.slot, role: spec.role, isPlayer: spec.isPlayer }],
    [CrewLocalPos, { x: spec.localX, y: spec.localY, facingX: 1, facingY: 0 }],
    [CrewVitals, { hp: maxHp, maxHp, reviveProgress: 0 }],
    [CrewCarry, { item: 'none' }],
    [CrewState, { _tag: 'Idle' }],
    [BotOrder, { kind: 'none' }],
    [Transform2D.Transform, transform],
    [Transform2D.PreviousTransform, transform],
    [CrewRenderable, { role: spec.role }],
    [
      CrewVisual,
      {
        carried: 'none',
        stateTag: 'Idle',
        hpRatio: 1,
        flashUntil: null,
        walkPhase: 0,
        hasOrder: false,
        reviveProgress: 0,
      },
    ],
  );
}

export const InitCampaign = Game.System(
  'Ashline/InitCampaign',
  {
    resources: {
      tuning: Game.System.readResource(Tuning),
      frontier: Game.System.readResource(Frontier),
      campaign: Game.System.writeResource(CampaignState),
      settings: Game.System.readResource(Settings),
    },
    services: {
      audio: Game.System.service(AudioServiceDesc),
    },
  },
  ({ resources, services }) => {
    const campaign = resources.campaign.get();
    const frontier = resources.frontier.get();
    const outgoing = findOutgoingLegs(frontier, campaign.currentTownId);
    const hasSelected = outgoing.some((leg) => leg.id === campaign.selectedLegId);
    if (!hasSelected && outgoing[0]) {
      resources.campaign.set({
        ...campaign,
        selectedLegId: outgoing[0].id,
      });
    }
    services.audio.setMuted('master', resources.settings.get().muted);
  },
);

export const HandleFlowAndIntents = Game.System(
  'Ashline/HandleFlowAndIntents',
  {
    resources: {
      time: Game.System.readResource(Time),
      tuning: Game.System.readResource(Tuning),
      frontier: Game.System.readResource(Frontier),
      input: Game.System.readResource(Input),
      campaign: Game.System.writeResource(CampaignState),
      train: Game.System.writeResource(TrainState),
      occupancy: Game.System.writeResource(StationOccupancy),
      settings: Game.System.writeResource(Settings),
      pointer: Game.System.writeResource(PointerAim),
    },
    machines: {
      flow: Game.System.machine(GameFlow),
    },
    nextMachines: {
      flow: Game.System.nextState(GameFlow),
    },
    events: {
      intents: Game.System.readEvent(UiIntent),
      feedback: Game.System.writeEvent(FeedbackEvent),
    },
    services: {
      audio: Game.System.service(AudioServiceDesc),
    },
    commands: Command.allow(
      Command.despawnsScope(LegEntities),
      Command.spawns(
        CrewTag,
        CrewIdentity,
        CrewLocalPos,
        CrewVitals,
        CrewCarry,
        CrewState,
        BotOrder,
        Transform2D.Transform,
        Transform2D.PreviousTransform,
        CrewRenderable,
        CrewVisual,
      ),
    ),
  },
  ({ resources, machines, nextMachines, events, services, commands }) => {
    const tuning = resources.tuning.get();
    const frontier = resources.frontier.get();
    const time = resources.time.get();
    const input = resources.input.get();
    const flow = machines.flow.get();

    // Clear one-tick firePressed edge before reading this tick's pointer updates.
    const prevPointer = resources.pointer.get();
    if (prevPointer.firePressed) {
      resources.pointer.set({ ...prevPointer, firePressed: false });
    }

    const spawnCrew = (trainY: number) => {
      for (const spec of CREW_SPAWN_SPECS) {
        commands.spawnIn(LegEntities, buildCrewSpawnDraft(tuning, trainY, spec));
      }
    };

    const startLegFromRouteMap = () => {
      const campaign = resources.campaign.get();
      const outgoing = findOutgoingLegs(frontier, campaign.currentTownId);
      const leg =
        outgoing.find((item) => item.id === campaign.selectedLegId) ??
        outgoing[0] ??
        findLegById(frontier, campaign.selectedLegId);

      const updatedCampaign = {
        ...campaign,
        selectedLegId: leg.id,
        legStartScrap: campaign.scrap,
        legStartFuel: campaign.fuel,
        legStartHull: campaign.hull,
      };
      resources.campaign.set(updatedCampaign);

      const nextTrain = createInitialTrainState(
        tuning,
        frontier,
        leg.id,
        updatedCampaign.upgrades,
        time,
      );
      resources.train.set(nextTrain);
      resources.occupancy.set(createEmptyOccupancy());
      commands.despawnScope(LegEntities);
      spawnCrew(nextTrain.trainY);

      ignoreTransitionResult(nextMachines.flow.transition({ from: 'RouteMap', to: 'Running' }));
      events.feedback.emit({ kind: 'whistle' });
      events.feedback.emit({ kind: 'autosave_ready' });
    };

    const retryCurrentLeg = (fromState: 'Wrecked' | 'Paused') => {
      const campaign = resources.campaign.get();
      const activeLegId = resources.train.get().activeLegId;
      const restoredHull = clamp(
        campaign.legStartHull > 0 ? campaign.legStartHull : campaign.maxHull,
        1,
        campaign.maxHull,
      );
      const updatedCampaign = {
        ...campaign,
        scrap: campaign.legStartScrap,
        fuel: campaign.legStartFuel,
        hull: restoredHull,
      };
      resources.campaign.set(updatedCampaign);

      const nextTrain = createInitialTrainState(
        tuning,
        frontier,
        activeLegId,
        updatedCampaign.upgrades,
        time,
      );
      resources.train.set(nextTrain);
      resources.occupancy.set(createEmptyOccupancy());
      commands.despawnScope(LegEntities);
      spawnCrew(nextTrain.trainY);

      ignoreTransitionResult(nextMachines.flow.transition({ from: fromState, to: 'Running' }));
      events.feedback.emit({ kind: 'whistle' });
    };

    const openRouteMapFrom = (fromState: 'Title' | 'Workshop' | 'Paused' | 'Wrecked') => {
      const campaign = resources.campaign.get();
      const outgoing = findOutgoingLegs(frontier, campaign.currentTownId);
      const selectedLegId = outgoing.some((leg) => leg.id === campaign.selectedLegId)
        ? campaign.selectedLegId
        : (outgoing[0]?.id ?? frontier.legs[0]!.id);
      resources.campaign.set({ ...campaign, selectedLegId });
      if (fromState === 'Paused' || fromState === 'Wrecked') {
        commands.despawnScope(LegEntities);
        resources.occupancy.set(createEmptyOccupancy());
      }
      ignoreTransitionResult(nextMachines.flow.transition({ from: fromState, to: 'RouteMap' }));
      events.feedback.emit({ kind: 'ui_click' });
    };

    const returnTitleFrom = (fromState: 'RouteMap' | 'Workshop' | 'Paused' | 'Wrecked') => {
      commands.despawnScope(LegEntities);
      resources.occupancy.set(createEmptyOccupancy());
      ignoreTransitionResult(nextMachines.flow.transition({ from: fromState, to: 'Title' }));
      events.feedback.emit({ kind: 'ui_click' });
    };

    const toggleMute = () => {
      const cur = resources.settings.get();
      const nextMuted = !cur.muted;
      resources.settings.set({ ...cur, muted: nextMuted });
      services.audio.setMuted('master', nextMuted);
      events.feedback.emit({ kind: 'ui_click' });
    };

    const toggleReducedMotion = () => {
      const cur = resources.settings.get();
      resources.settings.set({ ...cur, reducedMotion: !cur.reducedMotion });
      events.feedback.emit({ kind: 'ui_click' });
    };

    // Global hotkeys
    if (input.actions.mute.pressed) {
      toggleMute();
    }
    if (input.actions.reducedMotion.pressed) {
      toggleReducedMotion();
    }
    if (input.actions.pause.pressed) {
      if (flow._tag === 'Running') {
        ignoreTransitionResult(nextMachines.flow.transition({ from: 'Running', to: 'Paused' }));
        events.feedback.emit({ kind: 'ui_click' });
      } else if (flow._tag === 'Paused') {
        ignoreTransitionResult(nextMachines.flow.transition({ from: 'Paused', to: 'Running' }));
        events.feedback.emit({ kind: 'ui_click' });
      }
    }

    // Keyboard Enter or Gamepad South (A) confirm on menu/modal screens
    const confirmPressed =
      input.actions.confirm.pressed ||
      (flow._tag !== 'Running' && flow._tag !== 'Paused' && input.actions.primary.pressed);
    if (confirmPressed) {
      if (flow._tag === 'Title') {
        const fresh = createInitialCampaignState(tuning, frontier);
        resources.campaign.set(fresh);
        commands.despawnScope(LegEntities);
        resources.occupancy.set(createEmptyOccupancy());
        ignoreTransitionResult(nextMachines.flow.transition({ from: 'Title', to: 'RouteMap' }));
        events.feedback.emit({ kind: 'ui_click' });
      } else if (flow._tag === 'RouteMap') {
        startLegFromRouteMap();
      } else if (flow._tag === 'Workshop') {
        openRouteMapFrom('Workshop');
      } else if (flow._tag === 'Wrecked') {
        retryCurrentLeg('Wrecked');
      }
    }

    // Process host UI intents
    if (events.intents.lagged()) {
      // Intents stream lagged; still drain remaining recent intents safely.
    }
    for (const intent of events.intents.all()) {
      switch (intent.kind) {
        case 'set_pointer_aim': {
          resources.pointer.set({
            worldX: intent.worldX,
            worldY: intent.worldY,
            active: intent.active,
            fireHeld: intent.fireHeld,
            firePressed: intent.firePressed,
          });
          break;
        }
        case 'toggle_mute': {
          toggleMute();
          break;
        }
        case 'toggle_reduced_motion': {
          toggleReducedMotion();
          break;
        }
        case 'new_run': {
          const fresh = createInitialCampaignState(tuning, frontier);
          resources.campaign.set(fresh);
          commands.despawnScope(LegEntities);
          resources.occupancy.set(createEmptyOccupancy());
          if (flow._tag === 'Title') {
            ignoreTransitionResult(nextMachines.flow.transition({ from: 'Title', to: 'RouteMap' }));
          } else if (flow._tag === 'Workshop') {
            ignoreTransitionResult(nextMachines.flow.transition({ from: 'Workshop', to: 'RouteMap' }));
          } else if (flow._tag === 'Wrecked') {
            ignoreTransitionResult(nextMachines.flow.transition({ from: 'Wrecked', to: 'RouteMap' }));
          } else if (flow._tag === 'Paused') {
            ignoreTransitionResult(nextMachines.flow.transition({ from: 'Paused', to: 'RouteMap' }));
          }
          events.feedback.emit({ kind: 'ui_click' });
          break;
        }
        case 'select_leg': {
          if (flow._tag === 'RouteMap') {
            const campaign = resources.campaign.get();
            const outgoing = findOutgoingLegs(frontier, campaign.currentTownId);
            if (outgoing.some((leg) => leg.id === intent.legId)) {
              resources.campaign.set({ ...campaign, selectedLegId: intent.legId });
              events.feedback.emit({ kind: 'ui_click' });
            }
          }
          break;
        }
        case 'depart_leg': {
          if (flow._tag === 'RouteMap') {
            startLegFromRouteMap();
          }
          break;
        }
        case 'toggle_pause': {
          if (flow._tag === 'Running') {
            ignoreTransitionResult(nextMachines.flow.transition({ from: 'Running', to: 'Paused' }));
            events.feedback.emit({ kind: 'ui_click' });
          } else if (flow._tag === 'Paused') {
            ignoreTransitionResult(nextMachines.flow.transition({ from: 'Paused', to: 'Running' }));
            events.feedback.emit({ kind: 'ui_click' });
          }
          break;
        }
        case 'retry_leg': {
          if (flow._tag === 'Wrecked' || flow._tag === 'Paused') {
            retryCurrentLeg(flow._tag);
          }
          break;
        }
        case 'open_route_map': {
          if (
            flow._tag === 'Title' ||
            flow._tag === 'Workshop' ||
            flow._tag === 'Paused' ||
            flow._tag === 'Wrecked'
          ) {
            openRouteMapFrom(flow._tag);
          }
          break;
        }
        case 'return_title': {
          if (
            flow._tag === 'RouteMap' ||
            flow._tag === 'Workshop' ||
            flow._tag === 'Paused' ||
            flow._tag === 'Wrecked'
          ) {
            returnTitleFrom(flow._tag);
          }
          break;
        }
        case 'buy_repair_hull': {
          if (flow._tag === 'Workshop') {
            const campaign = resources.campaign.get();
            const prosperity = campaign.townProsperity[campaign.currentTownId];
            const cost = getDiscountedCost(tuning.campaign.repairHullCost, prosperity, tuning);
            if (campaign.hull < campaign.maxHull && campaign.scrap >= cost) {
              resources.campaign.set({
                ...campaign,
                scrap: campaign.scrap - cost,
                hull: Math.min(campaign.maxHull, campaign.hull + tuning.campaign.repairHullAmount),
              });
              events.feedback.emit({ kind: 'upgrade_bought', item: 'repair_hull', cost });
              events.feedback.emit({ kind: 'autosave_ready' });
            }
          }
          break;
        }
        case 'buy_fuel': {
          if (flow._tag === 'Workshop') {
            const campaign = resources.campaign.get();
            const prosperity = campaign.townProsperity[campaign.currentTownId];
            const cost = getDiscountedCost(tuning.campaign.buyFuelCost, prosperity, tuning);
            if (campaign.fuel < tuning.campaign.maxFuel && campaign.scrap >= cost) {
              resources.campaign.set({
                ...campaign,
                scrap: campaign.scrap - cost,
                fuel: Math.min(
                  tuning.campaign.maxFuel,
                  campaign.fuel + tuning.campaign.buyFuelAmount,
                ),
              });
              events.feedback.emit({ kind: 'upgrade_bought', item: 'buy_fuel', cost });
              events.feedback.emit({ kind: 'autosave_ready' });
            }
          }
          break;
        }
        case 'buy_upgrade': {
          if (flow._tag === 'Workshop') {
            const campaign = resources.campaign.get();
            const curLevel = campaign.upgrades[intent.upgrade];
            const baseCost = getUpgradeBaseCost(intent.upgrade, curLevel, tuning);
            if (baseCost !== null) {
              const prosperity = campaign.townProsperity[campaign.currentTownId];
              const cost = getDiscountedCost(baseCost, prosperity, tuning);
              if (campaign.scrap >= cost) {
                const nextUpgrades = {
                  ...campaign.upgrades,
                  [intent.upgrade]: curLevel + 1,
                };
                const nextMaxHull = getMaxHull(tuning, nextUpgrades);
                const hullBonus = nextMaxHull - campaign.maxHull;
                resources.campaign.set({
                  ...campaign,
                  scrap: campaign.scrap - cost,
                  upgrades: nextUpgrades,
                  maxHull: nextMaxHull,
                  hull: Math.min(nextMaxHull, campaign.hull + hullBonus),
                });
                events.feedback.emit({ kind: 'upgrade_bought', item: intent.upgrade, cost });
                events.feedback.emit({ kind: 'autosave_ready' });
              }
            }
          }
          break;
        }
        case 'rally_bot': {
          // Handled during Running by HandleRallyOrders in crew.ts
          break;
        }
      }
    }
  },
);

export type SpawnedCrewId = Entity.EntityId<typeof Game>;
export type CarIndexType = CarIndex;
