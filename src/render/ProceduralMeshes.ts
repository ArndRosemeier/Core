import * as THREE from 'three';
import { resolveAssetUrl } from '../assetsResolver.ts';
import { ARK_MODULES } from '../game/data/modules.ts';
import type { Ark, MineDoctrine, PlacedModule, ShipClassId } from '../game/types.ts';

const textureLoader = new THREE.TextureLoader();
let cachedNebulaTex: THREE.Texture | null = null;

export function getNebulaTexture(): THREE.Texture {
  if (!cachedNebulaTex) {
    cachedNebulaTex = textureLoader.load(resolveAssetUrl('./assets/img/nebula_backdrop.jpg'));
    cachedNebulaTex.colorSpace = THREE.SRGBColorSpace;
  }
  return cachedNebulaTex;
}

export function buildSpaceEnvironment(scene: THREE.Scene, starCount = 1800): THREE.Group {
  const envGroup = new THREE.Group();

  // Deep-space nebula dome
  const domeGeo = new THREE.SphereGeometry(260, 40, 24);
  const domeMat = new THREE.MeshBasicMaterial({
    map: getNebulaTexture(),
    side: THREE.BackSide,
    color: new THREE.Color(0x9fb0c2),
    depthWrite: false,
  });
  const dome = new THREE.Mesh(domeGeo, domeMat);
  envGroup.add(dome);

  // Crisp multi-tint procedural starfield
  const positions = new Float32Array(starCount * 3);
  const colors = new Float32Array(starCount * 3);
  const palette = [
    new THREE.Color('#eef4ff'),
    new THREE.Color('#ffe2ad'),
    new THREE.Color('#9ddce6'),
    new THREE.Color('#d8b996'),
  ];
  for (let i = 0; i < starCount; i++) {
    const r = 95 + Math.random() * 145;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = r * Math.cos(phi);
    positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

    const c = palette[i % palette.length];
    const bright = 0.55 + Math.random() * 0.45;
    colors[i * 3] = c.r * bright;
    colors[i * 3 + 1] = c.g * bright;
    colors[i * 3 + 2] = c.b * bright;
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  starGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const starMat = new THREE.PointsMaterial({
    size: 0.72,
    vertexColors: true,
    transparent: true,
    opacity: 0.85,
    sizeAttenuation: true,
    depthWrite: false,
  });
  const stars = new THREE.Points(starGeo, starMat);
  envGroup.add(stars);

  // Three-point dramatic space lighting (Solar Amber key + Ice Cyan rim + soft ambient)
  const hemi = new THREE.HemisphereLight(0x88b4cc, 0x151c28, 0.75);
  scene.add(hemi);

  const keyLight = new THREE.DirectionalLight(0xffdfb0, 2.2);
  keyLight.position.set(36, 48, 28);
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0x52c4d6, 1.35);
  rimLight.position.set(-42, 18, -34);
  scene.add(rimLight);

  const underLight = new THREE.DirectionalLight(0x2d4159, 0.55);
  underLight.position.set(0, -30, 12);
  scene.add(underLight);

  scene.add(envGroup);
  return envGroup;
}

export function buildModuleMesh(mod: PlacedModule, factionColor: string, cellSize = 1.05): THREE.Group {
  const def = ARK_MODULES[mod.defId];
  const group = new THREE.Group();
  group.userData = { moduleUid: mod.uid, defId: mod.defId, gridX: mod.x, gridY: mod.y };

  const baseColor = new THREE.Color(def?.color ?? factionColor);
  const hullMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#273242').lerp(baseColor, 0.28),
    metalness: 0.74,
    roughness: 0.34,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: baseColor,
    emissive: baseColor,
    emissiveIntensity: mod.damaged ? 0.25 : 0.95,
    metalness: 0.4,
    roughness: 0.25,
  });
  const darkMetal = new THREE.MeshStandardMaterial({
    color: 0x18202c,
    metalness: 0.82,
    roughness: 0.4,
  });

  // Structural deck plinth shared by every hull tile
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(cellSize * 0.94, 0.24, cellSize * 0.94), darkMetal);
  plinth.position.y = 0;
  group.add(plinth);

  const shape = def?.shape3D ?? 'armor';

  if (shape === 'core') {
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.42, 1.2, 8), hullMat);
    tower.position.y = 0.65;
    group.add(tower);
    const orb = new THREE.Mesh(new THREE.OctahedronGeometry(0.28, 1), accentMat);
    orb.position.y = 1.45;
    orb.name = 'coreOrb';
    group.add(orb);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.045, 8, 24), accentMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 1.1;
    ring.name = 'coreRing';
    group.add(ring);
  } else if (shape === 'genesis') {
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.46, 0.8, 6), hullMat);
    base.position.y = 0.45;
    group.add(base);
    const spire = new THREE.Mesh(new THREE.ConeGeometry(0.24, 1.55, 6), accentMat);
    spire.position.y = 1.55;
    group.add(spire);
    const ring1 = new THREE.Mesh(new THREE.TorusGeometry(0.54, 0.04, 8, 28), accentMat);
    ring1.position.y = 1.25;
    ring1.rotation.x = Math.PI / 3;
    ring1.name = 'genesisRing';
    group.add(ring1);
  } else if (shape === 'reactor') {
    for (const dx of [-0.2, 0.2]) {
      const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.86, 10), hullMat);
      cyl.position.set(dx, 0.5, 0);
      group.add(cyl);
      const glow = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.92, 10), accentMat);
      glow.position.set(dx, 0.52, 0);
      group.add(glow);
    }
  } else if (shape === 'foundry') {
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.62, 0.84), hullMat);
    body.position.y = 0.4;
    group.add(body);
    const vent = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.14, 0.34), accentMat);
    vent.position.set(0, 0.74, 0);
    group.add(vent);
  } else if (shape === 'habitat') {
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.44, 0.36, 14), hullMat);
    ring.position.y = 0.3;
    group.add(ring);
    const windowBand = new THREE.Mesh(new THREE.CylinderGeometry(0.435, 0.435, 0.08, 14), accentMat);
    windowBand.position.y = 0.32;
    group.add(windowBand);
    const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 0.28, 12), hullMat);
    upper.position.y = 0.6;
    group.add(upper);
  } else if (shape === 'hydroponics') {
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(0.4, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2),
      new THREE.MeshStandardMaterial({
        color: 0x42c48c,
        emissive: 0x26825b,
        emissiveIntensity: 0.7,
        roughness: 0.18,
        metalness: 0.2,
        transparent: true,
        opacity: 0.85,
      })
    );
    dome.position.y = 0.12;
    group.add(dome);
  } else if (shape === 'lab') {
    const ped = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.4, 0.7), hullMat);
    ped.position.y = 0.3;
    group.add(ped);
    const prism = new THREE.Mesh(new THREE.OctahedronGeometry(0.26, 0), accentMat);
    prism.position.y = 0.82;
    group.add(prism);
  } else if (shape === 'armor') {
    const slab = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.44, 0.92), hullMat);
    slab.position.y = 0.32;
    group.add(slab);
    const ridge = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.12, 0.24), darkMetal);
    ridge.position.y = 0.58;
    group.add(ridge);
  } else if (shape === 'mine_silo') {
    const rack = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.46, 0.82), hullMat);
    rack.position.y = 0.34;
    group.add(rack);
    for (const [dx, dz] of [
      [-0.2, -0.2],
      [0.2, -0.2],
      [-0.2, 0.2],
      [0.2, 0.2],
    ]) {
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.24, 8), accentMat);
      cap.position.set(dx, 0.64, dz);
      group.add(cap);
    }
  } else if (shape === 'hangar') {
    const leftWall = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.54, 0.88), hullMat);
    leftWall.position.set(-0.34, 0.38, 0);
    group.add(leftWall);
    const rightWall = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.54, 0.88), hullMat);
    rightWall.position.set(0.34, 0.38, 0);
    group.add(rightWall);
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.04, 0.84), accentMat);
    strip.position.set(0, 0.15, 0);
    group.add(strip);
  } else if (shape === 'thruster') {
    const block = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.48, 0.62), hullMat);
    block.position.set(0, 0.34, -0.1);
    group.add(block);
    for (const dx of [-0.2, 0.2]) {
      const bell = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.35, 10), darkMetal);
      bell.rotation.x = Math.PI / 2;
      bell.position.set(dx, 0.34, 0.35);
      group.add(bell);
      const flame = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.45, 8), accentMat);
      flame.rotation.x = Math.PI / 2;
      flame.position.set(dx, 0.34, 0.68);
      group.add(flame);
    }
  } else if (shape === 'sensor') {
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.14, 1.35, 8), hullMat);
    mast.position.y = 0.78;
    group.add(mast);
    const dish = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.035, 8, 18), accentMat);
    dish.position.y = 1.15;
    group.add(dish);
  } else if (shape === 'shield') {
    const pylon = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 0.95, 6), hullMat);
    pylon.position.y = 0.56;
    group.add(pylon);
    const crown = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.04, 8, 18), accentMat);
    crown.rotation.x = Math.PI / 2;
    crown.position.y = 1.05;
    group.add(crown);
  } else if (shape === 'turret') {
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 0.38, 8), hullMat);
    base.position.y = 0.3;
    group.add(base);
    for (const dx of [-0.09, 0.09]) {
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.62, 6), accentMat);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(dx, 0.48, -0.25);
      group.add(barrel);
    }
  } else if (shape === 'conduit') {
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 0.38, 8), accentMat);
    hub.position.y = 0.3;
    group.add(hub);
    const bar1 = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.1, 0.14), accentMat);
    bar1.position.y = 0.24;
    group.add(bar1);
    const bar2 = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.1, 0.92), accentMat);
    bar2.position.y = 0.24;
    group.add(bar2);
  }

  return group;
}

export function buildArk3DMesh(ark: Ark, factionColor: string, cellSize = 1.05): THREE.Group {
  const root = new THREE.Group();
  const half = (ark.gridSize - 1) / 2;

  for (const mod of ark.modules) {
    const m = buildModuleMesh(mod, factionColor, cellSize);
    m.position.set((mod.x - half) * cellSize, 0, (mod.y - half) * cellSize);
    root.add(m);
  }

  // Subtle under-keel structural frame so the Ark feels like one unified colossal megaship
  const keelMat = new THREE.MeshStandardMaterial({
    color: 0x111722,
    metalness: 0.85,
    roughness: 0.42,
  });
  const span = Math.max(2.5, ark.gridSize * cellSize * 0.56);
  const keel = new THREE.Mesh(new THREE.BoxGeometry(span * 0.55, 0.28, span * 0.82), keelMat);
  keel.position.y = -0.26;
  root.add(keel);

  return root;
}

export function buildMineSwarmGroup(count: number, doctrine: MineDoctrine, orbitRadius = 4.6): THREE.Group {
  const group = new THREE.Group();
  const colorMap: Record<MineDoctrine, number> = {
    hunter: 0xe8644a,
    emp: 0x4fd1d9,
    flak: 0xf2b749,
    mimic: 0x9aaec4,
  };
  const col = colorMap[doctrine];
  const shellMat = new THREE.MeshStandardMaterial({ color: 0x1f2836, metalness: 0.85, roughness: 0.32 });
  const coreMat = new THREE.MeshStandardMaterial({
    color: col,
    emissive: col,
    emissiveIntensity: 1.4,
    roughness: 0.2,
  });

  const actual = Math.max(4, Math.min(20, count));
  for (let i = 0; i < actual; i++) {
    const mine = new THREE.Group();
    const body = new THREE.Mesh(new THREE.OctahedronGeometry(0.18, 0), shellMat);
    mine.add(body);
    const glow = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 8), coreMat);
    mine.add(glow);

    const ang = (i / actual) * Math.PI * 2;
    const r = orbitRadius + (i % 3) * 0.45;
    const y = Math.sin(i * 1.9) * 0.65;
    mine.position.set(Math.cos(ang) * r, y, Math.sin(ang) * r);
    mine.userData = { angle: ang, radius: r, yBase: y, speed: 0.22 + (i % 4) * 0.06, phase: i * 0.7 };
    group.add(mine);
  }

  // Faint perimeter ring showing the intelligent minefield boundary
  const ringGeo = new THREE.RingGeometry(orbitRadius - 0.04, orbitRadius + 0.04, 64);
  const ringMat = new THREE.MeshBasicMaterial({
    color: col,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.28,
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = -0.15;
  group.add(ring);

  return group;
}

export function animateMineSwarm(group: THREE.Group, elapsed: number): void {
  for (const child of group.children) {
    const u = child.userData;
    if (typeof u.angle !== 'number') continue;
    const a = u.angle + elapsed * u.speed;
    child.position.x = Math.cos(a) * u.radius;
    child.position.z = Math.sin(a) * u.radius;
    child.position.y = u.yBase + Math.sin(elapsed * 2.1 + u.phase) * 0.18;
    child.rotation.y = elapsed * 1.4 + u.phase;
    child.rotation.x = elapsed * 0.9;
  }
}

export function buildShip3DMesh(classId: ShipClassId, factionColor: string): THREE.Group {
  const g = new THREE.Group();
  const accent = new THREE.Color(factionColor);
  const hullMat = new THREE.MeshStandardMaterial({
    color: classId === 'ghost' ? 0x161f2b : 0x2a3545,
    metalness: 0.8,
    roughness: 0.28,
    transparent: classId === 'ghost',
    opacity: classId === 'ghost' ? 0.76 : 1,
  });
  const glowMat = new THREE.MeshStandardMaterial({
    color: accent,
    emissive: accent,
    emissiveIntensity: 1.25,
    roughness: 0.2,
  });

  if (classId === 'interceptor') {
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.28, 1.15, 4), hullMat);
    nose.rotation.x = Math.PI / 2;
    g.add(nose);
    const wing = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.06, 0.32), hullMat);
    wing.position.z = -0.22;
    g.add(wing);
    const eng = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 8), glowMat);
    eng.position.z = -0.58;
    g.add(eng);
  } else if (classId === 'frigate') {
    const hull = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.24, 1.35), hullMat);
    g.add(hull);
    const prow = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.45, 4), hullMat);
    prow.rotation.x = Math.PI / 2;
    prow.position.z = 0.88;
    g.add(prow);
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.07, 0.45), glowMat);
    strip.position.y = 0.12;
    g.add(strip);
  } else if (classId === 'sweeper') {
    const hull = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.26, 1.15), hullMat);
    g.add(hull);
    const dish = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.055, 8, 20), glowMat);
    dish.position.set(0, 0.1, 0.65);
    g.add(dish);
  } else if (classId === 'siege') {
    // Long unmistakable twin-railgun siege cruiser
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.34, 1.5), hullMat);
    g.add(body);
    for (const dx of [-0.18, 0.18]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.14, 1.45), hullMat);
      rail.position.set(dx, 0.06, 0.95);
      g.add(rail);
    }
    const coreLine = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.08, 1.65), glowMat);
    coreLine.position.set(0, 0.12, 0.55);
    g.add(coreLine);
  } else if (classId === 'carrier') {
    const deck = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.28, 1.6), hullMat);
    g.add(deck);
    for (const dx of [-0.32, 0.32]) {
      const bay = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.06, 1.45), glowMat);
      bay.position.set(dx, 0.16, 0);
      g.add(bay);
    }
  } else if (classId === 'ghost') {
    // Sleek stealth arrowhead
    const body = new THREE.Mesh(new THREE.ConeGeometry(0.45, 1.2, 3), hullMat);
    body.rotation.x = Math.PI / 2;
    body.scale.set(1.2, 0.35, 1.0);
    g.add(body);
    const trim = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.025, 6, 16), glowMat);
    trim.rotation.x = Math.PI / 2;
    g.add(trim);
  }

  return g;
}
