const RARITIES = {
  Common:       { rank: 1, color: '#9aa5b1', glow: '#cbd2d9', cutsceneTier: 1 },
  Uncommon:     { rank: 2, color: '#2ecc71', glow: '#7bed9f', cutsceneTier: 2 },
  Rare:         { rank: 3, color: '#3498db', glow: '#70a1ff', cutsceneTier: 3 },
  Epic:         { rank: 4, color: '#9b59b6', glow: '#d980fa', cutsceneTier: 4 },
  Legendary:    { rank: 5, color: '#f39c12', glow: '#ffeaa7', cutsceneTier: 5 },
  Mythical:     { rank: 6, color: '#e84393', glow: '#fd79a8', cutsceneTier: 6 },
  Secret:       { rank: 7, color: '#1abc9c', glow: '#55efc4', cutsceneTier: 7 },
  'Ultra-Rare': { rank: 8, color: '#ff3838', glow: '#ff9f1a', cutsceneTier: 8 }
};

const BASE_PET_CATALOGUE = [
  { id: 'sprout_pup',      name: 'Sprout Pup',         rarity: 'Common',     weight: 300000, basePower: 5,    shape: 'pup',       primary: '#78e08f', accent: '#38ada9', desc: 'A bouncy meadow pup with a leafy tail.' },
  { id: 'pebble_cub',      name: 'Pebble Cub',         rarity: 'Common',     weight: 250000, basePower: 6,    shape: 'cub',       primary: '#b8e994', accent: '#60a3bc', desc: 'Smooth rounded cub found along plaza paths.' },
  { id: 'dew_bunny',       name: 'Dewdrop Bunny',      rarity: 'Uncommon',   weight: 180000, basePower: 14,   shape: 'bunny',     primary: '#82ccdd', accent: '#f8efba', desc: 'Hops briskly leaving tiny water sparkles.' },
  { id: 'amber_kit',       name: 'Amber Foxlet',       rarity: 'Uncommon',   weight: 120000, basePower: 16,   shape: 'fox',       primary: '#f6b93b', accent: '#e55039', desc: 'Curious little fox with a glossy warm coat.' },
  { id: 'prism_owl',       name: 'Prism Owlet',        rarity: 'Rare',       weight: 70000,  basePower: 38,   shape: 'owl',       primary: '#4a69bd', accent: '#82ccdd', desc: 'Refracts starlight through polished wings.' },
  { id: 'coral_drake',     name: 'Coral Hatchling',    rarity: 'Rare',       weight: 45000,  basePower: 45,   shape: 'drake',     primary: '#ff7979', accent: '#f6e58d', desc: 'Tiny reef wyvern with glossy crests.' },
  { id: 'nebula_lynx',     name: 'Nebula Lynx',        rarity: 'Epic',       weight: 22000,  basePower: 110,  shape: 'fox',       primary: '#be2edd', accent: '#7ed6df', desc: 'Charged with violet stardust.' },
  { id: 'glacier_stag',    name: 'Glacier Guardian',   rarity: 'Epic',       weight: 8500,   basePower: 135,  shape: 'stag',      primary: '#7ed6df', accent: '#dff9fb', desc: 'Antlers forged of eternal clear ice.' },
  { id: 'solaris_griffin', name: 'Solaris Griffin',    rarity: 'Legendary',  weight: 3200,   basePower: 360,  shape: 'griffin',   primary: '#f9ca24', accent: '#ff793f', desc: 'Radiant sky guardian crowned in gold.' },
  { id: 'abyssal_levi',    name: 'Astral Seraph',      rarity: 'Mythical',   weight: 1000,   basePower: 950,  shape: 'seraph',    primary: '#ff4757', accent: '#ffa502', desc: 'Six-winged celestial spirit of pure luster.' },
  { id: 'void_monarch',    name: 'Chrono Sphinx',      rarity: 'Secret',     weight: 250,    basePower: 2500, shape: 'sphinx',    primary: '#1dd1a1', accent: '#222f3e', desc: 'Hidden sentinel drifting between timelines.' },
  { id: 'celestial_crown', name: 'Infinity Sovereign', rarity: 'Ultra-Rare', weight: 50,     basePower: 7500, shape: 'sovereign', primary: '#ff3f34', accent: '#ffd32a', desc: 'Mythic apex entity radiating prism rings.' }
];

const EXCLUSIVE_EGG_PRICE = 25;
const EXCLUSIVE_EGG_CATALOGUE = [
  { id: 'ex_jade_dragon',  name: 'Jade Sentinel',   rarity: 'Legendary',  weight: 600000, basePower: 650,   shape: 'drake',     primary: '#10ac84', accent: '#c8d6e5', desc: 'Exclusive Egg guardian carved from living jade.' },
  { id: 'ex_nova_phoenix', name: 'Nova Phoenix',    rarity: 'Mythical',   weight: 300000, basePower: 1600,  shape: 'griffin',   primary: '#ee5253', accent: '#feca57', desc: 'Reborn from pure earned dedication.' },
  { id: 'ex_quantum_halo', name: 'Quantum Monarch', rarity: 'Secret',     weight: 85000,  basePower: 4200,  shape: 'seraph',    primary: '#0abde3', accent: '#5f27cd', desc: 'Rare anomaly hatched only from Grind Tokens.' },
  { id: 'ex_omni_core',    name: 'Omega Astral',    rarity: 'Ultra-Rare', weight: 15000,  basePower: 12000, shape: 'sovereign', primary: '#ff9ff3', accent: '#feca57', desc: 'Crown jewel of the Exclusive Egg.' }
];

const WORLDS = [
  { id: 'starter_plaza',    name: 'Starter Plaza',    unlockCoins: 0,      sky: '#74b9ff', ground: '#55efc4', accent: '#ffeaa7' },
  { id: 'green_fields',     name: 'Green Fields',     unlockCoins: 250,    sky: '#81ecec', ground: '#2ecc71', accent: '#f9ca24' },
  { id: 'desert_kingdom',   name: 'Desert Kingdom',   unlockCoins: 1000,   sky: '#fab1a0', ground: '#f6b93b', accent: '#e55039' },
  { id: 'frozen_world',     name: 'Frozen World',     unlockCoins: 3000,   sky: '#c7ecee', ground: '#dff9fb', accent: '#48dbfb' },
  { id: 'volcano_world',    name: 'Volcano World',    unlockCoins: 7500,   sky: '#ff7675', ground: '#2d3436', accent: '#e17055' },
  { id: 'crystal_caverns',  name: 'Crystal Caverns',  unlockCoins: 15000,  sky: '#2c2c54', ground: '#40407a', accent: '#706fd3' },
  { id: 'sky_islands',      name: 'Sky Islands',      unlockCoins: 30000,  sky: '#70a1ff', ground: '#f1f2f6', accent: '#ffa502' },
  { id: 'cyber_world',      name: 'Cyber World',      unlockCoins: 60000,  sky: '#0c2461', ground: '#1e3799', accent: '#00d2d3' },
  { id: 'secret_dimension', name: 'Secret Dimension', unlockCoins: 120000, sky: '#192a56', ground: '#2f3640', accent: '#e84393' },
  { id: 'trading_plaza',    name: 'Trading Plaza',    unlockCoins: 0,      sky: '#a29bfe', ground: '#dfe6e9', accent: '#00cec9' }
];

const QUESTS = [
  { id: 'daily_roll_10',   type: 'daily',     title: 'Daily Roller',        desc: 'Roll 10 pets today',        target: 10,  metric: 'total_rolls', rewardCoins: 150,  rewardRubies: 50,  rewardTokens: 5 },
  { id: 'daily_minigame',  type: 'daily',     title: 'Arcade Challenger',   desc: 'Complete 1 minigame today', target: 1,   metric: 'minigames',   rewardCoins: 120,  rewardRubies: 75,  rewardTokens: 6 },
  { id: 'mile_rolls_25',   type: 'milestone', title: 'Dedicated Collector', desc: 'Reach 25 total rolls',      target: 25,  metric: 'total_rolls', rewardCoins: 300,  rewardRubies: 150, rewardTokens: 10 },
  { id: 'mile_rolls_100',  type: 'milestone', title: 'Dice Master',         desc: 'Reach 100 total rolls',     target: 100, metric: 'total_rolls', rewardCoins: 1200, rewardRubies: 400, rewardTokens: 25 },
  { id: 'mile_discover_6', type: 'milestone', title: 'Pet Encyclopedist',   desc: 'Discover 6 unique pets',    target: 6,   metric: 'discovered',  rewardCoins: 500,  rewardRubies: 250, rewardTokens: 15 }
];

const SAFE_CHAT_PRESETS = [
  'Hello everyone!',
  'Good luck on your rolls!',
  'Anyone want to trade for Rubies in Trading Plaza?',
  'Check out my new pet!',
  'GG!',
  "Let's play a minigame!"
];

module.exports = { RARITIES, BASE_PET_CATALOGUE, EXCLUSIVE_EGG_PRICE, EXCLUSIVE_EGG_CATALOGUE, WORLDS, QUESTS, SAFE_CHAT_PRESETS };
