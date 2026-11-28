import * as THREE from 'three';
import { createStartingArk } from '../game/engine/arkGrid.ts';
import {
  animateMineSwarm,
  buildArk3DMesh,
  buildMineSwarmGroup,
  buildShip3DMesh,
  buildSpaceEnvironment,
} from './ProceduralMeshes.ts';

export interface TitleHotspot {
  id: 'new_campaign' | 'continue' | 'skirmish' | 'codex';
  label: string;
  sublabel: string;
  worldPos: THREE.Vector3;
}

export class TitleScene {
  public readonly scene = new THREE.Scene();
  public readonly camera: THREE.PerspectiveCamera;
  private arkGroup = new THREE.Group();
  private mineSwarm: THREE.Group;
  private escortGroup = new THREE.Group();
  private pulseRing: THREE.Mesh;
  private pulseTime = -10;
  private pointerNdc = new THREE.Vector2(0, 0);
  private raycaster = new THREE.Raycaster();
  private hotspotSpheres: THREE.Mesh[] = [];
  private hoveredHotspotId: string | null = null;

  public readonly hotspots: TitleHotspot[] = [
    {
      id: 'new_campaign',
      label: 'IGNITE COMMAND CORE',
      sublabel: 'Launch New Frontier Campaign',
      worldPos: new THREE.Vector3(0, 1.85, 0),
    },
    {
      id: 'skirmish',
      label: 'MINEFIELD PERIMETER',
      sublabel: 'Instant 3D Ark Siege Skirmish',
      worldPos: new THREE.Vector3(4.9, 0.3, 1.5),
    },
    {
      id: 'codex',
      label: 'FLEET DRYDOCK',
      sublabel: 'Inspect Civilizations & Doctrine',
      worldPos: new THREE.Vector3(-3.6, 0.65, 2.3),
    },
    {
      id: 'continue',
      label: 'RESUME DRIFT',
      sublabel: 'Continue Saved Campaign',
      worldPos: new THREE.Vector3(0.4, -0.35, 3.6),
    },
  ];

  private onHotspotClick: (id: TitleHotspot['id']) => void;
  private onArkPulse: () => void;

  constructor(
    aspect: number,
    onHotspotClick: (id: TitleHotspot['id']) => void,
    onArkPulse: () => void
  ) {
    this.onHotspotClick = onHotspotClick;
    this.onArkPulse = onArkPulse;
    this.camera = new THREE.PerspectiveCamera(44, aspect, 0.1, 600);
    this.camera.position.set(8.2, 6.2, 12.6);
    this.camera.lookAt(-1.2, 0.4, 0);

    buildSpaceEnvironment(this.scene, 2000);

    // Showcase Hero World-Ark built from the actual game module engine
    const showcaseArk = createStartingArk('crucible', 'title', 'ARK SOVEREIGN');
    // Add extra showcase modules for dramatic silhouette
    showcaseArk.modules.push(
      { uid: 't_gen', defId: 'genesis_core', x: 3, y: 1, hp: 260, maxHp: 260, damaged: false },
      { uid: 't_sen', defId: 'sensor_spire', x: 5, y: 2, hp: 85, maxHp: 85, damaged: false },
      { uid: 't_shd', defId: 'shield_bastion', x: 1, y: 4, hp: 150, maxHp: 150, damaged: false },
      { uid: 't_tur', defId: 'point_defense_turret', x: 5, y: 4, hp: 125, maxHp: 125, damaged: false }
    );

    const mesh = buildArk3DMesh(showcaseArk, '#e8a838', 1.05);
    this.arkGroup.add(mesh);

    this.mineSwarm = buildMineSwarmGroup(16, 'hunter', 5.1);
    this.arkGroup.add(this.mineSwarm);

    // Patrolling 3D Escort Wing
    const classes = ['interceptor', 'frigate', 'sweeper', 'siege'] as const;
    classes.forEach((cls, idx) => {
      const ship = buildShip3DMesh(cls, idx === 2 ? '#4fd1d9' : '#e8a838');
      ship.scale.setScalar(0.75);
      const ang = (idx / classes.length) * Math.PI * 2 + 0.5;
      ship.position.set(Math.cos(ang) * 7.2, 1.0 - idx * 0.35, Math.sin(ang) * 7.2);
      ship.userData = { angle: ang, radius: 7.2 + (idx % 2) * 1.1, speed: 0.18 + idx * 0.03, yBase: ship.position.y };
      this.escortGroup.add(ship);
    });
    this.arkGroup.add(this.escortGroup);

    // Expanding defensive sonar/mine pulse ring
    const pulseGeo = new THREE.RingGeometry(0.6, 0.92, 64);
    const pulseMat = new THREE.MeshBasicMaterial({
      color: 0x4fd1d9,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0,
    });
    this.pulseRing = new THREE.Mesh(pulseGeo, pulseMat);
    this.pulseRing.rotation.x = -Math.PI / 2;
    this.arkGroup.add(this.pulseRing);

    // Invisible 3D raycast spheres for clickable title hotspots
    for (const hs of this.hotspots) {
      const s = new THREE.Mesh(
        new THREE.SphereGeometry(1.05, 12, 12),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      s.position.copy(hs.worldPos);
      s.userData = { hotspotId: hs.id };
      this.arkGroup.add(s);
      this.hotspotSpheres.push(s);
    }

    // Offset slightly right so left title typography breathes beautifully
    this.arkGroup.position.set(1.6, -0.35, 0);
    this.scene.add(this.arkGroup);
  }

  public triggerPulse(): void {
    this.pulseTime = 0;
  }

  public onPointerMove(ndcX: number, ndcY: number): string | null {
    this.pointerNdc.set(ndcX, ndcY);
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hits = this.raycaster.intersectObjects(this.hotspotSpheres, false);
    this.hoveredHotspotId = hits.length > 0 ? (hits[0].object.userData.hotspotId as string) : null;
    return this.hoveredHotspotId;
  }

  public onClick(ndcX: number, ndcY: number): void {
    this.pointerNdc.set(ndcX, ndcY);
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hsHits = this.raycaster.intersectObjects(this.hotspotSpheres, false);
    if (hsHits.length > 0) {
      const id = hsHits[0].object.userData.hotspotId as TitleHotspot['id'];
      this.triggerPulse();
      this.onHotspotClick(id);
      return;
    }
    const arkHits = this.raycaster.intersectObject(this.arkGroup, true);
    if (arkHits.length > 0) {
      this.triggerPulse();
      this.onArkPulse();
    }
  }

  public getProjectedHotspots(width: number, height: number): Array<{
    id: TitleHotspot['id'];
    label: string;
    sublabel: string;
    x: number;
    y: number;
    hovered: boolean;
  }> {
    this.arkGroup.updateMatrixWorld(true);
    const v = new THREE.Vector3();
    return this.hotspots.map((hs) => {
      v.copy(hs.worldPos).applyMatrix4(this.arkGroup.matrixWorld);
      v.project(this.camera);
      return {
        id: hs.id,
        label: hs.label,
        sublabel: hs.sublabel,
        x: (v.x * 0.5 + 0.5) * width,
        y: (-v.y * 0.5 + 0.5) * height,
        hovered: this.hoveredHotspotId === hs.id,
      };
    });
  }

  public update(dt: number, elapsed: number): void {
    // Gentle majestic rotation
    this.arkGroup.rotation.y = Math.sin(elapsed * 0.14) * 0.42 + elapsed * 0.055;
    this.arkGroup.position.y = -0.35 + Math.sin(elapsed * 0.6) * 0.16;

    // Spin Core & Genesis rings
    this.arkGroup.traverse((obj) => {
      if (obj.name === 'coreRing' || obj.name === 'genesisRing') {
        obj.rotation.z = elapsed * 0.85;
      }
      if (obj.name === 'coreOrb') {
        obj.rotation.y = elapsed * 1.1;
      }
    });

    animateMineSwarm(this.mineSwarm, elapsed);

    // Patrol escorts smoothly around Ark
    for (const ship of this.escortGroup.children) {
      const u = ship.userData;
      const a = u.angle + elapsed * u.speed;
      ship.position.set(Math.cos(a) * u.radius, u.yBase + Math.sin(elapsed * 1.3 + u.angle) * 0.2, Math.sin(a) * u.radius);
      ship.rotation.y = -a;
    }

    // Pulse wave animation
    if (this.pulseTime >= 0) {
      this.pulseTime += dt;
      const t = this.pulseTime / 1.4;
      if (t >= 1) {
        this.pulseTime = -10;
        (this.pulseRing.material as THREE.MeshBasicMaterial).opacity = 0;
      } else {
        const s = 1 + t * 11;
        this.pulseRing.scale.set(s, s, 1);
        (this.pulseRing.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.72;
      }
    }

    // Smooth camera mouse parallax
    const targetX = 7.6 + this.pointerNdc.x * 1.6;
    const targetY = 5.9 + this.pointerNdc.y * 1.1;
    this.camera.position.x += (targetX - this.camera.position.x) * Math.min(1, dt * 3.5);
    this.camera.position.y += (targetY - this.camera.position.y) * Math.min(1, dt * 3.5);
    this.camera.lookAt(0.4, 0.25, 0);
  }

  public resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }
}
