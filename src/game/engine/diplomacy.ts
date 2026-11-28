import { FACTIONS } from '../data/factions.ts';
import { TECH_MAP } from '../data/techTree.ts';
import type { FactionId, GameState, TreatyType } from '../types.ts';

export function getRelation(state: GameState, a: FactionId, b: FactionId) {
  return state.factions[a].relations[b];
}

export function setTreaty(state: GameState, a: FactionId, b: FactionId, treaty: TreatyType, trustDelta = 0, msg?: string): void {
  const relA = state.factions[a].relations[b];
  const relB = state.factions[b].relations[a];
  if (!relA || !relB) return;

  relA.treaty = treaty;
  relB.treaty = treaty;
  relA.trust = Math.max(-100, Math.min(100, relA.trust + trustDelta));
  relB.trust = Math.max(-100, Math.min(100, relB.trust + trustDelta));
  relA.lastContactTurn = state.turn;
  relB.lastContactTurn = state.turn;

  const greetingKey =
    treaty === 'war' ? 'war' : relA.trust >= 35 ? 'friendly' : relA.trust <= -25 ? 'hostile' : 'neutral';
  relA.activeMessage = msg ?? FACTIONS[b].greetings[greetingKey];
  relB.activeMessage = msg ?? FACTIONS[a].greetings[greetingKey];
}

export function proposeTreaty(
  state: GameState,
  proposer: FactionId,
  target: FactionId,
  desired: TreatyType
): { accepted: boolean; response: string } {
  const rel = state.factions[proposer].relations[target];
  if (!rel) return { accepted: false, response: 'No hyperspace relay lock.' };

  if (desired === 'war') {
    setTreaty(state, proposer, target, 'war', -45);
    state.log.unshift({
      turn: state.turn,
      category: 'comms',
      text: `WAR DECLARED with ${FACTIONS[target].name}!`,
    });
    return { accepted: true, response: FACTIONS[target].greetings.war };
  }

  const threshold =
    desired === 'non_aggression'
      ? -15
      : desired === 'transit'
        ? 10
        : desired === 'alliance'
          ? 45
          : -30; // peace from war

  if (rel.treaty === 'war' && desired === 'neutral') {
    // Allow peace if trust > -55 or paid tribute
    if (rel.trust >= -55) {
      setTreaty(state, proposer, target, 'neutral', 18, 'A ceasefire suits our shipyards. Hold your fleets back.');
      state.log.unshift({
        turn: state.turn,
        category: 'comms',
        text: `Ceasefire signed with ${FACTIONS[target].name}.`,
      });
      return { accepted: true, response: 'A ceasefire suits our shipyards. Hold your fleets back.' };
    }
    return {
      accepted: false,
      response: 'Too much alloy and crew have been spilled. Send Alloy tribute or break our fleets first.',
    };
  }

  if (rel.trust >= threshold) {
    const bonus = desired === 'alliance' ? 20 : desired === 'transit' ? 12 : 10;
    const text =
      desired === 'alliance'
        ? 'Our Arks will stand together against the frontier. Galactic Compact alliance sealed.'
        : desired === 'transit'
          ? 'Safe passage corridors authorized. Your ships may cross our jump lanes freely.'
          : 'Non-aggression telemetry ratified. Let our harvesters work in peace.';
    setTreaty(state, proposer, target, desired, bonus, text);
    state.log.unshift({
      turn: state.turn,
      category: 'comms',
      text: `${FACTIONS[target].name} ratified ${desired.replace('_', ' ')} treaty.`,
    });
    return { accepted: true, response: text };
  }

  return {
    accepted: false,
    response: `Trust is insufficient (${rel.trust}/${threshold}). Offer Alloy/Flux tribute or swap blueprints first.`,
  };
}

export function sendTribute(state: GameState, from: FactionId, to: FactionId, alloyAmount: number): { ok: boolean; response: string } {
  const fFrom = state.factions[from];
  const fTo = state.factions[to];
  if (fFrom.resources.alloy < alloyAmount) {
    return { ok: false, response: 'Insufficient Alloy reserves.' };
  }
  fFrom.resources.alloy -= alloyAmount;
  fTo.resources.alloy += alloyAmount;
  const gain = Math.round(alloyAmount * 0.28);
  const relA = fFrom.relations[to];
  const relB = fTo.relations[from];
  relA.trust = Math.min(100, relA.trust + gain);
  relB.trust = Math.min(100, relB.trust + gain);
  const msg = `We received your ${alloyAmount} Alloy shipment. Our commanders note your goodwill (+${gain} Trust).`;
  relA.activeMessage = msg;
  state.log.unshift({
    turn: state.turn,
    category: 'comms',
    text: `Dispatched ${alloyAmount} Alloy tribute to ${FACTIONS[to].name} (+${gain} Trust).`,
  });
  return { ok: true, response: msg };
}

export function tradeBlueprints(
  state: GameState,
  from: FactionId,
  to: FactionId,
  offerTechId: string,
  wantTechId: string
): { accepted: boolean; response: string } {
  const fFrom = state.factions[from];
  const fTo = state.factions[to];
  const rel = fFrom.relations[to];

  if (rel.treaty === 'war') {
    return { accepted: false, response: 'We do not trade blueprints while guns are hot.' };
  }
  if (!fFrom.unlockedTechs.includes(offerTechId) || !fTo.unlockedTechs.includes(wantTechId)) {
    return { accepted: false, response: 'Selected blueprint is no longer valid.' };
  }
  const offerTech = TECH_MAP[offerTechId];
  const wantTech = TECH_MAP[wantTechId];
  if (!offerTech || !wantTech) return { accepted: false, response: 'Unknown blueprint.' };

  if (rel.trust < -10 && wantTech.tier > offerTech.tier) {
    return { accepted: false, response: 'That exchange favors you too heavily. Offer an equal tier or build trust.' };
  }

  if (!fFrom.unlockedTechs.includes(wantTechId)) fFrom.unlockedTechs.push(wantTechId);
  fFrom.skippedTechs = fFrom.skippedTechs.filter((id) => id !== wantTechId);
  if (!fTo.unlockedTechs.includes(offerTechId)) fTo.unlockedTechs.push(offerTechId);
  fTo.skippedTechs = fTo.skippedTechs.filter((id) => id !== offerTechId);

  rel.trust = Math.min(100, rel.trust + 12);
  fTo.relations[from].trust = rel.trust;
  const msg = `Blueprint exchange complete: acquired ${offerTech.name}, transmitted ${wantTech.name}.`;
  rel.activeMessage = msg;

  state.log.unshift({
    turn: state.turn,
    category: 'tech',
    text: `Hyperspace Comms trade with ${FACTIONS[to].name}: acquired ${wantTech.name}!`,
  });
  return { accepted: true, response: msg };
}

export function runCouncilVote(state: GameState): { winnerId: FactionId | null; summary: string } {
  const activeFactions = Object.values(state.factions).filter((f) => !f.eliminated);
  if (activeFactions.length < 2) return { winnerId: null, summary: 'No council quorum.' };

  const player = activeFactions.find((f) => f.isPlayer);
  if (!player) return { winnerId: null, summary: 'No active player.' };

  let votesForPlayer = 1;
  let totalVotes = 1;
  for (const other of activeFactions) {
    if (other.id === player.id) continue;
    totalVotes += 1;
    const rel = player.relations[other.id];
    if (rel && (rel.treaty === 'alliance' || rel.trust >= 65)) {
      votesForPlayer += 1;
    }
  }

  if (votesForPlayer >= Math.ceil(totalVotes * 0.67) && totalVotes >= 3) {
    return {
      winnerId: player.id,
      summary: `The Nomad Council voted ${votesForPlayer}/${totalVotes} to ratify your Galactic Compact!`,
    };
  }
  return {
    winnerId: null,
    summary: `Nomad Council session adjourned (${votesForPlayer}/${totalVotes} votes for ${FACTIONS[player.id].name}; need 2/3 majority via Alliances).`,
  };
}
