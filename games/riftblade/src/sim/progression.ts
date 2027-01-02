import {
  Command,
  Condition,
  Random,
} from 'brought/core';
import { CombatFeedbackEvent, SfxEvent, SimLogEventDescriptor } from './events.ts';
import {
  Director,
  Health,
  HeroCombatState,
  HeroTag,
  Input,
  PlayerProgression,
  Rng,
  RuneShrine,
  Tuning,
  XpShard,
  gameClock,
  transform3D,
  type BoundGame,
  type GameFlowMachine,
} from './schema.ts';
import { ALL_RUNE_IDS, type RuneId } from './tuning.ts';

export interface ProgressionTuningView {
  readonly hero: {
    readonly flaskHealPercent: number;
  };
  readonly progression: {
    readonly xpGrowthFactor: number;
    readonly hpPerLevel: number;
    readonly attackPerLevel: number;
    readonly aetherPerLevel: number;
    readonly shardMagnetRadius: number;
    readonly shardCollectRadius: number;
    readonly shardSpeed: number;
    readonly shrineHealPercent: number;
  };
  readonly runes: {
    readonly iron_aegis: {
      readonly maxHpBonus: number;
      readonly extraFlaskCharges: number;
    };
  };
}

/**
 * Deterministically draws up to `count` unique Rune relics not already owned
 * by the Hero using Ritmo's seeded `Random` generator.
 */
export function drawUniqueRuneChoices(
  random: Random.Random,
  ownedRunes: readonly RuneId[],
  count: number = 3,
): readonly RuneId[] {
  const available: RuneId[] = [];
  for (let i = 0; i < ALL_RUNE_IDS.length; i++) {
    const candidate = ALL_RUNE_IDS[i]!;
    if (!ownedRunes.includes(candidate)) {
      available.push(candidate);
    }
  }
  const shuffled = random.shuffle(available);
  return shuffled.slice(0, Math.min(count, shuffled.length));
}

export interface LevelUpInput {
  readonly level: number;
  readonly xp: number;
  readonly xpToNext: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly attackPower: number;
  readonly aether: number;
  readonly maxAether: number;
  readonly flaskCharges: number;
  readonly maxFlaskCharges: number;
}

export interface LevelUpResult extends LevelUpInput {
  readonly levelsGained: number;
}

/**
 * Resolves zero or more deterministic Level-Ups from accumulated XP, scaling
 * Max HP, Attack Power, Max Aether, and Flask charges from `tuning.json`.
 */
export function applyXpAndLevelUps(
  current: LevelUpInput,
  gainedXp: number,
  tuning: ProgressionTuningView,
): LevelUpResult {
  let level = current.level;
  let xp = current.xp + gainedXp;
  let xpToNext = current.xpToNext;
  let hp = current.hp;
  let maxHp = current.maxHp;
  let attackPower = current.attackPower;
  let aether = current.aether;
  let maxAether = current.maxAether;
  let flaskCharges = current.flaskCharges;
  let levelsGained = 0;

  while (xp >= xpToNext) {
    xp -= xpToNext;
    level += 1;
    levelsGained += 1;
    xpToNext = Math.max(1, Math.round(xpToNext * tuning.progression.xpGrowthFactor));
    maxHp += tuning.progression.hpPerLevel;
    hp = Math.min(maxHp, hp + tuning.progression.hpPerLevel);
    attackPower += tuning.progression.attackPerLevel;
    maxAether += tuning.progression.aetherPerLevel;
    aether = maxAether;
    flaskCharges = Math.min(current.maxFlaskCharges, flaskCharges + 1);
  }

  return {
    level,
    xp,
    xpToNext,
    hp,
    maxHp,
    attackPower,
    aether,
    maxAether,
    flaskCharges,
    maxFlaskCharges: current.maxFlaskCharges,
    levelsGained,
  };
}

export function createProgressionSystems(Game: BoundGame, GameFlow: GameFlowMachine) {
  const isPlaying = Condition.inState(GameFlow, 'Playing');

  const StepProgressionAndShrines = Game.System(
    'Game/StepProgressionAndShrines',
    {
      resources: {
        time: Game.System.readResource(gameClock.Time),
        input: Game.System.readResource(Input),
        tuning: Game.System.readResource(Tuning),
        director: Game.System.writeResource(Director),
        rng: Game.System.writeResource(Rng),
      },
      events: {
        feedback: Game.System.writeEvent(CombatFeedbackEvent),
        sfx: Game.System.writeEvent(SfxEvent),
        simLog: Game.System.writeEvent(SimLogEventDescriptor),
      },
      nextMachines: {
        flow: Game.System.nextState(GameFlow),
      },
      commands: Command.allow(Command.despawns(XpShard)),
      queries: {
        heroes: Game.Query({
          selection: {
            hero: Game.Query.write(HeroTag),
            combat: Game.Query.read(HeroCombatState),
            progression: Game.Query.write(PlayerProgression),
            health: Game.Query.write(Health),
            transform: Game.Query.read(transform3D.Transform),
          },
        }),
        shards: Game.Query({
          selection: {
            shard: Game.Query.read(XpShard),
            transform: Game.Query.write(transform3D.Transform),
          },
        }),
        shrines: Game.Query({
          selection: {
            shrine: Game.Query.read(RuneShrine),
            transform: Game.Query.read(transform3D.Transform),
          },
        }),
      },
      when: [isPlaying],
    },
    ({ resources, events, nextMachines, commands, queries }) => {
      const time = resources.time.get();
      const dt = time.dt;
      const input = resources.input.get();
      const tuning = resources.tuning.get();

      for (const { count, hero, combat, progression, health, transform } of queries.heroes.each()) {
        if (count === 0) break;
        const curCombat = combat[0]!;
        if (curCombat._tag === 'Dead') break;

        const curHero = hero[0]!;
        const curProg = progression[0]!;
        const curHealth = health[0]!;
        const heroTf = transform[0]!;
        const hx = heroTf.position.x;
        const hz = heroTf.position.z;

        // 1. Magnetize & collect XpShards in deterministic ascending entity ID order.
        let collectedXp = 0;
        const magnetR = tuning.progression.shardMagnetRadius;
        const collectR = tuning.progression.shardCollectRadius;
        const magnetRSq = magnetR * magnetR;
        const collectRSq = collectR * collectR;

        queries.shards.eachById((sBatch, sIdx) => {
          const sEntity = sBatch.entities[sIdx]!;
          const sData = sBatch.shard[sIdx]!;
          const sTf = sBatch.transform[sIdx]!;
          const dx = hx - sTf.position.x;
          const dz = hz - sTf.position.z;
          const distSq = dx * dx + dz * dz;

          if (distSq <= collectRSq) {
            collectedXp += sData.xpValue;
            commands.despawn(sEntity);
            events.feedback.emit({
              _tag: 'ShardCollected',
              x: sTf.position.x,
              z: sTf.position.z,
              xp: sData.xpValue,
            });
            events.sfx.emit({
              cue: 'shard_pickup',
              position: { x: sTf.position.x, y: sTf.position.y, z: sTf.position.z },
            });
            return;
          }

          if (distSq <= magnetRSq && distSq > 1e-8) {
            const dist = Math.sqrt(distSq);
            const moveStep = Math.min(dist, tuning.progression.shardSpeed * dt);
            const nx = sTf.position.x + (dx / dist) * moveStep;
            const nz = sTf.position.z + (dz / dist) * moveStep;
            sBatch.transform[sIdx] = {
              position: { x: nx, y: sTf.position.y, z: nz },
              rotation: sTf.rotation,
              scale: sTf.scale,
            };
          }
        });

        let nextHp = curHealth.hp;
        let nextMaxHp = curHealth.maxHp;
        let nextAether = curHero.aether;
        let nextMaxAether = curHero.maxAether;
        let nextAttackPower = curHero.attackPower;
        let nextLevel = curProg.level;
        let nextXp = curProg.xp;
        let nextXpToNext = curProg.xpToNext;
        let nextFlaskCharges = curProg.flaskCharges;
        let dirtyHero = false;
        let dirtyProg = false;
        let dirtyHealth = false;

        if (collectedXp > 0) {
          const scaled = applyXpAndLevelUps(
            {
              level: nextLevel,
              xp: nextXp,
              xpToNext: nextXpToNext,
              hp: nextHp,
              maxHp: nextMaxHp,
              attackPower: nextAttackPower,
              aether: nextAether,
              maxAether: nextMaxAether,
              flaskCharges: nextFlaskCharges,
              maxFlaskCharges: curProg.maxFlaskCharges,
            },
            collectedXp,
            tuning,
          );
          nextLevel = scaled.level;
          nextXp = scaled.xp;
          nextXpToNext = scaled.xpToNext;
          nextHp = scaled.hp;
          nextMaxHp = scaled.maxHp;
          nextAttackPower = scaled.attackPower;
          nextAether = scaled.aether;
          nextMaxAether = scaled.maxAether;
          nextFlaskCharges = scaled.flaskCharges;
          dirtyProg = true;
          if (scaled.levelsGained > 0) {
            dirtyHero = true;
            dirtyHealth = true;
            events.feedback.emit({
              _tag: 'LevelUp',
              newLevel: nextLevel,
              x: hx,
              z: hz,
            });
            events.sfx.emit({
              cue: 'level_up',
              position: { x: hx, y: 1.0, z: hz },
            });
            events.simLog.emit({
              level: 'info',
              category: 'progression',
              message: `Level up: ${nextLevel}`,
            });
          }
        }

        // 2. Drink Aether Flask (`F` / `H` / Gamepad `Y`) when wounded and charges remain.
        if (input.actions.flask.pressed && nextFlaskCharges > 0 && nextHp < nextMaxHp) {
          const healAmount = Math.max(1, Math.round(nextMaxHp * tuning.hero.flaskHealPercent));
          const healedHp = Math.min(nextMaxHp, nextHp + healAmount);
          const actualHeal = healedHp - nextHp;
          nextHp = healedHp;
          nextFlaskCharges -= 1;
          dirtyHealth = true;
          dirtyProg = true;
          events.feedback.emit({
            _tag: 'FlaskUsed',
            x: hx,
            z: hz,
            healAmount: actualHeal,
          });
          events.sfx.emit({
            cue: 'flask_drink',
            position: { x: hx, y: 1.0, z: hz },
          });
        }

        if (dirtyHero) {
          hero[0] = {
            ...curHero,
            aether: nextAether,
            maxAether: nextMaxAether,
            attackPower: nextAttackPower,
          };
        }
        if (dirtyHealth) {
          health[0] = { hp: nextHp, maxHp: nextMaxHp };
        }
        if (dirtyProg) {
          progression[0] = {
            ...curProg,
            level: nextLevel,
            xp: nextXp,
            xpToNext: nextXpToNext,
            flaskCharges: nextFlaskCharges,
          };
        }

        // 3. Interact with an unlocked, unused Rune Shrine (`E` / Gamepad `B`).
        if (input.actions.interact.pressed) {
          let matchedZone: typeof curProg extends unknown ? 'causeway' | 'cloister' | 'sanctum' | null : never = null;
          for (const { count: sCount, shrine, transform: sTf } of queries.shrines.each()) {
            for (let s = 0; s < sCount; s++) {
              const sh = shrine[s]!;
              if (!sh.unlocked || sh.used) continue;
              const pos = sTf[s]!.position;
              const dx = hx - pos.x;
              const dz = hz - pos.z;
              if (dx * dx + dz * dz <= sh.interactRadius * sh.interactRadius) {
                matchedZone = sh.zone;
                break;
              }
            }
            if (matchedZone !== null) break;
          }

          if (matchedZone !== null) {
            const random = Random.draw(resources.rng);
            const choices = drawUniqueRuneChoices(random, curProg.runes, 3);
            if (choices.length > 0) {
              const dirNow = resources.director.get();
              resources.director.set({
                ...dirNow,
                activeShrineZone: matchedZone,
                shrineChoices: [...choices],
              });
              events.sfx.emit({
                cue: 'shrine_open',
                position: { x: hx, y: 1.0, z: hz },
              });
              nextMachines.flow.transition({ from: 'Playing', to: 'ShrineChoice' });
            }
          }
        }
        break;
      }
    },
  );

  return {
    StepProgressionAndShrines,
  };
}
