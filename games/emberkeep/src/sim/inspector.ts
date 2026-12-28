import { Clock } from 'brought/core';
import type {
  DefeatCause,
  InteractableKind,
  QuestStage,
  ToastCode,
  ZoneId,
} from '../data/schemas.ts';
import {
  ActorVisual,
  EnemyAiState,
  EnemyData,
  EnemyTag,
  Game,
  GameFlow,
  Health,
  PlayerCombatState,
  PlayerStats,
  PlayerTag,
  Time,
  ToastState,
  Transform2D,
  Tuning,
  WorldProgress,
  type EnemyAttackKind,
} from './schema.ts';
import {
  findNearbyClosedChest,
  findNearbyInteractable,
  getZoneDef,
} from './zones.ts';

export interface NearbyInteractView {
  readonly kind: InteractableKind | 'chest';
  readonly locked: boolean;
}

export interface TelegraphView {
  readonly x: number;
  readonly y: number;
  readonly kind: EnemyAttackKind;
  readonly dirX: number;
  readonly dirY: number;
  readonly targetX: number;
  readonly targetY: number;
  readonly progress: number;
}

export interface EmberkeepViewState {
  readonly flow: {
    readonly tag: 'Title' | 'Playing' | 'Forge' | 'Paused' | 'Won' | 'Lost';
    readonly defeatCause: DefeatCause | null;
  };
  readonly zoneId: ZoneId;
  readonly elapsedSec: number;
  readonly ticks: number;
  readonly questStage: QuestStage;
  readonly player: {
    readonly x: number;
    readonly y: number;
    readonly facingX: number;
    readonly facingY: number;
    readonly hp: number;
    readonly maxHp: number;
    readonly level: number;
    readonly xp: number;
    readonly nextLevelXp: number | null;
    readonly gold: number;
    readonly potions: number;
    readonly maxPotions: number;
    readonly hasCryptKey: boolean;
    readonly cryptGateUnlocked: boolean;
    readonly bladeTier: number;
    readonly armorTier: number;
    readonly satchelTier: number;
    readonly combatTag:
      | 'idle'
      | 'windup'
      | 'active'
      | 'recover'
      | 'guarding'
      | 'dashing'
      | 'hurt';
    readonly attackDirX: number;
    readonly attackDirY: number;
    readonly attackProgress: number;
    readonly isParryActive: boolean;
    readonly isInvuln: boolean;
    readonly nearbyInteract: NearbyInteractView | null;
  };
  readonly boss: {
    readonly active: boolean;
    readonly hp: number;
    readonly maxHp: number;
    readonly phase: number;
  } | null;
  readonly chests: readonly {
    readonly id: string;
    readonly x: number;
    readonly y: number;
    readonly opened: boolean;
    readonly isKeyChest: boolean;
  }[];
  readonly telegraphs: readonly TelegraphView[];
  readonly toast: { readonly code: ToastCode; readonly amount: number } | null;
  readonly runSummary: {
    readonly elapsedSec: number;
    readonly level: number;
    readonly enemiesSlain: number;
    readonly parriesLanded: number;
    readonly goldCollected: number;
  };
  readonly forge: {
    readonly gold: number;
    readonly bladeTier: number;
    readonly bladeCost: number | null;
    readonly armorTier: number;
    readonly armorCost: number | null;
    readonly satchelTier: number;
    readonly satchelCost: number | null;
  };
}

export const InspectViewState = Game.Inspector(
  'Emberkeep/InspectViewState',
  {
    resources: {
      time: Game.System.readResource(Time),
      tuning: Game.System.readResource(Tuning),
      progress: Game.System.readResource(WorldProgress),
      toast: Game.System.readResource(ToastState),
    },
    machines: {
      flow: Game.System.machine(GameFlow),
    },
    queries: {
      players: Game.Query({
        selection: {
          transform: Game.Query.read(Transform2D.Transform2D),
          visual: Game.Query.read(ActorVisual),
          health: Game.Query.read(Health),
          stats: Game.Query.read(PlayerStats),
          combat: Game.Query.read(PlayerCombatState),
        },
        with: [PlayerTag],
      }),
      enemies: Game.Query({
        selection: {
          transform: Game.Query.read(Transform2D.Transform2D),
          health: Game.Query.read(Health),
          data: Game.Query.read(EnemyData),
          ai: Game.Query.read(EnemyAiState),
        },
        with: [EnemyTag],
      }),
    },
  },
  ({ resources, machines, queries }): EmberkeepViewState => {
    const time = resources.time.get();
    const tuning = resources.tuning.get();
    const progress = resources.progress.get();
    const toast = resources.toast.get();
    const flow = machines.flow.get();

    const zone = getZoneDef(progress.zoneId);
    const elapsedSec = Clock.elapsed(time);
    const runElapsedSec = Math.max(0, (time.step - progress.runStartStep) / time.hz);

    let px = zone.playerSpawn.x;
    let py = zone.playerSpawn.y;
    let facingX = 0;
    let facingY = 1;
    let hp = tuning.player.baseMaxHp;
    let maxHp = tuning.player.baseMaxHp;
    let level = 1;
    let xp = 0;
    let gold = 0;
    let potions = tuning.player.basePotions;
    let maxPotions = tuning.player.basePotions;
    let bladeTier = 0;
    let armorTier = 0;
    let satchelTier = 0;
    let combatTag: EmberkeepViewState['player']['combatTag'] = 'idle';
    let attackDirX = 0;
    let attackDirY = 1;
    let attackProgress = 0;
    let isParryActive = false;
    let isInvuln = false;

    for (const { count, transform, visual, health, stats, combat } of queries.players.each()) {
      if (count > 0) {
        const t = transform[0]!;
        const v = visual[0]!;
        const h = health[0]!;
        const s = stats[0]!;
        const c = combat[0]!;
        px = t.x;
        py = t.y;
        facingX = v.facingX;
        facingY = v.facingY;
        hp = h.current;
        maxHp = h.max;
        level = s.level;
        xp = s.xp;
        gold = s.gold;
        potions = s.potions;
        maxPotions = s.maxPotions;
        bladeTier = s.bladeTier;
        armorTier = s.armorTier;
        satchelTier = s.satchelTier;
        combatTag = c._tag;
        if (c._tag === 'windup' || c._tag === 'active') {
          attackDirX = c.dirX;
          attackDirY = c.dirY;
          if (c._tag === 'active') {
            const totalSteps = Math.max(1, Math.round(tuning.player.swordActiveSec * time.hz));
            const rem = Clock.remaining(time, c.endStep);
            attackProgress = Math.max(0, Math.min(1, 1 - rem / totalSteps));
          }
        } else if (c._tag === 'guarding') {
          attackDirX = c.dirX;
          attackDirY = c.dirY;
          isParryActive = c.parryUntil !== null && !Clock.reached(time, c.parryUntil);
        }
        isInvuln =
          c._tag === 'dashing' ||
          (s.invulnUntil !== null && !Clock.reached(time, s.invulnUntil));
        break;
      }
    }

    const thresholds = tuning.progression.xpThresholds;
    const nextLevelXp = level < thresholds.length ? thresholds[level]! : null;

    let nearbyInteract: NearbyInteractView | null = null;
    const nearItem = findNearbyInteractable(
      progress.zoneId,
      px,
      py,
      tuning.player.interactRadius,
      progress.cryptGateUnlocked,
    );
    if (nearItem !== null) {
      nearbyInteract = {
        kind: nearItem.kind,
        locked: nearItem.kind === 'crypt_gate' && !progress.hasCryptKey,
      };
    } else {
      const nearChest = findNearbyClosedChest(
        progress.zoneId,
        px,
        py,
        tuning.player.interactRadius,
        progress.openedChests,
      );
      if (nearChest !== null) {
        nearbyInteract = { kind: 'chest', locked: false };
      }
    }

    let boss: EmberkeepViewState['boss'] = null;
    const telegraphs: TelegraphView[] = [];

    for (const { count, transform, health, data, ai } of queries.enemies.each()) {
      for (let i = 0; i < count; i++) {
        const t = transform[i]!;
        const h = health[i]!;
        const d = data[i]!;
        const state = ai[i]!;
        if (d.kind === 'warden') {
          boss = {
            active: true,
            hp: h.current,
            maxHp: h.max,
            phase: d.phase,
          };
        }
        if (state._tag === 'windup') {
          const span = Math.max(1, state.endStep - state.startStep);
          const done = Math.max(0, Math.min(1, (time.step - state.startStep) / span));
          telegraphs.push({
            x: t.x,
            y: t.y,
            kind: state.attackKind,
            dirX: state.dirX,
            dirY: state.dirY,
            targetX: state.targetX,
            targetY: state.targetY,
            progress: done,
          });
        }
      }
    }

    let questStage: QuestStage = 'find_key';
    if (progress.bossDefeated || flow._tag === 'Won') {
      questStage = 'victory';
    } else if (progress.zoneId === 'sanctum' || progress.zoneId === 'crypt') {
      questStage = 'slay_warden';
    } else if (progress.cryptGateUnlocked) {
      questStage = 'enter_crypt';
    } else if (progress.hasCryptKey) {
      questStage = 'unlock_gate';
    }

    const activeToast =
      toast.code !== null && (toast.expireAt === null || !Clock.reached(time, toast.expireAt))
        ? { code: toast.code, amount: toast.amount }
        : null;

    const bladeCost =
      bladeTier < tuning.progression.bladeCosts.length
        ? tuning.progression.bladeCosts[bladeTier]!
        : null;
    const armorCost =
      armorTier < tuning.progression.armorCosts.length
        ? tuning.progression.armorCosts[armorTier]!
        : null;
    const satchelCost =
      satchelTier < tuning.progression.satchelCosts.length
        ? tuning.progression.satchelCosts[satchelTier]!
        : null;

    return {
      flow: {
        tag: flow._tag,
        defeatCause: flow._tag === 'Lost' ? flow.cause : null,
      },
      zoneId: progress.zoneId,
      elapsedSec,
      ticks: time.step,
      questStage,
      player: {
        x: px,
        y: py,
        facingX,
        facingY,
        hp,
        maxHp,
        level,
        xp,
        nextLevelXp,
        gold,
        potions,
        maxPotions,
        hasCryptKey: progress.hasCryptKey,
        cryptGateUnlocked: progress.cryptGateUnlocked,
        bladeTier,
        armorTier,
        satchelTier,
        combatTag,
        attackDirX,
        attackDirY,
        attackProgress,
        isParryActive,
        isInvuln,
        nearbyInteract,
      },
      boss,
      chests: zone.chests.map((chest) => ({
        id: chest.id,
        x: chest.x,
        y: chest.y,
        opened: progress.openedChests.includes(chest.id),
        isKeyChest: chest.grantsCryptKey === true,
      })),
      telegraphs,
      toast: activeToast,
      runSummary: {
        elapsedSec: runElapsedSec,
        level,
        enemiesSlain: progress.enemiesSlain,
        parriesLanded: progress.parriesLanded,
        goldCollected: progress.goldCollected,
      },
      forge: {
        gold,
        bladeTier,
        bladeCost,
        armorTier,
        armorCost,
        satchelTier,
        satchelCost,
      },
    };
  },
);
