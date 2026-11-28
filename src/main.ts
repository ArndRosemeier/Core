import './styles/main.css';
import { resolveAssetUrl } from './assetsResolver.ts';
import { audioManager } from './audio/AudioManager.ts';
import { ARK_MODULES } from './game/data/modules.ts';
import { FACTIONS } from './game/data/factions.ts';
import {
  applyCombatResultsToCampaign,
  autoResolveCombat,
  endPlayerCombatRound,
  fireAtCombatUnit,
  moveCombatUnit,
  retreatCombatSide,
  triggerEcmMineSweep,
} from './game/engine/combatEngine.ts';
import { generateCampaign } from './game/engine/galaxyGen.ts';
import { createQuickSiegeSkirmish, hasSavedGame, loadGameState, saveGameState } from './game/engine/saveLoad.ts';
import {
  advanceTurn,
  buildArkModule,
  commissionDaughterArk,
  demolishArkModule,
  deploySensorRelay,
  executeStealthOp,
  queueShipConstruction,
  repairArkAllModules,
  setArkDestination,
  setArkMineDoctrine,
  setFleetDestination,
  splitGhostShipToStealthFleet,
} from './game/engine/turnEngine.ts';
import type { CampaignSettings, CombatHex, GameState, MineDoctrine, ShipClassId } from './game/types.ts';
import { SceneManager, type ViewMode } from './render/SceneManager.ts';
import { modelLibrary } from './render/ModelLibrary.ts';
import type { TitleHotspot } from './render/TitleScene.ts';
import { renderArkBayHud, renderCombatHud, renderGalaxyHud, renderTitleHud, type HudCallbacks } from './ui/hud.ts';
import {
  renderCampaignSetupModal,
  renderCodexModal,
  renderCombatResultModal,
  renderFleetDesignerModal,
  renderHyperspaceCommsModal,
  renderTechTreeModal,
  renderVictoryModal,
  type ModalActions,
} from './ui/modals.ts';

class CoreGameApp {
  private titleBackdropLayer: HTMLElement;
  private titleArtImg: HTMLImageElement | null = null;
  private uiLayer: HTMLElement;
  private modalLayer: HTMLElement;
  private toastLayer: HTMLElement;
  private sceneManager: SceneManager;

  private state: GameState | null = null;
  private selectedBuildDefId: string | null = 'armor_bulkhead';
  private inspectedArkCell: { x: number; y: number } | null = null;
  private lastSettings: CampaignSettings = {
    playerFaction: 'crucible',
    galaxySize: 'medium',
    factionCount: 4,
    difficulty: 'standard',
    richness: 'balanced',
  };

  private titleHotspotEls = new Map<string, HTMLElement>();
  private starLabelEls = new Map<string, HTMLElement>();
  private combatBadgeEls = new Map<string, HTMLElement>();

  constructor() {
    this.titleBackdropLayer = document.querySelector<HTMLElement>('#title-backdrop-layer')!;
    const canvas = document.querySelector<HTMLCanvasElement>('#webgl-canvas')!;
    this.uiLayer = document.querySelector<HTMLElement>('#ui-layer')!;
    this.modalLayer = document.querySelector<HTMLElement>('#modal-layer')!;
    this.toastLayer = document.querySelector<HTMLElement>('#toast-layer')!;

    // Unlock Web Audio + Lyria music smoothly on first user interaction
    const unlockOnce = () => {
      audioManager.unlock();
      audioManager.setMusic(this.sceneManager.getMode() === 'combat' ? 'siege' : 'frontier');
      window.removeEventListener('pointerdown', unlockOnce);
      window.removeEventListener('keydown', unlockOnce);
    };
    window.addEventListener('pointerdown', unlockOnce);
    window.addEventListener('keydown', unlockOnce);

    this.sceneManager = new SceneManager(canvas, {
      onTitleHotspot: (id) => this.handleTitleHotspot(id),
      onTitlePulse: () => {
        audioManager.playSfx('ecm_sweep', 0.75);
        this.showToast('ARK SOVEREIGN: Smart-Mine Perimeter Pulse Online', 'cyan');
      },
      onSelectSystem: (sid) => this.handleSelectSystem(sid),
      onRightClickSystem: (sid) => this.handleRightClickSystem(sid),
      onArkCellClick: (x, y) => this.handleArkGridClick(x, y),
      onCombatHexClick: (hex) => this.handleCombatHexClick(hex),
      onFrameHudSync: (mode, w, h) => this.syncProjectedOverlays(mode, w, h),
    });

    this.bindKeyboardShortcuts();
    this.enterTitleMode();
    void modelLibrary.preload().then(() => {
      if (this.sceneManager.getMode() !== 'title') {
        this.refreshActiveView();
      }
    });
  }

  private bindKeyboardShortcuts(): void {
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.modalLayer.classList.contains('open')) {
        if (!this.state?.activeCombat?.winnerFactionId && !this.state?.victory) {
          this.closeModal();
        }
      }
      if (!this.state || this.modalLayer.classList.contains('open')) return;
      if (e.key.toLowerCase() === 'm') {
        this.hudCallbacks.onToggleMute();
      } else if (e.key === '1' && !this.state.activeCombat) {
        this.switchView('galaxy');
      } else if (e.key === '2' && !this.state.activeCombat) {
        this.switchView('ark');
      } else if (e.key === ' ' && this.sceneManager.getMode() === 'galaxy') {
        e.preventDefault();
        this.hudCallbacks.onEndTurn();
      }
    });
  }

  private get modalActions(): ModalActions {
    return {
      closeModal: () => this.closeModal(),
      startCampaign: (settings) => this.startNewCampaign(settings),
      onStateChanged: () => this.refreshActiveView(),
      playClick: () => audioManager.playSfx('ui_click', 0.8),
      playComms: () => audioManager.playSfx('comms_hail', 0.75),
      showToast: (msg, tone) => this.showToast(msg, tone),
      finishCombatAndReturn: () => this.finishCombatAndReturn(),
      returnToTitle: () => this.enterTitleMode(),
    };
  }

  private get hudCallbacks(): HudCallbacks {
    return {
      onNewCampaign: () => {
        audioManager.playSfx('ui_click');
        this.openModal((el) => renderCampaignSetupModal(el, this.lastSettings, this.modalActions));
      },
      onContinueCampaign: () => {
        audioManager.playSfx('turn_chime');
        const loaded = loadGameState();
        if (!loaded) {
          this.showToast('No saved campaign found.', 'danger');
          return;
        }
        this.state = loaded;
        this.enterCampaignMode();
      },
      onQuickSkirmish: () => {
        audioManager.playSfx('comms_hail');
        this.state = createQuickSiegeSkirmish(this.lastSettings);
        this.enterCombatMode();
        this.showToast('3D Ark Siege Sandbox ready! Use Aegis Sweepers to clear smart mines, then hammer the Ark with Siege Cruisers.', 'cyan');
      },
      onOpenCodex: () => {
        audioManager.playSfx('ui_click');
        this.openModal((el) => renderCodexModal(el, this.modalActions));
      },
      onToggleMute: () => {
        const muted = audioManager.toggleMute();
        this.showToast(muted ? 'Audio muted' : 'Audio enabled', 'amber');
        this.refreshActiveView();
      },
      onSwitchView: (v) => {
        audioManager.playSfx('ui_click');
        this.switchView(v);
      },
      onOpenTech: () => {
        if (!this.state) return;
        audioManager.playSfx('ui_click');
        this.openModal((el) => renderTechTreeModal(el, this.state!, this.modalActions));
      },
      onOpenFleetDesigner: () => {
        if (!this.state) return;
        audioManager.playSfx('ui_click');
        this.openModal((el) => renderFleetDesignerModal(el, this.state!, this.modalActions));
      },
      onOpenComms: () => {
        if (!this.state) return;
        audioManager.playSfx('comms_hail', 0.85);
        const pending = this.state.pendingCommsFactionId;
        this.state.pendingCommsFactionId = null;
        this.openModal((el) => renderHyperspaceCommsModal(el, this.state!, pending, this.modalActions));
      },
      onEndTurn: () => {
        if (!this.state) return;
        audioManager.playSfx('turn_chime', 0.78);
        const res = advanceTurn(this.state);
        saveGameState(this.state);
        if (res.triggeredCombat && this.state.activeCombat) {
          this.enterCombatMode();
          return;
        }
        if (this.state.victory) {
          this.openModal((el) => renderVictoryModal(el, this.state!, this.modalActions));
          return;
        }
        if (this.state.pendingCommsFactionId) {
          audioManager.playSfx('comms_hail');
          this.showToast(`Incoming Hyperspace Comms hail from ${FACTIONS[this.state.pendingCommsFactionId].name}!`, 'danger');
        }
        this.refreshActiveView();
      },
      onSaveGame: () => {
        if (!this.state) return;
        saveGameState(this.state);
        audioManager.playSfx('ui_click');
        this.showToast(`Campaign saved (Turn ${this.state.turn})`, 'cyan');
      },
      onReturnToTitle: () => {
        if (this.state) saveGameState(this.state);
        audioManager.playSfx('ui_click');
        this.enterTitleMode();
      },
      onSelectArk: (arkId) => {
        if (!this.state) return;
        audioManager.playSfx('ui_click');
        this.state.selectedArkId = arkId;
        const ark = this.state.arks.find((a) => a.id === arkId);
        if (ark) {
          this.state.selectedSystemId = ark.systemId;
          const sys = this.state.systems.find((s) => s.id === ark.systemId);
          if (sys && this.sceneManager.getMode() === 'galaxy') this.sceneManager.galaxyScene.focusSystem(sys);
        }
        this.refreshActiveView();
      },
      onSelectFleet: (fleetId) => {
        if (!this.state) return;
        audioManager.playSfx('ui_click');
        this.state.selectedFleetId = fleetId;
        const flt = this.state.fleets.find((f) => f.id === fleetId);
        if (flt) this.state.selectedSystemId = flt.systemId;
        this.refreshActiveView();
      },
      onMoveSelectedArkToSelectedSystem: () => {
        if (!this.state || !this.state.selectedArkId || !this.state.selectedSystemId) return;
        const res = setArkDestination(this.state, this.state.selectedArkId, this.state.selectedSystemId);
        audioManager.playSfx('turn_chime', 0.65);
        if (!res.ok) this.showToast(res.reason ?? 'Cannot move Ark', 'danger');
        else this.showToast('World-Ark engines engaged—slow crawl initiated.', 'amber');
        this.refreshActiveView();
      },
      onMoveSelectedFleetToSelectedSystem: () => {
        if (!this.state || !this.state.selectedFleetId || !this.state.selectedSystemId) return;
        const res = setFleetDestination(this.state, this.state.selectedFleetId, this.state.selectedSystemId);
        audioManager.playSfx('ui_click');
        if (!res.ok) this.showToast(res.reason ?? 'Cannot move fleet', 'danger');
        else this.showToast('Strike Fleet jump vector plotted.', 'cyan');
        this.refreshActiveView();
      },
      onDeploySensorRelay: () => {
        if (!this.state || !this.state.selectedSystemId) return;
        const res = deploySensorRelay(this.state, this.state.settings.playerFaction, this.state.selectedSystemId);
        audioManager.playSfx(res.ok ? 'ecm_sweep' : 'ui_click', 0.7);
        if (!res.ok) this.showToast(res.reason ?? 'Failed to deploy relay', 'danger');
        else this.showToast('Sensor Relay deployed—sweeping sector for stealth ships.', 'cyan');
        this.refreshActiveView();
      },
      onSplitGhostCell: (fleetId) => {
        if (!this.state) return;
        const cell = splitGhostShipToStealthFleet(this.state, fleetId);
        if (cell) {
          this.state.selectedFleetId = cell.id;
          audioManager.playSfx('ecm_sweep', 0.6);
          this.showToast(`Detached cloaked ${cell.name}! Right-click a rival star to infiltrate.`, 'cyan');
          this.refreshActiveView();
        }
      },
      onRunStealthOp: (fleetId, mission) => {
        if (!this.state) return;
        const res = executeStealthOp(this.state, fleetId, mission);
        audioManager.playSfx(res.detected ? 'comms_hail' : 'ecm_sweep', 0.8);
        this.showToast(res.message, res.detected ? 'danger' : 'cyan');
        this.refreshActiveView();
      },
      onSelectBuildModule: (defId) => {
        audioManager.playSfx('ui_click');
        this.selectedBuildDefId = defId;
        this.refreshActiveView();
      },
      onClickArkGridCell: (x, y) => this.handleArkGridClick(x, y),
      onDemolishModule: (uid) => {
        if (!this.state || !this.state.selectedArkId) return;
        if (demolishArkModule(this.state, this.state.selectedArkId, uid)) {
          audioManager.playSfx('module_build', 0.75);
          this.inspectedArkCell = null;
          this.showToast('Module scrapped (+50% Alloy recovered).', 'amber');
          this.refreshActiveView();
        }
      },
      onRepairArk: () => {
        if (!this.state || !this.state.selectedArkId) return;
        const res = repairArkAllModules(this.state, this.state.selectedArkId);
        audioManager.playSfx('module_build', 0.85);
        if (res.ok) this.showToast(`All Ark hull modules repaired (-${res.cost} Alloy).`, 'cyan');
        else this.showToast(`Need ${res.cost} Alloy to repair Ark.`, 'danger');
        this.refreshActiveView();
      },
      onChangeMineDoctrine: (doc: MineDoctrine) => {
        if (!this.state || !this.state.selectedArkId) return;
        if (setArkMineDoctrine(this.state, this.state.selectedArkId, doc)) {
          audioManager.playSfx('ecm_sweep', 0.7);
          this.showToast(`Smart-Mine perimeter switched to ${doc.toUpperCase()} doctrine.`, 'cyan');
          this.refreshActiveView();
        }
      },
      onQueueShip: (classId: ShipClassId) => {
        if (!this.state || !this.state.selectedArkId) return;
        const res = queueShipConstruction(this.state, this.state.selectedArkId, classId);
        audioManager.playSfx('module_build', 0.7);
        if (!res.ok) this.showToast(res.reason ?? 'Cannot queue ship', 'danger');
        else this.showToast(`Queued ship construction in Ark Drydock.`, 'cyan');
        this.refreshActiveView();
      },
      onCommissionDaughterArk: () => {
        if (!this.state || !this.state.selectedArkId) return;
        const ark = this.state.arks.find((a) => a.id === this.state!.selectedArkId);
        if (!ark) return;
        const res = commissionDaughterArk(this.state, this.state.settings.playerFaction, ark.systemId);
        audioManager.playSfx('turn_chime');
        if (!res.ok) this.showToast(res.reason ?? 'Cannot commission Daughter Ark', 'danger');
        else this.showToast('Daughter World-Ark commissioned!', 'amber');
        this.refreshActiveView();
      },
      onCombatEcmSweep: () => {
        if (!this.state?.activeCombat?.selectedUnitUid) return;
        const ok = triggerEcmMineSweep(this.state, this.state.activeCombat, this.state.activeCombat.selectedUnitUid);
        if (ok) {
          audioManager.playSfx('ecm_sweep', 0.9);
          this.refreshCombatView();
        } else {
          this.showToast('No hostile smart mines within 2 hexes of this Sweeper.', 'amber');
        }
      },
      onCombatEndRound: () => {
        if (!this.state?.activeCombat) return;
        endPlayerCombatRound(this.state, this.state.activeCombat);
        const hadMine = this.state.activeCombat.recentEvents.some((e) => e.type === 'mine_burst');
        audioManager.playSfx(hadMine ? 'mine_detonate' : 'laser_fire', 0.85);
        this.refreshCombatView();
      },
      onCombatAutoResolve: () => {
        if (!this.state?.activeCombat) return;
        autoResolveCombat(this.state, this.state.activeCombat);
        audioManager.playSfx('mine_detonate', 0.8);
        this.refreshCombatView();
      },
      onCombatRetreat: () => {
        if (!this.state?.activeCombat) return;
        retreatCombatSide(this.state, this.state.activeCombat, this.state.settings.playerFaction);
        audioManager.playSfx('turn_chime', 0.85);
        this.refreshCombatView();
      },
      onCombatSelectUnit: (uid) => {
        if (!this.state?.activeCombat) return;
        audioManager.playSfx('ui_click', 0.7);
        this.state.activeCombat.selectedUnitUid = uid;
        this.refreshCombatView();
      },
    };
  }

  private handleTitleHotspot(id: TitleHotspot['id']): void {
    audioManager.playSfx('ui_click');
    if (id === 'new_campaign') this.hudCallbacks.onNewCampaign();
    else if (id === 'skirmish') this.hudCallbacks.onQuickSkirmish();
    else if (id === 'codex') this.hudCallbacks.onOpenCodex();
    else if (id === 'continue') {
      if (hasSavedGame()) this.hudCallbacks.onContinueCampaign();
      else this.hudCallbacks.onNewCampaign();
    }
  }

  private startNewCampaign(settings: CampaignSettings): void {
    this.lastSettings = { ...settings };
    this.state = generateCampaign(settings);
    saveGameState(this.state);
    this.closeModal();
    this.enterCampaignMode();
    audioManager.playSfx('turn_chime');
    this.showToast(`Welcome aboard, Commander. Click Ark Bay to expand your World-Ark, or right-click stars to send fleets.`, 'amber');
  }

  private enterTitleMode(): void {
    this.closeModal();
    this.clearOverlayPools();
    this.titleBackdropLayer.style.display = 'block';
    if (!this.titleArtImg) {
      const img = document.createElement('img');
      img.src = resolveAssetUrl('./assets/img/title_ark_hero.jpg');
      img.alt = 'World-Ark Fortress';
      this.titleBackdropLayer.innerHTML = '';
      this.titleBackdropLayer.appendChild(img);
      this.titleArtImg = img;
    }
    this.sceneManager.setMode('title');
    audioManager.setMusic('frontier');
    renderTitleHud(this.uiLayer, audioManager.isMuted(), this.hudCallbacks);
  }

  private enterCampaignMode(): void {
    if (!this.state) return;
    if (this.state.activeCombat) {
      this.enterCombatMode();
      return;
    }
    this.switchView('galaxy');
    const home = this.state.systems.find((s) => s.id === this.state!.selectedSystemId);
    if (home) this.sceneManager.galaxyScene.focusSystem(home);
  }

  private switchView(view: 'galaxy' | 'ark'): void {
    if (!this.state) return;
    this.titleBackdropLayer.style.display = 'none';
    this.clearOverlayPools();
    this.sceneManager.setMode(view);
    audioManager.setMusic('frontier');
    this.refreshActiveView();
  }

  private enterCombatMode(): void {
    if (!this.state?.activeCombat) return;
    this.closeModal();
    this.titleBackdropLayer.style.display = 'none';
    this.clearOverlayPools();
    this.sceneManager.setMode('combat');
    this.sceneManager.combatScene.resetCamera();
    audioManager.setMusic('siege');
    this.refreshCombatView();
  }

  private finishCombatAndReturn(): void {
    if (!this.state?.activeCombat) return;
    applyCombatResultsToCampaign(this.state, this.state.activeCombat);
    saveGameState(this.state);
    this.closeModal();
    this.switchView('galaxy');
    if (this.state.victory) {
      this.openModal((el) => renderVictoryModal(el, this.state!, this.modalActions));
    }
  }

  private refreshActiveView(): void {
    const mode = this.sceneManager.getMode();
    if (mode === 'title') {
      renderTitleHud(this.uiLayer, audioManager.isMuted(), this.hudCallbacks);
      return;
    }
    if (!this.state) return;
    if (mode === 'combat') {
      this.refreshCombatView();
      return;
    }
    if (mode === 'galaxy') {
      this.sceneManager.syncGalaxy(this.state);
      renderGalaxyHud(this.uiLayer, this.state, audioManager.isMuted(), this.hudCallbacks);
      this.starLabelEls.clear();
    } else if (mode === 'ark') {
      const playerId = this.state.settings.playerFaction;
      const ark =
        this.state.arks.find((a) => a.id === this.state!.selectedArkId && a.factionId === playerId) ??
        this.state.arks.find((a) => a.factionId === playerId);
      if (ark) {
        this.state.selectedArkId = ark.id;
        this.sceneManager.syncArk(ark, this.state.factions[playerId], this.selectedBuildDefId);
        renderArkBayHud(
          this.uiLayer,
          this.state,
          this.selectedBuildDefId,
          this.inspectedArkCell,
          audioManager.isMuted(),
          this.hudCallbacks
        );
      }
    }
  }

  private refreshCombatView(): void {
    if (!this.state?.activeCombat) return;
    this.sceneManager.syncCombat(this.state, this.state.activeCombat);
    renderCombatHud(this.uiLayer, this.state, audioManager.isMuted(), this.hudCallbacks);
    this.combatBadgeEls.clear();
    if (this.state.activeCombat.phase === 'resolved') {
      this.openModal((el) => renderCombatResultModal(el, this.state!, this.modalActions));
    }
  }

  private handleSelectSystem(systemId: string): void {
    if (!this.state) return;
    audioManager.playSfx('ui_click', 0.65);
    this.state.selectedSystemId = systemId;
    const playerId = this.state.settings.playerFaction;
    const fleetHere = this.state.fleets.find((f) => f.systemId === systemId && f.factionId === playerId);
    if (fleetHere) this.state.selectedFleetId = fleetHere.id;
    const arkHere = this.state.arks.find((a) => a.systemId === systemId && a.factionId === playerId);
    if (arkHere) this.state.selectedArkId = arkHere.id;
    this.refreshActiveView();
  }

  private handleRightClickSystem(systemId: string): void {
    if (!this.state) return;
    this.state.selectedSystemId = systemId;
    if (this.state.selectedFleetId) {
      const res = setFleetDestination(this.state, this.state.selectedFleetId, systemId);
      if (res.ok) {
        audioManager.playSfx('ui_click');
        const name = this.state.systems.find((s) => s.id === systemId)?.name ?? systemId;
        this.showToast(`Fleet route plotted to ${name}.`, 'cyan');
        this.refreshActiveView();
        return;
      }
    }
    this.refreshActiveView();
  }

  private handleArkGridClick(x: number, y: number): void {
    if (!this.state || !this.state.selectedArkId) return;
    const ark = this.state.arks.find((a) => a.id === this.state!.selectedArkId);
    if (!ark) return;
    const existing = ark.modules.find((m) => m.x === x && m.y === y);
    if (existing) {
      audioManager.playSfx('ui_click');
      this.inspectedArkCell = { x, y };
      this.refreshActiveView();
      return;
    }
    if (this.selectedBuildDefId) {
      const res = buildArkModule(this.state, ark.id, this.selectedBuildDefId, x, y);
      if (res.ok) {
        audioManager.playSfx('module_build', 0.85);
        this.inspectedArkCell = { x, y };
        this.showToast(`Welded ${ARK_MODULES[this.selectedBuildDefId]?.name} onto ${ark.name}.`, 'amber');
        this.refreshActiveView();
      } else {
        this.showToast(res.reason ?? 'Cannot place module there.', 'danger');
      }
    }
  }

  private handleCombatHexClick(hex: CombatHex): void {
    if (!this.state?.activeCombat || this.state.activeCombat.phase !== 'player_turn') return;
    const combat = this.state.activeCombat;
    const playerId = this.state.settings.playerFaction;
    const clickedUnit = combat.units.find((u) => u.hp > 0 && !u.retreated && u.q === hex.q && u.r === hex.r);

    // 1. Select own unit
    if (clickedUnit && clickedUnit.factionId === playerId && clickedUnit.kind !== 'mine') {
      audioManager.playSfx('ui_click', 0.7);
      combat.selectedUnitUid = clickedUnit.uid;
      this.refreshCombatView();
      return;
    }

    const sel = combat.units.find((u) => u.uid === combat.selectedUnitUid && u.hp > 0);
    if (!sel || sel.factionId !== playerId) return;

    // 2. Attack hostile unit in range
    if (clickedUnit && clickedUnit.factionId !== playerId) {
      const ok = fireAtCombatUnit(this.state, combat, sel.uid, clickedUnit.uid);
      if (ok) {
        audioManager.playSfx(sel.isSiege ? 'railgun_fire' : 'laser_fire', 0.85);
        this.refreshCombatView();
      } else {
        this.showToast(sel.hasFired ? 'Unit already fired this round.' : 'Target out of weapon range.', 'amber');
      }
      return;
    }

    // 3. Move to reachable empty hex
    if (!clickedUnit) {
      if (moveCombatUnit(combat, sel.uid, hex)) {
        audioManager.playSfx('ui_click', 0.6);
        this.refreshCombatView();
      }
    }
  }

  private syncProjectedOverlays(mode: ViewMode, width: number, height: number): void {
    if (mode === 'title') {
      if (this.titleArtImg) {
        const p = this.sceneManager.titleScene.getParallaxOffset();
        this.titleArtImg.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0) scale(1.04)`;
      }
      const host = this.uiLayer.querySelector('#title-hotspots-layer');
      if (!host) return;
      const projected = this.sceneManager.titleScene.getProjectedHotspots(width, height);
      const showContinue = hasSavedGame();
      for (const h of projected) {
        if (h.id === 'continue' && !showContinue) continue;
        let el = this.titleHotspotEls.get(h.id);
        if (!el) {
          el = document.createElement('div');
          el.className = `reticle-pin ${h.accent === 'cyan' ? 'cyan' : ''}`;
          el.innerHTML = `
            <span class="reticle-ring"><span class="reticle-core"></span></span>
            <span class="reticle-stem"></span>
            <div class="reticle-tag">
              <span class="hotspot-label">${h.label}</span>
              <span class="hotspot-sub">${h.sublabel}</span>
            </div>
          `;
          el.onclick = () => this.handleTitleHotspot(h.id);
          host.appendChild(el);
          this.titleHotspotEls.set(h.id, el);
        }
        el.style.left = `${h.x}px`;
        el.style.top = `${h.y}px`;
        el.classList.toggle('hovered', h.hovered);
      }
    } else if (mode === 'galaxy') {
      const host = this.uiLayer.querySelector('#star-labels-layer');
      if (!host) return;
      const labels = this.sceneManager.galaxyScene.getProjectedLabels(width, height);
      const activeIds = new Set<string>();
      for (const l of labels) {
        activeIds.add(l.id);
        let el = this.starLabelEls.get(l.id);
        if (!el) {
          el = document.createElement('div');
          el.className = 'star-label';
          host.appendChild(el);
          this.starLabelEls.set(l.id, el);
        }
        const pips = [
          l.hasArk ? `<span class="star-pip" style="background:var(--amber-bright);"></span>` : '',
          l.hasPlayerFleet ? `<span class="star-pip" style="background:var(--cyan);"></span>` : '',
          l.hasGhost ? `<span class="star-pip" style="background:#a3d5f7;"></span>` : '',
          l.hasEnemy ? `<span class="star-pip" style="background:var(--danger);"></span>` : '',
        ].join('');
        el.innerHTML = `${pips}<span>${l.name}</span>`;
        el.style.left = `${l.x}px`;
        el.style.top = `${l.y - 10}px`;
        el.classList.toggle('selected', l.selected);
      }
      for (const [id, el] of this.starLabelEls.entries()) {
        if (!activeIds.has(id)) {
          el.remove();
          this.starLabelEls.delete(id);
        }
      }
    } else if (mode === 'combat') {
      const host = this.uiLayer.querySelector('#combat-badges-layer');
      if (!host) return;
      const badges = this.sceneManager.combatScene
        .getProjectedUnitBadges(width, height)
        .filter((b) => b.kind !== 'mine');
      const activeIds = new Set<string>();
      for (const b of badges) {
        activeIds.add(b.uid);
        let el = this.combatBadgeEls.get(b.uid);
        if (!el) {
          el = document.createElement('div');
          el.className = 'combat-badge';
          host.appendChild(el);
          this.combatBadgeEls.set(b.uid, el);
        }
        const hpPct = Math.round((b.hp / Math.max(1, b.maxHp)) * 100);
        const shdPct = b.maxShields > 0 ? Math.round((b.shields / b.maxShields) * 100) : 0;
        el.innerHTML = `
          <div class="combat-badge-name" style="color:${b.color};">${b.name}${b.stunned ? ' [EMP]' : ''}</div>
          <div class="bar-track" style="height:4px;"><div class="bar-fill" style="width:${hpPct}%;background:${b.isPlayer ? 'var(--bio)' : 'var(--danger)'};"></div></div>
          ${b.maxShields > 0 ? `<div class="bar-track" style="height:3px;margin-top:2px;"><div class="bar-fill" style="width:${shdPct}%;background:var(--cyan);"></div></div>` : ''}
        `;
        el.style.left = `${b.x}px`;
        el.style.top = `${b.y - 12}px`;
        el.classList.toggle('selected', b.selected);
      }
      for (const [id, el] of this.combatBadgeEls.entries()) {
        if (!activeIds.has(id)) {
          el.remove();
          this.combatBadgeEls.delete(id);
        }
      }
    }
  }

  private clearOverlayPools(): void {
    this.titleHotspotEls.clear();
    this.starLabelEls.clear();
    this.combatBadgeEls.clear();
  }

  private openModal(renderFn: (container: HTMLElement) => void): void {
    this.modalLayer.classList.add('open');
    renderFn(this.modalLayer);
  }

  private closeModal(): void {
    this.modalLayer.classList.remove('open');
    this.modalLayer.innerHTML = '';
  }

  private showToast(msg: string, tone: 'amber' | 'cyan' | 'danger' = 'amber'): void {
    const el = document.createElement('div');
    el.className = `toast ${tone === 'danger' ? 'danger' : tone === 'cyan' ? 'cyan' : ''}`;
    el.textContent = msg;
    this.toastLayer.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s ease';
      setTimeout(() => el.remove(), 260);
    }, 3400);
  }
}

new CoreGameApp();
