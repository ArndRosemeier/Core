import './styles/main.css';
import { resolveAssetUrl } from './assetsResolver.ts';
import { audioManager } from './audio/AudioManager.ts';
import { ARK_MODULES } from './game/data/modules.ts';
import { FACTIONS } from './game/data/factions.ts';
import { getAiSuggestion, type AdvisorActionPayload, type AiSuggestion } from './game/engine/advisor.ts';
import {
  applyCombatResultsToCampaign,
  autoResolveCombat,
  endPlayerCombatRound,
  fireAtCombatUnit,
  moveCombatUnit,
  retreatCombatSide,
  stepDemoCombatPhase,
  triggerEcmMineSweep,
} from './game/engine/combatEngine.ts';
import { generateCampaign } from './game/engine/galaxyGen.ts';
import {
  createAiDemoCampaign,
  createQuickSiegeSkirmish,
  hasSavedGame,
  loadGameState,
  saveGameState,
} from './game/engine/saveLoad.ts';
import {
  createTutorialCampaign,
  ensureTutorialCombatMines,
  exitTutorial,
  getCurrentTutorialStep,
  launchTutorialSkirmish,
  recordTutorialEvent,
  skipTutorialStep,
  type TutorialEventKind,
} from './game/engine/tutorial.ts';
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
import type { CampaignSettings, CombatHex, FactionId, GameState, MineDoctrine, ShipClassId } from './game/types.ts';
import { SceneManager, type ViewMode } from './render/SceneManager.ts';
import { modelLibrary } from './render/ModelLibrary.ts';
import type { TitleHotspot } from './render/TitleScene.ts';
import {
  renderArkBayHud,
  renderCombatHud,
  renderDemoArkHud,
  renderDemoCombatHud,
  renderDemoGalaxyHud,
  renderGalaxyHud,
  renderTitleHud,
  type DemoUiState,
  type HudCallbacks,
} from './ui/hud.ts';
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
  private advisorOpen = false;
  private advisorSuggestion: AiSuggestion | null = null;
  private demoTimerId: number | null = null;
  private demoState: DemoUiState = {
    paused: false,
    speed: 1,
    watchBattles: true,
    watchedFactionId: 'crucible',
  };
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
        if (this.state.demoMode) this.hudCallbacks.onDemoTogglePause();
        else this.hudCallbacks.onEndTurn();
      }
    });
  }

  private get modalActions(): ModalActions {
    return {
      closeModal: () => this.closeModal(),
      startCampaign: (settings) => this.startNewCampaign(settings),
      onStateChanged: () => {
        if (this.state && !this.state.demoMode) {
          const playerId = this.state.settings.playerFaction;
          if (this.state.factions[playerId]?.activeTechId) {
            this.notifyTutorial('tech_selected');
          }
        }
        this.refreshActiveView();
      },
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
      onStartTutorial: () => {
        audioManager.playSfx('turn_chime');
        this.startTutorialCampaign();
      },
      onContinueCampaign: () => {
        audioManager.playSfx('turn_chime');
        const loaded = loadGameState();
        if (!loaded) {
          this.showToast('No saved campaign found.', 'danger');
          return;
        }
        this.stopDemoLoop();
        this.advisorOpen = false;
        this.advisorSuggestion = null;
        this.state = loaded;
        this.state.demoMode = false;
        this.enterCampaignMode();
      },
      onWatchAiDemo: () => {
        audioManager.playSfx('turn_chime');
        this.startAiDemo();
      },
      onToggleAdvisor: () => {
        if (!this.state || this.state.demoMode) return;
        audioManager.playSfx('ecm_sweep', 0.6);
        this.advisorOpen = !this.advisorOpen;
        if (this.advisorOpen) {
          this.recomputeAdvisorSuggestion();
          const mode = this.sceneManager.getMode();
          if (mode === 'combat') this.notifyTutorial('combat_ask_ai');
          else this.notifyTutorial('ask_ai_opened');
        } else {
          this.advisorSuggestion = null;
        }
        this.refreshActiveView();
      },
      onRefreshAdvisor: () => {
        if (!this.state || this.state.demoMode) return;
        audioManager.playSfx('ui_click', 0.75);
        this.advisorOpen = true;
        this.recomputeAdvisorSuggestion();
        this.refreshActiveView();
      },
      onCloseAdvisor: () => {
        audioManager.playSfx('ui_click', 0.65);
        this.advisorOpen = false;
        this.advisorSuggestion = null;
        this.refreshActiveView();
      },
      onExecuteAdvisor: () => {
        if (!this.advisorSuggestion?.actionPayload) return;
        this.executeAdvisorAction(this.advisorSuggestion.actionPayload);
      },
      onTutorialSkip: () => {
        if (!this.state) return;
        audioManager.playSfx('ui_click', 0.75);
        const res = skipTutorialStep(this.state);
        if (res.completed) {
          this.showToast('Tutorial completed! Full Shattered Frontier sandbox unlocked.', 'cyan');
        }
        saveGameState(this.state);
        this.refreshActiveView();
      },
      onTutorialFocus: () => {
        audioManager.playSfx('ui_click', 0.75);
        this.handleTutorialFocus();
      },
      onTutorialExit: () => {
        if (!this.state) return;
        audioManager.playSfx('ui_click', 0.7);
        exitTutorial(this.state);
        saveGameState(this.state);
        this.showToast('Tutorial dismissed—continue commanding freely in sandbox mode.', 'amber');
        this.refreshActiveView();
      },
      onTutorialLaunchSkirmish: () => {
        if (!this.state) return;
        audioManager.playSfx('comms_hail', 0.85);
        if (launchTutorialSkirmish(this.state)) {
          this.enterCombatMode();
          this.showToast('Tutorial 3D Skirmish engaged! Try ECM Mine-Sweep, flanking, or ASK AI → EXECUTE.', 'cyan');
        }
      },
      onDemoTogglePause: () => {
        audioManager.playSfx('ui_click', 0.7);
        this.demoState.paused = !this.demoState.paused;
        if (this.demoState.paused) this.stopDemoLoop();
        else this.scheduleDemoTick();
        this.refreshActiveView();
      },
      onDemoCycleSpeed: () => {
        audioManager.playSfx('ui_click', 0.7);
        this.demoState.speed = this.demoState.speed === 1 ? 2 : this.demoState.speed === 2 ? 4 : 1;
        if (!this.demoState.paused) this.scheduleDemoTick();
        this.refreshActiveView();
      },
      onDemoToggleWatchBattles: () => {
        audioManager.playSfx('ui_click', 0.7);
        this.demoState.watchBattles = !this.demoState.watchBattles;
        this.showToast(
          this.demoState.watchBattles ? 'Live 3D AI battles enabled' : 'Macro timelapse mode (auto-resolving battles on map)',
          'cyan'
        );
        this.refreshActiveView();
      },
      onDemoFocusFaction: (factionId, openArkBay = false) => {
        if (!this.state) return;
        audioManager.playSfx('ui_click', 0.7);
        this.demoState.watchedFactionId = factionId;
        const ark = this.state.arks.find((a) => a.factionId === factionId);
        if (ark) {
          this.state.selectedArkId = ark.id;
          this.state.selectedSystemId = ark.systemId;
          const sys = this.state.systems.find((s) => s.id === ark.systemId);
          if (sys && !openArkBay && this.sceneManager.getMode() === 'galaxy') {
            this.sceneManager.galaxyScene.focusSystem(sys);
          }
        }
        if (openArkBay) this.switchView('ark');
        else this.refreshActiveView();
      },
      onDemoTakeCommand: () => {
        this.takeCommandFromDemo();
      },
      onDemoSkipBattle: () => {
        if (!this.state?.activeCombat) return;
        audioManager.playSfx('ui_click');
        autoResolveCombat(this.state, this.state.activeCombat);
        applyCombatResultsToCampaign(this.state, this.state.activeCombat);
        this.switchView('galaxy');
        if (!this.demoState.paused) this.scheduleDemoTick();
      },
      onQuickSkirmish: () => {
        audioManager.playSfx('comms_hail');
        this.advisorOpen = false;
        this.advisorSuggestion = null;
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
          ensureTutorialCombatMines(this.state);
          this.notifyTutorial('combat_started');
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
        } else if (getCurrentTutorialStep(this.state)?.id === 'advance_or_skirmish') {
          this.showToast('Turn advanced! Click LAUNCH TUTORIAL SKIRMISH in the Mentor Banner to jump straight into 3D Combat.', 'cyan');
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
        else {
          this.showToast('Strike Fleet jump vector plotted.', 'cyan');
          this.notifyTutorial('fleet_route_plotted');
        }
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
          this.notifyTutorial('mine_doctrine_changed');
          this.refreshActiveView();
        }
      },
      onQueueShip: (classId: ShipClassId) => {
        if (!this.state || !this.state.selectedArkId) return;
        const res = queueShipConstruction(this.state, this.state.selectedArkId, classId);
        audioManager.playSfx('module_build', 0.7);
        if (!res.ok) this.showToast(res.reason ?? 'Cannot queue ship', 'danger');
        else {
          this.showToast(`Queued ship construction in Ark Drydock.`, 'cyan');
          this.notifyTutorial('ship_queued');
        }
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
          this.notifyTutorial('combat_action');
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
    this.stopDemoLoop();
    this.advisorOpen = false;
    this.advisorSuggestion = null;
    this.lastSettings = { ...settings };
    this.state = generateCampaign(settings);
    saveGameState(this.state);
    this.closeModal();
    this.enterCampaignMode();
    audioManager.playSfx('turn_chime');
    this.showToast(`Welcome aboard, Commander. Click Ark Bay to expand your World-Ark, or right-click stars to send fleets.`, 'amber');
  }

  private startTutorialCampaign(): void {
    this.stopDemoLoop();
    this.advisorOpen = false;
    this.advisorSuggestion = null;
    this.closeModal();
    this.state = createTutorialCampaign();
    saveGameState(this.state);
    this.enterCampaignMode();
    this.showToast('Guided Tutorial ready! Follow the Mentor Banner below to master CORE.', 'cyan');
  }

  private notifyTutorial(event: TutorialEventKind, detail?: { systemId?: string }): void {
    if (!this.state?.tutorial?.active) return;
    const res = recordTutorialEvent(this.state, event, detail);
    if (res.completed) {
      audioManager.playSfx('turn_chime', 0.9);
      this.showToast('TUTORIAL COMPLETE! You have graduated to full Shattered Frontier command.', 'cyan');
      saveGameState(this.state);
    } else if (res.advanced && res.stepTitle) {
      audioManager.playSfx('turn_chime', 0.55);
      this.showToast(`Step complete! Next: ${res.stepTitle}`, 'cyan');
      saveGameState(this.state);
    }
  }

  private handleTutorialFocus(): void {
    if (!this.state) return;
    const step = getCurrentTutorialStep(this.state);
    if (!step) return;
    const tut = this.state.tutorial!;

    if (step.preferredView === 'galaxy' && this.sceneManager.getMode() !== 'galaxy' && !this.state.activeCombat) {
      this.switchView('galaxy');
    } else if (step.preferredView === 'ark' && this.sceneManager.getMode() !== 'ark' && !this.state.activeCombat) {
      this.switchView('ark');
    }

    if (step.id === 'survey_map' || step.id === 'plot_fleet') {
      const target = this.state.systems.find((s) => s.id === tut.targetSystemId);
      if (target) {
        this.state.selectedSystemId = target.id;
        this.sceneManager.galaxyScene.focusSystem(target);
        if (step.id === 'survey_map') {
          this.notifyTutorial('select_system', { systemId: target.id });
        }
        this.refreshActiveView();
      }
    } else if (step.id === 'advance_or_skirmish') {
      const skSys = this.state.systems.find((s) => s.id === tut.skirmishSystemId);
      if (skSys && this.sceneManager.getMode() === 'galaxy') {
        this.state.selectedSystemId = skSys.id;
        this.sceneManager.galaxyScene.focusSystem(skSys);
        this.refreshActiveView();
      }
    }

    if (step.highlightSelector) {
      const targetEl = this.uiLayer.querySelector<HTMLElement>(step.highlightSelector);
      if (targetEl) {
        targetEl.classList.remove('tutorial-focus-pulse');
        void targetEl.offsetWidth;
        targetEl.classList.add('tutorial-focus-pulse');
        window.setTimeout(() => targetEl.classList.remove('tutorial-focus-pulse'), 2800);
      }
    }
  }

  private recomputeAdvisorSuggestion(): void {
    if (!this.state || this.state.demoMode || !this.advisorOpen) {
      this.advisorSuggestion = null;
      return;
    }
    const mode = this.sceneManager.getMode();
    if (mode === 'title') {
      this.advisorSuggestion = null;
      return;
    }
    this.advisorSuggestion = getAiSuggestion(this.state, mode);
  }

  private executeAdvisorAction(payload: AdvisorActionPayload): void {
    if (!this.state || this.state.demoMode) return;
    switch (payload.type) {
      case 'combat_ecm_sweep': {
        const combat = this.state.activeCombat;
        if (!combat) return;
        combat.selectedUnitUid = payload.unitUid;
        if (triggerEcmMineSweep(this.state, combat, payload.unitUid)) {
          audioManager.playSfx('ecm_sweep', 0.9);
          this.notifyTutorial('combat_action');
          this.showToast('Advisor executed ECM Mine-Sweep!', 'cyan');
        }
        this.refreshCombatView();
        return;
      }
      case 'combat_fire': {
        const combat = this.state.activeCombat;
        if (!combat) return;
        combat.selectedUnitUid = payload.actorUid;
        const actor = combat.units.find((u) => u.uid === payload.actorUid);
        if (fireAtCombatUnit(this.state, combat, payload.actorUid, payload.targetUid)) {
          audioManager.playSfx(actor?.isSiege ? 'railgun_fire' : 'laser_fire', 0.85);
          this.notifyTutorial('combat_action');
        }
        this.refreshCombatView();
        return;
      }
      case 'combat_move': {
        const combat = this.state.activeCombat;
        if (!combat) return;
        combat.selectedUnitUid = payload.unitUid;
        const moved = moveCombatUnit(combat, payload.unitUid, payload.hex);
        if (moved) {
          audioManager.playSfx('ui_click', 0.65);
          this.notifyTutorial('combat_action');
          if (payload.thenEcmSweep) {
            if (triggerEcmMineSweep(this.state, combat, payload.unitUid)) {
              audioManager.playSfx('ecm_sweep', 0.9);
            }
          } else if (payload.thenFireTargetUid) {
            const actor = combat.units.find((u) => u.uid === payload.unitUid);
            if (fireAtCombatUnit(this.state, combat, payload.unitUid, payload.thenFireTargetUid)) {
              audioManager.playSfx(actor?.isSiege ? 'railgun_fire' : 'laser_fire', 0.85);
            }
          }
        }
        this.refreshCombatView();
        return;
      }
      case 'combat_end_round':
        this.hudCallbacks.onCombatEndRound();
        return;
      case 'combat_retreat':
        this.hudCallbacks.onCombatRetreat();
        return;
      case 'ark_repair':
        this.state.selectedArkId = payload.arkId;
        this.hudCallbacks.onRepairArk();
        return;
      case 'ark_build_module': {
        this.state.selectedArkId = payload.arkId;
        const res = buildArkModule(this.state, payload.arkId, payload.defId, payload.x, payload.y);
        if (res.ok) {
          audioManager.playSfx('module_build', 0.85);
          this.inspectedArkCell = { x: payload.x, y: payload.y };
          this.showToast(`Advisor welded ${ARK_MODULES[payload.defId]?.name ?? payload.defId} at (${payload.x}, ${payload.y}).`, 'amber');
          this.notifyTutorial('module_built');
        } else {
          this.showToast(res.reason ?? 'Could not build module.', 'danger');
        }
        this.refreshActiveView();
        return;
      }
      case 'ark_queue_ship':
        this.state.selectedArkId = payload.arkId;
        this.hudCallbacks.onQueueShip(payload.classId);
        return;
      case 'ark_change_doctrine':
        this.state.selectedArkId = payload.arkId;
        this.hudCallbacks.onChangeMineDoctrine(payload.doctrine);
        return;
      case 'galaxy_open_tech':
        this.hudCallbacks.onOpenTech();
        return;
      case 'galaxy_open_comms': {
        audioManager.playSfx('comms_hail', 0.85);
        const pending = payload.factionId ?? this.state.pendingCommsFactionId;
        this.state.pendingCommsFactionId = null;
        this.openModal((el) => renderHyperspaceCommsModal(el, this.state!, pending, this.modalActions));
        return;
      }
      case 'galaxy_move_fleet': {
        this.state.selectedFleetId = payload.fleetId;
        this.state.selectedSystemId = payload.systemId;
        const res = setFleetDestination(this.state, payload.fleetId, payload.systemId);
        if (res.ok) {
          audioManager.playSfx('ui_click');
          const sys = this.state.systems.find((s) => s.id === payload.systemId);
          if (sys && this.sceneManager.getMode() === 'galaxy') {
            this.sceneManager.galaxyScene.focusSystem(sys);
          }
          this.showToast(`Advisor plotted fleet route to ${sys?.name ?? payload.systemId}.`, 'cyan');
          this.notifyTutorial('fleet_route_plotted');
        } else {
          this.showToast(res.reason ?? 'Cannot plot route.', 'danger');
        }
        this.refreshActiveView();
        return;
      }
      case 'galaxy_move_ark': {
        this.state.selectedArkId = payload.arkId;
        this.state.selectedSystemId = payload.systemId;
        const res = setArkDestination(this.state, payload.arkId, payload.systemId);
        if (res.ok) {
          audioManager.playSfx('turn_chime', 0.65);
          const sys = this.state.systems.find((s) => s.id === payload.systemId);
          if (sys && this.sceneManager.getMode() === 'galaxy') {
            this.sceneManager.galaxyScene.focusSystem(sys);
          }
          this.showToast(`World-Ark crawl plotted to ${sys?.name ?? payload.systemId}.`, 'amber');
        } else {
          this.showToast(res.reason ?? 'Cannot move Ark.', 'danger');
        }
        this.refreshActiveView();
        return;
      }
      case 'galaxy_split_ghost':
        this.hudCallbacks.onSplitGhostCell(payload.fleetId);
        return;
      case 'galaxy_stealth_op':
        this.hudCallbacks.onRunStealthOp(payload.fleetId, payload.mission);
        return;
      case 'galaxy_open_ark_bay':
        this.switchView('ark');
        return;
      case 'galaxy_end_turn':
        this.hudCallbacks.onEndTurn();
        return;
    }
  }

  private startAiDemo(): void {
    this.stopDemoLoop();
    this.advisorOpen = false;
    this.advisorSuggestion = null;
    this.closeModal();
    this.state = createAiDemoCampaign();
    this.demoState = {
      paused: false,
      speed: 1,
      watchBattles: true,
      watchedFactionId: this.state.settings.playerFaction,
    };
    this.switchView('galaxy');
    // Pull camera back slightly so the entire 4-faction frontier is visible at once!
    const centerSys = this.state.systems[0];
    if (centerSys) {
      this.sceneManager.galaxyScene.controls.target.set(centerSys.x, 0, centerSys.z);
      this.sceneManager.galaxyScene.camera.position.set(0, 44, 48);
      this.sceneManager.galaxyScene.controls.update();
    }
    this.showToast('AI vs. AI Demo started! Sit back and watch 4 World-Ark civilizations battle across the frontier.', 'cyan');
    this.scheduleDemoTick();
  }

  private stopDemoLoop(): void {
    if (this.demoTimerId !== null) {
      window.clearTimeout(this.demoTimerId);
      this.demoTimerId = null;
    }
  }

  private scheduleDemoTick(overrideMs?: number): void {
    this.stopDemoLoop();
    if (!this.state?.demoMode || this.demoState.paused || this.state.victory) return;

    const inCombat = Boolean(this.state.activeCombat);
    const baseMs = inCombat
      ? this.demoState.speed === 1
        ? 1480
        : this.demoState.speed === 2
          ? 840
          : 440
      : this.demoState.speed === 1
        ? 1750
        : this.demoState.speed === 2
          ? 920
          : 460;

    this.demoTimerId = window.setTimeout(() => {
      this.demoTimerId = null;
      this.runDemoStep();
    }, overrideMs ?? baseMs);
  }

  private runDemoStep(): void {
    if (!this.state?.demoMode || this.demoState.paused || this.state.victory) return;

    // 1. Live AI vs. AI Tactical Battle Stepping!
    if (this.state.activeCombat) {
      const combat = this.state.activeCombat;
      if (combat.phase === 'resolved') {
        applyCombatResultsToCampaign(this.state, combat);
        this.switchView('galaxy');
        if (this.state.victory) {
          this.stopDemoLoop();
          this.openModal((el) => renderVictoryModal(el, this.state!, this.modalActions));
          return;
        }
        this.scheduleDemoTick(1100);
        return;
      }

      const stepRes = stepDemoCombatPhase(this.state, combat);
      const evs = combat.recentEvents;
      if (evs.some((e) => e.type === 'mine_burst')) audioManager.playSfx('mine_detonate', 0.72);
      else if (evs.some((e) => e.type === 'ecm_sweep')) audioManager.playSfx('ecm_sweep', 0.72);
      else if (evs.some((e) => e.weaponKind === 'railgun')) audioManager.playSfx('railgun_fire', 0.68);
      else if (evs.some((e) => e.type === 'fire')) audioManager.playSfx('laser_fire', 0.62);

      this.refreshCombatView();
      if (stepRes === 'resolved') {
        const winName = combat.winnerFactionId ? FACTIONS[combat.winnerFactionId].name : 'Draw';
        this.showToast(`Battle of ${combat.systemName} won by ${winName} (+${combat.salvageAlloy} Alloy salvage)!`, 'amber');
        this.scheduleDemoTick(2200);
      } else {
        this.scheduleDemoTick();
      }
      return;
    }

    // 2. Strategic Frontier Turn Step!
    const res = advanceTurn(this.state, { watchDemoBattles: this.demoState.watchBattles });
    if (res.triggeredCombat && this.state.activeCombat) {
      audioManager.playSfx('comms_hail', 0.7);
      this.enterCombatMode();
      this.scheduleDemoTick(1100);
      return;
    }
    if (this.state.victory) {
      this.stopDemoLoop();
      this.refreshActiveView();
      this.openModal((el) => renderVictoryModal(el, this.state!, this.modalActions));
      return;
    }
    this.refreshActiveView();
    this.scheduleDemoTick();
  }

  private takeCommandFromDemo(): void {
    if (!this.state) return;
    this.stopDemoLoop();
    const targetId = this.demoState.watchedFactionId as FactionId;
    const chosen = this.state.factions[targetId] && !this.state.factions[targetId].eliminated
      ? targetId
      : Object.values(this.state.factions).find((f) => !f.eliminated)?.id ?? this.state.settings.playerFaction;

    this.state.demoMode = false;
    this.state.settings.playerFaction = chosen;
    for (const f of Object.values(this.state.factions)) {
      f.isPlayer = f.id === chosen;
    }
    const ark = this.state.arks.find((a) => a.factionId === chosen);
    if (ark) {
      this.state.selectedArkId = ark.id;
      this.state.selectedSystemId = ark.systemId;
    }
    saveGameState(this.state);
    audioManager.playSfx('comms_hail');
    this.showToast(`You have taken direct command of ${FACTIONS[chosen].name}!`, 'amber');
    this.refreshActiveView();
  }

  private enterTitleMode(): void {
    this.stopDemoLoop();
    this.advisorOpen = false;
    this.advisorSuggestion = null;
    this.toastLayer.classList.remove('above-tutorial');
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
    if (view === 'ark' && !this.state.demoMode) {
      this.notifyTutorial('view_ark');
    }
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
    this.advisorOpen = false;
    this.advisorSuggestion = null;
    this.notifyTutorial('combat_finished');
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
      this.toastLayer.classList.remove('above-tutorial');
      renderTitleHud(this.uiLayer, audioManager.isMuted(), this.hudCallbacks);
      return;
    }
    if (!this.state) return;
    if (mode === 'combat') {
      this.refreshCombatView();
      return;
    }
    this.toastLayer.classList.toggle('above-tutorial', Boolean(getCurrentTutorialStep(this.state) && !this.state.demoMode));
    if (this.advisorOpen && !this.state.demoMode) {
      this.recomputeAdvisorSuggestion();
    } else {
      this.advisorSuggestion = null;
    }

    if (mode === 'galaxy') {
      this.sceneManager.syncGalaxy(this.state);
      if (this.state.demoMode) {
        renderDemoGalaxyHud(this.uiLayer, this.state, this.demoState, audioManager.isMuted(), this.hudCallbacks);
      } else {
        renderGalaxyHud(this.uiLayer, this.state, audioManager.isMuted(), this.advisorSuggestion, this.hudCallbacks);
      }
      this.starLabelEls.clear();
    } else if (mode === 'ark') {
      if (this.state.demoMode) {
        const ark =
          this.state.arks.find((a) => a.factionId === this.demoState.watchedFactionId) ??
          this.state.arks[0];
        if (ark) {
          this.sceneManager.syncArk(ark, this.state.factions[ark.factionId], null);
          renderDemoArkHud(this.uiLayer, this.state, this.demoState, audioManager.isMuted(), this.hudCallbacks);
        }
        return;
      }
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
          this.advisorSuggestion,
          this.hudCallbacks
        );
      }
    }
  }

  private refreshCombatView(): void {
    if (!this.state?.activeCombat) return;
    this.toastLayer.classList.toggle('above-tutorial', Boolean(getCurrentTutorialStep(this.state) && !this.state.demoMode));
    this.sceneManager.syncCombat(this.state, this.state.activeCombat);
    if (this.state.demoMode) {
      renderDemoCombatHud(this.uiLayer, this.state, this.demoState, audioManager.isMuted(), this.hudCallbacks);
      this.combatBadgeEls.clear();
      return;
    }
    if (this.advisorOpen) {
      this.recomputeAdvisorSuggestion();
    } else {
      this.advisorSuggestion = null;
    }
    renderCombatHud(this.uiLayer, this.state, audioManager.isMuted(), this.advisorSuggestion, this.hudCallbacks);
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
    this.notifyTutorial('select_system', { systemId });
    this.refreshActiveView();
  }

  private handleRightClickSystem(systemId: string): void {
    if (!this.state || this.state.demoMode) return;
    this.state.selectedSystemId = systemId;
    if (this.state.selectedFleetId) {
      const res = setFleetDestination(this.state, this.state.selectedFleetId, systemId);
      if (res.ok) {
        audioManager.playSfx('ui_click');
        const name = this.state.systems.find((s) => s.id === systemId)?.name ?? systemId;
        this.showToast(`Fleet route plotted to ${name}.`, 'cyan');
        this.notifyTutorial('fleet_route_plotted');
        this.refreshActiveView();
        return;
      }
    }
    this.refreshActiveView();
  }

  private handleArkGridClick(x: number, y: number): void {
    if (!this.state || this.state.demoMode || !this.state.selectedArkId) return;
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
        this.notifyTutorial('module_built');
        this.refreshActiveView();
      } else {
        this.showToast(res.reason ?? 'Cannot place module there.', 'danger');
      }
    }
  }

  private handleCombatHexClick(hex: CombatHex): void {
    if (!this.state?.activeCombat || this.state.demoMode || this.state.activeCombat.phase !== 'player_turn') return;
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
        this.notifyTutorial('combat_action');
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
        this.notifyTutorial('combat_action');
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
