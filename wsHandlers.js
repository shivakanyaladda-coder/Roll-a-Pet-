const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const { WORLDS, SAFE_CHAT_PRESETS } = require('./gameData');

function initMultiplayer(server, db, { verifyToken, getRapMap, recordRapSale, runTx }) {
  const wss = new WebSocketServer({ server });
  const connectedPlayers = new Map();
  const activeTrades = new Map();

  function sendWS(ws, type, payload) {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type, ...payload }));
  }

  function broadcastToWorld(worldId, type, payload, excludeUserId = null) {
    for (const p of connectedPlayers.values()) {
      if (p.worldId === worldId && p.userId !== excludeUserId) sendWS(p.ws, type, payload);
    }
  }

  function broadcastServerAnnouncement(message) {
    for (const p of connectedPlayers.values()) {
      sendWS(p.ws, 'SERVER_ANNOUNCEMENT', { message, timestamp: Date.now() });
    }
  }

  function getEquippedPetsForUser(userId) {
    return db.prepare('SELECT id, pet_id, variant, rarity FROM user_pets WHERE owner_id = ? AND is_equipped = 1').all(userId);
  }

  function syncPlayerEquippedPetsOnWS(userId) {
    const player = connectedPlayers.get(userId);
    if (!player) return;
    player.equippedPets = getEquippedPetsForUser(userId);
    broadcastToWorld(player.worldId, 'PLAYER_PETS_UPDATED', { userId, equippedPets: player.equippedPets }, userId);
  }

  function cancelUserTrades(userId, reason = 'Trade cancelled') {
    for (const [tradeId, t] of activeTrades.entries()) {
      if (t.a.userId === userId || t.b.userId === userId) {
        activeTrades.delete(tradeId);
        const pA = connectedPlayers.get(t.a.userId);
        const pB = connectedPlayers.get(t.b.userId);
        if (pA) sendWS(pA.ws, 'TRADE_CLOSED', { tradeId, reason });
        if (pB) sendWS(pB.ws, 'TRADE_CLOSED', { tradeId, reason });
      }
    }
  }

  function broadcastTradeState(trade) {
    const pA = connectedPlayers.get(trade.a.userId);
    const pB = connectedPlayers.get(trade.b.userId);
    const rapMap = getRapMap();
    const enrich = (pets) => pets.map(p => ({ ...p, rap: rapMap[`${p.pet_id}:${p.variant}`]?.rap || 0 }));
    const state = {
      tradeId: trade.id,
      stage: trade.stage,
      a: { userId: trade.a.userId, username: trade.a.username, pets: enrich(trade.a.pets), rubies: trade.a.rubies, ready: trade.a.ready, confirmed: trade.a.confirmed },
      b: { userId: trade.b.userId, username: trade.b.username, pets: enrich(trade.b.pets), rubies: trade.b.rubies, ready: trade.b.ready, confirmed: trade.b.confirmed }
    };
    if (pA) sendWS(pA.ws, 'TRADE_STATE', { trade: state });
    if (pB) sendWS(pB.ws, 'TRADE_STATE', { trade: state });
  }

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const decoded = verifyToken(url.searchParams.get('token'));
    if (!decoded) {
      sendWS(ws, 'ERROR', { error: 'Unauthorized WebSocket connection' });
      return ws.close();
    }
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(decoded.userId);
    if (!user || user.is_banned) return ws.close();

    if (connectedPlayers.has(user.id)) {
      const old = connectedPlayers.get(user.id);
      sendWS(old.ws, 'ERROR', { error: 'Connected from another tab/device' });
      old.ws.close();
    }

    const playerState = {
      ws, userId: user.id, username: user.username,
      worldId: 'starter_plaza', x: 0, y: 0, z: 10, rotY: 0, anim: 'idle',
      equippedPets: getEquippedPetsForUser(user.id)
    };
    connectedPlayers.set(user.id, playerState);

    const peers = Array.from(connectedPlayers.values())
      .filter(p => p.worldId === playerState.worldId && p.userId !== user.id)
      .map(p => ({ userId: p.userId, username: p.username, x: p.x, y: p.y, z: p.z, rotY: p.rotY, anim: p.anim, equippedPets: p.equippedPets }));

    sendWS(ws, 'WORLD_SNAPSHOT', { worldId: playerState.worldId, onlineCount: connectedPlayers.size, players: peers });
    broadcastToWorld(playerState.worldId, 'PLAYER_JOINED', {
      userId: user.id, username: user.username, x: playerState.x, y: playerState.y, z: playerState.z,
      equippedPets: playerState.equippedPets, onlineCount: connectedPlayers.size
    }, user.id);

    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }

      if (msg.type === 'MOVE') {
        playerState.x = Number(msg.x) || 0;
        playerState.y = Number(msg.y) || 0;
        playerState.z = Number(msg.z) || 0;
        playerState.rotY = Number(msg.rotY) || 0;
        playerState.anim = ['idle', 'walk', 'run', 'jump'].includes(msg.anim) ? msg.anim : 'idle';
        broadcastToWorld(playerState.worldId, 'PLAYER_MOVED', {
          userId: user.id, x: playerState.x, y: playerState.y, z: playerState.z, rotY: playerState.rotY, anim: playerState.anim
        }, user.id);
      } else if (msg.type === 'SWITCH_WORLD') {
        const targetWorld = WORLDS.find(w => w.id === msg.worldId);
        if (!targetWorld) return;
        const freshUser = db.prepare('SELECT unlocked_worlds FROM users WHERE id = ?').get(user.id);
        const unlocked = JSON.parse(freshUser.unlocked_worlds || '[]');
        if (!unlocked.includes(targetWorld.id)) return sendWS(ws, 'ERROR', { error: `Unlock ${targetWorld.name} first!` });
        broadcastToWorld(playerState.worldId, 'PLAYER_LEFT', { userId: user.id, onlineCount: connectedPlayers.size }, user.id);
        playerState.worldId = targetWorld.id;
        playerState.x = 0; playerState.y = 0; playerState.z = 10;
        const worldPeers = Array.from(connectedPlayers.values())
          .filter(p => p.worldId === playerState.worldId && p.userId !== user.id)
          .map(p => ({ userId: p.userId, username: p.username, x: p.x, y: p.y, z: p.z, rotY: p.rotY, anim: p.anim, equippedPets: p.equippedPets }));
        sendWS(ws, 'WORLD_SNAPSHOT', { worldId: playerState.worldId, onlineCount: connectedPlayers.size, players: worldPeers });
        broadcastToWorld(playerState.worldId, 'PLAYER_JOINED', {
          userId: user.id, username: user.username, x: 0, y: 0, z: 10, equippedPets: playerState.equippedPets, onlineCount: connectedPlayers.size
        }, user.id);
      } else if (msg.type === 'CHAT') {
        let text = '';
        if (typeof msg.presetIndex === 'number' && SAFE_CHAT_PRESETS[msg.presetIndex]) {
          text = SAFE_CHAT_PRESETS[msg.presetIndex];
        } else {
          text = String(msg.text || '').trim().slice(0, 100).replace(/[<>]/g, '');
        }
        if (!text) return;
        broadcastToWorld(playerState.worldId, 'CHAT_MESSAGE', { userId: user.id, username: user.username, text, timestamp: Date.now() });
      } else if (msg.type === 'TRADE_REQUEST') {
        const target = connectedPlayers.get(Number(msg.targetUserId));
        if (!target || target.userId === user.id) return sendWS(ws, 'ERROR', { error: 'Player unavailable for trade.' });
        const tradeId = crypto.randomUUID();
        activeTrades.set(tradeId, {
          id: tradeId, stage: 'pending',
          a: { userId: user.id, username: user.username, pets: [], rubies: 0, ready: false, confirmed: false },
          b: { userId: target.userId, username: target.username, pets: [], rubies: 0, ready: false, confirmed: false }
        });
        sendWS(target.ws, 'TRADE_INCOMING', { tradeId, fromUserId: user.id, fromUsername: user.username });
      } else if (msg.type === 'TRADE_RESPOND') {
        const trade = activeTrades.get(msg.tradeId);
        if (!trade || trade.b.userId !== user.id || trade.stage !== 'pending') return;
        if (!msg.accept) {
          activeTrades.delete(trade.id);
          const pA = connectedPlayers.get(trade.a.userId);
          if (pA) sendWS(pA.ws, 'TRADE_CLOSED', { tradeId: trade.id, reason: `${user.username} declined.` });
          return;
        }
        trade.stage = 'active';
        broadcastTradeState(trade);
      } else if (msg.type === 'TRADE_SET_OFFER') {
        const trade = activeTrades.get(msg.tradeId);
        if (!trade || trade.stage !== 'active') return;
        const side = trade.a.userId === user.id ? trade.a : trade.b.userId === user.id ? trade.b : null;
        if (!side) return;
        const petIds = Array.isArray(msg.petInstanceIds) ? msg.petInstanceIds.map(Number).slice(0, 8) : [];
        const owned = petIds.length
          ? db.prepare(`SELECT * FROM user_pets WHERE owner_id = ? AND is_locked = 0 AND is_equipped = 0 AND id IN (${petIds.map(() => '?').join(',')})`).all(user.id, ...petIds)
          : [];
        const freshUser = db.prepare('SELECT rubies FROM users WHERE id = ?').get(user.id);
        const rubies = Math.max(0, Math.min(freshUser.rubies, Math.round(Number(msg.rubies || 0))));
        side.pets = owned;
        side.rubies = Number.isFinite(rubies) ? rubies : 0;
        trade.a.ready = false; trade.b.ready = false;
        trade.a.confirmed = false; trade.b.confirmed = false;
        broadcastTradeState(trade);
      } else if (msg.type === 'TRADE_READY') {
        const trade = activeTrades.get(msg.tradeId);
        if (!trade || trade.stage !== 'active') return;
        const side = trade.a.userId === user.id ? trade.a : trade.b.userId === user.id ? trade.b : null;
        if (!side) return;
        side.ready = !!msg.ready;
        if (trade.a.ready && trade.b.ready) trade.stage = 'final_confirm';
        broadcastTradeState(trade);
      } else if (msg.type === 'TRADE_CONFIRM') {
        const trade = activeTrades.get(msg.tradeId);
        if (!trade || trade.stage !== 'final_confirm') return;
        const side = trade.a.userId === user.id ? trade.a : trade.b.userId === user.id ? trade.b : null;
        if (!side) return;
        side.confirmed = true;
        if (!trade.a.confirmed || !trade.b.confirmed) return broadcastTradeState(trade);
        try {
          runTx(() => {
            const uA = db.prepare('SELECT rubies FROM users WHERE id = ?').get(trade.a.userId);
            const uB = db.prepare('SELECT rubies FROM users WHERE id = ?').get(trade.b.userId);
            if (uA.rubies < trade.a.rubies || uB.rubies < trade.b.rubies) throw new Error('Ruby balance changed.');
            const aIds = trade.a.pets.map(p => p.id);
            const bIds = trade.b.pets.map(p => p.id);
            for (const id of aIds) {
              if (!db.prepare('SELECT 1 FROM user_pets WHERE id = ? AND owner_id = ? AND is_locked = 0 AND is_equipped = 0').get(id, trade.a.userId)) throw new Error('Invalid pet.');
            }
            for (const id of bIds) {
              if (!db.prepare('SELECT 1 FROM user_pets WHERE id = ? AND owner_id = ? AND is_locked = 0 AND is_equipped = 0').get(id, trade.b.userId)) throw new Error('Invalid pet.');
            }
            db.prepare('UPDATE users SET rubies = rubies - ? + ? WHERE id = ?').run(trade.a.rubies, trade.b.rubies, trade.a.userId);
            db.prepare('UPDATE users SET rubies = rubies - ? + ? WHERE id = ?').run(trade.b.rubies, trade.a.rubies, trade.b.userId);
            for (const id of aIds) {
              db.prepare('DELETE FROM booth_listings WHERE pet_instance_id = ?').run(id);
              db.prepare("UPDATE user_pets SET owner_id = ?, obtained_via = 'trade' WHERE id = ?").run(trade.b.userId, id);
            }
            for (const id of bIds) {
              db.prepare('DELETE FROM booth_listings WHERE pet_instance_id = ?').run(id);
              db.prepare("UPDATE user_pets SET owner_id = ?, obtained_via = 'trade' WHERE id = ?").run(trade.a.userId, id);
            }
            if (aIds.length === 1 && bIds.length === 0 && trade.b.rubies > 0) recordRapSale(trade.a.pets[0].pet_id, trade.a.pets[0].variant, trade.b.rubies, 'direct_trade');
            else if (bIds.length === 1 && aIds.length === 0 && trade.a.rubies > 0) recordRapSale(trade.b.pets[0].pet_id, trade.b.pets[0].variant, trade.a.rubies, 'direct_trade');
            db.prepare(`INSERT INTO trade_audit_logs (trade_uuid, player_a_id, player_b_id, player_a_pet_ids, player_b_pet_ids, player_a_rubies, player_b_rubies, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'completed', ?)`)
              .run(trade.id, trade.a.userId, trade.b.userId, JSON.stringify(aIds), JSON.stringify(bIds), trade.a.rubies, trade.b.rubies, Date.now());
          });
          activeTrades.delete(trade.id);
          const pA = connectedPlayers.get(trade.a.userId);
          const pB = connectedPlayers.get(trade.b.userId);
          if (pA) sendWS(pA.ws, 'TRADE_COMPLETED', { tradeId: trade.id });
          if (pB) sendWS(pB.ws, 'TRADE_COMPLETED', { tradeId: trade.id });
        } catch (e) {
          cancelUserTrades(user.id, e.message);
        }
      } else if (msg.type === 'TRADE_CANCEL') {
        cancelUserTrades(user.id, `${user.username} cancelled the trade.`);
      }
    });

    ws.on('close', () => {
      cancelUserTrades(user.id, `${user.username} disconnected.`);
      const prev = connectedPlayers.get(user.id);
      if (prev && prev.ws === ws) {
        connectedPlayers.delete(user.id);
        broadcastToWorld(prev.worldId, 'PLAYER_LEFT', { userId: user.id, onlineCount: connectedPlayers.size });
      }
    });
  });

  return {
    broadcastServerAnnouncement,
    syncPlayerEquippedPetsOnWS,
    getOnlinePlayers: () => Array.from(connectedPlayers.values()).map(p => ({ id: p.userId, username: p.username, worldId: p.worldId }))
  };
}

module.exports = { initMultiplayer };
