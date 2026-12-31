require('dotenv').config();
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { DatabaseSync } = require('node:sqlite');
const { RARITIES, BASE_PET_CATALOGUE, EXCLUSIVE_EGG_PRICE, EXCLUSIVE_EGG_CATALOGUE, WORLDS, QUESTS, SAFE_CHAT_PRESETS } = require('./gameData');
const { initMultiplayer } = require('./wsHandlers');

const PORT = Number(process.env.PORT || 3000);
const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'db', 'rollapet.sqlite');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec(fs.readFileSync(path.join(__dirname, 'db', 'schema.sql'), 'utf8'));

function runTx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (err) { try { db.exec('ROLLBACK'); } catch {} throw err; }
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  return { hash: crypto.scryptSync(password, salt, 64).toString('hex'), salt };
}
function verifyPassword(password, salt, expectedHash) {
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHash, 'hex');
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}
function signToken(payload) {
  const h = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const b = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + 7 * 86400_000 })).toString('base64url');
  const s = crypto.createHmac('sha256', JWT_SECRET).update(`${h}.${b}`).digest('base64url');
  return `${h}.${b}.${s}`;
}
function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [h, b, s] = parts;
  const expSig = crypto.createHmac('sha256', JWT_SECRET).update(`${h}.${b}`).digest('base64url');
  if (s.length !== expSig.length || !crypto.timingSafeEqual(Buffer.from(s), Buffer.from(expSig))) return null;
  try {
    const data = JSON.parse(Buffer.from(b, 'base64url').toString('utf8'));
    return data.exp && data.exp >= Date.now() ? data : null;
  } catch { return null; }
}

function loadPetCatalogue() {
  const r = db.prepare('SELECT value_json FROM game_config WHERE key = ?').get('pet_catalogue');
  return r ? JSON.parse(r.value_json) : BASE_PET_CATALOGUE;
}
function loadExclusiveCatalogue() {
  const r = db.prepare('SELECT value_json FROM game_config WHERE key = ?').get('exclusive_catalogue');
  return r ? JSON.parse(r.value_json) : EXCLUSIVE_EGG_CATALOGUE;
}
function getExclusiveEggPrice() {
  const r = db.prepare('SELECT value_json FROM game_config WHERE key = ?').get('exclusive_egg_price');
  return r ? Number(JSON.parse(r.value_json)) : EXCLUSIVE_EGG_PRICE;
}

function recordRapSale(petId, variant, rubyAmount, source) {
  const price = Math.max(1, Math.round(Number(rubyAmount)));
  const now = Date.now();
  db.prepare('INSERT INTO rap_history (pet_id, variant, ruby_value, source, recorded_at) VALUES (?, ?, ?, ?, ?)').run(petId, variant, price, source, now);
  const recent = db.prepare('SELECT ruby_value FROM rap_history WHERE pet_id = ? AND variant = ? ORDER BY id DESC LIMIT 10').all(petId, variant);
  const avg = Math.round(recent.reduce((s, r) => s + r.ruby_value, 0) / recent.length);
  const totalSales = db.prepare('SELECT COUNT(*) AS c FROM rap_history WHERE pet_id = ? AND variant = ?').get(petId, variant).c;
  db.prepare(`INSERT INTO rap_values (pet_id, variant, rap, sales_count, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(pet_id, variant) DO UPDATE SET rap = excluded.rap, sales_count = excluded.sales_count, updated_at = excluded.updated_at`)
    .run(petId, variant, avg, totalSales, now);
}
function getRapMap() {
  const map = {};
  for (const r of db.prepare('SELECT pet_id, variant, rap, sales_count FROM rap_values').all()) {
    map[`${r.pet_id}:${r.variant}`] = { rap: r.rap, salesCount: r.sales_count };
  }
  return map;
}

(function bootstrapOwner() {
  const u = process.env.OWNER_USERNAME, p = process.env.OWNER_PASSWORD;
  if (!u || !p) return;
  const ex = db.prepare('SELECT id FROM users WHERE username = ?').get(u);
  const { hash, salt } = hashPassword(p);
  const now = Date.now();
  if (!ex) db.prepare("INSERT INTO users (username, password_hash, password_salt, role, coins, rubies, grind_tokens, created_at, last_login_at) VALUES (?, ?, ?, 'owner', 1000, 1000, 50, ?, ?)").run(u, hash, salt, now, now);
  else db.prepare("UPDATE users SET password_hash = ?, password_salt = ?, role = 'owner' WHERE id = ?").run(hash, salt, ex.id);
})();

const app = express();
app.use(express.json({ limit: '512kb' }));
app.use(express.static(path.join(__dirname, 'public')));
const server = http.createServer(app);
const mp = initMultiplayer(server, db, { verifyToken, getRapMap, recordRapSale, runTx });

function authMiddleware(req, res, next) {
  const h = req.headers.authorization || '';
  const dec = verifyToken(h.startsWith('Bearer ') ? h.slice(7) : null);
  if (!dec) return res.status(401).json({ error: 'Authentication required' });
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(dec.userId);
  if (!user || user.is_banned) return res.status(403).json({ error: 'Access denied' });
  if (user.suspended_until && user.suspended_until > Date.now()) return res.status(403).json({ error: 'Account suspended' });
  req.user = user; next();
}
function ownerOnly(req, res, next) {
  if (!req.user || req.user.role !== 'owner') return res.status(403).json({ error: 'Owner authorization required' });
  next();
}
function sanitizeUser(u) {
  return {
    id: u.id, username: u.username, role: u.role, coins: u.coins, rubies: u.rubies, grindTokens: u.grind_tokens,
    totalRolls: u.total_rolls, luckLevel: u.luck_level, equipSlots: u.equip_slots, inventoryCapacity: u.inventory_capacity,
    multiRollUnlocked: !!u.multi_roll_unlocked, autoRollUnlocked: !!u.auto_roll_unlocked, bestPetId: u.best_pet_id,
    unlockedWorlds: JSON.parse(u.unlocked_worlds || '["starter_plaza","trading_plaza"]'), settings: JSON.parse(u.settings_json || '{}')
  };
}

app.post('/api/auth/register', (req, res) => {
  const username = String(req.body?.username || '').trim(), password = String(req.body?.password || '');
  if (!/^[a-zA-Z0-9_]{3,16}$/.test(username)) return res.status(400).json({ error: 'Username must be 3-16 letters/numbers/_.' });
  if (password.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  if (db.prepare('SELECT id FROM users WHERE username = ?').get(username)) return res.status(409).json({ error: 'Username taken.' });
  const { hash, salt } = hashPassword(password), now = Date.now();
  const info = db.prepare("INSERT INTO users (username, password_hash, password_salt, role, created_at, last_login_at) VALUES (?, ?, ?, 'player', ?, ?)").run(username, hash, salt, now, now);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(info.lastInsertRowid));
  res.json({ token: signToken({ userId: user.id, role: user.role }), user: sanitizeUser(user) });
});

app.post('/api/auth/login', (req, res) => {
  const username = String(req.body?.username || '').trim(), password = String(req.body?.password || '');
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!user || !verifyPassword(password, user.password_salt, user.password_hash)) return res.status(401).json({ error: 'Invalid credentials.' });
  if (user.is_banned) return res.status(403).json({ error: 'Account banned.' });
  db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(Date.now(), user.id);
  res.json({ token: signToken({ userId: user.id, role: user.role }), user: sanitizeUser(user) });
});

app.get('/api/me', authMiddleware, (req, res) => {
  const rapMap = getRapMap();
  const pets = db.prepare('SELECT * FROM user_pets WHERE owner_id = ? ORDER BY power DESC, id DESC').all(req.user.id)
    .map(p => ({ ...p, rap: rapMap[`${p.pet_id}:${p.variant}`]?.rap || 0 }));
  const collection = db.prepare('SELECT * FROM collection_index WHERE user_id = ?').all(req.user.id);
  res.json({ user: sanitizeUser(req.user), pets, collection, rapMap });
});

app.get('/api/catalogue', (req, res) => {
  const petsCat = loadPetCatalogue(), exCat = loadExclusiveCatalogue(), rapMap = getRapMap();
  const tot = petsCat.reduce((s, p) => s + p.weight, 0), exTot = exCat.reduce((s, p) => s + p.weight, 0);
  res.json({
    rarities: RARITIES, worlds: WORLDS, safeChatPresets: SAFE_CHAT_PRESETS, exclusiveEggPrice: getExclusiveEggPrice(), rapMap,
    pets: petsCat.map(p => ({ ...p, probability: p.weight / tot, oneIn: Math.round(tot / p.weight) })),
    exclusivePets: exCat.map(p => ({ ...p, probability: p.weight / exTot, oneIn: Math.round(exTot / p.weight) }))
  });
});

app.get('/api/leaderboards', (req, res) => {
  res.json({
    topRolls: db.prepare('SELECT username, total_rolls FROM users WHERE is_banned = 0 ORDER BY total_rolls DESC LIMIT 15').all(),
    topRubies: db.prepare('SELECT username, rubies FROM users WHERE is_banned = 0 ORDER BY rubies DESC LIMIT 15').all()
  });
});

function rollFromCat(cat, luck = 1) {
  const adj = cat.map(p => ({ pet: p, w: Math.max(1, Math.round(p.weight * ((RARITIES[p.rarity]?.rank || 1) >= 3 ? 1 + (luck - 1) * 0.12 : 1))) }));
  const tot = adj.reduce((s, x) => s + x.w, 0), draw = crypto.randomInt(0, tot);
  let acc = 0, chosen = adj[0].pet;
  for (const item of adj) { acc += item.w; if (draw < acc) { chosen = item.pet; break; } }
  const v = crypto.randomInt(0, 1000);
  const [variant, mult] = v >= 995 ? ['Shiny', 5] : v >= 980 ? ['Rainbow', 3] : v >= 935 ? ['Golden', 2] : ['Normal', 1];
  const rawTot = cat.reduce((s, p) => s + p.weight, 0);
  return { pet: chosen, variant, power: chosen.basePower * mult, oddsDenominator: Math.max(1, Math.round(rawTot / chosen.weight)) };
}

function grantPet(userId, pet, variant, power, via, odds) {
  const now = Date.now();
  const ins = db.prepare('INSERT INTO user_pets (owner_id, pet_id, variant, rarity, power, obtained_via, obtained_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(userId, pet.id, variant, pet.rarity, power, via, now);
  const col = db.prepare('SELECT * FROM collection_index WHERE user_id = ? AND pet_id = ?').get(userId, pet.id);
  if (!col) db.prepare('INSERT INTO collection_index (user_id, pet_id, first_discovered_at, variants_discovered, times_obtained) VALUES (?, ?, ?, ?, 1)').run(userId, pet.id, now, JSON.stringify([variant]));
  else {
    const vars = JSON.parse(col.variants_discovered || '[]'); if (!vars.includes(variant)) vars.push(variant);
    db.prepare('UPDATE collection_index SET variants_discovered = ?, times_obtained = times_obtained + 1 WHERE user_id = ? AND pet_id = ?').run(JSON.stringify(vars), userId, pet.id);
  }
  db.prepare('INSERT INTO roll_history (user_id, source, pet_id, rarity, variant, odds_denominator, rolled_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(userId, via, pet.id, pet.rarity, variant, odds, now);
  return Number(ins.lastInsertRowid);
}

app.post('/api/roll', authMiddleware, (req, res) => {
  const count = (Number(req.body?.count) === 3 && req.user.multi_roll_unlocked) ? 3 : 1;
  if (db.prepare('SELECT COUNT(*) AS c FROM user_pets WHERE owner_id = ?').get(req.user.id).c + count > req.user.inventory_capacity) return res.status(400).json({ error: 'Inventory full!' });
  const cat = loadPetCatalogue();
  const out = runTx(() => {
    const results = []; let coins = 0, bestRank = req.user.best_rarity_rank, bestPet = req.user.best_pet_id;
    for (let i = 0; i < count; i++) {
      const o = rollFromCat(cat, req.user.luck_level);
      const id = grantPet(req.user.id, o.pet, o.variant, o.power, 'roll', o.oddsDenominator);
      const rank = RARITIES[o.pet.rarity].rank; coins += rank * 4;
      if (rank > bestRank) { bestRank = rank; bestPet = o.pet.id; }
      results.push({ instanceId: id, ...o });
    }
    const tot = req.user.total_rolls + count;
    db.prepare('UPDATE users SET total_rolls = ?, coins = coins + ?, best_rarity_rank = ?, best_pet_id = ?, multi_roll_unlocked = ?, auto_roll_unlocked = ? WHERE id = ?')
      .run(tot, coins, bestRank, bestPet, tot >= 15 ? 1 : req.user.multi_roll_unlocked, tot >= 30 ? 1 : req.user.auto_roll_unlocked, req.user.id);
    return { results };
  });
  for (const r of out.results) if (RARITIES[r.pet.rarity].rank >= 6) mp.broadcastServerAnnouncement(`${req.user.username} rolled ${r.variant} ${r.pet.name} (${r.pet.rarity})!`);
  res.json({ ...out, user: sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)) });
});

app.post('/api/exclusive-egg/open', authMiddleware, (req, res) => {
  const price = getExclusiveEggPrice();
  if (req.user.grind_tokens < price) return res.status(400).json({ error: `Need ${price} Grind Tokens.` });
  if (db.prepare('SELECT COUNT(*) AS c FROM user_pets WHERE owner_id = ?').get(req.user.id).c + 1 > req.user.inventory_capacity) return res.status(400).json({ error: 'Inventory full!' });
  try {
    const result = runTx(() => {
      const u = db.prepare('SELECT grind_tokens FROM users WHERE id = ?').get(req.user.id);
      if (u.grind_tokens < price) throw new Error('Insufficient Grind Tokens');
      db.prepare('UPDATE users SET grind_tokens = grind_tokens - ? WHERE id = ?').run(price, req.user.id);
      db.prepare("INSERT INTO token_ledger (user_id, amount, reason, created_at) VALUES (?, ?, 'Opened Exclusive Egg', ?)").run(req.user.id, -price, Date.now());
      const o = rollFromCat(loadExclusiveCatalogue(), 1);
      return { instanceId: grantPet(req.user.id, o.pet, o.variant, o.power, 'exclusive_egg', o.oddsDenominator), ...o };
    });
    mp.broadcastServerAnnouncement(`${req.user.username} hatched ${result.variant} ${result.pet.name} from the Exclusive Egg!`);
    res.json({ result, user: sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)) });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

app.get('/api/booths', authMiddleware, (req, res) => {
  const rapMap = getRapMap();
  const rows = db.prepare('SELECT b.id AS listing_id, b.price_rubies, b.seller_id, u.username AS seller_name, p.id AS pet_instance_id, p.pet_id, p.variant, p.rarity, p.power FROM booth_listings b JOIN users u ON u.id = b.seller_id JOIN user_pets p ON p.id = b.pet_instance_id ORDER BY b.id DESC').all();
  res.json({ listings: rows.map(r => ({ ...r, rap: rapMap[`${r.pet_id}:${r.variant}`]?.rap || 0 })) });
});
app.post('/api/booths/list', authMiddleware, (req, res) => {
  const price = Math.round(Number(req.body?.priceRubies));
  if (!Number.isFinite(price) || price < 1 || price > 100000000) return res.status(400).json({ error: 'Invalid Ruby price.' });
  const pet = db.prepare('SELECT * FROM user_pets WHERE id = ? AND owner_id = ? AND is_equipped = 0 AND is_locked = 0').get(Number(req.body?.petInstanceId), req.user.id);
  if (!pet) return res.status(400).json({ error: 'Pet must be unlocked & unequipped.' });
  db.prepare('INSERT INTO booth_listings (seller_id, pet_instance_id, price_rubies, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(pet_instance_id) DO UPDATE SET price_rubies = excluded.price_rubies').run(req.user.id, pet.id, price, Date.now());
  res.json({ ok: true });
});
app.post('/api/booths/unlist', authMiddleware, (req, res) => {
  db.prepare('DELETE FROM booth_listings WHERE id = ? AND seller_id = ?').run(Number(req.body?.listingId), req.user.id);
  res.json({ ok: true });
});
app.post('/api/booths/buy', authMiddleware, (req, res) => {
  try {
    runTx(() => {
      const l = db.prepare('SELECT * FROM booth_listings WHERE id = ?').get(Number(req.body?.listingId));
      if (!l || l.seller_id === req.user.id) throw new Error('Listing unavailable.');
      const b = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
      if (b.rubies < l.price_rubies) throw new Error(`Need ${l.price_rubies} Rubies.`);
      const p = db.prepare('SELECT * FROM user_pets WHERE id = ? AND owner_id = ? AND is_equipped = 0 AND is_locked = 0').get(l.pet_instance_id, l.seller_id);
      if (!p) throw new Error('Pet no longer available.');
      db.prepare('UPDATE users SET rubies = rubies - ? WHERE id = ?').run(l.price_rubies, b.id);
      db.prepare('UPDATE users SET rubies = rubies + ? WHERE id = ?').run(l.price_rubies, l.seller_id);
      db.prepare("UPDATE user_pets SET owner_id = ?, obtained_via = 'booth' WHERE id = ?").run(b.id, p.id);
      db.prepare('DELETE FROM booth_listings WHERE id = ?').run(l.id);
      recordRapSale(p.pet_id, p.variant, l.price_rubies, 'booth');
    });
    res.json({ ok: true, user: sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)) });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

app.post('/api/pets/:id/toggle-equip', authMiddleware, (req, res) => {
  const pet = db.prepare('SELECT * FROM user_pets WHERE id = ? AND owner_id = ?').get(Number(req.params.id), req.user.id);
  if (!pet) return res.status(404).json({ error: 'Pet not found' });
  if (db.prepare('SELECT 1 FROM booth_listings WHERE pet_instance_id = ?').get(pet.id)) return res.status(400).json({ error: 'Unlist from booth first.' });
  if (!pet.is_equipped && db.prepare('SELECT COUNT(*) AS c FROM user_pets WHERE owner_id = ? AND is_equipped = 1').get(req.user.id).c >= req.user.equip_slots) return res.status(400).json({ error: 'Max equip slots reached.' });
  db.prepare('UPDATE user_pets SET is_equipped = ? WHERE id = ?').run(pet.is_equipped ? 0 : 1, pet.id);
  mp.syncPlayerEquippedPetsOnWS(req.user.id);
  res.json({ ok: true });
});
app.post('/api/pets/:id/toggle-lock', authMiddleware, (req, res) => {
  const pet = db.prepare('SELECT * FROM user_pets WHERE id = ? AND owner_id = ?').get(Number(req.params.id), req.user.id);
  if (!pet) return res.status(404).json({ error: 'Pet not found' });
  db.prepare('UPDATE user_pets SET is_locked = ? WHERE id = ?').run(pet.is_locked ? 0 : 1, pet.id);
  res.json({ ok: true });
});
app.post('/api/upgrades/buy', authMiddleware, (req, res) => {
  try {
    const u = runTx(() => {
      const me = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
      const t = req.body?.type;
      if (t === 'luck') { const c = me.luck_level * 120; if (me.coins < c) throw new Error(`Need ${c} Coins`); db.prepare('UPDATE users SET coins = coins - ?, luck_level = luck_level + 1 WHERE id = ?').run(c, me.id); }
      else if (t === 'equip_slot') { if (me.equip_slots >= 8) throw new Error('Max slots'); const c = (me.equip_slots - 2) * 350; if (me.coins < c) throw new Error(`Need ${c} Coins`); db.prepare('UPDATE users SET coins = coins - ?, equip_slots = equip_slots + 1 WHERE id = ?').run(c, me.id); }
      else if (t === 'inventory') { if (me.coins < 200) throw new Error('Need 200 Coins'); db.prepare('UPDATE users SET coins = coins - 200, inventory_capacity = inventory_capacity + 25 WHERE id = ?').run(me.id); }
      return db.prepare('SELECT * FROM users WHERE id = ?').get(me.id);
    });
    res.json({ user: sanitizeUser(u) });
  } catch (e) { res.status(400).json({ error: e.message }); }
});
app.post('/api/worlds/unlock', authMiddleware, (req, res) => {
  const w = WORLDS.find(x => x.id === req.body?.worldId);
  if (!w) return res.status(404).json({ error: 'Not found' });
  const unl = JSON.parse(req.user.unlocked_worlds || '[]');
  if (!unl.includes(w.id)) {
    if (req.user.coins < w.unlockCoins) return res.status(400).json({ error: `Need ${w.unlockCoins} Coins` });
    unl.push(w.id);
    db.prepare('UPDATE users SET coins = coins - ?, unlocked_worlds = ? WHERE id = ?').run(w.unlockCoins, JSON.stringify(unl), req.user.id);
  }
  res.json({ user: sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)) });
});
app.post('/api/settings', authMiddl
