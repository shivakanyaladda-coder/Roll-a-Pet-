export function makeMapBuilder(THREE, createNameTag) {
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

  function makeSkyDome(topColor, bottomColor) {
    const c = document.createElement('canvas'); c.width = 2; c.height = 128;
    const ctx = c.getContext('2d'), g = ctx.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0, topColor); g.addColorStop(1, bottomColor);
    ctx.fillStyle = g; ctx.fillRect(0, 0, 2, 128);
    return new THREE.Mesh(
      new THREE.SphereGeometry(220, 24, 16),
      new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), side: THREE.BackSide })
    );
  }

  function addPad(worldGroup, pads, x, z, color, label, modal, propFn) {
    const base = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.7, 0.22, 24), new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.35, roughness: 0.25 }));
    base.position.set(x, 0.11, z); base.receiveShadow = true;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(2.45, 0.11, 10, 32), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: color, emissiveIntensity: 0.8 }));
    ring.rotation.x = Math.PI / 2; ring.position.set(x, 0.24, z);
    const tag = createNameTag(label, 'rgba(13,19,33,0.88)', `#${new THREE.Color(color).getHexString()}`);
    tag.position.set(x, 3.6, z);
    worldGroup.add(base, ring, tag);
    if (propFn) propFn(x, z);
    pads.push({ x, z, r: 2.35, modal, label });
  }

  function buildWorldScene(worldId, { scene, worldGroup, decorativeGroup, colliders, portals, pads, state, applyGraphicsSettings }) {
    while (worldGroup.children.length > 0) worldGroup.remove(worldGroup.children[0]);
    decorativeGroup.clear(); worldGroup.add(decorativeGroup);
    colliders.length = 0; portals.length = 0; pads.length = 0;

    const wDef = state.catalogue?.worlds.find(w => w.id === worldId) || { sky: '#56ccf2', ground: '#4cd137', accent: '#fbc531' };
    scene.background = new THREE.Color(wDef.sky);
    scene.fog = new THREE.Fog(wDef.sky, 55, state.settings.potatoMode ? 105 : 220);
    decorativeGroup.add(makeSkyDome(wDef.sky, '#ffffff'));

    const ground = new THREE.Mesh(new THREE.CircleGeometry(82, 48), new THREE.MeshStandardMaterial({ map: makeStudTexture(wDef.ground, 36, 36), roughness: 0.72 }));
    ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; worldGroup.add(ground);

    const pMat1 = new THREE.MeshStandardMaterial({ map: makeStudTexture('#ecf0f1', 4, 34), roughness: 0.55 });
    const pMat2 = new THREE.MeshStandardMaterial({ map: makeStudTexture('#ecf0f1', 34, 4), roughness: 0.55 });
    worldGroup.add(new THREE.Mesh(new THREE.BoxGeometry(8, 0.1, 76), pMat1), new THREE.Mesh(new THREE.BoxGeometry(76, 0.1, 8), pMat2));

    // Elevated Central Marble & Gold Rolling Stage
    const stage1 = new THREE.Mesh(new THREE.CylinderGeometry(6.4, 7.0, 0.5, 32), new THREE.MeshStandardMaterial({ color: 0xf5f6fa, roughness: 0.3 })); stage1.position.y = 0.25; stage1.receiveShadow = true;
    const stage2 = new THREE.Mesh(new THREE.CylinderGeometry(4.8, 5.2, 0.5, 32), new THREE.MeshStandardMaterial({ color: wDef.accent, roughness: 0.22, metalness: 0.35 })); stage2.position.y = 0.7;
    const glowRing = new THREE.Mesh(new THREE.TorusGeometry(5.1, 0.14, 12, 36), new THREE.MeshStandardMaterial({ color: 0x48dbfb, emissive: 0x48dbfb, emissiveIntensity: 0.9 })); glowRing.rotation.x = Math.PI / 2; glowRing.position.y = 0.96;
    const giantDice = new THREE.Mesh(new THREE.BoxGeometry(2.3, 2.3, 2.3), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.15 })); giantDice.position.y = 3.2; giantDice.castShadow = true; giantDice.userData.spin = true;
    const diceRim = new THREE.Mesh(new THREE.TorusGeometry(2.2, 0.08, 10, 32), new THREE.MeshStandardMaterial({ color: 0xff6b6b, emissive: 0xff4757, emissiveIntensity: 0.7 })); diceRim.position.y = 3.2; diceRim.userData.spin = true;
    worldGroup.add(stage1, stage2, glowRing, giantDice, diceRim);

    // 4 Corner Pillars around Rolling Stage
    [[-4.2, -4.2], [4.2, -4.2], [-4.2, 4.2], [4.2, 4.2]].forEach(([px, pz]) => {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.42, 4.2, 12), new THREE.MeshStandardMaterial({ color: 0xdfe6e9 })); col.position.set(px, 2.1, pz); col.castShadow = true;
      const orb = new THREE.Mesh(new THREE.SphereGeometry(0.45, 12, 12), new THREE.MeshStandardMaterial({ color: 0xffeaa7, emissive: 0xfeca57, emissiveIntensity: 0.9 })); orb.position.set(px, 4.4, pz);
      worldGroup.add(col, orb); colliders.push({ x: px, z: pz, r: 0.6 });
    });

    // Walk-On Interactive 3D Pads (Replaces Screen Clutter!)
    addPad(worldGroup, pads, -13, -13, 0xfeca57, 'Exclusive Egg', 'exclusive', (x, z) => {
      const egg = new THREE.Mesh(new THREE.SphereGeometry(1.15, 20, 18), new THREE.MeshStandardMaterial({ color: 0xffd32a, metalness: 0.7, roughness: 0.15, emissive: 0xff9f43, emissiveIntensity: 0.3 }));
      egg.scale.set(0.85, 1.25, 0.85); egg.position.set(x, 1.9, z); egg.userData.spin = true; worldGroup.add(egg);
    });
    addPad(worldGroup, pads, -15, 7, 0x1dd1a1, 'Upgrades Shop', 'upgrades', (x, z) => {
      const roof = new THREE.Mesh(new THREE.ConeGeometry(2.1, 1.2, 4), new THREE.MeshStandardMaterial({ color: 0x10ac84 })); roof.position.set(x, 2.5, z); roof.rotation.y = Math.PI / 4; worldGroup.add(roof);
    });
    addPad(worldGroup, pads, 15, 7, 0x54a0ff, 'Quests', 'quests', (x, z) => {
      const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.85), new THREE.MeshStandardMaterial({ color: 0x48dbfb, emissive: 0x0abde3, emissiveIntensity: 0.6 })); star.position.set(x, 2.0, z); star.userData.spin = true; worldGroup.add(star);
    });
    addPad(worldGroup, pads, 13, -13, 0xff4d6d, 'Booths (RAP)', 'booths', (x, z) => {
      const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.9), new THREE.MeshStandardMaterial({ color: 0xff4d6d, emissive: 0xc9184a, emissiveIntensity: 0.5, metalness: 0.3, roughness: 0.1 })); gem.position.set(x, 2.0, z); gem.userData.spin = true; worldGroup.add(gem);
    });
    addPad(worldGroup, pads, -13, 18, 0x9b59b6, 'Minigames', 'minigames', (x, z) => {
      const cab = new THREE.Mesh(new THREE.BoxGeometry(1.3, 2.0, 1.0), new THREE.MeshStandardMaterial({ color: 0x5f27cd })); cab.position.set(x, 1.2, z); worldGroup.add(cab);
    });
    addPad(worldGroup, pads, 13, 18, 0xf39c12, 'Ranks', 'leaderboards', (x, z) => {
      const pod = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.1, 1.1), new THREE.MeshStandardMaterial({ color: 0xf9ca24, metalness: 0.5 })); pod.position.set(x, 0.7, z); worldGroup.add(pod);
    });
    addPad(worldGroup, pads, 0, 21, 0x00d2d3, 'Trade Players', 'players');
    addPad(worldGroup, pads, -22, -3, 0x70a1ff, 'Worlds Menu', 'worlds');
    if (state.user?.isAdminListed) {
      addPad(worldGroup, pads, 22, -3, 0xff3838, 'Admin Access Pad', 'admin', (x, z) => {
        const crown = new THREE.Mesh(new THREE.TorusGeometry(0.8, 0.15, 10, 20), new THREE.MeshStandardMaterial({ color: 0xffd32a, emissive: 0xff3838, emissiveIntensity: 0.6 })); crown.position.set(x, 2.0, z); crown.userData.spin = true; worldGroup.add(crown);
      });
    }

    // Direct Walk-Through Portal Arch
    const targetP = worldId === 'trading_plaza' ? { id: 'starter_plaza', label: 'Starter Plaza Portal', col: 0x1dd1a1 } : { id: 'trading_plaza', label: 'Trading Plaza Portal', col: 0x9b59b6 };
    const arch = new THREE.Mesh(new THREE.TorusGeometry(3.1, 0.38, 14, 36), new THREE.MeshStandardMaterial({ color: targetP.col, emissive: targetP.col, emissiveIntensity: 0.7 }));
    arch.position.set(0, 3.2, -26); arch.add(createNameTag(targetP.label)); worldGroup.add(arch);
    portals.push({ x: 0, z: -26, r: 3.1, targetWorldId: targetP.id });

    // Fountain, Clouds, Lush Multi-Tiered Trees & Surrounding Hills (Hidden in Potato Mode)
    const fBase = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.6, 0.7, 24), new THREE.MeshStandardMaterial({ color: 0xdfe6e9 })); fBase.position.set(0, 0.35, -13);
    const fWater = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 2.8, 0.75, 24), new THREE.MeshStandardMaterial({ color: 0x48dbfb, roughness: 0.1, metalness: 0.2 })); fWater.position.set(0, 0.38, -13);
    decorativeGroup.add(fBase, fWater); colliders.push({ x: 0, z: -13, r: 3.4 });

    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2, rad = 33 + (i % 3) * 10, tx = Math.cos(a) * rad, tz = Math.sin(a) * rad;
      const tree = new THREE.Group();
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.65, 2.8, 8), new THREE.MeshStandardMaterial({ color: 0x78552b })); trunk.position.y = 1.4;
      const c1 = new THREE.Mesh(new THREE.ConeGeometry(2.3, 2.6, 9), new THREE.MeshStandardMaterial({ color: 0x20bf6b })); c1.position.y = 3.5;
      const c2 = new THREE.Mesh(new THREE.ConeGeometry(1.7, 2.2, 9), new THREE.MeshStandardMaterial({ color: 0x26de81 })); c2.position.y = 4.9;
      tree.add(trunk, c1, c2); tree.position.set(tx, 0, tz); decorativeGroup.add(tree); colliders.push({ x: tx, z: tz, r: 1.3 });
    }
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      const hill = new THREE.Mesh(new THREE.ConeGeometry(16, 18 + (i % 3) * 7, 7), new THREE.MeshStandardMaterial({ color: wDef.ground, roughness: 0.9 }));
      hill.position.set(Math.cos(a) * 82, 6, Math.sin(a) * 82); decorativeGroup.add(hill);
      const cloud = new THREE.Mesh(new THREE.SphereGeometry(4.5, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 }));
      cloud.scale.set(2.2, 0.7, 1.3); cloud.position.set(Math.cos(a) * 48, 28 + (i % 3) * 4, Math.sin(a) * 48); decorativeGroup.add(cloud);
    }
    applyGraphicsSettings();
  }
  return { buildWorldScene };
}
