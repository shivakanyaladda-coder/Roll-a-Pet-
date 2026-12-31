export function makePetFactory(THREE) {
  function createNameTag(text, bg = 'rgba(13, 19, 33, 0.82)', border = '#48dbfb') {
    const c = document.createElement('canvas'); c.width = 320; c.height = 72;
    const ctx = c.getContext('2d');
    ctx.fillStyle = bg; ctx.strokeStyle = border; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.roundRect(6, 8, 308, 56, 18); ctx.fill(); ctx.stroke();
    ctx.font = 'bold 26px sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#ffffff';
    ctx.fillText(text, 160, 45);
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true }));
    sp.scale.set(3.2, 0.72, 1); sp.position.y = 2.85;
    return sp;
  }

  function createPetMesh(petDef, variant = 'Normal') {
    const g = new THREE.Group();
    const isGold = variant === 'Golden', isShiny = variant === 'Shiny';
    const baseC = isGold ? 0xffd32a : new THREE.Color(petDef?.primary || '#78e08f').getHex();
    const accC = isGold ? 0xff9f1a : new THREE.Color(petDef?.accent || '#38ada9').getHex();

    const matMain = new THREE.MeshStandardMaterial({
      color: baseC, roughness: isGold || isShiny ? 0.1 : 0.22,
      metalness: isGold ? 0.88 : isShiny ? 0.5 : 0.12,
      emissive: isShiny ? new THREE.Color(0x5f27cd) : new THREE.Color(0x000000), emissiveIntensity: 0.45
    });
    const matAcc = new THREE.MeshStandardMaterial({ color: accC, roughness: 0.22, metalness: isGold ? 0.75 : 0.15 });
    const matWhite = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.1 });
    const matDark = new THREE.MeshStandardMaterial({ color: 0x111622, roughness: 0.08 });
    const matBlush = new THREE.MeshStandardMaterial({ color: 0xff7eb3, roughness: 0.5 });

    // Rounded glossy cube-sphere body + chubby belly
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.56, 20, 18), matMain);
    body.scale.set(1.06, 0.96, 1.12); body.position.y = 0.56; body.castShadow = true; g.add(body);
    const belly = new THREE.Mesh(new THREE.SphereGeometry(0.4, 16, 14), matAcc);
    belly.position.set(0, 0.48, 0.24); belly.scale.set(0.9, 0.8, 0.7); g.add(belly);

    // Cute glossy eyes + white shine sparkles + blush cheeks + snout
    [-1, 1].forEach((side) => {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.1, 12, 12), matDark);
      eye.position.set(side * 0.21, 0.68, 0.51); g.add(eye);
      const shine = new THREE.Mesh(new THREE.SphereGeometry(0.036, 8, 8), matWhite);
      shine.position.set(side * 0.23, 0.72, 0.59); g.add(shine);
      const blush = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 8), matBlush);
      blush.scale.set(1.2, 0.6, 0.4); blush.position.set(side * 0.34, 0.54, 0.48); g.add(blush);
      const paw = new THREE.Mesh(new THREE.SphereGeometry(0.13, 10, 10), matAcc);
      paw.position.set(side * 0.26, 0.13, 0.25); g.add(paw);
    });
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.065, 10, 10), matDark);
    nose.position.set(0, 0.58, 0.59); g.add(nose);

    const sh = petDef?.shape || 'pup';
    if (['bunny', 'fox', 'pup', 'cub'].includes(sh)) {
      const h = sh === 'bunny' ? 0.52 : 0.28;
      [-1, 1].forEach((s) => {
        const ear = new THREE.Mesh(new THREE.ConeGeometry(0.15, h, 12), matAcc);
        ear.position.set(s * 0.28, 1.04, 0.05); ear.rotation.z = -s * 0.22; g.add(ear);
      });
      const tail = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 10), matAcc);
      tail.position.set(0, 0.48, -0.58); g.add(tail);
    }
    if (['drake', 'griffin', 'seraph', 'owl'].includes(sh)) {
      [-1, 1].forEach((s) => {
        const wing = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.09, 0.36), matAcc);
        wing.position.set(s * 0.66, 0.66, -0.05); wing.rotation.z = s * 0.35; g.add(wing);
      });
    }
    if (['sovereign', 'sphinx', 'stag'].includes(sh) || ['Huge', 'Colossal', 'Titanic'].includes(petDef?.rarity)) {
      const halo = new THREE.Mesh(
        new THREE.TorusGeometry(0.75, 0.055, 10, 28),
        new THREE.MeshStandardMaterial({ color: 0xffeaa7, emissive: 0xff9f43, emissiveIntensity: 0.7 })
      );
      halo.rotation.x = Math.PI / 2; halo.position.y = 0.62; g.add(halo);
    }
    g.userData = { isRainbow: variant === 'Rainbow', matMain };
    return g;
  }

  function createAvatar(username, isLocal = false) {
    const root = new THREE.Group();
    const shirt = new THREE.MeshStandardMaterial({ color: isLocal ? 0x00d2d3 : 0xff6b81, roughness: 0.32 });
    const pants = new THREE.MeshStandardMaterial({ color: 0x222f3e, roughness: 0.5 });
    const skin = new THREE.MeshStandardMaterial({ color: 0xffd8be, roughness: 0.45 });
    const capMat = new THREE.MeshStandardMaterial({ color: isLocal ? 0xff9f43 : 0x5f27cd, roughness: 0.3 });

    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.96, 0.5), shirt); torso.position.y = 1.12; torso.castShadow = true;
    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.68, 0.24), capMat); pack.position.set(0, 1.12, -0.34);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.42, 18, 16), skin); head.position.y = 2.02; head.castShadow = true;
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.44, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), capMat); cap.position.y = 2.06;
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.08, 0.34), capMat); visor.position.set(0, 2.06, 0.32);

    const lg = new THREE.BoxGeometry(0.32, 0.6, 0.34), ag = new THREE.BoxGeometry(0.24, 0.72, 0.24);
    const legL = new THREE.Mesh(lg, pants); legL.position.set(-0.22, 0.3, 0);
    const legR = new THREE.Mesh(lg, pants); legR.position.set(0.22, 0.3, 0);
    const armL = new THREE.Mesh(ag, shirt); armL.position.set(-0.58, 1.12, 0);
    const armR = new THREE.Mesh(ag, shirt); armR.position.set(0.58, 1.12, 0);

    root.add(torso, pack, head, cap, visor, legL, legR, armL, armR, createNameTag(username));
    root.userData = { legL, legR, armL, armR, petMeshes: [] };
    return root;
  }

  return { createNameTag, createPetMesh, createAvatar };
}
