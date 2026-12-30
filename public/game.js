import * as THREE from 'https://unpkg.com/three@0.169.0/build/three.module.js';

const DEFAULT_SETTINGS = {
  graphics: 'high',
  potatoMode: false,
  masterVol: 0.7,
  sfxVol: 0.8,
  camSensitivity: 1.0,
  camDistance: 12,
  keybinds: { forward: 'KeyW', backward: 'KeyS', left: 'KeyA', right: 'KeyD', jump: 'Space', roll: 'KeyR', inventory: 'KeyE' }
};

function loadSettings() {
  try {
    const raw = localStorage.getItem('rollapet_settings');
    return raw ? { ...DEFAULT_SETTINGS, ...JSON.parse(raw), keybinds: { ...DEFAULT_SETTINGS.keybinds, ...(JSON.parse(raw).keybinds || {}) } } : structuredClone(DEFAULT_SETTINGS);
  } catch { return structuredClone(DEFAULT_SETTINGS); }
}

const state = {
  token: localStorage.getItem('rollapet_token') || null,
  user: null,
  pets: [],
  collection: [],
  rapMap: {},
  catalogue: null,
  currentWorldId: 'starter_plaza',
  ws: null,
  remotePlayers: new Map(),
  onlineCount: 0,
  autoRoll: false,
  activeTrade: null,
  pendingTradeInvite: null,
  settings: loadSettings(),
  cutsceneActive: false
};

const el = (id) => document.getElementById(id);

function formatRap(rap) {
  return rap > 0 ? `${rap.toLocaleString()} Rubies` : 'No Sales Yet';
}

function getPetRap(petId, variant = 'Normal') {
  return state.rapMap[`${petId}:${variant}`]?.rap || 0;
}

// ============================================================================
// WEB AUDIO SFX
// ============================================================================
const AudioCtx = window.AudioContext || window.webkitAudioContext;
let audioCtx = null;
function playTone(freq, duration = 0.14, type = 'sine', gainVal = 0.15) {
  if (state.settings.masterVol <= 0 || state.settings.sfxVol <= 0) return;
  if (!audioCtx) audioCtx = new AudioCtx();
  if (audioCtx.state === 'suspended') audioCtx.resume();
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
  const vol = gainVal * state.settings.masterVol * state.settings.sfxVol;
  gain.gain.setValueAtTime(vol, audioCtx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + duration);
  osc.connect(gain); gain.connect(audioCtx.destination);
  osc.start(); osc.stop(audioCtx.currentTime + duration);
}
function playRarityFanfare(tier) {
  const base = [261, 329, 392, 523, 659, 784, 987, 1174];
  for (let i = 0; i < Math.min(tier + 1, base.length); i++) {
    setTimeout(() => playTone(base[i], 0.28, tier >= 5 ? 'triangle' : 'sine', 0.18), i * 85);
  }
}

async function api(path, method = 'GET', body = null) {
  const headers = { 'Content-Type': 'application/json' };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : null });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

// ============================================================================
// THREE.JS 3D WORLD
// ============================================================================
const canvas = el('game-canvas');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setSize(window.innerWidth, window.innerHeight);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.2, 320);

const hemiLight = new THREE.HemisphereLight(0xffffff, 0x3a4a6b, 1.0);
scene.add(hemiLight);
const dirLight = new THREE.DirectionalLight(0xfff5e4, 1.3);
dirLight.position.set(25, 45, 25);
scene.add(dirLight);

const worldGroup = new THREE.Group();
scene.add(worldGroup);
const decorativeGroup = new THREE.Group();
worldGroup.add(decorativeGroup);
const colliders = [];
const portals = [];

function applyGraphicsSettings() {
  const potato = state.settings.potatoMode;
  const q = potato ? 'low' : state.settings.graphics;
  renderer.setPixelRatio(potato ? 1 : q === 'ultra' ? Math.min(window.devicePixelRatio, 2) : 1.25);
  renderer.shadowMap.enabled = !potato && (q === 'high' || q === 'ultra');
  dirLight.castShadow = renderer.shadowMap.enabled;
  decorativeGroup.visible = !potato;
  camera.far = potato ? 110 : 320;
  camera.updateProjectionMatrix();
}

function createPetMesh(petDef, variant = 'Normal') {
  const group = new THREE.Group();
  const isGold = variant === 'Golden';
  const isRainbow = variant === 'Rainbow';
  const isShiny = variant === 'Shiny';
  const baseColor = isGold ? 0xffd32a : new THREE.Color(petDef?.primary || '#78e08f').getHex();
  const accColor = isGold ? 0xff9f1a : new THREE.Color(petDef?.accent || '#38ada9').getHex();

  const matMain = new THREE.MeshStandardMaterial({
    color: baseColor, roughness: isGold || isShiny ? 0.12 : 0.25, metalness: isGold ? 0.85 : isShiny ? 0.45 : 0.1,
    emissive: isShiny ? new THREE.Color(0x442266) : new THREE.Color(0x000000)
  });
  const matAcc = new THREE.MeshStandardMaterial({ color: accColor, roughness: 0.25 });
  const matEye = new THREE.MeshStandardMaterial({ color: 0x111111 });

  const body = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.82, 0.9), matMain);
  body.position.y = 0.5; body.castShadow = true;
  group.add(body);
  const eyeGeo = new THREE.SphereGeometry(0.09, 10, 10);
  const eL = new THREE.Mesh(eyeGeo, matEye); eL.position.set(-0.2, 0.62, 0.44);
  const eR = new THREE.Mesh(eyeGeo, matEye); eR.position.set(0.2, 0.62, 0.44);
  group.add(eL, eR);

  const shape = petDef?.shape || 'pup';
  if (shape === 'bunny' || shape === 'fox' || shape === 'pup') {
    const earGeo = new THREE.ConeGeometry(0.14, shape === 'bunny' ? 0.55 : 0.28, 8);
    const earL = new THREE.Mesh(earGeo, matAcc); earL.position.set(-0.24, 1.0, 0);
    const earR = new THREE.Mesh(earGeo, matAcc); earR.position.set(0.24, 1.0, 0);
    group.add(earL, earR);
  }
  if (shape === 'drake' || shape === 'griffin' || shape === 'seraph' || shape === 'owl') {
    const wingGeo = new THREE.BoxGeometry(0.55, 0.1, 0.35);
    const wL = new THREE.Mesh(wingGeo, matAcc); wL.position.set(-0.65, 0.62, -0.05); wL.rotation.z = 0.35;
    const wR = new THREE.Mesh(wingGeo, matAcc); wR.position.set(0.65, 0.62, -0.05); wR.rotation.z = -0.35;
    group.add(wL, wR);
  }
  if (shape === 'sovereign' || shape === 'sphinx' || shape === 'stag') {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.7, 0.06, 8, 24), new THREE.MeshStandardMaterial({ color: 0xffeaa7, emissive: 0xf39c12, emissiveIntensity: 0.5 }));
    ring.rotation.x = Math.PI / 2; ring.position.y = 0.6;
    group.add(ring);
  }
  group.userData = { isRainbow, matMain };
  return group;
}

function createNameTag(text) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = 'rgba(13, 19, 33, 0.78)';
  ctx.beginPath(); ctx.roundRect(8, 12, 240, 40, 14); ctx.fill();
  ctx.font = 'bold 24px sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#fff';
  ctx.fillText(text, 128, 40);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true }));
  sprite.scale.set(2.6, 0.65, 1); sprite.position.y = 2.65;
  return sprite;
}

function createAvatar(username, isLocal = false) {
  const root = new THREE.Group();
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.85, 1.0, 0.48), new THREE.MeshStandardMaterial({ color: isLocal ? 0x48dbfb : 0xff9ff3, roughness: 0.35 }));
  torso.position.y = 1.1; torso.castShadow = true;
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.72, 0.72), new THREE.MeshStandardMaterial({ color: 0xffd8be }));
  head.position.y = 2.02; head.castShadow = true;
  const legGeo = new THREE.BoxGeometry(0.32, 0.6, 0.34);
  const legMat = new THREE.MeshStandardMaterial({ color: 0x222f3e });
  const legL = new THREE.Mesh(legGeo, legMat); legL.position.set(-0.22, 0.3, 0);
  const legR = new THREE.Mesh(legGeo, legMat); legR.position.set(0.22, 0.3, 0);
  root.add(torso, head, legL, legR, createNameTag(username));
  root.userData = { legL, legR, petMeshes: [] };
  return root;
}

const localPlayer = { mesh: null, x: 0, y: 0, z: 10, vy: 0, rotY: 0, onGround: true, anim: 'idle', camYaw: 0, camPitch: 0.38 };

function buildWorldScene(worldId) {
  while (worldGroup.children.length > 0) worldGroup.remove(worldGroup.children[0]);
  decorativeGroup.clear(); worldGroup.add(decorativeGroup);
  colliders.length = 0; portals.length = 0;

  const wDef = state.catalogue?.worlds.find(w => w.id === worldId) || { sky: '#74b9ff', ground: '#55efc4', accent: '#ffeaa7' };
  scene.background = new THREE.Color(wDef.sky);
  scene.fog = new THREE.Fog(wDef.sky, 40, state.settings.potatoMode ? 90 : 220);

  const ground = new THREE.Mesh(new THREE.CircleGeometry(70, 48), new THREE.MeshStandardMaterial({ color: wDef.ground, roughness: 0.85 }));
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true;
  worldGroup.add(ground);

  const pathMat = new THREE.MeshStandardMaterial({ color: 0xdfe6e9 });
  worldGroup.add(new THREE.Mesh(new THREE.BoxGeometry(8, 0.06, 80), pathMat), new THREE.Mesh(new THREE.BoxGeometry(80, 0.06, 8), pathMat));

  const ped = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 5.2, 0.7, 24), new THREE.MeshStandardMaterial({ color: wDef.accent }));
  ped.position.set(0, 0.35, 0);
  const giantDice = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.2, 2.2), new THREE.MeshStandardMaterial({ color: 0xff6b6b }));
  giantDice.position.set(0, 2.6, 0); giantDice.userData.spin = true;
  worldGroup.add(ped, giantDice);

  const portalTargets = worldId === 'trading_plaza'
    ? [{ id: 'starter_plaza', label: 'Lobby Portal', x: 0, z: -22, color: 0x1dd1a1 }]
    : [{ id: 'trading_plaza', label: 'Trading Plaza', x: 18, z: -12, color: 0x9b59b6 }, { id: 'green_fields', label: 'Green Fields', x: -18, z: -12, color: 0x2ecc71 }];

  for (const pt of portalTargets) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.32, 12, 32), new THREE.MeshStandardMaterial({ color: pt.color, emissive: pt.color, emissiveIntensity: 0.5 }));
    ring.position.set(pt.x, 2.8, pt.z); ring.add(createNameTag(pt.label));
    worldGroup.add(ring);
    portals.push({ x: pt.x, z: pt.z, r: 2.8, targetWorldId: pt.id });
  }

  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x78552b });
  const leafMat = new THREE.MeshStandardMaterial({ color: 0x00b894 });
  for (let i = 0; i < 16; i++) {
    const angle = (i / 16) * Math.PI * 2;
    const rad = 28 + (i % 3) * 8;
    const tx = Math.cos(angle) * rad, tz = Math.sin(angle) * rad;
    const tree = new THREE.Group();
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.6, 2.4, 8), trunkMat); trunk.position.y = 1.2;
    const crown = new THREE.Mesh(new THREE.DodecahedronGeometry(2.1), leafMat); crown.position.y = 3.4;
    tree.add(trunk, crown); tree.position.set(tx, 0, tz);
    decorativeGroup.add(tree);
    colliders.push({ x: tx, z: tz, r: 1.4 });
  }
  applyGraphicsSettings();
}

// ============================================================================
// CUTSCENE DIRECTOR + REWATCH FEATURE
// ============================================================================
const cutsceneStage = new THREE.Group();
scene.add(cutsceneStage);

function playPetCutscene(petDef, variant, oddsDenominator, isReplay = false) {
  state.cutsceneActive = true;
  cutsceneStage.clear();
  const rarityInfo = state.catalogue.rarities[petDef.rarity] || { color: '#fff', cutsceneTier: 1 };
  playRarityFanfare(rarityInfo.cutsceneTier);
  const mesh = createPetMesh(petDef, variant);
  mesh.scale.setScalar(1.8 + rarityInfo.cutsceneTier * 0.15);
  cutsceneStage.add(mesh);
  const spot = new THREE.PointLight(rarityInfo.color, 8, 20);
  spot.position.set(0, 4, 3);
  cutsceneStage.add(spot);

  cutsceneStage.position.set(localPlayer.x, localPlayer.y + 1.5, localPlayer.z - 4);
  el('cutscene-rarity').textContent = petDef.rarity.toUpperCase();
  el('cutscene-rarity').style.color = rarityInfo.color;
  el('cutscene-pet-name').textContent = petDef.name;
  el('cutscene-variant').textContent = `${variant} Variant`;
  el('cutscene-odds').textContent = `Odds: 1 in ${Number(oddsDenominator).toLocaleString()}`;
  el('cutscene-replay-badge').classList.toggle('hidden', !isReplay);
  el('cutscene-overlay').classList.remove('hidden');
}

el('btn-cutscene-close').addEventListener('click', () => {
  state.cutsceneActive = false; cutsceneStage.clear(); el('cutscene-overlay').classList.add('hidden');
});

// ============================================================================
// CONTROLS (DESKTOP + MOBILE)
// ============================================================================
const keys = new Set();
const joyVec = { x: 0, y: 0 };
let pointerDragging = false, lastPointerX = 0, lastPointerY = 0;

window.addEventListener('keydown', (e) => {
  if (document.activeElement?.tagName === 'INPUT') return;
  keys.add(e.code);
  if (e.code === state.settings.keybinds.roll) triggerRoll(1);
  if (e.code === state.settings.keybinds.inventory) openModal('inventory');
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
canvas.addEventListener('pointerdown', (e) => { pointerDragging = true; lastPointerX = e.clientX; lastPointerY = e.clientY; });
window.addEventListener('pointerup', () => { pointerDragging = false; });
window.addEventListener('pointermove', (e) => {
  if (!pointerDragging || !state.user || state.cutsceneActive) return;
  localPlayer.camYaw -= (e.clientX - lastPointerX) * 0.005 * state.settings.camSensitivity;
  localPlayer.camPitch = Math.max(0.12, Math.min(1.15, localPlayer.camPitch + (e.clientY - lastPointerY) * 0.004 * state.settings.camSensitivity));
  lastPointerX = e.clientX; lastPointerY = e.clientY;
});

if ('ontouchstart' in window || navigator.maxTouchPoints > 0) el('mobile-controls').classList.remove('hidden');
const joyZone = el('joystick-zone'), joyKnob = el('joystick-knob');
let joyTouchId = null;
joyZone.addEventListener('touchstart', (e) => { joyTouchId = e.changedTouches[0].identifier; }, { passive: true });
window.addEventListener('touchmove', (e) => {
  if (joyTouchId === null) return;
  for (const t of e.changedTouches) {
    if (t.identifier === joyTouchId) {
      const rect = joyZone.getBoundingClientRect();
      const dx = t.clientX - (rect.left + rect.width / 2), dy = t.clientY - (rect.top + rect.height / 2);
      const dist = Math.min(36, Math.hypot(dx, dy)), ang = Math.atan2(dy, dx);
      joyKnob.style.transform = `translate(${Math.cos(ang) * dist}px, ${Math.sin(ang) * dist}px)`;
      joyVec.x = (Math.cos(ang) * dist) / 36; joyVec.y = (Math.sin(ang) * dist) / 36;
    }
  }
}, { passive: true });
window.addEventListener('touchend', (e) => {
  for (const t of e.changedTouches) if (t.identifier === joyTouchId) { joyTouchId = null; joyVec.x = 0; joyVec.y = 0; joyKnob.style.transform = ''; }
});
el('btn-mobile-jump').addEventListener('touchstart', () => {
  if (localPlayer.onGround) { localPlayer.vy = 11; localPlayer.onGround = false; playTone(440, 0.1); }
});

// ============================================================================
// HUD & PROFILE SYNC
// ============================================================================
function findPetDef(petId) {
  if (!state.catalogue) return null;
  return state.catalogue.pets.find(p => p.id === petId) || state.catalogue.exclusivePets.find(p => p.id === petId);
}

function rebuildAvatarPets(avatarGroup, equippedList) {
  for (const pm of avatarGroup.userData.petMeshes) avatarGroup.remove(pm);
  avatarGroup.userData.petMeshes = [];
  equippedList.forEach((ep, idx) => {
    const def = findPetDef(ep.pet_id);
    if (!def) return;
    const pm = createPetMesh(def, ep.variant); pm.scale.setScalar(0.75);
    const angle = (idx / Math.max(1, equippedList.length)) * Math.PI + Math.PI * 0.65;
    pm.userData.offset = { x: Math.cos(angle) * 2.1, z: Math.sin(angle) * 2.1 };
    avatarGroup.add(pm); avatarGroup.userData.petMeshes.push(pm);
  });
}

function refreshHUD() {
  if (!state.user) return;
  el('hud-coins').textContent = state.user.coins.toLocaleString();
  el('hud-rubies').textContent = state.user.rubies.toLocaleString();
  el('hud-tokens').textContent = state.user.grindTokens.toLocaleString();
  el('hud-rolls').textContent = state.user.totalRolls.toLocaleString();
  el('hud-online').textContent = state.onlineCount;
  const w = state.catalogue?.worlds.find(x => x.id === state.currentWorldId);
  el('hud-world-name').textContent = w ? w.name : state.currentWorldId;
  el('btn-multi-roll').classList.toggle('hidden', !state.user.multiRollUnlocked);
  el('btn-auto-roll').classList.toggle('hidden', !state.user.autoRollUnlocked);
  el('btn-admin-open').classList.toggle('hidden', state.user.role !== 'owner');
}

async function syncFullProfile() {
  const data = await api('/api/me');
  state.user = data.user;
  state.pets = data.pets;
  state.collection = data.collection;
  state.rapMap = data.rapMap || {};
  refreshHUD();
  if (localPlayer.mesh) rebuildAvatarPets(localPlayer.mesh, state.pets.filter(p => p.is_equipped));
}

// ============================================================================
// WEBSOCKET MULTIPLAYER
// ============================================================================
function connectWebSocket() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${proto}//${location.host}?token=${encodeURIComponent(state.token)}`);
  state.ws = ws;

  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === 'WORLD_SNAPSHOT') {
      state.currentWorldId = msg.worldId; state.onlineCount = msg.onlineCount;
      for (const r of state.remotePlayers.values()) scene.remove(r.mesh);
      state.remotePlayers.clear(); buildWorldScene(msg.worldId);
      for (const p of msg.players) spawnRemotePlayer(p);
      refreshHUD();
    } else if (msg.type === 'PLAYER_JOINED') {
      state.onlineCount = msg.onlineCount; spawnRemotePlayer(msg); refreshHUD();
    } else if (msg.type === 'PLAYER_LEFT') {
      state.onlineCount = msg.onlineCount;
      const r = state.remotePlayers.get(msg.userId);
      if (r) { scene.remove(r.mesh); state.remotePlayers.delete(msg.userId); }
      refreshHUD();
    } else if (msg.type === 'PLAYER_MOVED') {
      const r = state.remotePlayers.get(msg.userId);
      if (r) { r.tx = msg.x; r.ty = msg.y; r.tz = msg.z; r.trot = msg.rotY; r.anim = msg.anim; }
    } else if (msg.type === 'PLAYER_PETS_UPDATED') {
      const r = state.remotePlayers.get(msg.userId);
      if (r) rebuildAvatarPets(r.mesh, msg.equippedPets);
    } else if (msg.type === 'CHAT_MESSAGE') {
      const box = el('chat-messages');
      const line = document.createElement('div');
      line.innerHTML = `<strong style="color:#48dbfb">${msg.username}:</strong> ${msg.text}`;
      box.appendChild(line); box.scrollTop = box.scrollHeight;
    } else if (msg.type === 'SERVER_ANNOUNCEMENT') {
      const b = el('announcement-banner'); b.textContent = msg.message; b.classList.remove('hidden');
      setTimeout(() => b.classList.add('hidden'), 6500);
    } else if (msg.type === 'TRADE_INCOMING') {
      state.pendingTradeInvite = msg;
      el('trade-toast-text').textContent = `${msg.fromUsername} wants to trade!`;
      el('trade-toast').classList.remove('hidden');
    } else if (msg.type === 'TRADE_STATE') {
      state.activeTrade = msg.trade; openModal('trade_window');
    } else if (msg.type === 'TRADE_COMPLETED') {
      state.activeTrade = null; closeModal(); syncFullProfile();
      alert('Trade completed! Rubies, Pets, and RAP updated.');
    } else if (msg.type === 'TRADE_CLOSED') {
      state.activeTrade = null; closeModal(); alert(msg.reason || 'Trade closed.');
    } else if (msg.type === 'ERROR') {
      alert(msg.error);
    }
  };
  ws.onclose = () => { setTimeout(() => { if (state.token) conne
