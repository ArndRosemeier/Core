import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { fetchAssetArrayBuffer } from '../assetsResolver.ts';

class ModelLibraryImpl {
  private loader = new GLTFLoader();
  private prototypes = new Map<string, THREE.Object3D>();
  private loaded = false;
  private loadingPromise: Promise<void> | null = null;

  public isLoaded(): boolean {
    return this.loaded;
  }

  public preload(): Promise<void> {
    if (this.loaded) return Promise.resolve();
    if (this.loadingPromise) return this.loadingPromise;

    const files = [
      './assets/models/ark_chassis.glb',
      './assets/models/ark_modules.glb',
      './assets/models/fleet_ships.glb',
    ];

    this.loadingPromise = Promise.all(files.map((f) => this.loadPack(f))).then(() => {
      this.loaded = true;
    });
    return this.loadingPromise;
  }

  private async loadPack(path: string): Promise<void> {
    try {
      const buf = await fetchAssetArrayBuffer(path);
      if (!buf) return;
      const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
        this.loader.parse(buf, '', (res) => resolve(res as unknown as { scene: THREE.Group }), reject);
      });
      gltf.scene.updateMatrixWorld(true);
      for (const child of gltf.scene.children) {
        if (child.name) {
          this.prototypes.set(child.name, child);
        }
      }
    } catch (err) {
      console.warn(`ModelLibrary failed to load ${path}:`, err);
    }
  }

  public cloneModel(
    name: string,
    materialResolver: (matName: string) => THREE.Material | null
  ): THREE.Group | null {
    const proto = this.prototypes.get(name);
    if (!proto) return null;

    const cloned = proto.clone(true);
    cloned.position.set(0, 0, 0);
    cloned.rotation.set(0, 0, 0);
    cloned.scale.set(1, 1, 1);

    cloned.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      mesh.receiveShadow = true;

      if (Array.isArray(mesh.material)) {
        mesh.material = mesh.material.map((m) => materialResolver(m.name) ?? m);
      } else if (mesh.material) {
        mesh.material = materialResolver(mesh.material.name) ?? mesh.material;
      }
    });

    const wrap = new THREE.Group();
    wrap.add(cloned);
    return wrap;
  }
}

export const modelLibrary = new ModelLibraryImpl();
