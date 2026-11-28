import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { FACTIONS } from '../game/data/factions.ts';
import { allCombatHexes, getReachableHexes, hexDistance, hexToWorld } from '../game/engine/combatEngine.ts';
import type { CombatActionEvent, CombatHex, CombatState, GameState } from '../game/types.ts';
import {
  buildArk3DMesh,
  buildShip3DMesh,
  buildSpaceEnvironment,
  createFresnelShieldMaterial,
} from './ProceduralMeshes.ts';

interface ActiveVfx {
  obj: THREE.Object3D;
  age: number;
  duration: number;
  kind: 'beam' | 'ring' | 'burst';
}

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

export class CombatScene {
  public readonly scene = new THREE.Scene();
  public readonly camera: THREE.PerspectiveCamera;
  public readonly controls: OrbitControls;

  private hexGroup = new THREE.Group();
  private unitGroup = new THREE.Group();
  private vfxGroup = new THREE.Group();
  private hexPickMeshes: THREE.Mesh[] = [];
  private activeVfx: ActiveVfx[] = [];
  private raycaster = new THREE.Raycaster();
  private currentCombat: CombatState | null = null;
  private currentState: GameState | null = null;

  private onHexClick: (hex: CombatHex) => void;

  constructor(canvas: HTMLCanvasElement, aspect: number, onHexClick: (hex: CombatHex) => void) {
    this.onHexClick = onHexClick;
    this.camera = new THREE.PerspectiveCamera(44, aspect, 0.1, 500);
    this.camera.position.set(0, 22, 20);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 10;
    this.controls.maxDistance = 42;
    this.controls.maxPolarAngle = Math.PI * 0.45;
    this.controls.enabled = false;

    buildSpaceEnvironment(this.scene, 1400);
    this.scene.add(this.hexGroup);
    this.scene.add(this.unitGroup);
    this.scene.add(this.vfxGroup);
  }

  public setEnabled(enabled: boolean): void {
    this.controls.enabled = enabled;
  }

  public resetCamera(): void {
    this.controls.target.set(0, 0, 0);
    this.camera.position.set(0, 22, 20);
    this.controls.update();
  }

  public syncCombat(state: GameState, combat: CombatState): void {
    this.currentState = state;
    this.currentCombat = combat;

    while (this.hexGroup.children.length > 0) this.hexGroup.remove(this.hexGroup.children[0]);
    while (this.unitGroup.children.length > 0) this.unitGroup.remove(this.unitGroup.children[0]);
    this.hexPickMeshes = [];

    const playerId = state.settings.playerFaction;
    const selected = combat.units.find((u) => u.uid === combat.selectedUnitUid && u.hp > 0) ?? null;
    const reachableSet = new Set<string>();
    if (selected && selected.factionId === playerId && combat.phase === 'player_turn') {
      for (const h of getReachableHexes(combat, selected)) {
        reachableSet.add(`${h.q},${h.r}`);
      }
    }

    const hexSize = 2.05;
    const hexes = allCombatHexes(combat.radius);

    // 1. Render crisp 2.5D Hex Board
    for (const h of hexes) {
      const pos = hexToWorld(h.q, h.r, hexSize);
      const key = `${h.q},${h.r}`;
      const occ = combat.units.find((u) => u.hp > 0 && !u.retreated && u.q === h.q && u.r === h.r);

      let fillCol = 0x162230;
      let fillOp = 0.16;
      let edgeCol = 0x35536b;
      let edgeOp = 0.42;

      if (selected && selected.q === h.q && selected.r === h.r) {
        fillCol = 0xf5c663;
        fillOp = 0.34;
        edgeCol = 0xf5c663;
        edgeOp = 0.95;
      } else if (reachableSet.has(key)) {
        fillCol = 0x4fd1d9;
        fillOp = 0.24;
        edgeCol = 0x4fd1d9;
        edgeOp = 0.85;
      } else if (
        selected &&
        selected.factionId === playerId &&
        !selected.hasFired &&
        occ &&
        occ.factionId !== playerId &&
        hexDistance(selected, occ) <= selected.range
      ) {
        fillCol = 0xe8644a;
        fillOp = 0.32;
        edgeCol = 0xf5a65b;
        edgeOp = 0.95;
      } else if (occ && occ.kind === 'mine') {
        fillCol = 0xd9534f;
        fillOp = 0.18;
        edgeCol = 0xd9534f;
        edgeOp = 0.65;
      }

      const tileGeo = new THREE.CylinderGeometry(hexSize * 0.94, hexSize * 0.94, 0.05, 6);
      const tileMat = new THREE.MeshBasicMaterial({
        color: fillCol,
        transparent: true,
        opacity: fillOp,
      });
      const tile = new THREE.Mesh(tileGeo, tileMat);
      tile.position.set(pos.x, -0.04, pos.z);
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

    // 2. Render 3D Arks, Strike Fleet Ships, and Individual Autonomous Smart Mines
    for (const unit of combat.units) {
      if (unit.hp <= 0 || unit.retreated) continue;
      const pos = hexToWorld(unit.q, unit.r, hexSize);
      const fCol = FACTIONS[unit.factionId].primaryColor;

      if (unit.kind === 'ark') {
        const arkData = unit.sourceArkId ? state.arks.find((a) => a.id === unit.sourceArkId) : null;
        const arkMesh = arkData
          ? buildArk3DMesh(arkData, fCol, 0.48)
          : new THREE.Mesh(
              new THREE.OctahedronGeometry(1.5, 1),
              new THREE.MeshStandardMaterial({ color: fCol, metalness: 0.7, roughness: 0.3 })
            );
        arkMesh.position.set(pos.x, 0.35, pos.z);
        arkMesh.rotation.y = -(unit.facing * Math.PI) / 3 + Math.PI / 2;
        this.unitGroup.add(arkMesh);

        // Volumetric GLSL Fresnel energy shield dome around shielded Ark
        if (unit.shields > 0) {
          const shieldMat = createFresnelShieldMaterial(0x4fd1d9);
          const dome = new THREE.Mesh(new THREE.SphereGeometry(2.05, 28, 20), shieldMat);
          dome.scale.set(1, 0.58, 1);
          dome.position.set(pos.x, 0.45, pos.z);
          dome.userData = { isShieldDome: true, shaderMat: shieldMat };
          this.unitGroup.add(dome);
        }
      } else if (unit.kind === 'ship') {
        const shipMesh = buildShip3DMesh(unit.shipClassId ?? 'frigate', fCol);
        shipMesh.scale.setScalar(1.05);
        shipMesh.position.set(pos.x, 0.45, pos.z);
        shipMesh.rotation.y = -(unit.facing * Math.PI) / 3 + Math.PI / 2;
        shipMesh.userData = { bobPhase: unit.q * 0.7 + unit.r * 1.1 };
        this.unitGroup.add(shipMesh);
      } else if (unit.kind === 'mine') {
        const mCol =
          unit.mineDoctrine === 'emp'
            ? 0x4fd1d9
            : unit.mineDoctrine === 'flak'
              ? 0xf2b749
              : unit.mineDoctrine === 'mimic'
                ? 0x9cb4c9
                : 0xe8644a;
        const mineGrp = new THREE.Group();
        const body = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.42, 0),
          new THREE.MeshStandardMaterial({ color: 0x1d2633, metalness: 0.85, roughness: 0.3 })
        );
        const core = new THREE.Mesh(
          new THREE.SphereGeometry(0.24, 10, 10),
          new THREE.MeshStandardMaterial({ color: mCol, emissive: mCol, emissiveIntensity: 1.8 })
        );
        const aura = new THREE.Mesh(
          new THREE.RingGeometry(0.55, 0.68, 20),
          new THREE.MeshBasicMaterial({ color: mCol, side: THREE.DoubleSide, transparent: true, opacity: 0.55 })
        );
        aura.rotation.x = -Math.PI / 2;
        mineGrp.add(body, core, aura);
        mineGrp.position.set(pos.x, 0.42, pos.z);
        mineGrp.userData = { isMine: true, bobPhase: unit.q + unit.r * 1.3 };
        this.unitGroup.add(mineGrp);
      }
    }

    // 3. Spawn Animated VFX for recent events
    if (combat.recentEvents.length > 0) {
      for (const ev of combat.recentEvents) {
        this.spawnEventVfx(ev, hexSize);
      }
      combat.recentEvents = [];
    }
  }

  private spawnEventVfx(ev: CombatActionEvent, hexSize: number): void {
    if (ev.type === 'fire' && ev.from && ev.to) {
      const a = hexToWorld(ev.from.q, ev.from.r, hexSize);
      const b = hexToWorld(ev.to.q, ev.to.r, hexSize);
      const p1 = new THREE.Vector3(a.x, 0.55, a.z);
      const p2 = new THREE.Vector3(b.x, 0.55, b.z);
      const dir = new THREE.Vector3().subVectors(p2, p1);
      const len = dir.length();
      const col = ev.weaponKind === 'railgun' ? 0xf5c663 : 0x4fd1d9;
      const beam = new THREE.Mesh(
        new THREE.CylinderGeometry(ev.weaponKind === 'railgun' ? 0.14 : 0.08, ev.weaponKind === 'railgun' ? 0.14 : 0.08, len, 8),
        new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.95 })
      );
      beam.position.copy(p1).addScaledVector(dir, 0.5);
      beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      this.vfxGroup.add(beam);
      this.activeVfx.push({ obj: beam, age: 0, duration: 0.45, kind: 'beam' });

      // Impact flash
      const flash = new THREE.Mesh(
        new THREE.SphereGeometry(0.55, 12, 10),
        new THREE.MeshBasicMaterial({ color: 0xffb347, transparent: true, opacity: 0.95 })
      );
      flash.position.copy(p2);
      this.vfxGroup.add(flash);
      this.activeVfx.push({ obj: flash, age: 0, duration: 0.45, kind: 'burst' });
    } else if (ev.type === 'ecm_sweep' && ev.from) {
      const a = hexToWorld(ev.from.q, ev.from.r, hexSize);
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.4, 0.72, 48),
        new THREE.MeshBasicMaterial({ color: 0x4fd1d9, side: THREE.DoubleSide, transparent: true, opacity: 0.92 })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(a.x, 0.35, a.z);
      this.vfxGroup.add(ring);
      this.activeVfx.push({ obj: ring, age: 0, duration: 0.85, kind: 'ring' });
    } else if ((ev.type === 'mine_burst' || ev.type === 'destroy') && ev.to) {
      const b = hexToWorld(ev.to.q, ev.to.r, hexSize);
      const burst = new THREE.Mesh(
        new THREE.SphereGeometry(0.7, 14, 12),
        new THREE.MeshBasicMaterial({ color: 0xe8644a, transparent: true, opacity: 0.95 })
      );
      burst.position.set(b.x, 0.55, b.z);
      this.vfxGroup.add(burst);
      this.activeVfx.push({ obj: burst, age: 0, duration: 0.65, kind: 'burst' });
    }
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
      const pos = hexToWorld(u.q, u.r, 2.05);
      v.set(pos.x, u.kind === 'ark' ? 2.1 : 1.35, pos.z).project(this.camera);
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

    for (const child of this.unitGroup.children) {
      const u = child.userData;
      if (u.isShieldDome && u.shaderMat) {
        (u.shaderMat as THREE.ShaderMaterial).uniforms.uTime.value = elapsed;
      } else if (u.isMine) {
        child.rotation.y = elapsed * 1.8 + (u.bobPhase as number);
        child.position.y = 0.42 + Math.sin(elapsed * 2.4 + (u.bobPhase as number)) * 0.14;
      } else if (typeof u.bobPhase === 'number') {
        child.position.y = 0.45 + Math.sin(elapsed * 1.7 + u.bobPhase) * 0.08;
      }
    }

    // Update animated VFX
    for (let i = this.activeVfx.length - 1; i >= 0; i--) {
      const fx = this.activeVfx[i];
      fx.age += dt;
      const t = fx.age / fx.duration;
      if (t >= 1) {
        this.vfxGroup.remove(fx.obj);
        this.activeVfx.splice(i, 1);
        continue;
      }
      const mesh = fx.obj as THREE.Mesh;
      const mat = mesh.material as THREE.MeshBasicMaterial;
      if (fx.kind === 'ring') {
        const s = 1 + t * 9.5;
        mesh.scale.set(s, s, 1);
        mat.opacity = (1 - t) * 0.9;
      } else if (fx.kind === 'burst') {
        const s = 1 + t * 2.4;
        mesh.scale.setScalar(s);
        mat.opacity = (1 - t) * 0.92;
      } else {
        mat.opacity = (1 - t) * 0.95;
      }
    }
  }

  public resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }
}
