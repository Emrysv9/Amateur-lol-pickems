import {
  championshipMatch,
  fromDbMatch,
  isLegacyEightTeamBracket,
  matchLabel,
  openingMatchIds,
  predictBracket,
} from "./bracket/engine.ts";
import type { Match, Team } from "./types.ts";

export type CommunityMatchup = {
  id: string;
  round: string;
  slot: number;
  title: string;
  teamAName: string;
  teamBName: string;
  teamALogo: string | null;
  teamBLogo: string | null;
  teamAPercent: number;
  teamBPercent: number;
  teamACount: number;
  teamBCount: number;
  sampleSize: number;
};

export type OwnershipRow = {
  teamId: string;
  name: string;
  logoUrl: string | null;
  count: number;
  percent: number;
};

export type CommunityPickInput = {
  selections: Record<string, string>;
  championTeamId?: string | null;
};

export type CommunityPairingRate = {
  matchId: string;
  teamLowId: string;
  teamHighId: string;
  lowWins: number;
  highWins: number;
  sampleSize: number;
};

export type CommunityPickRates = {
  submissionCount: number;
  matchups: CommunityMatchup[];
  matchRates: CommunityPairingRate[];
  mostPickedChampion: OwnershipRow | null;
  championOwnership: OwnershipRow[];
  finalistOwnership: OwnershipRow[];
  finalFourOwnership: OwnershipRow[];
};

export type DisplayedPairingRate = {
  teamAPercent: number;
  teamBPercent: number;
  sampleSize: number;
};

function teamName(teams: Team[], id: string | null) {
  if (!id) return "TBD";
  return teams.find((t) => t.id === id)?.name ?? "TBD";
}

function teamLogo(teams: Team[], id: string | null) {
  if (!id) return null;
  return teams.find((t) => t.id === id)?.logo_url ?? null;
}

function percents(a: number, b: number): [number, number] {
  const total = a + b;
  if (total === 0) return [0, 0];
  const teamA = Math.round((a / total) * 100);
  return [teamA, 100 - teamA];
}

function orderedPair(teamAId: string, teamBId: string): [string, string] {
  return teamAId < teamBId ? [teamAId, teamBId] : [teamBId, teamAId];
}

export function lookupDisplayedPairingRate(
  rates: CommunityPairingRate[],
  matchId: string,
  teamAId: string | null,
  teamBId: string | null,
): DisplayedPairingRate | null {
  if (!teamAId || !teamBId || teamAId === teamBId) return null;
  const [teamLowId, teamHighId] = orderedPair(teamAId, teamBId);
  const pairing = rates.find(
    (rate) =>
      rate.matchId === matchId && rate.teamLowId === teamLowId && rate.teamHighId === teamHighId,
  );
  if (!pairing || pairing.sampleSize === 0) {
    return { teamAPercent: 0, teamBPercent: 0, sampleSize: 0 };
  }
  const teamAWins = teamAId === teamLowId ? pairing.lowWins : pairing.highWins;
  const teamBWins = teamBId === teamLowId ? pairing.lowWins : pairing.highWins;
  const [teamAPercent, teamBPercent] = percents(teamAWins, teamBWins);
  return { teamAPercent, teamBPercent, sampleSize: pairing.sampleSize };
}

export function computeMatchCommunityRates(
  matches: Match[],
  picks: CommunityPickInput[],
): CommunityPairingRate[] {
  const graph = matches.map((match) => fromDbMatch(match));
  const counts = new Map<string, CommunityPairingRate>();

  for (const pick of picks) {
    const predicted = predictBracket(graph, pick.selections);
    for (const match of graph) {
      const slot = predicted.slots.get(match.id);
      const teamAId = slot?.teamAId ?? null;
      const teamBId = slot?.teamBId ?? null;
      const winnerId = pick.selections[match.id] ?? slot?.winnerId ?? null;
      if (!teamAId || !teamBId || teamAId === teamBId) continue;
      if (winnerId !== teamAId && winnerId !== teamBId) continue;
      const [teamLowId, teamHighId] = orderedPair(teamAId, teamBId);
      const key = `${match.id}:${teamLowId}:${teamHighId}`;
      const current = counts.get(key) ?? {
        matchId: match.id,
        teamLowId,
        teamHighId,
        lowWins: 0,
        highWins: 0,
        sampleSize: 0,
      };
      if (winnerId === teamLowId) current.lowWins += 1;
      else current.highWins += 1;
      current.sampleSize += 1;
      counts.set(key, current);
    }
  }

  return [...counts.values()];
}

function byRound(matches: Match[]) {
  const qf = matches
    .filter((m) => m.round === "quarterfinal")
    .sort((a, b) => a.slot - b.slot);
  const sf = matches
    .filter((m) => m.round === "semifinal")
    .sort((a, b) => a.slot - b.slot);
  const finals = matches
    .filter((m) => m.round === "final")
    .sort((a, b) => a.slot - b.slot);
  return { qf, sf, finals };
}

function ownershipRows(
  teams: Team[],
  submissionCount: number,
  idsPerPick: (string | null | undefined)[][],
): OwnershipRow[] {
  const counts = new Map<string, number>();
  for (const ids of idsPerPick) {
    const unique = new Set(ids.filter((id): id is string => Boolean(id)));
    for (const id of unique) {
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }

  return [...counts.entries()]
    .map(([teamId, count]) => ({
      teamId,
      name: teamName(teams, teamId),
      logoUrl: teamLogo(teams, teamId),
      count,
      percent:
        submissionCount === 0 ? 0 : Math.round((count / submissionCount) * 100),
    }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

export function computeCommunityPickRates(
  matches: Match[],
  teams: Team[],
  picks: CommunityPickInput[],
): CommunityPickRates {
  if (!isLegacyEightTeamBracket(matches)) {
    return computeFlexibleRates(matches, teams, picks);
  }
  const { qf, sf, finals } = byRound(matches);
  const matchups: CommunityMatchup[] = [];
  const finalMatch = finals[0];

  for (const match of qf) {
    if (!match.team_a_id || !match.team_b_id) continue;
    let aWins = 0;
    let bWins = 0;
    for (const pick of picks) {
      const winner = pick.selections[match.id];
      if (winner === match.team_a_id) aWins += 1;
      else if (winner === match.team_b_id) bWins += 1;
    }
    const [teamAPercent, teamBPercent] = percents(aWins, bWins);
    matchups.push({
      id: match.id,
      round: "quarterfinal",
      slot: match.slot,
      title: `QF ${match.slot}`,
      teamAName: teamName(teams, match.team_a_id),
      teamBName: teamName(teams, match.team_b_id),
      teamALogo: teamLogo(teams, match.team_a_id),
      teamBLogo: teamLogo(teams, match.team_b_id),
      teamAPercent,
      teamBPercent,
      teamACount: aWins,
      teamBCount: bWins,
      sampleSize: aWins + bWins,
    });
  }

  const championOwnership = ownershipRows(
    teams,
    picks.length,
    picks.map((pick) => [
      pick.championTeamId || (finalMatch ? pick.selections[finalMatch.id] : null),
    ]),
  );

  const finalistOwnership = ownershipRows(
    teams,
    picks.length,
    picks.map((pick) => sf.map((match) => pick.selections[match.id])),
  );

  const finalFourOwnership = ownershipRows(
    teams,
    picks.length,
    picks.map((pick) => qf.map((match) => pick.selections[match.id])),
  );

  return {
    submissionCount: picks.length,
    matchups,
    matchRates: computeMatchCommunityRates(matches, picks),
    mostPickedChampion: championOwnership[0] ?? null,
    championOwnership,
    finalistOwnership,
    finalFourOwnership,
  };
}

function computeFlexibleRates(
  matches: Match[],
  teams: Team[],
  picks: CommunityPickInput[],
): CommunityPickRates {
  const graph = matches.map((match) => fromDbMatch(match));
  const openings = openingMatchIds(graph);
  const labels = new Map(graph.map((match) => [match.id, matchLabel(match, graph)]));
  const matchups: CommunityMatchup[] = [];

  for (const match of graph) {
    if (!openings.has(match.id) || !match.teamAId || !match.teamBId) continue;
    let aWins = 0;
    let bWins = 0;
    for (const pick of picks) {
      const winner = pick.selections[match.id];
      if (winner === match.teamAId) aWins += 1;
      else if (winner === match.teamBId) bWins += 1;
    }
    const [teamAPercent, teamBPercent] = percents(aWins, bWins);
    matchups.push({
      id: match.id,
      round: match.round,
      slot: match.slot,
      title: labels.get(match.id) ?? "Match",
      teamAName: teamName(teams, match.teamAId),
      teamBName: teamName(teams, match.teamBId),
      teamALogo: teamLogo(teams, match.teamAId),
      teamBLogo: teamLogo(teams, match.teamBId),
      teamAPercent,
      teamBPercent,
      teamACount: aWins,
      teamBCount: bWins,
      sampleSize: aWins + bWins,
    });
  }

  const champion = championshipMatch(graph);
  const finalistSources = graph.filter((match) => match.nextMatchId === champion?.id);
  const finalistIds = new Set(finalistSources.map((match) => match.id));
  const semiSources = graph.filter((match) => match.nextMatchId && finalistIds.has(match.nextMatchId));

  const championOwnership = ownershipRows(
    teams,
    picks.length,
    picks.map((pick) => [
      pick.championTeamId || (champion ? pick.selections[champion.id] : null),
    ]),
  );
  const finalistOwnership = ownershipRows(
    teams,
    picks.length,
    picks.map((pick) => finalistSources.map((match) => pick.selections[match.id])),
  );
  const finalFourOwnership = ownershipRows(
    teams,
    picks.length,
    picks.map((pick) => semiSources.map((match) => pick.selections[match.id])),
  );

  return {
    submissionCount: picks.length,
    matchups,
    matchRates: computeMatchCommunityRates(matches, picks),
    mostPickedChampion: championOwnership[0] ?? null,
    championOwnership,
    finalistOwnership,
    finalFourOwnership,
  };
}
