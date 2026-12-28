import { Clock, Command, Condition, InputCapture } from 'brought/core';
import { buildFreshPlayerDraft } from '../helpers.ts';
import {
  ActorRenderable,
  ActorVisual,
  Collider,
  ControlsInput,
  FeedbackEvent,
  Game,
  GameFlow,
  Health,
  Input,
  PlayerCombatState,
  PlayerStats,
  PlayerTag,
  PointerHold,
  Time,
  ToastState,
  Transform2D,
  Tuning,
  UiIntent,
  WorldProgress,
  ZoneScope,
  initialPointerHold,
  initialToastState,
  initialWorldProgress,
} from '../schema.ts';

export const isPlaying = Condition.inState(GameFlow, 'Playing');
export const notPlaying = Condition.not(isPlaying);

export const CaptureInput = InputCapture.system(Game, {
  name: 'Emberkeep/CaptureInput',
  source: ControlsInput,
  resource: Input,
});

export const AdvanceTime = Clock.system(Game, {
  name: 'Emberkeep/AdvanceTime',
  resource: Time,
  hold: [notPlaying],
});

export const SpawnInitialWorld = Game.System(
  'Emberkeep/SpawnInitialWorld',
  {
    resources: {
      tuning: Game.System.readResource(Tuning),
    },
    commands: Command.allow(
      Command.spawns(
        PlayerTag,
        Transform2D.Transform2D,
        Transform2D.PreviousTransform2D,
        ActorRenderable,
        ActorVisual,
        Collider,
        Health,
        PlayerStats,
        PlayerCombatState,
      ),
    ),
  },
  ({ resources, commands }) => {
    commands.spawn(buildFreshPlayerDraft(resources.tuning.get()));
  },
);

export const HandleFlowAndSettings = Game.System(
  'Emberkeep/HandleFlowAndSettings',
  {
    resources: {
      input: Game.System.readResource(Input),
      time: Game.System.readResource(Time),
      tuning: Game.System.readResource(Tuning),
      progress: Game.System.writeResource(WorldProgress),
      toast: Game.System.writeResource(ToastState),
      pointerHold: Game.System.writeResource(PointerHold),
    },
    machines: {
      flow: Game.System.machine(GameFlow),
    },
    nextMachines: {
      flow: Game.System.nextState(GameFlow),
    },
    events: {
      uiIntents: Game.System.readEvent(UiIntent),
      feedback: Game.System.writeEvent(FeedbackEvent),
    },
    queries: {
      players: Game.Query({
        selection: {},
        with: [PlayerTag],
      }),
    },
    commands: Command.allow(
      Command.spawns(
        PlayerTag,
        Transform2D.Transform2D,
        Transform2D.PreviousTransform2D,
        ActorRenderable,
        ActorVisual,
        Collider,
        Health,
        PlayerStats,
        PlayerCombatState,
      ),
      Command.despawns(PlayerTag),
      Command.despawnsScope(ZoneScope),
    ),
  },
  ({ resources, machines, nextMachines, events, queries, commands }) => {
    const input = resources.input.get();
    const time = resources.time.get();
    const tuning = resources.tuning.get();
    const flowTag = machines.flow.get()._tag;

    let wantStart = false;
    let wantTogglePause = false;
    let wantCloseForge = false;
    let wantRestart = false;
    let wantReturnToTitle = false;
    let wantMute = input.actions.mute.pressed;
    let wantReducedMotion = input.actions.reducedMotion.pressed;

    for (const intent of events.uiIntents.all()) {
      switch (intent._tag) {
        case 'startGame':
          wantStart = true;
          break;
        case 'togglePause':
          wantTogglePause = true;
          break;
        case 'closeForge':
          wantCloseForge = true;
          break;
        case 'restart':
          wantRestart = true;
          break;
        case 'returnToTitle':
          wantReturnToTitle = true;
          break;
        case 'toggleMute':
          wantMute = true;
          break;
        case 'toggleReducedMotion':
          wantReducedMotion = true;
          break;
        default:
          break;
      }
    }

    if (wantMute) {
      events.feedback.emit({ _tag: 'setting_toggled', setting: 'mute' });
    }
    if (wantReducedMotion) {
      events.feedback.emit({ _tag: 'setting_toggled', setting: 'reduced_motion' });
    }

    const resetRunWorld = () => {
      commands.despawnScope(ZoneScope);
      for (const { count, entities } of queries.players.each()) {
        for (let i = 0; i < count; i++) {
          commands.despawn(entities[i]!);
        }
      }
      commands.spawn(buildFreshPlayerDraft(tuning));
      resources.progress.set(initialWorldProgress(time.step));
      resources.toast.set(initialToastState());
      resources.pointerHold.set(initialPointerHold());
    };

    if (flowTag === 'Title') {
      if (wantStart || input.actions.confirm.pressed || input.actions.attack.pressed) {
        const res = nextMachines.flow.transition({ from: 'Title', to: 'Playing' });
        if (res.ok) {
          resources.progress.update((p) => ({ ...p, runStartStep: time.step }));
          events.feedback.emit({ _tag: 'ui_click' });
        }
      }
      return;
    }

    if (flowTag === 'Playing') {
      if (wantTogglePause || input.actions.pause.pressed) {
        const res = nextMachines.flow.transition({ from: 'Playing', to: 'Paused' });
        if (res.ok) {
          resources.pointerHold.set(initialPointerHold());
          events.feedback.emit({ _tag: 'ui_click' });
        }
      }
      return;
    }

    if (flowTag === 'Forge') {
      if (wantCloseForge || input.actions.interact.pressed || input.actions.pause.pressed) {
        const res = nextMachines.flow.transition({ from: 'Forge', to: 'Playing' });
        if (res.ok) {
          events.feedback.emit({ _tag: 'ui_click' });
        }
      }
      return;
    }

    if (flowTag === 'Paused') {
      if (wantReturnToTitle) {
        resetRunWorld();
        const res = nextMachines.flow.transition({ from: 'Paused', to: 'Title' });
        if (res.ok) {
          events.feedback.emit({ _tag: 'ui_click' });
        }
        return;
      }
      if (wantRestart || input.actions.restart.pressed) {
        resetRunWorld();
        const res = nextMachines.flow.transition({ from: 'Paused', to: 'Playing' });
        if (res.ok) {
          events.feedback.emit({ _tag: 'ui_click' });
        }
        return;
      }
      if (wantTogglePause || input.actions.pause.pressed) {
        const res = nextMachines.flow.transition({ from: 'Paused', to: 'Playing' });
        if (res.ok) {
          events.feedback.emit({ _tag: 'ui_click' });
        }
      }
      return;
    }

    if (flowTag === 'Won') {
      if (wantReturnToTitle) {
        resetRunWorld();
        const res = nextMachines.flow.transition({ from: 'Won', to: 'Title' });
        if (res.ok) {
          events.feedback.emit({ _tag: 'ui_click' });
        }
        return;
      }
      if (wantRestart || input.actions.restart.pressed || input.actions.confirm.pressed) {
        resetRunWorld();
        const res = nextMachines.flow.transition({ from: 'Won', to: 'Playing' });
        if (res.ok) {
          events.feedback.emit({ _tag: 'ui_click' });
        }
      }
      return;
    }

    if (flowTag === 'Lost') {
      if (wantReturnToTitle) {
        resetRunWorld();
        const res = nextMachines.flow.transition({ from: 'Lost', to: 'Title' });
        if (res.ok) {
          events.feedback.emit({ _tag: 'ui_click' });
        }
        return;
      }
      if (wantRestart || input.actions.restart.pressed || input.actions.confirm.pressed) {
        resetRunWorld();
        const res = nextMachines.flow.transition({ from: 'Lost', to: 'Playing' });
        if (res.ok) {
          events.feedback.emit({ _tag: 'ui_click' });
        }
      }
    }
  },
);
