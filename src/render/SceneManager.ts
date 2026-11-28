import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { Ark, CombatHex, CombatState, FactionState, GameState } from '../game/types.ts';
import { ArkBuilderScene } from './ArkBuilderScene.ts';
import { CombatScene } from './CombatScene.ts';
import { GalaxyScene } from './GalaxyScene.ts';
import { createSpaceEnvironmentMap } from './ProceduralMeshes.ts';
import { TitleScene, type TitleHotspot } from './TitleScene.ts';

export type ViewMode = 'title' | 'galaxy' | 'ark' | 'combat';

export interface SceneCallbacks {
  onTitleHotspot: (id: TitleHotspot['id']) => void;
  onTitlePulse: () => void;
  onSelectSystem: (systemId: string) => void;
  onRightClickSystem: (systemId: string) => void;
  onArkCellClick: (x: number, y: number) => void;
  onCombatHexClick: (hex: CombatHex) => void;
  onFrameHudSync: (mode: ViewMode, width: number, height: number) => void;
}

export class SceneManager {
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer;
  private renderPass: RenderPass;
  private bloomPass: UnrealBloomPass;

  public readonly titleScene: TitleScene;
  public readonly galaxyScene: GalaxyScene;
  public readonly arkScene: ArkBuilderScene;
  public readonly combatScene: CombatScene;

  private mode: ViewMode = 'title';
  private callbacks: SceneCallbacks;
  private clock = new THREE.Clock();
  private rafId = 0;
  private downPos = { x: 0, y: 0 };

  constructor(canvas: HTMLCanvasElement, callbacks: SceneCallbacks) {
    this.canvas = canvas;
    this.callbacks = callbacks;

    const w = window.innerWidth;
    const h = window.innerHeight;
    const aspect = w / Math.max(1, h);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(w, h);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;

    const envMap = createSpaceEnvironmentMap(this.renderer);

    this.titleScene = new TitleScene(aspect, callbacks.onTitleHotspot, callbacks.onTitlePulse);
    this.galaxyScene = new GalaxyScene(canvas, aspect, callbacks.onSelectSystem, callbacks.onRightClickSystem);
    this.arkScene = new ArkBuilderScene(canvas, aspect, callbacks.onArkCellClick);
    this.combatScene = new CombatScene(canvas, aspect, callbacks.onCombatHexClick);

    this.galaxyScene.scene.environment = envMap;
    this.arkScene.scene.environment = envMap;
    this.combatScene.scene.environment = envMap;

    this.composer = new EffectComposer(this.renderer);
    this.renderPass = new RenderPass(this.galaxyScene.scene, this.galaxyScene.camera);
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.36, 0.5, 0.78);
    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    this.bindEvents();
    this.startLoop();
  }

  private bindEvents(): void {
    window.addEventListener('resize', () => this.handleResize());

    this.canvas.addEventListener('pointerdown', (e) => {
      this.downPos = { x: e.clientX, y: e.clientY };
    });

    this.canvas.addEventListener('pointermove', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const ndcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ndcY = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      if (this.mode === 'title') {
        const hit = this.titleScene.onPointerMove(ndcX, ndcY);
        this.canvas.style.cursor = hit ? 'pointer' : 'default';
      } else if (this.mode === 'galaxy') {
        const hit = this.galaxyScene.onPointerMove(ndcX, ndcY);
        this.canvas.style.cursor = hit ? 'pointer' : 'grab';
      } else if (this.mode === 'ark') {
        const hit = this.arkScene.onPointerMove(ndcX, ndcY);
        this.canvas.style.cursor = hit ? 'pointer' : 'grab';
      } else {
        this.canvas.style.cursor = 'pointer';
      }
    });

    this.canvas.addEventListener('pointerup', (e) => {
      const dist = Math.hypot(e.clientX - this.downPos.x, e.clientY - this.downPos.y);
      if (dist > 7) return; // Dragging OrbitControls, not clicking!

      const rect = this.canvas.getBoundingClientRect();
      const ndcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ndcY = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      if (this.mode === 'title' && e.button === 0) {
        this.titleScene.onClick(ndcX, ndcY);
      } else if (this.mode === 'galaxy') {
        this.galaxyScene.onClick(ndcX, ndcY, e.button === 2);
      } else if (this.mode === 'ark' && e.button === 0) {
        this.arkScene.onClick(ndcX, ndcY);
      } else if (this.mode === 'combat' && e.button === 0) {
        this.combatScene.onClick(ndcX, ndcY);
      }
    });

    this.canvas.addEventListener('contextmenu', (e) => {
      if (this.mode === 'galaxy') e.preventDefault();
    });
  }

  public setMode(mode: ViewMode): void {
    this.mode = mode;
    this.galaxyScene.setEnabled(mode === 'galaxy');
    this.arkScene.setEnabled(mode === 'ark');
    this.combatScene.setEnabled(mode === 'combat');

    if (mode !== 'title') {
      const active = this.getActiveSceneAndCamera();
      this.renderPass.scene = active.scene;
      this.renderPass.camera = active.camera;
      this.bloomPass.strength = mode === 'combat' ? 0.42 : 0.32;
    }
  }

  public getMode(): ViewMode {
    return this.mode;
  }

  public syncGalaxy(state: GameState): void {
    this.galaxyScene.syncState(state);
  }

  public syncArk(ark: Ark, factionState: FactionState, selectedBuildDefId: string | null): void {
    this.arkScene.syncArk(ark, factionState, selectedBuildDefId);
  }

  public syncCombat(state: GameState, combat: CombatState): void {
    this.combatScene.syncCombat(state, combat);
  }

  private getActiveSceneAndCamera(): { scene: THREE.Scene; camera: THREE.PerspectiveCamera | THREE.OrthographicCamera } {
    switch (this.mode) {
      case 'title':
        return { scene: this.titleScene.scene, camera: this.titleScene.camera };
      case 'galaxy':
        return { scene: this.galaxyScene.scene, camera: this.galaxyScene.camera };
      case 'ark':
        return { scene: this.arkScene.scene, camera: this.arkScene.camera };
      case 'combat':
        return { scene: this.combatScene.scene, camera: this.combatScene.camera };
    }
  }

  private handleResize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const aspect = w / Math.max(1, h);
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    this.titleScene.resize(aspect);
    this.galaxyScene.resize(aspect);
    this.arkScene.resize(aspect);
    this.combatScene.resize(aspect);
  }

  private startLoop(): void {
    const tick = () => {
      this.rafId = requestAnimationFrame(tick);
      const dt = Math.min(0.05, this.clock.getDelta());
      const elapsed = this.clock.elapsedTime;

      if (this.mode === 'title') {
        this.titleScene.update(dt, elapsed);
        this.renderer.setClearColor(0x000000, 0);
        this.renderer.clear();
        this.renderer.render(this.titleScene.scene, this.titleScene.camera);
      } else {
        if (this.mode === 'galaxy') this.galaxyScene.update(dt, elapsed);
        else if (this.mode === 'ark') this.arkScene.update(dt, elapsed);
        else if (this.mode === 'combat') this.combatScene.update(dt, elapsed);
        this.composer.render();
      }
      this.callbacks.onFrameHudSync(this.mode, window.innerWidth, window.innerHeight);
    };
    tick();
  }

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    this.renderer.dispose();
  }
}
