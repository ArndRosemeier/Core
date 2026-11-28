import * as THREE from 'three';
import { getHullTextures } from './ProceduralMeshes.ts';

export interface TitleHotspot {
  id: 'new_campaign' | 'continue' | 'skirmish' | 'codex';
  label: string;
  sublabel: string;
  // Normalized coordinates (0..1) directly on the 1376x768 hero World-Ark key art
  imgX: number;
  imgY: number;
  accent: 'amber' | 'cyan';
}

const ART_ASPECT = 1376 / 768;

interface ShuttleParticle {
  mesh: THREE.Mesh;
  trail: THREE.Line;
  t: number;
  speed: number;
  bay: 0 | 1;
  spread: number;
}

export class TitleScene {
  public readonly scene = new THREE.Scene();
  public readonly camera: THREE.OrthographicCamera;

  private pointerNdc = new THREE.Vector2(0, 0);
  private smoothPointer = new THREE.Vector2(0, 0);
  private hoveredHotspotId: string | null = null;

  private coreFlare: THREE.Sprite;
  private coreHalo: THREE.Sprite;
  private mineRingGroup = new THREE.Group();
  private pulseRing: THREE.Mesh;
  private pulseTime = -10;
  private pulseCenter = new THREE.Vector2(0, 0);
  private dustPoints: THREE.Points;
  private shuttles: ShuttleParticle[] = [];

  private width = window.innerWidth;
  private height = window.innerHeight;

  // Precision-aligned directly to the painted World-Ark landmarks in title_ark_hero.jpg!
  public readonly hotspots: TitleHotspot[] = [
    {
      id: 'new_campaign',
      label: 'COMMAND CORE',
      sublabel: 'Launch New Frontier Campaign',
      imgX: 0.684,
      imgY: 0.355,
      accent: 'amber',
    },
    {
      id: 'skirmish',
      label: 'MINE PERIMETER',
      sublabel: '3D Ark Siege Sandbox',
      imgX: 0.848,
      imgY: 0.56,
      accent: 'cyan',
    },
    {
      id: 'codex',
      label: 'FLEET DRYDOCK',
      sublabel: 'Frontier Codex & Civilizations',
      imgX: 0.558,
      imgY: 0.685,
      accent: 'amber',
    },
    {
      id: 'continue',
      label: 'HABITAT RING',
      sublabel: 'Continue Saved Campaign',
      imgX: 0.742,
      imgY: 0.535,
      accent: 'cyan',
    },
  ];

  private onHotspotClick: (id: TitleHotspot['id']) => void;
  private onArkPulse: () => void;

  constructor(
    _aspect: number,
    onHotspotClick: (id: TitleHotspot['id']) => void,
    onArkPulse: () => void
  ) {
    this.onHotspotClick = onHotspotClick;
    this.onArkPulse = onArkPulse;
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 20);
    this.camera.position.z = 5;

    const tex = getHullTextures();

    // 1. Live pulsing golden plasma flare over the painted Ark's Command Core Spire
    this.coreFlare = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: tex.glowSprite,
        color: 0xffcf6b,
        transparent: true,
        opacity: 0.52,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.scene.add(this.coreFlare);

    this.coreHalo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: tex.starSprite,
        color: 0xfff0c2,
        transparent: true,
        opacity: 0.8,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.scene.add(this.coreHalo);

    // 2. Orbiting glowing autonomous Smart-Mine nodes drifting smoothly along the Ark's mine web
    for (let i = 0; i < 18; i++) {
      const ang = (i / 18) * Math.PI * 2;
      const isCyan = i % 3 === 0;
      const spr = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: tex.starSprite,
          color: isCyan ? 0x5ee4eb : 0xffcb66,
          transparent: true,
          opacity: 0.85,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      spr.userData = {
        angle: ang,
        rx: 0.34 + (i % 3) * 0.045,
        ry: 0.44 + (i % 2) * 0.055,
        speed: (i % 2 === 0 ? 1 : -1) * (0.085 + (i % 4) * 0.02),
        phase: i * 1.1,
      };
      this.mineRingGroup.add(spr);
    }
    this.scene.add(this.mineRingGroup);

    // 3. Live Strike Shuttles launching from the twin Drydock Bays with faint golden engine trails
    for (let i = 0; i < 6; i++) {
      const dot = new THREE.Mesh(
        new THREE.CircleGeometry(0.005, 8),
        new THREE.MeshBasicMaterial({ color: 0xffdf99, transparent: true, opacity: 0.9 })
      );
      const trailGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(0, 0, 0),
      ]);
      const trail = new THREE.Line(
        trailGeo,
        new THREE.LineBasicMaterial({ color: 0x62dce3, transparent: true, opacity: 0.42 })
      );
      this.scene.add(dot, trail);
      this.shuttles.push({
        mesh: dot,
        trail,
        t: (i / 6),
        speed: 0.11 + (i % 3) * 0.025,
        bay: (i % 2) as 0 | 1,
        spread: ((i % 3) - 1) * 0.055,
      });
    }

    // 4. Drifting foreground cosmic star-motes for silky depth parallax
    const count = 260;
    const pos = new Float32Array(count * 3);
    const cols = new Float32Array(count * 3);
    const c1 = new THREE.Color('#fff1d4');
    const c2 = new THREE.Color('#7ce6ed');
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 2.2;
      pos[i * 3 + 1] = (Math.random() - 0.5) * 2.2;
      pos[i * 3 + 2] = 0;
      const c = i % 3 === 0 ? c2 : c1;
      cols[i * 3] = c.r;
      cols[i * 3 + 1] = c.g;
      cols[i * 3 + 2] = c.b;
    }
    const dGeo = new THREE.BufferGeometry();
    dGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    dGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    this.dustPoints = new THREE.Points(
      dGeo,
      new THREE.PointsMaterial({
        size: 6,
        map: tex.starSprite,
        vertexColors: true,
        transparent: true,
        opacity: 0.58,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.scene.add(this.dustPoints);

    // 5. Interactive Sonar / Smart-Mine Perimeter Pulse Ring
    this.pulseRing = new THREE.Mesh(
      new THREE.RingGeometry(0.04, 0.052, 72),
      new THREE.MeshBasicMaterial({
        color: 0x56dce3,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
      })
    );
    this.scene.add(this.pulseRing);

    this.resize(window.innerWidth / Math.max(1, window.innerHeight));
  }

  /** Maps a normalized (0..1, 0..1) image point onto viewport pixels matching CSS `object-fit: cover` + parallax */
  public imageToScreen(imgX: number, imgY: number, width: number, height: number): { x: number; y: number } {
    const viewAspect = width / Math.max(1, height);
    let drawW: number;
    let drawH: number;
    const scaleBoost = 1.04; // matches CSS subtle breathing/parallax overscan
    if (viewAspect > ART_ASPECT) {
      drawW = width * scaleBoost;
      drawH = (width / ART_ASPECT) * scaleBoost;
    } else {
      drawH = height * scaleBoost;
      drawW = height * ART_ASPECT * scaleBoost;
    }
    const offsetX = (width - drawW) * 0.5 - this.smoothPointer.x * 12;
    const offsetY = (height - drawH) * 0.5 + this.smoothPointer.y * 8;
    return {
      x: offsetX + imgX * drawW,
      y: offsetY + imgY * drawH,
    };
  }

  private screenToOrtho(px: number, py: number): { x: number; y: number } {
    const aspect = this.width / Math.max(1, this.height);
    const ndcX = (px / Math.max(1, this.width)) * 2 - 1;
    const ndcY = -(py / Math.max(1, this.height)) * 2 + 1;
    return { x: ndcX * aspect, y: ndcY };
  }

  public getParallaxOffset(): { x: number; y: number } {
    return {
      x: -this.smoothPointer.x * 12,
      y: this.smoothPointer.y * 8,
    };
  }

  public triggerPulse(imgX = 0.684, imgY = 0.45): void {
    const scr = this.imageToScreen(imgX, imgY, this.width, this.height);
    const o = this.screenToOrtho(scr.x, scr.y);
    this.pulseCenter.set(o.x, o.y);
    this.pulseTime = 0;
  }

  public onPointerMove(ndcX: number, ndcY: number): string | null {
    this.pointerNdc.set(ndcX, ndcY);
    const px = (ndcX * 0.5 + 0.5) * this.width;
    const py = (-ndcY * 0.5 + 0.5) * this.height;
    let found: string | null = null;
    for (const hs of this.hotspots) {
      const s = this.imageToScreen(hs.imgX, hs.imgY, this.width, this.height);
      if (Math.hypot(px - s.x, py - s.y) < 42) {
        found = hs.id;
        break;
      }
    }
    this.hoveredHotspotId = found;
    return found;
  }

  public onClick(ndcX: number, ndcY: number): void {
    const hit = this.onPointerMove(ndcX, ndcY) as TitleHotspot['id'] | null;
    if (hit) {
      const hs = this.hotspots.find((h) => h.id === hit);
      if (hs) this.triggerPulse(hs.imgX, hs.imgY);
      this.onHotspotClick(hit);
      return;
    }
    // Clicking anywhere on the Ark side triggers an interactive sonar/minefield pulse!
    if (ndcX > -0.1) {
      this.triggerPulse(0.684, 0.46);
      this.onArkPulse();
    }
  }

  public getProjectedHotspots(width: number, height: number): Array<{
    id: TitleHotspot['id'];
    label: string;
    sublabel: string;
    accent: 'amber' | 'cyan';
    x: number;
    y: number;
    hovered: boolean;
  }> {
    this.width = width;
    this.height = height;
    return this.hotspots.map((hs) => {
      const pos = this.imageToScreen(hs.imgX, hs.imgY, width, height);
      return {
        id: hs.id,
        label: hs.label,
        sublabel: hs.sublabel,
        accent: hs.accent,
        x: pos.x,
        y: pos.y,
        hovered: this.hoveredHotspotId === hs.id,
      };
    });
  }

  public update(dt: number, elapsed: number): void {
    this.smoothPointer.lerp(this.pointerNdc, Math.min(1, dt * 4.5));

    // Anchor live golden plasma flare right onto the painted Ark's Command Core
    const coreScr = this.imageToScreen(0.684, 0.365, this.width, this.height);
    const coreO = this.screenToOrtho(coreScr.x, coreScr.y);
    const pulse = 1 + Math.sin(elapsed * 2.4) * 0.14;
    this.coreFlare.position.set(coreO.x, coreO.y, 0.2);
    this.coreFlare.scale.set(0.56 * pulse, 0.72 * pulse, 1);
    (this.coreFlare.material as THREE.SpriteMaterial).opacity = 0.44 + Math.sin(elapsed * 3.1) * 0.12;

    this.coreHalo.position.set(coreO.x, coreO.y, 0.3);
    this.coreHalo.scale.set(0.24 * pulse, 0.28 * pulse, 1);

    // Anchor orbiting luminous smart-mine drones around the Ark center
    const centerScr = this.imageToScreen(0.684, 0.49, this.width, this.height);
    const centerO = this.screenToOrtho(centerScr.x, centerScr.y);
    this.mineRingGroup.position.set(centerO.x, centerO.y, 0.1);
    for (const child of this.mineRingGroup.children) {
      const u = child.userData;
      const a = (u.angle as number) + elapsed * (u.speed as number);
      child.position.set(
        Math.cos(a) * (u.rx as number) * 1.42,
        Math.sin(a) * (u.ry as number) * 1.38,
        0
      );
      const twinkle = 0.045 + Math.sin(elapsed * 3.2 + (u.phase as number)) * 0.018;
      child.scale.set(twinkle, twinkle, 1);
    }

    // Animate tiny Strike Fleet shuttles launching diagonally from the twin Drydock Bays
    const bay0Scr = this.imageToScreen(0.562, 0.678, this.width, this.height);
    const bay1Scr = this.imageToScreen(0.635, 0.715, this.width, this.height);
    const bay0 = this.screenToOrtho(bay0Scr.x, bay0Scr.y);
    const bay1 = this.screenToOrtho(bay1Scr.x, bay1Scr.y);

    for (const sh of this.shuttles) {
      sh.t = (sh.t + dt * sh.speed) % 1;
      const origin = sh.bay === 0 ? bay0 : bay1;
      const dist = sh.t * 0.65;
      const vx = -0.68 + sh.spread;
      const vy = -0.72 - sh.spread * 0.5;
      const x = origin.x + vx * dist;
      const y = origin.y + vy * dist;
      sh.mesh.position.set(x, y, 0.25);

      const tailDist = Math.max(0, dist - 0.12);
      const tx = origin.x + vx * tailDist;
      const ty = origin.y + vy * tailDist;
      const attr = sh.trail.geometry.getAttribute('position') as THREE.BufferAttribute;
      attr.setXYZ(0, x, y, 0.2);
      attr.setXYZ(1, tx, ty, 0.2);
      attr.needsUpdate = true;

      const fade = Math.sin(sh.t * Math.PI);
      (sh.mesh.material as THREE.MeshBasicMaterial).opacity = fade * 0.9;
      (sh.trail.material as THREE.LineBasicMaterial).opacity = fade * 0.45;
    }

    // Gentle drift of foreground star motes
    this.dustPoints.position.x = -this.smoothPointer.x * 0.045 + Math.sin(elapsed * 0.12) * 0.03;
    this.dustPoints.position.y = this.smoothPointer.y * 0.035 + Math.cos(elapsed * 0.1) * 0.025;

    // Interactive expanding sonar pulse ring
    if (this.pulseTime >= 0) {
      this.pulseTime += dt;
      const t = this.pulseTime / 1.15;
      if (t >= 1) {
        this.pulseTime = -10;
        (this.pulseRing.material as THREE.MeshBasicMaterial).opacity = 0;
      } else {
        this.pulseRing.position.set(this.pulseCenter.x, this.pulseCenter.y, 0.35);
        const s = 1 + t * 14.5;
        this.pulseRing.scale.set(s, s, 1);
        (this.pulseRing.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.72;
      }
    }
  }

  public resize(aspect: number): void {
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.camera.left = -aspect;
    this.camera.right = aspect;
    this.camera.top = 1;
    this.camera.bottom = -1;
    this.camera.updateProjectionMatrix();
  }
}
