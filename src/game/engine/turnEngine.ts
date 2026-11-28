import { FACTIONS } from '../data/factions.ts';
import { ARK_MODULES } from '../data/modules.ts';
import { computeBlueprintStats, SHIP_CLASSES } from '../data/ships.ts';
import { TECH_MAP, TECH_NODES } from '../data/techTree.ts';
import type {
  FactionId,
  Fleet,
  GameState,
  MineDoctrine,
  ShipClassId,
  StealthMissionType,
} from '../types.ts';
import {
  canPlaceModuleAt,
  computeArkStats,
  createModuleInstance,
  createStartingArk,
  nextUid,
} from './arkGrid.ts';
import { applyCombatResultsToCampaign, autoResolveCombat, startTacticalCombat } from './combatEngine.ts';
import { runCouncilVote, setTreaty } from './diplomacy.ts';
import { createShipInstance, findShortestPath, getSystemsWithinJumps } from './galaxyGen.ts';

export function buildArkModule(
  state: GameState,
  arkId: string,
  defId: string,
  x: number,
  y: number
): { ok: boolean; reason?: string } {
  const ark = state.arks.find((a) => a.id === arkId);
  if (!ark) return { ok: false, reason: 'Ark not found.' };
  const fState = state.factions[ark.factionId];
  const def = ARK_MODULES[defId];
  if (!def) return { ok: false, reason: 'Unknown module.' };
  if (def.requiredTech && !fState.unlockedTechs.includes(def.requiredTech)) {
    return { ok: false, reason: `Requires technology: ${TECH_MAP[def.requiredTech]?.name ?? def.requiredTech}` };
  }
  const check = canPlaceModuleAt(ark, x, y, defId);
  if (!check.ok) return check;

  if (fState.resources.alloy < def.costAlloy || fState.resources.flux < def.costFlux) {
    return { ok: false, reason: `Need ${def.costAlloy} Alloy & ${def.costFlux} Flux.` };
  }

  fState.resources.alloy -= def.costAlloy;
  fState.resources.flux -= def.costFlux;
  ark.modules.push(createModuleInstance(defId, x, y));

  if (def.isVictoryCore) {
    state.log.unshift({
      turn: state.turn,
      category: 'warning',
      text: `${FACTIONS[ark.factionId].name} mounted the GENESIS BEACON CORE onto ${ark.name}! 10-turn broadcast countdown initiated!`,
      systemId: ark.systemId,
    });
  }
  return { ok: true };
}

export function demolishArkModule(state: GameState, arkId: string, moduleUid: string): boolean {
  const ark = state.arks.find((a) => a.id === arkId);
  if (!ark) return false;
  const mod = ark.modules.find((m) => m.uid === moduleUid);
  if (!mod) return false;
  const def = ARK_MODULES[mod.defId];
  if (def?.isCore) return false;

  ark.modules = ark.modules.filter((m) => m.uid !== moduleUid);
  const fState = state.factions[ark.factionId];
  fState.resources.alloy += Math.round((def?.costAlloy ?? 0) * 0.5);
  return true;
}

export function repairArkAllModules(state: GameState, arkId: string): { ok: boolean; cost: number } {
  const ark = state.arks.find((a) => a.id === arkId);
  if (!ark) return { ok: false, cost: 0 };
  const fState = state.factions[ark.factionId];
  const fDef = FACTIONS[ark.factionId];
  let missingHp = 0;
  for (const m of ark.modules) {
    missingHp += Math.max(0, m.maxHp - m.hp);
  }
  if (missingHp <= 0) return { ok: false, cost: 0 };
  const cost = Math.max(10, Math.round(missingHp * 0.25 * (1 - fDef.bonuses.salvageDiscount)));
  if (fState.resources.alloy < cost) return { ok: false, cost };
  fState.resources.alloy -= cost;
  for (const m of ark.modules) {
    m.hp = m.maxHp;
    m.damaged = false;
  }
  return { ok: true, cost };
}

export function queueShipConstruction(
  state: GameState,
  arkId: string,
  classId: ShipClassId
): { ok: boolean; reason?: string } {
  const ark = state.arks.find((a) => a.id === arkId);
  if (!ark) return { ok: false, reason: 'Ark not found.' };
  const fState = state.factions[ark.factionId];
  const def = SHIP_CLASSES[classId];
  if (def.requiredTech && !fState.unlockedTechs.includes(def.requiredTech)) {
    return { ok: false, reason: `Requires ${TECH_MAP[def.requiredTech]?.name ?? def.requiredTech}.` };
  }
  const bp = fState.blueprints[classId];
  const stats = computeBlueprintStats(bp);
  if (fState.resources.alloy < stats.costAlloy || fState.resources.flux < stats.costFlux || fState.resources.crew < stats.crewCost) {
    return { ok: false, reason: `Need ${stats.costAlloy} Alloy, ${stats.costFlux} Flux, ${stats.crewCost} Crew.` };
  }

  fState.resources.alloy -= stats.costAlloy;
  fState.resources.flux -= stats.costFlux;
  fState.resources.crew -= stats.crewCost;

  const arkStats = computeArkStats(ark, fState);
  const turns = Math.max(1, Math.ceil(stats.buildTurns / Math.max(1, arkStats.shipBuildRate * 0.7)));
  ark.buildQueue.push({
    id: nextUid('ord'),
    classId,
    turnsLeft: turns,
    totalTurns: turns,
  });
  return { ok: true };
}

export function commissionDaughterArk(state: GameState, factionId: FactionId, systemId: string): { ok: boolean; reason?: string } {
  const fState = state.factions[factionId];
  if (!fState.unlockedTechs.includes('hull_t3_daughter')) {
    return { ok: false, reason: 'Requires Daughter Ark Commissioning tech.' };
  }
  const existingCount = state.arks.filter((a) => a.factionId === factionId).length;
  if (existingCount >= 3) return { ok: false, reason: 'Maximum of 3 World-Arks per faction.' };
  if (fState.resources.alloy < 240 || fState.resources.flux < 140 || fState.resources.crew < 18) {
    return { ok: false, reason: 'Requires 240 Alloy, 140 Flux, and 18 Crew.' };
  }
  fState.resources.alloy -= 240;
  fState.resources.flux -= 140;
  fState.resources.crew -= 18;
  const daughter = createStartingArk(factionId, systemId, `ARK DAUGHTER-${existingCount + 1}`);
  state.arks.push(daughter);
  state.log.unshift({
    turn: state.turn,
    category: 'info',
    text: `${FACTIONS[factionId].name} commissioned ${daughter.name}!`,
    systemId,
  });
  return { ok: true };
}

export function setArkDestination(state: GameState, arkId: string, targetSystemId: string): { ok: boolean; reason?: string } {
  const ark = state.arks.find((a) => a.id === arkId);
  if (!ark) return { ok: false, reason: 'Ark not found.' };
  if (ark.systemId === targetSystemId) {
    ark.targetSystemId = null;
    ark.moveProgress = 0;
    ark.anchored = true;
    return { ok: true };
  }
  const curSys = state.systems.find((s) => s.id === ark.systemId);
  if (!curSys) return { ok: false, reason: 'Invalid origin.' };
  if (!curSys.links.includes(targetSystemId)) {
    // Allow clicking any star: step along shortest jump lane!
    const path = findShortestPath(state.systems, ark.systemId, targetSystemId);
    if (path.length === 0) return { ok: false, reason: 'No jump lane route.' };
    ark.targetSystemId = path[0];
  } else {
    ark.targetSystemId = targetSystemId;
  }
  ark.moveProgress = 0;
  ark.anchored = false;
  return { ok: true };
}

export function setFleetDestination(state: GameState, fleetId: string, targetSystemId: string): { ok: boolean; reason?: string } {
  const flt = state.fleets.find((f) => f.id === fleetId);
  if (!flt) return { ok: false, reason: 'Fleet not found.' };
  const path = findShortestPath(state.systems, flt.systemId, targetSystemId);
  if (path.length === 0) return { ok: false, reason: 'Already at destination or unreachable.' };
  flt.path = path;
  flt.stealthMission = null;
  return { ok: true };
}

export function deploySensorRelay(state: GameState, factionId: FactionId, systemId: string): { ok: boolean; reason?: string } {
  const sys = state.systems.find((s) => s.id === systemId);
  const fState = state.factions[factionId];
  if (!sys) return { ok: false, reason: 'System not found.' };
  if (sys.sensorRelayOwners.includes(factionId)) return { ok: false, reason: 'Sensor Relay already deployed here.' };
  if (fState.resources.alloy < 30 || fState.resources.flux < 20) {
    return { ok: false, reason: 'Need 30 Alloy and 20 Flux.' };
  }
  fState.resources.alloy -= 30;
  fState.resources.flux -= 20;
  sys.sensorRelayOwners.push(factionId);
  state.log.unshift({
    turn: state.turn,
    category: 'stealth',
    text: `Sensor Relay deployed at ${sys.name} (sweeps for cloaked Ghost Runners).`,
    systemId,
  });
  return { ok: true };
}

export function selectTechResearch(state: GameState, factionId: FactionId, techId: string): { ok: boolean; reason?: string } {
  const fState = state.factions[factionId];
  const node = TECH_MAP[techId];
  if (!node) return { ok: false, reason: 'Unknown tech.' };
  if (fState.unlockedTechs.includes(techId)) return { ok: false, reason: 'Already researched.' };
  if (fState.skippedTechs.includes(techId)) {
    return { ok: false, reason: 'Skipped branch tech—acquire via Salvage, Stealth Siphoning, or Comms Trade!' };
  }
  if (node.tier > 1) {
    const hasPrev = TECH_NODES.some(
      (t) => t.branch === node.branch && t.tier === node.tier - 1 && fState.unlockedTechs.includes(t.id)
    );
    if (!hasPrev) return { ok: false, reason: `Research a Tier ${node.tier - 1} ${node.branch} tech first.` };
  }
  fState.activeTechId = techId;
  return { ok: true };
}

export function setArkMineDoctrine(state: GameState, arkId: string, doctrine: MineDoctrine): boolean {
  const ark = state.arks.find((a) => a.id === arkId);
  if (!ark) return false;
  const fState = state.factions[ark.factionId];
  if (doctrine === 'emp' && !fState.unlockedTechs.includes('bastion_t1_emp')) return false;
  if (doctrine === 'flak' && !fState.unlockedTechs.includes('bastion_t1_flak')) return false;
  if (doctrine === 'mimic' && !fState.unlockedTechs.includes('bastion_t2_mimic')) return false;
  ark.mineDoctrine = doctrine;
  return true;
}

export function splitGhostShipToStealthFleet(state: GameState, fleetId: string): Fleet | null {
  const flt = state.fleets.find((f) => f.id === fleetId);
  if (!flt) return null;
  const ghostIdx = flt.ships.findIndex((s) => s.classId === 'ghost');
  if (ghostIdx < 0) return null;
  if (flt.ships.length === 1) {
    flt.isCloaked = true;
    flt.stealthMission = 'shadow';
    return flt;
  }
  const [ghost] = flt.ships.splice(ghostIdx, 1);
  const newFleet: Fleet = {
    id: nextUid('flt'),
    name: `Ghost Cell ${Math.floor(10 + Math.random() * 89)}`,
    factionId: flt.factionId,
    systemId: flt.systemId,
    path: [],
    ships: [ghost],
    isCloaked: true,
    stealthMission: 'shadow',
    spottedBy: [],
    movedThisTurn: false,
  };
  state.fleets.push(newFleet);
  return newFleet;
}

export function executeStealthOp(
  state: GameState,
  fleetId: string,
  mission: StealthMissionType
): { ok: boolean; detected: boolean; message: string } {
  const flt = state.fleets.find((f) => f.id === fleetId);
  if (!flt || !flt.ships.every((s) => s.classId === 'ghost')) {
    return { ok: false, detected: false, message: 'Only cloaked Ghost Runner cells can run covert operations.' };
  }
  const sys = state.systems.find((s) => s.id === flt.systemId)!;
  const fState = state.factions[flt.factionId];
  const fDef = FACTIONS[flt.factionId];

  const enemyArk = state.arks.find((a) => a.systemId === sys.id && a.factionId !== flt.factionId);
  const targetFactionId = enemyArk?.factionId ?? (sys.harvesterOwner && sys.harvesterOwner !== flt.factionId ? sys.harvesterOwner : null);
  if (!targetFactionId) {
    return { ok: false, detected: false, message: 'Position your Ghost Runner in a system with a rival Ark or Harvester first.' };
  }

  let techStealth = 0;
  for (const tid of fState.unlockedTechs) techStealth += TECH_MAP[tid]?.effects.stealthBonus ?? 0;

  const hasEnemyRelay = sys.sensorRelayOwners.includes(targetFactionId);
  const hasEnemySweeper = state.fleets.some(
    (f) => f.systemId === sys.id && f.factionId === targetFactionId && f.ships.some((s) => s.classId === 'sweeper')
  );
  const baseRisk = mission === 'shadow' ? 0.1 : mission === 'siphon' ? 0.24 : 0.36;
  const detectChance = Math.max(
    0.05,
    Math.min(0.85, baseRisk + (hasEnemyRelay ? 0.22 : 0) + (hasEnemySweeper ? 0.2 : 0) - fDef.bonuses.stealthBonus - techStealth)
  );

  flt.stealthMission = mission;
  const detected = Math.random() < detectChance;
  let message = '';

  if (mission === 'shadow' && enemyArk) {
    if (!fState.revealedArkIds.includes(enemyArk.id)) fState.revealedArkIds.push(enemyArk.id);
    message = `Ghost Runner mapped ${enemyArk.name}'s exact hull grid and reactor placement!`;
  } else if (mission === 'siphon' && enemyArk) {
    const enemyState = state.factions[targetFactionId];
    const stealable = enemyState.unlockedTechs.filter((tid) => !fState.unlockedTechs.includes(tid));
    if (stealable.length > 0) {
      const stolen = stealable[0];
      fState.unlockedTechs.push(stolen);
      fState.skippedTechs = fState.skippedTechs.filter((id) => id !== stolen);
      message = `Siphoned encrypted blueprint: ${TECH_MAP[stolen]?.name ?? stolen}!`;
    } else {
      fState.resources.data += 28;
      message = `No unique blueprints found—siphoned +28 Data telemetry from ${enemyArk.name}.`;
    }
  } else if (mission === 'jam_mines' && enemyArk) {
    enemyArk.mineJammedTurns = 3;
    message = `Injected firmware exploit! ${enemyArk.name}'s intelligent minefield is JAMMED for 3 turns!`;
  } else if (mission === 'tap_harvester') {
    const stolenAlloy = Math.min(45, sys.alloyReserve);
    fState.resources.alloy += stolenAlloy;
    fState.resources.flux += 20;
    message = `Tapped rival Harvester tether at ${sys.name}: siphoned +${stolenAlloy} Alloy & +20 Flux!`;
  } else {
    return { ok: false, detected: false, message: 'No valid target in this system for that operation.' };
  }

  if (detected) {
    const rel = fState.relations[targetFactionId];
    if (rel) {
      rel.trust = Math.max(-100, rel.trust - 22);
      rel.spyIncidents += 1;
      rel.activeMessage = FACTIONS[targetFactionId].greetings.caughtSpy;
      state.factions[targetFactionId].relations[flt.factionId].trust = rel.trust;
    }
    state.pendingCommsFactionId = targetFactionId;
    message += ` WARNING: Signature detected by ${FACTIONS[targetFactionId].name}!`;
  }

  state.log.unshift({
    turn: state.turn,
    category: 'stealth',
    text: message,
    systemId: sys.id,
  });
  return { ok: true, detected, message };
}

function completeTechForFaction(state: GameState, factionId: FactionId, techId: string): void {
  const fState = state.factions[factionId];
  const node = TECH_MAP[techId];
  if (!node) return;
  if (!fState.unlockedTechs.includes(techId)) fState.unlockedTechs.push(techId);
  fState.skippedTechs = fState.skippedTechs.filter((id) => id !== techId);

  // Mark sibling exclusive-group techs as skipped (must be traded/salvaged/stolen!)
  for (const sib of TECH_NODES) {
    if (sib.exclusiveGroup === node.exclusiveGroup && sib.id !== node.id && !fState.unlockedTechs.includes(sib.id)) {
      if (!fState.skippedTechs.includes(sib.id)) fState.skippedTechs.push(sib.id);
    }
  }

  // Apply Ark grid expansion immediately
  if (node.effects.gridExpandTo) {
    for (const ark of state.arks) {
      if (ark.factionId !== factionId || ark.gridSize >= node.effects.gridExpandTo) continue;
      const offset = Math.floor((node.effects.gridExpandTo - ark.gridSize) / 2);
      ark.gridSize = node.effects.gridExpandTo;
      for (const m of ark.modules) {
        m.x += offset;
        m.y += offset;
      }
    }
  }

  if (fState.isPlayer) {
    state.log.unshift({
      turn: state.turn,
      category: 'tech',
      text: `Research complete: ${node.name} (${node.unlocksText})!`,
    });
  }
  fState.activeTechId = null;
  fState.techProgress = 0;
}

function runAiFactionTurn(state: GameState, factionId: FactionId): void {
  const fState = state.factions[factionId];
  if (fState.eliminated) return;
  if (fState.isPlayer && !state.demoMode) return;

  // 1. Pick tech if idle
  if (!fState.activeTechId) {
    const avail = TECH_NODES.filter((t) => {
      if (fState.unlockedTechs.includes(t.id) || fState.skippedTechs.includes(t.id)) return false;
      if (t.tier === 1) return true;
      return TECH_NODES.some((p) => p.branch === t.branch && p.tier === t.tier - 1 && fState.unlockedTechs.includes(p.id));
    });
    if (avail.length > 0) {
      fState.activeTechId = avail[Math.floor(Math.random() * avail.length)].id;
    }
  }

  // 2. Grow Ark hull modules & queue combined-arms strike fleets
  const myArks = state.arks.filter((a) => a.factionId === factionId);
  for (const ark of myArks) {
    const stats = computeArkStats(ark, fState);
    if (fState.resources.alloy >= 60 && fState.resources.flux >= 25 && ark.modules.length < ark.gridSize * 3) {
      const desired =
        fState.unlockedTechs.includes('hull_t4_genesis') && !stats.hasGenesisCore && fState.resources.alloy >= 320 && fState.resources.flux >= 220
          ? 'genesis_core'
          : stats.powerNet < 4
            ? 'fusion_reactor'
            : stats.mineCap < 11
              ? 'mine_factory'
              : stats.alloyIncome < 36
                ? 'alloy_foundry'
                : stats.dataIncome < 20
                  ? 'research_core'
                  : stats.strategicSpeed < 0.55
                    ? 'thruster_bank'
                    : 'armor_bulkhead';
      outer: for (let y = 0; y < ark.gridSize; y++) {
        for (let x = 0; x < ark.gridSize; x++) {
          if (canPlaceModuleAt(ark, x, y, desired).ok) {
            buildArkModule(state, ark.id, desired, x, y);
            break outer;
          }
        }
      }
    }

    // Queue diverse combined-arms warships
    const myShipCount = state.fleets.filter((f) => f.factionId === factionId).reduce((s, f) => s + f.ships.length, 0);
    const maxShips = state.demoMode ? 9 : 7;
    if (ark.buildQueue.length === 0 && myShipCount < maxShips && fState.resources.alloy >= 55) {
      const pool: ShipClassId[] = ['frigate', 'interceptor', 'sweeper'];
      if (fState.unlockedTechs.includes('fleet_t2_siege_hull')) pool.push('siege', 'siege');
      if (fState.unlockedTechs.includes('fleet_t2_carrier')) pool.push('carrier');
      if (fState.unlockedTechs.includes('shadow_t1_cloak') && Math.random() < 0.22) pool.push('ghost');
      queueShipConstruction(state, ark.id, pool[Math.floor(Math.random() * pool.length)]);
    }

    // Slowly creep Ark toward richer sectors or forward staging junctions
    const curSys = state.systems.find((s) => s.id === ark.systemId);
    if (curSys && !ark.targetSystemId && curSys.links.length > 0) {
      const shouldMove = curSys.alloyReserve < 50 || (state.demoMode && state.turn % 7 === 0 && Math.random() < 0.45);
      if (shouldMove) {
        const richNeighbor = curSys.links
          .map((id) => state.systems.find((s) => s.id === id)!)
          .filter((s) => !state.arks.some((a) => a.systemId === s.id && a.factionId !== factionId))
          .sort((a, b) => b.alloyReserve + b.dataBonus * 25 - (a.alloyReserve + a.dataBonus * 25))[0];
        if (richNeighbor) {
          setArkDestination(state, ark.id, richNeighbor.id);
        }
      }
    }
  }

  // 3. Dispatch Strike Fleets & Stealth Ghost Runners across the galaxy
  const myFleets = state.fleets.filter((f) => f.factionId === factionId && f.path.length === 0);
  const enemyArks = state.arks.filter((a) => a.factionId !== factionId);
  const myPrimaryArk = myArks[0];

  for (const flt of myFleets) {
    // Cloaked Ghost Runner: infiltrate an enemy Ark and jam mines or siphon tech!
    if (flt.isCloaked) {
      const arkHere = enemyArks.find((a) => a.systemId === flt.systemId);
      if (arkHere) {
        executeStealthOp(state, flt.id, Math.random() < 0.55 ? 'jam_mines' : 'siphon');
      } else if (enemyArks.length > 0) {
        const targetArk = enemyArks[Math.floor(Math.random() * enemyArks.length)];
        setFleetDestination(state, flt.id, targetArk.systemId);
      }
      continue;
    }

    // Strike Fleet: contest unclaimed rich systems, Cradle Relics, enemy harvesters, or launch Ark Sieges!
    const strongEnoughForSiege = flt.ships.length >= 4;
    const candidateTargets: Array<{ systemId: string; score: number }> = [];

    for (const s of state.systems) {
      if (s.id === flt.systemId) continue;
      const dist = findShortestPath(state.systems, flt.systemId, s.id).length;
      if (dist === 0) continue;

      let score = 0;
      const hasEnemyArk = enemyArks.some((a) => a.systemId === s.id);
      const hasEnemyFleet = state.fleets.some((o) => o.systemId === s.id && o.factionId !== factionId && !o.isCloaked);

      if (hasEnemyArk) {
        score = strongEnoughForSiege ? 130 - dist * 14 : -40;
      } else if (hasEnemyFleet) {
        score = (flt.ships.length >= 3 ? 95 : 35) - dist * 12;
      } else if (s.harvesterOwner && s.harvesterOwner !== factionId) {
        score = 88 - dist * 13;
      } else if (s.harvesterOwner === null && (s.feature === 'cradle_relic' || s.feature === 'ancient_wreck')) {
        score = 82 - dist * 12;
      } else if (s.harvesterOwner === null && s.alloyReserve > 70) {
        score = 62 - dist * 14;
      }

      if (score > 10) candidateTargets.push({ systemId: s.id, score });
    }

    if (candidateTargets.length > 0) {
      candidateTargets.sort((a, b) => b.score - a.score);
      const pick = candidateTargets[Math.floor(Math.random() * Math.min(2, candidateTargets.length))];
      setFleetDestination(state, flt.id, pick.systemId);
    } else if (myPrimaryArk && flt.systemId !== myPrimaryArk.systemId) {
      setFleetDestination(state, flt.id, myPrimaryArk.systemId);
    }
  }
}

export function advanceTurn(state: GameState, options?: { watchDemoBattles?: boolean }): { triggeredCombat: boolean } {
  if (state.victory || state.activeCombat) return { triggeredCombat: false };

  const playerFaction = Object.values(state.factions).find((f) => f.isPlayer)!;

  // 1. AI Strategic Decisions (in demoMode, ALL active civilizations are AI-controlled!)
  for (const f of Object.values(state.factions)) {
    if (!f.eliminated && (state.demoMode || !f.isPlayer)) {
      runAiFactionTurn(state, f.id);
    }
  }

  state.turn += 1;

  // 2. Ark Production, Regeneration, Mine Replenishment, Slow Movement, and Harvester Web
  for (const ark of state.arks) {
    const fState = state.factions[ark.factionId];
    const fDef = FACTIONS[ark.factionId];
    if (fState.eliminated) continue;
    const stats = computeArkStats(ark, fState);

    // Economy from Ark modules
    fState.resources.alloy += stats.alloyIncome;
    fState.resources.flux += stats.fluxIncome;
    fState.resources.data += stats.dataIncome;
    fState.resources.crew = Math.min(stats.crewCap, Number((fState.resources.crew + stats.crewGrowth).toFixed(1)));

    // Passive Ark regen (especially Verdant Leviathan)
    for (const m of ark.modules) {
      if (m.hp < m.maxHp) {
        m.hp = Math.min(m.maxHp, Math.round(m.hp + m.maxHp * fDef.bonuses.arkRegenPerTurn));
        m.damaged = m.hp < m.maxHp;
      }
    }

    // Intelligent Mine replenishment (costs small alloy per mine)
    if (ark.mineJammedTurns > 0) ark.mineJammedTurns -= 1;
    if (ark.minesCurrent < stats.mineCap) {
      const toBuild = Math.min(stats.mineRegen, stats.mineCap - ark.minesCurrent);
      const mineCost = toBuild * 4;
      if (fState.resources.alloy >= mineCost) {
        fState.resources.alloy -= mineCost;
        ark.minesCurrent += toBuild;
      }
    }

    // Harvester Web: extract resources from systems within Harvester Radius
    const reachable = getSystemsWithinJumps(state.systems, ark.systemId, stats.harvesterRange);
    for (const sid of reachable) {
      const sys = state.systems.find((s) => s.id === sid)!;
      if (!sys.exploredBy.includes(ark.factionId)) sys.exploredBy.push(ark.factionId);
      if (sys.harvesterOwner === null && ark.anchored) {
        sys.harvesterOwner = ark.factionId;
      }
      if (sys.harvesterOwner === ark.factionId) {
        const alloyPull = Math.min(sys.alloyReserve, Math.round((ark.anchored ? 12 : 6) * fDef.bonuses.alloyYieldMult));
        const fluxPull = Math.min(sys.fluxReserve, Math.round((ark.anchored ? 10 : 5) * fDef.bonuses.fluxYieldMult));
        sys.alloyReserve -= alloyPull;
        sys.fluxReserve -= fluxPull;
        fState.resources.alloy += alloyPull;
        fState.resources.flux += fluxPull;
        fState.resources.data += sys.dataBonus;

        // Discover Precursor wreck blueprint automatically!
        if (sys.salvageTechId && !fState.unlockedTechs.includes(sys.salvageTechId)) {
          const tid = sys.salvageTechId;
          sys.salvageTechId = null;
          fState.unlockedTechs.push(tid);
          fState.skippedTechs = fState.skippedTechs.filter((id) => id !== tid);
          if (fState.isPlayer) {
            state.log.unshift({
              turn: state.turn,
              category: 'tech',
              text: `Harvester salvage team at ${sys.name} recovered Precursor blueprint: ${TECH_MAP[tid]?.name ?? tid}!`,
              systemId: sys.id,
            });
          }
        }
      }
    }

    // Slow Ark Crawl along Jump Lanes
    if (ark.targetSystemId) {
      ark.anchored = false;
      ark.moveProgress += stats.strategicSpeed;
      if (ark.moveProgress >= 1.0) {
        ark.systemId = ark.targetSystemId;
        ark.targetSystemId = null;
        ark.moveProgress = 0;
        ark.anchored = true;
        if (fState.isPlayer) {
          const destName = state.systems.find((s) => s.id === ark.systemId)?.name ?? ark.systemId;
          state.log.unshift({
            turn: state.turn,
            category: 'info',
            text: `${ark.name} arrived at ${destName} and anchored its Harvester web.`,
            systemId: ark.systemId,
          });
        }
      }
    }

    // Ship Drydock Build Queue
    if (ark.buildQueue.length > 0) {
      const order = ark.buildQueue[0];
      order.turnsLeft -= 1;
      if (order.turnsLeft <= 0) {
        ark.buildQueue.shift();
        const newShip = createShipInstance(ark.factionId, order.classId, fState);
        // Merge into existing local fleet or spawn new fleet (Ghost Runners spawn cloaked!)
        if (order.classId === 'ghost') {
          state.fleets.push({
            id: nextUid('flt'),
            name: `Ghost Cell ${Math.floor(10 + Math.random() * 89)}`,
            factionId: ark.factionId,
            systemId: ark.systemId,
            path: [],
            ships: [newShip],
            isCloaked: true,
            stealthMission: 'shadow',
            spottedBy: [],
            movedThisTurn: false,
          });
        } else {
          const localFleet = state.fleets.find((f) => f.factionId === ark.factionId && f.systemId === ark.systemId && !f.isCloaked);
          if (localFleet) {
            localFleet.ships.push(newShip);
          } else {
            state.fleets.push({
              id: nextUid('flt'),
              name: `${FACTIONS[ark.factionId].name.split(' ')[0]} Task Force`,
              factionId: ark.factionId,
              systemId: ark.systemId,
              path: [],
              ships: [newShip],
              isCloaked: false,
              stealthMission: null,
              spottedBy: [],
              movedThisTurn: false,
            });
          }
        }
        if (fState.isPlayer) {
          state.log.unshift({
            turn: state.turn,
            category: 'info',
            text: `${ark.name} drydock launched ${SHIP_CLASSES[order.classId].name}!`,
            systemId: ark.systemId,
          });
        }
      }
    }

    // Genesis Beacon Countdown Check!
    if (stats.hasGenesisCore) {
      ark.genesisTurnsActive += 1;
      if (ark.genesisTurnsActive >= 10) {
        state.victory = {
          winnerId: ark.factionId,
          type: 'genesis_beacon',
          summary: `${FACTIONS[ark.factionId].name} sustained the Genesis Beacon Core aboard ${ark.name} for 10 turns, relighting the Shattered Frontier!`,
        };
        return { triggeredCombat: false };
      }
    }
  }

  // 3. Tech Research Progress
  for (const fState of Object.values(state.factions)) {
    if (fState.eliminated || !fState.activeTechId) continue;
    const node = TECH_MAP[fState.activeTechId];
    if (!node) continue;
    // Spend stored data smoothly into techProgress
    const spend = Math.min(fState.resources.data, Math.max(8, Math.ceil(node.costData * 0.35)));
    fState.resources.data -= spend;
    fState.techProgress += spend;
    if (fState.techProgress >= node.costData) {
      completeTechForFaction(state, fState.id, node.id);
    }
  }

  // 4. Move Strike Fleets & Explore Systems
  for (const flt of state.fleets) {
    flt.movedThisTurn = false;
    if (flt.path.length === 0) continue;
    const speed = Math.min(...flt.ships.map((s) => SHIP_CLASSES[s.classId].strategicSpeed));
    for (let step = 0; step < speed && flt.path.length > 0; step++) {
      const nextSysId = flt.path.shift()!;
      flt.systemId = nextSysId;
      flt.movedThisTurn = true;
      const sys = state.systems.find((s) => s.id === nextSysId);
      if (sys && !sys.exploredBy.includes(flt.factionId)) sys.exploredBy.push(flt.factionId);

      // Stop immediately if entering a system with non-allied non-cloaked ships or Ark
      if (!flt.isCloaked) {
        const hostileHere =
          state.fleets.some((o) => o.systemId === nextSysId && o.factionId !== flt.factionId && !o.isCloaked) ||
          state.arks.some((a) => a.systemId === nextSysId && a.factionId !== flt.factionId);
        if (hostileHere) {
          flt.path = [];
          break;
        }
      }
    }
  }

  // 5. Merge same-faction non-cloaked fleets at the same system cleanly
  const mergedFleets: Fleet[] = [];
  for (const flt of state.fleets) {
    if (flt.isCloaked) {
      mergedFleets.push(flt);
      continue;
    }
    const existing = mergedFleets.find(
      (m) => !m.isCloaked && m.factionId === flt.factionId && m.systemId === flt.systemId
    );
    if (existing) {
      existing.ships.push(...flt.ships);
      if (existing.path.length === 0 && flt.path.length > 0) existing.path = flt.path;
    } else {
      mergedFleets.push(flt);
    }
  }
  state.fleets = mergedFleets;

  // 6. Check Battles across systems
  for (const sys of state.systems) {
    const presentFactions = new Set<FactionId>();
    for (const f of state.fleets) {
      if (f.systemId === sys.id && !f.isCloaked) presentFactions.add(f.factionId);
    }
    for (const a of state.arks) {
      if (a.systemId === sys.id) presentFactions.add(a.factionId);
    }
    if (presentFactions.size < 2) continue;

    const list = Array.from(presentFactions);
    const fA = list[0];
    const fB = list[1];
    const rel = state.factions[fA].relations[fB];
    // Respect Transit/Alliance/Non-Aggression unless war or contesting directly
    if (rel && (rel.treaty === 'alliance' || rel.treaty === 'transit' || rel.treaty === 'non_aggression')) {
      continue;
    }

    // Automatically escalate to war on engagement
    if (rel && rel.treaty !== 'war') {
      setTreaty(state, fA, fB, 'war', -35);
    }

    const involvesPlayer = !state.demoMode && (fA === playerFaction.id || fB === playerFaction.id);
    const shouldWatchLive = involvesPlayer || Boolean(state.demoMode && options?.watchDemoBattles);
    const attacker = fA === playerFaction.id ? fA : fB === playerFaction.id ? fB : fA;
    const defender = attacker === fA ? fB : fA;
    const combat = startTacticalCombat(state, sys.id, attacker, defender);

    if (shouldWatchLive) {
      state.activeCombat = combat;
      return { triggeredCombat: true };
    } else {
      autoResolveCombat(state, combat);
      applyCombatResultsToCampaign(state, combat);
    }
  }

  // 7. Nomad Council Countdown & Supremacy Victory Check
  state.councilTurnsUntilVote -= 1;
  if (state.councilTurnsUntilVote <= 0) {
    state.councilTurnsUntilVote = 15;
    const vote = runCouncilVote(state);
    state.log.unshift({ turn: state.turn, category: 'comms', text: vote.summary });
    if (vote.winnerId) {
      state.victory = { winnerId: vote.winnerId, type: 'galactic_compact', summary: vote.summary };
      return { triggeredCombat: false };
    }
  }

  const survivors = Object.values(state.factions).filter((f) => !f.eliminated);
  if (survivors.length === 1) {
    state.victory = {
      winnerId: survivors[0].id,
      type: 'supremacy',
      summary: `${FACTIONS[survivors[0].id].name} stands unchallenged as the last World-Ark civilization of the Shattered Frontier!`,
    };
  }

  // Cap log length cleanly
  if (state.log.length > 80) state.log.length = 80;
  return { triggeredCombat: false };
}
