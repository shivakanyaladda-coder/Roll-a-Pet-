import * as THREE from 'https://unpkg.com/three@0.169.0/build/three.module.js';

export function createEngine(state, el, findPetDef) {
  const canvas = el('game-canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setSize(window.innerWidth, window.innerHeight);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.2, 320);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x3a4a6b, 1.05));
  const dirLight = new THREE.DirectionalLight(0xfff5e4, 1.25);
  dirLight.position.set(25, 45, 25);
  scene.add(dirLight);

  const worldGroup = new THREE.Group(); scene.add(worldGroup);
  const decorativeGroup = new THREE.Group(); worldGroup.add(decorativeGroup);
  const cutsceneStage = new THREE.Group(); scene.add(cutsceneStage);
  const colliders = [], portals = [];

  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  let audioCtx = null;
  function playTone(freq, duration = 0.14, type = 'sine', gainVal = 0.15) {
    if (state.settings.masterVol <= 0 || state.settings.sfxVol <= 0) return;
    if (!audioCtx) audioCtx = new AudioCtx();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const osc = audioCtx.createOscillator(), gain = audioCtx.createGain();
    osc.type = type; osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
    gain.gain.setValueAtTime(gainVal * state.settings.masterVol * state.settings.sfxVol, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + duration);
    osc.connect(gain); gain.connect(audioCtx.destination); osc.start(); osc.stop(audioCtx.currentTime + duration);
  }
  function playRarityFanfare(tier) {
    const base = [261, 329, 392, 523, 659, 784, 987, 1174];
    for (let i = 0; i < Math.min(tier + 1, base.length); i++) setTimeout(() => playTone(base[i], 0.28, tier >= 5 ? 'triangle' : 'sine', 0.18), i * 85);
  }

  function makeStudTexture(hex, rx = 28, ry = 28) {
    const c = document.createElement('canvas'); c.width = 64; c.height = 64;
    const ctx = c.getContext('2d');
    ctx.fillStyle = hex; ctx.fillRect(0, 0, 64, 64);
    ctx.fillStyle = 'rgba(0,0,0,0.16)'; ctx.beginPath(); ctx.arc(34, 34, 15, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.22)'; ctx.beginPath(); ctx.arc(30, 30, 14, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = hex; ctx.beginPath(); ctx.arc(32, 32, 12, 0, Math.PI * 2); ctx.fill();
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(rx, ry);
    return tex;
  }

  function applyGraphicsSettings() {
    const potato = state.settings.potatoMode, q = potato ? 'low' : state.settings.graphics;
    renderer.setPixelRatio(potato ? 1 : q === 'ultra' ? Math.min(window.devicePixelRatio, 2) : 1.25);
    renderer.shadowMap.enabled = !potato && (q === 'high' || q === 'ultra');
    dirLight.castShadow = renderer.shadowMap.enabled;
    decorativeGroup.visible = !potato;
    camera.far = potato ? 110 : 320; camera.updateProjectionMatrix();
  }

  function createPetMesh(petDef, variant = 'Normal') {
    const g = new THREE.Group(), isGold = variant === 'Golden', isShiny = variant === 'Shiny';
    const baseC = isGold ? 0xffd32a : new THREE.Color(petDef?.primary || '#78e08f').getHex();
    const accC = isGold ? 0xff9f1a : new THREE.Color(petDef?.accent || '#38ada9').getHex();
    const matMain = new THREE.MeshStandardMaterial({ color: baseC, roughness: isGold || isShiny ? 0.12 : 0.25, metalness: isGold ? 0.85 : isShiny ? 0.45 : 0.1, emissive: isShiny ? new THREE.Color(0x442266) : new THREE.Color(0x000000) });
    const matAcc = new THREE.MeshStandardMaterial({ color: accC, roughness: 0.25 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.82, 0.9), matMain); body.position.y = 0.5; body.castShadow = true; g.add(body);
    const eGeo = new THREE.SphereGeometry(0.09, 10, 10), eMat = new THREE.MeshStandardMaterial({ color: 0x111111 });
    const eL = new THREE.Mesh(eGeo, eMat); eL.position.set(-0.2, 0.62, 0.44);
    const eR = new THREE.Mesh(eGeo, eMat); eR.position.set(0.2, 0.62, 0.44); g.add(eL, eR);
    const sh = petDef?.shape || 'pup';
    if (['bunny', 'fox', 'pup'].includes(sh)) {
      const eg = new THREE.ConeGeometry(0.14, sh === 'bunny' ? 0.55 : 0.28, 8);
      const aL = new THREE.Mesh(eg, matAcc); aL.position.set(-0.24, 1.0, 0);
      const aR = new THREE.Mesh(eg, matAcc); aR.position.set(0.24, 1.0, 0); g.add(aL, aR);
    }
    if (['drake', 'griffin', 'seraph', 'owl'].includes(sh)) {
      const wg = new THREE.BoxGeometry(0.55, 0.1, 0.35);
      const wL = new THREE.Mesh(wg, matAcc); wL.position.set(-0.65, 0.62, -0.05); wL.rotation.z = 0.35;
      const wR = new THREE.Mesh(wg, matAcc); wR.position.set(0.65, 0.62, -0.05); wR.rotation.z = -0.35; g.add(wL, wR);
    }
    if (['sovereign', 'sphinx', 'stag'].includes(sh)) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.7, 0.06, 8, 24), new THREE.MeshStandardMaterial({ color: 0xffeaa7, emissive: 0xf39c12, emissiveIntensity: 0.5 }));
      ring.rotation.x = Math.PI / 2; ring.position.y = 0.6; g.add(ring);
    }
    g.userData = { isRainbow: variant === 'Rainbow', matMain };
    return g;
  }

  function createNameTag(text) {
    const c = document.createElement('canvas'); c.width = 256; c.height = 64;
    const ctx = c.getContext('2d');
    ctx.fillStyle = 'rgba(13, 19, 33, 0.8)'; ctx.beginPath(); ctx.roundRect(8, 12, 240, 40, 14); ctx.fill();
    ctx.font = 'bold 24px sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#fff'; ctx.fillText(text, 128, 40);
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true }));
    sp.scale.set(2.6, 0.65, 1); sp.position.y = 2.65; return sp;
  }

  function createAvatar(username, isLocal = false) {
    const root = new THREE.Group();
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.85, 1.0, 0.48), new THREE.MeshStandardMaterial({ color: isLocal ? 0x48dbfb : 0xff9ff3, roughness: 0.35 }));
    torso.position.y = 1.1; torso.castShadow = true;
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.72, 0.72), new THREE.MeshStandardMaterial({ color: 0xffd8be }));
    head.position.y = 2.02; head.castShadow = true;
    const lg = new THREE.BoxGeometry(0.32, 0.6, 0.34), lm = new THREE.MeshStandardMaterial({ color: 0x222f3e });
    const legL = new THREE.Mesh(lg, lm); legL.position.set(-0.22, 0.3, 0);
    const legR = new THREE.Mesh(lg, lm); legR.position.set(0.22, 0.3, 0);
    root.add(torso, head, legL, legR, createNameTag(username));
    root.userData = { legL, legR, petMeshes: [] }; return root;
  }

  function buildWorldScene(worldId) {
    while (worldGroup.children.length > 0) worldGroup.remove(worldGroup.children[0]);
    decorativeGroup.clear(); worldGroup.add(decorativeGroup); colliders.length = 0; portals.length = 0;
    const wDef = state.catalogue?.worlds.find(w => w.id === worldId) || { sky: '#74b9ff', ground: '#55efc4', accent: '#ffeaa7' };
    scene.background = new THREE.Color(wDef.sky);
    scene.fog = new THREE.Fog(wDef.sky, 40, state.settings.potatoMode ? 90 : 220);

    const ground = new THREE.Mesh(new THREE.CircleGeometry(70, 48), new THREE.MeshStandardMaterial({ map: makeStudTexture(wDef.ground, 32, 32), roughness: 0.7 }));
    ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; worldGroup.add(ground);

    const pMat1 = new THREE.MeshStandardMaterial({ map: makeStudTexture('#dfe6e9', 4, 34) });
    const pMat2 = new THREE.MeshStandardMaterial({ map: makeStudTexture('#dfe6e9', 34, 4) });
    worldGroup.add(new THREE.Mesh(new THREE.BoxGeometry(8, 0.08, 80), pMat1), new THREE.Mesh(new THREE.BoxGeometry(80, 0.08, 8), pMat2));

    const ped = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 5.2, 0.7, 24), new THREE.MeshStandardMaterial({ color: wDef.accent })); ped.position.y = 0.35;
    const dice = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.2, 2.2), new THREE.MeshStandardMaterial({ color: 0xff6b6b })); dice.position.y = 2.6; dice.userData.spin = true;
    worldGroup.add(ped, dice);

    const pts = worldId === 'trading_plaza'
      ? [{ id: 'starter_plaza', label: 'Lobby Portal', x: 0, z: -22, color: 0x1dd1a1 }]
      : [{ id: 'trading_plaza', label: 'Trading Plaza', x: 18, z: -12, color: 0x9b59b6 }, { id: 'green_fields', label: 'Green Fields', x: -18, z: -12, color: 0x2ecc71 }];
    for (const pt of pts) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.32, 12, 32), new THREE.MeshStandardMaterial({ color: pt.color, emissive: pt.color, emissiveIntensity: 0.5 }));
      ring.position.set(pt.x, 2.8, pt.z); ring.add(createNameTag(pt.label)); worldGroup.add(ring);
      portals.push({ x: pt.x, z: pt.z, r: 2.8, targetWorldId: pt.id });
    }
    const tMat = new THREE.MeshStandardMaterial({ color: 0x78552b }), lMat = new THREE.MeshStandardMaterial({ color: 0x00b894 });
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2, rad = 28 + (i % 3) * 8, tx = Math.cos(a) * rad, tz = Math.sin(a) * rad;
      const tree = new THREE.Group();
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.6, 2.4, 8), tMat); trunk.position.y = 1.2;
      const crown = new THREE.Mesh(new THREE.DodecahedronGeometry(2.1), lMat); crown.position.y = 3.4;
      tree.add(trunk, crown); tree.position.set(tx, 0, tz); decorativeGroup.add(tree); colliders.push({ x: tx, z: tz, r: 1.4 });
    }
    applyGraphicsSettings();
  }

  function rebuildAvatarPets(avatarGroup, equippedList) {
    for (const pm of avatarGroup.userData.petMeshes) avatarGroup.remove(pm);
    avatarGroup.userData.petMeshes = [];
    equippedList.forEach((ep, idx) => {
      const def = findPetDef(ep.pet_id); if (!def) return;
      const pm = createPetMesh(def, ep.variant); pm.scale.setScalar(0.75);
      const a = (idx / Math.max(1, equippedList.length)) * Math.PI + Math.PI * 0.65;
      pm.userData.offset = { x: Math.cos(a) * 2.1, z: Math.sin(a) * 2.1 };
      avatarGroup.add(pm); avatarGroup.userData.petMeshes.push(pm);
    });
  }

  function playPetCutscene(petDef, variant, oddsDenominator, isReplay, localPlayer) {
    state.cutsceneActive = true; cutsceneStage.clear();
    const rInfo = state.catalogue.rarities[petDef.rarity] || { color: '#fff', cutsceneTier: 1 };
    playRarityFanfare(rInfo.cutsceneTier);
    const mesh = createPetMesh(petDef, variant); mesh.scale.setScalar(1.8 + rInfo.cutsceneTier * 0.15); cutsceneStage.add(mesh);
    const spot = new THREE.PointLight(rInfo.color, 8, 20); spot.position.set(0, 4, 3); cutsceneStage.add(spot);
    cutsceneStage.position.set(localPlayer.x, localPlayer.y + 1.5, localPlayer.z - 4);
    el('cutscene-rarity').textContent = petDef.rarity.toUpperCase(); el('cutscene-rarity').style.color = rInfo.color;
    el('cutscene-pet-name').textContent = petDef.name;
    el('cutscene-variant').textContent = `${variant} Variant`;
    el('cutscene-odds').textContent = `Odds: 1 in ${Number(oddsDenominator).toLocaleString()}`;
    el('cutscene-replay-badge').classList.toggle('hidden', !isReplay);
    el('cutscene-overlay').classList.remove('hidden');
  }

  return { THREE, renderer, scene, camera, worldGroup, cutsceneStage, colliders, portals, applyGraphicsSettings, createAvatar, buildWorldScene, rebuildAvatarPets, playTone, playPetCutscene };
}
