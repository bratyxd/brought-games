import { Clock, Command, Condition, Random } from '@typeonce/ritmo';
import { InputCapture } from '@typeonce/ritmo-browser';
import type { Transform2DData } from 'brought/core';
import { Input, KeyboardInput } from './controls.ts';
import {
  DieActor,
  type DieSlot,
  DieVisual,
  type DieVisualData,
  FlowIntent,
  Game,
  GameFlow,
  type GameFlowState,
  type LaneId,
  LaneToken,
  type LaneTokenData,
  MatchState,
  type MatchStateData,
  Rng,
  type SeatState,
  SfxEvent,
  type Side,
  Time,
  Transform2DFrag,
  Tuning,
  TurnEvent,
  TurnIntent,
  TurnPhase,
  type TurnPhaseState,
  TurnState,
  type TurnStateData,
  UiToggleEvent,
} from './schema.ts';
import type { BoardTuning, TuningData } from './tuning.ts';

export function initialSeatState(tuning: TuningData): SeatState {
  return {
    bankedGold: 0,
    lockedTier: 0,
    shield: 0,
    luckyCoins: tuning.startingLuckyCoins,
    raidsDealt: 0,
    bustCount: 0,
    crownSweeps: 0,
  };
}

export function initialMatchState(tuning: TuningData, matchIndex = 1): MatchStateData {
  return {
    player: initialSeatState(tuning),
    ai: initialSeatState(tuning),
    matchIndex,
  };
}

export function initialTurnState(
  activeSide: Side = 'player',
  turnNumber = 1,
): TurnStateData {
  return {
    activeSide,
    turnNumber,
    claimedFaces: [],
    pendingVault: 0,
    vaultCount: 0,
    pendingWard: 0,
    wardCount: 0,
    pendingRaid: 0,
    raidCount: 0,
    coinUsedThisRoll: false,
    rollSerial: 0,
    aiNextActionAt: null,
    lastSummary: null,
  };
}

export function dieRestTransform(slot: DieSlot, board: BoardTuning): Transform2DData {
  return {
    x: slot === 0 ? -board.dieSpacingX * 0.5 : board.dieSpacingX * 0.5,
    y: board.dieTrayY,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
  };
}

export function hiddenDieVisual(): DieVisualData {
  return {
    face: 1,
    visible: false,
    valid: false,
    selected: false,
    isDoubles: false,
    ownerSide: 'player',
    rollSerial: 0,
  };
}

export const CaptureInput = InputCapture.system(Game, {
  name: 'Game/CaptureInput',
  source: KeyboardInput,
  resource: Input,
});

export const AdvanceTime = Clock.system(Game, {
  name: 'Game/AdvanceTime',
  resource: Time,
  hold: [Condition.not(Condition.inState(GameFlow, 'Playing'))],
});

export const SpawnTabletopActors = Game.System(
  'Game/SpawnTabletopActors',
  {
    resources: {
      tuning: Game.System.readResource(Tuning),
    },
    commands: Command.allow(
      Command.spawns(
        DieActor,
        DieVisual,
        Transform2DFrag.Transform2D,
        Transform2DFrag.PreviousTransform2D,
      ),
    ),
  },
  ({ resources, commands }) => {
    const board = resources.tuning.get().board;
    const slots: readonly DieSlot[] = [0, 1];
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i]!;
      const pos = dieRestTransform(slot, board);
      commands.spawn(
        Game.Command.spawn(
          [DieActor, { slot }],
          [DieVisual, hiddenDieVisual()],
          [Transform2DFrag.Transform2D, pos],
          [Transform2DFrag.PreviousTransform2D, pos],
        ),
      );
    }
  },
);

export const TranslateKeyboardIntents = Game.System(
  'Game/TranslateKeyboardIntents',
  {
    resources: {
      input: Game.System.thisTick(Game.System.readResource(Input)),
      turn: Game.System.readResource(TurnState),
      match: Game.System.readResource(MatchState),
    },
    machines: {
      flow: Game.System.machine(GameFlow),
      turnPhase: Game.System.machine(TurnPhase),
    },
    events: {
      flowIntent: Game.System.writeEvent(FlowIntent),
      turnIntent: Game.System.writeEvent(TurnIntent),
      uiToggle: Game.System.writeEvent(UiToggleEvent),
    },
  },
  ({ resources, machines, events }) => {
    const { actions } = resources.input.get();

    if (actions.mute.pressed) {
      events.uiToggle.emit({ _tag: 'ToggleMute' });
    }
    if (actions.reducedMotion.pressed) {
      events.uiToggle.emit({ _tag: 'ToggleReducedMotion' });
    }

    const flow = machines.flow.get();

    if (flow._tag === 'Title') {
      if (actions.primary.pressed) {
        events.flowIntent.emit({ _tag: 'StartGame' });
      }
      return;
    }

    if (flow._tag === 'Paused') {
      if (actions.pause.pressed) {
        events.flowIntent.emit({ _tag: 'TogglePause' });
      } else if (actions.restart.pressed) {
        events.flowIntent.emit({ _tag: 'RestartGame' });
      }
      return;
    }

    if (flow._tag === 'GameOver') {
      if (actions.primary.pressed || actions.restart.pressed) {
        events.flowIntent.emit({ _tag: 'RestartGame' });
      }
      return;
    }

    // Playing state
    if (actions.pause.pressed) {
      events.flowIntent.emit({ _tag: 'TogglePause' });
      return;
    }
    if (actions.restart.pressed) {
      events.flowIntent.emit({ _tag: 'RestartGame' });
      return;
    }

    const turn = resources.turn.get();
    if (turn.activeSide !== 'player') {
      return;
    }

    const phase = machines.turnPhase.get();
    const playerSeat = resources.match.get().player;
    const canSpendCoin = !turn.coinUsedThisRoll && playerSeat.luckyCoins > 0;

    if (phase._tag === 'ReadyToRoll') {
      if (actions.primary.pressed) {
        events.turnIntent.emit({ side: 'player', action: { _tag: 'Roll' } });
      }
      return;
    }

    if (phase._tag === 'ChooseSlot') {
      if (actions.dieLeft.pressed) {
        events.turnIntent.emit({ side: 'player', action: { _tag: 'SelectDie', dieIndex: 0 } });
      } else if (actions.dieRight.pressed) {
        events.turnIntent.emit({ side: 'player', action: { _tag: 'SelectDie', dieIndex: 1 } });
      }

      if (actions.laneVault.pressed) {
        events.turnIntent.emit({ side: 'player', action: { _tag: 'AssignLane', lane: 'vault' } });
      } else if (actions.laneWard.pressed) {
        events.turnIntent.emit({ side: 'player', action: { _tag: 'AssignLane', lane: 'ward' } });
      } else if (actions.laneRaid.pressed) {
        events.turnIntent.emit({ side: 'player', action: { _tag: 'AssignLane', lane: 'raid' } });
      } else if (actions.coin.pressed && canSpendCoin) {
        events.turnIntent.emit({ side: 'player', action: { _tag: 'UseLuckyCoin' } });
      }
      return;
    }

    if (phase._tag === 'DecidePushOrBank') {
      if (actions.bank.pressed) {
        events.turnIntent.emit({ side: 'player', action: { _tag: 'Bank' } });
      } else if (actions.primary.pressed) {
        events.turnIntent.emit({ side: 'player', action: { _tag: 'Push' } });
      }
      return;
    }

    if (phase._tag === 'BustRescue') {
      if (actions.coin.pressed && canSpendCoin) {
        events.turnIntent.emit({ side: 'player', action: { _tag: 'UseLuckyCoin' } });
      } else if (actions.primary.pressed || actions.bank.pressed) {
        events.turnIntent.emit({ side: 'player', action: { _tag: 'AcceptBust' } });
      }
    }
  },
);

export const HandleMatchFlow = Game.System(
  'Game/HandleMatchFlow',
  {
    resources: {
      tuning: Game.System.readResource(Tuning),
      match: Game.System.writeResource(MatchState),
      turn: Game.System.writeResource(TurnState),
      rng: Game.System.writeResource(Rng),
    },
    machines: {
      flow: Game.System.machine(GameFlow),
      turnPhase: Game.System.machine(TurnPhase),
    },
    nextMachines: {
      flow: Game.System.nextState(GameFlow),
      turnPhase: Game.System.nextState(TurnPhase),
    },
    queries: {
      laneTokens: Game.Query({
        selection: {
          token: Game.Query.read(LaneToken),
        },
      }),
      dice: Game.Query({
        selection: {
          actor: Game.Query.read(DieActor),
          visual: Game.Query.write(DieVisual),
        },
      }),
    },
    commands: Command.allow(Command.despawns(LaneToken)),
    events: {
      flowIntent: Game.System.thisTick(Game.System.readEvent(FlowIntent)),
      turnEvent: Game.System.writeEvent(TurnEvent),
      sfx: Game.System.writeEvent(SfxEvent),
    },
  },
  ({ resources, machines, nextMachines, queries, commands, events }) => {
    if (events.flowIntent.lagged()) {
      // Process whatever intents remain in the stream after lag.
    }
    const intents = events.flowIntent.all();
    if (intents.length === 0) return;

    const tuning = resources.tuning.get();

    for (let i = 0; i < intents.length; i++) {
      const intent = intents[i]!;
      const flow = machines.flow.get();

      if (intent._tag === 'StartGame') {
        if (flow._tag !== 'Title') continue;
        const moved = nextMachines.flow.transition({ from: 'Title', to: 'Playing' });
        if (!moved.ok) continue;

        const matchIndex = resources.match.get().matchIndex;
        resources.match.set(initialMatchState(tuning, matchIndex));
        resources.turn.set(initialTurnState('player', 1));
        events.turnEvent.emit({ _tag: 'MatchStarted', matchIndex });
        events.sfx.emit({ cue: 'uiClick' });
        return;
      }

      if (intent._tag === 'TogglePause') {
        if (flow._tag === 'Playing') {
          const moved = nextMachines.flow.transition({ from: 'Playing', to: 'Paused' });
          if (moved.ok) {
            events.sfx.emit({ cue: 'uiClick' });
          }
          return;
        }
        if (flow._tag === 'Paused') {
          const moved = nextMachines.flow.transition({ from: 'Paused', to: 'Playing' });
          if (moved.ok) {
            events.sfx.emit({ cue: 'uiClick' });
          }
          return;
        }
        continue;
      }

      if (intent._tag === 'RestartGame') {
        if (flow._tag === 'Title') continue;

        // Advance RNG deterministically so rematches deal fresh rolls
        Random.draw(resources.rng).next();

        const nextMatchIndex = resources.match.get().matchIndex + 1;
        resources.match.set(initialMatchState(tuning, nextMatchIndex));
        resources.turn.set(initialTurnState('player', 1));

        for (const { count, entities } of queries.laneTokens.each()) {
          for (let j = 0; j < count; j++) {
            commands.despawn(entities[j]!);
          }
        }
        for (const { count, visual } of queries.dice.each()) {
          for (let j = 0; j < count; j++) {
            visual[j] = hiddenDieVisual();
          }
        }

        const phaseTag = machines.turnPhase.get()._tag;
        const resetPhase = nextMachines.turnPhase.transition({
          from: phaseTag,
          to: 'ReadyToRoll',
        });
        if (!resetPhase.ok) continue;

        if (flow._tag === 'Paused') {
          const moved = nextMachines.flow.transition({ from: 'Paused', to: 'Playing' });
          if (!moved.ok) continue;
        } else if (flow._tag === 'GameOver') {
          const moved = nextMachines.flow.transition({ from: 'GameOver', to: 'Playing' });
          if (!moved.ok) continue;
        }

        events.turnEvent.emit({ _tag: 'MatchStarted', matchIndex: nextMatchIndex });
        events.sfx.emit({ cue: 'uiClick' });
        return;
      }
    }
  },
);

export const ProcessTurnIntent = Game.System(
  'Game/ProcessTurnIntent',
  {
    events: {
      turnIntent: Game.System.thisTick(Game.System.readEvent(TurnIntent)),
    },
  },
  ({ events }) => {
    if (events.turnIntent.lagged()) {
      // Feature 2 implements full dice roll, lane slotting, push, and bank resolution.
    }
    void events.turnIntent.all();
  },
);

export interface DieViewSnapshot {
  readonly slot: DieSlot;
  readonly visual: DieVisualData;
  readonly x: number;
  readonly y: number;
}

export interface LaneTokenViewSnapshot extends LaneTokenData {
  readonly x: number;
  readonly y: number;
}

export interface LanePreviewSnapshot {
  readonly lane: LaneId;
  readonly gain: number;
  readonly chainBonus: number;
  readonly doublesBonus: number;
  readonly effectiveDelta: number;
}

export interface ViewStateSnapshot {
  readonly flow: GameFlowState;
  readonly turnPhase: TurnPhaseState;
  readonly match: MatchStateData;
  readonly turn: TurnStateData;
  readonly bustPercent: number;
  readonly previews: Readonly<Record<LaneId, LanePreviewSnapshot>> | null;
  readonly elapsed: number;
  readonly step: number;
  readonly dice: readonly DieViewSnapshot[];
  readonly laneTokens: readonly LaneTokenViewSnapshot[];
}

export const InspectViewState = Game.Inspector(
  'Game/InspectViewState',
  {
    resources: {
      time: Game.System.readResource(Time),
      match: Game.System.readResource(MatchState),
      turn: Game.System.readResource(TurnState),
    },
    machines: {
      flow: Game.System.machine(GameFlow),
      turnPhase: Game.System.machine(TurnPhase),
    },
    queries: {
      dice: Game.Query({
        selection: {
          actor: Game.Query.read(DieActor),
          visual: Game.Query.read(DieVisual),
          transform: Game.Query.read(Transform2DFrag.Transform2D),
        },
      }),
      laneTokens: Game.Query({
        selection: {
          token: Game.Query.read(LaneToken),
          transform: Game.Query.read(Transform2DFrag.Transform2D),
        },
      }),
    },
  },
  ({ resources, machines, queries }): ViewStateSnapshot => {
    const time = resources.time.get();
    const match = resources.match.get();
    const turn = resources.turn.get();
    const flow = machines.flow.get();
    const turnPhase = machines.turnPhase.get();

    const dice: DieViewSnapshot[] = [];
    for (const { count, actor, visual, transform } of queries.dice.each()) {
      for (let i = 0; i < count; i++) {
        const t = transform[i]!;
        dice.push({
          slot: actor[i]!.slot,
          visual: visual[i]!,
          x: t.x,
          y: t.y,
        });
      }
    }
    dice.sort((a, b) => a.slot - b.slot);

    const laneTokens: LaneTokenViewSnapshot[] = [];
    for (const { count, token, transform } of queries.laneTokens.each()) {
      for (let i = 0; i < count; i++) {
        const tok = token[i]!;
        const t = transform[i]!;
        laneTokens.push({
          lane: tok.lane,
          slotIndex: tok.slotIndex,
          pip: tok.pip,
          power: tok.power,
          ownerSide: tok.ownerSide,
          isDoubles: tok.isDoubles,
          x: t.x,
          y: t.y,
        });
      }
    }

    const k = turn.claimedFaces.length;
    const bustPercent = Math.round(((k * k) / 36) * 100);

    return {
      flow,
      turnPhase,
      match,
      turn,
      bustPercent,
      previews: null,
      elapsed: Clock.elapsed(time),
      step: time.step,
      dice,
      laneTokens,
    };
  },
);

export const setup = Game.Schedule(SpawnTabletopActors, Game.Schedule.applyDeferred());

export const update = Game.Schedule(
  CaptureInput,
  AdvanceTime,
  TranslateKeyboardIntents,
  HandleMatchFlow,
  Game.Schedule.applyStateTransitions(),
  Game.Schedule.when([Condition.inState(GameFlow, 'Playing')], ProcessTurnIntent),
  Game.Schedule.applyStateTransitions(),
);
