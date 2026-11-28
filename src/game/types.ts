export type ResourceKey = 'alloy' | 'flux' | 'crew' | 'data';

export interface Resources {
  alloy: number;
  flux: number;
  crew: number;
  data: number;
}

export type FactionId = 'crucible' | 'leviathan' | 'lattice' | 'helios' | 'vesper';

export interface FactionDef {
  id: FactionId;
  name: string;
  leaderName: string;
  leaderTitle: string;
  tagline: string;
  description: string;
  portrait: string;
  primaryColor: string;
  accentColor: string;
  arkStyle: 'industrial' | 'organic' | 'lattice' | 'solar' | 'stealth';
  traits: string[];
  bonuses: {
    alloyYieldMult: number;
    fluxYieldMult: number;
    crewGrowthMult: number;
    dataYieldMult: number;
    arkArmorMult: number;
    arkRegenPerTurn: number;
    mineCapMult: number;
    arkSpeedBonus: number;
    stealthBonus: number;
    salvageDiscount: number;
    startingTechs: string[];
  };
  greetings: {
    friendly: string;
    neutral: string;
    hostile: string;
    war: string;
    caughtSpy: string;
  };
}

export type ModuleCategory = 'core' | 'economy' | 'defense' | 'fleet' | 'special';

export type ArkFacing = 'bow' | 'port' | 'starboard' | 'stern';

export type MineDoctrine = 'hunter' | 'emp' | 'flak' | 'mimic';

export interface ArkModuleDef {
  id: string;
  name: string;
  shortName: string;
  category: ModuleCategory;
  description: string;
  costAlloy: number;
  costFlux: number;
  power: number; // positive = generates, negative = consumes
  mass: number;
  crewReq: number;
  crewCap: number;
  hp: number;
  armor: number;
  alloyPerTurn: number;
  fluxPerTurn: number;
  dataPerTurn: number;
  crewPerTurn: number;
  mineCap: number;
  mineRegen: number;
  hangarCap: number;
  shipBuildSpeed: number;
  thrust: number;
  weaponPower: number;
  sensorRange: number;
  requiredTech?: string;
  unique?: boolean;
  isCore?: boolean;
  isVictoryCore?: boolean;
  color: string;
  height3D: number;
  shape3D: 'core' | 'reactor' | 'foundry' | 'habitat' | 'hydroponics' | 'lab' | 'armor' | 'mine_silo' | 'hangar' | 'thruster' | 'shield' | 'sensor' | 'turret' | 'conduit' | 'genesis';
  adjacencyHint: string;
}

export interface PlacedModule {
  uid: string;
  defId: string;
  x: number; // 0..gridSize-1
  y: number; // 0..gridSize-1
  hp: number;
  maxHp: number;
  damaged: boolean;
}

export interface ArkStats {
  powerGen: number;
  powerUse: number;
  powerNet: number;
  powerEfficiency: number;
  totalMass: number;
  totalThrust: number;
  strategicSpeed: number; // jump progress per turn (1..3)
  crewCap: number;
  crewReq: number;
  alloyIncome: number;
  fluxIncome: number;
  dataIncome: number;
  crewGrowth: number;
  mineCap: number;
  mineRegen: number;
  hangarCap: number;
  shipBuildRate: number;
  sensorRange: number;
  harvesterRange: number;
  offensePower: number;
  facingArmor: Record<ArkFacing, number>;
  facingHp: Record<ArkFacing, { current: number; max: number }>;
  totalHp: number;
  maxHp: number;
  hasGenesisCore: boolean;
  adjacencyBonuses: Record<string, { mult: number; reasons: string[] }>;
}

export interface Ark {
  id: string;
  name: string;
  factionId: FactionId;
  systemId: string;
  targetSystemId: string | null;
  moveProgress: number; // 0..1 along current lane
  moveCostTurns: number;
  anchored: boolean;
  gridSize: number; // 7, 9, or 11
  modules: PlacedModule[];
  minesCurrent: number;
  mineDoctrine: MineDoctrine;
  mineJammedTurns: number;
  buildQueue: ShipBuildOrder[];
  genesisTurnsActive: number;
}

export type ShipClassId = 'interceptor' | 'frigate' | 'sweeper' | 'siege' | 'carrier' | 'ghost';

export interface ShipLoadoutSlot {
  id: string;
  name: string;
  slot: 'weapon' | 'utility' | 'defense';
  description: string;
  costAlloy: number;
  costFlux: number;
  damageBonus: number;
  rangeBonus: number;
  armorBonus: number;
  shieldBonus: number;
  speedBonus: number;
  mineSweepPower: number;
  siegeMult: number;
  stealthPower: number;
  requiredTech?: string;
}

export interface ShipClassDef {
  id: ShipClassId;
  name: string;
  role: string;
  description: string;
  costAlloy: number;
  costFlux: number;
  crewCost: number;
  buildTurns: number;
  maxHp: number;
  armor: number;
  shields: number;
  damage: number;
  range: number; // hexes in combat
  combatMove: number; // hexes per combat turn
  strategicSpeed: number; // systems per turn
  initiative: number;
  isStealth: boolean;
  isSweeper: boolean;
  isSiege: boolean;
  isCarrier: boolean;
  requiredTech?: string;
  defaultSlots: {
    weapon: string;
    utility: string;
    defense: string;
  };
}

export interface ShipBlueprint {
  classId: ShipClassId;
  name: string;
  weaponSlotId: string;
  utilitySlotId: string;
  defenseSlotId: string;
}

export interface ShipBuildOrder {
  id: string;
  classId: ShipClassId;
  turnsLeft: number;
  totalTurns: number;
}

export interface ShipInstance {
  id: string;
  classId: ShipClassId;
  name: string;
  factionId: FactionId;
  hp: number;
  maxHp: number;
  shields: number;
  maxShields: number;
  xp: number;
  weaponSlotId: string;
  utilitySlotId: string;
  defenseSlotId: string;
}

export type StealthMissionType = 'shadow' | 'siphon' | 'jam_mines' | 'tap_harvester';

export interface Fleet {
  id: string;
  name: string;
  factionId: FactionId;
  systemId: string;
  path: string[]; // queued system IDs
  ships: ShipInstance[];
  isCloaked: boolean;
  stealthMission: StealthMissionType | null;
  spottedBy: FactionId[];
  movedThisTurn: boolean;
}

export type SystemFeatureType = 'asteroid_belt' | 'gas_giant' | 'ancient_wreck' | 'cradle_relic' | 'nebula_storm' | 'barren_drift';

export interface StarSystem {
  id: string;
  name: string;
  x: number;
  y: number; // shallow 3D elevation
  z: number;
  starColor: string;
  starSize: number;
  feature: SystemFeatureType;
  alloyReserve: number; // depletable!
  maxAlloyReserve: number;
  fluxReserve: number;
  maxFluxReserve: number;
  dataBonus: number;
  salvageTechId: string | null; // hidden blueprint in wrecks/relics
  harvesterOwner: FactionId | null;
  sensorRelayOwners: FactionId[];
  exploredBy: FactionId[];
  links: string[]; // connected star system IDs
}

export type TechBranch = 'hull' | 'bastion' | 'fleet' | 'shadow';

export interface TechNodeDef {
  id: string;
  name: string;
  branch: TechBranch;
  tier: 1 | 2 | 3 | 4;
  exclusiveGroup: string; // e.g. 'bastion_t1' -> pick 1 of 2
  costData: number;
  description: string;
  unlocksText: string;
  effects: {
    gridExpandTo?: number;
    harvesterRangeBonus?: number;
    mineCapBonus?: number;
    mineDoctrineUnlock?: MineDoctrine;
    shipDamageBonus?: number;
    stealthBonus?: number;
    arkSpeedBonus?: number;
    unlockModuleIds?: string[];
    unlockShipClassIds?: ShipClassId[];
    unlockSlotIds?: string[];
    unlockDaughterArk?: boolean;
  };
}

export type TreatyType = 'war' | 'neutral' | 'non_aggression' | 'transit' | 'alliance';

export interface DiplomacyRelation {
  otherId: FactionId;
  trust: number; // -100 to 100
  treaty: TreatyType;
  lastContactTurn: number;
  spyIncidents: number;
  activeMessage: string;
}

export interface FactionState {
  id: FactionId;
  isPlayer: boolean;
  eliminated: boolean;
  resources: Resources;
  unlockedTechs: string[];
  skippedTechs: string[]; // can be gained via salvage/stealth/comms!
  activeTechId: string | null;
  techProgress: number;
  blueprints: Record<ShipClassId, ShipBlueprint>;
  revealedArkIds: string[]; // revealed via stealth recon!
  relations: Record<string, DiplomacyRelation>;
  aiPersonality: 'expansionist' | 'fortress' | 'raider' | 'diplomat';
}

export interface CampaignSettings {
  playerFaction: FactionId;
  galaxySize: 'small' | 'medium' | 'large';
  factionCount: 3 | 4 | 5;
  difficulty: 'standard' | 'veteran' | 'brutal';
  richness: 'scarce' | 'balanced' | 'abundant';
}

export interface GameLogEntry {
  turn: number;
  category: 'info' | 'combat' | 'tech' | 'stealth' | 'comms' | 'warning';
  text: string;
  systemId?: string;
}

export interface CombatHex {
  q: number;
  r: number;
}

export interface CombatUnit {
  uid: string;
  kind: 'ship' | 'ark' | 'mine';
  factionId: FactionId;
  name: string;
  q: number;
  r: number;
  facing: number; // 0..5 hex directions
  hp: number;
  maxHp: number;
  armor: number;
  shields: number;
  maxShields: number;
  damage: number;
  range: number;
  movePoints: number;
  maxMovePoints: number;
  hasFired: boolean;
  initiative: number;
  empStunnedTurns: number;
  sourceShipId?: string;
  sourceArkId?: string;
  shipClassId?: ShipClassId;
  mineDoctrine?: MineDoctrine;
  isSiege?: boolean;
  isSweeper?: boolean;
  isCarrier?: boolean;
  isStealth?: boolean;
  mineSweepPower?: number;
  siegeMult?: number;
  facingHp?: Record<ArkFacing, { current: number; max: number }>;
  facingArmor?: Record<ArkFacing, number>;
  retreated?: boolean;
}

export interface CombatActionEvent {
  type: 'move' | 'fire' | 'mine_burst' | 'ecm_sweep' | 'damage' | 'destroy' | 'retreat' | 'ark_breach';
  actorUid: string;
  targetUid?: string;
  from?: CombatHex;
  to?: CombatHex;
  amount?: number;
  facingHit?: ArkFacing;
  weaponKind?: 'laser' | 'railgun' | 'mine' | 'ecm';
  shieldHit?: boolean;
  hullBreach?: boolean;
  message: string;
}

export interface CombatState {
  id: string;
  systemId: string;
  systemName: string;
  attackerFactionId: FactionId;
  defenderFactionId: FactionId;
  attackerFleetIds: string[];
  defenderFleetIds: string[];
  defenderArkId: string | null;
  attackerArkId: string | null;
  round: number;
  phase: 'player_turn' | 'ai_turn' | 'mine_phase' | 'resolved';
  units: CombatUnit[];
  selectedUnitUid: string | null;
  turnOrder: string[];
  activeUnitIndex: number;
  log: string[];
  recentEvents: CombatActionEvent[];
  winnerFactionId: FactionId | null;
  salvageAlloy: number;
  salvageData: number;
  salvagedTechId: string | null;
  radius: number; // hex grid radius (e.g. 5)
}

export interface VictoryState {
  winnerId: FactionId;
  type: 'supremacy' | 'genesis_beacon' | 'galactic_compact';
  summary: string;
}

export type TutorialStepId =
  | 'survey_map'
  | 'plot_fleet'
  | 'enter_ark'
  | 'weld_module'
  | 'mines_or_drydock'
  | 'pick_tech'
  | 'ask_ai'
  | 'advance_or_skirmish'
  | 'master_combat';

export interface TutorialState {
  active: boolean;
  completed: boolean;
  stepIndex: number;
  homeSystemId: string;
  targetSystemId: string;
  skirmishSystemId: string;
  enemyFactionId: FactionId;
  completedSteps: TutorialStepId[];
  combatActionTaken?: boolean;
  askedAiInCombat?: boolean;
}

export interface GameState {
  version: number;
  seed: number;
  turn: number;
  settings: CampaignSettings;
  systems: StarSystem[];
  factions: Record<FactionId, FactionState>;
  arks: Ark[];
  fleets: Fleet[];
  selectedSystemId: string | null;
  selectedArkId: string | null;
  selectedFleetId: string | null;
  activeCombat: CombatState | null;
  pendingCommsFactionId: FactionId | null;
  councilTurnsUntilVote: number;
  log: GameLogEntry[];
  victory: VictoryState | null;
  demoMode?: boolean;
  tutorial?: TutorialState;
}
