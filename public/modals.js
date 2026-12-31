export function createModalManager({ state, api, el, engine, localPlayer, syncFullProfile, findPetDef, saveAndSyncSettings }) {
  const formatRap = (rap) => (rap > 0 ? `${rap.toLocaleString()} Rubies` : 'No Sales Yet');
  const getPetRap = (petId, variant = 'Normal') => state.rapMap[`${petId}:${variant}`]?.rap || 0;
  const closeModal = () => el('modal-backdrop').classList.add('hidden');
  el('btn-modal-close').addEventListener('click', closeModal);

  async function buyUpgrade(type) {
    try { await api('/api/upgrades/buy', 'POST', { type }); await syncFullProfile(); openModal('upgrades'); } catch (e) { alert(e.message); }
  }

  async function startMemory(container) {
    const { runId } = await api('/api/minigames/start', 'POST', { minigameId: 'pet_memory' });
    const deck = [...state.catalogue.pets.slice(0, 4), ...state.catalogue.pets.slice(0, 4)].sort(() => Math.random() - 0.5);
    let flipped = [], matched = 0, moves = 0;
    container.innerHTML = '<p>Match all 4 pairs!</p><div class="pet-grid" id="mem-grid"></div>';
    deck.forEach((p) => {
      const card = document.createElement('button'); card.className = 'btn-game btn-accent'; card.textContent = '?';
      card.onclick = async () => {
        if (card.dataset.done || flipped.includes(card) || flipped.length >= 2) return;
        card.textContent = p.name; card.style.background = p.primary; flipped.push({ card, id: p.id });
        if (flipped.length === 2) {
          moves++; const [a, b] = flipped;
          if (a.id === b.id) {
            a.card.dataset.done = b.card.dataset.done = '1'; matched++; flipped = [];
            if (matched === 4) {
              const res = await api('/api/minigames/complete', 'POST', { runId, score: Math.max(20, 120 - moves * 8) });
              await syncFullProfile(); container.innerHTML = `<strong>Won! +${res.coinsReward} Coins, +${res.rubiesReward} Rubies, +${res.tokenReward} Tokens!</strong>`;
            }
          } else setTimeout(() => { a.card.textContent = b.card.textContent = '?'; a.card.style.background = b.card.style.background = ''; flipped = []; }, 600);
        }
      };
      el('mem-grid').appendChild(card);
    });
  }

  async function startDice(container) {
    const { runId } = await api('/api/minigames/start', 'POST', { minigameId: 'dice_challenge' });
    let round = 0, total = 0;
    container.innerHTML = '<p>Roll 5 times!</p><button id="dc-roll" class="btn-game btn-gold">Roll Die</button><div id="dc-log"></div>';
    el('dc-roll').onclick = async () => {
      round++; total += 1 + Math.floor(Math.random() * 6); el('dc-log').innerHTML = `Round ${round}/5 (Total: ${total})`;
      if (round >= 5) { el('dc-roll').disabled = true; const res = await api('/api/minigames/complete', 'POST', { runId, score: total * 4 }); await syncFullProfile(); el('dc-log').innerHTML += `<br><strong>+${res.coinsReward} Coins, +${res.rubiesReward} Rubies, +${res.tokenReward} Tokens!</strong>`; }
    };
  }

  async function openModal(type, extra = null) {
    const title = el('modal-title'), body = el('modal-body');
    body.innerHTML = ''; el('modal-backdrop').classList.remove('hidden');

    if (type === 'inventory') {
      title.textContent = `Pets (${state.pets.length}/${state.user.inventoryCapacity})`;
      const grid = document.createElement('div'); grid.className = 'pet-grid';
      for (const p of state.pets) {
        const def = findPetDef(p.pet_id), rc = state.catalogue.rarities[p.rarity]?.color || '#aaa';
        const card = document.createElement('div'); card.className = 'pet-card'; card.style.borderColor = rc;
        card.innerHTML = `<div class="pet-swatch" style="background:${def?.primary || '#999'}">${p.variant}</div><strong>${def?.name || p.pet_id}</strong><div class="tag-row"><span class="tag" style="color:${rc}">${p.rarity}</span><span class="tag">PWR ${p.power.toLocaleString()}</span><span class="tag tag-rap">RAP: ${formatRap(p.rap || 0)}</span>${p.is_equipped ? '<span class="tag" style="background:#10ac84">EQUIPPED</span>' : ''}${p.is_locked ? '<span class="tag" style="background:#ee5253">LOCKED</span>' : ''}</div>`;
        card.onclick = () => openModal('pet_detail', p); grid.appendChild(card);
      }
      body.appendChild(grid);
    } else if (type === 'pet_detail' && extra) {
      const p = extra, def = findPetDef(p.pet_id), rc = state.catalogue.rarities[p.rarity]?.color || '#fff';
      title.textContent = def?.name || p.pet_id;
      body.innerHTML = `<div class="row-card" style="border-color:${rc}"><div><h3 style="margin:0;color:${rc}">${p.rarity} — ${p.variant}</h3><p>${def?.desc || ''}</p><p>Odds: 1 in ${(def?.oneIn || 1).toLocaleString()} | PWR: ${p.power.toLocaleString()}</p><p style="color:#ff8fa3"><strong>RAP:</strong> ${formatRap(p.rap || 0)}</p></div><div style="display:flex;gap:8px;flex-wrap:wrap"><button id="pd-rewatch" class="btn-game btn-gold">REWATCH CUTSCENE</button><button id="pd-equip" class="btn-game btn-primary">${p.is_equipped ? 'Unequip' : 'Equip'}</button><button id="pd-lock" class="btn-game btn-accent">${p.is_locked ? 'Unlock' : 'Lock'}</button></div></div>`;
      el('pd-rewatch').onclick = () => { closeModal(); engine.playPetCutscene(def, p.variant, def?.oneIn || 1, true, localPlayer); };
      el('pd-equip').onclick = async () => { try { await api(`/api/pets/${p.id}/toggle-equip`, 'POST'); await syncFullProfile(); openModal('inventory'); } catch (e) { alert(e.message); } };
      el('pd-lock').onclick = async () => { await api(`/api/pets/${p.id}/toggle-lock`, 'POST'); await syncFullProfile(); openModal('inventory'); };
    } else if (type === 'booths') {
      title.textContent = 'Trading Booths (Rubies & RAP)';
      const { listings } = await api('/api/booths');
      const eligible = state.pets.filter(p => !p.is_equipped && !p.is_locked);
      const box = document.createElement('div'); box.className = 'row-card';
      box.innerHTML = `<div style="width:100%"><strong>Sell Pet for Rubies (Updates RAP!)</strong><div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px"><select id="booth-pet-sel" style="flex:1">${eligible.map(p => `<option value="${p.id}">${p.variant} ${findPetDef(p.pet_id)?.name} (RAP: ${formatRap(p.rap || 0)})</option>`).join('') || '<option value="">No unlocked/unequipped pets</option>'}</select><input id="booth-price" type="number" min="1" placeholder="Rubies" style="width:120px" /><button id="booth-list-btn" class="btn-game btn-ruby btn-small">List</button></div></div>`;
      body.appendChild(box);
      el('booth-list-btn').onclick = async () => { try { await api('/api/booths/list', 'POST', { petInstanceId: Number(el('booth-pet-sel').value), priceRubies: Number(el('booth-price').value) }); openModal('booths'); } catch (e) { alert(e.message); } };
      if (!listings.length) body.innerHTML += '<p>No booth listings yet. List one above!</p>';
      for (const l of listings) {
        const def = findPetDef(l.pet_id), mine = l.seller_id === state.user.id, row = document.createElement('div'); row.className = 'row-card';
        row.innerHTML = `<div><strong>${l.variant} ${def?.name || l.pet_id}</strong> (${l.rarity})<div>Seller: ${l.seller_name} | RAP: ${formatRap(l.rap)}</div></div><div style="display:flex;align-items:center;gap:8px"><strong style="color:#ff4d6d">${l.price_rubies.toLocaleString()} Rubies</strong><button class="btn-game ${mine ? 'btn-danger' : 'btn-ruby'} btn-small">${mine ? 'Unlist' : 'Buy'}</button></div>`;
        row.querySelector('button').onclick = async () => { try { if (mine) await api('/api/booths/unlist', 'POST', { listingId: l.listing_id }); else { await api('/api/booths/buy', 'POST', { listingId: l.listing_id }); await syncFullProfile(); } openModal('booths'); } catch (e) { alert(e.message); } };
        body.appendChild(row);
      }
    } else if (type === 'collection') {
      const all = [...state.catalogue.pets, ...state.catalogue.exclusivePets];
      title.textContent = `Index (${state.collection.length}/${all.length})`;
      const grid = document.createElement('div'); grid.className = 'pet-grid';
      for (const def of all) {
        const col = state.collection.find(c => c.pet_id === def.id), card = document.createElement('div'); card.className = `pet-card ${col ? '' : 'undiscovered'}`;
        card.innerHTML = `<div class="pet-swatch" style="background:${col ? def.primary : '#222'}">${col ? 'FOUND' : '???'}</div><strong>${col ? def.name : '???'}</strong><div class="tag-row"><span class="tag">${def.rarity}</span><span class="tag">1 in ${def.oneIn.toLocaleString()}</span><span class="tag tag-rap">RAP: ${formatRap(getPetRap(def.id, 'Normal'))}</span></div>`;
        if (col) { const b = document.createElement('button'); b.className = 'btn-game btn-gold btn-small'; b.textContent = 'REWATCH'; b.onclick = () => { closeModal(); engine.playPetCutscene(def, 'Normal', def.oneIn, true, localPlayer); }; card.appendChild(b); }
        grid.appendChild(card);
      }
      body.appendChild(grid);
    } else if (type === 'exclusive') {
      title.textContent = 'Exclusive Egg (Grind Tokens)';
      body.innerHTML = `<div class="row-card"><div><strong>Price: ${state.catalogue.exclusiveEggPrice} Grind Tokens</strong></div><button id="btn-hatch-ex" class="btn-game btn-gold">HATCH EGG</button></div>`;
      for (const p of state.catalogue.exclusivePets) body.innerHTML += `<div class="row-card"><span><strong>${p.name}</strong> (${p.rarity})</span><span>1 in ${p.oneIn.toLocaleString()} | RAP: ${formatRap(getPetRap(p.id, 'Normal'))}</span></div>`;
      el('btn-hatch-ex').onclick = async () => { try { const r = await api('/api/exclusive-egg/open', 'POST'); await syncFullProfile(); closeModal(); engine.playPetCutscene(r.result.pet, r.result.variant, r.result.oddsDenominator, false, localPlayer); } catch (e) { alert(e.message); } };
    } else if (type === 'worlds') {
      title.textContent = 'Worlds';
      for (const w of state.catalogue.worlds) {
        const unl = state.user.unlockedWorlds.includes(w.id), row = document.createElement('div'); row.className = 'row-card';
        row.innerHTML = `<div><strong>${w.name}</strong><div>${unl ? 'Unlocked' : `${w.unlockCoins.toLocaleString()} Coins`}</div></div>`;
        const b = document.createElement('button'); b.className = `btn-game ${unl ? 'btn-primary' : 'btn-gold'} btn-small`; b.textContent = unl ? 'Travel' : 'Unlock';
        b.onclick = async () => { if (!unl) { try { await api('/api/worlds/unlock', 'POST', { worldId: w.id }); await syncFullProfile(); openModal('worlds'); } catch (e) { alert(e.message); } } else { state.ws?.send(JSON.stringify({ type: 'SWITCH_WORLD', worldId: w.id })); closeModal(); } };
        row.appendChild(b); body.appendChild(row);
      }
    } else if (type === 'upgrades') {
      title.textContent = 'Upgrades Shop';
      body.innerHTML = `<div class="row-card"><strong>Luck Lv.${state.user.luckLevel}</strong><button id="up-luck" class="btn-game btn-primary btn-small">${state.user.luckLevel * 120} Coins</button></div><div class="row-card"><strong>Equip Slots (${state.user.equipSlots}/8)</strong><button id="up-slot" class="btn-game btn-primary btn-small">${state.user.equipSlots >= 8 ? 'MAX' : (state.user.equipSlots - 2) * 350 + ' Coins'}</button></div><div class="row-card"><strong>Bag Space (${state.user.inventoryCapacity})</strong><button id="up-inv" class="btn-game btn-primary btn-small">200 Coins</button></div>`;
      el('up-luck').onclick = () => buyUpgrade('luck'); el('up-slot').onclick = () => buyUpgrade('equip_slot'); el('up-inv').onclick = () => buyUpgrade('inventory');
    } else if (type === 'quests') {
      title.textContent = 'Quests';
      const { quests } = await api('/api/quests');
      for (const q of quests) {
        const row = document.createElement('div'); row.className = 'row-card';
        row.innerHTML = `<div><strong>${q.title}</strong> (${Math.min(q.current, q.target)}/${q.target})<div>+${q.rewardCoins} Coins | +${q.rewardRubies} Rubies | +${q.rewardTokens} Tokens</div></div>`;
        const b = document.createElement('button'); b.className = 'btn-game btn-gold btn-small'; b.textContent = q.claimed ? 'Claimed' : q.canClaim ? 'Claim' : 'Locked'; b.disabled = !q.canClaim;
        b.onclick = async () => { await api(`/api/quests/${q.id}/claim`, 'POST'); await syncFullProfile(); openModal('quests'); };
        row.appendChild(b); body.appendChild(row);
      }
    } else if (type === 'minigames') {
      title.textContent = 'Minigames';
      body.innerHTML = '<div class="row-card"><strong>Pet Memory Match</strong><button id="mg-mem" class="btn-game btn-primary btn-small">Play</button></div><div class="row-card"><strong>Dice Challenge</strong><button id="mg-dice" class="btn-game btn-accent btn-small">Play</button></div><div id="mg-stage"></div>';
      el('mg-mem').onclick = () => startMemory(el('mg-stage')); el('mg-dice').onclick = () => startDice(el('mg-stage'));
    } else if (type === 'players') {
      title.textContent = 'Players Online Here';
      if (!state.remotePlayers.size) { body.innerHTML = '<p>No other players in this world right now. Share your link with a friend!</p>'; return; }
      for (const [uid, rp] of state.remotePlayers.entries()) {
        const row = document.createElement('div'); row.className = 'row-card'; row.innerHTML = `<strong>${rp.username}</strong>`;
        const b = document.createElement('button'); b.className = 'btn-game btn-primary btn-small'; b.textContent = 'Trade Pets + Rubies';
        b.onclick = () => { state.ws.send(JSON.stringify({ type: 'TRADE_REQUEST', targetUserId: uid })); closeModal(); };
        row.appendChild(b); body.appendChild(row);
      }
    } else if (type === 'trade_window' && state.activeTrade) {
      const t = state.activeTrade, amA = t.a.userId === state.user.id, me = amA ? t.a : t.b, other = amA ? t.b : t.a, sumRap = (ps) => ps.reduce((s, p) => s + (p.rap || 0), 0);
      title.textContent = `Trade: ${other.username} (${t.stage.toUpperCase()})`;
      body.innerHTML = `<div class="trade-columns"><div class="row-card" style="flex-direction:column;align-items:stretch"><strong>You ${me.ready ? '(READY)' : ''}</strong><div style="color:#ff4d6d">Rubies: ${me.rubies} | RAP: ${sumRap(me.pets)}</div><div>${me.pets.map(p => `${p.variant} ${findPetDef(p.pet_id)?.name}`).join(', ') || 'None'}</div><div style="display:flex;gap:6px"><input id="tr-rubies-in" type="number" min="0" max="${state.user.rubies}" value="${me.rubies}" style="width:110px" /><button id="tr-set-rubies" class="btn-game btn-ruby btn-small">Set Rubies</button></div><div id="trade-my-pets" style="display:flex;flex-wrap:wrap;gap:6px"></div></div><div class="row-card" style="flex-direction:column;align-items:stretch"><strong>${other.username} ${other.ready ? '(READY)' : ''}</strong><div style="color:#ff4d6d">Rubies: ${other.rubies} | RAP: ${sumRap(other.pets)}</div><div>${other.pets.map(p => `${p.variant} ${findPetDef(p.pet_id)?.name} (RAP:${p.rap})`).join(', ') || 'None'}</div></div></div><div style="display:flex;gap:8px;justify-content:flex-end"><button id="tr-cancel" class="btn-game btn-danger btn-small">Cancel</button>${t.stage === 'active' ? `<button id="tr-ready" class="btn-game btn-primary btn-small">${me.ready ? 'Unready' : 'Ready'}</button>` : ''}${t.stage === 'final_confirm' ? `<button id="tr-confirm" class="btn-game btn-gold btn-small">${me.confirmed ? 'Waiting...' : 'CONFIRM'}</button>` : ''}</div>`;
      for (const p of state.pets.filter(x => !x.is_locked && !x.is_equipped)) {
        const sel = me.pets.some(mp => mp.id === p.id), b = document.createElement('button');
        b.className = `btn-chip ${sel ? 'active' : ''}`; b.textContent = `${p.variant} ${findPetDef(p.pet_id)?.name}`;
        b.onclick = () => state.ws.send(JSON.stringify({ type: 'TRADE_SET_OFFER', tradeId: t.tradeId, petInstanceIds: sel ? me.pets.filter(x => x.id !== p.id).map(x => x.id) : [...me.pets.map(x => x.id), p.id], rubies: me.rubies }));
        el('trade-my-pets').appendChild(b);
      }
      el('tr-set-rubies').onclick = () => state.ws.send(JSON.stringify({ type: 'TRADE_SET_OFFER', tradeId: t.tradeId, petInstanceIds: me.pets.map(x => x.id), rubies: Number(el('tr-rubies-in').value) }));
      el('tr-cancel').onclick = () => state.ws.send(JSON.stringify({ type: 'TRADE_CANCEL', tradeId: t.tradeId }));
      if (el('tr-ready')) el('tr-ready').onclick = () => state.ws.send(JSON.stringify({ type: 'TRADE_READY', tradeId: t.tradeId, ready: !me.ready }));
      if (el('tr-confirm')) el('tr-confirm').onclick = () => state.ws.send(JSON.stringify({ type: 'TRADE_CONFIRM', tradeId: t.tradeId }));
    } else if (type === 'leaderboards') {
      title.textContent = 'Leaderboards'; const lb = await api('/api/leaderboards');
      body.innerHTML = '<h3>Top Rubies</h3>' + lb.topRubies.map((r, i) => `<div class="row-card"><span>#${i + 1} ${r.username}</span><strong>${r.rubies.toLocaleString()}</strong></div>`).join('') + '<h3>Top Rolls</h3>' + lb.topRolls.map((r, i) => `<div class="row-card"><span>#${i + 1} ${r.username}</span><strong>${r.total_rolls}</strong></div>`).join('');
    } else if (type === 'settings') {
      title.textContent = 'Settings';
      body.innerHTML = `<div class="row-card"><div><strong>POTATO MODE</strong><div>Boosts FPS on phones</div></div><button id="set-potato" class="btn-game ${state.settings.potatoMode ? 'btn-primary' : 'btn-danger'} btn-small">${state.settings.potatoMode ? 'ON' : 'OFF'}</button></div><div class="row-card"><strong>Graphics</strong><select id="set-gfx">${['low','medium','high','ultra'].map(q=>`<option value="${q}" ${state.settings.graphics===q?'selected':''}>${q.toUpperCase()}</option>`).join('')}</select></div>`;
      el('set-potato').onclick = () => { state.settings.potatoMode = !state.settings.potatoMode; saveAndSyncSettings(); openModal('settings'); };
      el('set-gfx').onchange = (e) => { state.settings.graphics = e.target.value; saveAndSyncSettings(); };
    } else if (type === 'admin' && state.user.isAdminListed) {
      if (!state.padToken) {
        title.textContent = 'ADMIN ACCESS PAD';
        body.innerHTML = `<div class="row-card" style="flex-direction:column;align-items:stretch"><strong>Verified User: ${state.user.username}</strong><input id="pad-pass" type="password" placeholder="Enter Secret Admin Passcode" /><button id="pad-unlock" class="btn-game btn-danger">UNLOCK ADMIN PAD</button></div>`;
        el('pad-unlock').onclick = async () => { try { const r = await api('/api/admin/unlock-pad', 'POST', { passcode: el('pad-pass').value }); state.padToken = r.padToken; openModal('admin'); } catch (e) { alert(e.message); } };
        return;
      }
      const allPets = [...state.catalogue.pets, ...state.catalogue.exclusivePets];
      title.textContent = 'OWNER ADMIN CONSOLE';
      body.innerHTML = `
        <div class="row-card" style="flex-direction:column;align-items:stretch"><strong>Host Live Event (Luck / Coins / Special)</strong><div style="display:flex;gap:6px;flex-wrap:wrap"><input id="ev-name" placeholder="Event Name" value="2x Luck Party!" /><input id="ev-luck" type="number" value="2" placeholder="Luck x" style="width:80px" /><input id="ev-coins" type="number" value="2" placeholder="Coins x" style="width:80px" /><input id="ev-mins" type="number" value="15" placeholder="Mins" style="width:80px" /><button id="ev-host" class="btn-game btn-gold btn-small">Host Event</button><button id="ev-stop" class="btn-game btn-danger btn-small">Stop</button></div></div>
        <div class="row-card" style="flex-direction:column;align-items:stretch"><strong>Give Any Pet</strong><div style="display:flex;gap:6px;flex-wrap:wrap"><input id="gp-user" value="${state.user.username}" placeholder="Username" /><select id="gp-pet">${allPets.map(p => `<option value="${p.id}">${p.name} (${p.rarity})</option>`).join('')}</select><select id="gp-var"><option>Normal</option><option>Golden</option><option>Rainbow</option><option>Shiny</option></select><button id="gp-s
