import { FACTIONS } from '../data/factions.ts';
import type {
  CombatUnit,
  FactionId,
  GameState,
  StarSystem,
  TutorialState,
  TutorialStepId,
} from '../types.ts';
import { nextUid } from './arkGrid.ts';
import { startTacticalCombat } from './combatEngine.ts';
import { createShipInstance, generateCampaign } from './galaxyGen.ts';

export interface TutorialStepDef {
  id: TutorialStepId;
  stepNumber: number;
  badge: string;
  title: string;
  instruction: string;
  tip: string;
  preferredView: 'galaxy' | 'ark' | 'combat';
  highlightSelector?: string;
  allowQuickSkirmish?: boolean;
}

export const TUTORIAL_STEPS: readonly TutorialStepDef[] = [
  {
    id: 'survey_map',
    stepNumber: 1,
    badge: 'STAR MAP',
    title: 'Survey the Shattered Frontier',
    instruction:
      'Your World-Ark is anchored at your home star with an active Harvester Web. Click any adjacent star system (such as the nearby Precursor Wreck) to inspect its Alloy, Flux, and salvage intel.',
    tip: 'Anchored Arks automatically harvest connected veins within their Harvester Radius—watch reserves deplete over time.',
    preferredView: 'galaxy',
    highlightSelector: '.side-left',
  },
  {
    id: 'plot_fleet',
    stepNumber: 2,
    badge: 'FLEET OPS',
    title: 'Plot a Fleet Vector',
    instruction:
      'Right-click an adjacent star system—or click SEND FLEET HERE in the left panel—to dispatch your Strike Fleet along the Jump Lanes.',
    tip: 'Strike Fleets jump swiftly to claim wrecks, intercept raiders, and escort your slow-moving World-Ark.',
    preferredView: 'galaxy',
    highlightSelector: '#btn-move-fleet',
  },
  {
    id: 'enter_ark',
    stepNumber: 3,
    badge: '3D ARK BAY',
    title: 'Enter 3D Ark Bay',
    instruction:
      'Click ARK BAY in the top navigation bar (or press key 2) to inspect your living modular World-Ark up close in 3D.',
    tip: 'Drag to orbit your 3D World-Ark—every hull module you build physically alters its silhouette and directional armor.',
    preferredView: 'ark',
    highlightSelector: '#tab-ark',
  },
  {
    id: 'weld_module',
    stepNumber: 4,
    badge: 'HULL DESIGN',
    title: 'Weld a Hull Module',
    instruction:
      'Select a module on the right (Ablative Bulkhead, Archive Lab, or Orbital Foundry) and click a glowing cyan + slot on the Hull Blueprint Deck—or directly on the 3D Ark hull!',
    tip: 'Placement matters: bulkheads guard their facing (Bow/Port/Starboard/Stern), and adjacent Reactors, Cores, or Bulkheads trigger synergy bonuses.',
    preferredView: 'ark',
    highlightSelector: '.ark-grid',
  },
  {
    id: 'mines_or_drydock',
    stepNumber: 5,
    badge: 'BASTION',
    title: 'Configure Smart Mines & Drydock',
    instruction:
      'Switch your Ark’s Smart-Mine Perimeter doctrine (e.g. click EMP on the left panel) OR queue a warship in the Fleet Drydock.',
    tip: 'Smart mines form an autonomous swarm around your Ark in battle—EMP mines strip shields and stall enemy engines.',
    preferredView: 'ark',
    highlightSelector: '[data-doc="emp"]',
  },
  {
    id: 'pick_tech',
    stepNumber: 6,
    badge: 'RESEARCH',
    title: 'Choose a Branching Technology',
    instruction:
      'Click TECH in the top bar and pick any available Tier 1 technology (like Focused Plasma Lances or Hyper-Velocity Mass Drivers).',
    tip: 'Each tier is mutually exclusive—skipped blueprints aren’t gone forever; reclaim them via Battlefield Salvage, Ghost Runner Siphoning, or Comms Trades.',
    preferredView: 'galaxy',
    highlightSelector: '#tab-tech',
  },
  {
    id: 'ask_ai',
    stepNumber: 7,
    badge: 'TACTICAL AI',
    title: 'Consult the "ASK AI" Advisor',
    instruction:
      'Click the glowing cyan ASK AI button in the top bar to get a live tactical recommendation grounded in your hull, fleet, and resource telemetry.',
    tip: 'You can click ASK AI anytime across Star Map, Ark Bay, and 3D Combat—and hit EXECUTE to carry out its plan in one click.',
    preferredView: 'galaxy',
    highlightSelector: '#btn-ask-ai',
  },
  {
    id: 'advance_or_skirmish',
    stepNumber: 8,
    badge: 'ENGAGE',
    title: 'Advance Turn & Enter 3D Combat',
    instruction:
      'Click END TURN to advance the frontier—or click LAUNCH TUTORIAL SKIRMISH right below to jump straight into a live 3D Hex Tactical Battle!',
    tip: 'Rival raiders are probing the nearby asteroid lane. Bring your Aegis Sweeper and Trench Siege Cruiser to bear.',
    preferredView: 'galaxy',
    highlightSelector: '#btn-end-turn',
    allowQuickSkirmish: true,
  },
  {
    id: 'master_combat',
    stepNumber: 9,
    badge: '3D COMBAT',
    title: 'Master 3D Hex Combat',
    instruction:
      'Move a ship onto a cyan hex, fire weapons or trigger an Aegis ECM Mine-Sweep (or click ASK AI → EXECUTE!), and win the skirmish to graduate into full sandbox play.',
    tip: 'Use Aegis Sweepers within 2 hexes to clear hostile smart mines, flank weak armor facings, and finish with END ROUND or AUTO-RESOLVE.',
    preferredView: 'combat',
    highlightSelector: '#btn-cbt-ask-ai',
  },
];

export type TutorialEventKind =
  | 'select_system'
  | 'fleet_route_plotted'
  | 'view_ark'
  | 'module_built'
  | 'mine_doctrine_changed'
  | 'ship_queued'
  | 'tech_selected'
  | 'ask_ai_opened'
  | 'turn_ended'
  | 'combat_started'
  | 'combat_action'
  | 'combat_ask_ai'
  | 'combat_finished';

const TUTORIAL_SEED = 424207;

export function createTutorialCampaign(): GameState {
  const state = generateCampaign(
    {
      playerFaction: 'crucible',
      galaxySize: 'small',
      factionCount: 3,
      difficulty: 'standard',
      richness: 'abundant',
    },
    TUTORIAL_SEED
  );

  const playerId: FactionId = 'crucible';
  const pState = state.factions[playerId];
  const playerArk = state.arks.find((a) => a.factionId === playerId)!;
  const homeSys = state.systems.find((s) => s.id === playerArk.systemId)!;

  // 1. Ensure rich, welcoming starting reserves & unlocked tutorial showcase capabilities
  pState.resources = {
    alloy: 290,
    flux: 200,
    crew: 44,
    data: 35,
  };
  const starterUnlocks = ['bastion_t1_emp', 'shadow_t1_cloak', 'fleet_t2_siege_hull'];
  for (const tid of starterUnlocks) {
    if (!pState.unlockedTechs.includes(tid)) pState.unlockedTechs.push(tid);
  }
  // Leave activeTechId unselected so Step 6 ("Choose a Branching Technology") is crystal clear!
  pState.activeTechId = null;
  pState.techProgress = 0;

  // Rich home system
  homeSys.alloyReserve = 340;
  homeSys.maxAlloyReserve = 340;
  homeSys.fluxReserve = 240;
  homeSys.maxFluxReserve = 240;

  // 2. Ensure at least 2 adjacent neighbor systems (one Precursor Wreck, one Rival Raider outpost)
  if (homeSys.links.length < 2) {
    const extra = state.systems
      .filter((s) => s.id !== homeSys.id && !homeSys.links.includes(s.id) && !state.arks.some((a) => a.systemId === s.id))
      .sort((a, b) => Math.hypot(a.x - homeSys.x, a.z - homeSys.z) - Math.hypot(b.x - homeSys.x, b.z - homeSys.z))[0];
    if (extra) {
      homeSys.links.push(extra.id);
      extra.links.push(homeSys.id);
    }
  }

  const neighborSystems = homeSys.links
    .map((id) => state.systems.find((s) => s.id === id)!)
    .filter(Boolean);

  const targetSys: StarSystem = neighborSystems[0] ?? state.systems.find((s) => s.id !== homeSys.id)!;
  const skirmishSys: StarSystem =
    neighborSystems[1] ??
    state.systems.find((s) => s.id !== homeSys.id && s.id !== targetSys.id && !state.arks.some((a) => a.systemId === s.id)) ??
    targetSys;

  // Curate Target System as an unharvested rich Ancient Wreck with a Precursor Blueprint!
  targetSys.feature = 'ancient_wreck';
  targetSys.harvesterOwner = null;
  targetSys.alloyReserve = 280;
  targetSys.maxAlloyReserve = 280;
  targetSys.fluxReserve = 190;
  targetSys.maxFluxReserve = 190;
  targetSys.dataBonus = 6;
  targetSys.salvageTechId = 'hull_t1_armor';
  if (!targetSys.exploredBy.includes(playerId)) targetSys.exploredBy.push(playerId);

  // Curate Skirmish System as a rich Asteroid Belt probed by a winnable enemy scouting patrol
  skirmishSys.feature = 'asteroid_belt';
  skirmishSys.harvesterOwner = null;
  skirmishSys.alloyReserve = 260;
  skirmishSys.maxAlloyReserve = 260;
  skirmishSys.fluxReserve = 150;
  skirmishSys.maxFluxReserve = 150;
  if (!skirmishSys.exploredBy.includes(playerId)) skirmishSys.exploredBy.push(playerId);

  // 3. Equip player's balanced starting Strike Fleet + Ghost Runner ready to split/infiltrate
  const playerFleet = state.fleets.find((f) => f.factionId === playerId)!;
  playerFleet.name = 'Iron 1st Strike Group';
  playerFleet.systemId = homeSys.id;
  playerFleet.path = [];
  playerFleet.ships = [
    createShipInstance(playerId, 'interceptor', pState),
    createShipInstance(playerId, 'frigate', pState),
    createShipInstance(playerId, 'sweeper', pState),
    createShipInstance(playerId, 'siege', pState),
    createShipInstance(playerId, 'ghost', pState),
  ];

  // 4. Place a small, winnable rival scouting patrol at skirmishSys (keeps rival Arks safe for later!)
  const enemyFaction = Object.values(state.factions).find((f) => !f.isPlayer && !f.eliminated)!;
  state.fleets.push({
    id: nextUid('flt'),
    name: `${FACTIONS[enemyFaction.id].name.split(' ')[0]} Raider Picket`,
    factionId: enemyFaction.id,
    systemId: skirmishSys.id,
    path: [],
    ships: [
      createShipInstance(enemyFaction.id, 'interceptor', enemyFaction),
      createShipInstance(enemyFaction.id, 'frigate', enemyFaction),
    ],
    isCloaked: false,
    stealthMission: null,
    spottedBy: [],
    movedThisTurn: false,
  });

  state.selectedSystemId = homeSys.id;
  state.selectedArkId = playerArk.id;
  state.selectedFleetId = playerFleet.id;

  const tutorial: TutorialState = {
    active: true,
    completed: false,
    stepIndex: 0,
    homeSystemId: homeSys.id,
    targetSystemId: targetSys.id,
    skirmishSystemId: skirmishSys.id,
    enemyFactionId: enemyFaction.id,
    completedSteps: [],
    combatActionTaken: false,
    askedAiInCombat: false,
  };
  state.tutorial = tutorial;

  state.log = [
    {
      turn: 1,
      category: 'comms',
      text: `GUIDED TUTORIAL ONLINE: Welcome Commander! Follow the Mentor Banner below to master Star Map, 3D Ark Bay, Branching Tech, ASK AI, and 3D Hex Combat.`,
      systemId: homeSys.id,
    },
    {
      turn: 1,
      category: 'info',
      text: `${playerArk.name} anchored at ${homeSys.name}. Nearby Precursor wreck spotted at ${targetSys.name}; rival picket detected near ${skirmishSys.name}.`,
      systemId: homeSys.id,
    },
  ];

  return state;
}

export function getCurrentTutorialStep(state: GameState | null): TutorialStepDef | null {
  if (!state?.tutorial?.active || state.tutorial.completed) return null;
  return TUTORIAL_STEPS[state.tutorial.stepIndex] ?? null;
}

function advanceToNextStep(tut: TutorialState, stepId: TutorialStepId): { advanced: boolean; completed: boolean; stepTitle?: string } {
  if (!tut.completedSteps.includes(stepId)) {
    tut.completedSteps.push(stepId);
  }
  const nextIdx = tut.stepIndex + 1;
  if (nextIdx >= TUTORIAL_STEPS.length) {
    tut.active = false;
    tut.completed = true;
    return { advanced: true, completed: true };
  }
  tut.stepIndex = nextIdx;
  return {
    advanced: true,
    completed: false,
    stepTitle: TUTORIAL_STEPS[nextIdx].title,
  };
}

export function recordTutorialEvent(
  state: GameState | null,
  event: TutorialEventKind,
  detail?: { systemId?: string }
): { advanced: boolean; completed: boolean; stepTitle?: string } {
  if (!state?.tutorial?.active || state.tutorial.completed) {
    return { advanced: false, completed: false };
  }
  const tut = state.tutorial;
  const step = TUTORIAL_STEPS[tut.stepIndex];
  if (!step) return { advanced: false, completed: false };

  if (event === 'combat_action') {
    tut.combatActionTaken = true;
  } else if (event === 'combat_ask_ai') {
    tut.askedAiInCombat = true;
    tut.combatActionTaken = true;
  }

  switch (step.id) {
    case 'survey_map':
      if (event === 'select_system' && detail?.systemId && detail.systemId !== tut.homeSystemId) {
        return advanceToNextStep(tut, step.id);
      }
      if (event === 'fleet_route_plotted') {
        // Player jumped ahead and plotted a route right away—advance cleanly!
        return advanceToNextStep(tut, step.id);
      }
      return { advanced: false, completed: false };

    case 'plot_fleet':
      if (event === 'fleet_route_plotted') {
        return advanceToNextStep(tut, step.id);
      }
      return { advanced: false, completed: false };

    case 'enter_ark':
      if (event === 'view_ark') {
        return advanceToNextStep(tut, step.id);
      }
      return { advanced: false, completed: false };

    case 'weld_module':
      if (event === 'module_built') {
        return advanceToNextStep(tut, step.id);
      }
      return { advanced: false, completed: false };

    case 'mines_or_drydock':
      if (event === 'mine_doctrine_changed' || event === 'ship_queued') {
        return advanceToNextStep(tut, step.id);
      }
      return { advanced: false, completed: false };

    case 'pick_tech':
      if (event === 'tech_selected') {
        return advanceToNextStep(tut, step.id);
      }
      return { advanced: false, completed: false };

    case 'ask_ai':
      if (event === 'ask_ai_opened') {
        return advanceToNextStep(tut, step.id);
      }
      return { advanced: false, completed: false };

    case 'advance_or_skirmish':
      if (event === 'combat_started') {
        return advanceToNextStep(tut, step.id);
      }
      return { advanced: false, completed: false };

    case 'master_combat':
      if (event === 'combat_finished') {
        return advanceToNextStep(tut, step.id);
      }
      return { advanced: false, completed: false };
  }
}

export function skipTutorialStep(state: GameState | null): { advanced: boolean; completed: boolean } {
  if (!state?.tutorial?.active || state.tutorial.completed) {
    return { advanced: false, completed: false };
  }
  const step = TUTORIAL_STEPS[state.tutorial.stepIndex];
  if (!step) return { advanced: false, completed: false };
  const res = advanceToNextStep(state.tutorial, step.id);
  return { advanced: res.advanced, completed: res.completed };
}

export function exitTutorial(state: GameState | null): void {
  if (!state?.tutorial) return;
  state.tutorial.active = false;
  state.tutorial.completed = true;
}

/** Ensures a tutorial tactical battle includes forward enemy smart-mines so Aegis Sweeper ECM & Ask AI can shine. */
export function ensureTutorialCombatMines(state: GameState): void {
  if (!state.tutorial?.active || !state.activeCombat) return;
  const combat = state.activeCombat;
  const playerId = state.settings.playerFaction;
  const enemyId = combat.attackerFactionId === playerId ? combat.defenderFactionId : combat.attackerFactionId;
  const hasEnemyMines = combat.units.some((u) => u.kind === 'mine' && u.factionId === enemyId && u.hp > 0);
  if (hasEnemyMines) return;

  const occupied = new Set(combat.units.filter((u) => u.hp > 0).map((u) => `${u.q},${u.r}`));
  const mineSpots = [
    { q: -1, r: 0 },
    { q: -1, r: -1 },
    { q: -1, r: 1 },
  ];
  let spawned = 0;
  for (const pos of mineSpots) {
    const key = `${pos.q},${pos.r}`;
    if (occupied.has(key)) continue;
    occupied.add(key);
    spawned += 1;
    const mine: CombatUnit = {
      uid: nextUid('mine'),
      kind: 'mine',
      factionId: enemyId,
      name: 'Hunter-Seeker Mine',
      q: pos.q,
      r: pos.r,
      facing: 3,
      hp: 22,
      maxHp: 22,
      armor: 1,
      shields: 0,
      maxShields: 0,
      damage: 20,
      range: 1,
      movePoints: 1,
      maxMovePoints: 1,
      hasFired: false,
      initiative: 1,
      empStunnedTurns: 0,
      mineDoctrine: 'hunter',
    };
    combat.units.push(mine);
  }
  if (spawned > 0) {
    combat.log.unshift(`Hostile picket deployed ${spawned} Hunter-Seeker Smart Mines! Use your Aegis Sweeper's ECM Sweep or click ASK AI.`);
  }
}

/** Launches a crisp, winnable tutorial 3D Hex Skirmish right away if the player wants to engage immediately in Step 8. */
export function launchTutorialSkirmish(state: GameState): boolean {
  const tut = state.tutorial;
  if (!tut) return false;
  const playerId = state.settings.playerFaction;
  const enemyId = tut.enemyFactionId;
  const skirmishSys = state.systems.find((s) => s.id === tut.skirmishSystemId) ?? state.systems[0];
  if (!skirmishSys) return false;

  // Ensure player has an uncloaked strike fleet at the skirmish system
  let playerFleet = state.fleets.find((f) => f.factionId === playerId && !f.isCloaked && f.ships.length > 0);
  if (!playerFleet) {
    const pState = state.factions[playerId];
    playerFleet = {
      id: nextUid('flt'),
      name: 'Iron Vanguard Detachment',
      factionId: playerId,
      systemId: skirmishSys.id,
      path: [],
      ships: [
        createShipInstance(playerId, 'interceptor', pState),
        createShipInstance(playerId, 'frigate', pState),
        createShipInstance(playerId, 'sweeper', pState),
        createShipInstance(playerId, 'siege', pState),
      ],
      isCloaked: false,
      stealthMission: null,
      spottedBy: [],
      movedThisTurn: false,
    };
    state.fleets.push(playerFleet);
  } else {
    playerFleet.systemId = skirmishSys.id;
    playerFleet.path = [];
  }

  // Ensure enemy picket fleet is present & winnable at skirmishSys
  let enemyFleet = state.fleets.find((f) => f.factionId === enemyId && !f.isCloaked && f.systemId === skirmishSys.id && f.ships.length > 0);
  if (!enemyFleet) {
    const eState = state.factions[enemyId];
    enemyFleet = {
      id: nextUid('flt'),
      name: `${FACTIONS[enemyId].name.split(' ')[0]} Raider Picket`,
      factionId: enemyId,
      systemId: skirmishSys.id,
      path: [],
      ships: [
        createShipInstance(enemyId, 'interceptor', eState),
        createShipInstance(enemyId, 'frigate', eState),
      ],
      isCloaked: false,
      stealthMission: null,
      spottedBy: [],
      movedThisTurn: false,
    };
    state.fleets.push(enemyFleet);
  }

  state.selectedSystemId = skirmishSys.id;
  state.selectedFleetId = playerFleet.id;
  state.activeCombat = startTacticalCombat(state, skirmishSys.id, playerId, enemyId);
  ensureTutorialCombatMines(state);

  // Select player's Aegis Sweeper first if present so ECM Sweep / ASK AI immediately shines!
  const sweeper = state.activeCombat.units.find(
    (u) => u.factionId === playerId && (u.mineSweepPower ?? 0) > 0 && u.hp > 0
  );
  if (sweeper) {
    state.activeCombat.selectedUnitUid = sweeper.uid;
  }

  recordTutorialEvent(state, 'combat_started');
  return true;
}
