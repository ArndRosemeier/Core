import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { FACTIONS } from '../game/data/factions.ts';
import { allCombatHexes, getReachableHexes, hexDistance, hexToWorld } from '../game/engine/combatEngine.ts';
import type { CombatActionEvent, CombatHex, CombatState, GameState } from '../game/types.ts';
import {
  buildArk3DMesh,
  buildCombatMineMesh,
  buildShip3DMesh,
  buildSpaceEnvironment,
  createFresnelShieldMaterial,
  getHullTextures,
} from './ProceduralMeshes.ts';

interface AnimatedUnitVisual {
  uid: string;
  kind: 'ship' | 'ark' | 'mine';
  shipClassId?: string;
  factionId: string;
  factionHex: number;
  root: THREE.Group;
  curPos: THREE.Vector3;
  startPos: THREE.Vector3;
  ctrlPos: THREE.Vector3;
  targetPos: THREE.Vector3;
  moveT: number; // 0..1
  moveDuration: number;
  curYaw: number;
  targetYaw: number;
  curRoll: number;
  curPitch: number;
  baseY: number;
  bobPhase: number;
  noseOffset: number;
  sternOffset: number;
  hitShake: number;
  shieldFlash: number;
  trailTimer: number;
  thrusterCone?: THREE.Mesh;
  thrusterGlow?: THREE.Sprite;
  shieldDome?: THREE.Mesh;
  shieldMat?: THREE.ShaderMaterial;
  dying: boolean;
  deathAge: number;
}

interface PendingCombatEvent {
  ev: CombatActionEvent;
  delay: number;
}

interface SparkStreaksVfx {
  kind: 'streaks';
  lines: THREE.LineSegments;
  heads: Float32Array;
  velocities: Float32Array;
  tailScale: number;
  age: number;
  duration: number;
}

interface DebrisShard {
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
}

interface FireballPuff {
  sprite: THREE.Sprite;
  vel: THREE.Vector3;
  rotSpeed: number;
  startScale: number;
  endScale: number;
  delay: number;
  life: number;
  isSmoke: boolean;
  hotColor: THREE.Color;
  midColor: THREE.Color;
  coolColor: THREE.Color;
}

interface ExplosionVfx {
  kind: 'explosion';
  group: THREE.Group;
  puffs: FireballPuff[];
  shards: DebrisShard[];
  flare: THREE.Sprite;
  maxFlareScale: number;
  lightIndex: number;
  maxLightIntensity: number;
  shockRing: THREE.Mesh;
  innerRing: THREE.Mesh;
  maxRingScale: number;
  age: number;
  duration: number;
}

interface ShieldImpactVfx {
  kind: 'shield_impact';
  group: THREE.Group;
  dome: THREE.Mesh;
  ring: THREE.Mesh;
  flare: THREE.Sprite;
  age: number;
  duration: number;
}

interface IonTrailVfx {
  kind: 'trail';
  sprite: THREE.Sprite;
  startScale: number;
  age: number;
  duration: number;
}

interface BeamVfx {
  kind: 'beam';
  group: THREE.Group;
  age: number;
  duration: number;
}

interface ProjectileVfx {
  kind: 'projectile';
  group: THREE.Group;
  start: THREE.Vector3;
  end: THREE.Vector3;
  age: number;
  duration: number;
  isRailgun: boolean;
  trailTimer: number;
  onArrive?: () => void;
  arrived: boolean;
}

interface RingWaveVfx {
  kind: 'ring';
  mesh: THREE.Mesh;
  age: number;
  duration: number;
  maxScale: number;
}

type ActiveVfx =
  | SparkStreaksVfx
  | ExplosionVfx
  | ShieldImpactVfx
  | IonTrailVfx
  | BeamVfx
  | ProjectileVfx
  | RingWaveVfx;

export interface ProjectedCombatUnitBadge {
  uid: string;
  name: string;
  kind: 'ship' | 'ark' | 'mine';
  hp: number;
  maxHp: number;
  shields: number;
  maxShields: number;
  color: string;
  isPlayer: boolean;
  selected: boolean;
  stunned: boolean;
  hasFired: boolean;
  x: number;
  y: number;
}

function shortestAngleDiff(from: number, to: number): number {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function facingToYaw(facing: number): number {
  // Hex dir 0 = +X -> yaw = +PI/2 (since ship/ark nose is +Z)
  const rad = (facing * Math.PI) / 3;
  return Math.atan2(Math.cos(rad), Math.sin(rad));
}

function evalQuadBezier(out: THREE.Vector3, p0: THREE.Vector3, p1: THREE.Vector3, p2: THREE.Vector3, t: number): void {
  const u = 1 - t;
  const uu = u * u;
  const tt = t * t;
  const twoUT = 2 * u * t;
  out.set(
    uu * p0.x + twoUT * p1.x + tt * p2.x,
    uu * p0.y + twoUT * p1.y + tt * p2.y,
    uu * p0.z + twoUT * p1.z + tt * p2.z
  );
}

function evalQuadBezierTangent(out: THREE.Vector3, p0: THREE.Vector3, p1: THREE.Vector3, p2: THREE.Vector3, t: number): void {
  const a = 2 * (1 - t);
  const b = 2 * t;
  out.set(
    a * (p1.x - p0.x) + b * (p2.x - p1.x),
    a * (p1.y - p0.y) + b * (p2.y - p1.y),
    a * (p1.z - p0.z) + b * (p2.z - p1.z)
  );
}

const sharedShardGeo = new THREE.DodecahedronGeometry(0.065, 0);
const sharedDebrisPlateGeo = new THREE.TetrahedronGeometry(0.085, 0);
const sharedWaveQuadGeo = new THREE.PlaneGeometry(2, 2);

/** Soft-feathered GLSL shockwave / ECM pulse shader (crisp leading Mach front + exponential inner falloff, zero flat hard-edged rings!) */
function createShockwaveShaderMaterial(hexColor: number, ringWidth = 0.22): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uColor: { value: new THREE.Color(hexColor) },
      uOpacity: { value: 0.9 },
      uWidth: { value: ringWidth },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uWidth;
      varying vec2 vUv;
      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r > 1.0) discard;
        float ang = atan(p.y, p.x);
        float shimmer = 0.86 + 0.14 * sin(ang * 12.0) * sin(ang * 7.0 + 1.3);
        float outerEdge = 1.0 - smoothstep(0.86, 1.0, r);
        float innerTail = smoothstep(max(0.0, 0.86 - uWidth), 0.88, r);
        float rimDist = (r - 0.87) * 26.0;
        float hotRim = exp(-(rimDist * rimDist));
        float intensity = (innerTail * innerTail * outerEdge * 0.65 + hotRim * outerEdge * 0.95) * shimmer;
        vec3 col = mix(uColor, vec3(1.0, 0.97, 0.9), hotRim * 0.65);
        gl_FragColor = vec4(col, clamp(intensity * uOpacity, 0.0, 1.0));
      }
    `,
  });
}

export class CombatScene {
  public readonly scene = new THREE.Scene();
  public readonly camera: THREE.PerspectiveCamera;
  public readonly controls: OrbitControls;

  private hexGroup = new THREE.Group();
  private unitGroup = new THREE.Group();
  private vfxGroup = new THREE.Group();
  private hexPickMeshes: THREE.Mesh[] = [];
  private unitVisuals = new Map<string, AnimatedUnitVisual>();
  private activeVfx: ActiveVfx[] = [];
  private pendingEvents: PendingCombatEvent[] = [];
  private raycaster = new THREE.Raycaster();
  private currentCombat: CombatState | null = null;
  private currentCombatId: string | null = null;
  private currentState: GameState | null = null;
  private cameraShake = 0;
  private flashLights: THREE.PointLight[] = [];

  private onHexClick: (hex: CombatHex) => void;

  constructor(canvas: HTMLCanvasElement, aspect: number, onHexClick: (hex: CombatHex) => void) {
    this.onHexClick = onHexClick;
    this.camera = new THREE.PerspectiveCamera(44, aspect, 0.1, 500);
    this.camera.position.set(0, 22.6, 23.8);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 8;
    this.controls.maxDistance = 52;
    this.controls.maxPolarAngle = Math.PI * 0.45;
    this.controls.enabled = false;

    buildSpaceEnvironment(this.scene, 2400);
    this.scene.add(this.hexGroup);
    this.scene.add(this.unitGroup);
    this.scene.add(this.vfxGroup);

    // Fixed pool of 3 reusable explosion PointLights (prevents Three.js PBR shader recompilation stalls!)
    for (let i = 0; i < 3; i++) {
      const l = new THREE.PointLight(0xff9b3d, 0, 18, 1.5);
      this.scene.add(l);
      this.flashLights.push(l);
    }
  }

  public setEnabled(enabled: boolean): void {
    this.controls.enabled = enabled;
  }

  public resetCamera(): void {
    this.controls.target.set(0, 0, 0);
    this.camera.position.set(0, 22.6, 23.8);
    this.controls.update();
  }

  private clearAllVisuals(): void {
    while (this.unitGroup.children.length > 0) this.unitGroup.remove(this.unitGroup.children[0]);
    while (this.vfxGroup.children.length > 0) this.vfxGroup.remove(this.vfxGroup.children[0]);
    this.unitVisuals.clear();
    this.activeVfx = [];
    this.pendingEvents = [];
    this.cameraShake = 0;
    for (const l of this.flashLights) l.intensity = 0;
  }

  public syncCombat(state: GameState, combat: CombatState): void {
    this.currentState = state;
    this.currentCombat = combat;

    if (this.currentCombatId !== combat.id) {
      this.currentCombatId = combat.id;
      this.clearAllVisuals();
    }

    while (this.hexGroup.children.length > 0) this.hexGroup.remove(this.hexGroup.children[0]);
    this.hexPickMeshes = [];

    const playerId = state.settings.playerFaction;
    const selected = combat.units.find((u) => u.uid === combat.selectedUnitUid && u.hp > 0) ?? null;
    const reachableSet = new Set<string>();
    if (!state.demoMode && selected && selected.factionId === playerId && combat.phase === 'player_turn') {
      for (const h of getReachableHexes(combat, selected)) {
        reachableSet.add(`${h.q},${h.r}`);
      }
    }

    const hexSize = 2.05;
    const hexes = allCombatHexes(combat.radius);

    // 1. Sleek whisper-thin holographic 2.5D Hex Board
    for (const h of hexes) {
      const pos = hexToWorld(h.q, h.r, hexSize);
      const key = `${h.q},${h.r}`;
      const occ = combat.units.find((u) => u.hp > 0 && !u.retreated && u.q === h.q && u.r === h.r);

      let fillCol = 0x0e1824;
      let fillOp = 0.025;
      let edgeCol = 0x2d4860;
      let edgeOp = 0.2;

      if (!state.demoMode && selected && selected.q === h.q && selected.r === h.r) {
        fillCol = 0xf5c663;
        fillOp = 0.14;
        edgeCol = 0xf5c663;
        edgeOp = 0.92;
      } else if (reachableSet.has(key)) {
        fillCol = 0x4fd1d9;
        fillOp = 0.07;
        edgeCol = 0x4fd1d9;
        edgeOp = 0.6;
      } else if (
        !state.demoMode &&
        selected &&
        selected.factionId === playerId &&
        !selected.hasFired &&
        occ &&
        occ.factionId !== playerId &&
        hexDistance(selected, occ) <= selected.range
      ) {
        fillCol = 0xe8644a;
        fillOp = 0.14;
        edgeCol = 0xf59d56;
        edgeOp = 0.95;
      } else if (occ && occ.kind === 'mine') {
        fillCol = 0xd9534f;
        fillOp = 0.055;
        edgeCol = 0xd9534f;
        edgeOp = 0.42;
      }

      const tileGeo = new THREE.CylinderGeometry(hexSize * 0.95, hexSize * 0.95, 0.02, 6);
      const tileMat = new THREE.MeshBasicMaterial({
        color: fillCol,
        transparent: true,
        opacity: fillOp,
        depthWrite: false,
      });
      const tile = new THREE.Mesh(tileGeo, tileMat);
      tile.position.set(pos.x, -0.05, pos.z);
      tile.userData = { q: h.q, r: h.r };
      this.hexGroup.add(tile);
      this.hexPickMeshes.push(tile);

      const edges = new THREE.EdgesGeometry(tileGeo);
      const line = new THREE.LineSegments(
        edges,
        new THREE.LineBasicMaterial({ color: edgeCol, transparent: true, opacity: edgeOp })
      );
      line.position.copy(tile.position);
      this.hexGroup.add(line);
    }

    // 2. Sync Persistent Animated 3D Units (Curved Banking Flight, Turning, Dynamic Thruster Plumes!)
    const tex = getHullTextures();
    const aliveIds = new Set<string>();
    const movingUnitIds = new Set<string>();

    for (const unit of combat.units) {
      if (unit.hp <= 0 || unit.retreated) continue;
      aliveIds.add(unit.uid);
      const pos = hexToWorld(unit.q, unit.r, hexSize);
      const baseY = unit.kind === 'ark' ? 0.52 : unit.kind === 'ship' ? 0.58 : 0.52;
      const desiredPos = new THREE.Vector3(pos.x, baseY, pos.z);
      const fCol = FACTIONS[unit.factionId].primaryColor;
      const fHex = new THREE.Color(fCol).getHex();

      let vis = this.unitVisuals.get(unit.uid);
      if (!vis) {
        const root = new THREE.Group();
        let shieldDome: THREE.Mesh | undefined;
        let shieldMat: THREE.ShaderMaterial | undefined;
        let thrusterCone: THREE.Mesh | undefined;
        let thrusterGlow: THREE.Sprite | undefined;
        let noseOffset = 1.15;
        let sternOffset = 1.05;

        if (unit.kind === 'ark') {
          const arkData = unit.sourceArkId ? state.arks.find((a) => a.id === unit.sourceArkId) : null;
          const arkMesh = arkData
            ? buildArk3DMesh(arkData, fCol, 0.46)
            : new THREE.Mesh(
                new THREE.OctahedronGeometry(1.5, 1),
                new THREE.MeshStandardMaterial({ color: fCol, metalness: 0.7, roughness: 0.3 })
              );
          root.add(arkMesh);

          shieldMat = createFresnelShieldMaterial(0x4fd1d9);
          shieldDome = new THREE.Mesh(new THREE.SphereGeometry(2.15, 32, 22), shieldMat);
          shieldDome.scale.set(1, 0.56, 1);
          shieldDome.position.y = 0.08;
          shieldDome.visible = unit.shields > 0;
          root.add(shieldDome);
          noseOffset = 1.75;
          sternOffset = 1.85;
        } else if (unit.kind === 'ship') {
          const shipMesh = buildShip3DMesh(unit.shipClassId ?? 'frigate', fCol);
          shipMesh.scale.setScalar(1.34);
          root.add(shipMesh);

          noseOffset = unit.shipClassId === 'siege' ? 1.85 : unit.shipClassId === 'carrier' ? 1.6 : 1.25;
          sternOffset = unit.shipClassId === 'siege' || unit.shipClassId === 'carrier' ? 1.55 : 1.18;

          // Dynamic glowing ion thruster plume behind stern (-Z) that flares up brightly during flight!
          const engineCol = unit.shipClassId === 'sweeper' || unit.shipClassId === 'ghost' ? 0x5ceeff : fHex;
          const coneGeo = new THREE.ConeGeometry(0.16, 0.95, 12, 1, true);
          coneGeo.rotateX(-Math.PI / 2); // Tip points backward (-Z)
          coneGeo.translate(0, 0, -0.45);
          thrusterCone = new THREE.Mesh(
            coneGeo,
            new THREE.MeshBasicMaterial({
              color: engineCol,
              transparent: true,
              opacity: 0.68,
              blending: THREE.AdditiveBlending,
              depthWrite: false,
              side: THREE.DoubleSide,
            })
          );
          thrusterCone.position.set(0, 0, -sternOffset);
          root.add(thrusterCone);

          thrusterGlow = new THREE.Sprite(
            new THREE.SpriteMaterial({
              map: tex.glowSprite,
              color: engineCol,
              transparent: true,
              opacity: 0.75,
              blending: THREE.AdditiveBlending,
              depthWrite: false,
            })
          );
          thrusterGlow.position.set(0, 0, -sternOffset - 0.12);
          thrusterGlow.scale.set(0.75, 0.75, 1);
          root.add(thrusterGlow);
        } else {
          const mCol =
            unit.mineDoctrine === 'emp'
              ? 0x4fd1d9
              : unit.mineDoctrine === 'flak'
                ? 0xf2b749
                : unit.mineDoctrine === 'mimic'
                  ? 0x9cb4c9
                  : 0xe8644a;
          const mineGrp = buildCombatMineMesh(unit.mineDoctrine ?? 'hunter', 1.28);
          const aura = new THREE.Mesh(
            new THREE.RingGeometry(0.66, 0.74, 32),
            new THREE.MeshBasicMaterial({ color: mCol, side: THREE.DoubleSide, transparent: true, opacity: 0.42 })
          );
          aura.rotation.x = -Math.PI / 2;
          aura.position.y = -0.28;
          mineGrp.add(aura);
          root.add(mineGrp);
          noseOffset = 0.4;
          sternOffset = 0.4;
        }

        const initYaw = unit.factionId === combat.attackerFactionId ? Math.PI / 2 : -Math.PI / 2;
        root.position.copy(desiredPos);
        root.rotation.y = initYaw;
        this.unitGroup.add(root);

        vis = {
          uid: unit.uid,
          kind: unit.kind,
          shipClassId: unit.shipClassId,
          factionId: unit.factionId,
          factionHex: fHex,
          root,
          curPos: desiredPos.clone(),
          startPos: desiredPos.clone(),
          ctrlPos: desiredPos.clone(),
          targetPos: desiredPos.clone(),
          moveT: 1,
          moveDuration: 0.65,
          curYaw: initYaw,
          targetYaw: initYaw,
          curRoll: 0,
          curPitch: 0,
          baseY,
          bobPhase: unit.q * 0.8 + unit.r * 1.3,
          noseOffset,
          sternOffset,
          hitShake: 0,
          shieldFlash: 0,
          trailTimer: 0,
          thrusterCone,
          thrusterGlow,
          shieldDome,
          shieldMat,
          dying: false,
          deathAge: 0,
        };
        this.unitVisuals.set(unit.uid, vis);
      } else {
        if (vis.shieldDome) {
          vis.shieldDome.visible = unit.shields > 0;
        }
        // Launch curved sweeping maneuver arc whenever hex position changed!
        const distSq = vis.targetPos.distanceToSquared(desiredPos);
        if (distSq > 0.02) {
          vis.startPos.copy(vis.curPos);
          vis.targetPos.copy(desiredPos);
          const moveDist = Math.max(0.1, vis.startPos.distanceTo(vis.targetPos));

          // Construct a curved Bezier control point pulled forward along current heading so the ship arcs & banks gracefully!
          const fwd = new THREE.Vector3(Math.sin(vis.curYaw), 0, Math.cos(vis.curYaw));
          const mid = new THREE.Vector3().addVectors(vis.startPos, vis.targetPos).multiplyScalar(0.5);
          const perp = new THREE.Vector3(-(vis.targetPos.z - vis.startPos.z), 0, vis.targetPos.x - vis.startPos.x);
          if (perp.lengthSq() > 1e-6) {
            perp.normalize();
          } else {
            perp.set(Math.cos(vis.curYaw), 0, -Math.sin(vis.curYaw));
          }
          const sideSign = fwd.dot(perp) >= 0 ? 1 : -1;
          const curveMag = unit.kind === 'ark' ? Math.min(0.85, moveDist * 0.16) : Math.min(2.1, moveDist * 0.34);
          vis.ctrlPos.copy(mid).addScaledVector(perp, sideSign * curveMag);
          vis.ctrlPos.y = baseY + (unit.kind === 'ship' ? 0.22 : 0);

          vis.moveT = 0;
          vis.moveDuration =
            unit.kind === 'ark' ? 0.92 : unit.kind === 'mine' ? 0.52 : Math.min(0.82, 0.48 + moveDist * 0.065);
          movingUnitIds.add(unit.uid);
        } else {
          const expectedYaw = facingToYaw(unit.facing);
          if (Math.abs(shortestAngleDiff(vis.targetYaw, expectedYaw)) > 0.35 && unit.kind !== 'mine') {
            vis.targetYaw = expectedYaw;
          }
        }
      }
    }

    // 3. Choreograph Combat Events (Stagger volleys so moving ships turn & sweep before firing!)
    const destroyedByEvent = new Set<string>();
    if (combat.recentEvents.length > 0) {
      let volleyIdx = 0;
      const actorFireDelay = new Map<string, number>();

      for (const ev of combat.recentEvents) {
        if (ev.type === 'move') continue;

        if (ev.type === 'fire') {
          const isMoving = movingUnitIds.has(ev.actorUid);
          // Let moving ships finish most of their curved banked sweep before unleashing fire!
          const delay = (isMoving ? 0.44 : 0.04) + volleyIdx * 0.12;
          actorFireDelay.set(ev.targetUid ?? '', delay + (ev.weaponKind === 'railgun' ? 0.24 : 0.18));
          this.pendingEvents.push({ ev, delay });
          volleyIdx += 1;
        } else if (ev.type === 'ecm_sweep') {
          const isMoving = movingUnitIds.has(ev.actorUid);
          this.pendingEvents.push({ ev, delay: isMoving ? 0.45 : 0.05 });
        } else if (ev.type === 'mine_burst') {
          const isMoving = movingUnitIds.has(ev.actorUid);
          const delay = (isMoving ? 0.36 : 0.06) + volleyIdx * 0.14;
          actorFireDelay.set(ev.targetUid ?? '', delay + 0.05);
          this.pendingEvents.push({ ev, delay });
          volleyIdx += 1;
        } else if (ev.type === 'destroy') {
          destroyedByEvent.add(ev.actorUid);
          const syncedDelay = actorFireDelay.get(ev.actorUid) ?? 0.18;
          this.pendingEvents.push({ ev, delay: syncedDelay });
        }
      }
      combat.recentEvents = [];
    }

    // Mark destroyed/retreated units without an explicit or pending destroy event (e.g. ECM-cleared mines)
    for (const [uid, vis] of this.unitVisuals.entries()) {
      const hasPendingDestroy = this.pendingEvents.some((p) => p.ev.type === 'destroy' && p.ev.actorUid === uid);
      if (!aliveIds.has(uid) && !vis.dying && !destroyedByEvent.has(uid) && !hasPendingDestroy) {
        vis.dying = true;
        vis.deathAge = 0;
      }
    }
  }

  private getUnitLiveWorldPos(uid: string | undefined, fallbackHex: CombatHex | undefined, hexSize = 2.05): THREE.Vector3 {
    if (uid) {
      const vis = this.unitVisuals.get(uid);
      if (vis) return vis.curPos.clone();
    }
    if (fallbackHex) {
      const p = hexToWorld(fallbackHex.q, fallbackHex.r, hexSize);
      return new THREE.Vector3(p.x, 0.62, p.z);
    }
    return new THREE.Vector3(0, 0.62, 0);
  }

  private executeCombatEvent(ev: CombatActionEvent): void {
    const hexSize = 2.05;

    if (ev.type === 'fire' && ev.from && ev.to) {
      const actorVis = this.unitVisuals.get(ev.actorUid);
      const targetVis = ev.targetUid ? this.unitVisuals.get(ev.targetUid) : undefined;

      const actorCenter = this.getUnitLiveWorldPos(ev.actorUid, ev.from, hexSize);
      const targetPos = this.getUnitLiveWorldPos(ev.targetUid, ev.to, hexSize);

      // Immediately rotate the firing ship smoothly toward its target!
      const shotDir = new THREE.Vector3().subVectors(targetPos, actorCenter);
      const shotDist = Math.max(0.1, shotDir.length());
      shotDir.divideScalar(shotDist);
      if (actorVis) {
        actorVis.targetYaw = Math.atan2(shotDir.x, shotDir.z);
      }

      // Compute muzzle world point at the ship's bow along firing vector
      const noseDist = actorVis ? actorVis.noseOffset * 0.88 : 0.85;
      const muzzlePos = actorCenter.clone().addScaledVector(shotDir, Math.min(noseDist, shotDist * 0.4));
      const impactPos = targetPos.clone().addScaledVector(shotDir, -0.45);
      const incomingNormal = shotDir.clone().negate();

      const isRailgun = ev.weaponKind === 'railgun';
      const isCapitalBeam = actorVis?.kind === 'ark' || actorVis?.shipClassId === 'carrier';
      const factionHex = actorVis?.factionHex ?? 0x52e5f0;

      const onHit = () => {
        if (targetVis) targetVis.hitShake = isRailgun ? 0.55 : 0.3;
        if (ev.shieldHit) {
          if (targetVis) targetVis.shieldFlash = 1.0;
          this.spawnShieldImpact(impactPos, incomingNormal, isRailgun ? 1.35 : 0.92);
          this.spawnSparkStreaks(impactPos, incomingNormal, 0x62f2ff, isRailgun ? 28 : 16, 6.5, 0.52);
        } else {
          if (isRailgun) {
            this.cameraShake = Math.max(this.cameraShake, 0.28);
            this.spawnExplosion(impactPos, 1.08, 0xffd278, 0xe84824, 14);
            this.spawnSparkStreaks(impactPos, incomingNormal, 0xffe49e, 38, 9.2, 0.82);
          } else {
            this.cameraShake = Math.max(this.cameraShake, 0.12);
            this.spawnHullImpact(impactPos, incomingNormal, isCapitalBeam ? 1.05 : 0.72);
          }
        }
      };

      // Muzzle ignition flare + spark burst
      this.spawnMuzzleFlare(muzzlePos, isRailgun ? 0xffe094 : 0x7ef7ff, isRailgun ? 2.1 : 1.25);
      this.spawnSparkStreaks(muzzlePos, shotDir, isRailgun ? 0xffd878 : 0x7ef7ff, isRailgun ? 14 : 7, 4.5, 0.22);

      if (isRailgun) {
        // Hyper-velocity Siege Railgun kinetic slug with Mach shock-rings!
        this.spawnTravelingProjectile(muzzlePos, impactPos, 0xffd46e, 0.21, true, onHit);
      } else if (isCapitalBeam) {
        // Continuous scorching dual-core capital energy lance!
        this.spawnDualBeam(muzzlePos, impactPos, factionHex, 0.44);
        onHit();
      } else {
        // Rapid-fire 3-bolt plasma salvo from twin bow cannons!
        const combatId = this.currentCombatId;
        const right = new THREE.Vector3(-shotDir.z, 0, shotDir.x);
        for (let b = 0; b < 3; b++) {
          const lateral = (b % 2 === 0 ? 1 : -1) * 0.22;
          const bStart = muzzlePos.clone().addScaledVector(right, lateral);
          const bEnd = impactPos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.35, (Math.random() - 0.5) * 0.25, (Math.random() - 0.5) * 0.35));
          const boltDelay = b * 0.055;
          window.setTimeout(() => {
            if (this.currentCombatId === combatId && combatId !== null) {
              this.spawnTravelingProjectile(bStart, bEnd, 0x62f4ff, 0.16, false, b === 1 ? onHit : () => {
                this.spawnSparkStreaks(bEnd, incomingNormal, ev.shieldHit ? 0x62f2ff : 0xffbd66, 10, 5.2, 0.35);
              });
            }
          }, boltDelay * 1000);
        }
      }
    } else if (ev.type === 'ecm_sweep' && ev.from) {
      const p = this.getUnitLiveWorldPos(ev.actorUid, ev.from, hexSize);
      this.spawnRingWave(p, 0x4fd1d9, 11.2, 0.92);
      this.spawnRingWave(p, 0xb2fbff, 7.6, 0.65);
      this.spawnSparkStreaks(p, null, 0x66f4ff, 34, 8.2, 0.72);
    } else if (ev.type === 'mine_burst' && ev.to) {
      const p = this.getUnitLiveWorldPos(ev.targetUid, ev.to, hexSize);
      const targetVis = ev.targetUid ? this.unitVisuals.get(ev.targetUid) : undefined;
      if (targetVis) targetVis.hitShake = 0.62;
      this.cameraShake = Math.max(this.cameraShake, 0.36);
      this.spawnExplosion(p, 1.42, 0xffd27a, 0xe84422, 18);
      this.spawnSparkStreaks(p, null, 0xffb354, 52, 10.5, 1.05);
    } else if (ev.type === 'destroy' && ev.to) {
      const vis = this.unitVisuals.get(ev.actorUid);
      const p = this.getUnitLiveWorldPos(ev.actorUid, ev.to, hexSize);
      if (vis && !vis.dying) {
        vis.dying = true;
        vis.deathAge = 0;
      }
      const isArk = vis?.kind === 'ark';
      this.cameraShake = Math.max(this.cameraShake, isArk ? 0.68 : 0.46);
      this.spawnExplosion(p, isArk ? 2.35 : 1.72, 0xfff0c4, 0xdc3e1c, isArk ? 26 : 20);
      this.spawnSparkStreaks(p, null, 0xffcf6b, isArk ? 78 : 58, 12.0, 1.25);
    }
  }

  private spawnMuzzleFlare(pos: THREE.Vector3, hexColor: number, scale: number): void {
    const tex = getHullTextures();
    const spr = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: tex.flareTex,
        color: hexColor,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    spr.position.copy(pos);
    spr.scale.set(scale * 1.4, scale * 0.85, 1);
    this.vfxGroup.add(spr);
    this.activeVfx.push({ kind: 'trail', sprite: spr, startScale: scale * 1.4, age: 0, duration: 0.16 });
  }

  private spawnIonTrail(pos: THREE.Vector3, hexColor: number, scale: number): void {
    const tex = getHullTextures();
    const spr = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: tex.glowSprite,
        color: hexColor,
        transparent: true,
        opacity: 0.62,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    spr.position.copy(pos);
    spr.scale.set(scale, scale, 1);
    this.vfxGroup.add(spr);
    this.activeVfx.push({ kind: 'trail', sprite: spr, startScale: scale, age: 0, duration: 0.42 });
  }

  private spawnDualBeam(p1: THREE.Vector3, p2: THREE.Vector3, sheathHex: number, duration: number): void {
    const dir = new THREE.Vector3().subVectors(p2, p1);
    const len = dir.length();
    if (len < 0.05) return;
    const mid = new THREE.Vector3().copy(p1).addScaledVector(dir, 0.5);
    const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());

    const group = new THREE.Group();
    const core = new THREE.Mesh(
      new THREE.CylinderGeometry(0.038, 0.038, len, 8),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 1.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const sheath = new THREE.Mesh(
      new THREE.CylinderGeometry(0.13, 0.13, len, 10),
      new THREE.MeshBasicMaterial({
        color: sheathHex,
        transparent: true,
        opacity: 0.68,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const outerGlow = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.24, len, 10),
      new THREE.MeshBasicMaterial({
        color: sheathHex,
        transparent: true,
        opacity: 0.24,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    group.add(core, sheath, outerGlow);
    group.position.copy(mid);
    group.quaternion.copy(quat);

    this.vfxGroup.add(group);
    this.activeVfx.push({ kind: 'beam', group, age: 0, duration });
  }

  private spawnTravelingProjectile(
    start: THREE.Vector3,
    end: THREE.Vector3,
    hexColor: number,
    duration: number,
    isRailgun: boolean,
    onArrive: () => void
  ): void {
    const tex = getHullTextures();
    const dir = new THREE.Vector3().subVectors(end, start);
    if (dir.lengthSq() > 1e-6) dir.normalize();
    else dir.set(0, 0, 1);
    const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);

    const group = new THREE.Group();
    const coreLen = isRailgun ? 1.85 : 1.05;
    const coreRad = isRailgun ? 0.065 : 0.04;
    const bolt = new THREE.Mesh(
      new THREE.CylinderGeometry(coreRad * 0.65, coreRad * 1.15, coreLen, 10),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.98,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const sheath = new THREE.Mesh(
      new THREE.CylinderGeometry(coreRad * 1.5, coreRad * 2.2, coreLen * 1.12, 10),
      new THREE.MeshBasicMaterial({
        color: hexColor,
        transparent: true,
        opacity: 0.65,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const flare = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: tex.flareTex,
        color: hexColor,
        transparent: true,
        opacity: 0.94,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    flare.scale.set(isRailgun ? 1.8 : 0.95, isRailgun ? 1.1 : 0.65, 1);
    group.add(bolt, sheath, flare);
    group.position.copy(start);
    group.quaternion.copy(quat);

    this.vfxGroup.add(group);
    this.activeVfx.push({
      kind: 'projectile',
      group,
      start: start.clone(),
      end: end.clone(),
      age: 0,
      duration,
      isRailgun,
      trailTimer: 0,
      onArrive,
      arrived: false,
    });
  }

  /** Localized electric-cyan shield deflection ripple when shields absorb incoming fire */
  private spawnShieldImpact(pos: THREE.Vector3, normalDir: THREE.Vector3, scale: number): void {
    const tex = getHullTextures();
    const group = new THREE.Group();
    group.position.copy(pos);

    const norm = normalDir.clone();
    if (norm.lengthSq() > 1e-6) norm.normalize();
    else norm.set(0, 0, 1);
    const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), norm);
    group.quaternion.copy(quat);

    // Curved impact shell cap facing incoming beam
    const domeGeo = new THREE.SphereGeometry(0.62 * scale, 22, 14, 0, Math.PI * 2, 0, Math.PI * 0.42);
    domeGeo.rotateX(Math.PI / 2);
    const dome = new THREE.Mesh(
      domeGeo,
      new THREE.MeshBasicMaterial({
        color: 0x62f2ff,
        transparent: true,
        opacity: 0.78,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    group.add(dome);

    const ring = new THREE.Mesh(sharedWaveQuadGeo, createShockwaveShaderMaterial(0x96f7ff, 0.28));
    ring.scale.setScalar(0.55 * scale);
    group.add(ring);

    const flare = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: tex.flareTex,
        color: 0x8ef8ff,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    flare.scale.set(1.85 * scale, 1.0 * scale, 1);
    group.add(flare);

    this.vfxGroup.add(group);
    this.activeVfx.push({ kind: 'shield_impact', group, dome, ring, flare, age: 0, duration: 0.44 });
  }

  /** High-contrast armor impact flash + directional molten spall streaks + compact fire/smoke burst */
  private spawnHullImpact(pos: THREE.Vector3, reflectDir: THREE.Vector3, scale: number): void {
    this.spawnExplosion(pos, 0.56 * scale, 0xff9b38, 0x8f1a06, 6);
    this.spawnSparkStreaks(pos, reflectDir, 0xffd87a, Math.round(24 * scale), 8.0, 0.58);
  }

  /** AAA 5-layer volumetric detonation: PointLight + Anamorphic Flash + Dark Scorched Smoke + Turbulent Volcanic Fireball + Sleek 3D Titanium Splinters + Soft GLSL Shockwave */
  private spawnExplosion(
    pos: THREE.Vector3,
    scale: number,
    hotHex: number,
    coolHex: number,
    shardCount = 16
  ): void {
    const tex = getHullTextures();
    const group = new THREE.Group();
    group.position.copy(pos);

    // Layer 1: Borrow dimmest light from fixed 3-PointLight pool (zero shader recompiles!)
    let lightIndex = 0;
    let lowest = Infinity;
    for (let i = 0; i < this.flashLights.length; i++) {
      if (this.flashLights[i].intensity < lowest) {
        lowest = this.flashLights[i].intensity;
        lightIndex = i;
      }
    }
    const pooledLight = this.flashLights[lightIndex];
    if (pooledLight) {
      pooledLight.position.copy(pos);
      pooledLight.distance = 16 * scale;
      pooledLight.intensity = 20 * scale;
    }

    // Layer 2: Crisp Anamorphic Starburst Flash (snaps bright in 0.04s then contracts rapidly so volcanic fire shines!)
    const flare = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: tex.flareTex,
        color: 0xfff2cc,
        transparent: true,
        opacity: 1.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    flare.scale.set(0.4, 0.4, 1);
    group.add(flare);

    // Layer 3 & 4: High-Contrast Dark Billowing Smoke Plumes + Rotating Turbulent Volcanic Plasma Fireballs
    const puffs: FireballPuff[] = [];
    const hotColor = new THREE.Color(0xfff4d6);
    const midColor = new THREE.Color(hotHex).lerp(new THREE.Color(0xff6412), 0.55);
    const coolColor = new THREE.Color(coolHex).lerp(new THREE.Color(0x6b0e02), 0.5);

    // 3a. Dark scorched billowing smoke clouds (NormalBlending for dramatic photographic contrast behind bright flames!)
    const smokeCount = Math.max(7, Math.round(12 * scale));
    for (let i = 0; i < smokeCount; i++) {
      const mat = new THREE.SpriteMaterial({
        map: tex.smokeTex,
        color: new THREE.Color(0x1f1916),
        transparent: true,
        opacity: 0,
        blending: THREE.NormalBlending,
        depthWrite: false,
      });
      mat.rotation = Math.random() * Math.PI * 2;
      const spr = new THREE.Sprite(mat);
      const ang = Math.random() * Math.PI * 2;
      const elev = (Math.random() - 0.5) * Math.PI * 0.65;
      const spd = (0.35 + Math.random() * 1.55) * scale;
      const vel = new THREE.Vector3(
        Math.cos(ang) * Math.cos(elev) * spd,
        Math.sin(elev) * spd * 0.55,
        Math.sin(ang) * Math.cos(elev) * spd
      );
      group.add(spr);
      puffs.push({
        sprite: spr,
        vel,
        rotSpeed: (Math.random() - 0.5) * 1.1,
        startScale: (0.72 + Math.random() * 0.55) * scale,
        endScale: (2.65 + Math.random() * 1.65) * scale,
        delay: 0.02 + Math.random() * 0.12,
        life: 0.95 + Math.random() * 0.52,
        isSmoke: true,
        hotColor,
        midColor,
        coolColor,
      });
    }

    // 3b. Turbulent fiery volcanic plasma plumes (domain-warped fBM texture!)
    const fireCount = Math.max(12, Math.round(18 * scale));
    for (let i = 0; i < fireCount; i++) {
      const mat = new THREE.SpriteMaterial({
        map: tex.fireballTex,
        color: hotColor.clone(),
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      mat.rotation = Math.random() * Math.PI * 2;
      const spr = new THREE.Sprite(mat);
      const ang = Math.random() * Math.PI * 2;
      const elev = (Math.random() - 0.5) * Math.PI * 0.72;
      const spd = (0.42 + Math.random() * 2.15) * scale;
      const vel = new THREE.Vector3(
        Math.cos(ang) * Math.cos(elev) * spd,
        Math.sin(elev) * spd * 0.65,
        Math.sin(ang) * Math.cos(elev) * spd
      );
      group.add(spr);
      puffs.push({
        sprite: spr,
        vel,
        rotSpeed: (Math.random() - 0.5) * 2.6,
        startScale: (0.52 + Math.random() * 0.48) * scale,
        endScale: (2.15 + Math.random() * 1.65) * scale,
        delay: i === 0 ? 0 : Math.random() * 0.14,
        life: 0.5 + Math.random() * 0.5,
        isSmoke: false,
        hotColor,
        midColor,
        coolColor,
      });
    }

    // Layer 5: Sleek Tumbling 3D Charred Titanium Hull Splinters!
    const shards: DebrisShard[] = [];
    for (let i = 0; i < shardCount; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: 0x262e38,
        emissive: new THREE.Color(0xff6b1c),
        emissiveIntensity: 1.85,
        metalness: 0.9,
        roughness: 0.32,
      });
      const mesh = new THREE.Mesh(i % 2 === 0 ? sharedShardGeo : sharedDebrisPlateGeo, mat);
      mesh.scale.set(
        (0.45 + Math.random() * 0.7) * Math.min(1.3, scale),
        (0.18 + Math.random() * 0.3) * Math.min(1.3, scale),
        (0.65 + Math.random() * 0.95) * Math.min(1.3, scale)
      );
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const spd = (2.8 + Math.random() * 6.2) * Math.sqrt(scale);
      const vel = new THREE.Vector3(
        Math.sin(phi) * Math.cos(theta) * spd,
        Math.cos(phi) * spd * 0.55 + 0.45,
        Math.sin(phi) * Math.sin(theta) * spd
      );
      const rotVel = new THREE.Vector3(
        (Math.random() - 0.5) * 16,
        (Math.random() - 0.5) * 16,
        (Math.random() - 0.5) * 16
      );
      group.add(mesh);
      shards.push({ mesh, mat, vel, rotVel });
    }

    // Layer 6: Soft Feathered GLSL Mach Shockwave + Faint Inner Plasma Wave (zero flat hard rings!)
    const shockRing = new THREE.Mesh(sharedWaveQuadGeo, createShockwaveShaderMaterial(0xff9a3c, 0.2));
    shockRing.rotation.set(-Math.PI / 2 + (Math.random() - 0.5) * 0.25, (Math.random() - 0.5) * 0.25, 0);
    group.add(shockRing);

    const innerRing = new THREE.Mesh(sharedWaveQuadGeo, createShockwaveShaderMaterial(0xffe8b8, 0.14));
    innerRing.rotation.copy(shockRing.rotation);
    group.add(innerRing);

    this.vfxGroup.add(group);
    this.activeVfx.push({
      kind: 'explosion',
      group,
      puffs,
      shards,
      flare,
      maxFlareScale: 3.3 * scale,
      lightIndex,
      maxLightIntensity: 20 * scale,
      shockRing,
      innerRing,
      maxRingScale: 3.4 * scale,
      age: 0,
      duration: 1.5,
    });
  }

  /** High-velocity needle-sharp glowing spark streaks (velocity-elongated line segments, zero blurry round dots!) */
  private spawnSparkStreaks(
    pos: THREE.Vector3,
    biasDir: THREE.Vector3 | null,
    hexColor: number,
    count: number,
    speed: number,
    duration: number
  ): void {
    const heads = new Float32Array(count * 3);
    const velocities = new Float32Array(count * 3);
    const linePos = new Float32Array(count * 6);

    for (let i = 0; i < count; i++) {
      heads[i * 3] = pos.x;
      heads[i * 3 + 1] = pos.y;
      heads[i * 3 + 2] = pos.z;

      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const spd = speed * (0.4 + Math.random() * 0.95);
      let vx = Math.sin(phi) * Math.cos(theta) * spd;
      let vy = Math.cos(phi) * spd * 0.65;
      let vz = Math.sin(phi) * Math.sin(theta) * spd;

      if (biasDir) {
        vx = vx * 0.68 + biasDir.x * spd * 0.82;
        vy = vy * 0.68 + biasDir.y * spd * 0.82;
        vz = vz * 0.68 + biasDir.z * spd * 0.82;
      }

      velocities[i * 3] = vx;
      velocities[i * 3 + 1] = vy;
      velocities[i * 3 + 2] = vz;

      linePos[i * 6] = pos.x;
      linePos[i * 6 + 1] = pos.y;
      linePos[i * 6 + 2] = pos.z;
      linePos[i * 6 + 3] = pos.x - vx * 0.045;
      linePos[i * 6 + 4] = pos.y - vy * 0.045;
      linePos[i * 6 + 5] = pos.z - vz * 0.045;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(linePos, 3));
    const mat = new THREE.LineBasicMaterial({
      color: hexColor,
      transparent: true,
      opacity: 1.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const lines = new THREE.LineSegments(geo, mat);
    this.vfxGroup.add(lines);
    this.activeVfx.push({
      kind: 'streaks',
      lines,
      heads,
      velocities,
      tailScale: 0.055,
      age: 0,
      duration,
    });
  }

  private spawnRingWave(pos: THREE.Vector3, hexColor: number, maxScale: number, duration: number): void {
    const mesh = new THREE.Mesh(sharedWaveQuadGeo, createShockwaveShaderMaterial(hexColor, 0.24));
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.copy(pos);
    this.vfxGroup.add(mesh);
    this.activeVfx.push({ kind: 'ring', mesh, age: 0, duration, maxScale: maxScale * 0.52 });
  }

  public onClick(ndcX: number, ndcY: number): void {
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    const hits = this.raycaster.intersectObjects(this.hexPickMeshes, false);
    if (hits.length > 0) {
      const u = hits[0].object.userData;
      this.onHexClick({ q: u.q as number, r: u.r as number });
    }
  }

  public getProjectedUnitBadges(width: number, height: number): ProjectedCombatUnitBadge[] {
    if (!this.currentCombat || !this.currentState) return [];
    const playerId = this.currentState.settings.playerFaction;
    const v = new THREE.Vector3();
    const out: ProjectedCombatUnitBadge[] = [];

    for (const u of this.currentCombat.units) {
      if (u.hp <= 0 || u.retreated) continue;
      const vis = this.unitVisuals.get(u.uid);
      const wx = vis ? vis.curPos.x : hexToWorld(u.q, u.r, 2.05).x;
      const wz = vis ? vis.curPos.z : hexToWorld(u.q, u.r, 2.05).z;
      v.set(wx, u.kind === 'ark' ? 2.15 : 1.4, wz).project(this.camera);
      if (v.z > 1) continue;
      out.push({
        uid: u.uid,
        name: u.name,
        kind: u.kind,
        hp: u.hp,
        maxHp: u.maxHp,
        shields: u.shields,
        maxShields: u.maxShields,
        color: FACTIONS[u.factionId].primaryColor,
        isPlayer: u.factionId === playerId,
        selected: this.currentCombat.selectedUnitUid === u.uid,
        stunned: u.empStunnedTurns > 0,
        hasFired: u.hasFired,
        x: (v.x * 0.5 + 0.5) * width,
        y: (-v.y * 0.5 + 0.5) * height,
      });
    }
    return out;
  }

  public update(dt: number, elapsed: number): void {
    this.controls.update();
    const safeDt = Math.min(dt, 0.05);

    // 0. Process choreographed combat event delays so ships sweep & turn before firing!
    for (let i = this.pendingEvents.length - 1; i >= 0; i--) {
      this.pendingEvents[i].delay -= safeDt;
      if (this.pendingEvents[i].delay <= 0) {
        const item = this.pendingEvents.splice(i, 1)[0];
        this.executeCombatEvent(item.ev);
      }
    }

    // Subtle cinematic camera shake on big explosions / railgun hits
    if (this.cameraShake > 0.005) {
      this.camera.position.x += (Math.random() - 0.5) * this.cameraShake * 0.65;
      this.camera.position.y += (Math.random() - 0.5) * this.cameraShake * 0.45;
      this.cameraShake *= Math.max(0, 1 - safeDt * 7.5);
    }

    const tangent = new THREE.Vector3();

    // 1. Animate all persistent 3D units: curved Bezier flight, banking turns, dynamic engine plumes & ion trails!
    for (const [uid, vis] of this.unitVisuals.entries()) {
      if (vis.dying) {
        vis.deathAge += safeDt;
        const t = vis.deathAge / 0.52;
        if (t >= 1) {
          this.unitGroup.remove(vis.root);
          this.unitVisuals.delete(uid);
          continue;
        }
        vis.root.rotation.z += safeDt * 3.8;
        vis.root.rotation.x += safeDt * 2.4;
        vis.root.position.y -= safeDt * 0.55;
        vis.root.scale.setScalar(Math.max(0.01, 1 - t * 0.94));
        continue;
      }

      vis.root.visible = true;
      const isMoving = vis.moveT < 1;

      if (isMoving) {
        const dur = Math.max(0.1, vis.moveDuration);
        vis.moveT = Math.min(1, vis.moveT + safeDt / dur);
        const ease =
          vis.moveT < 0.5 ? 4 * vis.moveT * vis.moveT * vis.moveT : 1 - Math.pow(Math.max(0, -2 * vis.moveT + 2), 3) / 2;
        evalQuadBezier(vis.curPos, vis.startPos, vis.ctrlPos, vis.targetPos, ease);

        // Continuously align ship nose tangent to the curved flight arc!
        evalQuadBezierTangent(tangent, vis.startPos, vis.ctrlPos, vis.targetPos, Math.min(0.98, ease));
        if (Math.hypot(tangent.x, tangent.z) > 0.05) {
          vis.targetYaw = Math.atan2(tangent.x, tangent.z);
        }

        // Emit luminous curved ion-trail wake behind moving warships!
        if (vis.kind === 'ship') {
          vis.trailTimer += safeDt;
          if (vis.trailTimer >= 0.036) {
            vis.trailTimer = 0;
            const sternPos = new THREE.Vector3(
              vis.curPos.x - Math.sin(vis.curYaw) * vis.sternOffset,
              vis.curPos.y,
              vis.curPos.z - Math.cos(vis.curYaw) * vis.sternOffset
            );
            this.spawnIonTrail(sternPos, vis.factionHex, 0.48);
          }
        }
      }

      // Smooth yaw turning + expressive 35° banking roll into the turn!
      const yawDiff = shortestAngleDiff(vis.curYaw, vis.targetYaw);
      const turnRate = vis.kind === 'ark' ? 2.6 : 8.4;
      const stepYaw = yawDiff * Math.min(1, safeDt * turnRate);
      vis.curYaw += stepYaw;

      const targetRoll = vis.kind === 'ship' ? THREE.MathUtils.clamp(-yawDiff * 0.72, -0.62, 0.62) : 0;
      vis.curRoll += (targetRoll - vis.curRoll) * Math.min(1, safeDt * 7.2);

      const targetPitch = isMoving && vis.kind === 'ship' ? Math.sin(vis.moveT * Math.PI) * 0.14 : 0;
      vis.curPitch += (targetPitch - vis.curPitch) * Math.min(1, safeDt * 6.5);

      // Dynamic thruster plume surge when maneuvering!
      if (vis.thrusterCone && vis.thrusterGlow) {
        const surge = isMoving ? 1.25 + Math.sin(vis.moveT * Math.PI) * 0.95 : 0.68 + Math.sin(elapsed * 9.0 + vis.bobPhase) * 0.14;
        vis.thrusterCone.scale.set(isMoving ? 1.08 : 0.82, isMoving ? 1.08 : 0.82, surge);
        (vis.thrusterCone.material as THREE.MeshBasicMaterial).opacity = isMoving ? 0.86 : 0.44;
        const gs = isMoving ? 1.0 : 0.58;
        vis.thrusterGlow.scale.set(gs, gs, 1);
        (vis.thrusterGlow.material as THREE.SpriteMaterial).opacity = isMoving ? 0.84 : 0.45;
      }

      // Living zero-G micro-hover & figure-8 patrol drift so idle ships feel weightless & alive!
      const hoverY = Math.sin(elapsed * (vis.kind === 'mine' ? 2.6 : 1.7) + vis.bobPhase) * (vis.kind === 'mine' ? 0.14 : 0.09);
      const driftX = !isMoving && vis.kind === 'ship' ? Math.sin(elapsed * 0.9 + vis.bobPhase) * 0.11 : 0;
      const driftZ = !isMoving && vis.kind === 'ship' ? Math.cos(elapsed * 0.75 + vis.bobPhase) * 0.09 : 0;

      let sx = 0;
      let sz = 0;
      if (vis.hitShake > 0.01) {
        sx = (Math.random() - 0.5) * vis.hitShake * 0.45;
        sz = (Math.random() - 0.5) * vis.hitShake * 0.45;
        vis.hitShake *= Math.max(0, 1 - safeDt * 6.5);
      }

      vis.root.position.set(vis.curPos.x + driftX + sx, vis.curPos.y + hoverY, vis.curPos.z + driftZ + sz);
      if (vis.kind === 'mine') {
        vis.root.rotation.y = elapsed * 1.65 + vis.bobPhase;
      } else {
        vis.root.rotation.order = 'YXZ';
        vis.root.rotation.y = vis.curYaw;
        vis.root.rotation.x = vis.curPitch;
        vis.root.rotation.z = vis.curRoll;
      }

      if (vis.shieldMat) {
        vis.shieldMat.uniforms.uTime.value = elapsed;
        if (vis.shieldFlash > 0.005) {
          vis.shieldFlash = Math.max(0, vis.shieldFlash - safeDt * 2.4);
          vis.shieldMat.uniforms.uHitFlash.value = vis.shieldFlash;
        } else {
          vis.shieldMat.uniforms.uHitFlash.value = 0;
        }
      }
    }

    // 2. Animate Multi-Stage Volumetric Explosions, Shield Ripples, Bolts, Debris Shards & Spark Streaks!
    for (let i = this.activeVfx.length - 1; i >= 0; i--) {
      const fx = this.activeVfx[i];
      fx.age += safeDt;
      const t = fx.age / fx.duration;

      if (fx.kind === 'projectile') {
        const pt = Math.min(1, t);
        fx.group.position.lerpVectors(fx.start, fx.end, pt);

        // Railgun sheds supersonic shockwave smoke/ember puffs along its wake!
        if (fx.isRailgun) {
          fx.trailTimer += safeDt;
          if (fx.trailTimer >= 0.025) {
            fx.trailTimer = 0;
            this.spawnIonTrail(fx.group.position, 0xffd278, 0.72);
          }
        }

        if (pt >= 1 && !fx.arrived) {
          fx.arrived = true;
          fx.onArrive?.();
          this.vfxGroup.remove(fx.group);
          this.activeVfx.splice(i, 1);
        }
        continue;
      }

      if (t >= 1) {
        if (fx.kind === 'streaks') this.vfxGroup.remove(fx.lines);
        else if (fx.kind === 'ring') this.vfxGroup.remove(fx.mesh);
        else if (fx.kind === 'trail') this.vfxGroup.remove(fx.sprite);
        else this.vfxGroup.remove(fx.group);
        this.activeVfx.splice(i, 1);
        continue;
      }

      const remT = Math.max(0, 1 - t);

      if (fx.kind === 'trail') {
        const s = fx.startScale * (1 + t * 0.45);
        fx.sprite.scale.set(s, s * (fx.duration < 0.2 ? 0.6 : 1), 1);
        (fx.sprite.material as THREE.SpriteMaterial).opacity = remT * remT * 0.72;
      } else if (fx.kind === 'beam') {
        const fade = Math.pow(remT, 1.45);
        fx.group.traverse((c) => {
          const m = (c as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
          if (m) m.opacity = fade * 0.95;
        });
      } else if (fx.kind === 'ring') {
        const ease = 1 - Math.pow(remT, 3);
        const s = 0.4 + ease * fx.maxScale;
        fx.mesh.scale.set(s, s, 1);
        (fx.mesh.material as THREE.ShaderMaterial).uniforms.uOpacity.value = Math.pow(remT, 1.35) * 0.85;
      } else if (fx.kind === 'shield_impact') {
        const ease = 1 - Math.pow(remT, 2.5);
        const s = 0.7 + ease * 1.15;
        fx.dome.scale.setScalar(s);
        (fx.dome.material as THREE.MeshBasicMaterial).opacity = remT * 0.75;
        const rs = 0.5 + ease * 1.55;
        fx.ring.scale.set(rs, rs, 1);
        (fx.ring.material as THREE.ShaderMaterial).uniforms.uOpacity.value = Math.pow(remT, 1.35) * 0.92;
        const fs = Math.max(0.01, 1 - t * 2.4);
        fx.flare.scale.set(1.9 * fs, 0.95 * fs, 1);
        (fx.flare.material as THREE.SpriteMaterial).opacity = Math.max(0, 1 - t * 2.6);
      } else if (fx.kind === 'streaks') {
        const attr = fx.lines.geometry.getAttribute('position') as THREE.BufferAttribute;
        const arr = attr.array as Float32Array;
        const drag = Math.pow(0.14, safeDt);
        const count = fx.heads.length / 3;
        for (let k = 0; k < count; k++) {
          const i3 = k * 3;
          const i6 = k * 6;
          fx.heads[i3] += fx.velocities[i3] * safeDt;
          fx.heads[i3 + 1] += fx.velocities[i3 + 1] * safeDt;
          fx.heads[i3 + 2] += fx.velocities[i3 + 2] * safeDt;

          fx.velocities[i3] *= drag;
          fx.velocities[i3 + 1] *= drag;
          fx.velocities[i3 + 2] *= drag;

          arr[i6] = fx.heads[i3];
          arr[i6 + 1] = fx.heads[i3 + 1];
          arr[i6 + 2] = fx.heads[i3 + 2];
          arr[i6 + 3] = fx.heads[i3] - fx.velocities[i3] * fx.tailScale;
          arr[i6 + 4] = fx.heads[i3 + 1] - fx.velocities[i3 + 1] * fx.tailScale;
          arr[i6 + 5] = fx.heads[i3 + 2] - fx.velocities[i3 + 2] * fx.tailScale;
        }
        attr.needsUpdate = true;
        (fx.lines.material as THREE.LineBasicMaterial).opacity = Math.pow(remT, 1.25);
      } else if (fx.kind === 'explosion') {
        // 1. Dynamic pooled PointLight bright spike & crisp decay
        const pooled = this.flashLights[fx.lightIndex];
        if (pooled) {
          pooled.intensity = fx.maxLightIntensity * Math.pow(Math.max(0, 1 - t * 1.45), 2.1);
        }

        // 2. Tight Anamorphic Optical Starburst Core Flash (brief crisp snap in first 16%)
        const flareT = Math.min(1, t / 0.16);
        const flareRem = Math.max(0, 1 - (flareT - 0.25) / 0.75);
        const flareEnv = flareT < 0.25 ? flareT / 0.25 : flareRem * flareRem;
        fx.flare.visible = flareEnv > 0.002;
        fx.flare.scale.set(
          fx.maxFlareScale * (0.4 + 0.85 * flareEnv),
          fx.maxFlareScale * 0.45 * (0.4 + 0.85 * flareEnv),
          1
        );
        (fx.flare.material as THREE.SpriteMaterial).opacity = flareEnv * 0.92;

        // 3. Soft Feathered GLSL Mach Shockwaves (crisp leading edge, smooth feathered falloff!)
        const ringT = Math.min(1, t * 1.45);
        const ringRem = Math.max(0, 1 - ringT);
        const ringEase = 1 - Math.pow(ringRem, 3);
        const rs = 0.45 + ringEase * fx.maxRingScale;
        fx.shockRing.scale.set(rs, rs, 1);
        (fx.shockRing.material as THREE.ShaderMaterial).uniforms.uOpacity.value = Math.pow(ringRem, 1.35) * 0.82;

        const innerT = Math.min(1, t * 2.15);
        const innerRem = Math.max(0, 1 - innerT);
        const innerS = 0.35 + (1 - Math.pow(innerRem, 2.5)) * fx.maxRingScale * 0.65;
        fx.innerRing.scale.set(innerS, innerS, 1);
        (fx.innerRing.material as THREE.ShaderMaterial).uniforms.uOpacity.value = Math.pow(innerRem, 1.5) * 0.68;

        // 4. Turbulent Volcanic Fireball Plumes & Deep Charcoal Smoke Clouds
        const puffDrag = Math.pow(0.24, safeDt);
        for (const p of fx.puffs) {
          const mat = p.sprite.material as THREE.SpriteMaterial;
          const pAge = fx.age - p.delay;
          if (pAge <= 0 || pAge >= p.life) {
            p.sprite.visible = false;
            mat.opacity = 0;
            continue;
          }
          p.sprite.visible = true;
          const pt = THREE.MathUtils.clamp(pAge / p.life, 0, 1);
          p.sprite.position.addScaledVector(p.vel, safeDt);
          p.vel.multiplyScalar(puffDrag);

          mat.rotation += p.rotSpeed * safeDt;

          const easeOut = 1 - Math.pow(Math.max(0, 1 - pt), 2.2);
          const sc = THREE.MathUtils.lerp(p.startScale, p.endScale, easeOut);
          p.sprite.scale.set(sc, sc, 1);

          if (p.isSmoke) {
            const smokeTail = Math.max(0, 1 - (pt - 0.18) / 0.82);
            const smokeAlpha = pt < 0.18 ? (pt / 0.18) * 0.8 : Math.pow(smokeTail, 1.3) * 0.8;
            mat.opacity = smokeAlpha;
          } else {
            const fireTail = Math.max(0, 1 - (pt - 0.12) / 0.88);
            const fireAlpha = pt < 0.12 ? pt / 0.12 : Math.pow(fireTail, 1.45);
            mat.opacity = fireAlpha * 0.92;
            if (pt < 0.22) {
              mat.color.copy(p.hotColor).lerp(p.midColor, pt / 0.22);
            } else {
              mat.color.copy(p.midColor).lerp(p.coolColor, Math.min(1, (pt - 0.22) / 0.78));
            }
          }
        }

        // 5. Sleek Tumbling 3D Titanium Hull Splinters cooling rapidly from molten orange to charred dark steel!
        const shardDrag = Math.pow(0.42, safeDt);
        for (const s of fx.shards) {
          s.mesh.position.addScaledVector(s.vel, safeDt);
          s.vel.multiplyScalar(shardDrag);
          s.mesh.rotation.x += s.rotVel.x * safeDt;
          s.mesh.rotation.y += s.rotVel.y * safeDt;
          s.mesh.rotation.z += s.rotVel.z * safeDt;
          s.mat.emissiveIntensity = Math.max(0, 1.85 * Math.pow(remT, 2.1));
          const shrink = t > 0.72 ? Math.max(0.01, 1 - (t - 0.72) / 0.28) : 1;
          s.mesh.visible = shrink > 0.02;
          if (t > 0.72) s.mesh.scale.multiplyScalar(Math.pow(0.2, safeDt));
        }
      }
    }
  }

  public resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }
}
