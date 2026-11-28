import { resolveAssetUrl } from '../assetsResolver.ts';
import { FACTIONS, FACTION_LIST } from '../game/data/factions.ts';
import { computeBlueprintStats, SHIP_CLASSES, SHIP_CLASS_LIST, SHIP_LOADOUT_SLOTS } from '../game/data/ships.ts';
import { TECH_BRANCH_META, TECH_MAP, TECH_NODES } from '../game/data/techTree.ts';
import { proposeTreaty, sendTribute, tradeBlueprints } from '../game/engine/diplomacy.ts';
import { selectTechResearch } from '../game/engine/turnEngine.ts';
import type { CampaignSettings, FactionId, GameState, ShipClassId, TechBranch } from '../game/types.ts';

export interface ModalActions {
  closeModal: () => void;
  startCampaign: (settings: CampaignSettings) => void;
  onStateChanged: () => void;
  playClick: () => void;
  playComms: () => void;
  showToast: (msg: string, tone?: 'amber' | 'cyan' | 'danger') => void;
  finishCombatAndReturn: () => void;
  returnToTitle: () => void;
}

export function renderCampaignSetupModal(
  container: HTMLElement,
  initial: CampaignSettings,
  actions: ModalActions
): void {
  const draft: CampaignSettings = { ...initial };

  const draw = () => {
    const chosen = FACTIONS[draft.playerFaction];
    container.innerHTML = `
      <div class="panel modal-box">
        <div class="modal-header">
          <h2>NEW FRONTIER CAMPAIGN</h2>
          <button class="btn btn-sm" id="btn-close-setup">CLOSE</button>
        </div>
        <div class="modal-body">
          <div class="section-title">Select Your World-Ark Civilization</div>
          <div class="faction-grid">
            ${FACTION_LIST.map(
              (f) => `
              <div class="faction-card ${draft.playerFaction === f.id ? 'selected' : ''}" data-faction="${f.id}">
                <img src="${resolveAssetUrl(f.portrait)}" alt="${f.leaderName}" />
                <div class="faction-card-info">
                  <strong style="color:${f.primaryColor};font-family:var(--font-heading);font-size:15px;">${f.name}</strong>
                  <span style="font-size:11px;color:var(--text-secondary);">${f.leaderName}</span>
                  <span style="font-size:11px;color:var(--text-muted);">${f.tagline}</span>
                </div>
              </div>
            `
            ).join('')}
          </div>

          <div class="panel" style="margin-top:14px;padding:12px 14px;background:rgba(255,255,255,0.025);">
            <div style="display:flex;justify-content:space-between;align-items:baseline;flex-wrap:wrap;gap:8px;">
              <strong style="font-family:var(--font-heading);font-size:16px;color:${chosen.primaryColor};">${chosen.name} — ${chosen.leaderName}</strong>
              <span class="mono" style="font-size:11px;color:var(--text-muted);">${chosen.leaderTitle}</span>
            </div>
            <p style="margin:6px 0 8px 0;color:var(--text-secondary);font-size:13px;">${chosen.description}</p>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              ${chosen.traits
                .map(
                  (t) =>
                    `<span class="mono" style="font-size:11px;padding:3px 8px;border:1px solid var(--border-strong);border-radius:3px;color:var(--amber-bright);">${t}</span>`
                )
                .join('')}
            </div>
          </div>

          <div class="setup-grid">
            <div>
              <label class="field-label" for="sel-size">Frontier Size</label>
              <select class="select-input" id="sel-size">
                <option value="small" ${draft.galaxySize === 'small' ? 'selected' : ''}>Small (24 Systems)</option>
                <option value="medium" ${draft.galaxySize === 'medium' ? 'selected' : ''}>Medium (40 Systems)</option>
                <option value="large" ${draft.galaxySize === 'large' ? 'selected' : ''}>Large (58 Systems)</option>
              </select>
            </div>
            <div>
              <label class="field-label" for="sel-factions">Ark Civilizations</label>
              <select class="select-input" id="sel-factions">
                <option value="3" ${draft.factionCount === 3 ? 'selected' : ''}>3 Civilizations</option>
                <option value="4" ${draft.factionCount === 4 ? 'selected' : ''}>4 Civilizations</option>
                <option value="5" ${draft.factionCount === 5 ? 'selected' : ''}>5 Civilizations</option>
              </select>
            </div>
            <div>
              <label class="field-label" for="sel-richness">Resource Richness</label>
              <select class="select-input" id="sel-richness">
                <option value="scarce" ${draft.richness === 'scarce' ? 'selected' : ''}>Scarce Frontier</option>
                <option value="balanced" ${draft.richness === 'balanced' ? 'selected' : ''}>Balanced Veins</option>
                <option value="abundant" ${draft.richness === 'abundant' ? 'selected' : ''}>Abundant Belts</option>
              </select>
            </div>
            <div>
              <label class="field-label" for="sel-diff">AI Difficulty</label>
              <select class="select-input" id="sel-diff">
                <option value="standard" ${draft.difficulty === 'standard' ? 'selected' : ''}>Standard</option>
                <option value="veteran" ${draft.difficulty === 'veteran' ? 'selected' : ''}>Veteran</option>
                <option value="brutal" ${draft.difficulty === 'brutal' ? 'selected' : ''}>Brutal</option>
              </select>
            </div>
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn" id="btn-cancel-setup">CANCEL</button>
          <button class="btn btn-primary" id="btn-launch-campaign">LAUNCH WORLD-ARK</button>
        </div>
      </div>
    `;

    container.querySelectorAll<HTMLElement>('.faction-card').forEach((card) => {
      card.onclick = () => {
        actions.playClick();
        draft.playerFaction = card.dataset.faction as FactionId;
        draw();
      };
    });
    (container.querySelector('#sel-size') as HTMLSelectElement).onchange = (e) => {
      draft.galaxySize = (e.target as HTMLSelectElement).value as CampaignSettings['galaxySize'];
    };
    (container.querySelector('#sel-factions') as HTMLSelectElement).onchange = (e) => {
      draft.factionCount = Number((e.target as HTMLSelectElement).value) as CampaignSettings['factionCount'];
    };
    (container.querySelector('#sel-richness') as HTMLSelectElement).onchange = (e) => {
      draft.richness = (e.target as HTMLSelectElement).value as CampaignSettings['richness'];
    };
    (container.querySelector('#sel-diff') as HTMLSelectElement).onchange = (e) => {
      draft.difficulty = (e.target as HTMLSelectElement).value as CampaignSettings['difficulty'];
    };
    (container.querySelector('#btn-close-setup') as HTMLButtonElement).onclick = () => {
      actions.playClick();
      actions.closeModal();
    };
    (container.querySelector('#btn-cancel-setup') as HTMLButtonElement).onclick = () => {
      actions.playClick();
      actions.closeModal();
    };
    (container.querySelector('#btn-launch-campaign') as HTMLButtonElement).onclick = () => {
      actions.playClick();
      actions.startCampaign(draft);
    };
  };

  draw();
}

export function renderCodexModal(container: HTMLElement, actions: ModalActions): void {
  container.innerHTML = `
    <div class="panel modal-box">
      <div class="modal-header">
        <h2>FRONTIER CODEX & DOCTRINE</h2>
        <button class="btn btn-sm" id="btn-close-codex">CLOSE</button>
      </div>
      <div class="modal-body">
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-bottom:18px;">
          <div class="unit-item">
            <strong class="text-amber">1. SLOW FORTRESS ARKS + SMART MINES</strong>
            <span class="text-muted">Your World-Ark is a mobile city-fortress: heavily armored, slow along Jump Lanes, weak on direct offense, and wrapped in an autonomous Intelligent Minefield. Early raids cannot cheaply knock you out.</span>
          </div>
          <div class="unit-item">
            <strong class="text-cyan">2. HARVESTER WEB & COMBINED-ARMS FLEETS</strong>
            <span class="text-muted">Anchored Arks harvest systems 1–2 jumps out. Strike Fleets contest asteroid veins and run Ark Sieges using Aegis Sweepers (ECM mine clearing) + Trench Siege Cruisers (long-range railguns).</span>
          </div>
          <div class="unit-item">
            <strong class="text-bio">3. PHYSICAL STEALTH GHOST RUNNERS</strong>
            <span class="text-muted">Pilot cloaked Ghost Runners directly into rival systems to scan enemy Ark layouts, siphon skipped tech branches, tap harvesters, or JAM an Ark's smart mines right before your fleet attacks!</span>
          </div>
          <div class="unit-item">
            <strong class="text-amber">4. THREE VICTORY PATHS</strong>
            <span class="text-muted"><strong>Supremacy:</strong> Shatter rival World-Arks. <strong>Genesis Beacon:</strong> Mount & defend the Genesis Core on your Ark for 10 turns. <strong>Galactic Compact:</strong> Win a 2/3 Nomad Council vote via Alliances.</span>
          </div>
        </div>
        <div class="section-title">Civilizations of the Shattered Frontier</div>
        <div class="faction-grid">
          ${FACTION_LIST.map(
            (f) => `
            <div class="faction-card">
              <img src="${resolveAssetUrl(f.portrait)}" alt="${f.leaderName}" />
              <div class="faction-card-info">
                <strong style="color:${f.primaryColor};font-family:var(--font-heading);font-size:14px;">${f.name}</strong>
                <span style="font-size:11px;color:var(--text-secondary);">${f.leaderName}</span>
                <span style="font-size:11px;color:var(--text-muted);">${f.traits.join(' · ')}</span>
              </div>
            </div>
          `
          ).join('')}
        </div>
      </div>
      <div class="modal-footer">
        <button class="btn btn-primary" id="btn-codex-ok">UNDERSTOOD</button>
      </div>
    </div>
  `;
  (container.querySelector('#btn-close-codex') as HTMLButtonElement).onclick = () => {
    actions.playClick();
    actions.closeModal();
  };
  (container.querySelector('#btn-codex-ok') as HTMLButtonElement).onclick = () => {
    actions.playClick();
    actions.closeModal();
  };
}

export function renderTechTreeModal(container: HTMLElement, state: GameState, actions: ModalActions): void {
  const playerId = state.settings.playerFaction;
  const fState = state.factions[playerId];
  const branches: TechBranch[] = ['hull', 'bastion', 'fleet', 'shadow'];

  const draw = () => {
    const activeNode = fState.activeTechId ? TECH_MAP[fState.activeTechId] : null;
    container.innerHTML = `
      <div class="panel modal-box" style="width:min(1120px,96vw);">
        <div class="modal-header">
          <h2>RESEARCH ARCHIVES — BRANCHING TECH TREE</h2>
          <div style="display:flex;align-items:center;gap:12px;">
            <span class="mono text-cyan">DATA STOCK: ${Math.floor(fState.resources.data)}</span>
            <button class="btn btn-sm" id="btn-close-tech">CLOSE</button>
          </div>
        </div>
        <div class="modal-body">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;gap:12px;flex-wrap:wrap;">
            <div style="font-size:13px;color:var(--text-secondary);">
              Each tier presents a <strong class="text-amber">mutually exclusive choice</strong>. Skipped blueprints are not lost forever—acquire them via <strong class="text-cyan">Battlefield Salvage</strong>, <strong class="text-cyan">Stealth Siphoning</strong>, or <strong class="text-amber">Hyperspace Comms Trades</strong>.
            </div>
            ${
              activeNode
                ? `<div class="mono" style="font-size:12px;color:var(--amber-bright);">ACTIVE: ${activeNode.name} (${Math.floor(fState.techProgress)} / ${activeNode.costData} Data)</div>`
                : `<div class="mono text-danger" style="font-size:12px;">NO ACTIVE RESEARCH SELECTED</div>`
            }
          </div>

          <div class="tech-columns">
            ${branches
              .map((branch) => {
                const meta = TECH_BRANCH_META[branch];
                const tiers = [1, 2, 3, 4] as const;
                return `
                  <div class="tech-col">
                    <div style="padding-bottom:6px;border-bottom:2px solid ${meta.color};">
                      <strong style="font-family:var(--font-heading);font-size:15px;letter-spacing:0.08em;color:${meta.color};">${meta.label.toUpperCase()}</strong>
                      <div style="font-size:11px;color:var(--text-muted);">${meta.subtitle}</div>
                    </div>
                    ${tiers
                      .map((tier) => {
                        const nodes = TECH_NODES.filter((t) => t.branch === branch && t.tier === tier);
                        if (nodes.length === 0) return '';
                        return `
                          <div class="tech-tier-pair">
                            <div class="mono" style="font-size:10px;color:var(--text-muted);letter-spacing:0.1em;">TIER ${tier} ${nodes.length > 1 ? '· PICK 1 OF 2' : '· CAPSTONE'}</div>
                            ${nodes
                              .map((n) => {
                                const unlocked = fState.unlockedTechs.includes(n.id);
                                const skipped = fState.skippedTechs.includes(n.id);
                                const active = fState.activeTechId === n.id;
                                const status = unlocked
                                  ? 'UNLOCKED'
                                  : active
                                    ? `RESEARCHING ${Math.round((fState.techProgress / n.costData) * 100)}%`
                                    : skipped
                                      ? 'SKIPPED (SALVAGE/TRADE)'
                                      : `${n.costData} DATA`;
                                return `
                                  <button class="tech-node ${unlocked ? 'unlocked' : active ? 'active' : skipped ? 'skipped' : ''}" data-tech="${n.id}">
                                    <div style="display:flex;justify-content:space-between;gap:6px;width:100%;">
                                      <strong style="font-family:var(--font-heading);font-size:13px;">${n.name}</strong>
                                      <span class="mono" style="font-size:10px;color:${unlocked ? 'var(--bio)' : active ? 'var(--amber-bright)' : 'var(--text-muted)'};">${status}</span>
                                    </div>
                                    <span style="font-size:11px;color:var(--text-secondary);">${n.description}</span>
                                    <span class="mono" style="font-size:10px;color:${meta.color};">${n.unlocksText}</span>
                                  </button>
                                `;
                              })
                              .join('')}
                          </div>
                        `;
                      })
                      .join('')}
                  </div>
                `;
              })
              .join('')}
          </div>
        </div>
      </div>
    `;

    (container.querySelector('#btn-close-tech') as HTMLButtonElement).onclick = () => {
      actions.playClick();
      actions.closeModal();
    };
    container.querySelectorAll<HTMLButtonElement>('.tech-node').forEach((btn) => {
      btn.onclick = () => {
        const tid = btn.dataset.tech!;
        const res = selectTechResearch(state, playerId, tid);
        actions.playClick();
        if (!res.ok) {
          actions.showToast(res.reason ?? 'Cannot select tech.', 'danger');
        } else {
          actions.showToast(`Research switched to ${TECH_MAP[tid]?.name}`, 'cyan');
          actions.onStateChanged();
          draw();
        }
      };
    });
  };

  draw();
}

export function renderFleetDesignerModal(container: HTMLElement, state: GameState, actions: ModalActions): void {
  const playerId = state.settings.playerFaction;
  const fState = state.factions[playerId];
  let selectedClass: ShipClassId = 'frigate';

  const draw = () => {
    const def = SHIP_CLASSES[selectedClass];
    const bp = fState.blueprints[selectedClass];
    const stats = computeBlueprintStats(bp);
    const unlocked = !def.requiredTech || fState.unlockedTechs.includes(def.requiredTech);
    const slots = Object.values(SHIP_LOADOUT_SLOTS);
    const slotGroup = (kind: 'weapon' | 'utility' | 'defense', currentId: string) =>
      slots
        .filter((s) => s.slot === kind)
        .map((s) => {
          const ok = !s.requiredTech || fState.unlockedTechs.includes(s.requiredTech);
          return `<option value="${s.id}" ${s.id === currentId ? 'selected' : ''} ${ok ? '' : 'disabled'}>${s.name}${ok ? '' : ' [LOCKED]'}</option>`;
        })
        .join('');

    container.innerHTML = `
      <div class="panel modal-box">
        <div class="modal-header">
          <h2>STRIKE FLEET LOADOUT DESIGNER</h2>
          <button class="btn btn-sm" id="btn-close-fleet">CLOSE</button>
        </div>
        <div class="modal-body">
          <div style="display:grid;grid-template-columns:250px 1fr;gap:16px;">
            <div style="display:flex;flex-direction:column;gap:6px;">
              ${SHIP_CLASS_LIST.map((c) => {
                const isOk = !c.requiredTech || fState.unlockedTechs.includes(c.requiredTech);
                return `
                  <button class="mod-card ${selectedClass === c.id ? 'active' : ''}" data-cls="${c.id}">
                    <div class="mod-name">${c.name} ${isOk ? '' : '<span class="mono text-danger" style="font-size:10px;">LOCKED</span>'}</div>
                    <div class="mod-cost">${c.role}</div>
                  </button>
                `;
              }).join('')}
            </div>

            <div class="unit-item" style="padding:14px;">
              <div style="display:flex;justify-content:space-between;align-items:baseline;">
                <strong style="font-family:var(--font-heading);font-size:20px;color:var(--amber-bright);">${def.name}</strong>
                <span class="mono text-cyan" style="font-size:12px;">${def.role.toUpperCase()}</span>
              </div>
              <p style="margin:4px 0 12px 0;color:var(--text-secondary);font-size:13px;">${def.description}</p>
              ${
                !unlocked
                  ? `<div class="toast danger" style="position:static;transform:none;margin-bottom:12px;">Requires Research: ${TECH_MAP[def.requiredTech!]?.name}</div>`
                  : ''
              }
              <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px;margin-bottom:14px;">
                <div>
                  <label class="field-label">Primary Weapon</label>
                  <select class="select-input" id="slot-weapon" ${unlocked ? '' : 'disabled'}>${slotGroup('weapon', bp.weaponSlotId)}</select>
                </div>
                <div>
                  <label class="field-label">Countermeasure / Utility</label>
                  <select class="select-input" id="slot-utility" ${unlocked ? '' : 'disabled'}>${slotGroup('utility', bp.utilitySlotId)}</select>
                </div>
                <div>
                  <label class="field-label">Defense / Thruster</label>
                  <select class="select-input" id="slot-defense" ${unlocked ? '' : 'disabled'}>${slotGroup('defense', bp.defenseSlotId)}</select>
                </div>
              </div>

              <div class="divider"></div>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
                <div class="stat-row"><span class="text-muted">Build Cost</span><span class="mono text-amber">${stats.costAlloy} Alloy · ${stats.costFlux} Flux · ${stats.crewCost} Crew</span></div>
                <div class="stat-row"><span class="text-muted">Hull / Shields / Armor</span><span class="mono">${stats.maxHp} / ${stats.shields} / ${stats.armor}</span></div>
                <div class="stat-row"><span class="text-muted">Firepower / Range</span><span class="mono text-cyan">${stats.damage} dmg · ${stats.range} hex</span></div>
                <div class="stat-row"><span class="text-muted">Combat Move / Map Speed</span><span class="mono">${stats.combatMove} hex · ${stats.strategicSpeed} jumps</span></div>
                <div class="stat-row"><span class="text-muted">ECM Mine-Sweep</span><span class="mono text-cyan">${stats.mineSweepPower > 0 ? `Clears ${Math.max(2, stats.mineSweepPower)} mines` : 'None'}</span></div>
                <div class="stat-row"><span class="text-muted">vs. Ark Siege Bonus</span><span class="mono text-amber">${Math.round(stats.siegeMult * 100)}%</span></div>
              </div>
              <p class="mono" style="margin-top:12px;font-size:11px;color:var(--text-muted);">
                Loadout changes apply immediately to all newly commissioned hulls built in your Ark Fleet Drydocks.
              </p>
            </div>
          </div>
        </div>
      </div>
    `;

    (container.querySelector('#btn-close-fleet') as HTMLButtonElement).onclick = () => {
      actions.playClick();
      actions.closeModal();
    };
    container.querySelectorAll<HTMLButtonElement>('[data-cls]').forEach((b) => {
      b.onclick = () => {
        actions.playClick();
        selectedClass = b.dataset.cls as ShipClassId;
        draw();
      };
    });
    const wSel = container.querySelector('#slot-weapon') as HTMLSelectElement;
    const uSel = container.querySelector('#slot-utility') as HTMLSelectElement;
    const dSel = container.querySelector('#slot-defense') as HTMLSelectElement;
    wSel.onchange = () => {
      bp.weaponSlotId = wSel.value;
      actions.onStateChanged();
      draw();
    };
    uSel.onchange = () => {
      bp.utilitySlotId = uSel.value;
      actions.onStateChanged();
      draw();
    };
    dSel.onchange = () => {
      bp.defenseSlotId = dSel.value;
      actions.onStateChanged();
      draw();
    };
  };

  draw();
}

export function renderHyperspaceCommsModal(
  container: HTMLElement,
  state: GameState,
  initialFactionId: FactionId | null,
  actions: ModalActions
): void {
  const playerId = state.settings.playerFaction;
  const rivals = Object.values(state.factions).filter((f) => !f.isPlayer && !f.eliminated);
  if (rivals.length === 0) {
    actions.showToast('No other active Ark civilizations on Hyperspace Comms.', 'amber');
    actions.closeModal();
    return;
  }

  let selectedId: FactionId =
    initialFactionId && rivals.some((r) => r.id === initialFactionId) ? initialFactionId : rivals[0].id;
  let lastReply = '';

  const draw = () => {
    const targetDef = FACTIONS[selectedId];
    const targetState = state.factions[selectedId];
    const playerState = state.factions[playerId];
    const rel = playerState.relations[selectedId];

    const offerableTechs = playerState.unlockedTechs.filter((tid) => !targetState.unlockedTechs.includes(tid));
    const wantableTechs = targetState.unlockedTechs.filter((tid) => !playerState.unlockedTechs.includes(tid));

    container.innerHTML = `
      <div class="panel modal-box">
        <div class="modal-header">
          <h2>HYPERSPACE COMMS ARRAY</h2>
          <div style="display:flex;align-items:center;gap:12px;">
            <span class="mono text-muted">NOMAD COUNCIL VOTE IN ${state.councilTurnsUntilVote} TURNS</span>
            <button class="btn btn-sm" id="btn-close-comms">CLOSE</button>
          </div>
        </div>
        <div class="modal-body">
          <div style="display:flex;gap:8px;margin-bottom:14px;flex-wrap:wrap;">
            ${rivals
              .map((r) => {
                const fd = FACTIONS[r.id];
                const rl = playerState.relations[r.id];
                return `
                  <button class="btn btn-sm ${selectedId === r.id ? 'btn-primary' : ''}" data-rival="${r.id}">
                    ${fd.name} · ${rl.treaty.toUpperCase()}
                  </button>
                `;
              })
              .join('')}
          </div>

          <div class="comms-layout">
            <div class="comms-portrait-wrap">
              <img class="comms-portrait" src="${resolveAssetUrl(targetDef.portrait)}" alt="${targetDef.leaderName}" />
              <div>
                <strong style="font-family:var(--font-heading);font-size:17px;color:${targetDef.primaryColor};">${targetDef.leaderName}</strong>
                <div style="font-size:12px;color:var(--text-secondary);">${targetDef.name}</div>
                <div class="divider"></div>
                <div class="stat-row">
                  <span class="text-muted">Treaty</span>
                  <span class="mono ${rel.treaty === 'war' ? 'text-danger' : rel.treaty === 'alliance' ? 'text-bio' : 'text-amber'}">${rel.treaty.replace('_', ' ').toUpperCase()}</span>
                </div>
                <div class="stat-row">
                  <span class="text-muted">Trust</span>
                  <span class="mono">${rel.trust}</span>
                </div>
                <div class="stat-row">
                  <span class="text-muted">Active Arks</span>
                  <span class="mono">${state.arks.filter((a) => a.factionId === selectedId).length}</span>
                </div>
              </div>
            </div>

            <div>
              <div class="comms-quote">"${lastReply || rel.activeMessage}"</div>

              <div class="section-title">Diplomatic Treaties</div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px;">
                ${
                  rel.treaty === 'war'
                    ? `<button class="btn btn-cyan btn-sm" id="btn-tr-peace">PROPOSE CEASEFIRE</button>`
                    : `
                      <button class="btn btn-sm" id="btn-tr-nap">NON-AGGRESSION</button>
                      <button class="btn btn-cyan btn-sm" id="btn-tr-transit">TRANSIT RIGHTS</button>
                      <button class="btn btn-primary btn-sm" id="btn-tr-ally">GALACTIC ALLIANCE</button>
                      <button class="btn btn-danger btn-sm" id="btn-tr-war">DECLARE WAR</button>
                    `
                }
                <button class="btn btn-sm" id="btn-tribute">SEND 60 ALLOY TRIBUTE</button>
              </div>

              <div class="divider"></div>
              <div class="section-title">Hyperspace Blueprint Exchange</div>
              ${
                offerableTechs.length > 0 && wantableTechs.length > 0 && rel.treaty !== 'war'
                  ? `
                    <div style="display:grid;grid-template-columns:1fr 1fr auto;gap:10px;align-items:end;">
                      <div>
                        <label class="field-label">Offer Blueprint</label>
                        <select class="select-input" id="sel-offer-tech">
                          ${offerableTechs.map((id) => `<option value="${id}">${TECH_MAP[id]?.name ?? id}</option>`).join('')}
                        </select>
                      </div>
                      <div>
                        <label class="field-label">Request Blueprint</label>
                        <select class="select-input" id="sel-want-tech">
                          ${wantableTechs.map((id) => `<option value="${id}">${TECH_MAP[id]?.name ?? id}${playerState.skippedTechs.includes(id) ? ' [SKIPPED BRANCH]' : ''}</option>`).join('')}
                        </select>
                      </div>
                      <button class="btn btn-cyan btn-sm" id="btn-trade-bp">SWAP</button>
                    </div>
                  `
                  : `<div style="font-size:12px;color:var(--text-muted);">No mutually unique blueprints available for trade (or active war blocks exchange).</div>`
              }
            </div>
          </div>
        </div>
      </div>
    `;

    (container.querySelector('#btn-close-comms') as HTMLButtonElement).onclick = () => {
      actions.playClick();
      actions.closeModal();
    };
    container.querySelectorAll<HTMLButtonElement>('[data-rival]').forEach((b) => {
      b.onclick = () => {
        actions.playComms();
        selectedId = b.dataset.rival as FactionId;
        lastReply = '';
        draw();
      };
    });

    const wire = (id: string, fn: () => void) => {
      const el = container.querySelector(id) as HTMLButtonElement | null;
      if (el) el.onclick = fn;
    };

    wire('#btn-tr-peace', () => {
      const r = proposeTreaty(state, playerId, selectedId, 'neutral');
      lastReply = r.response;
      actions.playComms();
      actions.onStateChanged();
      draw();
    });
    wire('#btn-tr-nap', () => {
      const r = proposeTreaty(state, playerId, selectedId, 'non_aggression');
      lastReply = r.response;
      actions.playComms();
      actions.onStateChanged();
      draw();
    });
    wire('#btn-tr-transit', () => {
      const r = proposeTreaty(state, playerId, selectedId, 'transit');
      lastReply = r.response;
      actions.playComms();
      actions.onStateChanged();
      draw();
    });
    wire('#btn-tr-ally', () => {
      const r = proposeTreaty(state, playerId, selectedId, 'alliance');
      lastReply = r.response;
      actions.playComms();
      actions.onStateChanged();
      draw();
    });
    wire('#btn-tr-war', () => {
      const r = proposeTreaty(state, playerId, selectedId, 'war');
      lastReply = r.response;
      actions.playComms();
      actions.onStateChanged();
      draw();
    });
    wire('#btn-tribute', () => {
      const r = sendTribute(state, playerId, selectedId, 60);
      lastReply = r.response;
      actions.playClick();
      if (!r.ok) actions.showToast(r.response, 'danger');
      actions.onStateChanged();
      draw();
    });
    wire('#btn-trade-bp', () => {
      const offerId = (container.querySelector('#sel-offer-tech') as HTMLSelectElement).value;
      const wantId = (container.querySelector('#sel-want-tech') as HTMLSelectElement).value;
      const r = tradeBlueprints(state, playerId, selectedId, offerId, wantId);
      lastReply = r.response;
      actions.playComms();
      actions.onStateChanged();
      draw();
    });
  };

  draw();
}

export function renderCombatResultModal(container: HTMLElement, state: GameState, actions: ModalActions): void {
  const combat = state.activeCombat;
  if (!combat) return;
  const playerId = state.settings.playerFaction;
  const won = combat.winnerFactionId === playerId;
  const salvagedName = combat.salvagedTechId ? TECH_MAP[combat.salvagedTechId]?.name : null;

  container.innerHTML = `
    <div class="panel modal-box" style="width:min(560px,92vw);">
      <div class="modal-header">
        <h2 style="color:${won ? 'var(--amber-bright)' : 'var(--danger)'};">${won ? 'ENGAGEMENT VICTORY' : 'TACTICAL WITHDRAWAL'}</h2>
      </div>
      <div class="modal-body">
        <p style="font-size:15px;color:var(--text-primary);margin-top:0;">
          Battle of <strong>${combat.systemName}</strong> concluded in Round ${combat.round}.
        </p>
        <div class="unit-item">
          <div class="stat-row"><span class="text-muted">Victor</span><strong style="color:var(--amber-bright);">${combat.winnerFactionId ? FACTIONS[combat.winnerFactionId].name : 'Draw'}</strong></div>
          <div class="stat-row"><span class="text-muted">Battlefield Alloy Salvage</span><span class="mono text-amber">+${combat.salvageAlloy} Alloy</span></div>
          <div class="stat-row"><span class="text-muted">Telemetry Data Recovered</span><span class="mono text-cyan">+${combat.salvageData} Data</span></div>
          ${
            salvagedName
              ? `<div class="stat-row"><span class="text-muted">Reverse-Engineered Tech</span><strong class="text-bio">${salvagedName}</strong></div>`
              : ''
          }
        </div>
        <div class="log-list" style="margin-top:10px;max-height:140px;">
          ${combat.log
            .slice(0, 8)
            .map((l) => `<div class="log-entry combat">${l}</div>`)
            .join('')}
        </div>
      </div>
      <div class="modal-footer">
        <button class="btn btn-primary" id="btn-combat-done">RETURN TO FRONTIER</button>
      </div>
    </div>
  `;

  (container.querySelector('#btn-combat-done') as HTMLButtonElement).onclick = () => {
    actions.playClick();
    actions.finishCombatAndReturn();
  };
}

export function renderVictoryModal(container: HTMLElement, state: GameState, actions: ModalActions): void {
  if (!state.victory) return;
  const winner = FACTIONS[state.victory.winnerId];
  const isPlayerWin = state.victory.winnerId === state.settings.playerFaction;

  container.innerHTML = `
    <div class="panel modal-box" style="width:min(620px,92vw);">
      <div class="modal-header">
        <h2 style="color:${isPlayerWin ? 'var(--amber-bright)' : 'var(--danger)'};">
          ${isPlayerWin ? 'FRONTIER VICTORY' : 'CIVILIZATION FALLEN'}
        </h2>
      </div>
      <div class="modal-body" style="text-align:center;">
        <img src="${resolveAssetUrl(winner.portrait)}" alt="${winner.leaderName}" style="width:140px;height:140px;border-radius:8px;object-fit:cover;border:1px solid var(--border-strong);margin-bottom:12px;" />
        <h3 style="margin:0 0 6px 0;font-family:var(--font-display);letter-spacing:0.12em;color:${winner.primaryColor};">${winner.name}</h3>
        <div class="mono text-cyan" style="font-size:12px;margin-bottom:10px;">${state.victory.type.replace('_', ' ').toUpperCase()} · TURN ${state.turn}</div>
        <p style="color:var(--text-secondary);font-size:14px;">${state.victory.summary}</p>
      </div>
      <div class="modal-footer">
        <button class="btn btn-primary" id="btn-victory-title">RETURN TO TITLE</button>
      </div>
    </div>
  `;

  (container.querySelector('#btn-victory-title') as HTMLButtonElement).onclick = () => {
    actions.playClick();
    actions.returnToTitle();
  };
}
