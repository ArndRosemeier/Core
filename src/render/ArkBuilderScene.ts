import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { FACTIONS } from '../game/data/factions.ts';
import { canPlaceModuleAt, computeArkStats, getNeighbors } from '../game/engine/arkGrid.ts';
import type { Ark, FactionState } from '../game/types.ts';
import { animateMineSwarm, buildArk3DMesh, buildMineSwarmGroup, buildSpaceEnvironment } from './ProceduralMeshes.ts';

export class ArkBuilderScene {
  public readonly scene = new THREE.Scene();
  public readonly camera: THREE.PerspectiveCamera;
  public readonly controls: OrbitControls;

  private arkContainer = new THREE.Group();
  private mineSwarm: THREE.Group | null = null;
  private socketMeshes: THREE.Mesh[] = [];
  private raycaster = new THREE.Raycaster();
  private hoveredSocket: THREE.Mesh | null = null;
  private onCellClick: (x: number, y: number) => void;

  constructor(canvas: HTMLCanvasElement, aspect: number, onCellClick: (x: number, y: number) => void) {
    this.onCellClick = onCellClick;
    this.camera = new THREE.PerspectiveCamera(42, aspect, 0.1, 500);
    this.camera.position.set(8.5, 9.8, 10.2);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 6;
    this.controls.maxDistance = 26;
    this.controls.maxPolarAngle = Math.PI * 0.47;
    this.controls.enabled = false;

    buildSpaceEnvironment(this.scene, 1400);
    this.scene.add(this.arkContainer);
  }

  public setEnabled(enabled: boolean): void {
    this.controls.enabled = enabled;
  }

  public syncArk(ark: Ark, factionState: FactionState, selectedBuildDefId: string | null): void {
    while (this.arkContainer.children.length > 0) {
      this.arkContainer.remove(this.arkContainer.children[0]);
    }
    this.socketMeshes = [];
    this.mineSwarm = null;
    this.hoveredSocket = null;

    const cellSize = 1.05;
    const half = (ark.gridSize - 1) / 2;
    const fCol = FACTIONS[ark.factionId].primaryColor;

    // 1. Live 3D Ark Hull Mesh
    const arkMesh = buildArk3DMesh(ark, fCol, cellSize);
    this.arkContainer.add(arkMesh);

    // 2. Orbiting Smart Mine Swarm scaled to current mines
    const stats = computeArkStats(ark, factionState);
    const orbitR = Math.max(4.4, (ark.gridSize * cellSize) * 0.64);
    this.mineSwarm = buildMineSwarmGroup(Math.max(4, ark.minesCurrent), ark.mineDoctrine, orbitR);
    this.arkContainer.add(this.mineSwarm);

    // 3. Adjacency Synergy Energy Links between neighboring boosted modules
    const linkPoints: number[] = [];
    for (const mod of ark.modules) {
      const bonus = stats.adjacencyBonuses[mod.uid];
      if (!bonus || bonus.reasons.length === 0) continue;
      for (const nb of getNeighbors(ark, mod.x, mod.y)) {
        linkPoints.push(
          (mod.x - half) * cellSize,
          0.32,
          (mod.y - half) * cellSize,
          (nb.x - half) * cellSize,
          0.32,
          (nb.y - half) * cellSize
        );
      }
    }
    if (linkPoints.length > 0) {
      const linkGeo = new THREE.BufferGeometry();
      linkGeo.setAttribute('position', new THREE.Float32BufferAttribute(linkPoints, 3));
      this.arkContainer.add(
        new THREE.LineSegments(linkGeo, new THREE.LineBasicMaterial({ color: 0xf5c663, transparent: true, opacity: 0.7 }))
      );
    }

    // 4. Delicate wireframe 3D Hull Grid Sockets (clickable right on the 3D hull without ugly checkerboard fill!)
    for (let y = 0; y < ark.gridSize; y++) {
      for (let x = 0; x < ark.gridSize; x++) {
        const occupied = ark.modules.some((m) => m.x === x && m.y === y);
        const canPlace = selectedBuildDefId ? canPlaceModuleAt(ark, x, y, selectedBuildDefId).ok : false;
        if (!occupied && !canPlace) continue;

        const padGeo = new THREE.PlaneGeometry(cellSize * 0.88, cellSize * 0.88);
        const mat = new THREE.MeshBasicMaterial({
          color: 0x4fd1d9,
          transparent: true,
          opacity: canPlace ? 0.05 : 0.0,
          side: THREE.DoubleSide,
        });
        const pad = new THREE.Mesh(padGeo, mat);
        pad.rotation.x = -Math.PI / 2;
        pad.position.set((x - half) * cellSize, occupied ? 0.16 : 0.05, (y - half) * cellSize);
        pad.userData = { gridX: x, gridY: y, canPlace };
        this.arkContainer.add(pad);
        this.socketMeshes.push(pad);

        if (canPlace) {
          const wire = new THREE.LineSegments(
            new THREE.EdgesGeometry(padGeo),
            new THREE.LineBasicMaterial({ color: 0x4fd1d9, transparent: true, opacity: 0.45 })
          );
          wire.rotation.x = -Math.PI / 2;
          wire.position.set((x - half) * cellSize, 0.06, (y - half) * cellSize);
          this.arkContainer.add(wire);
        }
      }
    }

    // 5. Sleek holographic bow arc indicator (y=0 is BOW / -Z)
    const bowArc = new THREE.Mesh(
      new THREE.RingGeometry(orbitR - 0.14, orbitR - 0.04, 24, 1, -Math.PI * 0.65, Math.PI * 0.3),
      new THREE.MeshBasicMaterial({ color: 0xf5c663, side: THREE.DoubleSide, transparent: true, opacity: 0.72 })
    );
    bowArc.rotation.x = -Math.PI / 2;
    bowArc.position.y = 0.04;
    this.arkContainer.add(bowArc);
  }

  public onPointerMove(ndcX: number, ndcY: number): { x: number; y: number } | null {
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    const hits = this.raycaster.intersectObjects(this.socketMeshes, false);

    if (this.hoveredSocket) {
      const mat = this.hoveredSocket.material as THREE.MeshBasicMaterial;
      mat.opacity = this.hoveredSocket.userData.canPlace ? 0.05 : 0.0;
      this.hoveredSocket = null;
    }

    if (hits.length > 0) {
      const m = hits[0].object as THREE.Mesh;
      this.hoveredSocket = m;
      const mat = m.material as THREE.MeshBasicMaterial;
      mat.opacity = m.userData.canPlace ? 0.28 : 0.14;
      return { x: m.userData.gridX as number, y: m.userData.gridY as number };
    }
    return null;
  }

  public onClick(ndcX: number, ndcY: number): void {
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    const hits = this.raycaster.intersectObjects(this.socketMeshes, false);
    if (hits.length > 0) {
      const u = hits[0].object.userData;
      this.onCellClick(u.gridX as number, u.gridY as number);
    }
  }

  public update(_dt: number, elapsed: number): void {
    this.controls.update();
    this.arkContainer.traverse((obj) => {
      if (obj.name === 'coreRing' || obj.name === 'genesisRing') obj.rotation.z = elapsed * 0.9;
      if (obj.name === 'coreOrb') obj.rotation.y = elapsed * 1.1;
    });
    if (this.mineSwarm) animateMineSwarm(this.mineSwarm, elapsed);
  }

  public resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }
}
