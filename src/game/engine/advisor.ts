import { FACTIONS } from '../data/factions.ts';
import { ARK_MODULES } from '../data/modules.ts';
import { computeBlueprintStats, SHIP_CLASSES } from '../data/ships.ts';
import { TECH_MAP, TECH_NODES } from '../data/techTree.ts';
import type {
  Ark,
  ArkFacing,
  CombatHex,
  CombatState,
  CombatUnit,
  FactionId,
  GameState,
  MineDoctrine,
  ShipClassId,
  StealthMissionType,
} from '../types.ts';
import {
  canPlaceModuleAt,
  computeArkStats,
  getModuleFacing,
  getNeighbors,
  isOuterHullCell,
} from './arkGrid.ts';
import { computeFacingHit, getReachableHexes, hexDistance } from './combatEngine.ts';
import { findShortestPath } from './galaxyGen.ts';

export type AdvisorCategory = 'combat' | 'ark' | 'strategy' | 'economy' | 'tech' | 'diplomacy';

export type AdvisorActionPayload =
  | { type: 'combat_ecm_sweep'; unitUid: string }
  | { type: 'combat_fire'; actorUid: string; targetUid: string }
  | { type: 'combat_move'; unitUid: string; hex: CombatHex; thenFireTargetUid?: string; thenEcmSweep?: boolean }
  | { type: 'combat_end_round' }
  | { type: 'combat_retreat' }
  | { type: 'ark_repair'; arkId: string }
  | { type: 'ark_build_module'; arkId: string; defId: string; x: number; y: number }
  | { type: 'ark_queue_ship'; arkId: string; classId: ShipClassId }
  | { type: 'ark_change_doctrine'; arkId: string; doctrine: MineDoctrine }
  | { type: 'galaxy_open_tech' }
  | { type: 'galaxy_open_comms'; factionId?: FactionId }
  | { type: 'galaxy_move_fleet'; fleetId: string; systemId: string }
  | { type: 'galaxy_move_ark'; arkId: string; systemId: string }
  | { type: 'galaxy_split_ghost'; fleetId: string }
  | { type: 'galaxy_stealth_op'; fleetId: string; mission: StealthMissionType }
  | { type: 'galaxy_open_ark_bay' }
  | { type: 'galaxy_end_turn' };

export interface AiSuggestion {
  headline: string;
  summary: string;
  alternatives: string[];
  category: AdvisorCategory;
  actionLabel?: string;
  actionPayload?: AdvisorActionPayload;
}

// ============ COMBAT TACTICAL ADVISOR ============

function estimateEffectiveDamage(actor: CombatUnit, target: CombatUnit, combat: CombatState): { raw: number; hull: number; facing?: ArkFacing } {
  let raw = actor.damage;
  if (target.kind === 'ark' && actor.siegeMult) {
    raw = Math.round(raw * actor.siegeMult);
  }
  const dist = hexDistance(actor, target);
  if (target.kind === 'ark' && dist >= 4) {
    const nearbyFlak = combat.units.filter(
      (u) => u.kind === 'mine' && u.mineDoctrine === 'flak' && u.factionId === target.factionId && u.hp > 0 && hexDistance(u, target) <= 2
    ).length;
    if (nearbyFlak > 0) raw = Math.round(raw * 0.65);
  }
  const facing = target.kind === 'ark' ? computeFacingHit(actor, target, target.facing) : undefined;
  const afterShields = Math.max(0, raw - target.shields);
  const targetArm = facing && target.facingArmor ? Math.round(target.facingArmor[facing] * 0.45) : target.armor;
  const hull = afterShields > 0 ? Math.max(3, afterShields - targetArm) : 0;
  return { raw, hull, facing };
}

function scoreTarget(actor: CombatUnit, target: CombatUnit, combat: CombatState): number {
  const est = estimateEffectiveDamage(actor, target, combat);
  let score = est.raw * 1.4 + est.hull * 1.8;
  // Kill confirmation bonus
  if (target.shields + target.hp <= est.raw + 4) score += 85;
  // Siege cruisers strongly prefer enemy Arks
  if (actor.isSiege && target.kind === 'ark') score += 55;
  // Targeting weakest Ark facing
  if (target.kind === 'ark' && est.facing && target.facingArmor) {
    const minArm = Math.min(
      target.facingArmor.bow,
      target.facingArmor.port,
      target.facingArmor.starboard,
      target.facingArmor.stern
    );
    if (target.facingArmor[est.facing] <= minArm + 2) score += 26;
  }
  // Finish wounded targets
  score += (1 - target.hp / Math.max(1, target.maxHp)) * 32;
  return score;
}

function getCombatSuggestion(state: GameState, combat: CombatState): AiSuggestion {
  const playerId = state.settings.playerFaction;
  if (combat.phase !== 'player_turn' || combat.winnerFactionId) {
    return {
      headline: 'Engagement Resolving',
      summary: `Combat at ${combat.systemName} is in phase ${combat.phase.replace('_', ' ').toUpperCase()} (Round ${combat.round}).`,
      alternatives: ['Review tactical telemetry in the bottom-right log.', 'Prepare next fleet vector on the Star Map.'],
      category: 'combat',
    };
  }

  const playerUnits = combat.units.filter((u) => u.factionId === playerId && u.kind !== 'mine' && u.hp > 0 && !u.retreated);
  const enemyUnits = combat.units.filter((u) => u.factionId !== playerId && u.kind !== 'mine' && u.hp > 0 && !u.retreated);
  const enemyMines = combat.units.filter((u) => u.factionId !== playerId && u.kind === 'mine' && u.hp > 0);
  const enemyArk = enemyUnits.find((u) => u.kind === 'ark') ?? null;

  // 0. Check severe outmatch -> Slip-Jump Retreat
  const playerHasArk = playerUnits.some((u) => u.kind === 'ark');
  const pPower = playerUnits.reduce((s, u) => s + u.hp + u.shields + u.damage * 3, 0);
  const ePower = enemyUnits.reduce((s, u) => s + u.hp + u.shields + u.damage * 3, 0) + enemyMines.length * 24;
  const pHpRatio =
    playerUnits.reduce((s, u) => s + u.hp, 0) / Math.max(1, playerUnits.reduce((s, u) => s + u.maxHp, 0));

  if (!playerHasArk && playerUnits.length <= 2 && ePower > pPower * 2.5 && pHpRatio < 0.42) {
    return {
      headline: 'Activate Slip-Jump Retreat',
      summary: `Your remaining ${playerUnits.length} hull(s) (${Math.round(pHpRatio * 100)}% integrity) are heavily outmatched (${Math.round(pPower)} vs ${Math.round(ePower)} combat rating). Withdraw now to preserve veteran crews.`,
      alternatives: [
        'Focus fire on the weakest hostile ship to score salvage before withdrawing.',
        'Reinforce with an Aegis Sweeper and Trench Siege Cruiser before re-engaging.',
      ],
      category: 'combat',
      actionLabel: 'SLIP-JUMP RETREAT',
      actionPayload: { type: 'combat_retreat' },
    };
  }

  const readyUnits = playerUnits.filter((u) => u.empStunnedTurns === 0 && (!u.hasFired || u.movePoints > 0));
  const unfiredUnits = playerUnits.filter((u) => u.empStunnedTurns === 0 && !u.hasFired);

  // Build quick context-aware secondary tips
  const buildCombatAlternatives = (excludeUid?: string): string[] => {
    const alts: string[] = [];
    const otherReady = unfiredUnits.filter((u) => u.uid !== excludeUid);
    if (otherReady.length > 0) {
      const altU = otherReady[0];
      const nearestE = [...enemyUnits].sort((a, b) => hexDistance(altU, a) - hexDistance(altU, b))[0];
      if (nearestE) {
        alts.push(
          `${altU.name} (${altU.hp} HP, range ${altU.range}) is ${hexDistance(altU, nearestE)} hexes from ${nearestE.name}.`
        );
      }
    }
    if (enemyMines.length > 0) {
      const doc = (enemyMines[0].mineDoctrine ?? 'hunter').toUpperCase();
      alts.push(`${enemyMines.length} hostile ${doc} smart-mine(s) active—avoid ending adjacent (1 hex) without ECM clearing.`);
    } else if (enemyArk && enemyArk.facingArmor) {
      const facings: ArkFacing[] = ['bow', 'port', 'starboard', 'stern'];
      const weakest = facings.sort((a, b) => enemyArk.facingArmor![a] - enemyArk.facingArmor![b])[0];
      alts.push(`${enemyArk.name}'s weakest flank is ${weakest.toUpperCase()} (${enemyArk.facingArmor[weakest]} ARM)—orbit to punish it.`);
    }
    if (alts.length < 2) {
      alts.push(`End Round to cycle enemy counter-fire and regenerate +12% ship shields (${unfiredUnits.length} unit(s) still ready to fire).`);
    }
    return alts.slice(0, 2);
  };

  if (readyUnits.length === 0 || (unfiredUnits.length === 0 && enemyUnits.length > 0)) {
    return {
      headline: `End Round ${combat.round} & Brace for Counter-Fire`,
      summary: `All active ships have fired (${playerUnits.length} friendly vs ${enemyUnits.length} hostile + ${enemyMines.length} mines). Ending the round resolves enemy volleys and restores +12% shields.`,
      alternatives: [
        'Use remaining move points on any un-exhausted ship to step away from adjacent smart mines.',
        'Click AUTO-RESOLVE if you hold a decisive hull advantage and want to conclude swiftly.',
      ],
      category: 'combat',
      actionLabel: 'END ROUND',
      actionPayload: { type: 'combat_end_round' },
    };
  }

  const selectedUnit = readyUnits.find((u) => u.uid === combat.selectedUnitUid) ?? null;

  // 1. Immediate ECM Mine Sweep if any unfired sweeper has mines within 2 hexes!
  const sweepers = unfiredUnits.filter((u) => (u.mineSweepPower ?? 0) > 0);
  if (sweepers.length > 0 && enemyMines.length > 0) {
    // Prioritize selected unit if it's a sweeper in range
    const orderedSweepers = selectedUnit && (selectedUnit.mineSweepPower ?? 0) > 0 && !selectedUnit.hasFired
      ? [selectedUnit, ...sweepers.filter((s) => s.uid !== selectedUnit.uid)]
      : sweepers;

    for (const sw of orderedSweepers) {
      const minesInRange = enemyMines.filter((m) => hexDistance(sw, m) <= 2);
      if (minesInRange.length > 0) {
        const clearCount = Math.min(minesInRange.length, Math.max(2, sw.mineSweepPower ?? 2));
        const doc = (minesInRange[0].mineDoctrine ?? 'hunter').toUpperCase();
        return {
          headline: `Fire ECM Sweep with ${sw.name}`,
          summary: `${minesInRange.length} hostile ${doc} smart-mine(s) detected within 2 hexes of ${sw.name}. Triggering an ECM Sweep immediately neutralizes ${clearCount} mine(s) and opens a safe flanking corridor.`,
          alternatives: buildCombatAlternatives(sw.uid),
          category: 'combat',
          actionLabel: 'FIRE ECM SWEEP',
          actionPayload: { type: 'combat_ecm_sweep', unitUid: sw.uid },
        };
      }
    }

    // 2. Move Sweeper into range 2 of enemy mines!
    for (const sw of orderedSweepers) {
      if (sw.movePoints <= 0) continue;
      const reach = getReachableHexes(combat, sw);
      let bestHex: CombatHex | null = null;
      let bestScore = -Infinity;
      let bestMineCount = 0;

      for (const h of reach) {
        const inSweep = enemyMines.filter((m) => hexDistance(h, m) <= 2);
        if (inSweep.length === 0) continue;
        const adj = enemyMines.filter((m) => hexDistance(h, m) <= 1).length;
        const sc = inSweep.length * 20 - adj * 4 - hexDistance(sw, h) * 0.5;
        if (sc > bestScore) {
          bestScore = sc;
          bestHex = h;
          bestMineCount = inSweep.length;
        }
      }
      if (bestHex) {
        const clearCount = Math.min(bestMineCount, Math.max(2, sw.mineSweepPower ?? 2));
        return {
          headline: `Advance ${sw.name} to (${bestHex.q}, ${bestHex.r}) & Sweep`,
          summary: `Moving ${sw.name} into ECM range brings ${bestMineCount} hostile smart-mine(s) within 2 hexes—neutralizing ${clearCount} mine(s) before they can detonate on your strike ships.`,
          alternatives: buildCombatAlternatives(sw.uid),
          category: 'combat',
          actionLabel: 'MOVE & ECM SWEEP',
          actionPayload: { type: 'combat_move', unitUid: sw.uid, hex: bestHex, thenEcmSweep: true },
        };
      }
    }
  }

  // 3. Siege Cruiser vs Enemy Ark (standoff range + weakest facing!)
  const siegeUnits = unfiredUnits.filter((u) => u.isSiege);
  if (enemyArk && siegeUnits.length > 0) {
    const orderedSiege = selectedUnit && selectedUnit.isSiege && !selectedUnit.hasFired
      ? [selectedUnit, ...siegeUnits.filter((s) => s.uid !== selectedUnit.uid)]
      : siegeUnits;

    for (const sg of orderedSiege) {
      const dist = hexDistance(sg, enemyArk);
      if (dist <= sg.range) {
        const est = estimateEffectiveDamage(sg, enemyArk, combat);
        const fLabel = (est.facing ?? 'bow').toUpperCase();
        const fArm = est.facing && enemyArk.facingArmor ? enemyArk.facingArmor[est.facing] : enemyArk.armor;
        const fHp = est.facing && enemyArk.facingHp ? enemyArk.facingHp[est.facing].current : enemyArk.hp;
        return {
          headline: `Shell ${enemyArk.name}'s ${fLabel} Flank with ${sg.name}`,
          summary: `${sg.name} is at standoff range ${dist}/${sg.range} hexes—delivering ${est.raw} siege railgun dmg (${Math.round((sg.siegeMult ?? 1) * 100)}% vs Arks) into ${enemyArk.name}'s ${fLabel} facing (${fArm} ARM, ${fHp} HP).`,
          alternatives: buildCombatAlternatives(sg.uid),
          category: 'combat',
          actionLabel: 'FIRE SIEGE SALVO',
          actionPayload: { type: 'combat_fire', actorUid: sg.uid, targetUid: enemyArk.uid },
        };
      }
    }
  }

  // 4. Prioritize selected unit if it can fire right now, else best unfired unit with a shot
  const candidateFiringUnits =
    selectedUnit && !selectedUnit.hasFired
      ? [selectedUnit, ...unfiredUnits.filter((u) => u.uid !== selectedUnit.uid)]
      : [...unfiredUnits].sort((a, b) => b.damage - a.damage);

  let bestShot: { actor: CombatUnit; target: CombatUnit; score: number } | null = null;
  for (const actor of candidateFiringUnits) {
    const inRange = enemyUnits.filter((t) => hexDistance(actor, t) <= actor.range);
    if (inRange.length === 0) continue;
    inRange.sort((a, b) => scoreTarget(actor, b, combat) - scoreTarget(actor, a, combat));
    const topTarget = inRange[0];
    const sc = scoreTarget(actor, topTarget, combat);
    // If the player's currently selected unit has a solid shot, honor it immediately!
    if (selectedUnit && actor.uid === selectedUnit.uid) {
      bestShot = { actor, target: topTarget, score: sc };
      break;
    }
    if (!bestShot || sc > bestShot.score) {
      bestShot = { actor, target: topTarget, score: sc };
    }
  }

  if (bestShot) {
    const { actor, target } = bestShot;
    const est = estimateEffectiveDamage(actor, target, combat);
    const dist = hexDistance(actor, target);
    const isKill = target.shields + target.hp <= est.raw;
    const facingNote = est.facing ? ` (${est.facing.toUpperCase()} flank)` : '';
    return {
      headline: `${isKill ? 'Finish' : 'Fire on'} ${target.name} with ${actor.name}`,
      summary: `${actor.name} has a clean line at ${dist}/${actor.range} hexes for ~${est.raw} dmg against ${target.name}${facingNote} (${target.hp}/${target.maxHp} HP, ${target.shields} SHD)${isKill ? '—projected lethal strike!' : '.'}`,
      alternatives: buildCombatAlternatives(actor.uid),
      category: 'combat',
      actionLabel: 'EXECUTE FIRE',
      actionPayload: { type: 'combat_fire', actorUid: actor.uid, targetUid: target.uid },
    };
  }

  // 5. Move a ready unit into firing / flanking range!
  const movers =
    selectedUnit && selectedUnit.movePoints > 0 && !selectedUnit.hasFired
      ? [selectedUnit, ...unfiredUnits.filter((u) => u.uid !== selectedUnit.uid && u.movePoints > 0)]
      : unfiredUnits.filter((u) => u.movePoints > 0).sort((a, b) => b.damage - a.damage);

  for (const unit of movers) {
    const reach = getReachableHexes(combat, unit);
    if (reach.length === 0 || enemyUnits.length === 0) continue;

    let bestHex: CombatHex | null = null;
    let bestHexScore = -Infinity;
    let bestTargetAtHex: CombatUnit | null = null;

    for (const h of reach) {
      let sc = 0;
      // Avoid adjacent mines unless sweeper
      if ((unit.mineSweepPower ?? 0) <= 0 && enemyMines.length > 0) {
        const adjMines = enemyMines.filter((m) => hexDistance(h, m) <= 1).length;
        sc -= adjMines * 45;
      }

      const targetsInRange = enemyUnits.filter((t) => hexDistance(h, t) <= unit.range);
      let topTgt: CombatUnit | null = null;
      if (targetsInRange.length > 0) {
        const virtualActor = { ...unit, q: h.q, r: h.r };
        targetsInRange.sort((a, b) => scoreTarget(virtualActor, b, combat) - scoreTarget(virtualActor, a, combat));
        topTgt = targetsInRange[0];
        sc += 100 + scoreTarget(virtualActor, topTgt, combat);
        // Siege prefers staying at standoff range
        if (unit.isSiege) {
          sc += hexDistance(h, topTgt) * 8;
        }
      } else {
        const nearest = [...enemyUnits].sort((a, b) => hexDistance(h, a) - hexDistance(h, b))[0];
        const newDist = hexDistance(h, nearest);
        const oldDist = hexDistance(unit, nearest);
        sc += (oldDist - newDist) * 24 - newDist * 3;
      }

      if (sc > bestHexScore) {
        bestHexScore = sc;
        bestHex = h;
        bestTargetAtHex = topTgt;
      }
    }

    if (bestHex) {
      if (bestTargetAtHex) {
        const distAfter = hexDistance(bestHex, bestTargetAtHex);
        return {
          headline: `Flank to (${bestHex.q}, ${bestHex.r}) & Strike ${bestTargetAtHex.name}`,
          summary: `Maneuvering ${unit.name} to (${bestHex.q}, ${bestHex.r}) puts ${bestTargetAtHex.name} (${bestTargetAtHex.hp} HP) at ${distAfter}/${unit.range} hex firing range while steering clear of mine detonation zones.`,
          alternatives: buildCombatAlternatives(unit.uid),
          category: 'combat',
          actionLabel: 'FLANK & FIRE',
          actionPayload: {
            type: 'combat_move',
            unitUid: unit.uid,
            hex: bestHex,
            thenFireTargetUid: bestTargetAtHex.uid,
          },
        };
      }
      const nearest = [...enemyUnits].sort((a, b) => hexDistance(bestHex!, a) - hexDistance(bestHex!, b))[0];
      return {
        headline: `Advance ${unit.name} to (${bestHex.q}, ${bestHex.r})`,
        summary: `No enemies are currently in ${unit.name}'s ${unit.range}-hex weapon arc. Closing to (${bestHex.q}, ${bestHex.r}) trims distance to ${nearest.name} to ${hexDistance(bestHex, nearest)} hexes for next round's volley.`,
        alternatives: buildCombatAlternatives(unit.uid),
        category: 'combat',
        actionLabel: 'EXECUTE MOVE',
        actionPayload: { type: 'combat_move', unitUid: unit.uid, hex: bestHex },
      };
    }
  }

  return {
    headline: `End Round ${combat.round}`,
    summary: `No remaining ships can reach an enemy target this round. End the round to trigger enemy maneuvers and refresh all movement & weapon cooldowns.`,
    alternatives: buildCombatAlternatives(),
    category: 'combat',
    actionLabel: 'END ROUND',
    actionPayload: { type: 'combat_end_round' },
  };
}

// ============ 3D ARK BAY ADVISOR ============

function findBestArkPlacement(
  ark: Ark,
  defId: string,
  preferredFacing?: ArkFacing
): { x: number; y: number; score: number; reason: string } | null {
  let best: { x: number; y: number; score: number; reason: string } | null = null;
  for (let y = 0; y < ark.gridSize; y++) {
    for (let x = 0; x < ark.gridSize; x++) {
      if (!canPlaceModuleAt(ark, x, y, defId).ok) continue;
      const neighbors = getNeighbors(ark, x, y);
      const nIds = neighbors.map((n) => n.defId);
      const facing = getModuleFacing(ark, x, y);
      const outer = isOuterHullCell(ark, x, y);

      let score = neighbors.length * 4;
      const reasons: string[] = [];

      if (defId === 'fusion_reactor') {
        if (nIds.includes('ark_core')) {
          score += 36;
          reasons.push('+20% Core Resonance');
        }
        const boosted = nIds.filter(
          (id) => id === 'alloy_foundry' || id === 'heavy_foundry' || id === 'thruster_bank' || id === 'shield_bastion'
        ).length;
        if (boosted > 0) {
          score += boosted * 24;
          reasons.push(`supercharges ${boosted} adjacent module(s)`);
        }
        if (!outer) score += 10;
      } else if (defId === 'armor_bulkhead') {
        if (preferredFacing && facing === preferredFacing) {
          score += 34;
          reasons.push(`reinforces ${facing.toUpperCase()} flank`);
        }
        const adjArm = nIds.filter((id) => id === 'armor_bulkhead').length;
        if (adjArm > 0) {
          score += adjArm * 18;
          reasons.push(`+${adjArm * 20}% Linked Wall`);
        }
        if (outer) score += 12;
      } else if (defId === 'research_core') {
        if (nIds.includes('ark_core') || nIds.includes('habitat_ring')) {
          score += 32;
          reasons.push('+30% Core/Habitat link');
        }
        if (nIds.includes('power_conduit')) {
          score += 24;
          reasons.push('+25% Flux Conduit');
        }
        if (nIds.includes('sensor_spire')) {
          score += 18;
          reasons.push('links with Deep-Scan Spire');
        }
      } else if (defId === 'alloy_foundry' || defId === 'heavy_foundry') {
        const pwr = nIds.filter((id) => id === 'fusion_reactor' || id === 'power_conduit').length;
        if (pwr > 0) {
          score += pwr * 32;
          reasons.push(`+${pwr * 35}% Power Adjacency`);
        }
        if (nIds.includes('shipyard_hangar') || nIds.includes('mine_factory')) {
          score += 16;
          reasons.push('feeds adjacent Drydock/Mine Silo');
        }
      } else if (defId === 'mine_factory') {
        const feed = nIds.filter((id) => id === 'alloy_foundry' || id === 'heavy_foundry' || id === 'power_conduit').length;
        if (feed > 0) {
          score += feed * 28;
          reasons.push(`+${feed * 2} Mine Cap synergy`);
        }
      } else if (defId === 'sensor_spire') {
        if (nIds.includes('research_core')) {
          score += 28;
          reasons.push('+25% Archive Lab link');
        }
        if (outer) score += 8;
      } else if (defId === 'power_conduit') {
        const hubs = nIds.filter(
          (id) => id === 'alloy_foundry' || id === 'research_core' || id === 'mine_factory' || id === 'thruster_bank'
        ).length;
        score += hubs * 26;
        if (hubs > 0) reasons.push(`amplifies ${hubs} adjacent systems`);
      } else if (defId === 'shipyard_hangar') {
        if (nIds.includes('alloy_foundry') || nIds.includes('heavy_foundry')) {
          score += 30;
          reasons.push('+35% Foundry Feed');
        }
      }

      if (!best || score > best.score) {
        best = {
          x,
          y,
          score,
          reason: reasons.length > 0 ? reasons.join(', ') : `attaches cleanly to ${facing.toUpperCase()} hull`,
        };
      }
    }
  }
  return best;
}

function getArkSuggestion(state: GameState): AiSuggestion {
  const playerId = state.settings.playerFaction;
  const fState = state.factions[playerId];
  const fDef = FACTIONS[playerId];
  const ark =
    state.arks.find((a) => a.id === state.selectedArkId && a.factionId === playerId) ??
    state.arks.find((a) => a.factionId === playerId);

  if (!ark) {
    return {
      headline: 'No World-Ark Selected',
      summary: 'Return to the Star Map to survey your frontier assets.',
      alternatives: ['Check your remaining Strike Fleets on the Star Map.', 'Open Hyperspace Comms to negotiate treaties.'],
      category: 'ark',
    };
  }

  const stats = computeArkStats(ark, fState);
  const res = fState.resources;
  const facings: ArkFacing[] = ['bow', 'port', 'starboard', 'stern'];
  const weakestFacing = [...facings].sort((a, b) => stats.facingArmor[a] - stats.facingArmor[b])[0];
  const strongestFacing = [...facings].sort((a, b) => stats.facingArmor[b] - stats.facingArmor[a])[0];

  const myShips = state.fleets.filter((f) => f.factionId === playerId).flatMap((f) => f.ships);
  const hasSweeper = myShips.some((s) => s.classId === 'sweeper');
  const hasSiege = myShips.some((s) => s.classId === 'siege');

  const canAffordMod = (defId: string): boolean => {
    const d = ARK_MODULES[defId];
    if (!d) return false;
    if (d.requiredTech && !fState.unlockedTechs.includes(d.requiredTech)) return false;
    return res.alloy >= d.costAlloy && res.flux >= d.costFlux;
  };

  // 1. Power deficit / brownout risk!
  if (stats.powerNet < 3) {
    const spot = findBestArkPlacement(ark, 'fusion_reactor');
    const affordable = canAffordMod('fusion_reactor');
    if (spot && affordable) {
      return {
        headline: `Weld Fusion Reactor at (${spot.x}, ${spot.y})`,
        summary: `Power grid is tight (${stats.powerGen}/${stats.powerUse}, net ${stats.powerNet >= 0 ? '+' : ''}${stats.powerNet}, ${Math.round(stats.powerEfficiency * 100)}% efficiency). Adding a Fusion Reactor at (${spot.x}, ${spot.y}) prevents brownouts and ${spot.reason}.`,
        alternatives: [
          `Weakest armor flank is ${weakestFacing.toUpperCase()} (${stats.facingArmor[weakestFacing]} ARM vs ${strongestFacing.toUpperCase()} ${stats.facingArmor[strongestFacing]} ARM).`,
          `Scrap redundant non-core modules if you need instant +50% Alloy refunds.`,
        ],
        category: 'ark',
        actionLabel: 'WELD REACTOR',
        actionPayload: { type: 'ark_build_module', arkId: ark.id, defId: 'fusion_reactor', x: spot.x, y: spot.y },
      };
    }
  }

  // 2. Damaged hull modules -> Repair All!
  const damagedCount = ark.modules.filter((m) => m.hp < m.maxHp).length;
  if (damagedCount > 0 && stats.totalHp < stats.maxHp) {
    const missingHp = stats.maxHp - stats.totalHp;
    const repairCost = Math.max(10, Math.round(missingHp * 0.25 * (1 - fDef.bonuses.salvageDiscount)));
    if (res.alloy >= repairCost) {
      return {
        headline: `Repair ${damagedCount} Damaged Hull Module(s)`,
        summary: `${ark.name} is at ${stats.totalHp}/${stats.maxHp} HP (${damagedCount} damaged section(s), lowering output). Repairing all modules costs ${repairCost} Alloy out of your ${Math.floor(res.alloy)} Alloy stockpile.`,
        alternatives: [
          `Reinforce your ${weakestFacing.toUpperCase()} flank (${stats.facingArmor[weakestFacing]} ARM) with Ablative Bulkheads after repairs.`,
          `Keep Smart-Mine Silos topped off (${ark.minesCurrent}/${stats.mineCap} mines, ${ark.mineDoctrine.toUpperCase()} doctrine).`,
        ],
        category: 'ark',
        actionLabel: `REPAIR ALL (-${repairCost}A)`,
        actionPayload: { type: 'ark_repair', arkId: ark.id },
      };
    }
  }

  // 3. Switch to upgraded Smart-Mine doctrine immediately ONLY if a hostile fleet is within 2 jumps!
  const nearbyHostile = state.fleets.some(
    (f) => f.factionId !== playerId && !f.isCloaked && findShortestPath(state.systems, ark.systemId, f.systemId).length <= 2
  );
  const upgradedDoctrine: MineDoctrine | null =
    ark.mineDoctrine === 'hunter'
      ? fState.unlockedTechs.includes('bastion_t2_mimic')
        ? 'mimic'
        : fState.unlockedTechs.includes('bastion_t1_emp')
          ? 'emp'
          : fState.unlockedTechs.includes('bastion_t1_flak')
            ? 'flak'
            : null
      : null;

  if (upgradedDoctrine && nearbyHostile && stats.facingArmor[weakestFacing] >= 10) {
    return {
      headline: `Switch Smart Mines to ${upgradedDoctrine.toUpperCase()} Doctrine`,
      summary: `Hostile contacts detected near ${ark.name} (${ark.minesCurrent}/${stats.mineCap} mines on baseline HUNTER). Switching to ${upgradedDoctrine.toUpperCase()} ${upgradedDoctrine === 'emp' ? 'strips shields & stalls enemy raiders for 1 round' : upgradedDoctrine === 'flak' ? 'cuts long-range siege railgun damage by 35%' : 'ambushes flankers for heavy burst damage'}.`,
      alternatives: [
        `Weld an Ablative Bulkhead on ${weakestFacing.toUpperCase()} (${stats.facingArmor[weakestFacing]} ARM) to shore up hull defenses.`,
        `Queue warships in the Fleet Drydock (${ark.buildQueue.length} currently queued).`,
      ],
      category: 'ark',
      actionLabel: `SET ${upgradedDoctrine.toUpperCase()} MINES`,
      actionPayload: { type: 'ark_change_doctrine', arkId: ark.id, doctrine: upgradedDoctrine },
    };
  }

  // 4. Smart hull module expansion: pick the highest-impact affordable module with best (x, y) synergy!
  const modPriorities: Array<{ defId: string; condition: boolean; why: string }> = [
    {
      defId: 'genesis_core',
      condition: !stats.hasGenesisCore && canAffordMod('genesis_core'),
      why: 'Initiates the 10-turn Genesis Beacon victory countdown!',
    },
    {
      defId: 'armor_bulkhead',
      condition: stats.facingArmor[weakestFacing] < 10 && canAffordMod('armor_bulkhead'),
      why: `${weakestFacing.toUpperCase()} is critically exposed (${stats.facingArmor[weakestFacing]} ARM vs ${strongestFacing.toUpperCase()} ${stats.facingArmor[strongestFacing]} ARM).`,
    },
    {
      defId: 'research_core',
      condition: stats.dataIncome < 18 && canAffordMod('research_core'),
      why: `Lifts science output from +${stats.dataIncome} Data/turn to speed up branching tech unlocks.`,
    },
    {
      defId: 'sensor_spire',
      condition: stats.sensorRange < 3 && canAffordMod('sensor_spire'),
      why: `Raises Sensor Range to 3—expanding your Ark's Harvester Web from ${stats.harvesterRange} to ${stats.harvesterRange + 1} jumps!`,
    },
    {
      defId: 'power_conduit',
      condition: canAffordMod('power_conduit'),
      why: `Adds +4 Power and boosts neighboring Foundries, Labs, and Mine Silos by +25%.`,
    },
    {
      defId: 'alloy_foundry',
      condition: stats.alloyIncome < 32 && canAffordMod('alloy_foundry'),
      why: `Boosts Alloy refining above +${stats.alloyIncome}/turn to sustain ship & hull growth.`,
    },
    {
      defId: 'mine_factory',
      condition: stats.mineCap < 14 && canAffordMod('mine_factory'),
      why: `Expands autonomous smart-mine perimeter beyond ${stats.mineCap} mines.`,
    },
    {
      defId: 'armor_bulkhead',
      condition: canAffordMod('armor_bulkhead'),
      why: `Hardens your ${weakestFacing.toUpperCase()} facing (${stats.facingArmor[weakestFacing]} ARM) with 240 HP ablative plating.`,
    },
  ];

  for (const cand of modPriorities) {
    if (!cand.condition) continue;
    const def = ARK_MODULES[cand.defId];
    if (!def) continue;
    // Don't brownout power grid unless it's a reactor/conduit/armor
    if (def.power < 0 && stats.powerNet + def.power < 0) continue;
    const spot = findBestArkPlacement(ark, cand.defId, weakestFacing);
    if (!spot) continue;
    return {
      headline: `Weld ${def.name} at (${spot.x}, ${spot.y})`,
      summary: `${cand.why} Placing at (${spot.x}, ${spot.y}) ${spot.reason} (cost: ${def.costAlloy}A / ${def.costFlux}F, net power after: ${stats.powerNet + def.power >= 0 ? '+' : ''}${stats.powerNet + def.power}).`,
      alternatives: [
        upgradedDoctrine
          ? `Switch Smart Mines from HUNTER to ${upgradedDoctrine.toUpperCase()} doctrine on the left panel.`
          : ark.buildQueue.length === 0
            ? `Drydock is idle—queue a ${!hasSweeper ? 'Aegis Sweeper' : 'Bastion Frigate'} to strengthen your Strike Fleet.`
            : `Drydock actively building ${SHIP_CLASSES[ark.buildQueue[0].classId].name} (${ark.buildQueue[0].turnsLeft} turn(s) left).`,
        `Current Ark output: +${stats.alloyIncome} Alloy, +${stats.fluxIncome} Flux, +${stats.dataIncome} Data/turn; ${ark.minesCurrent}/${stats.mineCap} mines.`,
      ],
      category: 'ark',
      actionLabel: `WELD ${def.shortName}`,
      actionPayload: { type: 'ark_build_module', arkId: ark.id, defId: cand.defId, x: spot.x, y: spot.y },
    };
  }

  // 4b. Upgrade Mine Doctrine if not under immediate threat & hull expansion isn't queued
  if (upgradedDoctrine) {
    return {
      headline: `Switch Smart Mines to ${upgradedDoctrine.toUpperCase()} Doctrine`,
      summary: `${ark.name} holds ${ark.minesCurrent}/${stats.mineCap} mines on baseline HUNTER doctrine. Switching to ${upgradedDoctrine.toUpperCase()} ${upgradedDoctrine === 'emp' ? 'strips shields & stalls enemy raiders for 1 round' : upgradedDoctrine === 'flak' ? 'cuts long-range siege railgun damage by 35%' : 'ambushes flankers for heavy burst damage'}.`,
      alternatives: [
        `Weld an Ablative Bulkhead on ${weakestFacing.toUpperCase()} (${stats.facingArmor[weakestFacing]} ARM) to shore up hull defenses.`,
        `Queue warships in the Fleet Drydock (${ark.buildQueue.length} currently queued).`,
      ],
      category: 'ark',
      actionLabel: `SET ${upgradedDoctrine.toUpperCase()} MINES`,
      actionPayload: { type: 'ark_change_doctrine', arkId: ark.id, doctrine: upgradedDoctrine },
    };
  }

  // 5. Idle Drydock -> queue best ship class to counter frontier threats!
  if (ark.buildQueue.length === 0) {
    const desiredClasses: ShipClassId[] = [];
    if (!hasSweeper) desiredClasses.push('sweeper');
    if (fState.unlockedTechs.includes('fleet_t2_siege_hull') && !hasSiege) desiredClasses.push('siege');
    if (fState.unlockedTechs.includes('shadow_t1_cloak') && !myShips.some((s) => s.classId === 'ghost')) {
      desiredClasses.push('ghost');
    }
    desiredClasses.push('frigate', 'interceptor');

    for (const cls of desiredClasses) {
      const def = SHIP_CLASSES[cls];
      if (def.requiredTech && !fState.unlockedTechs.includes(def.requiredTech)) continue;
      const bpStats = computeBlueprintStats(fState.blueprints[cls]);
      if (res.alloy >= bpStats.costAlloy && res.flux >= bpStats.costFlux && res.crew >= bpStats.crewCost) {
        return {
          headline: `Queue ${def.name} in Drydock`,
          summary: `${ark.name}'s Fleet Drydock is idle and you hold ${Math.floor(res.alloy)} Alloy / ${Math.floor(res.flux)} Flux / ${Math.floor(res.crew)} Crew. Commissioning a ${def.name} (${def.role}) costs ${bpStats.costAlloy}A / ${bpStats.costFlux}F / ${bpStats.crewCost}C.`,
          alternatives: [
            `Open FLEETS in the top bar to customize weapons & ECM loadouts before building new hulls.`,
            `Switch back to STAR MAP (key 1) to maneuver your Strike Fleet across the frontier.`,
          ],
          category: 'ark',
          actionLabel: `BUILD ${def.name.split(' ')[0].toUpperCase()}`,
          actionPayload: { type: 'ark_queue_ship', arkId: ark.id, classId: cls },
        };
      }
    }
  }

  return {
    headline: `${ark.name} Hull Optimal — Return to Star Map`,
    summary: `Power (${stats.powerGen}/${stats.powerUse}), hull integrity (${stats.totalHp}/${stats.maxHp}), and Drydock queue (${ark.buildQueue.length}) are in good order. Harvest another turn (+${stats.alloyIncome}A / +${stats.fluxIncome}F) before the next expansion.`,
    alternatives: [
      `Weakest armor flank is ${weakestFacing.toUpperCase()} (${stats.facingArmor[weakestFacing]} ARM)—plan bulkheads there next.`,
      `Keep Harvester Radius (${stats.harvesterRange} jumps) anchored near rich Asteroid Belts or Relics.`,
    ],
    category: 'economy',
  };
}

// ============ STAR MAP STRATEGIC ADVISOR ============

function getGalaxySuggestion(state: GameState): AiSuggestion {
  const playerId = state.settings.playerFaction;
  const fState = state.factions[playerId];
  const myArks = state.arks.filter((a) => a.factionId === playerId);
  const myFleets = state.fleets.filter((f) => f.factionId === playerId);
  const primaryArk = myArks.find((a) => a.id === state.selectedArkId) ?? myArks[0] ?? null;

  let alloyIncome = 0;
  let fluxIncome = 0;
  let dataIncome = 0;
  for (const a of myArks) {
    const st = computeArkStats(a, fState);
    alloyIncome += st.alloyIncome;
    fluxIncome += st.fluxIncome;
    dataIncome += st.dataIncome;
  }

  const enemyArks = state.arks.filter((a) => a.factionId !== playerId);
  const enemyFleets = state.fleets.filter((f) => f.factionId !== playerId && !f.isCloaked);

  // 1. Unchosen Active Tech!
  if (!fState.activeTechId) {
    const availableTechs = TECH_NODES.filter((t) => {
      if (fState.unlockedTechs.includes(t.id) || fState.skippedTechs.includes(t.id)) return false;
      if (t.tier === 1) return true;
      return TECH_NODES.some((p) => p.branch === t.branch && p.tier === t.tier - 1 && fState.unlockedTechs.includes(p.id));
    });
    if (availableTechs.length > 0) {
      const pick =
        availableTechs.find((t) => t.id === 'hull_t1_foundry') ??
        availableTechs.find((t) => t.id === 'fleet_t1_kinetic') ??
        availableTechs[0];
      return {
        headline: `Select Active Research (${pick.name})`,
        summary: `Your Archive Labs generate +${dataIncome} Data/turn, but no research project is active! Recommend ${pick.name} (${pick.costData} Data) for ${pick.unlocksText}.`,
        alternatives: [
          availableTechs[1]
            ? `Alternative branch: ${availableTechs[1].name} (${availableTechs[1].unlocksText}).`
            : `Skipped branch techs can be reclaimed via Precursor salvage, Stealth Siphoning, or Comms.`,
          `Nomad Council vote arrives in ${state.councilTurnsUntilVote} turns—keep diplomatic channels warm.`,
        ],
        category: 'tech',
        actionLabel: 'OPEN TECH TREE',
        actionPayload: { type: 'galaxy_open_tech' },
      };
    }
  }

  // 2. Pending Hyperspace Comms Hail!
  if (state.pendingCommsFactionId) {
    const caller = FACTIONS[state.pendingCommsFactionId];
    const rel = fState.relations[state.pendingCommsFactionId];
    return {
      headline: `Answer Hyperspace Hail from ${caller.name}`,
      summary: `${caller.leaderName} is hailing on Hyperspace Comms (Treaty: ${rel?.treaty.toUpperCase() ?? 'NEUTRAL'}, Trust: ${rel?.trust ?? 0}). Respond to manage treaties or swap exclusive tech blueprints.`,
      alternatives: [
        `Galactic Compact victory requires 2/3 Nomad Council votes (next vote in ${state.councilTurnsUntilVote} turns).`,
        `Check if ${caller.name} holds any blueprints from branches you skipped.`,
      ],
      category: 'diplomacy',
      actionLabel: 'OPEN COMMS',
      actionPayload: { type: 'galaxy_open_comms', factionId: state.pendingCommsFactionId },
    };
  }

  // 3. Cloaked Ghost Runner active stealth operation!
  const cloakedGhosts = myFleets.filter((f) => f.isCloaked && f.ships.every((s) => s.classId === 'ghost'));
  for (const ghost of cloakedGhosts) {
    const enemyArkHere = enemyArks.find((a) => a.systemId === ghost.systemId);
    if (enemyArkHere) {
      const mission: StealthMissionType =
        enemyArkHere.mineJammedTurns <= 0 && myFleets.some((f) => !f.isCloaked && f.ships.length >= 3)
          ? 'jam_mines'
          : !fState.revealedArkIds.includes(enemyArkHere.id)
            ? 'shadow'
            : 'siphon';
      const missionTitle =
        mission === 'jam_mines'
          ? `Jam Smart Mines on ${enemyArkHere.name}`
          : mission === 'shadow'
            ? `Scan ${enemyArkHere.name}'s Hull Blueprint`
            : `Siphon Tech from ${enemyArkHere.name}`;
      return {
        headline: missionTitle,
        summary: `Cloaked ${ghost.name} is positioned directly inside ${enemyArkHere.name}'s system (${enemyArkHere.minesCurrent} active mines). Running ${mission.replace('_', ' ').toUpperCase()} gives you a major covert edge.`,
        alternatives: [
          `Alternatively run TAP HARVESTER to siphon Alloy & Flux from rival rigs.`,
          `Avoid lingering if the rival deploys a Sensor Relay or Aegis Sweeper in this sector.`,
        ],
        category: 'strategy',
        actionLabel: `RUN ${mission.replace('_', ' ').toUpperCase()}`,
        actionPayload: { type: 'galaxy_stealth_op', fleetId: ghost.id, mission },
      };
    }
    if (ghost.path.length === 0 && enemyArks.length > 0) {
      const nearestEnemyArk = [...enemyArks].sort(
        (a, b) =>
          findShortestPath(state.systems, ghost.systemId, a.systemId).length -
          findShortestPath(state.systems, ghost.systemId, b.systemId).length
      )[0];
      const targetSys = state.systems.find((s) => s.id === nearestEnemyArk.systemId)!;
      const jumps = findShortestPath(state.systems, ghost.systemId, targetSys.id).length;
      if (jumps > 0) {
        return {
          headline: `Infiltrate ${targetSys.name} with ${ghost.name}`,
          summary: `${ghost.name} is idle and cloaked. Send it ${jumps} jump(s) to ${targetSys.name} to shadow ${nearestEnemyArk.name}, siphon skipped blueprints, or jam its ${nearestEnemyArk.minesCurrent} smart mines.`,
          alternatives: [
            `Deploy a Sensor Relay (30A/20F) on your home star to counter rival Ghost Runners.`,
            `Coordinate your Strike Fleet arrival right after jamming enemy smart mines.`,
          ],
          category: 'strategy',
          actionLabel: 'PLOT INFILTRATION',
          actionPayload: { type: 'galaxy_move_fleet', fleetId: ghost.id, systemId: targetSys.id },
        };
      }
    }
  }

  // 4. Idle Strike Fleet -> best strategic destination (Precursor Wreck / Winnable Intercept / Rich Frontier Vein)
  const idleStrikeFleets = myFleets.filter((f) => !f.isCloaked && f.path.length === 0 && f.ships.length > 0);
  if (idleStrikeFleets.length > 0) {
    const fleet = idleStrikeFleets.find((f) => f.id === state.selectedFleetId) ?? idleStrikeFleets[0];
    let bestTarget: { sysId: string; score: number; reason: string; jumps: number } | null = null;

    for (const s of state.systems) {
      if (s.id === fleet.systemId) continue;
      const path = findShortestPath(state.systems, fleet.systemId, s.id);
      if (path.length === 0) continue;
      const jumps = path.length;

      const enemyArkHere = enemyArks.find((a) => a.systemId === s.id);
      const enemyFltHere = enemyFleets.find((ef) => ef.systemId === s.id);

      let score = 0;
      let reason = '';

      if (s.salvageTechId && s.harvesterOwner !== playerId && !enemyArkHere) {
        score = 135 - jumps * 18;
        reason = `Unclaimed ${s.feature.replace('_', ' ')} with ${s.alloyReserve} Alloy & a hidden Precursor blueprint`;
      } else if (enemyFltHere && !enemyArkHere && fleet.ships.length >= enemyFltHere.ships.length) {
        score = 128 - jumps * 16;
        reason = `Winnable intercept against ${FACTIONS[enemyFltHere.factionId].name}'s ${enemyFltHere.ships.length}-ship patrol (${fleet.ships.length} vs ${enemyFltHere.ships.length})`;
      } else if (enemyArkHere && fleet.ships.length >= 4 && fleet.ships.some((sh) => sh.classId === 'sweeper')) {
        score = 115 - jumps * 15;
        reason = `Combined-arms Ark Siege target (${enemyArkHere.name}, ${enemyArkHere.minesCurrent} mines)`;
      } else if (!s.harvesterOwner && s.alloyReserve >= 130 && !enemyArkHere) {
        score = 88 - jumps * 16 + Math.min(25, s.alloyReserve / 12);
        reason = `Unclaimed rich sector (${s.alloyReserve} Alloy / ${s.fluxReserve} Flux) to scout and secure`;
      } else if (s.harvesterOwner && s.harvesterOwner !== playerId && !enemyArkHere) {
        score = 92 - jumps * 15;
        reason = `Rival ${FACTIONS[s.harvesterOwner].name} Harvester tether ripe for raiding`;
      }

      if (score > 15 && (!bestTarget || score > bestTarget.score)) {
        bestTarget = { sysId: s.id, score, reason, jumps };
      }
    }

    if (bestTarget) {
      const targetSys = state.systems.find((s) => s.id === bestTarget!.sysId)!;
      const hasGhostToSplit = fleet.ships.some((s) => s.classId === 'ghost') && fleet.ships.length > 1;
      return {
        headline: `Send ${fleet.name} to ${targetSys.name}`,
        summary: `${bestTarget.reason} (${bestTarget.jumps} jump${bestTarget.jumps > 1 ? 's' : ''} away). Dispatching your ${fleet.ships.length}-ship flotilla secures frontier momentum.`,
        alternatives: [
          hasGhostToSplit
            ? `Detach the cloaked Ghost Runner from ${fleet.name} to scout rival World-Arks unseen.`
            : `Visit 3D ARK BAY (key 2) to weld hull modules with your ${Math.floor(fState.resources.alloy)} Alloy stockpile.`,
          `Active income: +${alloyIncome} Alloy, +${fluxIncome} Flux, +${dataIncome} Data/turn across ${myArks.length} Ark(s).`,
        ],
        category: 'strategy',
        actionLabel: 'PLOT FLEET ROUTE',
        actionPayload: { type: 'galaxy_move_fleet', fleetId: fleet.id, systemId: targetSys.id },
      };
    }
  }

  // 5. Detach Ghost Runner from Strike Fleet if carried & rival Arks exist
  const fleetWithGhost = myFleets.find((f) => !f.isCloaked && f.ships.length > 1 && f.ships.some((s) => s.classId === 'ghost'));
  if (fleetWithGhost && enemyArks.length > 0) {
    return {
      headline: `Detach Cloaked Ghost Runner from ${fleetWithGhost.name}`,
      summary: `Splitting your Ghost Runner into an independent stealth cell lets it slip past rival fleets to scan ${enemyArks[0].name}'s hull grid, siphon skipped tech, or jam its smart mines.`,
      alternatives: [
        `Open ARK BAY to reinforce your directional armor or queue new warships.`,
        `Check COMMS to propose Non-Aggression or Transit treaties before committing to war.`,
      ],
      category: 'strategy',
      actionLabel: 'DETACH GHOST CELL',
      actionPayload: { type: 'galaxy_split_ghost', fleetId: fleetWithGhost.id },
    };
  }

  // 6. Relocate World-Ark if local veins are depleted!
  if (primaryArk && !primaryArk.targetSystemId) {
    const curSys = state.systems.find((s) => s.id === primaryArk.systemId);
    if (curSys && curSys.alloyReserve < 65) {
      const richNeighbor = curSys.links
        .map((id) => state.systems.find((s) => s.id === id)!)
        .filter((s) => s && !enemyArks.some((a) => a.systemId === s.id))
        .sort((a, b) => b.alloyReserve + (b.salvageTechId ? 150 : 0) - (a.alloyReserve + (a.salvageTechId ? 150 : 0)))[0];
      if (richNeighbor && richNeighbor.alloyReserve >= 110) {
        const st = computeArkStats(primaryArk, fState);
        return {
          headline: `Creep ${primaryArk.name} to ${richNeighbor.name}`,
          summary: `${curSys.name}'s veins are nearly spent (${curSys.alloyReserve}/${curSys.maxAlloyReserve} Alloy). Relocating to ${richNeighbor.name} (${richNeighbor.alloyReserve} Alloy) at ${Math.round(st.strategicSpeed * 100)}% lane/turn restores Harvester flow.`,
          alternatives: [
            `Escort ${primaryArk.name} with a Strike Fleet while un-anchored along the Jump Lane.`,
            `Weld a Grav-Thruster Bank in Ark Bay to accelerate Jump Lane crawls.`,
          ],
          category: 'economy',
          actionLabel: 'MOVE WORLD-ARK',
          actionPayload: { type: 'galaxy_move_ark', arkId: primaryArk.id, systemId: richNeighbor.id },
        };
      }
    }
  }

  // 7. Surplus resources -> expand Ark!
  if (primaryArk && fState.resources.alloy >= 95 && fState.resources.flux >= 45 && primaryArk.buildQueue.length === 0) {
    return {
      headline: `Expand ${primaryArk.name} in 3D Ark Bay`,
      summary: `You have ${Math.floor(fState.resources.alloy)} Alloy & ${Math.floor(fState.resources.flux)} Flux idle with an empty Drydock. Weld new hull modules or queue warships to convert reserves into power.`,
      alternatives: [
        `End Turn ${state.turn} if you are saving for a Tier 3 Mega-Forge or Daughter Ark.`,
        `Check Hyperspace Comms—Nomad Council convenes in ${state.councilTurnsUntilVote} turns.`,
      ],
      category: 'economy',
      actionLabel: 'OPEN ARK BAY',
      actionPayload: { type: 'galaxy_open_ark_bay' },
    };
  }

  // 8. All orders set -> End Turn!
  const activeTechName = fState.activeTechId ? TECH_MAP[fState.activeTechId]?.name : 'None';
  return {
    headline: `End Turn ${state.turn} & Advance Frontier`,
    summary: `All fleets are assigned and research (${activeTechName}) is underway. Advancing harvests +${alloyIncome} Alloy, +${fluxIncome} Flux, and +${dataIncome} Data across your Harvester Web.`,
    alternatives: [
      `Inspect your World-Ark in 3D ARK BAY to check directional armor facings and power surplus.`,
      `Victory paths: Supremacy (${enemyArks.length} rival Arks left), Genesis Beacon, or Galactic Compact (${state.councilTurnsUntilVote}t to vote).`,
    ],
    category: 'strategy',
    actionLabel: 'END TURN',
    actionPayload: { type: 'galaxy_end_turn' },
  };
}

export function getAiSuggestion(state: GameState, viewMode: 'galaxy' | 'ark' | 'combat'): AiSuggestion {
  if (viewMode === 'combat' && state.activeCombat) {
    return getCombatSuggestion(state, state.activeCombat);
  }
  if (viewMode === 'ark') {
    return getArkSuggestion(state);
  }
  return getGalaxySuggestion(state);
}
