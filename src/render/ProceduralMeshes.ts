import * as THREE from 'three';
import { resolveAssetUrl } from '../assetsResolver.ts';
import { ARK_MODULES } from '../game/data/modules.ts';
import type { Ark, MineDoctrine, PlacedModule, ShipClassId } from '../game/types.ts';

interface HullTexturePack {
  platingColor: THREE.Texture;
  platingBump: THREE.Texture;
  cityColor: THREE.Texture;
  cityBump: THREE.Texture;
  starSprite: THREE.CanvasTexture;
  glowSprite: THREE.CanvasTexture;
}

let cachedPack: HullTexturePack | null = null;
const loader = new THREE.TextureLoader();

function loadRepeatingTex(path: string, srgb: boolean, repeat = 1): THREE.Texture {
  const t = loader.load(resolveAssetUrl(path));
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function getHullTextures(): HullTexturePack {
  if (cachedPack) return cachedPack;

  // Real photorealistic PBR texture maps (gunmetal titanium plating + illuminated city greebles)
  const platingColor = loadRepeatingTex('./assets/img/tex_hull_plating.jpg', true, 1);
  const platingBump = loadRepeatingTex('./assets/img/tex_hull_plating.jpg', false, 1);
  const cityColor = loadRepeatingTex('./assets/img/tex_hull_city.jpg', true, 1);
  const cityBump = loadRepeatingTex('./assets/img/tex_hull_city.jpg', false, 1);

  // Crisp HiDPI radial star sprite
  const sCanvas = document.createElement('canvas');
  sCanvas.width = 64;
  sCanvas.height = 64;
  const sCtx = sCanvas.getContext('2d')!;
  const sg = sCtx.createRadialGradient(32, 32, 0, 32, 32, 30);
  sg.addColorStop(0, 'rgba(255,255,255,1)');
  sg.addColorStop(0.22, 'rgba(255,248,235,0.94)');
  sg.addColorStop(0.54, 'rgba(190,224,248,0.22)');
  sg.addColorStop(1, 'rgba(0,0,0,0)');
  sCtx.fillStyle = sg;
  sCtx.fillRect(0, 0, 64, 64);
  const starSprite = new THREE.CanvasTexture(sCanvas);

  // Soft volumetric glow sprite for coronas & nebula dust
  const gCanvas = document.createElement('canvas');
  gCanvas.width = 128;
  gCanvas.height = 128;
  const gCtx = gCanvas.getContext('2d')!;
  const gg = gCtx.createRadialGradient(64, 64, 0, 64, 64, 62);
  gg.addColorStop(0, 'rgba(255,255,255,0.95)');
  gg.addColorStop(0.28, 'rgba(255,228,170,0.46)');
  gg.addColorStop(0.65, 'rgba(110,185,220,0.1)');
  gg.addColorStop(1, 'rgba(0,0,0,0)');
  gCtx.fillStyle = gg;
  gCtx.fillRect(0, 0, 128, 128);
  const glowSprite = new THREE.CanvasTexture(gCanvas);

  cachedPack = { platingColor, platingBump, cityColor, cityBump, starSprite, glowSprite };
  return cachedPack;
}

/** Generates a real Image-Based Lighting (PMREM) cubemap so metallic titanium surfaces catch warm solar & cool nebula specular reflections instead of flat black. */
export function createSpaceEnvironmentMap(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x0b111b);

  // Warm solar reflection panel
  const sunPanel = new THREE.Mesh(
    new THREE.SphereGeometry(14, 16, 12),
    new THREE.MeshBasicMaterial({ color: 0xffd58f })
  );
  sunPanel.position.set(32, 26, 20);
  envScene.add(sunPanel);

  // Cool cyan nebula reflection band
  const cyanPanel = new THREE.Mesh(
    new THREE.SphereGeometry(18, 16, 12),
    new THREE.MeshBasicMaterial({ color: 0x3da8bd })
  );
  cyanPanel.position.set(-34, 10, -24);
  envScene.add(cyanPanel);

  // Subtle steel rim strip
  const rimBand = new THREE.Mesh(
    new THREE.BoxGeometry(60, 4, 8),
    new THREE.MeshBasicMaterial({ color: 0x8ea9c4 })
  );
  rimBand.position.set(0, 28, -32);
  envScene.add(rimBand);

  const warmBounce = new THREE.Mesh(
    new THREE.SphereGeometry(16, 12, 10),
    new THREE.MeshBasicMaterial({ color: 0x5c3c1e })
  );
  warmBounce.position.set(16, -24, -14);
  envScene.add(warmBounce);

  const rt = pmrem.fromScene(envScene, 0.035);
  pmrem.dispose();
  return rt.texture;
}

/** Custom GLSL animated solar photosphere material with boiling granulation + limb brightening */
export function createSolarStarMaterial(hexColor: string): THREE.ShaderMaterial {
  const base = new THREE.Color(hexColor);
  const hot = base.clone().lerp(new THREE.Color(0xffffff), 0.55);
  const deep = base.clone().multiplyScalar(0.38);

  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uBaseColor: { value: base },
      uHotColor: { value: hot },
      uDeepColor: { value: deep },
    },
    vertexShader: `
      varying vec3 vNormal;
      varying vec3 vPos;
      varying vec3 vViewDir;
      void main() {
        vPos = position;
        vNormal = normalize(normalMatrix * normal);
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uBaseColor;
      uniform vec3 uHotColor;
      uniform vec3 uDeepColor;
      varying vec3 vNormal;
      varying vec3 vPos;
      varying vec3 vViewDir;

      float hash(vec3 p) {
        p = fract(p * 0.3183099 + 0.1);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }

      float noise(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(hash(i + vec3(0,0,0)), hash(i + vec3(1,0,0)), f.x),
              mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x),
              mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y),
          f.z
        );
      }

      float fbm(vec3 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p = p * 2.05 + vec3(0.13, 0.27, 0.19);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 p = normalize(vPos) * 3.6 + vec3(uTime * 0.16, -uTime * 0.11, uTime * 0.09);
        float gran = fbm(p);
        float fresnel = pow(1.0 - max(0.0, dot(normalize(vNormal), normalize(vViewDir))), 2.2);
        vec3 col = mix(uDeepColor, uBaseColor, smoothstep(0.22, 0.65, gran));
        col = mix(col, uHotColor, smoothstep(0.62, 0.92, gran));
        col += uHotColor * fresnel * 0.95;
        gl_FragColor = vec4(col * 1.35, 1.0);
      }
    `,
  });
}

/** Custom GLSL Fresnel plasma shield material for Arks & Aegis barriers */
export function createFresnelShieldMaterial(hexColor = 0x4fd1d9): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uColor: { value: new THREE.Color(hexColor) },
      uTime: { value: 0 },
    },
    vertexShader: `
      varying vec3 vNormal;
      varying vec3 vViewDir;
      varying vec3 vLocal;
      void main() {
        vLocal = position;
        vNormal = normalize(normalMatrix * normal);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewDir = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uTime;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      varying vec3 vLocal;
      void main() {
        float fres = pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewDir))), 2.6);
        float scan = 0.78 + 0.22 * sin(vLocal.y * 18.0 - uTime * 3.2);
        float alpha = clamp(fres * 0.75 * scan, 0.04, 0.72);
        gl_FragColor = vec4(uColor * (1.2 + fres), alpha);
      }
    `,
  });
}

export function buildSpaceEnvironment(scene: THREE.Scene, starCount = 3200): THREE.Group {
  const envGroup = new THREE.Group();
  const tex = getHullTextures();

  scene.background = new THREE.Color(0x05080d);

  // Layer 1: High-density crisp multi-tint radial starfield
  const positions = new Float32Array(starCount * 3);
  const colors = new Float32Array(starCount * 3);
  const palette = [
    new THREE.Color('#f4f8ff'),
    new THREE.Color('#ffe5b4'),
    new THREE.Color('#9ce3ed'),
    new THREE.Color('#e0bf96'),
  ];
  for (let i = 0; i < starCount; i++) {
    const r = 115 + Math.random() * 175;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = r * Math.cos(phi);
    positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

    const c = palette[i % palette.length];
    const bright = 0.42 + Math.random() * 0.58;
    colors[i * 3] = c.r * bright;
    colors[i * 3 + 1] = c.g * bright;
    colors[i * 3 + 2] = c.b * bright;
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  starGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  envGroup.add(
    new THREE.Points(
      starGeo,
      new THREE.PointsMaterial({
        size: 1.45,
        map: tex.starSprite,
        vertexColors: true,
        transparent: true,
        opacity: 0.94,
        alphaTest: 0.02,
        sizeAttenuation: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    )
  );

  // Layer 2: Subtle volumetric amber & deep-teal cosmic dust sprites
  const dustConfigs = [
    { x: -75, y: 18, z: -98, s: 120, c: 0xc97b32, op: 0.085 },
    { x: 70, y: -10, z: -108, s: 135, c: 0x2b7e8f, op: 0.09 },
    { x: 16, y: 28, z: -125, s: 110, c: 0xde9e44, op: 0.065 },
    { x: -48, y: -22, z: 95, s: 125, c: 0x246778, op: 0.075 },
    { x: 88, y: 16, z: 72, s: 112, c: 0xbd7530, op: 0.07 },
  ];
  for (const d of dustConfigs) {
    const spr = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: tex.glowSprite,
        color: d.c,
        transparent: true,
        opacity: d.op,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    spr.position.set(d.x, d.y, d.z);
    spr.scale.set(d.s, d.s * 0.6, 1);
    envGroup.add(spr);
  }

  // Dramatic shadow-casting solar key light + cool cyan rim light + ambient fill
  const hemi = new THREE.HemisphereLight(0x88bcd6, 0x101722, 0.72);
  scene.add(hemi);

  const keyLight = new THREE.DirectionalLight(0xffe1b0, 2.8);
  keyLight.position.set(28, 42, 22);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.camera.near = 2;
  keyLight.shadow.camera.far = 120;
  const sCam = 22;
  keyLight.shadow.camera.left = -sCam;
  keyLight.shadow.camera.right = sCam;
  keyLight.shadow.camera.top = sCam;
  keyLight.shadow.camera.bottom = -sCam;
  keyLight.shadow.bias = -0.0005;
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0x4fc8dc, 1.65);
  rimLight.position.set(-38, 18, -30);
  scene.add(rimLight);

  const underLight = new THREE.DirectionalLight(0x2c4763, 0.6);
  underLight.position.set(0, -28, 14);
  scene.add(underLight);

  scene.add(envGroup);
  return envGroup;
}

function enableShadows(obj: THREE.Object3D): void {
  obj.traverse((c) => {
    if ((c as THREE.Mesh).isMesh) {
      c.castShadow = true;
      c.receiveShadow = true;
    }
  });
}

export function buildModuleMesh(mod: PlacedModule, factionColor: string, cellSize = 1.05): THREE.Group {
  const def = ARK_MODULES[mod.defId];
  const tex = getHullTextures();
  const group = new THREE.Group();
  group.userData = { moduleUid: mod.uid, defId: mod.defId, gridX: mod.x, gridY: mod.y };

  const baseColor = new THREE.Color(def?.color ?? factionColor);
  const shape = def?.shape3D ?? 'armor';
  const useCityTex = shape === 'habitat' || shape === 'core' || shape === 'foundry' || shape === 'hangar';

  const hullMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#c4ced9').lerp(baseColor, 0.14),
    map: useCityTex ? tex.cityColor : tex.platingColor,
    bumpMap: useCityTex ? tex.cityBump : tex.platingBump,
    bumpScale: 0.055,
    emissive: useCityTex ? new THREE.Color(0xffbd59) : new THREE.Color(0x000000),
    emissiveMap: useCityTex ? tex.cityColor : null,
    emissiveIntensity: mod.damaged ? 0.12 : useCityTex ? 0.55 : 0,
    metalness: 0.84,
    roughness: 0.32,
    clearcoat: 0.18,
    clearcoatRoughness: 0.4,
    envMapIntensity: 1.35,
  });

  const darkArmorMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#7f8fa2'),
    map: tex.platingColor,
    bumpMap: tex.platingBump,
    bumpScale: 0.06,
    metalness: 0.88,
    roughness: 0.36,
    clearcoat: 0.2,
    envMapIntensity: 1.4,
  });

  const accentMat = new THREE.MeshStandardMaterial({
    color: baseColor,
    emissive: baseColor,
    emissiveIntensity: mod.damaged ? 0.25 : 1.55,
    metalness: 0.25,
    roughness: 0.16,
  });

  // Heavy terraced structural bulkhead plinth
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(cellSize * 0.96, 0.2, cellSize * 0.96), darkArmorMat);
  plinth.position.y = 0;
  group.add(plinth);
  const subDeck = new THREE.Mesh(new THREE.BoxGeometry(cellSize * 0.88, 0.14, cellSize * 0.88), hullMat);
  subDeck.position.y = 0.16;
  group.add(subDeck);

  if (shape === 'core') {
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.48, 0.36, 12), darkArmorMat);
    collar.position.y = 0.38;
    group.add(collar);
    // Twin cathedral buttresses framing the glowing solar core spire (echoing the hero title Ark!)
    for (const ang of [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2]) {
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.5, 0.22), darkArmorMat);
      pylon.position.set(Math.sin(ang) * 0.32, 0.98, Math.cos(ang) * 0.32);
      pylon.rotation.y = ang;
      group.add(pylon);
    }
    const coreCol = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 1.25, 16), accentMat);
    coreCol.position.y = 0.92;
    coreCol.name = 'coreOrb';
    group.add(coreCol);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.48, 0.028, 12, 32), accentMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 1.28;
    ring.name = 'coreRing';
    group.add(ring);
  } else if (shape === 'genesis') {
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.48, 0.72, 8), darkArmorMat);
    base.position.y = 0.56;
    group.add(base);
    const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.24, 1.75, 6), accentMat);
    spire.position.y = 1.62;
    group.add(spire);
    const ring1 = new THREE.Mesh(new THREE.TorusGeometry(0.56, 0.032, 12, 36), accentMat);
    ring1.position.y = 1.38;
    ring1.rotation.x = Math.PI / 3;
    ring1.name = 'genesisRing';
    group.add(ring1);
  } else if (shape === 'reactor') {
    for (const dx of [-0.22, 0.22]) {
      const jacket = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.21, 0.88, 14), darkArmorMat);
      jacket.position.set(dx, 0.62, 0);
      group.add(jacket);
      const glow = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.96, 14), accentMat);
      glow.position.set(dx, 0.64, 0);
      group.add(glow);
    }
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.14, 0.28), hullMat);
    bridge.position.y = 0.92;
    group.add(bridge);
  } else if (shape === 'foundry') {
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.52, 0.84), hullMat);
    body.position.y = 0.48;
    group.add(body);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.18, 0.72), darkArmorMat);
    roof.position.y = 0.82;
    group.add(roof);
    const slit = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.07, 0.18), accentMat);
    slit.position.y = 0.92;
    group.add(slit);
  } else if (shape === 'habitat') {
    const t1 = new THREE.Mesh(new THREE.CylinderGeometry(0.43, 0.47, 0.28, 20), hullMat);
    t1.position.y = 0.36;
    group.add(t1);
    const t2 = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 0.26, 18), hullMat);
    t2.position.y = 0.62;
    group.add(t2);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.045, 20), accentMat);
    band.position.y = 0.38;
    group.add(band);
  } else if (shape === 'hydroponics') {
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.46, 0.14, 20), darkArmorMat);
    rim.position.y = 0.28;
    group.add(rim);
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(0.4, 20, 14, 0, Math.PI * 2, 0, Math.PI / 2),
      new THREE.MeshPhysicalMaterial({
        color: 0x3ec488,
        emissive: 0x1a6e4a,
        emissiveIntensity: 0.7,
        roughness: 0.1,
        metalness: 0.12,
        transmission: 0.35,
        transparent: true,
        opacity: 0.86,
        clearcoat: 1.0,
      })
    );
    dome.position.y = 0.32;
    group.add(dome);
  } else if (shape === 'lab') {
    const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.42, 0.48, 8), darkArmorMat);
    ped.position.y = 0.46;
    group.add(ped);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.025, 10, 24), accentMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.82;
    group.add(ring);
    const prism = new THREE.Mesh(new THREE.OctahedronGeometry(0.22, 0), accentMat);
    prism.position.y = 1.02;
    group.add(prism);
  } else if (shape === 'armor') {
    const slab = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.36, 0.94), darkArmorMat);
    slab.position.y = 0.4;
    group.add(slab);
    const glacis = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.16, 0.76), hullMat);
    glacis.position.y = 0.64;
    group.add(glacis);
  } else if (shape === 'mine_silo') {
    const rack = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.42, 0.86), darkArmorMat);
    rack.position.y = 0.42;
    group.add(rack);
    for (const [dx, dz] of [
      [-0.2, -0.2],
      [0.2, -0.2],
      [-0.2, 0.2],
      [0.2, 0.2],
    ]) {
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.26, 12), hullMat);
      tube.position.set(dx, 0.7, dz);
      group.add(tube);
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 10), accentMat);
      cap.position.set(dx, 0.84, dz);
      group.add(cap);
    }
  } else if (shape === 'hangar') {
    const leftWall = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.56, 0.92), darkArmorMat);
    leftWall.position.set(-0.34, 0.48, 0);
    group.add(leftWall);
    const rightWall = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.56, 0.92), darkArmorMat);
    rightWall.position.set(0.34, 0.48, 0);
    group.add(rightWall);
    const roofBridge = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.12, 0.32), hullMat);
    roofBridge.position.set(0, 0.74, -0.18);
    group.add(roofBridge);
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.03, 0.88), accentMat);
    strip.position.set(0, 0.24, 0);
    group.add(strip);
  } else if (shape === 'thruster') {
    const block = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.46, 0.64), darkArmorMat);
    block.position.set(0, 0.44, -0.08);
    group.add(block);
    for (const dx of [-0.22, 0.22]) {
      const bell = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.2, 0.38, 14), darkArmorMat);
      bell.rotation.x = Math.PI / 2;
      bell.position.set(dx, 0.44, 0.36);
      group.add(bell);
      const flame = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.52, 12), accentMat);
      flame.rotation.x = Math.PI / 2;
      flame.position.set(dx, 0.44, 0.74);
      group.add(flame);
    }
  } else if (shape === 'sensor') {
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.34, 0.36, 10), darkArmorMat);
    base.position.y = 0.38;
    group.add(base);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.12, 1.48, 10), darkArmorMat);
    mast.position.y = 0.96;
    group.add(mast);
    const dish = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.028, 10, 26), accentMat);
    dish.position.y = 1.32;
    group.add(dish);
  } else if (shape === 'shield') {
    const pylon = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.3, 1.0, 8), darkArmorMat);
    pylon.position.y = 0.66;
    group.add(pylon);
    const crown = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.036, 12, 26), accentMat);
    crown.rotation.x = Math.PI / 2;
    crown.position.y = 1.2;
    group.add(crown);
  } else if (shape === 'turret') {
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.38, 0.36, 12), darkArmorMat);
    base.position.y = 0.4;
    group.add(base);
    for (const dx of [-0.09, 0.09]) {
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.04, 0.7, 8), accentMat);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(dx, 0.58, -0.28);
      group.add(barrel);
    }
  } else if (shape === 'conduit') {
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.3, 0.34, 12), accentMat);
    hub.position.y = 0.38;
    group.add(hub);
    const bar1 = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.09, 0.14), accentMat);
    bar1.position.y = 0.32;
    group.add(bar1);
    const bar2 = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.09, 0.94), accentMat);
    bar2.position.y = 0.32;
    group.add(bar2);
  }

  enableShadows(group);
  return group;
}

export function buildArk3DMesh(ark: Ark, factionColor: string, cellSize = 1.05): THREE.Group {
  const root = new THREE.Group();
  const half = (ark.gridSize - 1) / 2;
  const tex = getHullTextures();

  for (const mod of ark.modules) {
    const m = buildModuleMesh(mod, factionColor, cellSize);
    m.position.set((mod.x - half) * cellSize, 0, (mod.y - half) * cellSize);
    root.add(m);
  }

  const keelMat = new THREE.MeshPhysicalMaterial({
    color: 0x5d6e82,
    map: tex.platingColor,
    bumpMap: tex.platingBump,
    bumpScale: 0.06,
    metalness: 0.88,
    roughness: 0.38,
    envMapIntensity: 1.3,
  });
  const span = Math.max(2.6, ark.gridSize * cellSize * 0.58);
  const keel = new THREE.Mesh(new THREE.CylinderGeometry(span * 0.48, span * 0.2, 0.52, 12), keelMat);
  keel.position.y = -0.36;
  root.add(keel);
  const lowerSpire = new THREE.Mesh(new THREE.ConeGeometry(span * 0.16, 1.35, 8), keelMat);
  lowerSpire.rotation.x = Math.PI;
  lowerSpire.position.y = -1.2;
  root.add(lowerSpire);

  enableShadows(root);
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
  const shellMat = new THREE.MeshPhysicalMaterial({
    color: 0x495a6e,
    metalness: 0.9,
    roughness: 0.28,
    clearcoat: 0.3,
    envMapIntensity: 1.5,
  });
  const coreMat = new THREE.MeshStandardMaterial({
    color: col,
    emissive: col,
    emissiveIntensity: 1.85,
    roughness: 0.15,
  });

  const actual = Math.max(6, Math.min(20, count));
  const minePositions: THREE.Vector3[] = [];
  for (let i = 0; i < actual; i++) {
    const mine = new THREE.Group();
    const body = new THREE.Mesh(new THREE.IcosahedronGeometry(0.18, 0), shellMat);
    mine.add(body);
    const glow = new THREE.Mesh(new THREE.SphereGeometry(0.095, 10, 10), coreMat);
    mine.add(glow);

    const ang = (i / actual) * Math.PI * 2;
    const r = orbitRadius + (i % 3) * 0.45;
    const y = Math.sin(i * 1.9) * 0.65;
    mine.position.set(Math.cos(ang) * r, y, Math.sin(ang) * r);
    mine.userData = { angle: ang, radius: r, yBase: y, speed: 0.2 + (i % 4) * 0.05, phase: i * 0.7 };
    minePositions.push(mine.position.clone());
    group.add(mine);
  }

  // Subtle geometric lattice perimeter ring echoing the hero World-Ark art
  const ringGeo = new THREE.RingGeometry(orbitRadius - 0.03, orbitRadius + 0.03, 72);
  const ringMat = new THREE.MeshBasicMaterial({
    color: col,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.3,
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
  const tex = getHullTextures();
  const accent = new THREE.Color(factionColor);
  const hullMat = new THREE.MeshPhysicalMaterial({
    color: classId === 'ghost' ? 0x3b4e63 : 0xaab8c7,
    map: tex.platingColor,
    bumpMap: tex.platingBump,
    bumpScale: 0.045,
    metalness: 0.88,
    roughness: 0.28,
    clearcoat: 0.3,
    envMapIntensity: 1.55,
    transparent: classId === 'ghost',
    opacity: classId === 'ghost' ? 0.76 : 1,
  });
  const trimMat = new THREE.MeshPhysicalMaterial({
    color: 0x3c4a5c,
    metalness: 0.9,
    roughness: 0.35,
    envMapIntensity: 1.3,
  });
  const glowMat = new THREE.MeshStandardMaterial({
    color: accent,
    emissive: accent,
    emissiveIntensity: 1.8,
    roughness: 0.15,
  });

  if (classId === 'interceptor') {
    const fuselage = new THREE.Mesh(new THREE.ConeGeometry(0.24, 1.35, 6), hullMat);
    fuselage.rotation.x = Math.PI / 2;
    g.add(fuselage);
    const wing = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.05, 0.32), trimMat);
    wing.position.set(0, -0.02, -0.22);
    g.add(wing);
    for (const dx of [-0.46, 0.46]) {
      const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.55, 8), hullMat);
      pod.rotation.x = Math.PI / 2;
      pod.position.set(dx, 0, -0.22);
      g.add(pod);
    }
    const eng = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 10), glowMat);
    eng.position.z = -0.66;
    g.add(eng);
  } else if (classId === 'frigate') {
    const hull = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.24, 1.4), hullMat);
    g.add(hull);
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.18, 0.55), trimMat);
    bridge.position.set(0, 0.18, -0.15);
    g.add(bridge);
    const prow = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.55, 4), hullMat);
    prow.rotation.x = Math.PI / 2;
    prow.rotation.y = Math.PI / 4;
    prow.position.z = 0.95;
    g.add(prow);
    for (const dx of [-0.32, 0.32]) {
      const nac = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.72, 10), trimMat);
      nac.rotation.x = Math.PI / 2;
      nac.position.set(dx, 0, -0.45);
      g.add(nac);
      const thr = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 8), glowMat);
      thr.position.set(dx, 0, -0.82);
      g.add(thr);
    }
  } else if (classId === 'sweeper') {
    const hull = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.26, 1.24), hullMat);
    g.add(hull);
    const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 0.65, 8), trimMat);
    boom.rotation.x = Math.PI / 2;
    boom.position.z = 0.75;
    g.add(boom);
    const dish = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.048, 12, 28), glowMat);
    dish.position.set(0, 0.06, 0.92);
    g.add(dish);
  } else if (classId === 'siege') {
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.34, 1.55), hullMat);
    g.add(body);
    const superstructure = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.24, 0.75), trimMat);
    superstructure.position.set(0, 0.24, -0.22);
    g.add(superstructure);
    for (const dx of [-0.21, 0.21]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.14, 1.65), trimMat);
      rail.position.set(dx, 0.05, 1.02);
      g.add(rail);
    }
    const coreLine = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.07, 1.85), glowMat);
    coreLine.position.set(0, 0.1, 0.65);
    g.add(coreLine);
  } else if (classId === 'carrier') {
    const deck = new THREE.Mesh(new THREE.BoxGeometry(1.24, 0.26, 1.72), hullMat);
    g.add(deck);
    const island = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.36, 0.75), trimMat);
    island.position.set(0.45, 0.28, -0.2);
    g.add(island);
    for (const dx of [-0.34, 0.16]) {
      const bay = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.04, 1.56), glowMat);
      bay.position.set(dx, 0.14, 0);
      g.add(bay);
    }
  } else if (classId === 'ghost') {
    const body = new THREE.Mesh(new THREE.ConeGeometry(0.48, 1.32, 3), hullMat);
    body.rotation.x = Math.PI / 2;
    body.scale.set(1.25, 0.3, 1.0);
    g.add(body);
    const trim = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.022, 8, 20), glowMat);
    trim.rotation.x = Math.PI / 2;
    g.add(trim);
  }

  enableShadows(g);
  return g;
}
