const crypto = require('crypto');

function mountGameRoutes(app, ctx) {
  const { db, runTx, hashPassword, verifyPassword, signToken, authMiddleware, sanitizeUser, getRapMap, getActiveEvent, mp, RARITIES, BASE_PET_CATALOGUE, EXCLUSIVE_EGG_PRICE, EXCLUSIVE_EGG_CATALOGUE, WORLDS, SAFE_CHAT_PRESETS } = ctx;

  const getCfg = (k, def) => {
    const r = db.prepare('SELECT value_json FROM game_config WHERE key = ?').get(k);
    return r ? JSON.parse(r.value_json) : def;
  };
  const loadPets = () => getCfg('pet_catalogue', BASE_PET_CATALOGUE);
  const loadEx = () => getCfg('exclusive_catalogue', EXCLUSIVE_EGG_CATALOGUE);
  const getExPrice = () => Number(getCfg('exclusive_egg_price', EXCLUSIVE_EGG_PRICE));

  app.post('/api/auth/register', (req, res) => {
    const u = String(req.body?.username || '').trim(), p = String(req.body?.password || '');
    if (!/^[a-zA-Z0-9_]{3,24}$/.test(u)) return res.status(400).json({ error: 'Username must be 3-24 letters/numbers/_.' });
    if (p.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    if (db.prepare('SELECT id FROM users WHERE username = ?').get(u)) return res.status(409).json({ error: 'Username taken.' });
    const { hash, salt } = hashPassword(p), now = Date.now();
    const ins = db.prepare("INSERT INTO users (username, password_hash, password_salt, role, created_at, last_login_at) VALUES (?, ?, ?, 'player', ?, ?)").run(u, hash, salt, now, now);
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(ins.lastInsertRowid));
    res.json({ token: signToken({ userId: user.id, role: user.role }), user: sanitizeUser(user) });
  });

  app.post('/api/auth/login', (req, res) => {
    const u = String(req.body?.username || '').trim(), p = String(req.body?.password || '');
    const user = db.prepare('SELECT * FROM users WHERE username = ?').get(u);
    if (!user || !verifyPassword(p, user.password_salt, user.password_hash)) return res.status(401).json({ error: 'Invalid credentials.' });
    if (user.is_banned) return res.status(403).json({ error: 'Account banned.' });
    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(Date.now(), user.id);
    res.json({ token: signToken({ userId: user.id, role: user.role }), user: sanitizeUser(user) });
  });

  app.get('/api/me', authMiddleware, (req, res) => {
    const rapMap = getRapMap();
    const pets = db.prepare('SELECT * FROM user_pets WHERE owner_id = ? ORDER BY power DESC, id DESC').all(req.user.id)
      .map(p => ({ ...p, rap: rapMap[`${p.pet_id}:${p.variant}`]?.rap || 0 }));
    const collection = db.prepare('SELECT * FROM collection_index WHERE user_id = ?').all(req.user.id);
    res.json({ user: sanitizeUser(req.user), pets, collection, rapMap, activeEvent: getActiveEvent() });
  });

  app.get('/api/catalogue', (req, res) => {
    const petsCat = loadPets(), exCat = loadEx(), rapMap = getRapMap();
    const tot = petsCat.reduce((s, p) => s + p.weight, 0), exTot = exCat.reduce((s, p) => s + p.weight, 0);
    res.json({
      rarities: RARITIES, worlds: WORLDS, safeChatPresets: SAFE_CHAT_PRESETS, exclusiveEggPrice: getExPrice(), rapMap, activeEvent: getActiveEvent(),
      pets: petsCat.map(p => ({ ...p, probability: p.weight / tot, oneIn: Math.round(tot / p.weight) })),
      exclusivePets: exCat.map(p => ({ ...p, probability: p.weight / exTot, oneIn: Math.round(exTot / p.weight) }))
    });
  });

  app.get('/api/leaderboards', (req, res) => res.json({
    topRolls: db.prepare('SELECT username, total_rolls FROM users WHERE is_banned = 0 ORDER BY total_rolls DESC LIMIT 15').all(),
    topRubies: db.prepare('SELECT username, rubies FROM users WHERE is_banned = 0 ORDER BY rubies DESC LIMIT 15').all()
  }));

  const rollCat = (cat, luck = 1, eventLuck = 1) => {
    const totalLuck = (1 + (luck - 1) * 0.15) * Math.max(1, eventLuck);
    const adj = cat.map(p => ({ pet: p, w: Math.max(1, Math.round(p.weight * ((RARITIES[p.rarity]?.rank || 1) >= 3 ? totalLuck : 1))) }));
    const tot = adj.reduce((s, x) => s + x.w, 0), draw = crypto.randomInt(0, tot);
    let acc = 0, chosen = adj[0].pet;
    for (const item of adj) { acc += item.w; if (draw < acc) { chosen = item.pet; break; } }
    const v = crypto.randomInt(0, 1000);
    const [variant, mult] = v >= 995 ? ['Shiny', 5] : v >= 980 ? ['Rainbow', 3] : v >= 935 ? ['Golden', 2] : ['Normal', 1];
    const rawTot = cat.reduce((s, p) => s + p.weight, 0);
    return { pet: chosen, variant, power: chosen.basePower * mult, oddsDenominator: Math.max(1, Math.round(rawTot / chosen.weight)) };
  };

  const grantPet = (uid, pet, variant, power, via, odds) => {
    const now = Date.now();
    const ins = db.prepare('INSERT INTO user_pets (owner_id, pet_id, variant, rarity, power, obtained_via, obtained_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(uid, pet.id, variant, pet.rarity, power, via, now);
    const col = db.prepare('SELECT * FROM collection_index WHERE user_id = ? AND pet_id = ?').get(uid, pet.id);
    if (!col) db.prepare('INSERT INTO collection_index (user_id, pet_id, first_discovered_at, variants_discovered, times_obtained) VALUES (?, ?, ?, ?, 1)').run(uid, pet.id, now, JSON.stringify([variant]));
    else {
      const vars = JSON.parse(col.variants_discovered || '[]'); if (!vars.includes(variant)) vars.push(variant);
      db.prepare('UPDATE collection_index SET variants_discovered = ?, times_obtained = times_obtained + 1 WHERE user_id = ? AND pet_id = ?').run(JSON.stringify(vars), uid, pet.id);
    }
    db.prepare('INSERT INTO roll_history (user_id, source, pet_id, rarity, variant, odds_denominator, rolled_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(uid, via, pet.id, pet.rarity, variant, odds, now);
    return Number(ins.lastInsertRowid);
  };

  app.post('/api/roll', authMiddleware, (req, res) => {
    const count = (Number(req.body?.count) === 3 && req.user.multi_roll_unlocked) ? 3 : 1;
    if (db.prepare('SELECT COUNT(*) AS c FROM user_pets WHERE owner_id = ?').get(req.user.id).c + count > req.user.inventory_capacity) return res.status(400).json({ error: 'Inventory full!' });
    const cat = loadPets(), ev = getActiveEvent();
    const out = runTx(() => {
      const results = []; let coins = 0, bestRank = req.user.best_rarity_rank, bestPet = req.user.best_pet_id;
      for (let i = 0; i < count; i++) {
        const o = rollCat(cat, req.user.luck_level, ev.luckMult);
        const id = grantPet(req.user.id, o.pet, o.variant, o.power, 'roll', o.oddsDenominator);
        const rank = RARITIES[o.pet.rarity].rank; coins += Math.round(rank * 4 * ev.coinsMult);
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
    const price = getExPrice();
    if (req.user.grind_tokens < price) return res.status(400).json({ error: `Need ${price} Grind Tokens.` });
    if (db.prepare('SELECT COUNT(*) AS c FROM user_pets WHERE owner_id = ?').get(req.user.id).c + 1 > req.user.inventory_capacity) return res.status(400).json({ error: 'Inventory full!' });
    try {
      const result = runTx(() => {
        const u = db.prepare('SELECT grind_tokens FROM users WHERE id = ?').get(req.user.id);
        if (u.grind_tokens < price) throw new Error('Insufficient Grind Tokens');
        db.prepare('UPDATE users SET grind_tokens = grind_tokens - ? WHERE id = ?').run(price, req.user.id);
        db.prepare("INSERT INTO token_ledger (user_id, amount, reason, created_at) VALUES (?, ?, 'Opened Exclusive Egg', ?)").run(req.user.id, -price, Date.now());
        const o = rollCat(loadEx(), 1, getActiveEvent().luckMult);
        return { instanceId: grantPet(req.user.id, o.pet, o.variant, o.power, 'exclusive_egg', o.oddsDenominator), ...o };
      });
      mp.broadcastServerAnnouncement(`${req.user.username} hatched ${result.variant} ${result.pet.name} (${result.pet.rarity}) from the Exclusive Egg!`);
      res.json({ result, user: sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)) });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
}

module.exports = { mountGameRoutes };
