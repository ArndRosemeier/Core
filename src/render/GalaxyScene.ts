import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { FACTIONS } from '../game/data/factions.ts';
import { computeArkStats } from '../game/engine/arkGrid.ts';
import { getSystemsWithinJumps } from '../game/engine/galaxyGen.ts';
import type { GameState, StarSystem } from '../game/types.ts';
import {
  animateMineSwarm,
  buildArk3DMesh,
  buildMineSwarmGroup,
  buildShip3DMesh,
  buildSpaceEnvironment,
  createSolarStarMaterial,
  getHullTextures,
} from './ProceduralMeshes.ts';

export interface ProjectedStarLabel {
  id: string;
  name: string;
  x: number;
  y: number;
  selected: boolean;
  ownerColor: string | null;
  hasArk: boolean;
  hasPlayerFleet: boolean;
  hasGhost: boolean;
  hasEnemy: boolean;
  feature: string;
}

export class GalaxyScene {
  public readonly scene = new THREE.Scene();
  public readonly camera: THREE.PerspectiveCamera;
  public readonly controls: OrbitControls;

  private dynamicGroup = new THREE.Group();
  private starPickMeshes: THREE.Mesh[] = [];
  private starShaders: THREE.ShaderMaterial[] = [];
  private mineSwarms: THREE.Group[] = [];
  private selectionRing: THREE.Mesh;
  private hoverRing: THREE.Mesh;
  private raycaster = new THREE.Raycaster();
  private hoveredSystemId: string | null = null;
  private currentState: GameState | null = null;

  private onSelectSystem: (systemId: string) => void;
  private onRightClickSystem: (systemId: string) => void;

  constructor(
    canvas: HTMLCanvasElement,
    aspect: number,
    onSelectSystem: (systemId: string) => void,
    onRightClickSystem: (systemId: string) => void
  ) {
    this.onSelectSystem = onSelectSystem;
    this.onRightClickSystem = onRightClickSystem;

    this.camera = new THREE.PerspectiveCamera(46, aspect, 0.2, 600);
    this.camera.position.set(0, 38, 42);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 14;
    this.controls.maxDistance = 95;
    this.controls.maxPolarAngle = Math.PI * 0.44;
    this.controls.minPolarAngle = 0.2;
    this.controls.enabled = false;

    buildSpaceEnvironment(this.scene, 2400);

    // Subtle galactic tabletop reference disk (2.5D shallow-relief readability)
    const diskRingRadii = [12, 24, 36, 48];
    for (const r of diskRingRadii) {
      const geo = new THREE.RingGeometry(r - 0.05, r + 0.05, 80);
      const mat = new THREE.MeshBasicMaterial({
        color: 0x3b5870,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.16,
      });
      const ring = new THREE.Mesh(geo, mat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = -3.4;
      this.scene.add(ring);
    }

    this.selectionRing = new THREE.Mesh(
      new THREE.RingGeometry(1.75, 2.02, 40),
      new THREE.MeshBasicMaterial({ color: 0xf5c663, side: THREE.DoubleSide, transparent: true, opacity: 0.9 })
    );
    this.selectionRing.rotation.x = -Math.PI / 2;
    this.selectionRing.visible = false;
    this.scene.add(this.selectionRing);

    this.hoverRing = new THREE.Mesh(
      new THREE.RingGeometry(1.5, 1.7, 36),
      new THREE.MeshBasicMaterial({ color: 0x4fd1d9, side: THREE.DoubleSide, transparent: true, opacity: 0.65 })
    );
    this.hoverRing.rotation.x = -Math.PI / 2;
    this.hoverRing.visible = false;
    this.scene.add(this.hoverRing);

    this.scene.add(this.dynamicGroup);
  }

  public setEnabled(enabled: boolean): void {
    this.controls.enabled = enabled;
  }

  public focusSystem(sys: StarSystem): void {
    this.controls.target.set(sys.x, 0, sys.z);
    this.camera.position.set(sys.x + 12, 28, sys.z + 26);
    this.controls.update();
  }

  public syncState(state: GameState): void {
    this.currentState = state;
    while (this.dynamicGroup.children.length > 0) {
      this.dynamicGroup.remove(this.dynamicGroup.children[0]);
    }
    this.starPickMeshes = [];
    this.starShaders = [];
    this.mineSwarms = [];
    const tex = getHullTextures();

    const byId = new Map(state.systems.map((s) => [s.id, s]));
    const playerId = state.settings.playerFaction;

    // 1. Jump Lanes
    const lanePositions: number[] = [];
    const seen = new Set<string>();
    for (const s of state.systems) {
      for (const linkId of s.links) {
        const key = s.id < linkId ? `${s.id}|${linkId}` : `${linkId}|${s.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const o = byId.get(linkId);
        if (!o) continue;
        lanePositions.push(s.x, s.y, s.z, o.x, o.y, o.z);
      }
    }
    const laneGeo = new THREE.BufferGeometry();
    laneGeo.setAttribute('position', new THREE.Float32BufferAttribute(lanePositions, 3));
    const laneMat = new THREE.LineBasicMaterial({ color: 0x3b637c, transparent: true, opacity: 0.45 });
    this.dynamicGroup.add(new THREE.LineSegments(laneGeo, laneMat));

    // 2. Highlight Harvester / Supply Web for player Arks
    const playerHarvesterSystems = new Set<string>();
    for (const ark of state.arks) {
      if (ark.factionId !== playerId) continue;
      const stats = computeArkStats(ark, state.factions[playerId]);
      const reach = getSystemsWithinJumps(state.systems, ark.systemId, stats.harvesterRange);
      reach.forEach((id) => playerHarvesterSystems.add(id));
    }

    // 3. Render Animated GLSL Solar-Plasma Star Systems + Coronas
    const dropPositions: number[] = [];
    for (const sys of state.systems) {
      const explored = sys.exploredBy.includes(playerId);
      const starMat = createSolarStarMaterial(sys.starColor);
      this.starShaders.push(starMat);

      const starMesh = new THREE.Mesh(new THREE.SphereGeometry(sys.starSize * 0.72, 24, 18), starMat);
      starMesh.position.set(sys.x, sys.y, sys.z);
      this.dynamicGroup.add(starMesh);

      const corona = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: tex.glowSprite,
          color: new THREE.Color(sys.starColor),
          transparent: true,
          opacity: explored ? 0.65 : 0.35,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      corona.position.set(sys.x, sys.y, sys.z);
      corona.scale.setScalar(sys.starSize * 3.8);
      this.dynamicGroup.add(corona);

      // Generous invisible click sphere
      const pick = new THREE.Mesh(
        new THREE.SphereGeometry(1.75, 10, 10),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      pick.position.set(sys.x, sys.y, sys.z);
      pick.userData = { systemId: sys.id };
      this.dynamicGroup.add(pick);
      this.starPickMeshes.push(pick);

      // Vertical drop-stick to tabletop reference plane (-3.4)
      dropPositions.push(sys.x, sys.y - sys.starSize * 0.72, sys.z, sys.x, -3.4, sys.z);

      // Harvester ownership ring or Relic halo
      if (sys.harvesterOwner) {
        const ownerCol = new THREE.Color(FACTIONS[sys.harvesterOwner].primaryColor);
        const ownerRing = new THREE.Mesh(
          new THREE.RingGeometry(1.18, 1.38, 32),
          new THREE.MeshBasicMaterial({ color: ownerCol, side: THREE.DoubleSide, transparent: true, opacity: 0.72 })
        );
        ownerRing.rotation.x = -Math.PI / 2;
        ownerRing.position.set(sys.x, sys.y - 0.1, sys.z);
        this.dynamicGroup.add(ownerRing);
      } else if (sys.feature === 'cradle_relic' || sys.feature === 'ancient_wreck') {
        const relicRing = new THREE.Mesh(
          new THREE.RingGeometry(1.05, 1.2, 6),
          new THREE.MeshBasicMaterial({
            color: sys.feature === 'cradle_relic' ? 0xffe27a : 0x4fd1d9,
            side: THREE.DoubleSide,
            transparent: true,
            opacity: 0.55,
          })
        );
        relicRing.rotation.x = -Math.PI / 2;
        relicRing.position.set(sys.x, sys.y, sys.z);
        this.dynamicGroup.add(relicRing);
      }

      // Harvester range indicator on tabletop disk (thin holographic ring)
      if (playerHarvesterSystems.has(sys.id)) {
        const hDisk = new THREE.Mesh(
          new THREE.RingGeometry(1.18, 1.3, 36),
          new THREE.MeshBasicMaterial({ color: 0x4fd1d9, transparent: true, opacity: 0.34, side: THREE.DoubleSide })
        );
        hDisk.rotation.x = -Math.PI / 2;
        hDisk.position.set(sys.x, -3.36, sys.z);
        this.dynamicGroup.add(hDisk);
      }

      // Sensor Relay pulsing outer ring
      if (sys.sensorRelayOwners.includes(playerId)) {
        const sRing = new THREE.Mesh(
          new THREE.RingGeometry(2.15, 2.26, 36),
          new THREE.MeshBasicMaterial({ color: 0x4fd1d9, side: THREE.DoubleSide, transparent: true, opacity: 0.45 })
        );
        sRing.rotation.x = -Math.PI / 2;
        sRing.position.set(sys.x, sys.y, sys.z);
        this.dynamicGroup.add(sRing);
      }
    }

    const dropGeo = new THREE.BufferGeometry();
    dropGeo.setAttribute('position', new THREE.Float32BufferAttribute(dropPositions, 3));
    this.dynamicGroup.add(
      new THREE.LineSegments(dropGeo, new THREE.LineBasicMaterial({ color: 0x3b5870, transparent: true, opacity: 0.25 }))
    );

    // 4. Render 3D Miniature World-Arks & Smart-Mine Halos
    for (const ark of state.arks) {
      const origin = byId.get(ark.systemId);
      if (!origin) continue;
      const fCol = FACTIONS[ark.factionId].primaryColor;
      const arkMini = buildArk3DMesh(ark, fCol, 0.22);
      arkMini.scale.setScalar(0.85);

      let px = origin.x + 1.65;
      let py = origin.y + 0.55;
      let pz = origin.z + 1.15;

      if (ark.targetSystemId) {
        const dest = byId.get(ark.targetSystemId);
        if (dest) {
          const t = Math.min(0.92, Math.max(0.12, ark.moveProgress));
          px = THREE.MathUtils.lerp(origin.x, dest.x, t);
          py = THREE.MathUtils.lerp(origin.y, dest.y, t) + 0.6;
          pz = THREE.MathUtils.lerp(origin.z, dest.z, t);
          arkMini.lookAt(dest.x, dest.y + 0.6, dest.z);

          // Dotted amber trajectory line
          const trajGeo = new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(px, py, pz),
            new THREE.Vector3(dest.x, dest.y + 0.3, dest.z),
          ]);
          this.dynamicGroup.add(
            new THREE.Line(trajGeo, new THREE.LineBasicMaterial({ color: new THREE.Color(fCol), transparent: true, opacity: 0.85 }))
          );
        }
      }

      arkMini.position.set(px, py, pz);
      this.dynamicGroup.add(arkMini);

      const swarm = buildMineSwarmGroup(Math.max(5, ark.minesCurrent), ark.mineDoctrine, 1.35);
      swarm.scale.setScalar(0.72);
      swarm.position.set(px, py, pz);
      this.dynamicGroup.add(swarm);
      this.mineSwarms.push(swarm);
    }

    // 5. Render 3D Strike Fleets & Cloaked Ghost Runners
    for (const flt of state.fleets) {
      if (!state.demoMode && flt.isCloaked && flt.factionId !== playerId && !flt.spottedBy.includes(playerId)) continue;
      const sys = byId.get(flt.systemId);
      if (!sys) continue;
      const fCol = FACTIONS[flt.factionId].primaryColor;
      const leadClass = flt.ships[0]?.classId ?? 'frigate';
      const shipMesh = buildShip3DMesh(leadClass, fCol);
      shipMesh.scale.setScalar(0.82);

      const angleOffset = flt.factionId === playerId ? -0.9 : (flt.factionId.charCodeAt(0) % 5) * 1.15;
      const offsetDist = flt.isCloaked ? 2.15 : 1.55;
      shipMesh.position.set(
        sys.x + Math.cos(angleOffset) * offsetDist,
        sys.y + (flt.isCloaked ? 1.15 : 0.25),
        sys.z + Math.sin(angleOffset) * offsetDist
      );
      this.dynamicGroup.add(shipMesh);

      // Planned fleet route line (show player routes, or all faction routes in Spectator Demo Mode!)
      if ((flt.factionId === playerId || state.demoMode) && flt.path.length > 0) {
        const pts = [new THREE.Vector3(sys.x, sys.y + 0.25, sys.z)];
        for (const pid of flt.path) {
          const ps = byId.get(pid);
          if (ps) pts.push(new THREE.Vector3(ps.x, ps.y + 0.25, ps.z));
        }
        const routeGeo = new THREE.BufferGeometry().setFromPoints(pts);
        this.dynamicGroup.add(
          new THREE.Line(
            routeGeo,
            new THREE.LineBasicMaterial({
              color: state.demoMode ? new THREE.Color(fCol) : 0x4fd1d9,
              transparent: true,
              opacity: state.demoMode ? 0.65 : 0.9,
            })
          )
        );
      }
    }

    // Update Selection Ring
    const selSys = state.selectedSystemId ? byId.get(state.selectedSystemId) : null;
    if (selSys) {
      this.selectionRing.position.set(selSys.x, selSys.y, selSys.z);
      this.selectionRing.visible = true;
    } else {
      this.selectionRing.visible = false;
    }
  }

  public onPointerMove(ndcX: number, ndcY: number): string | null {
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    const hits = this.raycaster.intersectObjects(this.starPickMeshes, false);
    if (hits.length > 0) {
      const sid = hits[0].object.userData.systemId as string;
      this.hoveredSystemId = sid;
      this.hoverRing.position.copy(hits[0].object.position);
      this.hoverRing.visible = true;
      return sid;
    }
    this.hoveredSystemId = null;
    this.hoverRing.visible = false;
    return null;
  }

  public onClick(ndcX: number, ndcY: number, isRightClick = false): void {
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    const hits = this.raycaster.intersectObjects(this.starPickMeshes, false);
    if (hits.length > 0) {
      const sid = hits[0].object.userData.systemId as string;
      if (isRightClick) this.onRightClickSystem(sid);
      else this.onSelectSystem(sid);
    }
  }

  public getProjectedLabels(width: number, height: number): ProjectedStarLabel[] {
    if (!this.currentState) return [];
    const state = this.currentState;
    const playerId = state.settings.playerFaction;
    const v = new THREE.Vector3();
    const out: ProjectedStarLabel[] = [];

    for (const sys of state.systems) {
      v.set(sys.x, sys.y + 1.05, sys.z).project(this.camera);
      if (v.z > 1) continue;
      const x = (v.x * 0.5 + 0.5) * width;
      const y = (-v.y * 0.5 + 0.5) * height;
      if (x < -80 || x > width + 80 || y < -40 || y > height + 40) continue;

      out.push({
        id: sys.id,
        name: sys.name,
        x,
        y,
        selected: state.selectedSystemId === sys.id || this.hoveredSystemId === sys.id,
        ownerColor: sys.harvesterOwner ? FACTIONS[sys.harvesterOwner].primaryColor : null,
        hasArk: state.arks.some((a) => a.systemId === sys.id),
        hasPlayerFleet: state.fleets.some((f) => f.systemId === sys.id && f.factionId === playerId && !f.isCloaked),
        hasGhost: state.fleets.some((f) => f.systemId === sys.id && f.factionId === playerId && f.isCloaked),
        hasEnemy:
          state.fleets.some((f) => f.systemId === sys.id && f.factionId !== playerId && !f.isCloaked) ||
          state.arks.some((a) => a.systemId === sys.id && a.factionId !== playerId),
        feature: sys.feature,
      });
    }
    return out;
  }

  public update(_dt: number, elapsed: number): void {
    this.controls.update();
    for (const sh of this.starShaders) {
      sh.uniforms.uTime.value = elapsed;
    }
    if (this.selectionRing.visible) {
      this.selectionRing.rotation.z = elapsed * 0.65;
    }
    for (const s of this.mineSwarms) {
      animateMineSwarm(s, elapsed);
    }
  }

  public resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }
}
