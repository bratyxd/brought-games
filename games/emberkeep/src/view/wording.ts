import type {
  DefeatCause,
  InteractableKind,
  QuestStage,
  ToastCode,
  UpgradeTrack,
  ZoneId,
} from '../data/schemas.ts';

export const ZONE_TITLES = {
  village: 'Hearthglen Hamlet',
  woods: 'Ashen Woods',
  crypt: 'Sunken Crypt',
  sanctum: 'Emberkeep Sanctum',
} as const satisfies Record<ZoneId, string>;

export const QUEST_OBJECTIVES = {
  find_key: 'Quest: Claim the Crypt Key from the Ashen Woods ruins (East)',
  unlock_gate: 'Quest: Unlock the Northern Crypt Gate in Hearthglen',
  enter_crypt: 'Quest: Descend through the Northern Gate into the Sunken Crypt',
  slay_warden: 'Quest: Slay the Dark Warden in Emberkeep Sanctum',
  victory: 'Quest Complete: Emberkeep is liberated!',
} as const satisfies Record<QuestStage, string>;

export const DEFEAT_CAUSE_LABELS = {
  goblin: 'a Goblin Raider',
  archer: 'a Bone Archer',
  skeleton: 'a Crypt Skeleton',
  sentinel: 'the Crypt Sentinel',
  warden: 'the Dark Warden',
  arrow: 'a Bone Archer arrow',
  shadow_bolt: 'a Shadow Bolt',
} as const satisfies Record<DefeatCause, string>;

export const INTERACT_LABELS = {
  shrine: '[E] Rest at Ember Shrine',
  forge: '[E] Open Blacksmith Forge',
  crypt_gate: '[E] Unlock Crypt Gate',
  chest: '[E] Open Chest',
} as const satisfies Record<InteractableKind | 'chest', string>;

export const UPGRADE_TRACK_NAMES = {
  blade: 'Blade',
  armor: 'Armor',
  satchel: 'Satchel',
} as const satisfies Record<UpgradeTrack, string>;

export const BLADE_TIER_NAMES = [
  'Iron Blade',
  'Steel Blade',
  'Tempered Blade',
  'Emberforged Blade',
] as const;

export const ARMOR_TIER_NAMES = [
  'Leather Jerkin',
  'Chain Mail',
  'Knight Plate',
  'Emberplate',
] as const;

export const SATCHEL_TIER_NAMES = [
  'Travel Pouch',
  'Alchemist Belt',
  'Grand Satchel',
] as const;

export function formatToast(code: ToastCode, amount: number): string {
  switch (code) {
    case 'shrine_rested':
      return 'Restored HP & Potions at the Ember Shrine';
    case 'chest_opened':
      return amount > 0 ? `Chest opened: +${amount} Gold` : 'Chest opened';
    case 'key_obtained':
      return 'Relic claimed: Crypt Key obtained!';
    case 'gate_unlocked':
      return 'The Northern Crypt Gate unlocks!';
    case 'gate_locked':
      return 'Locked — requires the Crypt Key from Ashen Woods';
    case 'hp_full':
      return 'Health is already full';
    case 'no_potions':
      return 'No healing potions remaining';
    case 'upgrade_bought':
      return `Forged Tier ${amount} upgrade!`;
    case 'insufficient_gold':
      return `Need ${amount} Gold to forge this upgrade`;
    case 'upgrade_maxed':
      return 'Already forged to maximum tier';
    case 'level_up':
      return `Level ${amount} reached! (+15 Max HP, +3 Attack)`;
    case 'boss_phase2':
      return 'The Dark Warden unleashes arcane fury!';
    case 'sanctum_sealed':
      return 'The Sanctum portcullis slams shut behind you!';
  }
}

export function formatElapsedTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}
