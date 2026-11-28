import * as THREE from 'three';
import { resolveAssetUrl } from '../assetsResolver.ts';
import { ARK_MODULES } from '../game/data/modules.ts';
import type { Ark, MineDoctrine, PlacedModule, ShipClassId } from '../game/types.ts';
import { modelLibrary } from './ModelLibrary.ts';

interface HullTexturePack {
  platingColor: THREE.Texture;
  platingBump: THREE.Texture;
  cityColor: THREE.Texture;
  cityBump: THREE.Texture;
  starSprite: THREE.CanvasTexture;
  glowSprite: THREE.CanvasTexture;
  fireballTex: THREE.CanvasTexture;
  smokeTex: THREE.CanvasTexture;
  flareTex: THREE.CanvasTexture;
}

let cachedPack: HullTexturePack | null = null;
const loader = new THREE.TextureLoader();

function hash2D(ix: number, iy: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function valueNoise2D(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2D(ix, iy, seed);
  const b = hash2D(ix + 1, iy, seed);
  const c = hash2D(ix, iy + 1, seed);
  const d = hash2D(ix + 1, iy + 1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2D(x: number, y: number, seed: number, octaves = 5): number {
  let v = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    v += amp * valueNoise2D(x * freq, y * freq, seed + i * 31);
    freq *= 2.08;
    amp *= 0.5;
  }
  return v;
}

/** High-contrast turbulent plasma fireball plume (jagged billow tongues + bright filament core, never a flat circle) */
function createTurbulentFireballTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  for (let py = 0; py < size; py++) {
    const ny = (py / size) * 2 - 1;
    for (let px = 0; px < size; px++) {
      const nx = (px / size) * 2 - 1;
      const r = Math.hypot(nx, ny);
      const idx = (py * size + px) * 4;
      if (r >= 1.0) {
        data[idx + 3] = 0;
        continue;
      }

      // Domain-warped fractal turbulence for realistic rolling plasma tongues
      const wx = fbm2D(nx * 2.6 + 4.1, ny * 2.6 + 1.7, 17, 4);
      const wy = fbm2D(nx * 2.6 + 8.3, ny * 2.6 + 5.9, 43, 4);
      const turb = fbm2D(nx * 3.4 + wx * 1.4, ny * 3.4 + wy * 1.4, 91, 5);
      const ridge = 1.0 - Math.abs(turb * 2.0 - 1.0);

      // Irregular radial mask eaten away by turbulence
      const radial = Math.max(0, 1.0 - r * (0.85 + 0.52 * (1.0 - turb)));
      const density = Math.pow(radial, 1.35) * (0.48 + 0.72 * ridge);
      const hot = Math.min(1, Math.pow(density, 1.15) * 1.65);

      // Keep RGB clean high-contrast white/warm gradient so SpriteMaterial.color tints cleanly
      const lum = Math.min(255, Math.round((0.55 + 0.45 * ridge) * 255));
      data[idx] = lum;
      data[idx + 1] = Math.min(255, Math.round(lum * (0.74 + 0.26 * hot)));
      data[idx + 2] = Math.min(255, Math.round(lum * (0.42 + 0.58 * hot * hot)));
      data[idx + 3] = Math.min(255, Math.max(0, Math.round(hot * 255)));
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/** Thick billowing charred debris/smoke cloud for realistic dark contrast behind additive fire */
function createBillowingSmokeTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  for (let py = 0; py < size; py++) {
    const ny = (py / size) * 2 - 1;
    for (let px = 0; px < size; px++) {
      const nx = (px / size) * 2 - 1;
      const r = Math.hypot(nx, ny);
      const idx = (py * size + px) * 4;
      if (r >= 1.0) {
        data[idx + 3] = 0;
        continue;
      }

      const n1 = fbm2D(nx * 2.9 + 3.2, ny * 2.9 + 7.4, 211, 5);
      const n2 = fbm2D(nx * 5.2 - 1.8, ny * 5.2 + 2.1, 307, 4);
      const radial = Math.max(0, 1.0 - r * (0.9 + 0.45 * (1.0 - n1)));
      const alpha = Math.min(1, Math.pow(radial, 1.45) * (0.6 + 0.7 * n1));
      // Subtle lit billow ridges (charcoal soot with slightly lighter edge folds)
      const shade = Math.round((0.12 + 0.24 * n2 * (1.0 - r * 0.4)) * 255);
      data[idx] = shade + 12;
      data[idx + 1] = shade + 6;
      data[idx + 2] = shade;
      data[idx + 3] = Math.min(240, Math.max(0, Math.round(alpha * 235)));
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/** Crisp anamorphic starburst optical flare for blinding detonation flashes & railgun muzzle ignition */
function createAnamorphicFlareTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;

  ctx.clearRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'lighter';

  // Blinding pinpoint core
  const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, size * 0.34);
  core.addColorStop(0, 'rgba(255,255,255,1)');
  core.addColorStop(0.14, 'rgba(255,250,235,0.95)');
  core.addColorStop(0.38, 'rgba(255,210,145,0.34)');
  core.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = core;
  ctx.fillRect(0, 0, size, size);

  // Razor-sharp horizontal anamorphic streak
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(1.0, 0.055);
  const streakH = ctx.createRadialGradient(0, 0, 0, 0, 0, size * 0.49);
  streakH.addColorStop(0, 'rgba(255,255,255,0.98)');
  streakH.addColorStop(0.35, 'rgba(255,235,190,0.55)');
  streakH.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = streakH;
  ctx.beginPath();
  ctx.arc(0, 0, size * 0.49, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Subtle crisp 6-point diffraction spikes
  for (const ang of [Math.PI / 6, -Math.PI / 6, Math.PI / 2]) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(ang);
    ctx.scale(0.68, 0.032);
    const sp = ctx.createRadialGradient(0, 0, 0, 0, 0, size * 0.44);
    sp.addColorStop(0, 'rgba(255,255,255,0.68)');
    sp.addColorStop(0.5, 'rgba(255,220,160,0.22)');
    sp.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = sp;
    ctx.beginPath();
    ctx.arc(0, 0, size * 0.44, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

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

  const fireballTex = createTurbulentFireballTexture();
  const smokeTex = createBillowingSmokeTexture();
  const flareTex = createAnamorphicFlareTexture();

  cachedPack = {
    platingColor,
    platingBump,
    cityColor,
    cityBump,
    starSprite,
    glowSprite,
    fireballTex,
    smokeTex,
    flareTex,
  };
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
        float fresnel = pow(max(0.0001, 1.0 - clamp(dot(normalize(vNormal), normalize(vViewDir)), 0.0, 1.0)), 2.2);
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
      uHitFlash: { value: 0 },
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
      uniform float uHitFlash;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      varying vec3 vLocal;
      void main() {
        float fres = pow(max(0.0001, 1.0 - clamp(abs(dot(normalize(vNormal), normalize(vViewDir))), 0.0, 1.0)), 2.4);
        float scan = 0.78 + 0.22 * sin(vLocal.y * 18.0 - uTime * 3.2);
        float ripple = 0.5 + 0.5 * sin(length(vLocal.xz) * 14.0 - uTime * 18.0);
        float flash = uHitFlash * (0.45 + 0.55 * ripple);
        float alpha = clamp(fres * 0.72 * scan + flash * 0.52, 0.04, 0.92);
        vec3 col = mix(uColor * (1.2 + fres), vec3(0.88, 0.98, 1.0) * 1.9, clamp(flash, 0.0, 1.0));
        gl_FragColor = vec4(col, alpha);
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
  const hemi = new THREE.HemisphereLight(0x98cce6, 0x1b2738, 0.96);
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

  const rimLight = new THREE.DirectionalLight(0x5ad4e8, 1.85);
  rimLight.position.set(-38, 18, -30);
  scene.add(rimLight);

  const underLight = new THREE.DirectionalLight(0x3a5b7c, 0.85);
  underLight.position.set(0, -28, 14);
  scene.add(underLight);

  scene.add(envGroup);
  return envGroup;
}

function createPbrMaterialSet(accentHex: string, damaged = false, isGhost = false) {
  const tex = getHullTextures();
  const accent = new THREE.Color(accentHex);

  const armor = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(isGhost ? '#4d6580' : '#becbd9').lerp(accent, 0.16),
    map: tex.platingColor,
    bumpMap: tex.platingBump,
    bumpScale: 0.055,
    metalness: 0.78,
    roughness: 0.34,
    clearcoat: 0.28,
    clearcoatRoughness: 0.35,
    envMapIntensity: 1.65,
    transparent: isGhost,
    opacity: isGhost ? 0.78 : 1.0,
  });

  const city = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#c2ccd8').lerp(accent, 0.1),
    map: tex.cityColor,
    bumpMap: tex.cityBump,
    bumpScale: 0.05,
    emissive: new THREE.Color(0xffbe5c),
    emissiveMap: tex.cityColor,
    emissiveIntensity: damaged ? 0.14 : 0.65,
    metalness: 0.82,
    roughness: 0.34,
    clearcoat: 0.22,
    envMapIntensity: 1.45,
  });

  const dark = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#4a5869'),
    map: tex.platingColor,
    bumpMap: tex.platingBump,
    bumpScale: 0.045,
    metalness: 0.9,
    roughness: 0.36,
    clearcoat: 0.24,
    envMapIntensity: 1.4,
    transparent: isGhost,
    opacity: isGhost ? 0.82 : 1.0,
  });

  const glow = new THREE.MeshStandardMaterial({
    color: accent,
    emissive: accent,
    emissiveIntensity: damaged ? 0.35 : 1.85,
    metalness: 0.2,
    roughness: 0.16,
  });

  const cyan = new THREE.MeshStandardMaterial({
    color: 0x52dce3,
    emissive: 0x4fd1d9,
    emissiveIntensity: damaged ? 0.35 : 1.8,
    metalness: 0.2,
    roughness: 0.16,
  });

  const glass = new THREE.MeshPhysicalMaterial({
    color: 0x3ec488,
    emissive: 0x1a754e,
    emissiveIntensity: 0.75,
    roughness: 0.1,
    metalness: 0.12,
    clearcoat: 1.0,
    transparent: true,
    opacity: 0.86,
  });

  return (matName: string): THREE.Material | null => {
    if (matName.includes('HullArmor')) return armor;
    if (matName.includes('HullCity')) return city;
    if (matName.includes('DarkFrame')) return dark;
    if (matName.includes('AccentGlow')) return glow;
    if (matName.includes('CyanGlow')) return cyan;
    if (matName.includes('BioGlass')) return glass;
    return armor;
  };
}

export function buildModuleMesh(mod: PlacedModule, factionColor: string, cellSize = 1.05): THREE.Group {
  const def = ARK_MODULES[mod.defId];
  const shape = def?.shape3D ?? 'armor';
  const accent = def?.color ?? factionColor;
  const resolver = createPbrMaterialSet(accent, mod.damaged, false);

  const model = modelLibrary.cloneModel(`mod_${shape}`, resolver);
  if (model) {
    model.scale.setScalar(cellSize);
    model.userData = { moduleUid: mod.uid, defId: mod.defId, gridX: mod.x, gridY: mod.y };
    return model;
  }

  // Fallback only if GLB hasn't loaded yet
  const fallback = new THREE.Group();
  const box = new THREE.Mesh(
    new THREE.BoxGeometry(cellSize * 0.9, 0.4, cellSize * 0.9),
    resolver('Mat_HullArmor')!
  );
  fallback.add(box);
  fallback.userData = { moduleUid: mod.uid, defId: mod.defId, gridX: mod.x, gridY: mod.y };
  return fallback;
}

export function buildArk3DMesh(ark: Ark, factionColor: string, cellSize = 1.05): THREE.Group {
  const root = new THREE.Group();
  const half = (ark.gridSize - 1) / 2;

  // Monumental sculpted Blender World-Ark chassis underneath the modular superstructure!
  const chassisResolver = createPbrMaterialSet(factionColor, false, false);
  const chassis = modelLibrary.cloneModel('ArkChassis', chassisResolver);
  if (chassis) {
    const scaleFactor = ((ark.gridSize * cellSize) / 7.2) * 1.02;
    chassis.scale.setScalar(scaleFactor);
    chassis.position.y = 0.04;
    // Align Blender +Y forward prow toward -Z (Bow)
    chassis.rotation.y = Math.PI;
    root.add(chassis);
  }

  for (const mod of ark.modules) {
    const m = buildModuleMesh(mod, factionColor, cellSize);
    m.position.set((mod.x - half) * cellSize, 0.02, (mod.y - half) * cellSize);
    root.add(m);
  }

  return root;
}

export function buildCombatMineMesh(doctrine: MineDoctrine, scale = 1.0): THREE.Group {
  const colorMap: Record<MineDoctrine, string> = {
    hunter: '#e8644a',
    emp: '#4fd1d9',
    flak: '#f2b749',
    mimic: '#9aaec4',
  };
  const col = colorMap[doctrine];
  const resolver = createPbrMaterialSet(col, false, false);
  const model = modelLibrary.cloneModel('unit_mine', resolver);
  const root = new THREE.Group();
  if (model) {
    model.scale.setScalar(scale);
    root.add(model);
  } else {
    const fallback = new THREE.Mesh(new THREE.OctahedronGeometry(0.35 * scale, 1), resolver('Mat_AccentGlow')!);
    root.add(fallback);
  }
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

  const actual = Math.max(6, Math.min(18, count));
  for (let i = 0; i < actual; i++) {
    const mine = buildCombatMineMesh(doctrine, 0.52);
    const ang = (i / actual) * Math.PI * 2;
    const r = orbitRadius + (i % 3) * 0.42;
    const y = Math.sin(i * 1.9) * 0.55;
    mine.position.set(Math.cos(ang) * r, y, Math.sin(ang) * r);
    mine.userData = { angle: ang, radius: r, yBase: y, speed: 0.18 + (i % 4) * 0.04, phase: i * 0.7 };
    group.add(mine);
  }

  // Delicate holographic perimeter lattice ring
  const ringGeo = new THREE.RingGeometry(orbitRadius - 0.025, orbitRadius + 0.025, 84);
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
    child.position.y = u.yBase + Math.sin(elapsed * 2.0 + u.phase) * 0.16;
    child.rotation.y = elapsed * 1.1 + u.phase;
  }
}

export function buildShip3DMesh(classId: ShipClassId, factionColor: string): THREE.Group {
  const resolver = createPbrMaterialSet(factionColor, false, classId === 'ghost');
  const model = modelLibrary.cloneModel(`ship_${classId}`, resolver);
  if (model) {
    // Blender +Y forward exports to -Z in Y-up glTF; rotate PI so ships face +Z consistently in CombatScene
    model.rotation.y = Math.PI;
    return model;
  }
  const fallback = new THREE.Group();
  fallback.add(new THREE.Mesh(new THREE.ConeGeometry(0.3, 1.2, 8), resolver('Mat_HullArmor')!));
  return fallback;
}
