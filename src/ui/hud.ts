import { resolveAssetUrl } from '../assetsResolver.ts';
import { FACTIONS } from '../game/data/factions.ts';
import { ARK_MODULES, ARK_MODULE_LIST } from '../game/data/modules.ts';
import { SHIP_CLASSES, SHIP_CLASS_LIST } from '../game/data/ships.ts';
import { TECH_MAP } from '../game/data/techTree.ts';
import type { AiSuggestion } from '../game/engine/advisor.ts';
import { canPlaceModuleAt, computeArkStats, getModuleAt } from '../game/engine/arkGrid.ts';
import { hasSavedGame } from '../game/engine/saveLoad.ts';
import { getCurrentTutorialStep, TUTORIAL_STEPS } from '../game/engine/tutorial.ts';
import type {
  GameState,
  MineDoctrine,
  ShipClassId,
  StealthMissionType,
} from '../game/types.ts';
import type { ViewMode } from '../render/SceneManager.ts';

export interface DemoUiState {
  paused: boolean;
  speed: 1 | 2 | 4;
  watchBattles: boolean;
  watchedFactionId: string;
}

export interface HudCallbacks {
  onNewCampaign: () => void;
  onStartTutorial: () => void;
  onContinueCampaign: () => void;
  onWatchAiDemo: () => void;
  onQuickSkirmish: () => void;
  onOpenCodex: () => void;
  onToggleMute: () => void;
  onSwitchView: (view: 'galaxy' | 'ark') => void;
  onOpenTech: () => void;
  onOpenFleetDesigner: () => void;
  onOpenComms: () => void;
  onEndTurn: () => void;
  onSaveGame: () => void;
  onReturnToTitle: () => void;
  onToggleAdvisor: () => void;
  onExecuteAdvisor: () => void;
  onRefreshAdvisor: () => void;
  onCloseAdvisor: () => void;
  onTutorialSkip: () => void;
  onTutorialFocus: () => void;
  onTutorialExit: () => void;
  onTutorialLaunchSkirmish: () => void;
  onDemoTogglePause: () => void;
  onDemoCycleSpeed: () => void;
  onDemoToggleWatchBattles: () => void;
  onDemoFocusFaction: (factionId: string, openArkBay?: boolean) => void;
  onDemoTakeCommand: () => void;
  onDemoSkipBattle: () => void;
  onSelectArk: (arkId: string) => void;
  onSelectFleet: (fleetId: string) => void;
  onMoveSelectedArkToSelectedSystem: () => void;
  onMoveSelectedFleetToSelectedSystem: () => void;
  onDeploySensorRelay: () => void;
  onSplitGhostCell: (fleetId: string) => void;
  onRunStealthOp: (fleetId: string, mission: StealthMissionType) => void;
  onSelectBuildModule: (defId: string | null) => void;
  onClickArkGridCell: (x: number, y: number) => void;
  onDemolishModule: (uid: string) => void;
  onRepairArk: () => void;
  onChangeMineDoctrine: (doc: MineDoctrine) => void;
  onQueueShip: (classId: ShipClassId) => void;
  onCommissionDaughterArk: () => void;
  onCombatEcmSweep: () => void;
  onCombatEndRound: () => void;
  onCombatAutoResolve: () => void;
  onCombatRetreat: () => void;
  onCombatSelectUnit: (uid: string) => void;
}

export function renderTitleHud(container: HTMLElement, isMuted: boolean, cb: HudCallbacks): void {
  const canContinue = hasSavedGame();
  container.innerHTML = `
    <div class="title-shell">
      <div class="title-vignette"></div>
      <div class="title-top-controls">
        <button class="btn btn-sm" id="btn-title-mute">${isMuted ? 'AUDIO: MUTED' : 'AUDIO: ON'}</button>
        <button class="btn btn-sm" id="btn-title-codex">CODEX</button>
      </div>

      <div id="title-hotspots-layer" style="position:fixed;inset:0;pointer-events:none;z-index:12;"></div>

      <div class="title-hero">
        <div class="title-eyebrow">LIVING ARKS OF THE SHATTERED FRONTIER</div>

        <h1 class="sr-only">CORE</h1>
        <svg class="title-wordmark-svg" viewBox="0 0 420 92" aria-hidden="true">
          <defs>
            <linearGradient id="coreGold" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stop-color="#fff4d6" />
              <stop offset="48%" stop-color="#e9c171" />
              <stop offset="100%" stop-color="#9e6d24" />
            </linearGradient>
            <linearGradient id="coreSteel" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stop-color="#f7fbff" />
              <stop offset="55%" stop-color="#c3d0de" />
              <stop offset="100%" stop-color="#6e8094" />
            </linearGradient>
          </defs>
          <!-- C -->
          <path d="M 74 18 L 28 18 L 14 32 L 14 60 L 28 74 L 74 74 L 74 62 L 34 62 L 26 54 L 26 38 L 34 30 L 74 30 Z" fill="url(#coreSteel)" />
          <!-- O with sculpted concentric Core ring -->
          <path d="M 122 18 L 166 18 L 180 32 L 180 60 L 166 74 L 122 74 L 108 60 L 108 32 Z M 128 30 L 120 38 L 120 54 L 128 62 L 160 62 L 168 54 L 168 38 L 160 30 Z" fill="url(#coreGold)" />
          <circle cx="144" cy="46" r="10" fill="none" stroke="#ffd884" stroke-width="2.5" opacity="0.9" />
          <circle cx="144" cy="46" r="4" fill="#fff2cc" />
          <!-- R -->
          <path d="M 218 18 L 274 18 L 286 30 L 286 44 L 274 54 L 264 54 L 288 74 L 270 74 L 248 54 L 230 54 L 230 74 L 218 74 Z M 230 30 L 230 43 L 268 43 L 274 38 L 274 35 L 268 30 Z" fill="url(#coreSteel)" />
          <!-- E -->
          <path d="M 326 18 L 392 18 L 392 30 L 338 30 L 338 40 L 380 40 L 380 51 L 338 51 L 338 62 L 392 62 L 392 74 L 326 74 Z" fill="url(#coreSteel)" />
          <line x1="14" y1="86" x2="392" y2="86" stroke="url(#coreGold)" stroke-width="1.2" opacity="0.55" />
        </svg>

        <p class="title-tagline">
          Command colossal modular World-Arks across a ruined frontier. Wrap your mobile city in autonomous smart minefields, infiltrate rivals with cloaked Ghost Runners, and shatter rival bastions.
        </p>

        <div class="title-menu">
          <button class="btn btn-primary" id="btn-title-new">
            <span>NEW CAMPAIGN</span>
            <span class="mono" style="font-size:11px;letter-spacing:0.12em;">LAUNCH</span>
          </button>
          <button class="btn btn-tutorial" id="btn-title-tutorial">
            <span>TUTORIAL</span>
            <span class="mono" style="font-size:11px;letter-spacing:0.12em;">GUIDED</span>
          </button>
          ${
            canContinue
              ? `<button class="btn btn-cyan" id="btn-title-continue">
                  <span>CONTINUE CAMPAIGN</span>
                  <span class="mono" style="font-size:11px;letter-spacing:0.12em;">RESUME</span>
                </button>`
              : ''
          }
          <button class="btn btn-cyan" id="btn-title-demo">
            <span>WATCH AI vs. AI DEMO</span>
            <span class="mono" style="font-size:11px;letter-spacing:0.12em;">SPECTATE</span>
          </button>
          <button class="btn" id="btn-title-skirmish">
            <span>3D ARK SIEGE SANDBOX</span>
            <span class="mono" style="font-size:11px;letter-spacing:0.12em;">ENGAGE</span>
          </button>
          <button class="btn" id="btn-title-codex-main">
            <span>FRONTIER CODEX</span>
            <span class="mono" style="font-size:11px;letter-spacing:0.12em;">INTEL</span>
          </button>
        </div>

        <div class="title-footer-hint">
          CLICK THE WORLD-ARK OR TACTICAL RETICLES TO EXPLORE · ORIGINAL LYRIA SCORE
        </div>
      </div>
    </div>
  `;

  (container.querySelector('#btn-title-new') as HTMLButtonElement).onclick = cb.onNewCampaign;
  (container.querySelector('#btn-title-tutorial') as HTMLButtonElement).onclick = cb.onStartTutorial;
  const cont = container.querySelector('#btn-title-continue') as HTMLButtonElement | null;
  if (cont) cont.onclick = cb.onContinueCampaign;
  (container.querySelector('#btn-title-demo') as HTMLButtonElement).onclick = cb.onWatchAiDemo;
  (container.querySelector('#btn-title-skirmish') as HTMLButtonElement).onclick = cb.onQuickSkirmish;
  (container.querySelector('#btn-title-codex') as HTMLButtonElement).onclick = cb.onOpenCodex;
  (container.querySelector('#btn-title-codex-main') as HTMLButtonElement).onclick = cb.onOpenCodex;
  (container.querySelector('#btn-title-mute') as HTMLButtonElement).onclick = cb.onToggleMute;
}

function buildTopBarHtml(state: GameState, view: ViewMode, isMuted: boolean, advisorOpen: boolean): string {
  const playerId = state.settings.playerFaction;
  const fDef = FACTIONS[playerId];
  const fState = state.factions[playerId];
  const myArks = state.arks.filter((a) => a.factionId === playerId);

  let alloyNet = 0;
  let fluxNet = 0;
  let dataNet = 0;
  let crewCap = 0;
  for (const a of myArks) {
    const st = computeArkStats(a, fState);
    alloyNet += st.alloyIncome;
    fluxNet += st.fluxIncome;
    dataNet += st.dataIncome;
    crewCap += st.crewCap;
  }
  const activeTech = fState.activeTechId ? TECH_MAP[fState.activeTechId] : null;

  return `
    <header class="panel topbar">
      <div class="topbar-brand">
        <img class="topbar-portrait" src="${resolveAssetUrl(fDef.portrait)}" alt="${fDef.leaderName}" />
        <div>
          <div class="topbar-title">CORE</div>
          <div class="mono" style="font-size:10px;color:${fDef.primaryColor};">${fDef.name.toUpperCase()}</div>
        </div>
      </div>

      <div class="res-strip">
        <div class="res-item">
          <span class="res-label">Alloy</span>
          <span class="res-val text-amber">${Math.floor(fState.resources.alloy)}<span class="res-delta">+${alloyNet}</span></span>
        </div>
        <div class="res-item">
          <span class="res-label">Flux</span>
          <span class="res-val text-cyan">${Math.floor(fState.resources.flux)}<span class="res-delta">+${fluxNet}</span></span>
        </div>
        <div class="res-item">
          <span class="res-label">Crew</span>
          <span class="res-val text-bio">${Math.floor(fState.resources.crew)}<span class="res-delta">/${crewCap}</span></span>
        </div>
        <div class="res-item">
          <span class="res-label">Data</span>
          <span class="res-val">${Math.floor(fState.resources.data)}<span class="res-delta text-cyan">+${dataNet}</span></span>
        </div>
      </div>

      <nav class="nav-tabs">
        <button class="nav-tab ${view === 'galaxy' ? 'active' : ''}" id="tab-galaxy">STAR MAP</button>
        <button class="nav-tab ${view === 'ark' ? 'active' : ''}" id="tab-ark">ARK BAY</button>
        <button class="nav-tab" id="tab-fleet">FLEETS</button>
        <button class="nav-tab" id="tab-tech">${activeTech ? `TECH · ${Math.round((fState.techProgress / activeTech.costData) * 100)}%` : 'TECH !'}</button>
        <button class="nav-tab" id="tab-comms">COMMS</button>
      </nav>

      <div class="topbar-right">
        <span class="turn-chip">T${state.turn}</span>
        <button class="btn btn-sm btn-ask-ai ${advisorOpen ? 'active' : ''}" id="btn-ask-ai" title="Consult Live Tactical & Strategic Advisor">✦ ASK AI</button>
        <button class="btn btn-sm" id="btn-mute" title="Toggle Audio">${isMuted ? 'MUTE' : 'SFX'}</button>
        <button class="btn btn-sm" id="btn-save" title="Save Campaign">SAVE</button>
        <button class="btn btn-sm" id="btn-menu" title="Title Screen">MENU</button>
        <button class="btn btn-primary btn-sm" id="btn-end-turn" style="padding:6px 12px;">END TURN</button>
      </div>
    </header>
  `;
}

function buildTutorialBannerHtml(state: GameState, isCombat: boolean): string {
  const step = getCurrentTutorialStep(state);
  if (!step || !state.tutorial) return '';
  const total = TUTORIAL_STEPS.length;
  const dots = TUTORIAL_STEPS.map((s, idx) => {
    const cls = idx < state.tutorial!.stepIndex ? 'done' : idx === state.tutorial!.stepIndex ? 'current' : '';
    return `<span class="tutorial-dot ${cls}" title="${s.stepNumber}. ${s.title}"></span>`;
  }).join('');

  return `
    <section class="panel tutorial-banner ${isCombat ? 'combat-pos' : ''}" id="tutorial-mentor-banner">
      <div class="tutorial-banner-head">
        <div style="display:flex;align-items:center;gap:7px;">
          <span class="tutorial-step-chip">TUTORIAL ${step.stepNumber}/${total} · ${step.badge}</span>
        </div>
        <div class="tutorial-progress-dots">${dots}</div>
      </div>
      <h3 class="tutorial-title">${step.title}</h3>
      <p class="tutorial-body">${step.instruction}</p>
      <div class="tutorial-tip">${step.tip}</div>
      <div class="tutorial-actions">
        <div class="tutorial-actions-group">
          <button class="btn btn-cyan btn-sm" id="btn-tut-focus">FOCUS</button>
          ${
            step.allowQuickSkirmish
              ? `<button class="btn btn-primary btn-sm" id="btn-tut-skirmish">LAUNCH TUTORIAL SKIRMISH</button>`
              : ''
          }
        </div>
        <div class="tutorial-actions-group">
          <button class="btn btn-sm" id="btn-tut-skip">SKIP STEP</button>
          <button class="btn btn-sm" id="btn-tut-exit" style="opacity:0.82;">EXIT</button>
        </div>
      </div>
    </section>
  `;
}

function wireTutorialBanner(container: HTMLElement, cb: HudCallbacks): void {
  const focusBtn = container.querySelector('#btn-tut-focus') as HTMLButtonElement | null;
  if (focusBtn) focusBtn.onclick = cb.onTutorialFocus;
  const skipBtn = container.querySelector('#btn-tut-skip') as HTMLButtonElement | null;
  if (skipBtn) skipBtn.onclick = cb.onTutorialSkip;
  const exitBtn = container.querySelector('#btn-tut-exit') as HTMLButtonElement | null;
  if (exitBtn) exitBtn.onclick = cb.onTutorialExit;
  const skirmishBtn = container.querySelector('#btn-tut-skirmish') as HTMLButtonElement | null;
  if (skirmishBtn) skirmishBtn.onclick = cb.onTutorialLaunchSkirmish;
}

function buildAdvisorCardHtml(suggestion: AiSuggestion | null, isCombat: boolean): string {
  if (!suggestion) return '';
  return `
    <section class="panel advisor-card ${isCombat ? 'combat-pos' : ''}" id="advisor-card">
      <div class="advisor-head">
        <div class="advisor-badge-row">
          <span class="advisor-tag">✦ TACTICAL AI ADVISOR</span>
          <span class="advisor-cat">${suggestion.category.toUpperCase()}</span>
        </div>
        <button class="advisor-close" id="btn-advisor-close" title="Close Advisor">×</button>
      </div>
      <h3 class="advisor-headline">${suggestion.headline}</h3>
      <p class="advisor-summary">${suggestion.summary}</p>
      ${
        suggestion.alternatives.length > 0
          ? `<ul class="advisor-alts">
              ${suggestion.alternatives.map((a) => `<li>${a}</li>`).join('')}
            </ul>`
          : ''
      }
      <div class="advisor-footer">
        <button class="btn btn-sm" id="btn-advisor-refresh">RE-ANALYZE</button>
        ${
          suggestion.actionPayload && suggestion.actionLabel
            ? `<button class="btn btn-primary btn-sm" id="btn-advisor-execute">▶ ${suggestion.actionLabel}</button>`
            : ''
        }
      </div>
    </section>
  `;
}

function wireAdvisorCard(container: HTMLElement, cb: HudCallbacks): void {
  const closeBtn = container.querySelector('#btn-advisor-close') as HTMLButtonElement | null;
  if (closeBtn) closeBtn.onclick = cb.onCloseAdvisor;
  const refreshBtn = container.querySelector('#btn-advisor-refresh') as HTMLButtonElement | null;
  if (refreshBtn) refreshBtn.onclick = cb.onRefreshAdvisor;
  const execBtn = container.querySelector('#btn-advisor-execute') as HTMLButtonElement | null;
  if (execBtn) execBtn.onclick = cb.onExecuteAdvisor;
}

function wireTopBar(container: HTMLElement, cb: HudCallbacks): void {
  (container.querySelector('#tab-galaxy') as HTMLButtonElement).onclick = () => cb.onSwitchView('galaxy');
  (container.querySelector('#tab-ark') as HTMLButtonElement).onclick = () => cb.onSwitchView('ark');
  (container.querySelector('#tab-fleet') as HTMLButtonElement).onclick = cb.onOpenFleetDesigner;
  (container.querySelector('#tab-tech') as HTMLButtonElement).onclick = cb.onOpenTech;
  (container.querySelector('#tab-comms') as HTMLButtonElement).onclick = cb.onOpenComms;
  const aiBtn = container.querySelector('#btn-ask-ai') as HTMLButtonElement | null;
  if (aiBtn) aiBtn.onclick = cb.onToggleAdvisor;
  (container.querySelector('#btn-mute') as HTMLButtonElement).onclick = cb.onToggleMute;
  (container.querySelector('#btn-save') as HTMLButtonElement).onclick = cb.onSaveGame;
  (container.querySelector('#btn-menu') as HTMLButtonElement).onclick = cb.onReturnToTitle;
  (container.querySelector('#btn-end-turn') as HTMLButtonElement).onclick = cb.onEndTurn;
}

export function renderGalaxyHud(
  container: HTMLElement,
  state: GameState,
  isMuted: boolean,
  advisorSuggestion: AiSuggestion | null,
  cb: HudCallbacks
): void {
  const playerId = state.settings.playerFaction;
  const sys = state.systems.find((s) => s.id === state.selectedSystemId) ?? state.systems[0];
  const myArks = state.arks.filter((a) => a.factionId === playerId);
  const myFleets = state.fleets.filter((f) => f.factionId === playerId);
  const selectedArk = myArks.find((a) => a.id === state.selectedArkId) ?? myArks[0] ?? null;
  const selectedFleet = myFleets.find((f) => f.id === state.selectedFleetId) ?? myFleets[0] ?? null;

  const featureLabel: Record<string, string> = {
    asteroid_belt: 'Rich Asteroid Belt',
    gas_giant: 'Flux Gas Giant',
    ancient_wreck: 'Ancient Derelict Wreck',
    cradle_relic: 'Precursor Cradle Relic',
    nebula_storm: 'Ionized Nebula Storm',
    barren_drift: 'Barren Void Drift',
  };

  const enemyArkHere = state.arks.find((a) => a.systemId === sys.id && a.factionId !== playerId);
  const enemyFleetsHere = state.fleets.filter((f) => f.systemId === sys.id && f.factionId !== playerId && !f.isCloaked);
  const ghostHere = myFleets.find((f) => f.systemId === sys.id && f.isCloaked);

  container.innerHTML = `
    <div class="star-labels-layer" id="star-labels-layer"></div>
    ${buildTopBarHtml(state, 'galaxy', isMuted, Boolean(advisorSuggestion))}
    ${buildAdvisorCardHtml(advisorSuggestion, false)}
    ${buildTutorialBannerHtml(state, false)}

    <aside class="panel side-left">
      <div class="section-title">
        <span>${sys.name}</span>
        <span class="mono" style="font-size:10px;color:var(--text-muted);">${featureLabel[sys.feature] ?? sys.feature}</span>
      </div>

      <div class="stat-row">
        <span class="text-muted">Harvester Control</span>
        <strong style="color:${sys.harvesterOwner ? FACTIONS[sys.harvesterOwner].primaryColor : 'var(--text-muted)'};">
          ${sys.harvesterOwner ? FACTIONS[sys.harvesterOwner].name : 'Unclaimed'}
        </strong>
      </div>

      <div style="margin-top:4px;">
        <div class="stat-row"><span class="text-muted">Alloy Vein</span><span class="mono text-amber">${sys.alloyReserve} / ${sys.maxAlloyReserve}</span></div>
        <div class="bar-track"><div class="bar-fill" style="width:${Math.round((sys.alloyReserve / Math.max(1, sys.maxAlloyReserve)) * 100)}%;background:var(--amber);"></div></div>
      </div>
      <div>
        <div class="stat-row"><span class="text-muted">Flux Reserve</span><span class="mono text-cyan">${sys.fluxReserve} / ${sys.maxFluxReserve}</span></div>
        <div class="bar-track"><div class="bar-fill" style="width:${Math.round((sys.fluxReserve / Math.max(1, sys.maxFluxReserve)) * 100)}%;background:var(--cyan);"></div></div>
      </div>
      ${
        sys.salvageTechId
          ? `<div class="mono text-bio" style="font-size:11px;margin-top:4px;">★ Unclaimed Precursor Blueprint detected! Anchor an Ark in range to salvage.</div>`
          : ''
      }

      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;">
        ${
          selectedArk && selectedArk.systemId !== sys.id
            ? `<button class="btn btn-primary btn-sm" id="btn-move-ark">CREEP ${selectedArk.name} HERE</button>`
            : ''
        }
        ${
          selectedFleet && selectedFleet.systemId !== sys.id
            ? `<button class="btn btn-cyan btn-sm" id="btn-move-fleet">SEND FLEET HERE</button>`
            : ''
        }
        <button class="btn btn-sm" id="btn-deploy-relay" ${sys.sensorRelayOwners.includes(playerId) ? 'disabled' : ''}>
          ${sys.sensorRelayOwners.includes(playerId) ? 'RELAY ONLINE' : 'SENSOR RELAY (30A/20F)'}
        </button>
      </div>

      ${
        enemyArkHere || enemyFleetsHere.length > 0
          ? `
            <div class="divider"></div>
            <div class="section-title" style="color:var(--danger);">HOSTILE CONTACTS HERE</div>
            ${
              enemyArkHere
                ? `<div class="unit-item">
                    <strong style="color:${FACTIONS[enemyArkHere.factionId].primaryColor};">${enemyArkHere.name}</strong>
                    <span class="mono" style="font-size:11px;color:var(--text-secondary);">Mines: ${enemyArkHere.minesCurrent} (${enemyArkHere.mineDoctrine.toUpperCase()})${enemyArkHere.mineJammedTurns > 0 ? ' · JAMMED!' : ''}</span>
                    ${
                      state.factions[playerId].revealedArkIds.includes(enemyArkHere.id)
                        ? `<span class="mono text-cyan" style="font-size:11px;">[INTEL MAPPED: ${enemyArkHere.modules.length} hull modules]</span>`
                        : `<span class="mono text-muted" style="font-size:11px;">Hull blueprint hidden—send a Ghost Runner.</span>`
                    }
                  </div>`
                : ''
            }
            ${enemyFleetsHere
              .map(
                (ef) => `<div class="unit-item"><strong>${ef.name}</strong><span class="mono" style="font-size:11px;">${ef.ships.length} warships</span></div>`
              )
              .join('')}
          `
          : ''
      }

      ${
        ghostHere
          ? `
            <div class="divider"></div>
            <div class="section-title" style="color:var(--cyan);">GHOST RUNNER STEALTH OPS</div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
              <button class="btn btn-cyan btn-sm" data-stealth="shadow" data-fid="${ghostHere.id}">SCAN ARK</button>
              <button class="btn btn-cyan btn-sm" data-stealth="siphon" data-fid="${ghostHere.id}">SIPHON TECH</button>
              <button class="btn btn-danger btn-sm" data-stealth="jam_mines" data-fid="${ghostHere.id}">JAM MINES</button>
              <button class="btn btn-sm" data-stealth="tap_harvester" data-fid="${ghostHere.id}">TAP RIG</button>
            </div>
          `
          : ''
      }

      <div class="divider"></div>
      <div class="section-title">YOUR WORLD-ARKS (${myArks.length})</div>
      ${myArks
        .map((a) => {
          const st = computeArkStats(a, state.factions[playerId]);
          const loc = state.systems.find((s) => s.id === a.systemId)?.name ?? a.systemId;
          const dest = a.targetSystemId ? state.systems.find((s) => s.id === a.targetSystemId)?.name : null;
          return `
            <div class="unit-item ${selectedArk?.id === a.id ? 'selected' : ''}" data-sel-ark="${a.id}" style="cursor:pointer;">
              <div style="display:flex;justify-content:space-between;">
                <strong class="text-amber">${a.name}</strong>
                <span class="mono" style="font-size:11px;">${a.minesCurrent}/${st.mineCap} MINES</span>
              </div>
              <span class="mono" style="font-size:11px;color:var(--text-secondary);">
                ${dest ? `Crawling -> ${dest} (${Math.round(a.moveProgress * 100)}%)` : `Anchored @ ${loc}`}
              </span>
              ${st.hasGenesisCore ? `<span class="mono text-amber" style="font-size:11px;">★ GENESIS BEACON: ${a.genesisTurnsActive}/10 TURNS</span>` : ''}
            </div>
          `;
        })
        .join('')}

      <div class="section-title" style="margin-top:4px;">YOUR STRIKE FLEETS (${myFleets.length})</div>
      ${myFleets
        .map((f) => {
          const loc = state.systems.find((s) => s.id === f.systemId)?.name ?? f.systemId;
          const hasGhost = f.ships.some((s) => s.classId === 'ghost') && !f.isCloaked;
          return `
            <div class="unit-item ${selectedFleet?.id === f.id ? 'selected' : ''}" data-sel-flt="${f.id}" style="cursor:pointer;">
              <div style="display:flex;justify-content:space-between;">
                <strong class="${f.isCloaked ? 'text-cyan' : ''}">${f.isCloaked ? '◈ ' : ''}${f.name}</strong>
                <span class="mono" style="font-size:11px;">${f.ships.length} ships</span>
              </div>
              <span class="mono" style="font-size:11px;color:var(--text-secondary);">@ ${loc}${f.path.length > 0 ? ` -> ${f.path.length} jumps` : ''}</span>
              ${hasGhost ? `<button class="btn btn-cyan btn-sm" data-split-ghost="${f.id}">DETACH CLOAKED GHOST</button>` : ''}
            </div>
          `;
        })
        .join('')}
    </aside>

    <aside class="panel side-right">
      <div class="section-title">
        <span>OPERATIONS LOG</span>
        <span class="mono" style="font-size:10px;color:var(--text-muted);">R-CLICK STAR TO MOVE</span>
      </div>
      <div class="log-list">
        ${state.log
          .slice(0, 14)
          .map((e) => `<div class="log-entry ${e.category}"><span class="mono" style="opacity:0.6;">[T${e.turn}]</span> ${e.text}</div>`)
          .join('')}
      </div>
    </aside>
  `;

  wireTopBar(container, cb);
  wireAdvisorCard(container, cb);
  wireTutorialBanner(container, cb);

  const btnMoveArk = container.querySelector('#btn-move-ark') as HTMLButtonElement | null;
  if (btnMoveArk) btnMoveArk.onclick = cb.onMoveSelectedArkToSelectedSystem;
  const btnMoveFlt = container.querySelector('#btn-move-fleet') as HTMLButtonElement | null;
  if (btnMoveFlt) btnMoveFlt.onclick = cb.onMoveSelectedFleetToSelectedSystem;
  (container.querySelector('#btn-deploy-relay') as HTMLButtonElement).onclick = cb.onDeploySensorRelay;

  container.querySelectorAll<HTMLElement>('[data-sel-ark]').forEach((el) => {
    el.onclick = () => cb.onSelectArk(el.dataset.selArk!);
  });
  container.querySelectorAll<HTMLElement>('[data-sel-flt]').forEach((el) => {
    el.onclick = () => cb.onSelectFleet(el.dataset.selFlt!);
  });
  container.querySelectorAll<HTMLButtonElement>('[data-split-ghost]').forEach((b) => {
    b.onclick = (e) => {
      e.stopPropagation();
      cb.onSplitGhostCell(b.dataset.splitGhost!);
    };
  });
  container.querySelectorAll<HTMLButtonElement>('[data-stealth]').forEach((b) => {
    b.onclick = () => cb.onRunStealthOp(b.dataset.fid!, b.dataset.stealth as StealthMissionType);
  });
}

export function renderArkBayHud(
  container: HTMLElement,
  state: GameState,
  selectedBuildDefId: string | null,
  inspectedCell: { x: number; y: number } | null,
  isMuted: boolean,
  advisorSuggestion: AiSuggestion | null,
  cb: HudCallbacks
): void {
  const playerId = state.settings.playerFaction;
  const fState = state.factions[playerId];
  const myArks = state.arks.filter((a) => a.factionId === playerId);
  const ark = myArks.find((a) => a.id === state.selectedArkId) ?? myArks[0];
  if (!ark) return;

  const stats = computeArkStats(ark, fState);
  const inspectedMod = inspectedCell ? getModuleAt(ark, inspectedCell.x, inspectedCell.y) : null;
  const inspectedDef = inspectedMod ? ARK_MODULES[inspectedMod.defId] : null;
  const canCommissionDaughter = fState.unlockedTechs.includes('hull_t3_daughter') && myArks.length < 3;
  const isCompact = ark.gridSize >= 9;

  const doctrines: Array<{ id: MineDoctrine; label: string; req?: string }> = [
    { id: 'hunter', label: 'HUNTER' },
    { id: 'emp', label: 'EMP', req: 'bastion_t1_emp' },
    { id: 'flak', label: 'FLAK', req: 'bastion_t1_flak' },
    { id: 'mimic', label: 'MIMIC', req: 'bastion_t2_mimic' },
  ];

  container.innerHTML = `
    ${buildTopBarHtml(state, 'ark', isMuted, Boolean(advisorSuggestion))}
    ${buildAdvisorCardHtml(advisorSuggestion, false)}
    ${buildTutorialBannerHtml(state, false)}

    <aside class="panel ark-bay-left">
      <div class="section-title">
        <span>${ark.name}</span>
        <span class="mono" style="font-size:10px;color:var(--text-muted);">${ark.gridSize}×${ark.gridSize} FRAME</span>
      </div>

      ${
        myArks.length > 1
          ? `<div style="display:flex;gap:6px;flex-wrap:wrap;">
              ${myArks
                .map((a) => `<button class="btn btn-sm ${a.id === ark.id ? 'btn-primary' : ''}" data-pick-ark="${a.id}">${a.name}</button>`)
                .join('')}
            </div>`
          : ''
      }

      <div class="stat-row"><span class="text-muted">Power Grid</span><span class="mono ${stats.powerNet < 0 ? 'text-danger' : 'text-amber'}">${stats.powerGen} / ${stats.powerUse} (${stats.powerNet >= 0 ? '+' : ''}${stats.powerNet})</span></div>
      <div class="stat-row"><span class="text-muted">Mass / Crawl Speed</span><span class="mono">${stats.totalMass}t · ${Math.round(stats.strategicSpeed * 100)}% lane/turn</span></div>
      <div class="stat-row"><span class="text-muted">Hull Integrity</span><span class="mono text-bio">${stats.totalHp} / ${stats.maxHp}</span></div>
      <div class="stat-row"><span class="text-muted">Harvester Radius</span><span class="mono text-cyan">${stats.harvesterRange} jumps</span></div>

      <div class="divider"></div>
      <div class="section-title">DIRECTIONAL ARMOR</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
        <div class="unit-item" style="margin:0;padding:6px 8px;"><span class="mono text-muted" style="font-size:10px;">BOW</span><strong class="mono text-amber">${stats.facingArmor.bow} ARM</strong></div>
        <div class="unit-item" style="margin:0;padding:6px 8px;"><span class="mono text-muted" style="font-size:10px;">STERN</span><strong class="mono text-amber">${stats.facingArmor.stern} ARM</strong></div>
        <div class="unit-item" style="margin:0;padding:6px 8px;"><span class="mono text-muted" style="font-size:10px;">PORT</span><strong class="mono text-amber">${stats.facingArmor.port} ARM</strong></div>
        <div class="unit-item" style="margin:0;padding:6px 8px;"><span class="mono text-muted" style="font-size:10px;">STBD</span><strong class="mono text-amber">${stats.facingArmor.starboard} ARM</strong></div>
      </div>

      <div class="divider"></div>
      <div class="section-title">
        <span>SMART-MINE PERIMETER</span>
        <span class="mono text-danger">${ark.minesCurrent}/${stats.mineCap}</span>
      </div>
      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:4px;">
        ${doctrines
          .map((d) => {
            const ok = !d.req || fState.unlockedTechs.includes(d.req);
            return `<button class="btn btn-sm ${ark.mineDoctrine === d.id ? 'btn-primary' : ''}" data-doc="${d.id}" ${ok ? '' : 'disabled'} style="padding:5px 4px;font-size:11px;">${d.label}</button>`;
          })
          .join('')}
      </div>

      <div style="display:flex;gap:6px;margin-top:6px;">
        <button class="btn btn-sm btn-block" id="btn-repair-ark" ${stats.totalHp >= stats.maxHp ? 'disabled' : ''}>REPAIR ALL MODULES</button>
      </div>
      ${
        canCommissionDaughter
          ? `<button class="btn btn-cyan btn-sm btn-block" id="btn-daughter-ark">COMMISSION DAUGHTER ARK (240A / 140F / 18C)</button>`
          : ''
      }

      <div class="divider"></div>
      <div class="section-title">FLEET DRYDOCK (${ark.buildQueue.length} QUEUED)</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
        ${SHIP_CLASS_LIST.map((sc) => {
          const ok = !sc.requiredTech || fState.unlockedTechs.includes(sc.requiredTech);
          return `<button class="btn btn-sm" data-build-ship="${sc.id}" ${ok ? '' : 'disabled'} title="${sc.role}">${sc.name.split(' ')[0]}</button>`;
        }).join('')}
      </div>
      ${
        ark.buildQueue.length > 0
          ? `<div style="margin-top:6px;">
              ${ark.buildQueue
                .map(
                  (q) =>
                    `<div class="stat-row"><span class="mono" style="font-size:11px;">${SHIP_CLASSES[q.classId].name}</span><span class="mono text-cyan" style="font-size:11px;">${q.turnsLeft}t</span></div>`
                )
                .join('')}
            </div>`
          : ''
      }
    </aside>

    <aside class="panel ark-bay-right">
      <div class="section-title">
        <span>HULL BLUEPRINT DECK</span>
        <span class="mono" style="font-size:10px;color:var(--cyan);">CLICK GRID OR 3D HULL</span>
      </div>

      <div class="ark-grid-wrap">
        <span class="ark-facing-label">▲ BOW (FORWARD) ▲</span>
        <div class="ark-grid" style="grid-template-columns:repeat(${ark.gridSize}, 1fr);">
          ${Array.from({ length: ark.gridSize * ark.gridSize }, (_, idx) => {
            const x = idx % ark.gridSize;
            const y = Math.floor(idx / ark.gridSize);
            const mod = getModuleAt(ark, x, y);
            const def = mod ? ARK_MODULES[mod.defId] : null;
            const canPlace = !mod && selectedBuildDefId ? canPlaceModuleAt(ark, x, y, selectedBuildDefId).ok : false;
            const isSel = inspectedCell?.x === x && inspectedCell?.y === y;
            return `
              <button
                class="ark-cell ${isCompact ? 'compact' : ''} ${mod ? 'occupied' : ''} ${canPlace ? 'can-place' : ''} ${isSel ? 'selected' : ''} ${mod?.damaged ? 'damaged' : ''}"
                data-gx="${x}"
                data-gy="${y}"
                style="${def ? `background:${def.color}2e;border-color:${def.color}99;` : ''}"
                title="${def ? `${def.name} (${mod!.hp}/${mod!.maxHp} HP)` : canPlace ? 'Click to weld module here' : 'Empty hull slot'}"
              >
                ${def ? def.shortName.slice(0, 5) : canPlace ? '+' : ''}
              </button>
            `;
          }).join('')}
        </div>
        <span class="ark-facing-label">▼ STERN (THRUSTERS) ▼</span>
      </div>

      ${
        inspectedMod && inspectedDef
          ? `
            <div class="unit-item" style="margin-top:4px;">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <strong style="color:${inspectedDef.color};">${inspectedDef.name}</strong>
                <span class="mono" style="font-size:11px;">${inspectedMod.hp}/${inspectedMod.maxHp} HP</span>
              </div>
              <span style="font-size:11px;color:var(--text-secondary);">${inspectedDef.adjacencyHint}</span>
              ${
                stats.adjacencyBonuses[inspectedMod.uid]?.reasons.length
                  ? `<span class="mono text-amber" style="font-size:11px;">ACTIVE SYNERGY: ${stats.adjacencyBonuses[inspectedMod.uid].reasons.join(', ')}</span>`
                  : ''
              }
              ${
                !inspectedDef.isCore
                  ? `<button class="btn btn-danger btn-sm" id="btn-demolish-mod">SCRAP MODULE (+50% ALLOY)</button>`
                  : ''
              }
            </div>
          `
          : ''
      }

      <div class="divider"></div>
      <div class="section-title">
        <span>WELD NEW MODULE</span>
        ${selectedBuildDefId ? `<button class="btn btn-sm" id="btn-clear-mod" style="padding:2px 7px;font-size:10px;">CLEAR</button>` : ''}
      </div>
      <div class="module-palette">
        ${ARK_MODULE_LIST.filter((m) => !m.isCore)
          .map((m) => {
            const locked = Boolean(m.requiredTech && !fState.unlockedTechs.includes(m.requiredTech));
            return `
              <button class="mod-card ${selectedBuildDefId === m.id ? 'active' : ''}" data-mod-def="${m.id}" ${locked ? 'disabled' : ''} title="${m.description} | ${m.adjacencyHint}">
                <div class="mod-name"><span class="mod-swatch" style="background:${m.color};"></span>${m.name}</div>
                <div class="mod-cost">${locked ? 'TECH LOCKED' : `${m.costAlloy}A · ${m.costFlux}F · ${m.power >= 0 ? `+${m.power}` : m.power}P`}</div>
              </button>
            `;
          })
          .join('')}
      </div>
    </aside>
  `;

  wireTopBar(container, cb);
  wireAdvisorCard(container, cb);
  wireTutorialBanner(container, cb);

  container.querySelectorAll<HTMLButtonElement>('[data-pick-ark]').forEach((b) => {
    b.onclick = () => cb.onSelectArk(b.dataset.pickArk!);
  });
  container.querySelectorAll<HTMLButtonElement>('[data-doc]').forEach((b) => {
    b.onclick = () => cb.onChangeMineDoctrine(b.dataset.doc as MineDoctrine);
  });
  (container.querySelector('#btn-repair-ark') as HTMLButtonElement).onclick = cb.onRepairArk;
  const dBtn = container.querySelector('#btn-daughter-ark') as HTMLButtonElement | null;
  if (dBtn) dBtn.onclick = cb.onCommissionDaughterArk;

  container.querySelectorAll<HTMLButtonElement>('[data-build-ship]').forEach((b) => {
    b.onclick = () => cb.onQueueShip(b.dataset.buildShip as ShipClassId);
  });
  container.querySelectorAll<HTMLButtonElement>('.ark-cell').forEach((cell) => {
    cell.onclick = () => cb.onClickArkGridCell(Number(cell.dataset.gx), Number(cell.dataset.gy));
  });
  container.querySelectorAll<HTMLButtonElement>('[data-mod-def]').forEach((b) => {
    b.onclick = () => cb.onSelectBuildModule(b.dataset.modDef!);
  });
  const clr = container.querySelector('#btn-clear-mod') as HTMLButtonElement | null;
  if (clr) clr.onclick = () => cb.onSelectBuildModule(null);
  const dem = container.querySelector('#btn-demolish-mod') as HTMLButtonElement | null;
  if (dem && inspectedMod) dem.onclick = () => cb.onDemolishModule(inspectedMod.uid);
}

export function renderCombatHud(
  container: HTMLElement,
  state: GameState,
  isMuted: boolean,
  advisorSuggestion: AiSuggestion | null,
  cb: HudCallbacks
): void {
  const combat = state.activeCombat;
  if (!combat) return;
  const playerId = state.settings.playerFaction;
  const sel = combat.units.find((u) => u.uid === combat.selectedUnitUid && u.hp > 0) ?? null;
  const playerUnits = combat.units.filter((u) => u.factionId === playerId && u.kind !== 'mine' && u.hp > 0 && !u.retreated);

  container.innerHTML = `
    <div class="star-labels-layer" id="combat-badges-layer"></div>
    ${buildAdvisorCardHtml(advisorSuggestion, true)}
    ${buildTutorialBannerHtml(state, true)}

    <div class="panel combat-top">
      <div>
        <div class="mono text-amber" style="font-size:10.5px;letter-spacing:0.12em;">ENGAGEMENT · ROUND ${combat.round}</div>
        <strong style="font-family:var(--font-display);font-size:16px;letter-spacing:0.1em;">${combat.systemName.toUpperCase()}</strong>
      </div>
      <div class="mono text-cyan" style="font-size:11px;">
        CYAN HEX: MOVE · ENEMY: FIRE
      </div>
      <div style="display:flex;align-items:center;gap:8px;">
        <button class="btn btn-sm btn-ask-ai ${advisorSuggestion ? 'active' : ''}" id="btn-cbt-ask-ai" title="Consult Live Combat Tactical Advisor">✦ ASK AI</button>
        <button class="btn btn-sm" id="btn-cbt-mute">${isMuted ? 'MUTED' : 'AUDIO'}</button>
      </div>
    </div>

    <div class="panel combat-bottom-left">
      <div class="section-title">
        <span>${sel ? sel.name : 'SELECT A UNIT'}</span>
        <span class="mono" style="font-size:11px;color:var(--cyan);">${sel ? sel.kind.toUpperCase() : ''}</span>
      </div>

      ${
        sel
          ? `
            <div class="stat-row"><span class="text-muted">Hull / Shields</span><span class="mono">${sel.hp}/${sel.maxHp} · <span class="text-cyan">${sel.shields}/${sel.maxShields} SHD</span></span></div>
            <div class="stat-row"><span class="text-muted">Firepower / Range / Armor</span><span class="mono">${sel.damage} dmg · ${sel.range} hex · ${sel.armor} arm</span></div>
            <div class="stat-row"><span class="text-muted">Move / Weapons</span><span class="mono">${sel.empStunnedTurns > 0 ? '<span class="text-danger">EMP STALLED</span>' : `${sel.movePoints}/${sel.maxMovePoints} hex`} · ${sel.hasFired ? 'FIRED' : 'READY'}</span></div>
            ${
              sel.facingHp
                ? `<div style="display:grid;grid-template-columns:repeat(4,1fr);gap:4px;margin-top:4px;">
                    <div class="mono" style="font-size:10px;text-align:center;padding:4px;background:rgba(255,255,255,0.04);">BOW<br/>${sel.facingHp.bow.current}</div>
                    <div class="mono" style="font-size:10px;text-align:center;padding:4px;background:rgba(255,255,255,0.04);">PORT<br/>${sel.facingHp.port.current}</div>
                    <div class="mono" style="font-size:10px;text-align:center;padding:4px;background:rgba(255,255,255,0.04);">STBD<br/>${sel.facingHp.starboard.current}</div>
                    <div class="mono" style="font-size:10px;text-align:center;padding:4px;background:rgba(255,255,255,0.04);">STRN<br/>${sel.facingHp.stern.current}</div>
                  </div>`
                : ''
            }
          `
          : `<div class="text-muted" style="font-size:12px;">Click any of your ships on the hex board or below.</div>`
      }

      <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:4px;">
        ${playerUnits
          .map(
            (u) =>
              `<button class="btn btn-sm ${sel?.uid === u.uid ? 'btn-primary' : ''}" data-cunit="${u.uid}" style="font-size:11px;padding:4px 8px;">${u.name}${u.hasFired ? ' ✓' : ''}</button>`
          )
          .join('')}
      </div>

      <div class="divider"></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
        ${
          sel && sel.factionId === playerId && (sel.mineSweepPower ?? 0) > 0 && !sel.hasFired
            ? `<button class="btn btn-cyan btn-sm" id="btn-cbt-ecm" style="grid-column:span 2;">FIRE ECM MINE-SWEEP PULSE</button>`
            : ''
        }
        <button class="btn btn-primary" id="btn-cbt-end-round" style="grid-column:span 2;">END ROUND (AI + MINE PHASE)</button>
        <button class="btn btn-sm" id="btn-cbt-auto">AUTO-RESOLVE</button>
        <button class="btn btn-danger btn-sm" id="btn-cbt-retreat">SLIP-JUMP RETREAT</button>
      </div>
    </div>

    <div class="panel combat-bottom-right">
      <div class="section-title">TACTICAL TELEMETRY</div>
      <div class="log-list" style="max-height:170px;">
        ${combat.log
          .slice(0, 12)
          .map((l) => `<div class="log-entry combat">${l}</div>`)
          .join('')}
      </div>
    </div>
  `;

  wireAdvisorCard(container, cb);
  wireTutorialBanner(container, cb);

  (container.querySelector('#btn-cbt-ask-ai') as HTMLButtonElement).onclick = cb.onToggleAdvisor;
  (container.querySelector('#btn-cbt-mute') as HTMLButtonElement).onclick = cb.onToggleMute;
  (container.querySelector('#btn-cbt-end-round') as HTMLButtonElement).onclick = cb.onCombatEndRound;
  (container.querySelector('#btn-cbt-auto') as HTMLButtonElement).onclick = cb.onCombatAutoResolve;
  (container.querySelector('#btn-cbt-retreat') as HTMLButtonElement).onclick = cb.onCombatRetreat;
  const ecmBtn = container.querySelector('#btn-cbt-ecm') as HTMLButtonElement | null;
  if (ecmBtn) ecmBtn.onclick = cb.onCombatEcmSweep;

  container.querySelectorAll<HTMLButtonElement>('[data-cunit]').forEach((b) => {
    b.onclick = () => cb.onCombatSelectUnit(b.dataset.cunit!);
  });
}

function buildDemoTopBar(state: GameState, view: ViewMode, demo: DemoUiState, isMuted: boolean): string {
  return `
    <header class="panel topbar">
      <div class="topbar-brand">
        <div class="topbar-title">CORE</div>
        <span class="mono" style="font-size:11px;padding:3px 8px;border-radius:3px;background:var(--cyan-dim);border:1px solid rgba(79,209,217,0.45);color:var(--cyan);letter-spacing:0.1em;">
          AI vs. AI DEMO
        </span>
      </div>

      <div class="nav-tabs">
        <button class="btn btn-sm ${demo.paused ? 'btn-primary' : ''}" id="btn-demo-pause">${demo.paused ? '▶ PLAY' : '❚❚ PAUSE'}</button>
        <button class="btn btn-sm" id="btn-demo-speed">SPEED: ${demo.speed}×</button>
        <button class="btn btn-sm ${demo.watchBattles ? 'btn-cyan' : ''}" id="btn-demo-battles">LIVE BATTLES: ${demo.watchBattles ? 'ON' : 'OFF'}</button>
        <button class="nav-tab ${view === 'galaxy' ? 'active' : ''}" id="tab-demo-galaxy">STAR MAP</button>
        <button class="nav-tab ${view === 'ark' ? 'active' : ''}" id="tab-demo-ark">INSPECT 3D ARK</button>
      </div>

      <div class="topbar-right">
        <span class="turn-chip">TURN ${state.turn}</span>
        <button class="btn btn-primary btn-sm" id="btn-demo-takeover" title="Take direct player control of the watched civilization">TAKE COMMAND</button>
        <button class="btn btn-sm" id="btn-demo-mute">${isMuted ? 'MUTE' : 'SFX'}</button>
        <button class="btn btn-sm" id="btn-demo-exit">TITLE</button>
      </div>
    </header>
  `;
}

function wireDemoTopBar(container: HTMLElement, cb: HudCallbacks): void {
  (container.querySelector('#btn-demo-pause') as HTMLButtonElement).onclick = cb.onDemoTogglePause;
  (container.querySelector('#btn-demo-speed') as HTMLButtonElement).onclick = cb.onDemoCycleSpeed;
  (container.querySelector('#btn-demo-battles') as HTMLButtonElement).onclick = cb.onDemoToggleWatchBattles;
  (container.querySelector('#tab-demo-galaxy') as HTMLButtonElement).onclick = () => cb.onSwitchView('galaxy');
  (container.querySelector('#tab-demo-ark') as HTMLButtonElement).onclick = () => cb.onSwitchView('ark');
  (container.querySelector('#btn-demo-takeover') as HTMLButtonElement).onclick = cb.onDemoTakeCommand;
  (container.querySelector('#btn-demo-mute') as HTMLButtonElement).onclick = cb.onToggleMute;
  (container.querySelector('#btn-demo-exit') as HTMLButtonElement).onclick = cb.onReturnToTitle;
}

export function renderDemoGalaxyHud(
  container: HTMLElement,
  state: GameState,
  demo: DemoUiState,
  isMuted: boolean,
  cb: HudCallbacks
): void {
  const activeFactions = Object.values(state.factions)
    .filter((f) => !f.eliminated)
    .sort((a, b) => {
      const sA = state.fleets.filter((fl) => fl.factionId === a.id).reduce((s, fl) => s + fl.ships.length, 0);
      const sB = state.fleets.filter((fl) => fl.factionId === b.id).reduce((s, fl) => s + fl.ships.length, 0);
      return sB - sA || b.resources.alloy - a.resources.alloy;
    });

  container.innerHTML = `
    <div class="star-labels-layer" id="star-labels-layer"></div>
    ${buildDemoTopBar(state, 'galaxy', demo, isMuted)}

    <aside class="panel side-left">
      <div class="section-title">
        <span>LIVE CIVILIZATIONS</span>
        <span class="mono" style="font-size:10px;color:var(--text-muted);">CLICK TO FOCUS</span>
      </div>

      ${activeFactions
        .map((f) => {
          const def = FACTIONS[f.id];
          const arks = state.arks.filter((a) => a.factionId === f.id);
          const ships = state.fleets.filter((fl) => fl.factionId === f.id).reduce((s, fl) => s + fl.ships.length, 0);
          const systemsHeld = state.systems.filter((sy) => sy.harvesterOwner === f.id).length;
          const totalMines = arks.reduce((s, a) => s + a.minesCurrent, 0);
          const isWatched = demo.watchedFactionId === f.id;
          return `
            <div class="unit-item ${isWatched ? 'selected' : ''}" data-demo-fac="${f.id}" style="cursor:pointer;">
              <div style="display:flex;align-items:center;gap:10px;">
                <img src="${resolveAssetUrl(def.portrait)}" alt="${def.leaderName}" style="width:42px;height:42px;border-radius:4px;object-fit:cover;border:1px solid ${def.primaryColor};" />
                <div style="flex:1;min-width:0;">
                  <strong style="color:${def.primaryColor};font-family:var(--font-heading);font-size:14px;">${def.name}</strong>
                  <div class="mono" style="font-size:10px;color:var(--text-secondary);">
                    ${arks.length} Ark · ${ships} Ships · ${systemsHeld} Rigs · ${totalMines} Mines
                  </div>
                  <div class="mono" style="font-size:10px;color:var(--text-muted);">
                    ${Math.floor(f.resources.alloy)} Alloy · ${f.unlockedTechs.length} Techs
                  </div>
                </div>
                <button class="btn btn-sm" data-demo-ark="${f.id}" style="padding:4px 7px;font-size:10px;">3D ARK</button>
              </div>
            </div>
          `;
        })
        .join('')}

      <div class="divider"></div>
      <div style="font-size:12px;color:var(--text-secondary);line-height:1.5;">
        Drag to orbit the 3D frontier, click any civilization to follow its World-Ark, or click <strong class="text-amber">TAKE COMMAND</strong> to jump straight into the driver's seat.
      </div>
    </aside>

    <aside class="panel side-right">
      <div class="section-title">
        <span>GALACTIC FEED</span>
        <span class="mono" style="font-size:10px;color:var(--cyan);">${demo.paused ? 'PAUSED' : 'LIVE'}</span>
      </div>
      <div class="log-list" style="max-height:420px;">
        ${state.log
          .slice(0, 18)
          .map((e) => `<div class="log-entry ${e.category}"><span class="mono" style="opacity:0.6;">[T${e.turn}]</span> ${e.text}</div>`)
          .join('')}
      </div>
    </aside>
  `;

  wireDemoTopBar(container, cb);

  container.querySelectorAll<HTMLElement>('[data-demo-fac]').forEach((el) => {
    el.onclick = () => cb.onDemoFocusFaction(el.dataset.demoFac!, false);
  });
  container.querySelectorAll<HTMLButtonElement>('[data-demo-ark]').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      cb.onDemoFocusFaction(btn.dataset.demoArk!, true);
    };
  });
}

export function renderDemoArkHud(
  container: HTMLElement,
  state: GameState,
  demo: DemoUiState,
  isMuted: boolean,
  cb: HudCallbacks
): void {
  const ark =
    state.arks.find((a) => a.factionId === demo.watchedFactionId) ??
    state.arks[0];
  if (!ark) return;
  const fDef = FACTIONS[ark.factionId];
  const fState = state.factions[ark.factionId];
  const stats = computeArkStats(ark, fState);
  const activeFactions = Object.values(state.factions).filter((f) => !f.eliminated);

  container.innerHTML = `
    ${buildDemoTopBar(state, 'ark', demo, isMuted)}

    <aside class="panel ark-bay-left">
      <div class="section-title">
        <span style="color:${fDef.primaryColor};">${ark.name}</span>
        <span class="mono" style="font-size:10px;color:var(--text-muted);">AI CONTROLLED</span>
      </div>
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:6px;">
        <img src="${resolveAssetUrl(fDef.portrait)}" alt="${fDef.leaderName}" style="width:46px;height:46px;border-radius:4px;object-fit:cover;border:1px solid ${fDef.primaryColor};" />
        <div>
          <strong style="color:${fDef.primaryColor};">${fDef.name}</strong>
          <div class="mono" style="font-size:11px;color:var(--text-secondary);">${ark.modules.length} Sculpted Modules</div>
        </div>
      </div>

      <div class="stat-row"><span class="text-muted">Power Grid</span><span class="mono text-amber">${stats.powerGen} / ${stats.powerUse}</span></div>
      <div class="stat-row"><span class="text-muted">Hull Integrity</span><span class="mono text-bio">${stats.totalHp} / ${stats.maxHp}</span></div>
      <div class="stat-row"><span class="text-muted">Smart Mines</span><span class="mono text-danger">${ark.minesCurrent} / ${stats.mineCap} (${ark.mineDoctrine.toUpperCase()})</span></div>
      <div class="stat-row"><span class="text-muted">Crawl Speed</span><span class="mono">${Math.round(stats.strategicSpeed * 100)}% lane/turn</span></div>

      <div class="divider"></div>
      <div class="section-title">SWITCH OBSERVED ARK</div>
      <div style="display:flex;flex-direction:column;gap:6px;">
        ${activeFactions
          .map(
            (f) =>
              `<button class="btn btn-sm ${f.id === ark.factionId ? 'btn-primary' : ''}" data-demo-switch="${f.id}">${FACTIONS[f.id].name}</button>`
          )
          .join('')}
      </div>
    </aside>
  `;

  wireDemoTopBar(container, cb);
  container.querySelectorAll<HTMLButtonElement>('[data-demo-switch]').forEach((b) => {
    b.onclick = () => cb.onDemoFocusFaction(b.dataset.demoSwitch!, true);
  });
}

export function renderDemoCombatHud(
  container: HTMLElement,
  state: GameState,
  demo: DemoUiState,
  isMuted: boolean,
  cb: HudCallbacks
): void {
  const combat = state.activeCombat;
  if (!combat) return;
  const atkDef = FACTIONS[combat.attackerFactionId];
  const defDef = FACTIONS[combat.defenderFactionId];
  const phaseLabel =
    combat.phase === 'resolved'
      ? `VICTOR: ${combat.winnerFactionId ? FACTIONS[combat.winnerFactionId].name.toUpperCase() : 'DRAW'}`
      : combat.phase === 'player_turn'
        ? `${atkDef.name.toUpperCase()} SALVO`
        : combat.phase === 'ai_turn'
          ? `${defDef.name.toUpperCase()} COUNTER-FIRE`
          : 'AUTONOMOUS SMART-MINE SWARM';

  container.innerHTML = `
    <div class="star-labels-layer" id="combat-badges-layer"></div>

    <div class="panel combat-top">
      <div>
        <div class="mono text-cyan" style="font-size:11px;letter-spacing:0.14em;">AI vs. AI LIVE BATTLE · ROUND ${combat.round} · ${phaseLabel}</div>
        <strong style="font-family:var(--font-display);font-size:17px;letter-spacing:0.08em;">
          <span style="color:${atkDef.primaryColor};">${atkDef.name}</span>
          <span style="color:var(--text-muted);margin:0 8px;">vs</span>
          <span style="color:${defDef.primaryColor};">${defDef.name}</span>
          <span style="color:var(--text-muted);margin-left:8px;font-size:13px;">@ ${combat.systemName}</span>
        </strong>
      </div>
      <div style="display:flex;gap:8px;align-items:center;">
        <button class="btn btn-sm ${demo.paused ? 'btn-primary' : ''}" id="btn-demo-cbt-pause">${demo.paused ? '▶ PLAY' : '❚❚ PAUSE'}</button>
        <button class="btn btn-cyan btn-sm" id="btn-demo-cbt-skip">SKIP TO MAP</button>
        <button class="btn btn-sm" id="btn-demo-cbt-mute">${isMuted ? 'MUTE' : 'SFX'}</button>
      </div>
    </div>

    <div class="panel combat-bottom-right">
      <div class="section-title">LIVE BATTLE TELEMETRY</div>
      <div class="log-list" style="max-height:190px;">
        ${combat.log
          .slice(0, 12)
          .map((l) => `<div class="log-entry combat">${l}</div>`)
          .join('')}
      </div>
    </div>
  `;

  (container.querySelector('#btn-demo-cbt-pause') as HTMLButtonElement).onclick = cb.onDemoTogglePause;
  (container.querySelector('#btn-demo-cbt-skip') as HTMLButtonElement).onclick = cb.onDemoSkipBattle;
  (container.querySelector('#btn-demo-cbt-mute') as HTMLButtonElement).onclick = cb.onToggleMute;
}

