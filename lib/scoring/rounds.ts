import type { GraphMatch, ScoreLeague, SeriesFormat } from "../bracket/engine";

function championshipMatch<T extends { id: string; round: string; bracket?: string; nextMatchId: string | null }>(
  matches: T[],
): T | undefined {
  return (
    matches.find((match) => match.bracket === "grand_final" || match.round === "grand_final") ??
    matches.find((match) => match.round === "final" && !match.nextMatchId) ??
    matches.find((match) => match.round === "final") ??
    matches.find((match) => !match.nextMatchId)
  );
}

function pointsForGraphMatch(league: ScoreLeague, match: { points: number | null; round: string }): number {
  if (match.points != null && Number.isFinite(match.points)) return match.points;
  if (match.round === "quarterfinal") return league.points_quarterfinal;
  if (match.round === "semifinal") return league.points_semifinal;
  if (match.round === "final") return league.points_final;
  return league.points_quarterfinal;
}

export type ScoringMode = "classic" | "double_elimination" | "custom";

export type ScoringLeague = ScoreLeague & {
  scoring_mode?: ScoringMode | null;
  format?: string | null;
  status?: string;
  submissions_locked?: boolean;
  lock_at?: string | null;
};

export type ScoringRound = {
  key: string;
  bracket: string;
  round: string;
  matchCount: number;
  seriesFormat: SeriesFormat | "mixed";
  points: number;
  mixedPoints: boolean;
  matchIds: string[];
};

export function usesDoubleEliminationScoring(league: {
  scoring_mode?: string | null;
  format?: string | null;
}): boolean {
  return (
    league.scoring_mode === "double_elimination" ||
    (league.scoring_mode === "custom" && league.format === "double_elimination")
  );
}

export function usesMatchScoring(league: {
  scoring_mode?: string | null;
  format?: string | null;
}): boolean {
  return usesDoubleEliminationScoring(league) || league.scoring_mode === "custom";
}

export function awardsChampionBonus(league: {
  scoring_mode?: string | null;
  format?: string | null;
}): boolean {
  if (league.scoring_mode === "double_elimination") return false;
  if (league.scoring_mode === "custom" && league.format === "double_elimination") return false;
  return true;
}

export function activeScoringLabel(league: {
  scoring_mode?: string | null;
  format?: string | null;
  team_count?: number | null;
}): string {
  if (league.scoring_mode == null) {
    if (league.format === "single_elimination" && league.team_count === 8) return "Classic 8-Team";
    return "Original";
  }
  if (league.scoring_mode === "classic" || (league.format === "single_elimination" && league.team_count === 8 && league.scoring_mode !== "custom")) {
    return "Classic 8-Team";
  }
  if (league.scoring_mode === "double_elimination" || (league.format === "double_elimination" && league.team_count === 16 && league.scoring_mode !== "custom")) {
    return "16-Team Double Elimination";
  }
  if (league.format === "double_elimination") return "Double Elimination";
  return "Round-based";
}

export function defaultScoringMode(teamCount: number, format: string | null | undefined): ScoringMode {
  if (format === "single_elimination" && teamCount === 8) return "classic";
  if (format === "double_elimination" && teamCount === 16) return "double_elimination";
  return "custom";
}

export function scoringLocked(
  league: {
    status?: string;
    submissions_locked?: boolean;
    lock_at?: string | null;
  },
  now = new Date(),
): boolean {
  if (league.status === "archived" || league.status === "completed") return true;
  if (league.status === "draft") return false;
  if (league.submissions_locked) return true;
  if (league.lock_at && new Date(league.lock_at) <= now) return true;
  return false;
}

export function scoringWriteError(
  league: {
    status?: string;
    submissions_locked?: boolean;
    lock_at?: string | null;
  },
  now = new Date(),
): string | null {
  if (league.status === "archived") {
    return "This tournament is archived. Restore it before making changes. Restoring does not unlock predictions.";
  }
  if (scoringLocked(league, now)) {
    return "Scoring is locked because predictions are closed.";
  }
  return null;
}

function roundKey(match: Pick<GraphMatch, "bracket" | "roundNumber">): string {
  return `${match.bracket}:${match.roundNumber}`;
}

function lowerQuarterfinalRound(matches: GraphMatch[]): number | null {
  const lowers = matches.filter((match) => match.bracket === "lower");
  const rounds = [...new Set(lowers.map((match) => match.roundNumber))].sort((a, b) => a - b);
  const withTwo = rounds.filter(
    (round) => lowers.filter((match) => match.roundNumber === round).length === 2,
  );
  return withTwo.length ? withTwo[withTwo.length - 1] : null;
}

export function scoringRoundLabel(match: GraphMatch, matches: GraphMatch[]): string {
  if (match.bracket === "grand_final" || match.round === "grand_final") return "Grand Final";
  if (match.round === "quarterfinal") return "Quarterfinals";
  if (match.round === "semifinal") return "Semifinals";
  if (match.round === "final") return "Final";

  const same = matches.filter((item) => item.bracket === match.bracket);
  const maxRound = Math.max(...same.map((item) => item.roundNumber));
  if (match.bracket === "lower") {
    if (match.roundNumber === maxRound) return "Lower Final";
    if (match.roundNumber === maxRound - 1 && maxRound >= 3) return "Lower Semifinals";
    if (match.roundNumber === maxRound - 2 && maxRound >= 4) return "Lower Quarterfinals";
    return `Lower Round ${match.roundNumber}`;
  }
  if (match.roundNumber === maxRound) return "Upper Final";
  if (match.roundNumber === maxRound - 1 && maxRound >= 3) return "Upper Semifinals";
  if (match.roundNumber === maxRound - 2 && maxRound >= 4) return "Upper Quarterfinals";
  return `Upper Round ${match.roundNumber}`;
}

function effectivePoints(match: GraphMatch, matches: GraphMatch[], league: ScoringLeague): number {
  if (usesDoubleEliminationScoring(league)) {
    return match.points ?? doubleEliminationPoints(match, matches);
  }
  if (usesMatchScoring(league)) return match.points ?? 0;
  return pointsForGraphMatch(league, match);
}

export function scoringRounds(matches: GraphMatch[], league: ScoringLeague): ScoringRound[] {
  const groups = new Map<string, GraphMatch[]>();
  const order: string[] = [];
  const sorted = [...matches].sort((a, b) => {
    const rank = (match: GraphMatch) =>
      match.bracket === "upper" ? 0 : match.bracket === "lower" ? 1 : 2;
    return rank(a) - rank(b) || a.roundNumber - b.roundNumber || a.slot - b.slot;
  });
  for (const match of sorted) {
    const key = roundKey(match);
    if (!groups.has(key)) {
      groups.set(key, []);
      order.push(key);
    }
    groups.get(key)!.push(match);
  }

  const rounds = order.map((key) => {
    const group = groups.get(key)!;
    const points = group.map((match) => effectivePoints(match, matches, league));
    const formats = new Set(group.map((match) => match.seriesFormat));
    return {
      key,
      bracket: group[0].bracket === "grand_final" ? "Grand Final" : group[0].bracket === "lower" ? "Lower" : "Upper",
      round: scoringRoundLabel(group[0], matches),
      matchCount: group.length,
      seriesFormat: formats.size === 1 ? group[0].seriesFormat : ("mixed" as const),
      points: points[0] ?? 0,
      mixedPoints: points.some((value) => value !== points[0]),
      matchIds: group.map((match) => match.id),
    };
  });

  if (awardsChampionBonus(league)) {
    rounds.push({
      key: "champion",
      bracket: "Champion",
      round: "Champion",
      matchCount: 1,
      seriesFormat: "bo3",
      points: league.points_champion,
      mixedPoints: false,
      matchIds: [],
    });
  }
  return rounds;
}

export function maximumScore(matches: GraphMatch[], league: ScoringLeague): number {
  const matchPoints = matches.reduce((sum, match) => sum + effectivePoints(match, matches, league), 0);
  return matchPoints + (awardsChampionBonus(league) ? league.points_champion : 0);
}

export function doubleEliminationPoints(match: GraphMatch, matches: GraphMatch[]): number {
  if (match.bracket === "grand_final" || match.round === "grand_final") return 10;
  const same = matches.filter((item) => item.bracket === match.bracket);
  const maxRound = Math.max(...same.map((item) => item.roundNumber));
  if (match.bracket === "lower") {
    if (match.roundNumber === maxRound) return 6;
    return match.roundNumber;
  }
  if (match.roundNumber === maxRound) return 6;
  if (match.roundNumber === maxRound - 1 && maxRound >= 3) return 3;
  if (match.roundNumber === maxRound - 2 && maxRound >= 4) return 2;
  return 1;
}

export function defaultDoubleSeries(match: GraphMatch, matches: GraphMatch[]): SeriesFormat {
  if (match.bracket === "grand_final" || match.round === "grand_final") return "bo5";
  const same = matches.filter((item) => item.bracket === match.bracket);
  const maxRound = Math.max(...same.map((item) => item.roundNumber));
  if (match.bracket === "upper" && match.roundNumber === maxRound) return "bo5";
  const quarterfinal = lowerQuarterfinalRound(matches);
  if (match.bracket === "lower" && quarterfinal != null && match.roundNumber >= quarterfinal) return "bo5";
  if (match.bracket === "lower" && quarterfinal == null && match.roundNumber === maxRound) return "bo5";
  return "bo3";
}

function classicPoints(match: GraphMatch, matches: GraphMatch[], league: ScoringLeague): number {
  const champion = championshipMatch(matches);
  if (!champion) return league.points_quarterfinal;
  const distance = new Map<string, number>();
  const walk = (id: string, steps: number) => {
    if (distance.has(id)) return;
    distance.set(id, steps);
    for (const item of matches) {
      if (item.nextMatchId === id) walk(item.id, steps + 1);
    }
  };
  walk(champion.id, 0);
  const steps = distance.get(match.id) ?? 2;
  if (steps === 0) return league.points_final;
  if (steps === 1) return league.points_semifinal;
  return league.points_quarterfinal;
}

export function applyScoringPreset(
  matches: GraphMatch[],
  mode: ScoringMode,
  league: ScoringLeague,
): GraphMatch[] {
  return matches.map((match) => {
    if (mode === "double_elimination" || (mode === "custom" && league.format === "double_elimination")) {
      return {
        ...match,
        points: doubleEliminationPoints(match, matches),
      };
    }
    if (mode === "classic" || (mode === "custom" && league.format !== "double_elimination")) {
      return { ...match, points: classicPoints(match, matches, league) };
    }
    return match;
  });
}

export function applyDefaultDoubleSeries(matches: GraphMatch[]): GraphMatch[] {
  return matches.map((match) => ({
    ...match,
    seriesFormat: defaultDoubleSeries(match, matches),
  }));
}

export function preserveRoundPoints(previous: GraphMatch[], next: GraphMatch[]): GraphMatch[] {
  const points = new Map<string, number>();
  for (const match of previous) {
    if (match.points != null) points.set(roundKey(match), match.points);
  }
  const series = new Map<string, SeriesFormat>();
  for (const match of previous) {
    series.set(`${match.bracket}:${match.roundNumber}:${match.slot}`, match.seriesFormat);
  }
  return next.map((match) => ({
    ...match,
    points: points.get(roundKey(match)) ?? match.points,
    seriesFormat: series.get(`${match.bracket}:${match.roundNumber}:${match.slot}`) ?? match.seriesFormat,
  }));
}

export function championshipPoints(matches: GraphMatch[], league: ScoringLeague): number {
  if (!awardsChampionBonus(league)) {
    const final = championshipMatch(matches);
    return final ? effectivePoints(final, matches, league) : 0;
  }
  return league.points_champion;
}
