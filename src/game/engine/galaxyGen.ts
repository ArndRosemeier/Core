import { FACTIONS, FACTION_LIST } from '../data/factions.ts';
import { createDefaultBlueprints, SHIP_CLASSES } from '../data/ships.ts';
import { TECH_NODES } from '../data/techTree.ts';
import type {
  Ark,
  CampaignSettings,
  DiplomacyRelation,
  FactionId,
  FactionState,
  Fleet,
  GameState,
  ShipClassId,
  ShipInstance,
  StarSystem,
  SystemFeatureType,
} from '../types.ts';
import { createStartingArk, nextUid } from './arkGrid.ts';

class SeededRng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0 || 1234567;
  }
  next(): number {
    this.s = (1664525 * this.s + 1013904223) >>> 0;
    return this.s / 4294967296;
  }
  range(min: number, max: number): number {
    return min + this.next() * (max - min);
  }
  int(min: number, max: number): number {
    return Math.floor(this.range(min, max + 1));
  }
  pick<T>(arr: readonly T[]): T {
    return arr[Math.floor(this.next() * arr.length)];
  }
}

const STAR_NAMES = [
  'Kaelen Reach', 'Vespera', 'Oakhaven Drift', 'Sable Crown', 'Pyre Gate', 'Aethel Prime',
  'Cinder Belt', 'Tethys Crossing', 'Helios Well', 'Marrow Deep', 'Nyx Hollow', 'Shattered Arc',
  'Gilded Wake', 'Ferrum Vein', 'Solstice Spire', 'Drifter Shoal', 'Icarus Halo', 'Talon Rift',
  'Brimstone Eddy', 'Chrysalis', 'Valkyr Pass', 'Ashen Forge', 'Orpheus Loom', 'Cradle IX',
  'Hyperion Anchor', 'Obsidian Shelf', 'Thorn Nebula', 'Sunken Relay', 'Vega Shard', 'Dorn Bastion',
  'Lumen Threshold', 'Kestrel Rim', 'Erebus Vault', 'Boreal Verge', 'Scythe Junction', 'Aurelia Drift',
  'Gorgon Ring', 'Halcyon Wreck', 'Trench Alpha', 'Zephryx', 'Crucible Spur', 'Aegis Crossing',
  'Mycelia Reach', 'Cairn Seven', 'Null Meridian', 'Ochre Well', 'Specter Point', 'Bastion Rest',
  'Sovereign Shard', 'Mire Basin', 'Khoros Gate', 'Riftward', 'Arcturus Echo', 'Calypso Wake',
  'Stygian Belt', 'Veridian Core', 'Tarnished Halo', 'Iron Cradle', 'Valence', 'Noctis Field',
  'Hearthstone', 'Palisade', 'Vortex Spire', 'Covenant Rim',
];

const ARK_NAMES: Record<FactionId, string[]> = {
  crucible: ['ARK ANVIL-VII', 'ARK IRONCLAD', 'ARK SLAGHEART'],
  leviathan: ['ARK CANOPY PRIME', 'ARK MYCELIA', 'ARK VERDANT SPINE'],
  lattice: ['ARK ARBITER-01', 'ARK SYMMETRY', 'ARK AXIOM'],
  helios: ['ARK SOL INVICTUS', 'ARK CORONA', 'ARK GOLDEN DRIFT'],
  vesper: ['ARK SILENT WAKE', 'ARK UMBRAL', 'ARK ZERO-SIG'],
};

const STAR_COLORS = ['#f5c663', '#f29b4b', '#8bd8ef', '#e8dfcc', '#e57b5b', '#a8e6cf'];

export function createShipInstance(factionId: FactionId, classId: ShipClassId, factionState: FactionState): ShipInstance {
  const def = SHIP_CLASSES[classId];
  const bp = factionState.blueprints[classId];
  return {
    id: nextUid('ship'),
    classId,
    name: `${def.name.split(' ')[0]}-${Math.floor(10 + Math.random() * 89)}`,
    factionId,
    hp: def.maxHp,
    maxHp: def.maxHp,
    shields: def.shields,
    maxShields: def.shields,
    xp: 0,
    weaponSlotId: bp.weaponSlotId,
    utilitySlotId: bp.utilitySlotId,
    defenseSlotId: bp.defenseSlotId,
  };
}

export function generateCampaign(settings: CampaignSettings, seed = Date.now() & 0xfffffff): GameState {
  const rng = new SeededRng(seed);
  const systemCount = settings.galaxySize === 'small' ? 24 : settings.galaxySize === 'medium' ? 40 : 58;
  const radius = settings.galaxySize === 'small' ? 26 : settings.galaxySize === 'medium' ? 35 : 44;
  const richnessMult = settings.richness === 'scarce' ? 0.72 : settings.richness === 'abundant' ? 1.38 : 1.0;

  // 1. Place stars using golden-spiral + jitter with minimum spacing
  const systems: StarSystem[] = [];
  const shuffledNames = [...STAR_NAMES].sort(() => rng.next() - 0.5);
  const features: SystemFeatureType[] = [
    'asteroid_belt',
    'asteroid_belt',
    'gas_giant',
    'gas_giant',
    'ancient_wreck',
    'nebula_storm',
    'cradle_relic',
    'barren_drift',
  ];

  const minSpacing = radius * 0.23;
  let attempts = 0;
  while (systems.length < systemCount && attempts < 2400) {
    attempts += 1;
    const idx = systems.length;
    let x: number;
    let z: number;
    if (idx === 0) {
      x = 0;
      z = 0;
    } else {
      const ang = rng.range(0, Math.PI * 2);
      const dist = Math.sqrt(rng.next()) * radius;
      x = Math.cos(ang) * dist;
      z = Math.sin(ang) * dist;
    }
    if (systems.some((s) => Math.hypot(s.x - x, s.z - z) < minSpacing)) continue;

    const feature: SystemFeatureType = idx === 0 ? 'cradle_relic' : rng.pick(features);
    let alloyMax = Math.round(rng.range(90, 200) * richnessMult);
    let fluxMax = Math.round(rng.range(70, 170) * richnessMult);
    let dataBonus = 1;
    let salvageTechId: string | null = null;

    if (feature === 'asteroid_belt') alloyMax = Math.round(alloyMax * 1.9);
    if (feature === 'gas_giant') fluxMax = Math.round(fluxMax * 1.9);
    if (feature === 'ancient_wreck') {
      alloyMax = Math.round(alloyMax * 1.25);
      dataBonus = 5;
      salvageTechId = rng.pick(TECH_NODES.filter((t) => t.tier <= 2)).id;
    }
    if (feature === 'cradle_relic') {
      alloyMax = Math.round(alloyMax * 1.5);
      fluxMax = Math.round(fluxMax * 1.5);
      dataBonus = 8;
      salvageTechId = rng.pick(TECH_NODES.filter((t) => t.tier <= 3)).id;
    }
    if (feature === 'nebula_storm') {
      fluxMax = Math.round(fluxMax * 1.4);
      dataBonus = 3;
    }

    systems.push({
      id: `sys_${idx}`,
      name: shuffledNames[idx % shuffledNames.length],
      x: Number(x.toFixed(2)),
      y: Number(rng.range(-2.4, 2.4).toFixed(2)),
      z: Number(z.toFixed(2)),
      starColor: idx === 0 ? '#ffe08a' : rng.pick(STAR_COLORS),
      starSize: idx === 0 ? 1.35 : Number(rng.range(0.68, 1.12).toFixed(2)),
      feature,
      alloyReserve: alloyMax,
      maxAlloyReserve: alloyMax,
      fluxReserve: fluxMax,
      maxFluxReserve: fluxMax,
      dataBonus,
      salvageTechId,
      harvesterOwner: null,
      sensorRelayOwners: [],
      exploredBy: [],
      links: [],
    });
  }

  // 2. Build connected Jump Lanes (Prim's MST + extra short non-crowded loops for strategic routes & chokepoints)
  const inTree = new Set<number>([0]);
  const distBetween = (a: StarSystem, b: StarSystem) => Math.hypot(a.x - b.x, a.z - b.z);
  const addLink = (i: number, j: number) => {
    const a = systems[i];
    const b = systems[j];
    if (!a.links.includes(b.id)) a.links.push(b.id);
    if (!b.links.includes(a.id)) b.links.push(a.id);
  };

  while (inTree.size < systems.length) {
    let bestI = -1;
    let bestJ = -1;
    let bestD = Infinity;
    for (const i of inTree) {
      for (let j = 0; j < systems.length; j++) {
        if (inTree.has(j)) continue;
        const d = distBetween(systems[i], systems[j]);
        if (d < bestD) {
          bestD = d;
          bestI = i;
          bestJ = j;
        }
      }
    }
    if (bestI >= 0 && bestJ >= 0) {
      addLink(bestI, bestJ);
      inTree.add(bestJ);
    } else break;
  }

  // Add secondary lanes for tactical loops while preserving chokepoints
  for (let i = 0; i < systems.length; i++) {
    const sorted = systems
      .map((s, j) => ({ j, d: distBetween(systems[i], s) }))
      .filter((o) => o.j !== i && !systems[i].links.includes(systems[o.j].id))
      .sort((a, b) => a.d - b.d);
    for (const cand of sorted.slice(0, 2)) {
      if (systems[i].links.length < 4 && systems[cand.j].links.length < 4 && cand.d < radius * 0.44 && rng.next() < 0.55) {
        addLink(i, cand.j);
      }
    }
  }

  // 3. Pick active factions & maximally spaced outer-rim start systems
  const otherFactions = FACTION_LIST.map((f) => f.id).filter((id) => id !== settings.playerFaction);
  const activeFactionIds: FactionId[] = [
    settings.playerFaction,
    ...otherFactions.sort(() => rng.next() - 0.5).slice(0, settings.factionCount - 1),
  ];

  const rimSystems = systems
    .filter((s) => s.id !== 'sys_0')
    .sort((a, b) => Math.hypot(b.x, b.z) - Math.hypot(a.x, a.z))
    .slice(0, Math.max(activeFactionIds.length * 3, 12));

  const startSystemIds: string[] = [];
  for (let fIdx = 0; fIdx < activeFactionIds.length; fIdx++) {
    let bestSys = rimSystems[0];
    let bestMinDist = -1;
    for (const cand of rimSystems) {
      if (startSystemIds.includes(cand.id)) continue;
      const minD =
        startSystemIds.length === 0
          ? Math.hypot(cand.x, cand.z)
          : Math.min(
              ...startSystemIds.map((sid) => {
                const s = systems.find((x) => x.id === sid)!;
                return distBetween(cand, s);
              })
            );
      if (minD > bestMinDist) {
        bestMinDist = minD;
        bestSys = cand;
      }
    }
    startSystemIds.push(bestSys.id);
    // Guarantee strong starter resources
    bestSys.alloyReserve = Math.max(bestSys.alloyReserve, 240);
    bestSys.maxAlloyReserve = Math.max(bestSys.maxAlloyReserve, 240);
    bestSys.fluxReserve = Math.max(bestSys.fluxReserve, 180);
    bestSys.maxFluxReserve = Math.max(bestSys.maxFluxReserve, 180);
  }

  // 4. Create Factions, Starting Arks, and Starting Strike Fleets
  const factions = {} as Record<FactionId, FactionState>;
  const arks: Ark[] = [];
  const fleets: Fleet[] = [];
  const personalities: Array<FactionState['aiPersonality']> = ['expansionist', 'fortress', 'raider', 'diplomat'];

  for (const def of FACTION_LIST) {
    const active = activeFactionIds.includes(def.id);
    const relations: Record<string, DiplomacyRelation> = {};
    for (const other of FACTION_LIST) {
      if (other.id === def.id) continue;
      relations[other.id] = {
        otherId: other.id,
        trust: 5,
        treaty: 'neutral',
        lastContactTurn: 1,
        spyIncidents: 0,
        activeMessage: FACTIONS[other.id].greetings.neutral,
      };
    }

    const diffAlloy = settings.difficulty === 'brutal' ? 75 : settings.difficulty === 'veteran' ? 35 : 0;
    const isPlayer = def.id === settings.playerFaction;
    const startRes = {
      alloy: 180 + (isPlayer ? 0 : diffAlloy),
      flux: 130 + (isPlayer ? 0 : Math.round(diffAlloy * 0.7)),
      crew: 36,
      data: 20,
    };

    factions[def.id] = {
      id: def.id,
      isPlayer,
      eliminated: !active,
      resources: startRes,
      unlockedTechs: [...def.bonuses.startingTechs],
      skippedTechs: [],
      activeTechId: isPlayer ? 'bastion_t1_emp' : rng.pick(TECH_NODES.filter((t) => t.tier === 1 && !def.bonuses.startingTechs.includes(t.id))).id,
      techProgress: 0,
      blueprints: createDefaultBlueprints(),
      revealedArkIds: [],
      relations,
      aiPersonality: def.id === 'lattice' ? 'fortress' : def.id === 'vesper' ? 'raider' : def.id === 'leviathan' ? 'diplomat' : rng.pick(personalities),
    };
  }

  activeFactionIds.forEach((fid, idx) => {
    const sysId = startSystemIds[idx];
    const sys = systems.find((s) => s.id === sysId)!;
    sys.harvesterOwner = fid;
    sys.exploredBy.push(fid);
    for (const nbId of sys.links) {
      const nb = systems.find((s) => s.id === nbId);
      if (nb && !nb.exploredBy.includes(fid)) nb.exploredBy.push(fid);
    }

    const ark = createStartingArk(fid, sysId, ARK_NAMES[fid][0]);
    arks.push(ark);

    const fState = factions[fid];
    const startShips: ShipInstance[] = [
      createShipInstance(fid, 'interceptor', fState),
      createShipInstance(fid, 'frigate', fState),
      createShipInstance(fid, 'sweeper', fState),
    ];
    if (fid === 'vesper') {
      startShips.push(createShipInstance(fid, 'ghost', fState));
    }

    fleets.push({
      id: nextUid('flt'),
      name: `${FACTIONS[fid].name.split(' ')[0]} 1st Flotilla`,
      factionId: fid,
      systemId: sysId,
      path: [],
      ships: startShips,
      isCloaked: false,
      stealthMission: null,
      spottedBy: [],
      movedThisTurn: false,
    });
  });

  const playerArk = arks.find((a) => a.factionId === settings.playerFaction)!;

  return {
    version: 1,
    seed,
    turn: 1,
    settings,
    systems,
    factions,
    arks,
    fleets,
    selectedSystemId: playerArk.systemId,
    selectedArkId: playerArk.id,
    selectedFleetId: fleets.find((f) => f.factionId === settings.playerFaction)?.id ?? null,
    activeCombat: null,
    pendingCommsFactionId: null,
    councilTurnsUntilVote: 20,
    log: [
      {
        turn: 1,
        category: 'info',
        text: `${playerArk.name} online at ${systems.find((s) => s.id === playerArk.systemId)?.name}. Harvester web deployed; intelligent minefield active.`,
        systemId: playerArk.systemId,
      },
      {
        turn: 1,
        category: 'comms',
        text: 'Hyperspace Comms array initialized. Rival World-Arks detected across the Shattered Frontier.',
      },
    ],
    victory: null,
  };
}

export function findShortestPath(systems: StarSystem[], fromId: string, toId: string): string[] {
  if (fromId === toId) return [];
  const byId = new Map(systems.map((s) => [s.id, s]));
  const queue: Array<{ id: string; path: string[] }> = [{ id: fromId, path: [] }];
  const visited = new Set<string>([fromId]);
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const sys = byId.get(cur.id);
    if (!sys) continue;
    for (const nextId of sys.links) {
      if (visited.has(nextId)) continue;
      const nextPath = [...cur.path, nextId];
      if (nextId === toId) return nextPath;
      visited.add(nextId);
      queue.push({ id: nextId, path: nextPath });
    }
  }
  return [];
}

export function getSystemsWithinJumps(systems: StarSystem[], originId: string, maxJumps: number): Set<string> {
  const byId = new Map(systems.map((s) => [s.id, s]));
  const result = new Set<string>([originId]);
  let frontier = [originId];
  for (let d = 0; d < maxJumps; d++) {
    const next: string[] = [];
    for (const id of frontier) {
      const sys = byId.get(id);
      if (!sys) continue;
      for (const link of sys.links) {
        if (!result.has(link)) {
          result.add(link);
          next.push(link);
        }
      }
    }
    frontier = next;
  }
  return result;
}
