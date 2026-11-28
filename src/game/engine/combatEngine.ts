import { FACTIONS } from '../data/factions.ts';
import { computeBlueprintStats, SHIP_CLASSES } from '../data/ships.ts';
import { TECH_MAP } from '../data/techTree.ts';
import type {
  Ark,
  ArkFacing,
  CombatHex,
  CombatState,
  CombatUnit,
  FactionId,
  GameState,
  MineDoctrine,
} from '../types.ts';
import { applyDirectionalDamageToArk, computeArkStats, nextUid } from './arkGrid.ts';

export const HEX_DIRS: CombatHex[] = [
  { q: 1, r: 0 },
  { q: 1, r: -1 },
  { q: 0, r: -1 },
  { q: -1, r: 0 },
  { q: -1, r: 1 },
  { q: 0, r: 1 },
];

export function hexDistance(a: CombatHex, b: CombatHex): number {
  const dq = a.q - b.q;
  const dr = a.r - b.r;
  const ds = -a.q - a.r - (-b.q - b.r);
  return Math.max(Math.abs(dq), Math.abs(dr), Math.abs(ds));
}

export function isValidHex(h: CombatHex, radius: number): boolean {
  return hexDistance({ q: 0, r: 0 }, h) <= radius;
}

export function hexToWorld(q: number, r: number, hexSize = 2.05): { x: number; z: number } {
  const x = hexSize * (Math.sqrt(3) * q + (Math.sqrt(3) / 2) * r);
  const z = hexSize * ((3 / 2) * r);
  return { x, z };
}

export function allCombatHexes(radius: number): CombatHex[] {
  const out: CombatHex[] = [];
  for (let q = -radius; q <= radius; q++) {
    for (let r = -radius; r <= radius; r++) {
      if (isValidHex({ q, r }, radius)) out.push({ q, r });
    }
  }
  return out;
}

export function computeFacingHit(attacker: CombatHex, target: CombatHex, targetFacing: number): ArkFacing {
  // Determine relative angle from target toward attacker
  const aPos = hexToWorld(attacker.q, attacker.r, 1);
  const tPos = hexToWorld(target.q, target.r, 1);
  const worldAngle = Math.atan2(aPos.z - tPos.z, aPos.x - tPos.x);
  const facingAngle = (targetFacing * Math.PI) / 3;
  let rel = worldAngle - facingAngle;
  while (rel > Math.PI) rel -= Math.PI * 2;
  while (rel < -Math.PI) rel += Math.PI * 2;
  if (Math.abs(rel) <= Math.PI / 4) return 'bow';
  if (Math.abs(rel) >= (3 * Math.PI) / 4) return 'stern';
  return rel > 0 ? 'starboard' : 'port';
}

function getOccupiedSet(units: CombatUnit[], excludeUid?: string): Set<string> {
  const set = new Set<string>();
  for (const u of units) {
    if (u.hp <= 0 || u.retreated || u.uid === excludeUid) continue;
    set.add(`${u.q},${u.r}`);
  }
  return set;
}

export function getReachableHexes(combat: CombatState, unit: CombatUnit): CombatHex[] {
  if (unit.movePoints <= 0 || unit.empStunnedTurns > 0) return [];
  const occupied = getOccupiedSet(combat.units, unit.uid);
  const visited = new Map<string, number>();
  const startKey = `${unit.q},${unit.r}`;
  visited.set(startKey, 0);
  const queue: Array<{ q: number; r: number; dist: number }> = [{ q: unit.q, r: unit.r, dist: 0 }];
  const out: CombatHex[] = [];

  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur.dist >= unit.movePoints) continue;
    for (const d of HEX_DIRS) {
      const nq = cur.q + d.q;
      const nr = cur.r + d.r;
      const key = `${nq},${nr}`;
      if (!isValidHex({ q: nq, r: nr }, combat.radius)) continue;
      if (occupied.has(key)) continue;
      const nd = cur.dist + 1;
      if ((visited.get(key) ?? Infinity) <= nd) continue;
      visited.set(key, nd);
      out.push({ q: nq, r: nr });
      queue.push({ q: nq, r: nr, dist: nd });
    }
  }
  return out;
}

function createArkCombatUnit(ark: Ark, state: GameState, q: number, r: number, facing: number): CombatUnit {
  const fState = state.factions[ark.factionId];
  const stats = computeArkStats(ark, fState);
  return {
    uid: `cu_ark_${ark.id}`,
    kind: 'ark',
    factionId: ark.factionId,
    name: ark.name,
    q,
    r,
    facing,
    hp: stats.totalHp,
    maxHp: stats.maxHp,
    armor: Math.round((stats.facingArmor.bow + stats.facingArmor.port + stats.facingArmor.starboard + stats.facingArmor.stern) / 4),
    shields: 35 + stats.facingArmor.bow,
    maxShields: 35 + stats.facingArmor.bow,
    damage: Math.max(12, Math.min(28, stats.offensePower)), // intentionally modest offense!
    range: 2,
    movePoints: 1,
    maxMovePoints: 1, // slow!
    hasFired: false,
    initiative: 2,
    empStunnedTurns: 0,
    sourceArkId: ark.id,
    facingHp: {
      bow: { ...stats.facingHp.bow },
      port: { ...stats.facingHp.port },
      starboard: { ...stats.facingHp.starboard },
      stern: { ...stats.facingHp.stern },
    },
    facingArmor: { ...stats.facingArmor },
  };
}

function spawnArkMines(ark: Ark, arkHex: CombatHex, radius: number, units: CombatUnit[]): void {
  const effectiveMines = ark.mineJammedTurns > 0 ? Math.max(1, Math.floor(ark.minesCurrent * 0.35)) : ark.minesCurrent;
  const mineCount = Math.min(10, Math.max(2, effectiveMines));
  const occupied = getOccupiedSet(units);
  // Spawn intelligent mines in a defensive halo 1-2 hexes around the Ark
  const ringHexes = allCombatHexes(radius)
    .filter((h) => {
      const d = hexDistance(h, arkHex);
      return d >= 1 && d <= 2 && !occupied.has(`${h.q},${h.r}`);
    })
    .sort((a, b) => hexDistance(a, arkHex) - hexDistance(b, arkHex));

  const doctrine: MineDoctrine = ark.mineDoctrine;
  for (let i = 0; i < Math.min(mineCount, ringHexes.length); i++) {
    const pos = ringHexes[i];
    occupied.add(`${pos.q},${pos.r}`);
    units.push({
      uid: nextUid('mine'),
      kind: 'mine',
      factionId: ark.factionId,
      name:
        doctrine === 'emp'
          ? 'EMP Smart-Mine'
          : doctrine === 'flak'
            ? 'Flak Matrix Mine'
            : doctrine === 'mimic'
              ? 'Mimic Ambush Mine'
              : 'Hunter-Seeker Mine',
      q: pos.q,
      r: pos.r,
      facing: 0,
      hp: doctrine === 'flak' ? 28 : 22,
      maxHp: doctrine === 'flak' ? 28 : 22,
      armor: 1,
      shields: 0,
      maxShields: 0,
      damage: doctrine === 'mimic' ? 30 : doctrine === 'emp' ? 16 : 24,
      range: 1,
      movePoints: 1,
      maxMovePoints: 1,
      hasFired: false,
      initiative: 1,
      empStunnedTurns: 0,
      mineDoctrine: doctrine,
    });
  }
}

export function startTacticalCombat(
  state: GameState,
  systemId: string,
  attackerFactionId: FactionId,
  defenderFactionId: FactionId
): CombatState {
  const sys = state.systems.find((s) => s.id === systemId)!;
  const radius = 5;
  const units: CombatUnit[] = [];

  const atkFleets = state.fleets.filter((f) => f.systemId === systemId && f.factionId === attackerFactionId && !f.isCloaked);
  const defFleets = state.fleets.filter((f) => f.systemId === systemId && f.factionId === defenderFactionId && !f.isCloaked);
  const defArk = state.arks.find((a) => a.systemId === systemId && a.factionId === defenderFactionId) ?? null;
  const atkArk = state.arks.find((a) => a.systemId === systemId && a.factionId === attackerFactionId) ?? null;

  // Place Defender Ark on the right (q=+3, r=0) wrapped in intelligent mines!
  if (defArk) {
    units.push(createArkCombatUnit(defArk, state, 3, 0, 3));
    spawnArkMines(defArk, { q: 3, r: 0 }, radius, units);
  }
  if (atkArk) {
    units.push(createArkCombatUnit(atkArk, state, -3, 0, 0));
    spawnArkMines(atkArk, { q: -3, r: 0 }, radius, units);
  }

  const spawnFleetShips = (fleets: typeof atkFleets, side: 'left' | 'right') => {
    const occupied = getOccupiedSet(units);
    const candidates = allCombatHexes(radius)
      .filter((h) => (side === 'left' ? h.q <= -2 : h.q >= 1) && !occupied.has(`${h.q},${h.r}`))
      .sort((a, b) => (side === 'left' ? a.q - b.q : b.q - a.q) || Math.abs(a.r) - Math.abs(b.r));

    let idx = 0;
    for (const flt of fleets) {
      const fState = state.factions[flt.factionId];
      let dmgTechBonus = 0;
      for (const tid of fState.unlockedTechs) {
        dmgTechBonus += TECH_MAP[tid]?.effects.shipDamageBonus ?? 0;
      }
      for (const ship of flt.ships) {
        if (idx >= candidates.length) break;
        const pos = candidates[idx++];
        occupied.add(`${pos.q},${pos.r}`);
        const def = SHIP_CLASSES[ship.classId];
        const stats = computeBlueprintStats({
          classId: ship.classId,
          name: ship.name,
          weaponSlotId: ship.weaponSlotId,
          utilitySlotId: ship.utilitySlotId,
          defenseSlotId: ship.defenseSlotId,
        });
        units.push({
          uid: `cu_${ship.id}`,
          kind: 'ship',
          factionId: flt.factionId,
          name: ship.name,
          q: pos.q,
          r: pos.r,
          facing: side === 'left' ? 0 : 3,
          hp: ship.hp,
          maxHp: ship.maxHp,
          armor: stats.armor,
          shields: stats.shields,
          maxShields: stats.shields,
          damage: stats.damage + dmgTechBonus,
          range: stats.range,
          movePoints: stats.combatMove,
          maxMovePoints: stats.combatMove,
          hasFired: false,
          initiative: def.initiative,
          empStunnedTurns: 0,
          sourceShipId: ship.id,
          shipClassId: ship.classId,
          isSiege: def.isSiege,
          isSweeper: def.isSweeper,
          isCarrier: def.isCarrier,
          isStealth: def.isStealth,
          mineSweepPower: stats.mineSweepPower,
          siegeMult: stats.siegeMult,
        });
      }
    }
  };

  spawnFleetShips(atkFleets, 'left');
  spawnFleetShips(defFleets, 'right');

  const combat: CombatState = {
    id: nextUid('cbt'),
    systemId,
    systemName: sys.name,
    attackerFactionId,
    defenderFactionId,
    attackerFleetIds: atkFleets.map((f) => f.id),
    defenderFleetIds: defFleets.map((f) => f.id),
    defenderArkId: defArk?.id ?? null,
    attackerArkId: atkArk?.id ?? null,
    round: 1,
    phase: 'player_turn',
    units,
    selectedUnitUid: null,
    turnOrder: [],
    activeUnitIndex: 0,
    log: [
      `Engagement at ${sys.name}: ${FACTIONS[attackerFactionId].name} vs ${FACTIONS[defenderFactionId].name}.`,
      ...(defArk
        ? [
            defArk.mineJammedTurns > 0
              ? `${defArk.name}'s intelligent minefield is JAMMED by Stealth Sabotage!`
              : `${defArk.name} deploys its autonomous ${defArk.mineDoctrine.toUpperCase()} smart-mine perimeter!`,
          ]
        : []),
    ],
    recentEvents: [],
    winnerFactionId: null,
    salvageAlloy: 0,
    salvageData: 0,
    salvagedTechId: null,
    radius,
  };

  const playerFaction = Object.values(state.factions).find((f) => f.isPlayer)?.id ?? attackerFactionId;
  const firstPlayerUnit = combat.units.find((u) => u.factionId === playerFaction && u.kind !== 'mine' && u.hp > 0);
  combat.selectedUnitUid = firstPlayerUnit?.uid ?? null;
  return combat;
}

export function moveCombatUnit(combat: CombatState, unitUid: string, target: CombatHex): boolean {
  const unit = combat.units.find((u) => u.uid === unitUid);
  if (!unit || unit.hp <= 0 || unit.retreated || unit.empStunnedTurns > 0) return false;
  const reachable = getReachableHexes(combat, unit);
  if (!reachable.some((h) => h.q === target.q && h.r === target.r)) return false;

  const dist = hexDistance({ q: unit.q, r: unit.r }, target);
  const from = { q: unit.q, r: unit.r };
  const fromW = hexToWorld(from.q, from.r, 1);
  const toW = hexToWorld(target.q, target.r, 1);
  const ang = Math.atan2(toW.z - fromW.z, toW.x - fromW.x);
  unit.facing = ((Math.round((ang * 3) / Math.PI) % 6) + 6) % 6;
  unit.q = target.q;
  unit.r = target.r;
  unit.movePoints = Math.max(0, unit.movePoints - dist);

  combat.recentEvents.push({
    type: 'move',
    actorUid: unit.uid,
    from,
    to: { ...target },
    message: `${unit.name} maneuvers to (${target.q}, ${target.r}).`,
  });
  return true;
}

export function fireAtCombatUnit(state: GameState, combat: CombatState, actorUid: string, targetUid: string): boolean {
  const actor = combat.units.find((u) => u.uid === actorUid);
  const target = combat.units.find((u) => u.uid === targetUid);
  if (!actor || !target || actor.hp <= 0 || target.hp <= 0 || actor.hasFired || actor.factionId === target.factionId) {
    return false;
  }
  const dist = hexDistance(actor, target);
  if (dist > actor.range) return false;

  // Face target
  const fromW = hexToWorld(actor.q, actor.r, 1);
  const toW = hexToWorld(target.q, target.r, 1);
  const ang = Math.atan2(toW.z - fromW.z, toW.x - fromW.x);
  actor.facing = ((Math.round((ang * 3) / Math.PI) % 6) + 6) % 6;
  actor.hasFired = true;

  let rawDmg = actor.damage;
  if (target.kind === 'ark' && actor.siegeMult) {
    rawDmg = Math.round(rawDmg * actor.siegeMult);
  }

  // Flak minefield mitigation for long-range fire against an Ark
  if (target.kind === 'ark' && dist >= 4) {
    const nearbyFlak = combat.units.filter(
      (u) => u.kind === 'mine' && u.mineDoctrine === 'flak' && u.factionId === target.factionId && u.hp > 0 && hexDistance(u, target) <= 2
    ).length;
    if (nearbyFlak > 0) {
      rawDmg = Math.round(rawDmg * 0.65);
    }
  }

  let facingHit: ArkFacing | undefined;
  let finalHullDmg = rawDmg;
  let shieldAbsorbed = 0;

  if (target.shields > 0) {
    shieldAbsorbed = Math.min(target.shields, rawDmg);
    target.shields -= shieldAbsorbed;
    finalHullDmg = rawDmg - shieldAbsorbed;
  }

  let destroyedMsg = '';
  if (finalHullDmg > 0) {
    if (target.kind === 'ark' && target.sourceArkId) {
      facingHit = computeFacingHit(actor, target, target.facing);
      const ark = state.arks.find((a) => a.id === target.sourceArkId);
      if (ark) {
        const res = applyDirectionalDamageToArk(ark, facingHit, finalHullDmg);
        finalHullDmg = res.damageDealt;
        const stats = computeArkStats(ark, state.factions[ark.factionId]);
        target.hp = stats.totalHp;
        target.maxHp = stats.maxHp;
        target.facingHp = {
          bow: { ...stats.facingHp.bow },
          port: { ...stats.facingHp.port },
          starboard: { ...stats.facingHp.starboard },
          stern: { ...stats.facingHp.stern },
        };
        if (res.destroyedModules.length > 0) {
          destroyedMsg = ` [${facingHit.toUpperCase()} BREACH: ${res.hitModuleName} destroyed!]`;
          combat.salvageAlloy += 22;
          combat.salvageData += 6;
        }
      } else {
        target.hp = Math.max(0, target.hp - Math.max(4, finalHullDmg - target.armor));
      }
    } else {
      const mitigated = Math.max(3, finalHullDmg - target.armor);
      target.hp = Math.max(0, target.hp - mitigated);
      finalHullDmg = mitigated;
    }
  }

  const weaponKind = actor.isSiege ? 'railgun' : 'laser';
  const msg = `${actor.name} strikes ${target.name}${facingHit ? ` (${facingHit.toUpperCase()})` : ''} for ${rawDmg} dmg.${destroyedMsg}`;
  combat.log.unshift(msg);
  combat.recentEvents.push({
    type: 'fire',
    actorUid: actor.uid,
    targetUid: target.uid,
    from: { q: actor.q, r: actor.r },
    to: { q: target.q, r: target.r },
    amount: rawDmg,
    facingHit,
    weaponKind,
    shieldHit: shieldAbsorbed > 0 && finalHullDmg <= 0,
    hullBreach: finalHullDmg > 0,
    message: msg,
  });

  if (target.hp <= 0) {
    combat.log.unshift(`${target.name} destroyed!`);
    combat.recentEvents.push({
      type: 'destroy',
      actorUid: target.uid,
      to: { q: target.q, r: target.r },
      message: `${target.name} destroyed!`,
    });
    if (target.kind === 'ship') {
      combat.salvageAlloy += 18;
      combat.salvageData += 5;
    }
  }

  checkCombatResolution(state, combat);
  return true;
}

export function triggerEcmMineSweep(state: GameState, combat: CombatState, actorUid: string): boolean {
  const actor = combat.units.find((u) => u.uid === actorUid);
  if (!actor || actor.hp <= 0 || actor.hasFired || (actor.mineSweepPower ?? 0) <= 0) return false;

  const sweepRange = 2;
  const mines = combat.units.filter(
    (u) => u.kind === 'mine' && u.factionId !== actor.factionId && u.hp > 0 && hexDistance(actor, u) <= sweepRange
  );
  if (mines.length === 0) return false;

  actor.hasFired = true;
  const maxClear = Math.max(2, actor.mineSweepPower ?? 2);
  const cleared = mines.slice(0, maxClear);
  for (const m of cleared) {
    m.hp = 0;
  }
  const msg = `${actor.name} fires ECM Sweep—neutralizing ${cleared.length} hostile smart mines!`;
  combat.log.unshift(msg);
  combat.recentEvents.push({
    type: 'ecm_sweep',
    actorUid: actor.uid,
    from: { q: actor.q, r: actor.r },
    weaponKind: 'ecm',
    amount: cleared.length,
    message: msg,
  });
  checkCombatResolution(state, combat);
  return true;
}

export function retreatCombatSide(state: GameState, combat: CombatState, factionId: FactionId): void {
  for (const u of combat.units) {
    if (u.factionId === factionId && u.hp > 0 && u.kind !== 'mine') {
      u.retreated = true;
    }
  }
  const other = factionId === combat.attackerFactionId ? combat.defenderFactionId : combat.attackerFactionId;
  combat.winnerFactionId = other;
  combat.phase = 'resolved';
  combat.log.unshift(`${FACTIONS[factionId].name} activates Emergency Slip-Jump and withdraws from ${combat.systemName}!`);
  finalizeCombatRewards(state, combat);
}

function isCombatResolved(combat: CombatState): boolean {
  return combat.phase === 'resolved';
}

/** Chooses a dynamic tactical maneuver hex: sweepers hunt mines, siege ships kite & strafe, agile ships flank & orbit enemies instead of freezing in place! */
function pickTacticalManeuverHex(
  combat: CombatState,
  unit: CombatUnit,
  targets: CombatUnit[],
  enemyMines: CombatUnit[]
): CombatHex | null {
  if (unit.movePoints <= 0) return null;
  const reach = getReachableHexes(combat, unit);
  if (reach.length === 0) return null;

  // 1. Aegis Sweepers actively move into range of hostile smart mines!
  if ((unit.mineSweepPower ?? 0) > 0 && enemyMines.length > 0) {
    const sortedMines = [...enemyMines].sort((a, b) => hexDistance(unit, a) - hexDistance(unit, b));
    const nearestMine = sortedMines[0];
    if (hexDistance(unit, nearestMine) > 2) {
      reach.sort((a, b) => Math.abs(hexDistance(a, nearestMine) - 2) - Math.abs(hexDistance(b, nearestMine) - 2));
      return reach[0];
    }
  }

  const nearest = targets[0];
  const primary = unit.isSiege ? (targets.find((t) => t.kind === 'ark') ?? nearest) : nearest;
  const idealRange = unit.isSiege ? unit.range : unit.kind === 'ark' ? 2 : Math.max(1, unit.range - 1);

  const curPos = hexToWorld(unit.q, unit.r, 1);
  const tgtPos = hexToWorld(primary.q, primary.r, 1);
  const curAngle = Math.atan2(curPos.z - tgtPos.z, curPos.x - tgtPos.x);
  // Deterministic per-ship orbit direction (clockwise vs counter-clockwise flanking wing)
  const orbitDir = (unit.uid.charCodeAt(unit.uid.length - 1) % 2 === 0 ? 1 : -1) * (combat.round % 5 === 0 ? -1 : 1);

  let bestHex: CombatHex | null = null;
  let bestScore = -Infinity;

  for (const h of reach) {
    const dPrimary = hexDistance(h, primary);
    const dNearest = hexDistance(h, nearest);
    const hPos = hexToWorld(h.q, h.r, 1);
    const hAngle = Math.atan2(hPos.z - tgtPos.z, hPos.x - tgtPos.x);
    let angDelta = hAngle - curAngle;
    while (angDelta > Math.PI) angDelta -= Math.PI * 2;
    while (angDelta < -Math.PI) angDelta += Math.PI * 2;

    let score = 0;

    if (unit.isSiege) {
      // Siege cruisers maintain standoff range & kite away from close threats while shifting firing lanes
      score -= Math.abs(dPrimary - idealRange) * 5.5;
      if (dPrimary <= unit.range) score += 6.0;
      if (dNearest <= 2) score -= (3 - dNearest) * 5.0;
      score += Math.abs(angDelta) * 2.4;
    } else if (unit.kind === 'ark') {
      // World-Arks creep slowly toward optimal range without wandering off the board
      score -= Math.abs(dNearest - 2) * 3.8;
      score -= hexDistance(h, { q: 0, r: 0 }) * 0.45;
    } else {
      // Strike ships close to ideal range, then actively orbit/flank around targets to attack weak armor sides!
      score -= Math.abs(dPrimary - idealRange) * 4.8;
      if (dPrimary <= unit.range) score += 7.5;
      // Strongly reward sweeping laterally in the ship's flanking arc so vessels visibly swoop & turn!
      score += angDelta * orbitDir * 4.2 + Math.abs(angDelta) * 1.4;
      // Bonus for sweeping at least 2 hexes when agile
      const stepDist = hexDistance(unit, h);
      score += Math.min(2.2, stepDist * 0.85);
    }

    // Avoid parking adjacent to hostile mines (unless sweeper)
    if ((unit.mineSweepPower ?? 0) <= 0 && enemyMines.length > 0) {
      const adjMines = enemyMines.filter((m) => hexDistance(h, m) <= 1).length;
      score -= adjMines * 6.5;
    }

    if (score > bestScore) {
      bestScore = score;
      bestHex = h;
    }
  }

  return bestHex;
}

function stepSideCombatAi(state: GameState, combat: CombatState, actorFaction: FactionId): void {
  const enemyFaction = actorFaction === combat.attackerFactionId ? combat.defenderFactionId : combat.attackerFactionId;
  const sideUnits = combat.units
    .filter((u) => u.factionId === actorFaction && u.kind !== 'mine' && u.hp > 0 && !u.retreated)
    .sort((a, b) => b.initiative - a.initiative);

  for (const unit of sideUnits) {
    if (isCombatResolved(combat)) break;
    if (unit.empStunnedTurns > 0) continue;

    // Sweep mines first if already in sweep range
    if ((unit.mineSweepPower ?? 0) > 0 && !unit.hasFired) {
      if (triggerEcmMineSweep(state, combat, unit.uid)) {
        // Still allow repositioning after ECM sweep if move points remain
      }
    }

    const targets = combat.units.filter((t) => t.factionId === enemyFaction && t.hp > 0 && !t.retreated && t.kind !== 'mine');
    if (targets.length === 0) break;

    targets.sort((a, b) => hexDistance(unit, a) - hexDistance(unit, b));
    const enemyMines = combat.units.filter((m) => m.factionId === enemyFaction && m.kind === 'mine' && m.hp > 0);

    // Dynamic tactical maneuvering every round so ships visibly turn, bank, flank, and kite!
    const nextHex = pickTacticalManeuverHex(combat, unit, targets, enemyMines);
    if (nextHex) {
      moveCombatUnit(combat, unit.uid, nextHex);
    }

    // Check ECM sweep again after moving into minefield range!
    if ((unit.mineSweepPower ?? 0) > 0 && !unit.hasFired) {
      if (triggerEcmMineSweep(state, combat, unit.uid)) continue;
    }

    // Fire at best target in range
    const inRange = targets.filter((t) => hexDistance(unit, t) <= unit.range);
    if (inRange.length > 0 && !unit.hasFired) {
      inRange.sort(
        (a, b) => (a.kind === 'ark' && unit.isSiege ? -1 : 0) - (b.kind === 'ark' && unit.isSiege ? -1 : 0) || a.hp - b.hp
      );
      fireAtCombatUnit(state, combat, unit.uid, inRange[0].uid);
    }
  }
}

function stepMineSwarmPhase(state: GameState, combat: CombatState): void {
  const mines = combat.units.filter((u) => u.kind === 'mine' && u.hp > 0);
  for (const mine of mines) {
    if (isCombatResolved(combat)) break;
    const enemies = combat.units.filter((t) => t.factionId !== mine.factionId && t.kind !== 'mine' && t.hp > 0 && !t.retreated);
    if (enemies.length === 0) continue;
    enemies.sort((a, b) => hexDistance(mine, a) - hexDistance(mine, b));
    const prey = enemies[0];
    const dist = hexDistance(mine, prey);

    // Intelligent mines actively pursue intruding ships within 3 hexes!
    if (dist <= 3 && dist > 1) {
      const reach = getReachableHexes(combat, mine);
      if (reach.length > 0) {
        reach.sort((a, b) => hexDistance(a, prey) - hexDistance(b, prey));
        if (hexDistance(reach[0], prey) < dist) {
          moveCombatUnit(combat, mine.uid, reach[0]);
        }
      }
    }

    // Detonate if adjacent!
    if (hexDistance(mine, prey) <= 1) {
      const dmg = mine.damage;
      if (mine.mineDoctrine === 'emp') {
        prey.shields = 0;
        prey.empStunnedTurns = 1;
      }
      let hullDmg = dmg;
      if (prey.shields > 0) {
        const ab = Math.min(prey.shields, hullDmg);
        prey.shields -= ab;
        hullDmg -= ab;
      }
      if (hullDmg > 0) {
        prey.hp = Math.max(0, prey.hp - Math.max(4, hullDmg - prey.armor));
      }
      mine.hp = 0; // consumed on detonation
      const extra = mine.mineDoctrine === 'emp' ? ' — SHIELDS STRIPPED & ENGINES STALLED!' : '';
      const msg = `${mine.name} locks onto ${prey.name} and detonates for ${dmg} dmg!${extra}`;
      combat.log.unshift(msg);
      combat.recentEvents.push({
        type: 'mine_burst',
        actorUid: mine.uid,
        targetUid: prey.uid,
        from: { q: mine.q, r: mine.r },
        to: { q: prey.q, r: prey.r },
        amount: dmg,
        weaponKind: 'mine',
        message: msg,
      });
      if (prey.hp <= 0) {
        combat.log.unshift(`${prey.name} shattered by smart-mine swarm!`);
        combat.recentEvents.push({
          type: 'destroy',
          actorUid: prey.uid,
          to: { q: prey.q, r: prey.r },
          message: `${prey.name} shattered by smart-mine swarm!`,
        });
        combat.salvageAlloy += 14;
      }
      checkCombatResolution(state, combat);
    }
  }
}

export function endPlayerCombatRound(state: GameState, combat: CombatState): void {
  if (isCombatResolved(combat)) return;
  const playerFaction = Object.values(state.factions).find((f) => f.isPlayer)?.id ?? combat.attackerFactionId;
  const enemyFaction = playerFaction === combat.attackerFactionId ? combat.defenderFactionId : combat.attackerFactionId;

  // 1. AI Combat Phase
  combat.phase = 'ai_turn';
  stepSideCombatAi(state, combat, enemyFaction);
  if (isCombatResolved(combat)) return;

  // 2. Autonomous Intelligent Mine Swarm Phase!
  combat.phase = 'mine_phase';
  stepMineSwarmPhase(state, combat);
  if (isCombatResolved(combat)) return;

  // 3. Prepare Next Round
  combat.round += 1;
  combat.phase = 'player_turn';
  for (const u of combat.units) {
    if (u.hp <= 0 || u.retreated) continue;
    u.movePoints = u.maxMovePoints;
    u.hasFired = false;
    if (u.empStunnedTurns > 0) u.empStunnedTurns -= 1;
    // Slight shield regen each round
    if (u.maxShields > 0 && u.shields < u.maxShields) {
      u.shields = Math.min(u.maxShields, u.shields + Math.ceil(u.maxShields * 0.12));
    }
  }
  const firstAlive = combat.units.find((u) => u.factionId === playerFaction && u.kind !== 'mine' && u.hp > 0 && !u.retreated);
  combat.selectedUnitUid = firstAlive?.uid ?? null;
}

/** Steps one visual phase of an AI vs. AI spectator battle: Attacker -> Defender -> Autonomous Smart-Mine Swarm. */
export function stepDemoCombatPhase(state: GameState, combat: CombatState): 'attacker' | 'defender' | 'mines' | 'resolved' {
  if (isCombatResolved(combat)) return 'resolved';

  if (combat.phase === 'player_turn') {
    stepSideCombatAi(state, combat, combat.attackerFactionId);
    if (!isCombatResolved(combat)) combat.phase = 'ai_turn';
    return isCombatResolved(combat) ? 'resolved' : 'attacker';
  }

  if (combat.phase === 'ai_turn') {
    stepSideCombatAi(state, combat, combat.defenderFactionId);
    if (!isCombatResolved(combat)) combat.phase = 'mine_phase';
    return isCombatResolved(combat) ? 'resolved' : 'defender';
  }

  // Mine swarm phase + round rollover
  stepMineSwarmPhase(state, combat);

  if (!isCombatResolved(combat)) {
    combat.round += 1;
    combat.phase = 'player_turn';
    for (const u of combat.units) {
      if (u.hp <= 0 || u.retreated) continue;
      u.movePoints = u.maxMovePoints;
      u.hasFired = false;
      if (u.empStunnedTurns > 0) u.empStunnedTurns -= 1;
      if (u.maxShields > 0 && u.shields < u.maxShields) {
        u.shields = Math.min(u.maxShields, u.shields + Math.ceil(u.maxShields * 0.12));
      }
    }
    if (combat.round > 14) {
      autoResolveCombat(state, combat);
    }
  }
  return isCombatResolved(combat) ? 'resolved' : 'mines';
}

export function autoResolveCombat(state: GameState, combat: CombatState): void {
  let guard = 0;
  const playerFaction = Object.values(state.factions).find((f) => f.isPlayer)?.id ?? combat.attackerFactionId;
  while (!isCombatResolved(combat) && guard < 18) {
    guard += 1;
    // Auto-play player units sensibly
    const pUnits = combat.units.filter((u) => u.factionId === playerFaction && u.kind !== 'mine' && u.hp > 0 && !u.retreated);
    for (const unit of pUnits) {
      if (isCombatResolved(combat)) break;
      if ((unit.mineSweepPower ?? 0) > 0 && !unit.hasFired) {
        if (triggerEcmMineSweep(state, combat, unit.uid)) continue;
      }
      const enemies = combat.units.filter((t) => t.factionId !== playerFaction && t.kind !== 'mine' && t.hp > 0 && !t.retreated);
      if (enemies.length === 0) break;
      enemies.sort((a, b) => hexDistance(unit, a) - hexDistance(unit, b));
      const nearest = enemies[0];
      if (hexDistance(unit, nearest) > unit.range && unit.movePoints > 0) {
        const reach = getReachableHexes(combat, unit);
        if (reach.length > 0) {
          reach.sort((a, b) => hexDistance(a, nearest) - hexDistance(b, nearest));
          moveCombatUnit(combat, unit.uid, reach[0]);
        }
      }
      const inRange = enemies.filter((t) => hexDistance(unit, t) <= unit.range);
      if (inRange.length > 0 && !unit.hasFired) {
        fireAtCombatUnit(state, combat, unit.uid, inRange[0].uid);
      }
    }
    if (!isCombatResolved(combat)) {
      endPlayerCombatRound(state, combat);
    }
  }
  if (!isCombatResolved(combat)) {
    const atkHp = combat.units
      .filter((u) => u.factionId === combat.attackerFactionId && u.kind !== 'mine' && u.hp > 0)
      .reduce((s, u) => s + u.hp, 0);
    const defHp = combat.units
      .filter((u) => u.factionId === combat.defenderFactionId && u.kind !== 'mine' && u.hp > 0)
      .reduce((s, u) => s + u.hp, 0);
    combat.winnerFactionId = atkHp >= defHp ? combat.attackerFactionId : combat.defenderFactionId;
    combat.phase = 'resolved';
    finalizeCombatRewards(state, combat);
  }
}

function checkCombatResolution(state: GameState, combat: CombatState): void {
  const atkAlive = combat.units.some((u) => u.factionId === combat.attackerFactionId && u.kind !== 'mine' && u.hp > 0 && !u.retreated);
  const defAlive = combat.units.some((u) => u.factionId === combat.defenderFactionId && u.kind !== 'mine' && u.hp > 0 && !u.retreated);
  if (!atkAlive || !defAlive) {
    combat.winnerFactionId = atkAlive ? combat.attackerFactionId : combat.defenderFactionId;
    combat.phase = 'resolved';
    finalizeCombatRewards(state, combat);
  }
}

function finalizeCombatRewards(state: GameState, combat: CombatState): void {
  if (!combat.winnerFactionId) return;
  const winner = state.factions[combat.winnerFactionId];
  const loserId = combat.winnerFactionId === combat.attackerFactionId ? combat.defenderFactionId : combat.attackerFactionId;
  const loser = state.factions[loserId];

  // Reverse-engineer a tech the loser has that winner does not!
  const stealable = loser.unlockedTechs.filter((tid) => !winner.unlockedTechs.includes(tid));
  if (stealable.length > 0 && combat.salvageData >= 5) {
    combat.salvagedTechId = stealable[0];
  }
}

export function applyCombatResultsToCampaign(state: GameState, combat: CombatState): void {
  const sys = state.systems.find((s) => s.id === combat.systemId);
  const winnerId = combat.winnerFactionId;
  const loserId = winnerId === combat.attackerFactionId ? combat.defenderFactionId : combat.attackerFactionId;

  // 1. Sync surviving fleet ships and remove dead ones
  const unitByShipId = new Map<string, CombatUnit>();
  for (const u of combat.units) {
    if (u.sourceShipId) unitByShipId.set(u.sourceShipId, u);
  }

  for (const flt of state.fleets) {
    if (!combat.attackerFleetIds.includes(flt.id) && !combat.defenderFleetIds.includes(flt.id)) continue;
    flt.ships = flt.ships
      .map((ship) => {
        const cu = unitByShipId.get(ship.id);
        if (!cu) return ship;
        if (cu.hp <= 0) return null;
        return { ...ship, hp: cu.hp, shields: cu.maxShields, xp: ship.xp + 1 };
      })
      .filter((s): s is NonNullable<typeof s> => s !== null);

    // Retreated or defeated surviving fleets fall back to a neighboring system
    if (flt.ships.length > 0 && flt.factionId === loserId && sys && sys.links.length > 0) {
      flt.systemId = sys.links[0];
      flt.path = [];
    }
  }
  state.fleets = state.fleets.filter((f) => f.ships.length > 0);

  // 2. Sync Ark mines & Ark survival/destruction
  for (const arkId of [combat.defenderArkId, combat.attackerArkId]) {
    if (!arkId) continue;
    const ark = state.arks.find((a) => a.id === arkId);
    const cu = combat.units.find((u) => u.sourceArkId === arkId);
    if (!ark || !cu) continue;
    const survivingMines = combat.units.filter((u) => u.kind === 'mine' && u.factionId === ark.factionId && u.hp > 0).length;
    ark.minesCurrent = Math.min(ark.minesCurrent, survivingMines);

    if (cu.hp <= 0) {
      // Ark cracked!
      state.arks = state.arks.filter((a) => a.id !== ark.id);
      state.log.unshift({
        turn: state.turn,
        category: 'combat',
        text: `${ark.name} HAS BEEN SHATTERED at ${combat.systemName}!`,
        systemId: combat.systemId,
      });
    } else if (cu.retreated && sys && sys.links.length > 0) {
      ark.systemId = sys.links[0];
      ark.targetSystemId = null;
      ark.moveProgress = 0;
    }
  }

  // 3. Award Battlefield Salvage & Claim System Harvester
  if (winnerId) {
    const winner = state.factions[winnerId];
    winner.resources.alloy += combat.salvageAlloy;
    winner.resources.data += combat.salvageData;
    if (combat.salvagedTechId && !winner.unlockedTechs.includes(combat.salvagedTechId)) {
      winner.unlockedTechs.push(combat.salvagedTechId);
      winner.skippedTechs = winner.skippedTechs.filter((id) => id !== combat.salvagedTechId);
      const tName = TECH_MAP[combat.salvagedTechId]?.name ?? combat.salvagedTechId;
      state.log.unshift({
        turn: state.turn,
        category: 'tech',
        text: `${FACTIONS[winnerId].name} reverse-engineered ${tName} from battlefield wreckage!`,
        systemId: combat.systemId,
      });
    }
    if (sys) {
      sys.harvesterOwner = winnerId;
    }
    state.log.unshift({
      turn: state.turn,
      category: 'combat',
      text: `${FACTIONS[winnerId].name} won the battle of ${combat.systemName} (+${combat.salvageAlloy} Alloy, +${combat.salvageData} Data salvage).`,
      systemId: combat.systemId,
    });
  }

  // 4. Check faction elimination
  for (const f of Object.values(state.factions)) {
    if (f.eliminated) continue;
    const hasArk = state.arks.some((a) => a.factionId === f.id);
    if (!hasArk) {
      f.eliminated = true;
      state.log.unshift({
        turn: state.turn,
        category: 'warning',
        text: `${FACTIONS[f.id].name} has lost its final World-Ark and fallen from the frontier!`,
      });
    }
  }

  state.activeCombat = null;
}
