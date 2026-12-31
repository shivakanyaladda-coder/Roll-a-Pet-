require('dotenv').config();
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { DatabaseSync } = require('node:sqlite');
const { RARITIES, BASE_PET_CATALOGUE, EXCLUSIVE_EGG_PRICE, EXCLUSIVE_EGG_CATALOGUE, WORLDS, QUESTS, SAFE_CHAT_PRESETS } = require('./gameData');
const { initMultiplayer } = require('./wsHandlers');
const { mountGameRoutes } = require('./routesGame');
const { mountExtraRoutes } = require('./routesExtras');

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

const hashPassword = (pw, salt = crypto.randomBytes(16).toString('hex')) => ({ hash: crypto.scryptSync(pw, salt, 64).toString('hex'), salt });
const verifyPassword = (pw, salt, exp) => {
  const d = crypto.scryptSync(pw, salt, 64), e = Buffer.from(exp, 'hex');
  return d.length === e.length && crypto.timingSafeEqual(d, e);
};
const signToken = (payload) => {
  const h = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const b = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + 7 * 86400_000 })).toString('base64url');
  const s = crypto.createHmac('sha256', JWT_SECRET).update(`${h}.${b}`).digest('base64url');
  return `${h}.${b}.${s}`;
};
const verifyToken = (token) => {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [h, b, s] = parts;
  const expSig = crypto.createHmac('sha256', JWT_SECRET).update(`${h}.${b}`).digest('base64url');
  if (s.length !== expSig.length || !crypto.timingSafeEqual(Buffer.from(s), Buffer.from(expSig))) return null;
  try { const d = JSON.parse(Buffer.from(b, 'base64url').toString('utf8')); return d.exp && d.exp >= Date.now() ? d : null; }
  catch { return null; }
};

function recordRapSale(petId, variant, rubyAmount, source) {
  const price = Math.max(1, Math.round(Number(rubyAmount))), now = Date.now();
  db.prepare('INSERT INTO rap_history (pet_id, variant, ruby_value, source, recorded_at) VALUES (?, ?, ?, ?, ?)').run(petId, variant, price, source, now);
  const recent = db.prepare('SELECT ruby_value FROM rap_history WHERE pet_id = ? AND variant = ? ORDER BY id DESC LIMIT 10').all(petId, variant);
  const avg = Math.round(recent.reduce((s, r) => s + r.ruby_value, 0) / recent.length);
  const cnt = db.prepare('SELECT COUNT(*) AS c FROM rap_history WHERE pet_id = ? AND variant = ?').get(petId, variant).c;
  db.prepare(`INSERT INTO rap_values (pet_id, variant, rap, sales_count, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(pet_id, variant) DO UPDATE SET rap = excluded.rap, sales_count = excluded.sales_count, updated_at = excluded.updated_at`).run(petId, variant, avg, cnt, now);
}
function getRapMap() {
  const map = {};
  for (const r of db.prepare('SELECT pet_id, variant, rap, sales_count FROM rap_values').all()) map[`${r.pet_id}:${r.variant}`] = { rap: r.rap, salesCount: r.sales_count };
  return map;
}

(function bootstrapOwner() {
  const u = process.env.OWNER_USERNAME, p = process.env.OWNER_PASSWORD;
  if (!u || !p) return;
  const ex = db.prepare('SELECT id FROM users WHERE username = ?').get(u), { hash, salt } = hashPassword(p), now = Date.now();
  if (!ex) db.prepare("INSERT INTO users (username, password_hash, password_salt, role, coins, rubies, grind_tokens, created_at, last_login_at) VALUES (?, ?, ?, 'owner', 1000, 1000, 50, ?, ?)").run(u, hash, salt, now, now);
  else db.prepare("UPDATE users SET password_hash = ?, password_salt = ?, role = 'owner' WHERE id = ?").run(hash, salt, ex.id);
})();

const app = express();
app.use(express.json({ limit: '512kb' }));
app.use(express.static(path.join(__dirname, 'public')));
const server = http.createServer(app);
const mp = initMultiplayer(server, db, { verifyToken, getRapMap, recordRapSale, runTx });

function authMiddleware(req, res, next) {
  const h = req.headers.authorization || '', dec = verifyToken(h.startsWith('Bearer ') ? h.slice(7) : null);
  if (!dec) return res.status(401).json({ error: 'Authentication required' });
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(dec.userId);
  if (!user || user.is_banned) return res.status(403).json({ error: 'Access denied' });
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

const ctx = { db, runTx, hashPassword, verifyPassword, signToken, authMiddleware, ownerOnly, sanitizeUser, getRapMap, recordRapSale, mp, RARITIES, BASE_PET_CATALOGUE, EXCLUSIVE_EGG_PRICE, EXCLUSIVE_EGG_CATALOGUE, WORLDS, QUESTS, SAFE_CHAT_PRESETS };
mountGameRoutes(app, ctx);
mountExtraRoutes(app, ctx);

server.listen(PORT, '0.0.0.0', () => console.log(`ROLL A PET! listening on ${PORT}`));
