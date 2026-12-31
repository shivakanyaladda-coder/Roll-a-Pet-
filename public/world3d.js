import * as THREE from 'https://unpkg.com/three@0.169.0/build/three.module.js';
import { makePetFactory } from '/pets3d.js';
import { makeMapBuilder } from '/maps3d.js';

export function createEngine(state, el, findPetDef) {
  const canvas = el('game-canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.2, 340);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x3b4c70, 1.15));
  const dirLight = new THREE.DirectionalLight(0xfff5e4, 1.35);
  dirLight.position.set(28, 50, 28);
  scene.add(dirLight);

  const worldGroup = new THREE.Group(); scene.add(worldGroup);
  const decorativeGroup = new THREE.Group(); worldGroup.add(decorativeGroup);
  const cutsceneStage = new THREE.Group(); scene.add(cutsceneStage);
  const colliders = [], portals = [], pads = [];

  const { createNameTag, createPetMesh, createAvatar } = makePetFactory(THREE);
  const { buildWorldScene: buildMap } = makeMapBuilder(THREE, createNameTag);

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
    const base = [261, 329, 392, 523, 659, 784, 987, 1174, 1318, 1567, 1760];
    for (let i = 0; i < Math.min(tier + 1, base.length); i++) setTimeout(() => playTone(base[i], 0.28, tier >= 5 ? 'triangle' : 'sine', 0.18), i * 80);
  }

  function applyGraphicsSettings() {
    const potato = state.settings.potatoMode, q = potato ? 'low' : state.settings.graphics;
    renderer.setPixelRatio(potato ? 1 : q === 'ultra' ? Math.min(window.devicePixelRatio, 2) : 1.3);
    renderer.shadowMap.enabled = !potato && (q === 'high' || q === 'ultra');
    dirLight.castShadow = renderer.shadowMap.enabled;
    decorativeGroup.visible = !potato;
    camera.far = potato ? 115 : 340; camera.updateProjectionMatrix();
  }

  function buildWorldScene(worldId) {
    buildMap(worldId, { scene, worldGroup, decorativeGroup, colliders, portals, pads, state, applyGraphicsSettings });
  }

  function rebuildAvatarPets(avatarGroup, equippedList) {
    for (const pm of avatarGroup.userData.petMeshes) avatarGroup.remove(pm);
    avatarGroup.userData.petMeshes = [];
    equippedList.forEach((ep, idx) => {
      const def = findPetDef(ep.pet_id); if (!def) return;
      const scale = state.catalogue?.rarities[ep.rarity]?.scale || 0.8;
      const pm = createPetMesh(def, ep.variant); pm.scale.setScalar(scale);
      const a = (idx / Math.max(1, equippedList.length)) * Math.PI + Math.PI * 0.65;
      const rad = 2.0 + scale * 1.1;
      pm.userData.offset = { x: Math.cos(a) * rad, z: Math.sin(a) * rad };
      avatarGroup.add(pm); avatarGroup.userData.petMeshes.push(pm);
    });
  }

  function playPetCutscene(petDef, variant, oddsDenominator, isReplay, localPlayer) {
    state.cutsceneActive = true; cutsceneStage.clear();
    const rInfo = state.catalogue.rarities[petDef.rarity] || { color: '#fff', cutsceneTier: 1, scale: 1 };
    playRarityFanfare(rInfo.cutsceneTier);
    const mesh = createPetMesh(petDef, variant);
    mesh.scale.setScalar(Math.min(3.5, 1.4 + (rInfo.scale || 1) * 0.45));
    cutsceneStage.add(mesh);
    const spot = new THREE.PointLight(rInfo.color, 10, 24); spot.position.set(0, 4, 3); cutsceneStage.add(spot);
    cutsceneStage.position.set(localPlayer.x, localPlayer.y + 1.4, localPlayer.z - 4.2);
    el('cutscene-rarity').textContent = petDef.rarity.toUpperCase(); el('cutscene-rarity').style.color = rInfo.color;
    el('cutscene-pet-name').textContent = petDef.name;
    el('cutscene-variant').textContent = `${variant} Variant`;
    el('cutscene-odds').textContent = `Odds: 1 in ${Number(oddsDenominator).toLocaleString()}`;
    el('cutscene-replay-badge').classList.toggle('hidden', !isReplay);
    el('cutscene-overlay').classList.remove('hidden');
  }

  return { THREE, renderer, scene, camera, worldGroup, cutsceneStage, colliders, portals, pads, applyGraphicsSettings, createAvatar, buildWorldScene, rebuildAvatarPets, playTone, playPetCutscene };
}
