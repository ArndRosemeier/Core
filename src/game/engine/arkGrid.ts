import { FACTIONS } from '../data/factions.ts';
import { ARK_MODULES } from '../data/modules.ts';
import { TECH_MAP } from '../data/techTree.ts';
import type { Ark, ArkFacing, ArkStats, FactionId, FactionState, PlacedModule } from '../types.ts';

let uidCounter = 1;
export function nextUid(prefix: string): string {
  uidCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${uidCounter.toString(36)}`;
}

export function getModuleAt(ark: Ark, x: number, y: number): PlacedModule | undefined {
  return ark.modules.find((m) => m.x === x && m.y === y);
}

export function getNeighbors(ark: Ark, x: number, y: number): PlacedModule[] {
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  const out: PlacedModule[] = [];
  for (const [dx, dy] of dirs) {
    const found = getModuleAt(ark, x + dx, y + dy);
    if (found) out.push(found);
  }
  return out;
}

export function isOuterHullCell(ark: Ark, x: number, y: number): boolean {
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  for (const [dx, dy] of dirs) {
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= ark.gridSize || ny >= ark.gridSize) return true;
    if (!getModuleAt(ark, nx, ny)) return true;
  }
  return false;
}

export function getModuleFacing(ark: Ark, x: number, y: number): ArkFacing {
  const center = (ark.gridSize - 1) / 2;
  const dx = x - center;
  const dy = y - center; // y=0 is bow (north), y=max is stern (south)
  if (Math.abs(dy) >= Math.abs(dx)) {
    return dy <= 0 ? 'bow' : 'stern';
  }
  return dx < 0 ? 'port' : 'starboard';
}

export function canPlaceModuleAt(ark: Ark, x: number, y: number, defId: string): { ok: boolean; reason?: string } {
  if (x < 0 || y < 0 || x >= ark.gridSize || y >= ark.gridSize) {
    return { ok: false, reason: 'Out of hull frame bounds.' };
  }
  if (getModuleAt(ark, x, y)) {
    return { ok: false, reason: 'Cell is already occupied.' };
  }
  const def = ARK_MODULES[defId];
  if (!def) return { ok: false, reason: 'Unknown module.' };
  if (def.unique && ark.modules.some((m) => m.defId === defId)) {
    return { ok: false, reason: `${def.name} is unique per Ark.` };
  }
  const neighbors = getNeighbors(ark, x, y);
  if (ark.modules.length > 0 && neighbors.length === 0) {
    return { ok: false, reason: 'Must attach orthogonally to an existing Ark hull module.' };
  }
  return { ok: true };
}

export function computeArkStats(ark: Ark, factionState?: FactionState): ArkStats {
  const factionDef = FACTIONS[ark.factionId];
  const unlocked = new Set(factionState?.unlockedTechs ?? factionDef.bonuses.startingTechs);

  let techMineCapBonus = 0;
  let techHarvesterBonus = 0;
  let techSpeedBonus = 0;
  for (const tid of unlocked) {
    const t = TECH_MAP[tid];
    if (!t) continue;
    techMineCapBonus += t.effects.mineCapBonus ?? 0;
    techHarvesterBonus += t.effects.harvesterRangeBonus ?? 0;
    techSpeedBonus += t.effects.arkSpeedBonus ?? 0;
  }

  let powerGen = 0;
  let powerUse = 0;
  let totalMass = 0;
  let totalThrust = 0;
  let crewCap = 0;
  let crewReq = 0;
  let alloyIncome = 0;
  let fluxIncome = 0;
  let dataIncome = 0;
  let crewGrowth = 0;
  let mineCap = techMineCapBonus;
  let mineRegen = 0;
  let hangarCap = 0;
  let shipBuildRate = 0;
  let sensorRange = 0;
  let offensePower = 0;
  let totalHp = 0;
  let maxHp = 0;
  let hasGenesisCore = false;

  const facingArmor: Record<ArkFacing, number> = { bow: 0, port: 0, starboard: 0, stern: 0 };
  const facingHp: Record<ArkFacing, { current: number; max: number }> = {
    bow: { current: 0, max: 0 },
    port: { current: 0, max: 0 },
    starboard: { current: 0, max: 0 },
    stern: { current: 0, max: 0 },
  };
  const adjacencyBonuses: Record<string, { mult: number; reasons: string[] }> = {};

  for (const mod of ark.modules) {
    const def = ARK_MODULES[mod.defId];
    if (!def) continue;
    const hpRatio = mod.maxHp > 0 ? Math.max(0.25, mod.hp / mod.maxHp) : 1;
    const neighbors = getNeighbors(ark, mod.x, mod.y);
    const neighborIds = neighbors.map((n) => n.defId);

    let mult = 1.0;
    const reasons: string[] = [];

    if (def.id === 'alloy_foundry' || def.id === 'heavy_foundry') {
      const reactors = neighborIds.filter((id) => id === 'fusion_reactor' || id === 'power_conduit').length;
      if (reactors > 0) {
        mult += reactors * 0.35;
        reasons.push(`+${reactors * 35}% Power Adjacency`);
      }
    }
    if (def.id === 'habitat_ring') {
      if (neighborIds.includes('hydroponics_dome')) {
        mult += 0.35;
        reasons.push('+35% Hydroponics');
      }
      if (neighborIds.includes('ark_core')) {
        mult += 0.2;
        reasons.push('+20% Command Core');
      }
    }
    if (def.id === 'hydroponics_dome' && isOuterHullCell(ark, mod.x, mod.y)) {
      mult += 0.3;
      reasons.push('+30% Outer Solar Exposure');
    }
    if (def.id === 'research_core') {
      if (neighborIds.includes('ark_core') || neighborIds.includes('habitat_ring')) {
        mult += 0.3;
        reasons.push('+30% Core/Habitat');
      }
      if (neighborIds.includes('power_conduit')) {
        mult += 0.25;
        reasons.push('+25% Flux Conduit');
      }
    }
    if (def.id === 'mine_factory') {
      const boost = neighborIds.filter((id) => id === 'alloy_foundry' || id === 'heavy_foundry' || id === 'power_conduit').length;
      if (boost > 0) {
        mineCap += boost * 2;
        reasons.push(`+${boost * 2} Mine Cap`);
      }
    }
    if (def.id === 'thruster_bank') {
      const boost = neighborIds.filter((id) => id === 'fusion_reactor' || id === 'power_conduit').length;
      if (boost > 0) {
        mult += boost * 0.35;
        reasons.push(`+${boost * 35}% Reactor Feed`);
      }
    }
    if (def.id === 'shipyard_hangar') {
      if (neighborIds.includes('alloy_foundry') || neighborIds.includes('heavy_foundry')) {
        mult += 0.35;
        reasons.push('+35% Foundry Feed');
      }
    }
    if (def.id === 'shield_bastion') {
      if (neighborIds.includes('fusion_reactor') || neighborIds.includes('power_conduit')) {
        mult += 0.3;
        reasons.push('+30% Reactor Boost');
      }
    }
    if (def.id === 'armor_bulkhead') {
      const adjArmor = neighborIds.filter((id) => id === 'armor_bulkhead').length;
      if (adjArmor > 0) {
        mult += adjArmor * 0.2;
        reasons.push(`+${adjArmor * 20}% Linked Wall`);
      }
    }
    if (def.id === 'sensor_spire' && neighborIds.includes('research_core')) {
      mult += 0.25;
      reasons.push('+25% Archive Link');
    }

    adjacencyBonuses[mod.uid] = { mult, reasons };

    if (def.power >= 0) powerGen += Math.round(def.power * (def.id === 'fusion_reactor' && neighborIds.includes('ark_core') ? 1.2 : 1));
    else powerUse += Math.abs(def.power);

    totalMass += def.mass;
    totalThrust += def.thrust * mult * hpRatio;
    crewCap += def.crewCap;
    crewReq += def.crewReq;
    alloyIncome += def.alloyPerTurn * mult * hpRatio;
    fluxIncome += def.fluxPerTurn * mult * hpRatio;
    dataIncome += def.dataPerTurn * mult * hpRatio;
    crewGrowth += def.crewPerTurn * mult * hpRatio;
    mineCap += def.mineCap;
    mineRegen += def.mineRegen;
    hangarCap += def.hangarCap;
    shipBuildRate += def.shipBuildSpeed * mult;
    sensorRange += def.sensorRange;
    offensePower += def.weaponPower * hpRatio;

    totalHp += mod.hp;
    maxHp += mod.maxHp;
    if (def.isVictoryCore) hasGenesisCore = true;

    const facing = getModuleFacing(ark, mod.x, mod.y);
    const effectiveArmor = def.armor * mult * factionDef.bonuses.arkArmorMult;
    facingArmor[facing] += Math.round(effectiveArmor * 0.45);
    facingHp[facing].current += mod.hp;
    facingHp[facing].max += mod.maxHp;
  }

  const powerNet = powerGen - powerUse;
  const powerEfficiency = powerNet >= 0 ? 1.0 : Math.max(0.45, powerGen / Math.max(1, powerUse));

  // Arks are intentionally SLOW fortresses: strategicSpeed is lane progress per turn (0.35 to 1.0)
  const thrustRatio = totalThrust / Math.max(20, totalMass);
  const strategicSpeed = Math.min(1.0, Math.max(0.34, 0.32 + thrustRatio * 0.32 + factionDef.bonuses.arkSpeedBonus + techSpeedBonus));

  return {
    powerGen,
    powerUse,
    powerNet,
    powerEfficiency,
    totalMass,
    totalThrust: Math.round(totalThrust),
    strategicSpeed: Number(strategicSpeed.toFixed(2)),
    crewCap,
    crewReq,
    alloyIncome: Math.round(alloyIncome * powerEfficiency * factionDef.bonuses.alloyYieldMult),
    fluxIncome: Math.round(fluxIncome * powerEfficiency * factionDef.bonuses.fluxYieldMult),
    dataIncome: Math.round(dataIncome * powerEfficiency * factionDef.bonuses.dataYieldMult),
    crewGrowth: Number((crewGrowth * powerEfficiency * factionDef.bonuses.crewGrowthMult).toFixed(1)),
    mineCap: Math.round(mineCap * factionDef.bonuses.mineCapMult),
    mineRegen: Math.max(1, Math.round(mineRegen)),
    hangarCap,
    shipBuildRate: Math.max(1, Math.round(shipBuildRate)),
    sensorRange: Math.max(2, sensorRange),
    harvesterRange: 1 + techHarvesterBonus + (sensorRange >= 3 ? 1 : 0),
    offensePower: Math.round(offensePower),
    facingArmor,
    facingHp,
    totalHp: Math.round(totalHp),
    maxHp: Math.round(maxHp),
    hasGenesisCore,
    adjacencyBonuses,
  };
}

export function createModuleInstance(defId: string, x: number, y: number): PlacedModule {
  const def = ARK_MODULES[defId];
  return {
    uid: nextUid('mod'),
    defId,
    x,
    y,
    hp: def.hp,
    maxHp: def.hp,
    damaged: false,
  };
}

export function createStartingArk(factionId: FactionId, systemId: string, name: string): Ark {
  const gridSize = 7;
  const c = 3;
  const layout: Array<[string, number, number]> = [
    ['ark_core', c, c],
    ['fusion_reactor', c, c + 1],
    ['alloy_foundry', c - 1, c],
    ['habitat_ring', c + 1, c],
    ['research_core', c + 1, c - 1],
    ['shipyard_hangar', c - 1, c + 1],
    ['mine_factory', c, c - 1],
    ['armor_bulkhead', c - 1, c - 1],
    ['armor_bulkhead', c, c - 2],
    ['armor_bulkhead', c + 1, c - 2],
    ['thruster_bank', c, c + 2],
    ['hydroponics_dome', c + 2, c],
  ];

  if (factionId === 'crucible') {
    layout.push(['armor_bulkhead', c - 2, c], ['armor_bulkhead', c - 2, c - 1]);
  } else if (factionId === 'lattice') {
    layout.push(['mine_factory', c - 1, c - 2], ['sensor_spire', c + 1, c + 1]);
  } else if (factionId === 'helios') {
    layout.push(['thruster_bank', c - 1, c + 2], ['point_defense_turret', c, c - 3]);
  } else if (factionId === 'leviathan') {
    layout.push(['hydroponics_dome', c + 2, c - 1], ['habitat_ring', c + 1, c + 1]);
  } else if (factionId === 'vesper') {
    layout.push(['sensor_spire', c - 2, c], ['point_defense_turret', c + 1, c + 1]);
  }

  const modules = layout
    .filter(([, x, y]) => x >= 0 && y >= 0 && x < gridSize && y < gridSize)
    .map(([defId, x, y]) => createModuleInstance(defId, x, y));

  const ark: Ark = {
    id: nextUid('ark'),
    name,
    factionId,
    systemId,
    targetSystemId: null,
    moveProgress: 0,
    moveCostTurns: 2,
    anchored: true,
    gridSize,
    modules,
    minesCurrent: 8,
    mineDoctrine: factionId === 'lattice' ? 'emp' : 'hunter',
    mineJammedTurns: 0,
    buildQueue: [],
    genesisTurnsActive: 0,
  };

  const stats = computeArkStats(ark);
  ark.minesCurrent = stats.mineCap;
  return ark;
}

export function applyDirectionalDamageToArk(ark: Ark, facing: ArkFacing, rawDamage: number): {
  damageDealt: number;
  destroyedModules: PlacedModule[];
  hitModuleName: string;
} {
  // Prioritize outer-perimeter modules on that facing, never completely deleting ark_core unless everything else is gone
  const facingMods = ark.modules.filter((m) => getModuleFacing(ark, m.x, m.y) === facing && !ARK_MODULES[m.defId]?.isCore);
  const candidates = facingMods.length > 0 ? facingMods : ark.modules.filter((m) => !ARK_MODULES[m.defId]?.isCore);
  const outer = candidates.filter((m) => isOuterHullCell(ark, m.x, m.y));
  const pool = outer.length > 0 ? outer : candidates.length > 0 ? candidates : ark.modules;

  // Prefer armor_bulkhead on that facing first
  pool.sort((a, b) => {
    const aArm = a.defId === 'armor_bulkhead' ? 0 : 1;
    const bArm = b.defId === 'armor_bulkhead' ? 0 : 1;
    return aArm - bArm;
  });

  const target = pool[0];
  if (!target) {
    return { damageDealt: 0, destroyedModules: [], hitModuleName: 'Hull' };
  }

  const def = ARK_MODULES[target.defId];
  const mitigated = Math.max(4, Math.round(rawDamage - (def?.armor ?? 4) * 0.45));
  target.hp = Math.max(0, target.hp - mitigated);
  target.damaged = target.hp < target.maxHp;

  const destroyedModules: PlacedModule[] = [];
  if (target.hp <= 0 && !def?.isCore) {
    destroyedModules.push(target);
    ark.modules = ark.modules.filter((m) => m.uid !== target.uid);
  }
  return {
    damageDealt: mitigated,
    destroyedModules,
    hitModuleName: def?.name ?? 'Hull Section',
  };
}
