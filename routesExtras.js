const crypto = require('crypto');

function mountExtraRoutes(app, ctx) {
  const { db, runTx, authMiddleware, adminPadOnly, isAdminListed, signToken, sanitizeUser, getRapMap, recordRapSale, mp, BASE_PET_CATALOGUE, EXCLUSIVE_EGG_CATALOGUE, WORLDS, QUESTS } = ctx;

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
        const me = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id), t = req.body?.type;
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
    if (!unl.includes(w.id)) { if (req.user.coins < w.unlockCoins) return res.status(400).json({ error: `Need ${w.unlockCoins} Coins` }); unl.push(w.id); db.prepare('UPDATE users SET coins = coins - ?, unlocked_worlds = ? WHERE id = ?').run(w.unlockCoins, JSON.stringify(unl), req.user.id); }
    res.json({ user: sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)) });
  });
  app.post('/api/settings', authMiddleware, (req, res) => { db.prepare('UPDATE users SET settings_json = ? WHERE id = ?').run(JSON.stringify(req.body?.settings || {}), req.user.id); res.json({ ok: true }); });

  const getQ = (user) => {
    const today = new Date().toISOString().slice(0, 10);
    const disc = db.prepare('SELECT COUNT(*) AS c FROM collection_index WHERE user_id = ?').get(user.id).c;
    const mg = db.prepare("SELECT COUNT(*) AS c FROM minigame_runs WHERE user_id = ? AND status = 'completed' AND completed_at >= ?").get(user.id, new Date(today).getTime()).c;
    return QUESTS.map(q => {
      const pk = q.type === 'daily' ? today : 'permanent';
      const claimed = !!db.prepare('SELECT 1 FROM quest_claims WHERE user_id = ? AND quest_id = ? AND period_key = ?').get(user.id, q.id, pk);
      const cur = q.metric === 'total_rolls' ? user.total_rolls : q.metric === 'discovered' ? disc : mg;
      return { ...q, periodKey: pk, current: cur, claimed, canClaim: !claimed && cur >= q.target };
    });
  };
  app.get('/api/quests', authMiddleware, (req, res) => res.json({ quests: getQ(req.user) }));
  app.post('/api/quests/:id/claim', authMiddleware, (req, res) => {
    const q = getQ(req.user).find(x => x.id === req.params.id);
    if (!q || !q.canClaim) return res.status(400).json({ error: 'Not claimable' });
    runTx(() => {
      db.prepare('INSERT INTO quest_claims (user_id, quest_id, period_key, claimed_at) VALUES (?, ?, ?, ?)').run(req.user.id, q.id, q.periodKey, Date.now());
      db.prepare('UPDATE users SET coins = coins + ?, rubies = rubies + ?, grind_tokens = grind_tokens + ? WHERE id = ?').run(q.rewardCoins, q.rewardRubies, q.rewardTokens, req.user.id);
      db.prepare('INSERT INTO token_ledger (user_id, amount, reason, created_at) VALUES (?, ?, ?, ?)').run(req.user.id, q.rewardTokens, `Quest: ${q.title}`, Date.now());
    });
    res.json({ user: sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)), quests: getQ(req.user) });
  });

  app.post('/api/minigames/start', authMiddleware, (req, res) => { const id = crypto.randomUUID(); db.prepare('INSERT INTO minigame_runs (id, user_id, minigame_id, started_at) VALUES (?, ?, ?, ?)').run(id, req.user.id, String(req.body?.minigameId || ''), Date.now()); res.json({ runId: id }); });
  app.post('/api/minigames/complete', authMiddleware, (req, res) => {
    const run = db.prepare('SELECT * FROM minigame_runs WHERE id = ? AND user_id = ?').get(String(req.body?.runId || ''), req.user.id);
    if (!run || run.status !== 'active' || Date.now() - run.started_at < 2500) return res.status(400).json({ error: 'Invalid run' });
    const sc = Math.max(0, Math.min(10000, Number(req.body?.score || 0))), c = Math.min(250, 30 + Math.round(sc * 0.25)), r = Math.min(120, 15 + Math.round(sc * 0.15)), t = sc >= 50 ? 2 : 1;
    runTx(() => {
      db.prepare("UPDATE minigame_runs SET status = 'completed', score = ?, completed_at = ? WHERE id = ?").run(sc, Date.now(), run.id);
      db.prepare('UPDATE users SET coins = coins + ?, rubies = rubies + ?, grind_tokens = grind_tokens + ? WHERE id = ?').run(c, r, t, req.user.id);
      db.prepare('INSERT INTO token_ledger (user_id, amount, reason, created_at) VALUES (?, ?, ?, ?)').run(req.user.id, t, `Minigame: ${run.minigame_id}`, Date.now());
    });
    res.json({ coinsReward: c, rubiesReward: r, tokenReward: t, user: sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)) });
  });

  app.post('/api/admin/unlock-pad', authMiddleware, (req, res) => {
    if (!isAdminListed(req.user.username)) return res.status(403).json({ error: 'Only VivaanTheMaster_01 or approved Admins can use this Pad!' });
    const secret = process.env.ADMIN_PASSCODE || process.env.OWNER_PASSWORD;
    if (!secret) return res.status(500).json({ error: 'Server ADMIN_PASSCODE not set in Render Environment.' });
    const a = crypto.createHash('sha256').update(String(req.body?.passcode || '')).digest();
    const b = crypto.createHash('sha256').update(String(secret)).digest();
    if (!crypto.timingSafeEqual(a, b)) return res.status(403).json({ error: 'Wrong Admin Passcode!' });
    res.json({ padToken: signToken({ padFor: req.user.id }, 2 * 3600_000) });
  });

  app.post('/api/admin/command', authMiddleware, adminPadOnly, (req, res) => {
    const { action, params = {} } = req.body || {}, now = Date.now();
    db.prepare('INSERT INTO admin_audit_logs (admin_id, command, details_json, created_at) VALUES (?, ?, ?, ?)').run(req.user.id, String(action || ''), JSON.stringify(params), now);
    if (action === 'LIST_ONLINE') return res.json({ players: mp.getOnlinePlayers() });
    if (action === 'ANNOUNCE') { mp.broadcastServerAnnouncement(`[ADMIN] ${String(params.message || '').trim()}`); return res.json({ message: 'Announcement sent!' }); }
    if (action === 'HOST_EVENT') {
      const name = String(params.name || 'Special Event').trim(), lm = Math.max(1, Number(params.luckMult || 1)), cm = Math.max(1, Number(params.coinsMult || 1)), mins = Math.max(1, Number(params.minutes || 15));
      db.prepare('UPDATE live_events SET name = ?, luck_mult = ?, coins_mult = ?, ends_at = ? WHERE id = 1').run(name, lm, cm, now + mins * 60_000);
      mp.broadcastServerAnnouncement(`EVENT LIVE: ${name} (${lm}x Luck, ${cm}x Coins for ${mins} mins)!`);
      return res.json({ message: `Hosted ${name}!` });
    }
    if (action === 'STOP_EVENT') {
      db.prepare("UPDATE live_events SET name = '', luck_mult = 1, coins_mult = 1, ends_at = 0 WHERE id = 1").run();
      mp.broadcastServerAnnouncement('Live Event ended.');
      return res.json({ message: 'Event stopped.' });
    }
    if (action === 'GIVE_PET') {
      const t = db.prepare('SELECT id, username FROM users WHERE username = ?').get(String(params.username || '').trim());
      const pet = [...BASE_PET_CATALOGUE, ...EXCLUSIVE_EGG_CATALOGUE].find(p => p.id === params.petId);
      if (!t || !pet) return res.status(404).json({ error: 'Player or Pet ID not found.' });
      const v = ['Normal', 'Golden', 'Rainbow', 'Shiny'].includes(params.variant) ? params.variant : 'Normal';
      const mult = v === 'Shiny' ? 5 : v === 'Rainbow' ? 3 : v === 'Golden' ? 2 : 1;
      db.prepare("INSERT INTO user_pets (owner_id, pet_id, variant, rarity, power, obtained_via, obtained_at) VALUES (?, ?, ?, ?, ?, 'admin', ?)").run(t.id, pet.id, v, pet.rarity, pet.basePower * mult, now);
      if (!db.prepare('SELECT 1 FROM collection_index WHERE user_id = ? AND pet_id = ?').get(t.id, pet.id)) db.prepare('INSERT INTO collection_index (user_id, pet_id, first_discovered_at, variants_discovered, times_obtained) VALUES (?, ?, ?, ?, 1)').run(t.id, pet.id, now, JSON.stringify([v]));
      return res.json({ message: `Gave ${v} ${pet.name} to ${t.username}!` });
    }
    if (action === 'GRANT_CURRENCY') {
      const t = db.prepare('SELECT id, username FROM users WHERE username = ?').get(String(params.username || '').trim());
      if (!t) return res.status(404).json({ error: 'Player not found' });
      db.prepare('UPDATE users SET coins = MAX(0, coins + ?), rubies = MAX(0, rubies + ?), grind_tokens = MAX(0, grind_tokens + ?) WHERE id = ?').run(Number(params.coins || 0), Number(params.rubies || 0), Number(params.grindTokens || 0), t.id);
      return res.json({ message: `Updated ${t.username}'s currencies!` });
    }
    if (action === 'ADD_ADMIN') {
      const u = String(params.username || '').trim(); if (!u) return res.status(400).json({ error: 'Username required' });
      db.prepare('INSERT OR IGNORE INTO admin_allowlist (username, is_owner, added_at) VALUES (?, 0, ?)').run(u, now);
      return res.json({ message: `${u} added to Admin Access Pad!` });
    }
    if (action === 'REMOVE_ADMIN') {
      db.prepare('DELETE FROM admin_allowlist WHERE username = ? AND is_owner = 0').run(String(params.username || '').trim());
      return res.json({ message: 'Removed admin (Owner cannot be removed).' });
    }
    if (action === 'LIST_ADMINS') return res.json({ admins: db.prepare('SELECT username, is_owner FROM admin_allowlist').all() });
    if (action === 'BAN_USER') { db.prepare('UPDATE users SET is_banned = ? WHERE username = ?').run(params.banned ? 1 : 0, String(params.username || '').trim()); return res.json({ message: 'Updated ban.' }); }
    res.status(400).json({ error: 'Unknown command' });
  });
}

module.exports = { mountExtraRoutes };const crypto = require('crypto');

    
