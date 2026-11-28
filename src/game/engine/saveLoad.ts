import type { CampaignSettings, GameState } from '../types.ts';
import { startTacticalCombat } from './combatEngine.ts';
import { createShipInstance, generateCampaign } from './galaxyGen.ts';

const SAVE_KEY = 'core_living_arks_save_v1';

export function saveGameState(state: GameState): void {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function loadGameState(): GameState | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GameState;
    if (!parsed || typeof parsed.turn !== 'number' || !Array.isArray(parsed.systems)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function hasSavedGame(): boolean {
  try {
    return localStorage.getItem(SAVE_KEY) !== null;
  } catch {
    return false;
  }
}

export function createQuickSiegeSkirmish(settings?: Partial<CampaignSettings>): GameState {
  const state = generateCampaign({
    playerFaction: settings?.playerFaction ?? 'crucible',
    galaxySize: 'small',
    factionCount: 3,
    difficulty: 'standard',
    richness: 'balanced',
  });
  const playerId = state.settings.playerFaction;
  const enemyArk = state.arks.find((a) => a.factionId !== playerId)!;
  const enemyId = enemyArk.factionId;

  // Give player a rich combined-arms siege task force right at the enemy Ark system!
  const pState = state.factions[playerId];
  pState.unlockedTechs.push('fleet_t2_siege_hull', 'fleet_t1_kinetic', 'fleet_t3_siege');
  pState.blueprints.siege.weaponSlotId = 'siege_railgun';

  const pFleet = state.fleets.find((f) => f.factionId === playerId)!;
  pFleet.systemId = enemyArk.systemId;
  pFleet.ships.push(
    createShipInstance(playerId, 'siege', pState),
    createShipInstance(playerId, 'sweeper', pState),
    createShipInstance(playerId, 'frigate', pState)
  );

  state.selectedSystemId = enemyArk.systemId;
  state.activeCombat = startTacticalCombat(state, enemyArk.systemId, playerId, enemyId);
  return state;
}

export function createAiDemoCampaign(): GameState {
  const state = generateCampaign({
    playerFaction: 'crucible',
    galaxySize: 'small',
    factionCount: 4,
    difficulty: 'veteran',
    richness: 'abundant',
  });
  state.demoMode = true;

  // Reveal entire galaxy to the spectator & equip all 4 AI factions with lively combined-arms fleets
  const activeFactions = Object.values(state.factions).filter((f) => !f.eliminated);
  for (const sys of state.systems) {
    for (const f of activeFactions) {
      if (!sys.exploredBy.includes(f.id)) sys.exploredBy.push(f.id);
    }
  }

  for (const f of activeFactions) {
    f.resources.alloy += 120;
    f.resources.flux += 90;
    if (!f.unlockedTechs.includes('fleet_t2_siege_hull')) f.unlockedTechs.push('fleet_t2_siege_hull');
    if (!f.unlockedTechs.includes('shadow_t1_cloak')) f.unlockedTechs.push('shadow_t1_cloak');
    const flt = state.fleets.find((fl) => fl.factionId === f.id);
    if (flt) {
      flt.ships.push(
        createShipInstance(f.id, 'frigate', f),
        createShipInstance(f.id, 'siege', f)
      );
    }
  }

  state.log.unshift({
    turn: 1,
    category: 'comms',
    text: 'AI vs. AI Spectator Simulation online — 4 World-Ark civilizations competing autonomously across the Shattered Frontier.',
  });
  return state;
}
