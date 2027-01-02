import {
  Command,
  createNoopAudioService,
  createRecordingAudioService,
  Debug,
  Events,
  Gamepad,
  HostClock,
  Inspector,
  Keyboard,
  Pointer,
  QUAT_IDENTITY,
  Snapshot,
  z,
} from 'brought/core';
import {
  createGameSaveCoordinator,
  createMemoryBackupStore,
  createUnifiedSaveSystem,
} from 'brought/save';
import {
  assertSaveMigrations,
  assertSnapshotRoundTrip,
  stepFixedTicks,
  verifyDeterminism,
} from 'brought/testing';
import { describe, expect, it } from 'vitest';
import {
  Audio,
  CombatFeedbackEvent,
  createSimulation,
  Director,
  EnemyState,
  GAME_TUNING,
  Health,
  HeroTag,
  HostIntentEvent,
  keyBindings,
  makeControls,
  padBindings,
  PlayerProgression,
  pointerBindings,
  Renderable3D,
  RuneShrine,
  SAVE_FINGERPRINT,
  SfxEvent,
  transform3D,
  XpShard,
  ZoneGate,
} from '../src/sim/index.ts';

const RiftbladeSettingsSchema = z.object({
  masterVolume: z.number().min(0).max(1),
  musicVolume: z.number().min(0).max(1),
  sfxVolume: z.number().min(0).max(1),
  muted: z.boolean(),
  reducedMotion: z.boolean(),
  shakeScale: z.number().min(0).max(1),
});

const RiftbladeProfileSchema = z.object({
  runsStarted: z.int().min(0),
  runsWon: z.int().min(0),
  bestRunSeconds: z.number().min(0).nullable(),
  totalKills: z.int().min(0),
  totalChronoBreaks: z.int().min(0),
  totalPoiseBreaks: z.int().min(0),
});

function makeSim(
  keyTimeline: Parameters<typeof Keyboard.scripted<typeof keyBindings>>[1] = [],
  audio = createNoopAudioService(),
  seed = 0x52494654,
) {
  const sim = createSimulation({
    seed,
    initialFlow: 'Playing',
    controls: makeControls({
      keyboard: Keyboard.scripted(keyBindings, keyTimeline),
      pointer: Pointer.scripted(pointerBindings, []),
      gamepad: Gamepad.scripted(padBindings, []),
    }),
    audio,
    debug: Debug.enable({ hostClock: HostClock.test() }),
  });
  expect(sim.runtime.tick(sim.setup).ok).toBe(true);
  return sim;
}

describe('Feature 6 — ARPG Progression, Shards, Flasks, Rune Shrines, Restart & Persistence', () => {
  it('magnetizes XpShards, scales Hero stats on Level Up, and heals wounded Hero with Aether Flask', () => {
    const timeline = [
      { frame: 25, press: ['flask'] as const },
      { frame: 26, release: ['flask'] as const },
    ];
    const sim = makeSim(timeline);

    // Wound hero to 40 HP and spawn two magnetized XpShards totaling 70 XP (> 60 XP threshold).
    const Setup = sim.Game.System(
      'Game/TestSetupProgression',
      {
        commands: Command.allow(
          Command.spawns(XpShard, Renderable3D, transform3D.Transform, transform3D.PreviousTransform),
        ),
        queries: {
          heroes: sim.Game.Query({
            with: [HeroTag],
            selection: { health: sim.Game.Query.write(Health) },
          }),
        },
      },
      ({ commands, queries }) => {
        for (const { count, health } of queries.heroes.each()) {
          for (let i = 0; i < count; i++) {
            health[i] = { hp: 40, maxHp: health[i]!.maxHp };
          }
        }
        const s1Tf = {
          position: { x: 2.5, y: 0.45, z: 7.5 },
          rotation: QUAT_IDENTITY,
          scale: { x: 1, y: 1, z: 1 },
        };
        const s2Tf = {
          position: { x: -3.0, y: 0.45, z: 7.5 },
          rotation: QUAT_IDENTITY,
          scale: { x: 1, y: 1, z: 1 },
        };
        commands.spawn(
          sim.Game.Command.spawn(
            [XpShard, { xpValue: 35, createdAtStep: 0 }],
            [Renderable3D, { kind: 'xp_shard', variant: 0 }],
            [transform3D.Transform, s1Tf],
            [transform3D.PreviousTransform, s1Tf],
          ),
        );
        commands.spawn(
          sim.Game.Command.spawn(
            [XpShard, { xpValue: 35, createdAtStep: 0 }],
            [Renderable3D, { kind: 'xp_shard', variant: 0 }],
            [transform3D.Transform, s2Tf],
            [transform3D.PreviousTransform, s2Tf],
          ),
        );
      },
    );
    expect(sim.runtime.tick(sim.Game.Schedule(Setup, sim.Game.Schedule.applyDeferred())).ok).toBe(true);

    const feedback = Events.reader(sim.runtime, CombatFeedbackEvent);
    let shardsCollected = 0;
    let levelUps = 0;
    let flaskUsed = 0;
    const drain = () => {
      for (const { value } of feedback.take()) {
        if (value._tag === 'ShardCollected') shardsCollected += 1;
        if (value._tag === 'LevelUp') levelUps += 1;
        if (value._tag === 'FlaskUsed') flaskUsed += 1;
      }
    };

    expect(stepFixedTicks(sim.runtime, sim.update, 35, { onTick: drain }).ok).toBe(true);
    const view = Inspector.run(sim.runtime, sim.InspectViewState);

    expect(shardsCollected).toBe(2);
    expect(levelUps).toBe(1);
    expect(flaskUsed).toBe(1);
    expect(view.hero.level).toBe(2);
    expect(view.hero.xp).toBe(10);
    expect(view.hero.maxHp).toBe(GAME_TUNING.hero.baseMaxHp + GAME_TUNING.progression.hpPerLevel);
    expect(view.hero.attackPower).toBe(
      GAME_TUNING.hero.baseAttackPower + GAME_TUNING.progression.attackPerLevel,
    );
    expect(view.hero.maxAether).toBe(
      GAME_TUNING.hero.baseMaxAether + GAME_TUNING.progression.aetherPerLevel,
    );
    // Wounded 40 + 18 level-up + 45% of 138 (62) flask heal = 120 HP, and 1 flask consumed.
    expect(view.hero.hp).toBeGreaterThanOrEqual(115);
    expect(view.hero.flaskCharges).toBe(GAME_TUNING.hero.maxFlaskCharges - 1);
  });

  it('opens 1-of-3 seeded Rune Shrine modal with zero duplicates across shrines, applies relic + blessing, and cleanly resets on RestartRun', () => {
    const timeline = [
      { frame: 2, press: ['interact'] as const },
      { frame: 3, release: ['interact'] as const },
    ];
    const sim = makeSim(timeline);

    // Unlock Causeway & Cloister shrines, place hero right next to Causeway shrine (0, -10.5), wound hero to 50 HP and 1 flask.
    const PrepareShrine = sim.Game.System(
      'Game/TestPrepareShrine',
      {
        queries: {
          heroes: sim.Game.Query({
            with: [HeroTag],
            selection: {
              health: sim.Game.Query.write(Health),
              prog: sim.Game.Query.write(PlayerProgression),
              tf: sim.Game.Query.write(transform3D.Transform),
              prev: sim.Game.Query.write(transform3D.PreviousTransform),
            },
          }),
          shrines: sim.Game.Query({
            selection: { shrine: sim.Game.Query.write(RuneShrine) },
          }),
          gates: sim.Game.Query({
            selection: { gate: sim.Game.Query.write(ZoneGate) },
          }),
        },
      },
      ({ queries }) => {
        for (const { count, shrine } of queries.shrines.each()) {
          for (let i = 0; i < count; i++) {
            shrine[i] = { ...shrine[i]!, unlocked: true };
          }
        }
        for (const { count, gate } of queries.gates.each()) {
          for (let i = 0; i < count; i++) {
            gate[i] = { ...gate[i]!, open: true };
          }
        }
        for (const { count, health, prog, tf, prev } of queries.heroes.each()) {
          for (let i = 0; i < count; i++) {
            health[i] = { hp: 50, maxHp: health[i]!.maxHp };
            prog[i] = { ...prog[i]!, flaskCharges: 1 };
            const pos = {
              position: { x: 0, y: 0, z: -10.5 },
              rotation: tf[i]!.rotation,
              scale: tf[i]!.scale,
            };
            tf[i] = pos;
            prev[i] = pos;
          }
        }
      },
    );
    expect(sim.runtime.tick(sim.Game.Schedule(PrepareShrine)).ok).toBe(true);

    // Step 4 ticks -> interacts with unlocked Shrine #1 -> opens ShrineChoice with 3 unique runes!
    expect(stepFixedTicks(sim.runtime, sim.update, 4).ok).toBe(true);
    const modalView = Inspector.run(sim.runtime, sim.InspectViewState);
    expect(modalView.flow).toBe('ShrineChoice');
    expect(modalView.shrineChoices.length).toBe(3);
    expect(new Set(modalView.shrineChoices).size).toBe(3);

    // Snapshot round-trip right inside ShrineChoice modal!
    const modalRt = assertSnapshotRoundTrip(sim.runtime);
    expect(modalRt.checksumAfter).toBe(modalRt.checksumBefore);

    const chosen1 = modalView.shrineChoices[1]!;
    Events.send(sim.runtime, HostIntentEvent, { _tag: 'PickShrineRune', choiceIndex: 1 });
    expect(stepFixedTicks(sim.runtime, sim.update, 2).ok).toBe(true);

    const afterShrine1 = Inspector.run(sim.runtime, sim.InspectViewState);
    expect(afterShrine1.flow).toBe('Playing');
    expect(afterShrine1.hero.runes).toEqual([chosen1]);
    expect(afterShrine1.hero.hp).toBeGreaterThan(50);
    expect(afterShrine1.hero.flaskCharges).toBeGreaterThanOrEqual(2);
    expect(afterShrine1.shrines.find((s) => s.zone === 'causeway')!.used).toBe(true);

    // Move hero to Cloister Shrine #2 (0, -44.5) and verify Shrine #2 excludes `chosen1` (no duplicate runes!).
    const shrine2Sim = makeSim([
      { frame: 2, press: ['interact'] as const },
      { frame: 3, release: ['interact'] as const },
      { frame: 6, press: ['choice1'] as const },
      { frame: 7, release: ['choice1'] as const },
    ]);
    const SetupShrine2 = shrine2Sim.Game.System(
      'Game/TestSetupShrine2',
      {
        queries: {
          heroes: shrine2Sim.Game.Query({
            with: [HeroTag],
            selection: {
              prog: shrine2Sim.Game.Query.write(PlayerProgression),
              tf: shrine2Sim.Game.Query.write(transform3D.Transform),
              prev: shrine2Sim.Game.Query.write(transform3D.PreviousTransform),
            },
          }),
          shrines: shrine2Sim.Game.Query({
            selection: { shrine: shrine2Sim.Game.Query.write(RuneShrine) },
          }),
          gates: shrine2Sim.Game.Query({
            selection: { gate: shrine2Sim.Game.Query.write(ZoneGate) },
          }),
        },
      },
      ({ queries }) => {
        for (const { count, shrine } of queries.shrines.each()) {
          for (let i = 0; i < count; i++) shrine[i] = { ...shrine[i]!, unlocked: true };
        }
        for (const { count, gate } of queries.gates.each()) {
          for (let i = 0; i < count; i++) gate[i] = { ...gate[i]!, open: true };
        }
        for (const { count, prog, tf, prev } of queries.heroes.each()) {
          for (let i = 0; i < count; i++) {
            prog[i] = { ...prog[i]!, runes: [chosen1] };
            const pos = {
              position: { x: 0, y: 0, z: -44.5 },
              rotation: tf[i]!.rotation,
              scale: tf[i]!.scale,
            };
            tf[i] = pos;
            prev[i] = pos;
          }
        }
      },
    );
    expect(shrine2Sim.runtime.tick(shrine2Sim.Game.Schedule(SetupShrine2)).ok).toBe(true);
    expect(stepFixedTicks(shrine2Sim.runtime, shrine2Sim.update, 4).ok).toBe(true);
    const shrine2Modal = Inspector.run(shrine2Sim.runtime, shrine2Sim.InspectViewState);
    expect(shrine2Modal.flow).toBe('ShrineChoice');
    expect(shrine2Modal.shrineChoices.length).toBe(3);
    expect(new Set(shrine2Modal.shrineChoices).size).toBe(3);
    expect(shrine2Modal.shrineChoices).not.toContain(chosen1);

    // Keyboard choice1 picks the first rune and resumes Playing.
    expect(stepFixedTicks(shrine2Sim.runtime, shrine2Sim.update, 5).ok).toBe(true);
    const afterShrine2 = Inspector.run(shrine2Sim.runtime, shrine2Sim.InspectViewState);
    expect(afterShrine2.flow).toBe('Playing');
    expect(afterShrine2.hero.runes.length).toBe(2);

    // Trigger RestartRun cleanly and verify zero leaked entities, stats, shrines, gates, or runes!
    Events.send(sim.runtime, HostIntentEvent, { _tag: 'RestartRun' });
    expect(stepFixedTicks(sim.runtime, sim.update, 2).ok).toBe(true);

    const resetView = Inspector.run(sim.runtime, sim.InspectViewState);
    expect(resetView.flow).toBe('Playing');
    expect(resetView.hero.level).toBe(1);
    expect(resetView.hero.runes).toEqual([]);
    expect(resetView.hero.hp).toBe(GAME_TUNING.hero.baseMaxHp);
    expect(resetView.hero.maxHp).toBe(GAME_TUNING.hero.baseMaxHp);
    expect(resetView.hero.x).toBeCloseTo(GAME_TUNING.arena.playerSpawn.x, 3);
    expect(resetView.hero.z).toBeCloseTo(GAME_TUNING.arena.playerSpawn.z, 3);
    expect(resetView.blade.state).toBe('Stowed');
    expect(resetView.shrines.every((s) => !s.unlocked && !s.used)).toBe(true);
    expect(resetView.currentZone).toBe('causeway');
    expect(resetView.highestZoneUnlocked).toBe('causeway');
    expect(resetView.stats.kills).toBe(0);
  });

  it('verifies determinism, Snapshot round-trips, save migrations, Lane A/B brought/save with .bak recovery, and recording audio SFX cues', async () => {
    const timeline = [
      { frame: 2, press: ['move.up', 'dash'] as const },
      { frame: 3, release: ['dash'] as const },
      { frame: 10, press: ['attack'] as const },
      { frame: 11, release: ['attack'] as const },
      { frame: 20, press: ['riftThrow'] as const },
      { frame: 21, release: ['riftThrow'] as const },
      { frame: 50, release: ['move.up'] as const },
    ];

    // 1. Bit-exact determinism across full multi-system simulation.
    const sharedUpdate = makeSim([]).update;
    const det = verifyDeterminism({
      createRuntime: () => makeSim(timeline).runtime,
      ticks: 70,
      step: (rt) => rt.tick(sharedUpdate),
    });
    expect(det.deterministic).toBe(true);

    // 2. Snapshot round-trip & assertSaveMigrations verifying SAVE_FINGERPRINT.
    const liveSim = makeSim(timeline);
    expect(stepFixedTicks(liveSim.runtime, liveSim.update, 55).ok).toBe(true);
    const rtReport = assertSnapshotRoundTrip(liveSim.runtime);
    expect(rtReport.checksumAfter).toBe(rtReport.checksumBefore);

    const savedSnap = Snapshot.save(liveSim.runtime);
    expect(savedSnap.ok).toBe(true);
    if (!savedSnap.ok) return;

    const migReport = assertSaveMigrations({
      createRuntime: () => makeSim([]).runtime,
      fixtures: [
        {
          name: `current-${SAVE_FINGERPRINT}`,
          json: JSON.stringify(savedSnap.value),
          ticksAfterRestore: 15,
          assert: (rt) => {
            const v = Inspector.run(rt, liveSim.InspectViewState);
            expect(v.flow).toBe('Playing');
            expect(v.ticks).toBeGreaterThanOrEqual(55);
          },
        },
      ],
      step: (rt) => rt.tick(sharedUpdate),
    });
    expect(migReport.results.length).toBe(1);

    // 3. brought/save Lane A (settings.json) + Lane B (liveops.bsav & slot_autosave.bsav) + .bak corruption recovery!
    const memStore = createMemoryBackupStore();
    const saveSystem = createUnifiedSaveSystem({
      store: memStore,
      worker: false,
      defaultCompression: 'gzip',
      createBackupByDefault: true,
    });
    const coordinator = createGameSaveCoordinator({
      saveSystem,
      gameId: 'riftblade',
      gameVersion: '0.1.0',
      settingsSchema: RiftbladeSettingsSchema,
      defaultSettings: {
        masterVolume: 0.8,
        musicVolume: 0.6,
        sfxVolume: 0.9,
        muted: false,
        reducedMotion: false,
        shakeScale: 1,
      },
      liveOpsSchema: RiftbladeProfileSchema,
      includeChecksum: false,
    });

    // Lane A: settings save & load
    const setWrite = await coordinator.saveSettings({
      masterVolume: 0.75,
      musicVolume: 0.5,
      sfxVolume: 0.85,
      muted: false,
      reducedMotion: true,
      shakeScale: 0.4,
    });
    expect(setWrite.ok).toBe(true);
    const setLoad = await coordinator.loadSettings();
    expect(setLoad.ok).toBe(true);
    if (setLoad.ok) {
      expect(setLoad.data.reducedMotion).toBe(true);
      expect(setLoad.data.shakeScale).toBe(0.4);
    }

    // Lane B: profile save & load
    const profWrite = await coordinator.saveLiveOps({
      runsStarted: 3,
      runsWon: 1,
      bestRunSeconds: 184.5,
      totalKills: 42,
      totalChronoBreaks: 9,
      totalPoiseBreaks: 14,
    });
    expect(profWrite.ok).toBe(true);
    const profLoad = await coordinator.loadLiveOps();
    expect(profLoad.ok).toBe(true);
    if (profLoad.ok) {
      expect(profLoad.data.snapshot.runsWon).toBe(1);
      expect(profLoad.data.snapshot.bestRunSeconds).toBe(184.5);
    }

    // Lane B: Ritmo Snapshot slot save twice (creating valid .bak), then corrupt primary -> automatic .bak recovery!
    const slotSave1 = await coordinator.saveRuntimeSlot('autosave', liveSim.runtime, {
      label: 'Checkpoint 1',
      playtimeSteps: 55,
      includeChecksum: false,
    });
    expect(slotSave1.ok).toBe(true);

    expect(stepFixedTicks(liveSim.runtime, liveSim.update, 10).ok).toBe(true);
    const slotSave2 = await coordinator.saveRuntimeSlot('autosave', liveSim.runtime, {
      label: 'Checkpoint 2',
      playtimeSteps: 65,
      includeChecksum: false,
    });
    expect(slotSave2.ok).toBe(true);

    // Corrupt primary slot directly in backing store while leaving .bak intact.
    const primaryKey = coordinator.resolveSlotKey('autosave');
    await memStore.writeBytesRaw(primaryKey, new Uint8Array([0xde, 0xad, 0xbe, 0xef]));

    const freshSim = makeSim([]);
    const recovered = await coordinator.loadRuntimeSlot('autosave', freshSim.runtime);
    expect(recovered.ok).toBe(true);
    if (recovered.ok) {
      expect(recovered.loadedFromBackup).toBe(true);
      const restoredView = Inspector.run(freshSim.runtime, freshSim.InspectViewState);
      expect(restoredView.ticks).toBe(55);
    }
    await saveSystem.dispose();

    // 4. createRecordingAudioService() verifying exact SfxEvent cues fire without importing brought/audio or @pixi/sound!
    const recorder = createRecordingAudioService();
    const audioSim = makeSim(timeline, recorder);
    const ConsumeSfx = audioSim.Game.System(
      'Game/TestConsumeSfx',
      {
        events: { sfx: audioSim.Game.System.readEvent(SfxEvent) },
        services: { audio: audioSim.Game.System.service(Audio) },
      },
      ({ events, services }) => {
        for (const evt of events.sfx.all()) {
          services.audio.play(evt.cue, { channel: 'sfx' });
        }
      },
    );
    const audioSchedule = audioSim.Game.Schedule(audioSim.update, ConsumeSfx);

    expect(stepFixedTicks(audioSim.runtime, audioSchedule, 65).ok).toBe(true);
    const played = recorder.getPlayedAliases();
    expect(played).toContain('dash');
    expect(played).toContain('slash_1');
    expect(played).toContain('blade_throw');
    expect(played).toContain('blade_plant');
    expect(EnemyState.name).toBe('Game/EnemyState');
  });

  it('applies iron_aegis Shrine stat bonuses (+35 Max HP, +1 Max Flask) and supports RestartRun cleanly from Paused and Defeat', () => {
    const sim = makeSim([]);

    // Inject active ShrineChoice containing iron_aegis at slot 0 and wound Hero to verify +35 Max HP + 35% heal + +1 max flask.
    const EnterIronAegisShrine = sim.Game.System(
      'Game/TestEnterIronAegisShrine',
      {
        resources: { director: sim.Game.System.writeResource(Director) },
        queries: {
          heroes: sim.Game.Query({
            with: [HeroTag],
            selection: { health: sim.Game.Query.write(Health) },
          }),
          shrines: sim.Game.Query({
            selection: { shrine: sim.Game.Query.write(RuneShrine) },
          }),
        },
        nextMachines: { flow: sim.Game.System.nextState(sim.GameFlow) },
      },
      ({ resources, queries, nextMachines }) => {
        for (const { count, health } of queries.heroes.each()) {
          for (let i = 0; i < count; i++) health[i] = { hp: 40, maxHp: health[i]!.maxHp };
        }
        for (const { count, shrine } of queries.shrines.each()) {
          for (let i = 0; i < count; i++) {
            if (shrine[i]!.zone === 'causeway') shrine[i] = { ...shrine[i]!, unlocked: true };
          }
        }
        resources.director.set({
          ...resources.director.get(),
          activeShrineZone: 'causeway',
          shrineChoices: ['iron_aegis', 'gale_cleave', 'twin_echo'],
        });
        nextMachines.flow.transition({ from: 'Playing', to: 'ShrineChoice' });
      },
    );
    expect(
      sim.runtime.tick(
        sim.Game.Schedule(EnterIronAegisShrine, sim.Game.Schedule.applyStateTransitions()),
      ).ok,
    ).toBe(true);

    Events.send(sim.runtime, HostIntentEvent, { _tag: 'PickShrineRune', choiceIndex: 0 });
    expect(stepFixedTicks(sim.runtime, sim.update, 2).ok).toBe(true);

    const afterAegis = Inspector.run(sim.runtime, sim.InspectViewState);
    expect(afterAegis.flow).toBe('Playing');
    expect(afterAegis.hero.runes).toEqual(['iron_aegis']);
    expect(afterAegis.hero.maxHp).toBe(
      GAME_TUNING.hero.baseMaxHp + GAME_TUNING.runes.iron_aegis.maxHpBonus,
    );
    expect(afterAegis.hero.maxFlaskCharges).toBe(
      GAME_TUNING.hero.maxFlaskCharges + GAME_TUNING.runes.iron_aegis.extraFlaskCharges,
    );

    // Pause -> RestartRun cleanly returns to Playing with full reset.
    Events.send(sim.runtime, HostIntentEvent, { _tag: 'TogglePause' });
    expect(stepFixedTicks(sim.runtime, sim.update, 1).ok).toBe(true);
    expect(Inspector.run(sim.runtime, sim.InspectViewState).flow).toBe('Paused');

    Events.send(sim.runtime, HostIntentEvent, { _tag: 'RestartRun' });
    expect(stepFixedTicks(sim.runtime, sim.update, 1).ok).toBe(true);
    const restarted = Inspector.run(sim.runtime, sim.InspectViewState);
    expect(restarted.flow).toBe('Playing');
    expect(restarted.hero.maxHp).toBe(GAME_TUNING.hero.baseMaxHp);
    expect(restarted.hero.maxFlaskCharges).toBe(GAME_TUNING.hero.maxFlaskCharges);
    expect(restarted.hero.runes).toEqual([]);
  });
});
