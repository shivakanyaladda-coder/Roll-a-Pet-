require('dotenv').config();
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { DatabaseSync } = require('node:sqlite');
const { WebSocketServer } = require('ws');

const PORT = Number(process.env.PORT || 3000);
const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
if (!process.env.JWT_SECRET) {
  console.warn('[SECURITY WARNING] JWT_SECRET not set; using temporary session key.');
}

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'db', 'rollapet.sqlite');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec(fs.readFileSync(path.join(__dirname, 'db', 'schema.sql'), 'utf8'));

function runTx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
}

// ============================================================================
// CRYPTO & AUTH HELPERS
// ============================================================================
function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash, salt };
}

function verifyPassword(password, salt, expectedHash) {
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function signToken(payload) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + 7 * 86400_000 })).toString('base64url');
  const sig = crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${body}`).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!data.exp || data.exp < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

// ============================================================================
// AUTHORITATIVE GAME DATA
// ============================================================================
const RARITIES = {
  Common:      { rank: 1, color: '#9aa5b1', glow: '#cbd2d9', cutsceneTier: 1 },
  Uncommon:    { rank: 2, color: '#2ecc71', glow: '#7bed9f', cutsceneTier: 2 },
  Rare:        { rank: 3, color: '#3498db', glow: '#70a1ff', cutsceneTier: 3 },
  Epic:        { rank: 4, color: '#9b59b6', glow: '#d980fa', cutsceneTier: 4 },
  Legendary:   { rank: 5, color: '#f39c12', glow: '#ffeaa7', cutsceneTier: 5 },
  Mythical:    { rank: 6, color: '#e84393', glow: '#fd79a8', cutsceneTier: 6 },
  Secret:      { rank: 7, color: '#1abc9c', glow: '#55efc4', cutsceneTier: 7 },
  'Ultra-Rare':{ rank: 8, color: '#ff3838', glow: '#ff9f1a', cutsceneTier: 8 }
};

const BASE_PET_CATALOGUE = [
  { id: 'sprout_pup',      name: 'Sprout Pup',        rarity: 'Common',     weight: 300000, basePower: 5,    shape: 'pup',      primary: '#78e08f', accent: '#38ada9', desc: 'A bouncy meadow pup with a leafy tail.' },
  { id: 'pebble_cub',      name: 'Pebble Cub',        rarity: 'Common',     weight: 250000, basePower: 6,    shape: 'cub',      primary: '#b8e994', accent: '#60a3bc', desc: 'Smooth rounded cub found along plaza paths.' },
  { id: 'dew_bunny',       name: 'Dewdrop Bunny',     rarity: 'Uncommon',   weight: 180000, basePower: 14,   shape: 'bunny',    primary: '#82ccdd', accent: '#f8efba', desc: 'Hops briskly leaving tiny water sparkles.' },
  { id: 'amber_kit',       name: 'Amber Foxlet',      rarity: 'Uncommon',   weight: 120000, basePower: 16,   shape: 'fox',      primary: '#f6b93b', accent: '#e55039', desc: 'Curious little fox with a glossy warm coat.' },
  { id: 'prism_owl',       name: 'Prism Owlet',       rarity: 'Rare',       weight: 70000,  basePower: 38,   shape: 'owl',      primary: '#4a69bd', accent: '#82ccdd', desc: 'Refracts starlight through polished wings.' },
  { id: 'coral_drake',     name: 'Coral Hatchling',   rarity: 'Rare',       weight: 45000,  basePower: 45,   shape: 'drake',    primary: '#ff7979', accent: '#f6e58d', desc: 'Tiny reef wyvern with glossy crests.' },
  { id: 'nebula_lynx',     name: 'Nebula Lynx',       rarity: 'Epic',       weight: 22000,  basePower: 110,  shape: 'fox',      primary: '#be2edd', accent: '#7ed6df', desc: 'Charged with violet stardust.' },
  { id: 'glacier_stag',    name: 'Glacier Guardian',  rarity: 'Epic',       weight: 8500,   basePower: 135,  shape: 'stag',     primary: '#7ed6df', accent: '#dff9fb', desc: 'Antlers forged of eternal clear ice.' },
  { id: 'solaris_griffin', name: 'Solaris Griffin',   rarity: 'Legendary',  weight: 3200,   basePower: 360,  shape: 'griffin',  primary: '#f9ca24', accent: '#ff793f', desc: 'Radiant sky guardian crowned in gold.' },
  { id: 'abyssal_levi',    name: 'Astral Seraph',     rarity: 'Mythical',   weight: 1000,   basePower: 950,  shape: 'seraph',   primary: '#ff4757', accent: '#ffa502', desc: 'Six-winged celestial spirit of pure luster.' },
  { id: 'void_monarch',    name: 'Chrono Sphinx',     rarity: 'Secret',     weight: 250,    basePower: 2500, shape: 'sphinx',   primary: '#1dd1a1', accent: '#222f3e', desc: 'Hidden sentinel drifting between timelines.' },
  { id: 'celestial_crown', name: 'Infinity Sovereign',rarity: 'Ultra-Rare', weight: 50,     basePower: 7500, shape: 'sovereign',primary: '#ff3f34', accent: '#ffd32a', desc: 'Mythic apex entity radiating prism rings.' }
];

const EXCLUSIVE_EGG_PRICE = 25;
const EXCLUSIVE_EGG_CATALOGUE = [
  { id: 'ex_jade_dragon',  name: 'Jade Sentinel',    rarity: 'Legendary',  weight: 600000, basePower: 650,   shape: 'drake',     primary: '#10ac84', accent: '#c8d6e5', desc: 'Exclusive Egg guardian carved from living jade.' },
  { id: 'ex_nova_phoenix', name: 'Nova Phoenix',     rarity: 'Mythical',   weight: 300000, basePower: 1600,  shape: 'griffin',   primary: '#ee5253', accent: '#feca57', desc: 'Reborn from pure earned dedication.' },
  { id: 'ex_quantum_halo', name: 'Quantum Monarch',  rarity: 'Secret',     weight: 85000,  basePower: 4200,  shape: 'seraph',    primary: '#0abde3', accent: '#5f27cd', desc: 'Rare anomaly hatched only from Grind Tokens.' },
  { id: 'ex_omni_core',    name: 'Omega Astral',     rarity: 'Ultra-Rare', weight: 15000,  basePower: 12000, shape: 'sovereign', primary: '#ff9ff3', accent: '#feca57', desc: 'Crown jewel of the Exclusive Egg.' }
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
  'Let\'s play a minigame!'
];

function loadPetCatalogue() {
  const row = db.prepare('SELECT value_json FROM game_config WHERE key = ?').get('pet_catalogue');
  return row ? JSON.parse(row.value_json) : BASE_PET_CATALOGUE;
}

function loadExclusiveCatalogue() {
  const row = db.prepare('SELECT value_json FROM game_config WHERE key = ?').get('exclusive_catalogue');
  return row ? JSON.parse(row.value_json) : EXCLUSIVE_EGG_CATALOGUE;
}

function getExclusiveEggPrice() {
  const row = db.prepare('SELECT value_json FROM game_config WHERE key = ?').get('exclusive_egg_price');
  return row ? Number(JSON.parse(row.value_json)) : EXCLUSIVE_EGG_PRICE;
}

// ============================================================================
// RAP (RECENT AVERAGE PRICE) ENGINE
// ============================================================================
function recordRapSale(petId, variant, rubyAmount, source) {
  const price = Math.max(1, Math.round(Number(rubyAmount)));
  const now = Date.now();
  db.prepare('INSERT INTO rap_history (pet_id, variant, ruby_value, source, recorded_at) VALUES (?, ?, ?, ?, ?)')
    .run(petId, variant, price, source, now);

  const recent = db.prepare('SELECT ruby_value FROM rap_history WHERE pet_id = ? AND variant = ? ORDER BY id DESC LIMIT 10')
    .all(petId, variant);
  const avg = Math.round(recent.reduce((s, r) => s + r.ruby_value, 0) / recent.length);
  const totalSales = db.prepare('SELECT COUNT(*) AS c FROM rap_history WHERE pet_id = ? AND variant = ?').get(petId, variant).c;

  db.prepare(`
    INSERT INTO rap_values (pet_id, variant, rap, sales_count, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(pet_id, variant) DO UPDATE SET rap = excluded.rap, sales_count = excluded.sales_count, updated_at = excluded.updated_at
  `).run(petId, variant, avg, totalSales, now);
}

function getRapMap() {
  const rows = db.prepare('SELECT pet_id, variant, rap, sales_count FROM rap_values').all();
  const map = {};
  for (const r of rows) {
    map[`${r.pet_id}:${r.variant}`] = { rap: r.rap, salesCount: r.sales_count };
  }
  return map;
}

// ============================================================================
// BOOTSTRAP OWNER ACCOUNT FROM ENVIRONMENT VARIABLES
// ============================================================================
(function bootstrapOwner() {
  const ownerUser = process.env.OWNER_USERNAME;
  const ownerPass = process.env.OWNER_PASSWORD;
  if (!ownerUser || !ownerPass) {
    console.warn('[OWNER] OWNER_USERNAME / OWNER_PASSWORD not set. Owner console disabled.');
    return;
  }
  const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(ownerUser);
  const { hash, salt } = hashPassword(ownerPass);
  const now = Date.now();
  if (!existing) {
    db.prepare(`
      INSERT INTO users (username, password_hash, password_salt, role, coins, rubies, grind_tokens, created_at, last_login_at)
      VALUES (?, ?, ?, 'owner', 1000, 1000, 50, ?, ?)
    `).run(ownerUser, hash, salt, now, now);
    console.log(`[OWNER] Bootstrapped owner account "${ownerUser}".`);
  } else {
    db.prepare("UPDATE users SET password_hash = ?, password_salt = ?, role = 'owner' WHERE id = ?")
      .run(hash, salt, existing.id);
  }
})();

// ============================================================================
// EXPRESS APP & MIDDLEWARE
// ============================================================================
const app = express();
app.use(express.json({ limit: '512kb' }));
app.use(express.static(path.join(__dirname, 'public')));

function authMiddleware(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  const decoded = verifyToken(token);
  if (!decoded) return res.status(401).json({ error: 'Authentication required' });
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(decoded.userId);
  if (!user) return res.status(401).json({ error: 'Account not found' });
  if (user.is_banned) return res.status(403).json({ error: 'Account banned' });
  if (user.suspended_until && user.suspended_until > Date.now()) {
    return res.status(403).json({ error: 'Account temporarily suspended' });
  }
  req.user = user;
  next();
}

function ownerOnly(req, res, next) {
  if (!req.user || req.user.role !== 'owner') {
    return res.status(403).json({ error: 'Owner authorization required' });
  }
  next();
}

function sanitizeUser(u) {
  return {
    id: u.id,
    username: u.username,
    role: u.role,
    coins: u.coins,
    rubies: u.rubies,
    grindTokens: u.grind_tokens,
    totalRolls: u.total_rolls,
    luckLevel: u.luck_level,
    equipSlots: u.equip_slots,
    inventoryCapacity: u.inventory_capacity,
    multiRollUnlocked: !!u.multi_roll_unlocked,
    autoRollUnlocked: !!u.auto_roll_unlocked,
    bestPetId: u.best_pet_id,
    unlockedWorlds: JSON.parse(u.unlocked_worlds || '["starter_plaza","trading_plaza"]'),
    settings: JSON.parse(u.settings_json || '{}')
  };
}

// ============================================================================
// AUTH ROUTES
// ============================================================================
app.post('/api/auth/register', (req, res) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');
  if (!/^[a-zA-Z0-9_]{3,16}$/.test(username)) {
    return res.status(400).json({ error: 'Username must be 3-16 letters, numbers, or _.' });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  }
  if (db.prepare('SELECT id FROM users WHERE username = ?').get(username)) {
    return res.status(409).json({ error: 'Username already taken.' });
  }
  const { hash, salt } = hashPassword(password);
  const now = Date.now();
  const info = db.prepare(`
    INSERT INTO users (username, password_hash, password_salt, role, created_at, last_login_at)
    VALUES (?, ?, ?, 'player', ?, ?)
  `).run(username, hash, salt, now, now);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(info.lastInsertRowid));
  const token = signToken({ userId: user.id, role: user.role });
  res.json({ token, user: sanitizeUser(user) });
});

app.post('/api/auth/login', (req, res) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!user || !verifyPassword(password, user.password_salt, user.password_hash)) {
    return res.status(401).json({ error: 'Invalid username or password.' });
  }
  if (user.is_banned) return res.status(403).json({ error: 'Account banned.' });
  if (user.suspended_until && user.suspended_until > Date.now()) {
    return res.status(403).json({ error: 'Account temporarily suspended.' });
  }
  db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(Date.now(), user.id);
  const token = signToken({ userId: user.id, role: user.role });
  res.json({ token, user: sanitizeUser(user) });
});

app.get('/api/me', authMiddleware, (req, res) => {
  const rawPets = db.prepare('SELECT * FROM user_pets WHERE owner_id = ? ORDER BY power DESC, id DESC').all(req.user.id);
  const rapMap = getRapMap();
  const pets = rawPets.map(p => {
    const rapEntry = rapMap[`${p.pet_id}:${p.variant}`] || { rap: 0, salesCount: 0 };
    return { ...p, rap: rapEntry.rap, salesCount: rapEntry.salesCount };
  });
  const collection = db.prepare('SELECT * FROM collection_index WHERE user_id = ?').all(req.user.id);
  const history = db.prepare('SELECT * FROM roll_history WHERE user_id = ? ORDER BY id DESC LIMIT 30').all(req.user.id);
  const tokenHistory = db.prepare('SELECT * FROM token_ledger WHERE user_id = ? ORDER BY id DESC LIMIT 30').all(req.user.id);
  res.json({ user: sanitizeUser(req.user), pets, collection, history, tokenHistory, rapMap });
});

// ============================================================================
// CATALOGUE, RAP & LEADERBOARDS
// ============================================================================
app.get('/api/catalogue', (req, res) => {
  const petCatalogue = loadPetCatalogue();
  const exclusiveCatalogue = loadExclusiveCatalogue();
  const totalWeight = petCatalogue.reduce((s, p) => s + p.weight, 0);
  const exTotalWeight = exclusiveCatalogue.reduce((s, p) => s + p.weight, 0);
  const rapMap = getRapMap();
  res.json({
    rarities: RARITIES,
    worlds: WORLDS,
    safeChatPresets: SAFE_CHAT_PRESETS,
    exclusiveEggPrice: getExclusiveEggPrice(),
    rapMap,
    pets: petCatalogue.map(p => ({
      ...p,
      probability: p.weight / totalWeight,
      oneIn: Math.round(totalWeight / p.weight),
      rapNormal: rapMap[`${p.id}:Normal`]?.rap || 0
    })),
    exclusivePets: exclusiveCatalogue.map(p => ({
      ...p,
      probability: p.weight / exTotalWeight,
      oneIn: Math.round(exTotalWeight / p.weight),
      rapNormal: rapMap[`${p.id}:Normal`]?.rap || 0
    }))
  });
});

app.get('/api/leaderboards', (req, res) => {
  const topRolls = db.prepare('SELECT username, total_rolls FROM users WHERE is_banned = 0 ORDER BY total_rolls DESC LIMIT 15').all();
  const topRubies = db.prepare('SELECT username, rubies FROM users WHERE is_banned = 0 ORDER BY rubies DESC LIMIT 15').all();
  const topTokens = db.prepare('SELECT username, grind_tokens FROM users WHERE is_banned = 0 ORDER BY grind_tokens DESC LIMIT 15').all();
  res.json({ topRolls, topRubies, topTokens });
});

// ============================================================================
// AUTHORITATIVE RNG ROLLING & EXCLUSIVE EGG
// ============================================================================
function rollFromWeightedCatalogue(catalogue, luckLevel = 1) {
  const adjusted = catalogue.map(p => {
    const rank = RARITIES[p.rarity]?.rank || 1;
    const boost = rank >= 3 ? 1 + (luckLevel - 1) * 0.12 : 1;
    return { pet: p, adjWeight: Math.max(1, Math.round(p.weight * boost)) };
  });
  const totalWeight = adjusted.reduce((s, x) => s + x.adjWeight, 0);
  const draw = crypto.randomInt(0, totalWeight);
  let acc = 0;
  let chosen = adjusted[0].pet;
  for (const item of adjusted) {
    acc += item.adjWeight;
    if (draw < acc) { chosen = item.pet;
