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

interface AnimatedMapVessel {
  id: string;
  kind: 'ark' | 'fleet';
  root: THREE.Group;
  mineSwarm?: THREE.Group;
  curPos: THREE.Vector3;
  startPos: THREE.Vector3;
  targetPos: THREE.Vector3;
  moveT: number;
  moveDuration: number;
  curYaw: number;
  targetYaw: number;
  curRoll: number;
  orbitCenter: THREE.Vector3;
  orbitRadius: number;
  orbitAngle: number;
  orbitSpeed: number;
  isOrbiting: boolean;
  signature: string;
}

function shortestAngleDiff(from: number, to: number): number {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export class GalaxyScene {
  public readonly scene = new THREE.Scene();
  public readonly camera: THREE.PerspectiveCamera;
  public readonly controls: OrbitControls;

  private dynamicGroup = new THREE.Group();
  private vesselGroup = new THREE.Group();
  private vessels = new Map<string, AnimatedMapVessel>();
  private starPickMeshes: THREE.Mesh[] = [];
  private starShaders: THREE.ShaderMaterial[] = [];
  private selectionRing: THREE.Mesh;
  private hoverRing: THREE.Mesh;
  private raycaster = new THREE.Raycaster();
  private hoveredSystemId: string | null = null;
  private currentState: GameState | null = null;
  private currentCampaignSeed: number | null = null;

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
    this.scene.add(this.vesselGroup);
  }

  public setEnabled(enabled: boolean): void {
    this.controls.enabled = enabled;
  }

  public focusSystem(sys: StarSystem): void {
    this.controls.target.set(sys.x, 0, sys.z);
    this.camera.position.set(sys.x + 12, 28, sys.z + 26);
    this.controls.update();
  }

  private clearVessels(): void {
    while (this.vesselGroup.children.length > 0) {
      this.vesselGroup.remove(this.vesselGroup.children[0]);
    }
    this.vessels.clear();
  }

  public syncState(state: GameState): void {
    this.currentState = state;
    if (this.currentCampaignSeed !== state.seed) {
      this.currentCampaignSeed = state.seed;
      this.clearVessels();
    }

    while (this.dynamicGroup.children.length > 0) {
      this.dynamicGroup.remove(this.dynamicGroup.children[0]);
    }
    this.starPickMeshes = [];
    this.starShaders = [];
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

      if (playerHarvesterSystems.has(sys.id)) {
        const hDisk = new THREE.Mesh(
          new THREE.RingGeometry(1.18, 1.3, 36),
          new THREE.MeshBasicMaterial({ color: 0x4fd1d9, transparent: true, opacity: 0.34, side: THREE.DoubleSide })
        );
        hDisk.rotation.x = -Math.PI / 2;
        hDisk.position.set(sys.x, -3.36, sys.z);
        this.dynamicGroup.add(hDisk);
      }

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

    const activeVesselIds = new Set<string>();

    // 4. Sync Persistent Animated 3D World-Arks & Smart-Mine Halos
    for (const ark of state.arks) {
      const origin = byId.get(ark.systemId);
      if (!origin) continue;
      const vid = `ark_${ark.id}`;
      activeVesselIds.add(vid);
      const fCol = FACTIONS[ark.factionId].primaryColor;

      let px = origin.x + 1.85;
      let py = origin.y + 0.55;
      let pz = origin.z + 1.25;
      let movingInTransit = false;
      let transitYaw: number | null = null;

      if (ark.targetSystemId) {
        const dest = byId.get(ark.targetSystemId);
        if (dest) {
          const t = Math.min(0.92, Math.max(0.14, ark.moveProgress));
          px = THREE.MathUtils.lerp(origin.x, dest.x, t);
          py = THREE.MathUtils.lerp(origin.y, dest.y, t) + 0.6;
          pz = THREE.MathUtils.lerp(origin.z, dest.z, t);
          movingInTransit = true;
          transitYaw = Math.atan2(dest.x - origin.x, dest.z - origin.z);

          const trajGeo = new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(px, py, pz),
            new THREE.Vector3(dest.x, dest.y + 0.3, dest.z),
          ]);
          this.dynamicGroup.add(
            new THREE.Line(trajGeo, new THREE.LineBasicMaterial({ color: new THREE.Color(fCol), transparent: true, opacity: 0.85 }))
          );
        }
      }

      const desiredPos = new THREE.Vector3(px, py, pz);
      const sig = `${ark.modules.length}_${ark.mineDoctrine}`;
      let v = this.vessels.get(vid);

      if (!v || v.signature !== sig) {
        if (v) this.vesselGroup.remove(v.root);
        const root = new THREE.Group();
        const arkMini = buildArk3DMesh(ark, fCol, 0.22);
        arkMini.scale.setScalar(0.85);
        root.add(arkMini);

        const swarm = buildMineSwarmGroup(Math.max(5, ark.minesCurrent), ark.mineDoctrine, 1.35);
        swarm.scale.setScalar(0.72);
        root.add(swarm);

        const startP = v ? v.curPos.clone() : desiredPos.clone();
        const initYaw = transitYaw ?? (v ? v.curYaw : 0);
        root.position.copy(startP);
        root.rotation.y = initYaw;
        this.vesselGroup.add(root);

        v = {
          id: vid,
          kind: 'ark',
          root,
          mineSwarm: swarm,
          curPos: startP.clone(),
          startPos: startP.clone(),
          targetPos: desiredPos.clone(),
          moveT: v && startP.distanceToSquared(desiredPos) > 0.05 ? 0 : 1,
          moveDuration: 1.05,
          curYaw: initYaw,
          targetYaw: initYaw,
          curRoll: 0,
          orbitCenter: new THREE.Vector3(origin.x, origin.y + 0.55, origin.z),
          orbitRadius: 2.1,
          orbitAngle: v ? v.orbitAngle : 0.6,
          orbitSpeed: 0.14,
          isOrbiting: !movingInTransit,
          signature: sig,
        };
        this.vessels.set(vid, v);
      } else {
        v.orbitCenter.set(origin.x, origin.y + 0.55, origin.z);
        v.isOrbiting = !movingInTransit;
        if (movingInTransit) {
          if (v.targetPos.distanceToSquared(desiredPos) > 0.04) {
            v.startPos.copy(v.curPos);
            v.targetPos.copy(desiredPos);
            v.moveT = 0;
            v.moveDuration = 1.05;
          }
          if (transitYaw !== null) v.targetYaw = transitYaw;
        } else if (v.curPos.distanceTo(v.orbitCenter) > 4.2) {
          v.startPos.copy(v.curPos);
          v.targetPos.set(
            v.orbitCenter.x + Math.cos(v.orbitAngle) * v.orbitRadius,
            v.orbitCenter.y,
            v.orbitCenter.z + Math.sin(v.orbitAngle) * v.orbitRadius
          );
          v.moveT = 0;
          v.moveDuration = 1.05;
          v.targetYaw = Math.atan2(v.targetPos.x - v.curPos.x, v.targetPos.z - v.curPos.z);
        }
      }
    }

    // 5. Sync Persistent Animated 3D Strike Fleets & Cloaked Ghost Runners (Smooth Jump-Lane Glides & Star Orbits!)
    for (const flt of state.fleets) {
      if (!state.demoMode && flt.isCloaked && flt.factionId !== playerId && !flt.spottedBy.includes(playerId)) continue;
      const sys = byId.get(flt.systemId);
      if (!sys) continue;
      const vid = `flt_${flt.id}`;
      activeVesselIds.add(vid);
      const fCol = FACTIONS[flt.factionId].primaryColor;
      const leadClass = flt.ships[0]?.classId ?? 'frigate';

      const angleOffset = flt.factionId === playerId ? -0.9 : (flt.factionId.charCodeAt(0) % 5) * 1.15;
      const orbitR = flt.isCloaked ? 2.25 : 1.72;
      const baseY = sys.y + (flt.isCloaked ? 1.15 : 0.34);
      const desiredOrbitPos = new THREE.Vector3(
        sys.x + Math.cos(angleOffset) * orbitR,
        baseY,
        sys.z + Math.sin(angleOffset) * orbitR
      );

      let v = this.vessels.get(vid);
      if (!v || v.signature !== leadClass) {
        if (v) this.vesselGroup.remove(v.root);
        const root = new THREE.Group();
        const shipMesh = buildShip3DMesh(leadClass, fCol);
        shipMesh.scale.setScalar(0.86);
        root.add(shipMesh);

        const startP = v ? v.curPos.clone() : desiredOrbitPos.clone();
        const initYaw = v ? v.curYaw : angleOffset + Math.PI / 2;
        root.position.copy(startP);
        root.rotation.y = initYaw;
        this.vesselGroup.add(root);

        v = {
          id: vid,
          kind: 'fleet',
          root,
          curPos: startP.clone(),
          startPos: startP.clone(),
          targetPos: desiredOrbitPos.clone(),
          moveT: v && startP.distanceToSquared(desiredOrbitPos) > 0.2 ? 0 : 1,
          moveDuration: 0.85,
          curYaw: initYaw,
          targetYaw: initYaw,
          curRoll: 0,
          orbitCenter: new THREE.Vector3(sys.x, baseY, sys.z),
          orbitRadius: orbitR,
          orbitAngle: angleOffset,
          orbitSpeed: flt.isCloaked ? 0.55 : 0.42,
          isOrbiting: true,
          signature: leadClass,
        };
        this.vessels.set(vid, v);
      } else {
        // If fleet jumped to a new star system, smoothly cruise across the Jump Lane toward it!
        const prevCenter = v.orbitCenter;
        const newCenter = new THREE.Vector3(sys.x, baseY, sys.z);
        if (prevCenter.distanceToSquared(newCenter) > 0.2) {
          v.startPos.copy(v.curPos);
          v.orbitCenter.copy(newCenter);
          v.targetPos.set(
            newCenter.x + Math.cos(v.orbitAngle) * v.orbitRadius,
            newCenter.y,
            newCenter.z + Math.sin(v.orbitAngle) * v.orbitRadius
          );
          v.moveT = 0;
          v.moveDuration = 0.88;
          v.targetYaw = Math.atan2(v.targetPos.x - v.curPos.x, v.targetPos.z - v.curPos.z);
        }
      }

      // Planned fleet route line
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

    // Remove destroyed/merged vessels
    for (const [vid, v] of this.vessels.entries()) {
      if (!activeVesselIds.has(vid)) {
        this.vesselGroup.remove(v.root);
        this.vessels.delete(vid);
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

  public update(dt: number, elapsed: number): void {
    this.controls.update();
    const safeDt = Math.min(dt, 0.05);

    for (const sh of this.starShaders) {
      sh.uniforms.uTime.value = elapsed;
    }
    if (this.selectionRing.visible) {
      this.selectionRing.rotation.z = elapsed * 0.65;
    }

    // Smoothly animate every fleet & World-Ark cruising along jump lanes or orbiting its star!
    for (const v of this.vessels.values()) {
      v.root.visible = true;
      if (v.moveT < 1) {
        const dur = Math.max(0.1, v.moveDuration);
        v.moveT = Math.min(1, v.moveT + safeDt / dur);
        const ease =
          v.moveT < 0.5 ? 4 * v.moveT * v.moveT * v.moveT : 1 - Math.pow(Math.max(0, -2 * v.moveT + 2), 3) / 2;
        v.curPos.lerpVectors(v.startPos, v.targetPos, ease);
        const dx = v.targetPos.x - v.startPos.x;
        const dz = v.targetPos.z - v.startPos.z;
        if (Math.hypot(dx, dz) > 0.08) {
          v.targetYaw = Math.atan2(dx, dz);
        }
      } else if (v.isOrbiting) {
        v.orbitAngle += v.orbitSpeed * safeDt;
        const nx = v.orbitCenter.x + Math.cos(v.orbitAngle) * v.orbitRadius;
        const nz = v.orbitCenter.z + Math.sin(v.orbitAngle) * v.orbitRadius;
        const tx = -Math.sin(v.orbitAngle);
        const tz = Math.cos(v.orbitAngle);
        v.curPos.set(nx, v.orbitCenter.y + Math.sin(elapsed * 1.8 + v.orbitAngle) * 0.08, nz);
        v.targetYaw = Math.atan2(tx, tz);
      }

      const yawDiff = shortestAngleDiff(v.curYaw, v.targetYaw);
      v.curYaw += yawDiff * Math.min(1, safeDt * (v.kind === 'ark' ? 2.5 : 6.5));
      const desiredRoll = v.kind === 'fleet' ? THREE.MathUtils.clamp(-yawDiff * 0.55 - (v.isOrbiting ? 0.22 : 0), -0.45, 0.45) : 0;
      v.curRoll += (desiredRoll - v.curRoll) * Math.min(1, safeDt * 5.0);

      v.root.position.copy(v.curPos);
      v.root.rotation.order = 'YXZ';
      v.root.rotation.y = v.curYaw;
      v.root.rotation.z = v.curRoll;

      if (v.mineSwarm) {
        animateMineSwarm(v.mineSwarm, elapsed);
      }
    }
  }

  public resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }
}
