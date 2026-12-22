export type HallOfFameTournamentResult = {
  leagueId: string;
  slug: string;
  name: string;
  placement: number;
  points: number;
  correct: number;
  eligible: number;
  accuracy: number | null;
  won: boolean;
};

export type HallOfFameEntry = {
  userId: string;
  discordId: string | null;
  username: string;
  avatarUrl: string | null;
  tournamentWins: number;
  correct: number;
  eligible: number;
  accuracy: number | null;
  lifetimePoints: number;
  tournamentsParticipated: number;
  history: HallOfFameTournamentResult[];
};

export type HallOfFamePick = {
  userId: string;
  discordId?: string | null;
  username: string;
  avatarUrl: string | null;
  selections: Record<string, string>;
  score: number;
  rank: number;
};

export type HallOfFameMatch = {
  id: string;
  winnerId: string | null;
};

export type HallOfFameTournament = {
  leagueId: string;
  slug: string;
  name: string;
  status: string;
  matches: HallOfFameMatch[];
  picks: HallOfFamePick[];
};

export function matchAccuracy(correct: number, eligible: number): number | null {
  if (eligible <= 0) return null;
  return (correct / eligible) * 100;
}

export function countCorrectMatchPredictions(
  selections: Record<string, string>,
  matches: HallOfFameMatch[],
): { correct: number; eligible: number } {
  let correct = 0;
  let eligible = 0;
  for (const match of matches) {
    if (!match.winnerId) continue;
    eligible += 1;
    if (selections[match.id] === match.winnerId) correct += 1;
  }
  return { correct, eligible };
}

export function tournamentWinners(picks: Array<{ userId: string; rank: number }>): string[] {
  return picks.filter((pick) => pick.rank === 1).map((pick) => pick.userId);
}

function compareHallOfFame(a: HallOfFameEntry, b: HallOfFameEntry): number {
  return (
    b.tournamentWins - a.tournamentWins ||
    (b.accuracy ?? -1) - (a.accuracy ?? -1) ||
    b.lifetimePoints - a.lifetimePoints ||
    a.username.localeCompare(b.username) ||
    a.userId.localeCompare(b.userId)
  );
}

export function buildHallOfFame(tournaments: HallOfFameTournament[]): HallOfFameEntry[] {
  const archived = new Map<string, HallOfFameTournament>();
  for (const tournament of tournaments) {
    if (tournament.status === "archived") archived.set(tournament.leagueId, tournament);
  }
  const byUser = new Map<string, HallOfFameEntry>();

  for (const tournament of archived.values()) {
    const winners = new Set(tournamentWinners(tournament.picks));
    for (const pick of tournament.picks) {
      const current = byUser.get(pick.userId) ?? {
        userId: pick.userId,
        discordId: pick.discordId ?? null,
        username: pick.username,
        avatarUrl: pick.avatarUrl,
        tournamentWins: 0,
        correct: 0,
        eligible: 0,
        accuracy: null,
        lifetimePoints: 0,
        tournamentsParticipated: 0,
        history: [],
      };
      const scored = countCorrectMatchPredictions(pick.selections, tournament.matches);
      const won = winners.has(pick.userId);
      current.username = pick.username;
      current.avatarUrl = pick.avatarUrl;
      current.discordId = pick.discordId ?? current.discordId;
      current.lifetimePoints += pick.score;
      current.correct += scored.correct;
      current.eligible += scored.eligible;
      current.tournamentsParticipated += 1;
      if (won) current.tournamentWins += 1;
      current.history.push({
        leagueId: tournament.leagueId,
        slug: tournament.slug,
        name: tournament.name,
        placement: pick.rank,
        points: pick.score,
        correct: scored.correct,
        eligible: scored.eligible,
        accuracy: matchAccuracy(scored.correct, scored.eligible),
        won,
      });
      byUser.set(pick.userId, current);
    }
  }

  return [...byUser.values()]
    .map((entry) => ({
      ...entry,
      accuracy: matchAccuracy(entry.correct, entry.eligible),
      history: [...entry.history].sort((a, b) => a.name.localeCompare(b.name)),
    }))
    .filter((entry) => entry.tournamentWins > 0)
    .sort(compareHallOfFame);
}
