import { Clock, Command, Condition, Random } from '@typeonce/ritmo';
import { InputCapture } from '@typeonce/ritmo-browser';
import { decideBrokerAction } from './ai.ts';
import { Input, KeyboardInput } from './controls.ts';
import {
  computeBustChancePercent,
  computeEffectiveRaid,
  computeLaneGain,
  computeTurnPreviews,
  dieRestTransform,
  hiddenDieVisual,
  initialMatchState,
  initialTurnState,
  isFaceValid,
  type LaneGainCalculation,
  laneTokenTransform,
  opponentOf,
  seatOf,
  withUpdatedSeats,
} from './rules.ts';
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
  type SfxCue,
  SfxEvent,
  STEP,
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
import { lockedTierFor, type TuningData } from './tuning.ts';

const FALLBACK_AI_STEP = Clock.duration(STEP, 0.45);

function nextAiDeadline(time: Clock.Time<60>, tuning: TuningData): Clock.Deadline<60> {
  const raw = Clock.durationRaw(STEP, tuning.ai.stepSeconds);
  return Clock.deadline(time, raw.ok ? raw.value : FALLBACK_AI_STEP);
}

function laneSfxCue(lane: LaneId): SfxCue {
  if (lane === 'vault') return 'slotVault';
  if (lane === 'ward') return 'slotWard';
  return 'slotRaid';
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
      // Continue processing remaining flow intents.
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

export const StepBrokerAi = Game.System(
  'Game/StepBrokerAi',
  {
    resources: {
      time: Game.System.readResource(Time),
      tuning: Game.System.readResource(Tuning),
      match: Game.System.readResource(MatchState),
      turn: Game.System.writeResource(TurnState),
    },
    machines: {
      turnPhase: Game.System.machine(TurnPhase),
    },
    events: {
      turnIntent: Game.System.writeEvent(TurnIntent),
    },
  },
  ({ resources, machines, events }) => {
    const turn = resources.turn.get();
    if (turn.activeSide !== 'ai') return;

    const time = resources.time.get();
    const tuning = resources.tuning.get();

    if (turn.aiNextActionAt === null) {
      resources.turn.set({
        activeSide: turn.activeSide,
        turnNumber: turn.turnNumber,
        claimedFaces: turn.claimedFaces,
        pendingVault: turn.pendingVault,
        vaultCount: turn.vaultCount,
        pendingWard: turn.pendingWard,
        wardCount: turn.wardCount,
        pendingRaid: turn.pendingRaid,
        raidCount: turn.raidCount,
        coinUsedThisRoll: turn.coinUsedThisRoll,
        rollSerial: turn.rollSerial,
        aiNextActionAt: nextAiDeadline(time, tuning),
        lastSummary: turn.lastSummary,
      });
      return;
    }

    if (!Clock.reached(time, turn.aiNextActionAt)) {
      return;
    }

    const match = resources.match.get();
    const phase = machines.turnPhase.get();
    const action = decideBrokerAction(turn, match, phase, tuning);

    resources.turn.set({
      activeSide: turn.activeSide,
      turnNumber: turn.turnNumber,
      claimedFaces: turn.claimedFaces,
      pendingVault: turn.pendingVault,
      vaultCount: turn.vaultCount,
      pendingWard: turn.pendingWard,
      wardCount: turn.wardCount,
      pendingRaid: turn.pendingRaid,
      raidCount: turn.raidCount,
      coinUsedThisRoll: turn.coinUsedThisRoll,
      rollSerial: turn.rollSerial,
      aiNextActionAt: null,
      lastSummary: turn.lastSummary,
    });

    events.turnIntent.emit({ side: 'ai', action });
  },
);

export const ProcessTurnIntent = Game.System(
  'Game/ProcessTurnIntent',
  {
    resources: {
      time: Game.System.readResource(Time),
      tuning: Game.System.readResource(Tuning),
      rng: Game.System.writeResource(Rng),
      match: Game.System.writeResource(MatchState),
      turn: Game.System.writeResource(TurnState),
    },
    machines: {
      turnPhase: Game.System.updateMachine(TurnPhase),
    },
    nextMachines: {
      flow: Game.System.nextState(GameFlow),
      turnPhase: Game.System.nextState(TurnPhase),
    },
    queries: {
      dice: Game.Query({
        selection: {
          actor: Game.Query.read(DieActor),
          visual: Game.Query.write(DieVisual),
        },
      }),
      laneTokens: Game.Query({
        selection: {
          token: Game.Query.read(LaneToken),
        },
      }),
    },
    commands: Command.allow(
      Command.spawns(
        LaneToken,
        Transform2DFrag.Transform2D,
        Transform2DFrag.PreviousTransform2D,
      ),
      Command.despawns(LaneToken),
    ),
    events: {
      turnIntent: Game.System.thisTick(Game.System.readEvent(TurnIntent)),
      turnEvent: Game.System.writeEvent(TurnEvent),
      sfx: Game.System.writeEvent(SfxEvent),
    },
  },
  ({ resources, machines, nextMachines, queries, commands, events }) => {
    if (events.turnIntent.lagged()) {
      // Continue processing remaining turn intents.
    }
    const intents = events.turnIntent.all();
    if (intents.length === 0) return;

    const time = resources.time.get();
    const tuning = resources.tuning.get();

    const setDiceVisuals = (v0: DieVisualData, v1: DieVisualData): void => {
      for (const { count, actor, visual } of queries.dice.each()) {
        for (let j = 0; j < count; j++) {
          visual[j] = actor[j]!.slot === 0 ? v0 : v1;
        }
      }
    };

    const hideDice = (): void => {
      const hidden = hiddenDieVisual();
      setDiceVisuals(hidden, hidden);
    };

    const clearLaneTokens = (): void => {
      for (const { count, entities } of queries.laneTokens.each()) {
        for (let j = 0; j < count; j++) {
          commands.despawn(entities[j]!);
        }
      }
    };

    const executeBank = (
      turn: TurnStateData,
      match: MatchStateData,
      fromPhase: TurnPhaseState['_tag'],
      crownSweep: boolean,
    ): void => {
      const side = turn.activeSide;
      const oppSide = opponentOf(side);
      const seat = seatOf(match, side);
      const oppSeat = seatOf(match, oppSide);

      const newGold = seat.bankedGold + turn.pendingVault;
      const reachedTier = lockedTierFor(newGold, tuning.milestones);
      const newLockedTier = Math.max(seat.lockedTier, reachedTier);
      const milestoneLocked = newLockedTier > seat.lockedTier ? newLockedTier : null;

      const newShield = Math.min(tuning.maxShield, seat.shield + turn.pendingWard);
      const shieldAdded = Math.max(0, newShield - seat.shield);

      const raid = computeEffectiveRaid(turn.pendingRaid, oppSeat);
      const oppNewShield = oppSeat.shield - raid.shieldBroken;
      const oppNewGold = oppSeat.bankedGold - raid.goldDrained;

      const updatedSeat = {
        bankedGold: newGold,
        lockedTier: newLockedTier,
        shield: newShield,
        luckyCoins: seat.luckyCoins,
        raidsDealt: seat.raidsDealt + raid.effectiveTotal,
        bustCount: seat.bustCount,
        crownSweeps: seat.crownSweeps + (crownSweep ? 1 : 0),
      };
      const updatedOpp = {
        bankedGold: oppNewGold,
        lockedTier: oppSeat.lockedTier,
        shield: oppNewShield,
        luckyCoins: oppSeat.luckyCoins,
        raidsDealt: oppSeat.raidsDealt,
        bustCount: oppSeat.bustCount,
        crownSweeps: oppSeat.crownSweeps,
      };
      const updatedMatch = withUpdatedSeats(match, side, updatedSeat, updatedOpp);
      resources.match.set(updatedMatch);

      events.turnEvent.emit({
        _tag: 'TurnBanked',
        side,
        goldAdded: turn.pendingVault,
        shieldAdded,
        raidDealt: raid.effectiveTotal,
        newGold,
        newShield,
      });
      events.sfx.emit({ cue: 'bank' });

      if (milestoneLocked !== null) {
        events.turnEvent.emit({
          _tag: 'MilestoneLocked',
          side,
          tier: milestoneLocked,
        });
        events.sfx.emit({ cue: 'milestoneLock' });
      }

      if (turn.pendingRaid > 0 && raid.effectiveTotal > 0) {
        events.turnEvent.emit({
          _tag: 'RaidHit',
          attacker: side,
          target: oppSide,
          shieldBroken: raid.shieldBroken,
          goldDrained: raid.goldDrained,
        });
        events.sfx.emit({ cue: 'raidHit', intensity: raid.effectiveTotal });
      }

      clearLaneTokens();
      hideDice();

      const bankSummary = {
        _tag: 'Banked' as const,
        side,
        goldAdded: turn.pendingVault,
        shieldAdded,
        raidDealt: raid.effectiveTotal,
        shieldBroken: raid.shieldBroken,
        goldDrained: raid.goldDrained,
        milestoneLocked,
        crownSweep,
      };

      const resetTurnPhase = nextMachines.turnPhase.transition({
        from: fromPhase,
        to: 'ReadyToRoll',
      });
      if (!resetTurnPhase.ok) return;

      if (newGold >= tuning.winGold) {
        const endGame = nextMachines.flow.transition({
          from: 'Playing',
          to: 'GameOver',
          data: {
            winner: side,
            playerGold: updatedMatch.player.bankedGold,
            aiGold: updatedMatch.ai.bankedGold,
            turns: turn.turnNumber,
          },
        });
        if (!endGame.ok) return;

        resources.turn.set({
          activeSide: side,
          turnNumber: turn.turnNumber,
          claimedFaces: [],
          pendingVault: 0,
          vaultCount: 0,
          pendingWard: 0,
          wardCount: 0,
          pendingRaid: 0,
          raidCount: 0,
          coinUsedThisRoll: false,
          rollSerial: turn.rollSerial,
          aiNextActionAt: null,
          lastSummary: bankSummary,
        });

        events.turnEvent.emit({
          _tag: 'MatchEnded',
          winner: side,
          playerGold: updatedMatch.player.bankedGold,
          aiGold: updatedMatch.ai.bankedGold,
          turns: turn.turnNumber,
        });
        events.sfx.emit({ cue: side === 'player' ? 'victory' : 'defeat' });
        return;
      }

      const nextSide = oppSide;
      resources.turn.set({
        activeSide: nextSide,
        turnNumber: turn.turnNumber + 1,
        claimedFaces: [],
        pendingVault: 0,
        vaultCount: 0,
        pendingWard: 0,
        wardCount: 0,
        pendingRaid: 0,
        raidCount: 0,
        coinUsedThisRoll: false,
        rollSerial: turn.rollSerial,
        aiNextActionAt: nextSide === 'ai' ? nextAiDeadline(time, tuning) : null,
        lastSummary: bankSummary,
      });
    };

    const executeBust = (
      turn: TurnStateData,
      match: MatchStateData,
      fromPhase: TurnPhaseState['_tag'],
    ): void => {
      const side = turn.activeSide;
      const oppSide = opponentOf(side);
      const seat = seatOf(match, side);
      const oppSeat = seatOf(match, oppSide);

      const updatedSeat = {
        bankedGold: seat.bankedGold,
        lockedTier: seat.lockedTier,
        shield: seat.shield,
        luckyCoins: seat.luckyCoins,
        raidsDealt: seat.raidsDealt,
        bustCount: seat.bustCount + 1,
        crownSweeps: seat.crownSweeps,
      };
      resources.match.set(withUpdatedSeats(match, side, updatedSeat, oppSeat));

      clearLaneTokens();
      hideDice();

      const resetTurnPhase = nextMachines.turnPhase.transition({
        from: fromPhase,
        to: 'ReadyToRoll',
      });
      if (!resetTurnPhase.ok) return;

      events.turnEvent.emit({
        _tag: 'TurnBusted',
        side,
        lostVault: turn.pendingVault,
        lostWard: turn.pendingWard,
        lostRaid: turn.pendingRaid,
      });
      events.sfx.emit({ cue: 'bust' });

      const nextSide = oppSide;
      resources.turn.set({
        activeSide: nextSide,
        turnNumber: turn.turnNumber + 1,
        claimedFaces: [],
        pendingVault: 0,
        vaultCount: 0,
        pendingWard: 0,
        wardCount: 0,
        pendingRaid: 0,
        raidCount: 0,
        coinUsedThisRoll: false,
        rollSerial: turn.rollSerial,
        aiNextActionAt: nextSide === 'ai' ? nextAiDeadline(time, tuning) : null,
        lastSummary: {
          _tag: 'Busted',
          side,
          lostVault: turn.pendingVault,
          lostWard: turn.pendingWard,
          lostRaid: turn.pendingRaid,
        },
      });
    };

    const executeRoll = (
      turn: TurnStateData,
      match: MatchStateData,
      fromPhase: 'ReadyToRoll' | 'ChooseSlot' | 'DecidePushOrBank' | 'BustRescue',
      coinUsedThisRoll: boolean,
      coinWasRescue: boolean | null,
    ): void => {
      const side = turn.activeSide;
      const seat = seatOf(match, side);
      const random = Random.draw(resources.rng);
      const d0 = random.integer(1, 7);
      const d1 = random.integer(1, 7);
      const valid0 = isFaceValid(d0, turn.claimedFaces);
      const valid1 = isFaceValid(d1, turn.claimedFaces);
      const nextSerial = turn.rollSerial + 1;
      const isDoubles = valid0 && valid1 && d0 === d1;

      events.sfx.emit({ cue: 'diceRoll' });

      if (!valid0 && !valid1) {
        const canOfferRescue =
          !coinUsedThisRoll && seat.luckyCoins > 0 && fromPhase !== 'BustRescue';

        if (canOfferRescue) {
          setDiceVisuals(
            {
              face: d0,
              visible: true,
              valid: false,
              selected: false,
              isDoubles: false,
              ownerSide: side,
              rollSerial: nextSerial,
            },
            {
              face: d1,
              visible: true,
              valid: false,
              selected: false,
              isDoubles: false,
              ownerSide: side,
              rollSerial: nextSerial,
            },
          );

          const moved = nextMachines.turnPhase.transition({
            from: fromPhase,
            to: 'BustRescue',
            data: { d0, d1 },
          });
          if (!moved.ok) return;

          resources.turn.set({
            activeSide: turn.activeSide,
            turnNumber: turn.turnNumber,
            claimedFaces: turn.claimedFaces,
            pendingVault: turn.pendingVault,
            vaultCount: turn.vaultCount,
            pendingWard: turn.pendingWard,
            wardCount: turn.wardCount,
            pendingRaid: turn.pendingRaid,
            raidCount: turn.raidCount,
            coinUsedThisRoll: false,
            rollSerial: nextSerial,
            aiNextActionAt: side === 'ai' ? nextAiDeadline(time, tuning) : null,
            lastSummary: {
              _tag: 'Rolled',
              side,
              d0,
              d1,
              isDoubles: false,
            },
          });

          events.turnEvent.emit({
            _tag: 'RollResolved',
            side,
            d0,
            d1,
            valid0: false,
            valid1: false,
            isDoubles: false,
            busted: true,
            rescueOffered: true,
          });
          return;
        }

        events.turnEvent.emit({
          _tag: 'RollResolved',
          side,
          d0,
          d1,
          valid0,
          valid1,
          isDoubles: false,
          busted: true,
          rescueOffered: false,
        });
        executeBust(
          {
            activeSide: turn.activeSide,
            turnNumber: turn.turnNumber,
            claimedFaces: turn.claimedFaces,
            pendingVault: turn.pendingVault,
            vaultCount: turn.vaultCount,
            pendingWard: turn.pendingWard,
            wardCount: turn.wardCount,
            pendingRaid: turn.pendingRaid,
            raidCount: turn.raidCount,
            coinUsedThisRoll,
            rollSerial: nextSerial,
            aiNextActionAt: turn.aiNextActionAt,
            lastSummary: turn.lastSummary,
          },
          match,
          fromPhase,
        );
        return;
      }

      const selectedIndex: DieSlot = valid0 ? 0 : 1;
      setDiceVisuals(
        {
          face: d0,
          visible: true,
          valid: valid0,
          selected: selectedIndex === 0,
          isDoubles,
          ownerSide: side,
          rollSerial: nextSerial,
        },
        {
          face: d1,
          visible: true,
          valid: valid1,
          selected: selectedIndex === 1,
          isDoubles,
          ownerSide: side,
          rollSerial: nextSerial,
        },
      );

      const moved = nextMachines.turnPhase.transition({
        from: fromPhase,
        to: 'ChooseSlot',
        data: { d0, d1, selectedIndex, isDoubles },
      });
      if (!moved.ok) return;

      resources.turn.set({
        activeSide: turn.activeSide,
        turnNumber: turn.turnNumber,
        claimedFaces: turn.claimedFaces,
        pendingVault: turn.pendingVault,
        vaultCount: turn.vaultCount,
        pendingWard: turn.pendingWard,
        wardCount: turn.wardCount,
        pendingRaid: turn.pendingRaid,
        raidCount: turn.raidCount,
        coinUsedThisRoll,
        rollSerial: nextSerial,
        aiNextActionAt: side === 'ai' ? nextAiDeadline(time, tuning) : null,
        lastSummary:
          coinWasRescue !== null
            ? {
                _tag: 'CoinReroll',
                side,
                wasRescue: coinWasRescue,
              }
            : {
                _tag: 'Rolled',
                side,
                d0,
                d1,
                isDoubles,
              },
      });

      events.turnEvent.emit({
        _tag: 'RollResolved',
        side,
        d0,
        d1,
        valid0,
        valid1,
        isDoubles,
        busted: false,
        rescueOffered: false,
      });
    };

    for (let i = 0; i < intents.length; i++) {
      const intent = intents[i]!;
      const turn = resources.turn.get();
      if (intent.side !== turn.activeSide) {
        continue;
      }

      const match = resources.match.get();
      const phase = machines.turnPhase.get();
      const action = intent.action;

      if (action._tag === 'Roll') {
        if (phase._tag !== 'ReadyToRoll') continue;
        executeRoll(turn, match, 'ReadyToRoll', false, null);
        return;
      }

      if (action._tag === 'Push') {
        if (phase._tag !== 'DecidePushOrBank') continue;
        executeRoll(turn, match, 'DecidePushOrBank', false, null);
        return;
      }

      if (action._tag === 'UseLuckyCoin') {
        if (phase._tag !== 'ChooseSlot' && phase._tag !== 'BustRescue') continue;
        const seat = seatOf(match, turn.activeSide);
        if (turn.coinUsedThisRoll || seat.luckyCoins <= 0) continue;

        const wasRescue = phase._tag === 'BustRescue';
        const oppSide = opponentOf(turn.activeSide);
        const oppSeat = seatOf(match, oppSide);
        const coinsRemaining = seat.luckyCoins - 1;
        const updatedSeat = {
          bankedGold: seat.bankedGold,
          lockedTier: seat.lockedTier,
          shield: seat.shield,
          luckyCoins: coinsRemaining,
          raidsDealt: seat.raidsDealt,
          bustCount: seat.bustCount,
          crownSweeps: seat.crownSweeps,
        };
        const updatedMatch = withUpdatedSeats(match, turn.activeSide, updatedSeat, oppSeat);
        resources.match.set(updatedMatch);

        events.turnEvent.emit({
          _tag: 'CoinSpent',
          side: turn.activeSide,
          wasRescue,
          coinsRemaining,
        });
        events.sfx.emit({ cue: 'coinSpend' });

        executeRoll(turn, updatedMatch, phase._tag, true, wasRescue);
        return;
      }

      if (action._tag === 'AcceptBust') {
        if (phase._tag !== 'BustRescue') continue;
        executeBust(turn, match, 'BustRescue');
        return;
      }

      if (action._tag === 'SelectDie') {
        if (phase._tag !== 'ChooseSlot') continue;
        const pip = action.dieIndex === 0 ? phase.d0 : phase.d1;
        if (!isFaceValid(pip, turn.claimedFaces)) continue;
        if (action.dieIndex === phase.selectedIndex) continue;

        const updated = machines.turnPhase.update({
          state: 'ChooseSlot',
          data: (cur) => ({
            d0: cur.d0,
            d1: cur.d1,
            selectedIndex: action.dieIndex,
            isDoubles: cur.isDoubles,
          }),
        });
        if (!updated.ok) continue;

        const valid0 = isFaceValid(phase.d0, turn.claimedFaces);
        const valid1 = isFaceValid(phase.d1, turn.claimedFaces);
        setDiceVisuals(
          {
            face: phase.d0,
            visible: true,
            valid: valid0,
            selected: action.dieIndex === 0,
            isDoubles: phase.isDoubles,
            ownerSide: turn.activeSide,
            rollSerial: turn.rollSerial,
          },
          {
            face: phase.d1,
            visible: true,
            valid: valid1,
            selected: action.dieIndex === 1,
            isDoubles: phase.isDoubles,
            ownerSide: turn.activeSide,
            rollSerial: turn.rollSerial,
          },
        );

        events.turnEvent.emit({
          _tag: 'DieSelected',
          side: turn.activeSide,
          dieIndex: action.dieIndex,
          pip,
        });
        events.sfx.emit({ cue: 'dieSelect' });
        continue;
      }

      if (action._tag === 'AssignLane') {
        if (phase._tag !== 'ChooseSlot') continue;
        const dieIndex = action.dieIndex ?? phase.selectedIndex;
        const pip = dieIndex === 0 ? phase.d0 : phase.d1;
        if (!isFaceValid(pip, turn.claimedFaces)) continue;

        const calc = computeLaneGain(
          action.lane,
          pip,
          phase.isDoubles,
          turn,
          match,
          tuning,
        );

        const slotIndex =
          action.lane === 'vault'
            ? turn.vaultCount
            : action.lane === 'ward'
              ? turn.wardCount
              : turn.raidCount;
        const nextClaimedFaces = [...turn.claimedFaces, pip];
        const isCrownSweep = nextClaimedFaces.length >= 6;

        if (!isCrownSweep) {
          const tokenPos = laneTokenTransform(action.lane, slotIndex, tuning.board);
          commands.spawn(
            Game.Command.spawn(
              [
                LaneToken,
                {
                  lane: action.lane,
                  slotIndex,
                  pip,
                  power: calc.gain,
                  ownerSide: turn.activeSide,
                  isDoubles: phase.isDoubles,
                },
              ],
              [Transform2DFrag.Transform2D, tokenPos],
              [Transform2DFrag.PreviousTransform2D, tokenPos],
            ),
          );
        }

        hideDice();

        const nextPendingVault =
          action.lane === 'vault' ? turn.pendingVault + calc.gain : turn.pendingVault;
        const nextVaultCount =
          action.lane === 'vault' ? turn.vaultCount + 1 : turn.vaultCount;
        const nextPendingWard =
          action.lane === 'ward' ? turn.pendingWard + calc.gain : turn.pendingWard;
        const nextWardCount =
          action.lane === 'ward' ? turn.wardCount + 1 : turn.wardCount;
        const nextPendingRaid =
          action.lane === 'raid' ? turn.pendingRaid + calc.gain : turn.pendingRaid;
        const nextRaidCount =
          action.lane === 'raid' ? turn.raidCount + 1 : turn.raidCount;

        const comboCount =
          action.lane === 'vault'
            ? nextVaultCount
            : action.lane === 'ward'
              ? nextWardCount
              : nextRaidCount;

        events.turnEvent.emit({
          _tag: 'DieSlotted',
          side: turn.activeSide,
          lane: action.lane,
          pip,
          gain: calc.gain,
          chainBonus: calc.chainBonus,
          doublesBonus: calc.doublesBonus,
          slotIndex,
        });
        events.sfx.emit({ cue: laneSfxCue(action.lane), combo: comboCount });

        const nextTurn: TurnStateData = {
          activeSide: turn.activeSide,
          turnNumber: turn.turnNumber,
          claimedFaces: nextClaimedFaces,
          pendingVault: nextPendingVault,
          vaultCount: nextVaultCount,
          pendingWard: nextPendingWard,
          wardCount: nextWardCount,
          pendingRaid: nextPendingRaid,
          raidCount: nextRaidCount,
          coinUsedThisRoll: turn.coinUsedThisRoll,
          rollSerial: turn.rollSerial,
          aiNextActionAt: turn.activeSide === 'ai' ? nextAiDeadline(time, tuning) : null,
          lastSummary: {
            _tag: 'Slotted',
            side: turn.activeSide,
            pip,
            lane: action.lane,
            gain: calc.gain,
            doublesBonus: calc.doublesBonus,
            chainBonus: calc.chainBonus,
          },
        };

        if (nextClaimedFaces.length >= 6) {
          const sweepBonus = tuning.crownSweepBonus;
          const sweepTurn: TurnStateData = {
            activeSide: nextTurn.activeSide,
            turnNumber: nextTurn.turnNumber,
            claimedFaces: nextTurn.claimedFaces,
            pendingVault: nextTurn.pendingVault + sweepBonus,
            vaultCount: nextTurn.vaultCount,
            pendingWard: nextTurn.pendingWard,
            wardCount: nextTurn.wardCount,
            pendingRaid: nextTurn.pendingRaid,
            raidCount: nextTurn.raidCount,
            coinUsedThisRoll: nextTurn.coinUsedThisRoll,
            rollSerial: nextTurn.rollSerial,
            aiNextActionAt: nextTurn.aiNextActionAt,
            lastSummary: nextTurn.lastSummary,
          };
          events.turnEvent.emit({
            _tag: 'CrownSweep',
            side: turn.activeSide,
            bonusGold: sweepBonus,
          });
          events.sfx.emit({ cue: 'crownSweep' });
          executeBank(sweepTurn, match, 'ChooseSlot', true);
          return;
        }

        const moved = nextMachines.turnPhase.transition({
          from: 'ChooseSlot',
          to: 'DecidePushOrBank',
        });
        if (!moved.ok) return;

        resources.turn.set(nextTurn);
        return;
      }

      if (action._tag === 'Bank') {
        if (phase._tag !== 'DecidePushOrBank') continue;
        executeBank(turn, match, 'DecidePushOrBank', false);
        return;
      }
    }
  },
);

export const SyncDieTransforms = Game.System(
  'Game/SyncDieTransforms',
  {
    resources: {
      tuning: Game.System.readResource(Tuning),
    },
    queries: {
      dice: Game.Query({
        selection: {
          actor: Game.Query.read(DieActor),
          transform: Game.Query.write(Transform2DFrag.Transform2D),
          prev: Game.Query.write(Transform2DFrag.PreviousTransform2D),
        },
      }),
      laneTokens: Game.Query({
        selection: {
          token: Game.Query.read(LaneToken),
          transform: Game.Query.write(Transform2DFrag.Transform2D),
          prev: Game.Query.write(Transform2DFrag.PreviousTransform2D),
        },
      }),
    },
  },
  ({ resources, queries }) => {
    const board = resources.tuning.get().board;
    for (const { count, actor, transform, prev } of queries.dice.each()) {
      for (let i = 0; i < count; i++) {
        const current = transform[i]!;
        const target = dieRestTransform(actor[i]!.slot, board);
        prev[i] = current;
        if (
          current.x !== target.x ||
          current.y !== target.y ||
          current.rotation !== target.rotation ||
          current.scaleX !== target.scaleX ||
          current.scaleY !== target.scaleY
        ) {
          transform[i] = target;
        }
      }
    }
    for (const { count, token, transform, prev } of queries.laneTokens.each()) {
      for (let i = 0; i < count; i++) {
        const current = transform[i]!;
        const tok = token[i]!;
        const target = laneTokenTransform(tok.lane, tok.slotIndex, board);
        prev[i] = current;
        if (
          current.x !== target.x ||
          current.y !== target.y ||
          current.rotation !== target.rotation ||
          current.scaleX !== target.scaleX ||
          current.scaleY !== target.scaleY
        ) {
          transform[i] = target;
        }
      }
    }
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

export interface ViewStateSnapshot {
  readonly flow: GameFlowState;
  readonly turnPhase: TurnPhaseState;
  readonly match: MatchStateData;
  readonly turn: TurnStateData;
  readonly bustPercent: number;
  readonly previews: Readonly<Record<LaneId, LaneGainCalculation>> | null;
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
      tuning: Game.System.readResource(Tuning),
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
    const tuning = resources.tuning.get();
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
    laneTokens.sort((a, b) =>
      a.lane === b.lane ? a.slotIndex - b.slotIndex : a.lane < b.lane ? -1 : 1,
    );

    const bustPercent = computeBustChancePercent(turn.claimedFaces.length);
    const previews = computeTurnPreviews(turn, match, turnPhase, tuning);

    return {
      flow,
      turnPhase,
      match,
      turn,
      bustPercent,
      previews,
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
  Game.Schedule.when(
    [Condition.inState(GameFlow, 'Playing')],
    StepBrokerAi,
    ProcessTurnIntent,
    SyncDieTransforms,
  ),
  Game.Schedule.applyStateTransitions(),
);
