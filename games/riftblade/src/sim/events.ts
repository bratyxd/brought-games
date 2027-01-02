import { Descriptor, type SimLogEvent, type Vec3Like } from 'brought/core';
import type { EnemyArchetype, RuneId, ZoneId } from './tuning.ts';

export type SfxCue =
  | 'slash_1'
  | 'slash_2'
  | 'slash_3'
  | 'charged_cleave'
  | 'blade_throw'
  | 'blade_plant'
  | 'blade_recall'
  | 'rift_rupture'
  | 'warp_strike'
  | 'dash'
  | 'chrono_break'
  | 'hit_enemy'
  | 'hit_shield'
  | 'poise_break'
  | 'rift_execute'
  | 'hero_hit'
  | 'hero_death'
  | 'enemy_death'
  | 'shard_pickup'
  | 'level_up'
  | 'flask_drink'
  | 'shrine_open'
  | 'shrine_pick'
  | 'gate_open'
  | 'boss_phase2'
  | 'boss_defeat'
  | 'ui_click'
  | 'ui_hover';

export interface SfxEventPayload {
  readonly cue: SfxCue;
  readonly position?: Vec3Like;
  readonly intensity?: number;
}

export type CombatFeedbackPayload =
  | {
      readonly _tag: 'MeleeSwing';
      readonly comboStep: 1 | 2 | 3 | 4;
      readonly x: number;
      readonly z: number;
      readonly yaw: number;
      readonly range: number;
      readonly arcHalfRad: number;
      readonly isChronoCrit: boolean;
    }
  | {
      readonly _tag: 'DamageDealt';
      readonly targetId: number;
      readonly x: number;
      readonly y: number;
      readonly z: number;
      readonly amount: number;
      readonly isCrit: boolean;
      readonly isRupture: boolean;
      readonly isExecute: boolean;
      readonly isShieldBlocked: boolean;
    }
  | {
      readonly _tag: 'PoiseBreak';
      readonly targetId: number;
      readonly archetype: EnemyArchetype;
      readonly x: number;
      readonly z: number;
    }
  | {
      readonly _tag: 'RiftExecute';
      readonly targetId: number;
      readonly x: number;
      readonly z: number;
      readonly radius: number;
    }
  | {
      readonly _tag: 'RiftThrow';
      readonly x: number;
      readonly z: number;
      readonly dirX: number;
      readonly dirZ: number;
    }
  | {
      readonly _tag: 'RiftPlant';
      readonly x: number;
      readonly z: number;
      readonly tetheredCount: number;
    }
  | {
      readonly _tag: 'RiftRupture';
      readonly x: number;
      readonly z: number;
      readonly count: number;
    }
  | {
      readonly _tag: 'WarpStrikeNova';
      readonly fromX: number;
      readonly fromZ: number;
      readonly toX: number;
      readonly toZ: number;
      readonly radius: number;
    }
  | {
      readonly _tag: 'ChronoBreakTriggered';
      readonly x: number;
      readonly z: number;
      readonly durationSec: number;
    }
  | {
      readonly _tag: 'DashBurst';
      readonly x: number;
      readonly z: number;
      readonly dirX: number;
      readonly dirZ: number;
    }
  | {
      readonly _tag: 'HeroDamaged';
      readonly x: number;
      readonly z: number;
      readonly amount: number;
      readonly remainingHp: number;
    }
  | {
      readonly _tag: 'FlaskUsed';
      readonly x: number;
      readonly z: number;
      readonly healAmount: number;
    }
  | {
      readonly _tag: 'EnemyDied';
      readonly entityId: number;
      readonly archetype: EnemyArchetype;
      readonly x: number;
      readonly z: number;
    }
  | {
      readonly _tag: 'ShardCollected';
      readonly x: number;
      readonly z: number;
      readonly xp: number;
    }
  | {
      readonly _tag: 'LevelUp';
      readonly newLevel: number;
      readonly x: number;
      readonly z: number;
    }
  | {
      readonly _tag: 'ShrineUnlocked';
      readonly zone: ZoneId;
      readonly x: number;
      readonly z: number;
    }
  | {
      readonly _tag: 'ShrinePicked';
      readonly rune: RuneId;
      readonly x: number;
      readonly z: number;
    }
  | {
      readonly _tag: 'GateOpened';
      readonly zone: ZoneId;
      readonly z: number;
    }
  | {
      readonly _tag: 'ZoneEntered';
      readonly zone: ZoneId;
    }
  | {
      readonly _tag: 'BossPhaseShift';
      readonly phase: 2;
      readonly x: number;
      readonly z: number;
    }
  | {
      readonly _tag: 'BossDefeated';
      readonly x: number;
      readonly z: number;
    };

export type HostIntentPayload =
  | { readonly _tag: 'StartRun' }
  | { readonly _tag: 'TogglePause' }
  | { readonly _tag: 'RestartRun' }
  | { readonly _tag: 'PickShrineRune'; readonly choiceIndex: 0 | 1 | 2 }
  | { readonly _tag: 'SetAimPoint'; readonly x: number; readonly z: number };

export const SfxEvent = Descriptor.Event<SfxEventPayload>()('Game/SfxEvent');
export const CombatFeedbackEvent = Descriptor.Event<CombatFeedbackPayload>()('Game/CombatFeedbackEvent');
export const HostIntentEvent = Descriptor.Event<HostIntentPayload>()('Game/HostIntentEvent');
export const SimLogEventDescriptor = Descriptor.Event<SimLogEvent>()('Game/SimLogEvent');

export type GameFlowStateName =
  | 'Title'
  | 'Playing'
  | 'Paused'
  | 'ShrineChoice'
  | 'Victory'
  | 'Defeat';

export type BladeStateName = 'Stowed' | 'Flying' | 'Planted' | 'Recalling';

export type HeroActionName =
  | 'Idle'
  | 'Charging'
  | 'Attacking'
  | 'Dashing'
  | 'WarpStriking'
  | 'Hitstun'
  | 'Dead';

export type EnemyStateName =
  | 'Idle'
  | 'Chase'
  | 'Windup'
  | 'Active'
  | 'Recovery'
  | 'Staggered'
  | 'Dead';

export interface EnemyHudSnapshot {
  readonly id: number;
  readonly archetype: EnemyArchetype;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly poise: number;
  readonly maxPoise: number;
  readonly state: EnemyStateName;
  readonly tethered: boolean;
  readonly staggered: boolean;
}

export interface TelegraphViewSnapshot {
  readonly id: number;
  readonly shape: 'circle' | 'cone' | 'line';
  readonly x: number;
  readonly z: number;
  readonly yaw: number;
  readonly radius: number;
  readonly length: number;
  readonly width: number;
  readonly angleRad: number;
  readonly progress: number;
  readonly danger: boolean;
}

export interface ShrineViewSnapshot {
  readonly zone: ZoneId;
  readonly x: number;
  readonly z: number;
  readonly unlocked: boolean;
  readonly used: boolean;
  readonly playerInRange: boolean;
}

/**
 * Single plain-data view projection emitted by `InspectViewState`.
 * `src/view/` renders HUD, 3D camera, tether line, ground telegraphs, shrine modal,
 * and end screens strictly from this contract without touching ECS internals.
 */
export interface ViewStateSnapshot {
  readonly ticks: number;
  readonly elapsed: number;
  readonly flow: GameFlowStateName;
  readonly currentZone: ZoneId;
  readonly highestZoneUnlocked: ZoneId;
  readonly waveIndex: number;
  readonly lastInputDevice: 'desktop' | 'gamepad' | null;
  readonly hero: {
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly yaw: number;
    readonly speed: number;
    readonly hp: number;
    readonly maxHp: number;
    readonly aether: number;
    readonly maxAether: number;
    readonly dashCharges: number;
    readonly maxDashCharges: number;
    readonly flaskCharges: number;
    readonly maxFlaskCharges: number;
    readonly flaskProgress: number;
    readonly level: number;
    readonly xp: number;
    readonly xpToNext: number;
    readonly attackPower: number;
    readonly action: HeroActionName;
    readonly comboStep: number;
    readonly chargeRatio: number;
    readonly chronoCritReady: boolean;
    readonly runes: readonly RuneId[];
  };
  readonly blade: {
    readonly state: BladeStateName;
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly remainingRatio: number;
    readonly tetheredCount: number;
    readonly canThrow: boolean;
    readonly canWarp: boolean;
    readonly canRecall: boolean;
  };
  readonly chrono: {
    readonly active: boolean;
    readonly remainingRatio: number;
    readonly triggerCount: number;
  };
  readonly boss: {
    readonly active: boolean;
    readonly phase: 1 | 2;
    readonly hp: number;
    readonly maxHp: number;
    readonly poise: number;
    readonly maxPoise: number;
    readonly staggered: boolean;
  };
  readonly shrinePromptZone: ZoneId | null;
  readonly shrineChoices: readonly RuneId[];
  readonly shrines: readonly ShrineViewSnapshot[];
  readonly enemies: readonly EnemyHudSnapshot[];
  readonly telegraphs: readonly TelegraphViewSnapshot[];
  readonly stats: {
    readonly kills: number;
    readonly poiseBreaks: number;
    readonly executions: number;
    readonly riftRuptures: number;
    readonly chronoBreaks: number;
    readonly damageDealt: number;
    readonly damageTaken: number;
    readonly runDurationSec: number;
  };
}
