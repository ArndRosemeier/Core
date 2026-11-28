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
