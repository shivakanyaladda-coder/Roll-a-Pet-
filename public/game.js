import { createEngine } from '/world3d.js';
import { createModalManager } from '/modals.js';

const DEFAULT_SETTINGS = {
  graphics: 'high', potatoMode: false, masterVol: 0.7, sfxVol: 0.8, camSensitivity: 1.0, camDistance: 13,
  keybinds: { forward: 'KeyW', backward: 'KeyS', left: 'KeyA', right: 'KeyD', jump: 'Space', roll: 'KeyR', inventory: 'KeyE' }
};
const loadSettings = () => {
  try { const r = localStorage.getItem('rollapet_settings'); return r ? { ...DEFAULT_SETTINGS, ...JSON.parse(r), keybinds: { ...DEFAULT_SETTINGS.keybinds, ...(JSON.parse(r).keybinds || {}) } } : structuredClone(DEFAULT_SETTINGS); }
  catch { return structuredClone(DEFAULT_SETTINGS); }
};

const state = {
  token: localStorage.getItem('rollapet_token') || null, padToken: null, user: null, pets: [], collection: [], rapMap: {},
  catalogue: null, activeEvent: null, currentWorldId: 'starter_plaza', ws: null, remotePlayers: new Map(),
  onlineCount: 0, autoRoll: false, activeTrade: null, pendingTradeInvite: null, settings: loadSettings(), cutsceneActive: false
};
const el = (id) => document.getElementById(id);
const localPlayer = { mesh: null, x: 0, y: 0, z: 10, vy: 0, rotY: 0, onGround: true, anim: 'idle', camYaw: 0, camPitch: 0.42 };

async function api(path, method = 'GET', body = null) {
  const headers = { 'Content-Type': 'application/json' };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  if (state.padToken) headers['x-admin-token'] = state.padToken;
  const res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : null });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Error (${res.status})`);
  return data;
}
function findPetDef(petId) {
  return state.catalogue ? (state.catalogue.pets.find(p => p.id === petId) || state.catalogue.exclusivePets.find(p => p.id === petId)) : null;
}

const engine = createEngine(state, el, findPetDef);
const { THREE, renderer, scene, camera, worldGroup, cutsceneStage, colliders, portals, pads, applyGraphicsSettings, createAvatar, buildWorldScene, rebuildAvatarPets, playTone, playPetCutscene } = engine;

function refreshHUD() {
  if (!state.user) return;
  el('hud-coins').textContent = state.user.coins.toLocaleString();
  el('hud-rubies').textContent = state.user.rubies.toLocaleString();
  el('hud-tokens').textContent = state.user.grindTokens.toLocaleString();
  el('hud-online').textContent = state.onlineCount;
  const w = state.catalogue?.worlds.find(x => x.id === state.currentWorldId);
  el('hud-world-name').textContent = w ? w.name : state.currentWorldId;
  el('btn-multi-roll').classList.toggle('hidden', !state.user.multiRollUnlocked);
  el('btn-auto-roll').classList.toggle('hidden', !state.user.autoRollUnlocked);
  el('btn-admin-open').classList.toggle('hidden', !state.user.isAdminListed);
  const ev = state.activeEvent;
  if (ev && ev.endsAt > Date.now() && ev.name) {
    el('event-banner').textContent = `${ev.name} (${ev.luckMult}x Luck, ${ev.coinsMult}x Coins)`;
    el('event-banner').classList.remove('hidden');
  } else el('event-banner').classList.add('hidden');
}

async function syncFullProfile() {
  const data = await api('/api/me');
  state.user = data.user; state.pets = data.pets; state.collection = data.collection; state.rapMap = data.rapMap || {};
  state.activeEvent = data.activeEvent || null;
  refreshHUD();
  if (localPlayer.mesh) rebuildAvatarPets(localPlayer.mesh, state.pets.filter(p => p.is_equipped));
}

function saveAndSyncSettings() {
  localStorage.setItem('rollapet_settings', JSON.stringify(state.settings));
  applyGraphicsSettings(); api('/api/settings', 'POST', { settings: state.settings }).catch(() => {});
}

const { openModal, closeModal } = createModalManager({ state, api, el, engine, localPlayer, syncFullProfile, findPetDef, saveAndSyncSettings });

el('btn-fullscreen').addEventListener('click', () => {
  if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
  else document.exitFullscreen?.();
});
el('btn-cutscene-close').addEventListener('click', () => { state.cutsceneActive = false; cutsceneStage.clear(); el('cutscene-overlay').classList.add('hidden'); });
document.querySelectorAll('.btn-dock').forEach(btn => btn.addEventListener('click', () => openModal(btn.dataset.modal)));
el('btn-settings').addEventListener('click', () => openModal('settings'));
el('btn-admin-open').addEventListener('click', () => openModal('admin'));

let rollingBusy = false;
async function triggerRoll(count = 1) {
  if (rollingBusy || !state.user || state.cutsceneActive) return;
  rollingBusy = true; playTone(300, 0.08, 'square');
  try {
    const res = await api('/api/roll', 'POST', { count });
    state.user = res.user; await syncFullProfile();
    const best = res.results.sort((a, b) => (state.catalogue.rarities[b.pet.rarity]?.rank || 0) - (state.catalogue.rarities[a.pet.rarity]?.rank || 0))[0];
    if (best) playPetCutscene(best.pet, best.variant, best.oddsDenominator, false, localPlayer);
  } catch (e) { state.autoRoll = false; el('btn-auto-roll').textContent = 'Auto: OFF'; alert(e.message); }
  finally { rollingBusy = false; }
}
el('btn-roll-dice').addEventListener('click', () => triggerRoll(1));
el('btn-multi-roll').addEventListener('click', () => triggerRoll(3));
el('btn-auto-roll').addEventListener('click', () => { state.autoRoll = !state.autoRoll; el('btn-auto-roll').textContent = `Auto: ${state.autoRoll ? 'ON' : 'OFF'}`; el('btn-auto-roll').classList.toggle('active', state.autoRoll); });
setInterval(() => { if (state.autoRoll && !rollingBusy && !state.cutsceneActive) triggerRoll(1); }, 1800);

function spawnRemotePlayer(p) {
  const mesh = createAvatar(p.username, false); mesh.position.set(p.x, p.y, p.z);
  rebuildAvatarPets(mesh, p.equippedPets || []); scene.add(mesh);
  state.remotePlayers.set(p.userId, { mesh, username: p.username, tx: p.x, ty: p.y, tz: p.z, trot: p.rotY || 0, anim: p.anim || 'idle' });
}

function connectWebSocket() {
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}?token=${encodeURIComponent(state.token)}`);
  state.ws = ws;
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.type === 'WORLD_SNAPSHOT') {
      state.currentWorldId = m.worldId; state.onlineCount = m.onlineCount;
      for (const r of state.remotePlayers.values()) scene.remove(r.mesh);
      state.remotePlayers.clear(); buildWorldScene(m.worldId);
      for (const p of m.players) spawnRemotePlayer(p); refreshHUD();
    } else if (m.type === 'PLAYER_JOINED') { state.onlineCount = m.onlineCount; spawnRemotePlayer(m); refreshHUD(); }
    else if (m.type === 'PLAYER_LEFT') { state.onlineCount = m.onlineCount; const r = state.remotePlayers.get(m.userId); if (r) { scene.remove(r.mesh); state.remotePlayers.delete(m.userId); } refreshHUD(); }
    else if (m.type === 'PLAYER_MOVED') { const r = state.remotePlayers.get(m.userId); if (r) { r.tx = m.x; r.ty = m.y; r.tz = m.z; r.trot = m.rotY; r.anim = m.anim; } }
    else if (m.type === 'PLAYER_PETS_UPDATED') { const r = state.remotePlayers.get(m.userId); if (r) rebuildAvatarPets(r.mesh, m.equippedPets); }
    else if (m.type === 'CHAT_MESSAGE') { const b = el('chat-messages'), d = document.createElement('div'); d.innerHTML = `<strong style="color:#48dbfb">${m.username}:</strong> ${m.text}`; b.appendChild(d); b.scrollTop = b.scrollHeight; }
    else if (m.type === 'SERVER_ANNOUNCEMENT') { const b = el('announcement-banner'); b.textContent = m.message; b.classList.remove('hidden'); syncFullProfile().catch(() => {}); setTimeout(() => b.classList.add('hidden'), 6500); }
    else if (m.type === 'TRADE_INCOMING') { state.pendingTradeInvite = m; el('trade-toast-text').textContent = `${m.fromUsername} wants to trade!`; el('trade-toast').classList.remove('hidden'); }
    else if (m.type === 'TRADE_STATE') { state.activeTrade = m.trade; openModal('trade_window'); }
    else if (m.type === 'TRADE_COMPLETED') { state.activeTrade = null; closeModal(); syncFullProfile(); alert('Trade completed! Rubies & RAP updated.'); }
    else if (m.type === 'TRADE_CLOSED') { state.activeTrade = null; closeModal(); alert(m.reason || 'Trade closed.'); }
    else if (m.type === 'ERROR') alert(m.error);
  };
  ws.onclose = () => setTimeout(() => { if (state.token) connectWebSocket(); }, 3000);
}

const keys = new Set(), joyVec = { x: 0, y: 0 };
let dragging = false, lx = 0, ly = 0, joyId = null;
window.addEventListener('keydown', (e) => { if (document.activeElement?.tagName === 'INPUT') return; keys.add(e.code); if (e.code === state.settings.keybinds.roll) triggerRoll(1); if (e.code === state.settings.keybinds.inventory) openModal('inventory'); });
window.addEventListener('keyup', (e) => keys.delete(e.code));
el('game-canvas').addEventListener('pointerdown', (e) => { dragging = true; lx = e.clientX; ly = e.clientY; });
window.addEventListener('pointerup', () => { dragging = false; });
window.addEventListener('pointermove', (e) => { if (!dragging || !state.user || state.cutsceneActive) return; localPlayer.camYaw -= (e.clientX - lx) * 0.005; localPlayer.camPitch = Math.max(0.12, Math.min(1.15, localPlayer.camPitch + (e.clientY - ly) * 0.004)); lx = e.clientX; ly = e.clientY; });

if ('ontouchstart' in window || navigator.maxTouchPoints > 0) el('mobile-controls').classList.remove('hidden');
const jz = el('joystick-zone'), jk = el('joystick-knob');
jz.addEventListener('touchstart', (e) => { joyId = e.changedTouches[0].identifier; }, { passive: true });
window.addEventListener('touchmove', (e) => {
  if (joyId === null) return;
  for (const t of e.changedTouches) if (t.identifier === joyId) {
    const r = jz.getBoundingClientRect(), dx = t.clientX - (r.left + r.width / 2), dy = t.clientY - (r.top + r.height / 2);
    const d = Math.min(34, Math.hypot(dx, dy)), a = Math.atan2(dy, dx);
    jk.style.transform = `translate(${Math.cos(a) * d}px, ${Math.sin(a) * d}px)`; joyVec.x = (Math.cos(a) * d) / 34; joyVec.y = (Math.sin(a) * d) / 34;
  }
}, { passive: true });
window.addEventListener('touchend', (e) => { for (const t of e.changedTouches) if (t.identifier === joyId) { joyId = null; joyVec.x = 0; joyVec.y = 0; jk.style.transform = ''; } });
el('btn-mobile-jump').addEventListener('touchstart', () => { if (localPlayer.onGround) { localPlayer.vy = 11; localPlayer.onGround = false; playTone(440, 0.1); } });

el('btn-chat-send').addEventListener('click', () => { const t = el('chat-input').value.trim(); if (t && state.ws) { state.ws.send(JSON.stringify({ type: 'CHAT', text: t })); el('chat-input').value = ''; } });
el('chat-presets').addEventListener('change', (e) => { if (e.target.value !== '' && state.ws) { state.ws.send(JSON.stringify({ type: 'CHAT', presetIndex: Number(e.target.value) })); e.target.value = ''; } });
el('btn-trade-accept').addEventListener('click', () => { el('trade-toast').classList.add('hidden'); state.ws.send(JSON.stringify({ type: 'TRADE_RESPOND', tradeId: state.pendingTradeInvite.tradeId, accept: true })); });
el('btn-trade-decline').addEventListener('click', () => { el('trade-toast').classList.add('hidden'); state.ws.send(JSON.stringify({ type: 'TRADE_RESPOND', tradeId: state.pendingTradeInvite.tradeId, accept: false })); });

async function enterGame() {
  el('auth-gate').classList.add('hidden'); el('hud').classList.remove('hidden');
  el('pad-hint').classList.remove('hidden'); setTimeout(() => el('pad-hint').classList.add('hidden'), 6000);
  localPlayer.mesh = createAvatar(state.user.username, true); scene.add(localPlayer.mesh);
  await syncFullProfile();
  state.catalogue.safeChatPresets.forEach((p, i) => { const o = document.createElement('option'); o.value = i; o.textContent = p; el('chat-presets').appendChild(o); });
  connectWebSocket();
}
async function handleAuth(ep) {
  el('auth-error').textContent = '';
  try {
    const r = await api(ep, 'POST', { username: el('auth-username').value, password: el('auth-password').value });
    state.token = r.token; state.user = r.user; localStorage.setItem('rollapet_token', r.token); await enterGame();
  } catch (e) { el('auth-error').textContent = e.message; }
}
el('auth-form').addEventListener('submit', (e) => { e.preventDefault(); handleAuth('/api/auth/login'); });
el('btn-register').addEventListener('click', () => handleAuth('/api/auth/register'));

(async () => {
  try {
    state.catalogue = await api('/api/catalogue'); state.activeEvent = state.catalogue.activeEvent || null;
    el('backend-status').textContent = 'Multiplayer Server Online'; el('backend-status').className = 'status-pill online';
    buildWorldScene('starter_plaza');
    if (state.token) { try { const me = await api('/api/me'); state.user = me.user; await enterGame(); } catch { localStorage.removeItem('rollapet_token'); state.token = null; } }
  } catch { el('backend-status').textContent = 'Backend Disconnected'; el('backend-status').className = 'status-pill offline'; }
})();

const clock = new THREE.Clock(); let lastNet = 0, pCd = 0, activePad = null;
(function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, clock.getDelta()), t = clock.elapsedTime;
  worldGroup.traverse(o => { if (o.userData?.spin) o.rotation.y += dt * 0.9; });
  scene.traverse(o => { if (o.userData?.isRainbow && o.userData.matMain) o.userData.matMain.color.setHSL((t * 0.35) % 1, 0.85, 0.55); });

  if (state.user && localPlayer.mesh && !state.cutsceneActive) {
    const kb = state.settings.keybinds; let mx = joyVec.x, mz = joyVec.y;
    if (keys.has(kb.forward) || keys.has('ArrowUp')) mz -= 1; if (keys.has(kb.backward) || keys.has('ArrowDown')) mz += 1;
    if (keys.has(kb.left) || keys.has('ArrowLeft')) mx -= 1; if (keys.has(kb.right) || keys.has('ArrowRight')) mx += 1;
    if (keys.has(kb.jump) && localPlayer.onGround) { localPlayer.vy = 11; localPlayer.onGround = false; }
    const len = Math.hypot(mx, mz);
    if (len > 0.05) {
      const nx = mx / Math.max(1, len), nz = mz / Math.max(1, len), c = Math.cos(localPlayer.camYaw), s = Math.sin(localPlayer.camYaw);
      const wx = nx * c + nz * s, wz = nz * c - nx * s;
      localPlayer.x = Math.max(-72, Math.min(72, localPlayer.x + wx * 12 * dt)); localPlayer.z = Math.max(-72, Math.min(72, localPlayer.z + wz * 12 * dt));
      localPlayer.rotY = Math.atan2(wx, wz); localPlayer.anim = localPlayer.onGround ? 'run' : 'jump';
    } else localPlayer.anim = localPlayer.onGround ? 'idle' : 'jump';
    localPlayer.vy -= 28 * dt; localPlayer.y += localPlayer.vy * dt;
    if (localPlayer.y <= 0) { localPlayer.y = 0; localPlayer.vy = 0; localPlayer.onGround = true; }
    for (const c of colliders) { const dx = localPlayer.x - c.x, dz = localPlayer.z - c.z, d = Math.hypot(dx, dz); if (d < c.r + 0.6 && d > 0.001) { localPlayer.x = c.x + (dx / d) * (c.r + 0.6); localPlayer.z = c.z + (dz / d) * (c.r + 0.6); } }
    pCd = Math.max(0, pCd - dt);
    if (pCd === 0) for (const pt of portals) if (Math.hypot(localPlayer.x - pt.x, localPlayer.z - pt.z) < pt.r) { pCd = 3; state.ws?.send(JSON.stringify({ type: 'SWITCH_WORLD', worldId: pt.targetWorldId })); break; }

    // Walk-On 3D Pads Trigger!
    let hitPad = null;
    for (const pad of pads) if (Math.hypot(localPlayer.x - pad.x, localPlayer.z - pad.z) < pad.r) { hitPad = pad.modal; break; }
    if (hitPad && hitPad !== activePad) { activePad = hitPad; playTone(520, 0.08); openModal(hitPad); }
    else if (!hitPad) activePad = null;

    localPlayer.mesh.position.set(localPlayer.x, localPlayer.y, localPlayer.z); localPlayer.mesh.rotation.y = localPlayer.rotY;
    const sw = localPlayer.anim === 'run' ? Math.sin(t * 12) * 0.6 : 0;
    localPlayer.mesh.userData.legL.rotation.x = sw; localPlayer.mesh.userData.legR.rotation.x = -sw;
    localPlayer.mesh.userData.armL.rotation.x = -sw * 0.8; localPlayer.mesh.userData.armR.rotation.x = sw * 0.8;
    localPlayer.mesh.userData.petMeshes.forEach((pm, i) => pm.position.set(pm.userData.offset.x, 0.25 + Math.abs(Math.sin(t * 4 + i)) * 0.35, pm.userData.offset.z));
    const d = state.settings.camDistance;
    camera.position.lerp(new THREE.Vector3(localPlayer.x + Math.sin(localPlayer.camYaw) * Math.cos(localPlayer.camPitch) * d, localPlayer.y + 2.4 + Math.sin(localPlayer.camPitch) * d, localPlayer.z + Math.cos(localPlayer.camYaw) * Math.cos(localPlayer.camPitch) * d), 0.16);
    camera.lookAt(localPlayer.x, localPlayer.y + 1.6, localPlayer.z);
    if (t - lastNet > 0.05 && state.ws?.readyState === 1) { lastNet = t; state.ws.send(JSON.stringify({ type: 'MOVE', x: localPlayer.x, y: localPlayer.y, z: localPlayer.z, rotY: localPlayer.rotY, anim: localPlayer.anim })); }
  } else if (state.cutsceneActive) {
    cutsceneStage.rotation.y += dt * 1.4; camera.position.lerp(new THREE.Vector3(localPlayer.x, localPlayer.y + 2.4, localPlayer.z + 2.5), 0.12); camera.lookAt(cutsceneStage.position);
  } else {
    camera.position.set(Math.sin(t * 0.2) * 32, 16, Math.cos(t * 0.2) * 32); camera.lookAt(0, 2, 0);
  }
  for (const r of state.remotePlayers.values()) {
    r.mesh.position.lerp(new THREE.Vector3(r.tx, r.ty, r.tz), 0.2); r.mesh.rotation.y = r.trot;
    const sw = r.anim === 'run' ? Math.sin(t * 12) * 0.6 : 0; r.mesh.userData.legL.rotation.x = sw; r.mesh.userData.legR.rotation.x = -sw;
    r.mesh.userData.armL.rotation.x = -sw * 0.8; r.mesh.userData.armR.rotation.x = sw * 0.8;
  }
  renderer.render(scene, camera);
})();
window.addEventListener('resize', () => { camera.aspect = window.innerWidth / window.innerHeight; camera.updateProjectionMatrix(); renderer.setSize(window.innerWidth, window.innerHeight); });
