export const SUPPORTED_TEAM_COUNTS = [4, 8, 16] as const;

export type TournamentFormat = "single_elimination" | "double_elimination";
export type BracketSide = "upper" | "lower" | "grand_final";
export type SeriesFormat = "bo1" | "bo3" | "bo5";
export type SlotSide = "a" | "b";
export type MatchState = "pending" | "ready" | "completed";

export type PointScale = {
  quarterfinal: number;
  semifinal: number;
  final: number;
};

export type GraphMatch = {
  id: string;
  bracket: BracketSide;
  round: string;
  roundNumber: number;
  slot: number;
  teamAId: string | null;
  teamBId: string | null;
  seedA: number | null;
  seedB: number | null;
  winnerId: string | null;
  nextMatchId: string | null;
  nextSlot: SlotSide | null;
  loserNextMatchId: string | null;
  loserNextSlot: SlotSide | null;
  seriesFormat: SeriesFormat;
  points: number | null;
  manualParticipants: boolean;
  scoreA: number | null;
  scoreB: number | null;
  status: MatchState;
  scheduledAt: string | null;
};

export type BracketIssue = { matchId: string | null; message: string };

export type ApplySuccess = {
  ok: true;
  matches: GraphMatch[];
  clearedMatchIds: string[];
};

export type ApplyFailure = {
  ok: false;
  error: string;
  needsConfirmation?: boolean;
  clearedMatchIds?: string[];
  matches?: GraphMatch[];
};

type MakeInput = {
  id: string;
  bracket: BracketSide;
  round: string;
  roundNumber: number;
  slot: number;
  seriesFormat: SeriesFormat;
  nextMatchId?: string | null;
  nextSlot?: SlotSide | null;
  loserNextMatchId?: string | null;
  loserNextSlot?: SlotSide | null;
  seedA?: number | null;
  seedB?: number | null;
};

export function seedOrder(teamCount: number): number[] {
  let positions = [1];
  let size = 1;
  while (size < teamCount) {
    const next: number[] = [];
    for (const seed of positions) next.push(seed, size * 2 + 1 - seed);
    positions = next;
    size *= 2;
  }
  return positions;
}

export function generateBracket(input: {
  format: TournamentFormat;
  teamCount: number;
  seriesFormat: SeriesFormat;
  points: PointScale;
}): GraphMatch[] {
  if (!SUPPORTED_TEAM_COUNTS.includes(input.teamCount as (typeof SUPPORTED_TEAM_COUNTS)[number])) {
    throw new Error("Team count must be 4, 8, or 16.");
  }
  const built =
    input.format === "double_elimination"
      ? generateDouble(input.teamCount, input.seriesFormat)
      : input.teamCount === 8
        ? generateLegacyEight(input.seriesFormat)
        : generateSingle(input.teamCount, input.seriesFormat);
  assignPoints(built, input.points);
  return sortMatches(built);
}

export function withTeams(
  matches: GraphMatch[],
  teams: Array<{ id: string; seed: number | null }>,
): GraphMatch[] {
  const bySeed = new Map<number, string>();
  for (const team of teams) {
    if (team.seed != null) bySeed.set(team.seed, team.id);
  }
  return matches.map((match) => {
    if (match.seedA == null || match.seedB == null) return { ...match };
    const teamAId = bySeed.get(match.seedA) ?? null;
    const teamBId = bySeed.get(match.seedB) ?? null;
    return {
      ...match,
      teamAId,
      teamBId,
      status: teamAId && teamBId ? "ready" : "pending",
    };
  });
}

export function assignMatchIds(
  matches: GraphMatch[],
  newId: (currentId: string) => string,
): GraphMatch[] {
  const map = new Map(matches.map((match) => [match.id, newId(match.id)]));
  return matches.map((match) => ({
    ...match,
    id: map.get(match.id) ?? match.id,
    nextMatchId: match.nextMatchId ? (map.get(match.nextMatchId) ?? null) : null,
    loserNextMatchId: match.loserNextMatchId
      ? (map.get(match.loserNextMatchId) ?? null)
      : null,
  }));
}

export function buildDraftPlan(input: {
  name: string;
  description: string | null;
  teamCount: number;
  format: TournamentFormat;
  lockAt: string | null;
  startsAt: string | null;
  endsAt: string | null;
  seriesFormat: SeriesFormat;
  points: PointScale & { champion: number };
}) {
  const matches = generateBracket({
    format: input.format,
    teamCount: input.teamCount,
    seriesFormat: input.seriesFormat,
    points: input.points,
  });
  return {
    league: {
      name: input.name,
      description: input.description,
      is_active: false as const,
      status: "draft" as const,
      format: input.format,
      team_count: input.teamCount,
      lock_at: input.lockAt,
      starts_at: input.startsAt,
      ends_at: input.endsAt,
      submissions_locked: false,
      default_series_format: input.seriesFormat,
      published_at: null,
      points_quarterfinal: input.points.quarterfinal,
      points_semifinal: input.points.semifinal,
      points_final: input.points.final,
      points_champion: input.points.champion,
    },
    teams: Array.from({ length: input.teamCount }, (_, index) => ({
      name: `Team ${index + 1}`,
      seed: index + 1,
    })),
    matches,
  };
}

export function confirmStructuralChange(input: {
  published: boolean;
  pickCount: number;
  confirm: string | null;
  token: "REGENERATE" | "APPLY";
}): { ok: true } | { ok: false; needsConfirmation: true; error: string } {
  if (!input.published && input.pickCount === 0) return { ok: true };
  if (input.confirm === input.token) return { ok: true };
  const predictions =
    input.pickCount === 1 ? "1 saved prediction" : `${input.pickCount} saved predictions`;
  const kept = `${predictions} stay in the database and will not be deleted.`;
  const detail =
    input.token === "REGENERATE"
      ? `${kept} Rebuilding replaces the matches, so those picks will no longer line up with the new bracket.`
      : kept;
  return {
    ok: false,
    needsConfirmation: true,
    error: `Type ${input.token} to continue. ${detail}`,
  };
}

export function applyResult(
  matches: GraphMatch[],
  matchId: string,
  winnerId: string | null,
): ApplySuccess | ApplyFailure {
  const byId = new Map(matches.map((match) => [match.id, { ...match }]));
  const current = byId.get(matchId);
  if (!current) return { ok: false, error: "Match not found." };
  if (winnerId && winnerId !== current.teamAId && winnerId !== current.teamBId) {
    return { ok: false, error: "Winner must be one of the two teams." };
  }

  const cleared: string[] = [];

  const move = (targetId: string | null, slot: SlotSide | null, next: string | null) => {
    if (!targetId || !slot) return;
    const target = byId.get(targetId);
    if (!target || target.manualParticipants) return;
    const key = slot === "a" ? "teamAId" : "teamBId";
    const winnerBefore = target.winnerId;
    target[key] = next;
    if (!winnerBefore) {
      target.status = target.teamAId && target.teamBId ? "ready" : "pending";
      return;
    }
    const stillPlaying =
      winnerBefore === target.teamAId || winnerBefore === target.teamBId;
    if (stillPlaying) return;
    cleared.push(target.id);
    target.winnerId = null;
    target.scoreA = null;
    target.scoreB = null;
    target.status = target.teamAId && target.teamBId ? "ready" : "pending";
    move(target.nextMatchId, target.nextSlot, null);
    move(target.loserNextMatchId, target.loserNextSlot, null);
  };

  current.winnerId = winnerId;
  if (!winnerId) {
    current.scoreA = null;
    current.scoreB = null;
  }
  current.status = winnerId
    ? "completed"
    : current.teamAId && current.teamBId
      ? "ready"
      : "pending";
  move(current.nextMatchId, current.nextSlot, winnerId);
  move(current.loserNextMatchId, current.loserNextSlot, opponent(current, winnerId));

  const openTeams = new Map<string, string>();
  for (const match of byId.values()) {
    if (match.teamAId && match.teamAId === match.teamBId) {
      return { ok: false, error: "A team would play itself." };
    }
    if (match.winnerId) continue;
    for (const teamId of [match.teamAId, match.teamBId]) {
      if (!teamId) continue;
      if (openTeams.has(teamId)) {
        return {
          ok: false,
          error: "That result would place a team in two unfinished matches.",
        };
      }
      openTeams.set(teamId, match.id);
    }
  }

  return {
    ok: true,
    matches: sortMatches([...byId.values()]),
    clearedMatchIds: [...new Set(cleared)],
  };
}

export function commitResult(
  matches: GraphMatch[],
  matchId: string,
  winnerId: string | null,
  confirmDownstream: boolean,
): ApplySuccess | ApplyFailure {
  const preview = applyResult(matches, matchId, winnerId);
  if (!preview.ok) return preview;
  if (preview.clearedMatchIds.length > 0 && !confirmDownstream) {
    return {
      ok: false,
      needsConfirmation: true,
      clearedMatchIds: preview.clearedMatchIds,
      matches: preview.matches,
      error: "Downstream matches already have results. Confirm to clear them.",
    };
  }
  return preview;
}

export type PredictedSlot = {
  teamAId: string | null;
  teamBId: string | null;
  winnerId: string | null;
  loserId: string | null;
};

export function predictBracket(
  matches: GraphMatch[],
  selections: Record<string, string>,
): { slots: Map<string, PredictedSlot>; cleanedSelections: Record<string, string> } {
  const incoming = new Map<
    string,
    Array<{ slot: SlotSide; from: string; via: "winner" | "loser" }>
  >();
  for (const match of matches) {
    if (match.nextMatchId && match.nextSlot) {
      const list = incoming.get(match.nextMatchId) ?? [];
      list.push({ slot: match.nextSlot, from: match.id, via: "winner" });
      incoming.set(match.nextMatchId, list);
    }
    if (match.loserNextMatchId && match.loserNextSlot) {
      const list = incoming.get(match.loserNextMatchId) ?? [];
      list.push({ slot: match.loserNextSlot, from: match.id, via: "loser" });
      incoming.set(match.loserNextMatchId, list);
    }
  }

  const resolved = new Map<string, PredictedSlot>();
  const pending = new Set(matches.map((match) => match.id));
  let guard = 0;
  while (pending.size > 0 && guard < matches.length + 2) {
    guard += 1;
    let progressed = false;
    for (const id of [...pending]) {
      const feeders = incoming.get(id) ?? [];
      if (feeders.some((feeder) => !resolved.has(feeder.from))) continue;
      const match = matches.find((item) => item.id === id);
      if (!match) {
        pending.delete(id);
        continue;
      }
      let teamAId = feeders.some((feeder) => feeder.slot === "a") ? null : match.teamAId;
      let teamBId = feeders.some((feeder) => feeder.slot === "b") ? null : match.teamBId;
      for (const feeder of feeders) {
        const source = resolved.get(feeder.from);
        const teamId = feeder.via === "winner" ? source?.winnerId ?? null : source?.loserId ?? null;
        if (feeder.slot === "a") teamAId = teamId;
        else teamBId = teamId;
      }
      const pick = selections[id] ?? null;
      const winnerId =
        teamAId && teamBId && teamAId !== teamBId && (pick === teamAId || pick === teamBId)
          ? pick
          : null;
      const loserId = winnerId ? (winnerId === teamAId ? teamBId : teamAId) : null;
      resolved.set(id, { teamAId, teamBId, winnerId, loserId });
      pending.delete(id);
      progressed = true;
    }
    if (!progressed) break;
  }

  const cleanedSelections: Record<string, string> = {};
  for (const [id, slot] of resolved) {
    if (slot.winnerId) cleanedSelections[id] = slot.winnerId;
  }
  return { slots: resolved, cleanedSelections };
}

export function predictionProgress(matches: GraphMatch[], selections: Record<string, string>) {
  const predicted = predictBracket(matches, selections);
  const missing = matches
    .filter((match) => !predicted.cleanedSelections[match.id])
    .map((match) => match.id);
  const champion = championshipMatch(matches);
  return {
    predicted,
    filled: matches.length - missing.length,
    total: matches.length,
    missing,
    championTeamId: champion ? predicted.cleanedSelections[champion.id] ?? null : null,
    complete: missing.length === 0 && Boolean(champion),
  };
}

export function validateBracket(matches: GraphMatch[]): BracketIssue[] {
  const issues: BracketIssue[] = [];
  const byId = new Map<string, GraphMatch>();
  for (const match of matches) {
    if (byId.has(match.id)) {
      issues.push({ matchId: match.id, message: "Duplicate match id." });
    }
    byId.set(match.id, match);
  }

  const slotOwners = new Map<string, string>();
  for (const match of matches) {
    const links: Array<[string | null, SlotSide | null, string]> = [
      [match.nextMatchId, match.nextSlot, "winner"],
      [match.loserNextMatchId, match.loserNextSlot, "loser"],
    ];
    for (const [targetId, slot, kind] of links) {
      if (targetId && !slot) {
        issues.push({ matchId: match.id, message: `${kind} link is missing a slot.` });
      }
      if (!targetId && slot) {
        issues.push({ matchId: match.id, message: `${kind} slot is missing a match.` });
      }
      if (!targetId || !slot) continue;
      if (targetId === match.id) {
        issues.push({ matchId: match.id, message: "A match cannot advance into itself." });
        continue;
      }
      if (!byId.has(targetId)) {
        issues.push({ matchId: match.id, message: `${kind} link points at a missing match.` });
        continue;
      }
      const key = `${targetId}:${slot}`;
      const owner = slotOwners.get(key);
      if (owner) {
        issues.push({
          matchId: match.id,
          message: "Two matches advance into the same slot.",
        });
      } else {
        slotOwners.set(key, match.id);
      }
    }
    if (match.bracket === "grand_final" && match.loserNextMatchId) {
      issues.push({
        matchId: match.id,
        message: "Grand Final has no loser bracket and no reset match.",
      });
    }
    if (match.teamAId && match.teamAId === match.teamBId) {
      issues.push({ matchId: match.id, message: "A team cannot play itself." });
    }
    if (
      match.winnerId &&
      match.winnerId !== match.teamAId &&
      match.winnerId !== match.teamBId
    ) {
      issues.push({ matchId: match.id, message: "Winner is not one of the participants." });
    }
  }

  if (hasCycle(matches)) {
    issues.push({ matchId: null, message: "Bracket links contain a cycle." });
  }

  const openTeams = new Map<string, string>();
  for (const match of matches) {
    if (match.winnerId) continue;
    for (const teamId of [match.teamAId, match.teamBId]) {
      if (!teamId) continue;
      const prior = openTeams.get(teamId);
      if (prior && prior !== match.id) {
        issues.push({
          matchId: match.id,
          message: "A team is in two unfinished matches.",
        });
      } else {
        openTeams.set(teamId, match.id);
      }
    }
  }

  const losses = new Map<string, { count: number; eliminated: boolean }>();
  for (const match of matches) {
    if (!match.winnerId) continue;
    const loser = opponent(match, match.winnerId);
    if (!loser) continue;
    const info = losses.get(loser) ?? { count: 0, eliminated: false };
    info.count += 1;
    if (!match.loserNextMatchId) info.eliminated = true;
    losses.set(loser, info);
  }
  for (const match of matches) {
    if (match.winnerId) continue;
    for (const teamId of [match.teamAId, match.teamBId]) {
      if (!teamId) continue;
      const info = losses.get(teamId);
      if (info && (info.count >= 2 || info.eliminated)) {
        issues.push({
          matchId: match.id,
          message: "An eliminated team is still in an unfinished match.",
        });
      }
    }
  }

  return issues;
}

export function isLegacyEightTeamBracket(
  matches: Array<{
    round: string;
    loserNextMatchId?: string | null;
    loser_next_match_id?: string | null;
  }>,
): boolean {
  if (matches.length !== 7) return false;
  if (matches.some((match) => match.loserNextMatchId || match.loser_next_match_id)) {
    return false;
  }
  const quarterfinals = matches.filter((match) => match.round === "quarterfinal").length;
  const semifinals = matches.filter((match) => match.round === "semifinal").length;
  const finals = matches.filter((match) => match.round === "final").length;
  return quarterfinals === 4 && semifinals === 2 && finals === 1;
}

export function openingMatchIds(matches: GraphMatch[]): Set<string> {
  const fed = new Set<string>();
  for (const match of matches) {
    if (match.nextMatchId) fed.add(match.nextMatchId);
    if (match.loserNextMatchId) fed.add(match.loserNextMatchId);
  }
  return new Set(matches.filter((match) => !fed.has(match.id)).map((match) => match.id));
}

export function matchLabel(match: GraphMatch, matches: GraphMatch[]): string {
  if (match.bracket === "grand_final" || match.round === "grand_final") return "Grand Final";
  if (match.round === "quarterfinal") return `Quarterfinal ${match.slot}`;
  if (match.round === "semifinal") return `Semifinal ${match.slot}`;
  if (match.round === "final") return "Final";
  const same = matches.filter((item) => item.bracket === match.bracket);
  const maxRound = Math.max(...same.map((item) => item.roundNumber));
  const prefix = match.bracket === "lower" ? "Lower" : "Upper";
  const peers = same.filter((item) => item.roundNumber === match.roundNumber).length;
  if (match.roundNumber === maxRound) return match.bracket === "lower" ? "Lower Final" : "Upper Final";
  if (match.roundNumber === maxRound - 1 && maxRound >= 3) {
    return peers > 1 ? `${prefix} Semifinal ${match.slot}` : `${prefix} Semifinal`;
  }
  if (match.roundNumber === maxRound - 2 && maxRound >= 4) {
    return peers > 1 ? `${prefix} Quarterfinal ${match.slot}` : `${prefix} Quarterfinal`;
  }
  return peers > 1 ? `${prefix} Round ${match.roundNumber} · ${match.slot}` : `${prefix} Round ${match.roundNumber}`;
}

export function seriesLabel(format: SeriesFormat): string {
  if (format === "bo1") return "BO1";
  if (format === "bo5") return "BO5";
  return "BO3";
}

export type ScoreLeague = {
  points_quarterfinal: number;
  points_semifinal: number;
  points_final: number;
  points_champion: number;
  scoring_mode?: "classic" | "double_elimination" | "custom" | null;
  format?: string | null;
};

function usesDoubleEliminationScoring(league: ScoreLeague): boolean {
  return (
    league.scoring_mode === "double_elimination" ||
    (league.scoring_mode === "custom" && league.format === "double_elimination")
  );
}

function awardsChampionBonus(league: ScoreLeague): boolean {
  if (league.scoring_mode === "double_elimination") return false;
  if (league.scoring_mode === "custom" && league.format === "double_elimination") return false;
  return true;
}

function usesMatchScoring(league: ScoreLeague): boolean {
  return usesDoubleEliminationScoring(league) || league.scoring_mode === "custom";
}

function doubleEliminationDefaultPoints(
  match: { bracket?: string; round: string; roundNumber?: number },
  matches: Array<{ bracket?: string; round: string; roundNumber?: number }>,
): number {
  if (match.bracket === "grand_final" || match.round === "grand_final") return 10;
  const roundNumber = match.roundNumber ?? 1;
  const same = matches.filter((item) => item.bracket === match.bracket);
  const maxRound = Math.max(...same.map((item) => item.roundNumber ?? 1));
  if (match.bracket === "lower") {
    if (roundNumber === maxRound) return 6;
    return roundNumber;
  }
  if (roundNumber === maxRound) return 6;
  if (roundNumber === maxRound - 1 && maxRound >= 3) return 3;
  if (roundNumber === maxRound - 2 && maxRound >= 4) return 2;
  return 1;
}

export type ScoreMatch = {
  id: string;
  round: string;
  roundNumber?: number;
  bracket?: string;
  points: number | null;
  winnerId: string | null;
  nextMatchId: string | null;
};

export function championshipMatch<T extends { id: string; round: string; bracket?: string; nextMatchId: string | null }>(
  matches: T[],
): T | undefined {
  return (
    matches.find((match) => match.bracket === "grand_final" || match.round === "grand_final") ??
    matches.find((match) => match.round === "final" && !match.nextMatchId) ??
    matches.find((match) => match.round === "final") ??
    matches.find((match) => !match.nextMatchId)
  );
}

export function pointsForGraphMatch(
  league: ScoreLeague,
  match: { points: number | null; round: string; roundNumber?: number; bracket?: string },
  matches: Array<{ points: number | null; round: string; roundNumber?: number; bracket?: string }> = [],
): number {
  if (usesDoubleEliminationScoring(league)) {
    if (match.points != null && Number.isFinite(match.points)) return match.points;
    return doubleEliminationDefaultPoints(match, matches.length ? matches : [match]);
  }
  if (usesMatchScoring(league)) return match.points != null && Number.isFinite(match.points) ? match.points : 0;
  if (match.points != null && Number.isFinite(match.points)) return match.points;
  if (match.round === "quarterfinal") return league.points_quarterfinal;
  if (match.round === "semifinal") return league.points_semifinal;
  if (match.round === "final") return league.points_final;
  return league.points_quarterfinal;
}

export function scoreGraph(
  pick: { selections: Record<string, string>; championTeamId: string | null },
  matches: ScoreMatch[],
  league: ScoreLeague,
): number {
  let score = 0;
  for (const match of matches) {
    if (!match.winnerId) continue;
    if (pick.selections[match.id] === match.winnerId) {
      score += pointsForGraphMatch(league, match, matches);
    }
  }
  const final = championshipMatch(matches);
  if (awardsChampionBonus(league) && final?.winnerId && pick.championTeamId === final.winnerId) {
    score += league.points_champion;
  }
  return score;
}

export function countCorrectGraph(
  pick: { selections: Record<string, string>; championTeamId: string | null },
  matches: ScoreMatch[],
  league: ScoreLeague,
): number {
  let correct = 0;
  for (const match of matches) {
    if (!match.winnerId) continue;
    if (pick.selections[match.id] === match.winnerId) correct += 1;
  }
  const final = championshipMatch(matches);
  if (awardsChampionBonus(league) && final?.winnerId && pick.championTeamId === final.winnerId) {
    correct += 1;
  }
  return correct;
}

export function decidedGraphCount(matches: ScoreMatch[], league?: ScoreLeague): number {
  let count = matches.filter((match) => match.winnerId).length;
  const final = championshipMatch(matches);
  if ((!league || awardsChampionBonus(league)) && final?.winnerId) count += 1;
  return count;
}

export type LayoutBox = { id: string; x: number; y: number; width: number; height: number };

export type BracketLayout = {
  boxes: LayoutBox[];
  width: number;
  height: number;
  champion: { x: number; y: number };
  matchWidth: number;
  matchHeight: number;
};

const MATCH_W = 240;
const MATCH_H = 112;
const COL_GAP = 72;
const ROW_GAP = 18;
const SECTION_GAP = 88;
const PAD = 28;

export function layoutBracket(matches: GraphMatch[]): BracketLayout {
  const y = new Map<string, number>();
  const uppers = matches.filter((match) => match.bracket === "upper");
  const lowers = matches.filter((match) => match.bracket === "lower");
  const grand = matches.find((match) => match.bracket === "grand_final");
  const upperRounds = [...new Set(uppers.map((match) => match.roundNumber))].sort((a, b) => a - b);
  const lowerRounds = [...new Set(lowers.map((match) => match.roundNumber))].sort((a, b) => a - b);

  for (const round of upperRounds) {
    const row = uppers
      .filter((match) => match.roundNumber === round)
      .sort((a, b) => a.slot - b.slot);
    row.forEach((match, index) => {
      if (round === upperRounds[0]) {
        y.set(match.id, PAD + index * (MATCH_H + ROW_GAP));
        return;
      }
      const feeders = uppers.filter((item) => item.nextMatchId === match.id && y.has(item.id));
      if (feeders.length >= 2) {
        const top = Math.min(...feeders.map((item) => y.get(item.id) ?? 0));
        const bottom = Math.max(...feeders.map((item) => (y.get(item.id) ?? 0) + MATCH_H));
        y.set(match.id, (top + bottom) / 2 - MATCH_H / 2);
      } else {
        y.set(match.id, PAD + index * (MATCH_H + ROW_GAP));
      }
    });
  }

  const upperBottom = uppers.length
    ? Math.max(...uppers.map((match) => (y.get(match.id) ?? 0) + MATCH_H))
    : PAD;
  const lowerOrigin = upperBottom + SECTION_GAP;

  for (const round of lowerRounds) {
    const row = lowers
      .filter((match) => match.roundNumber === round)
      .sort((a, b) => a.slot - b.slot);
    row.forEach((match, index) => {
      const lowerFeeders = lowers.filter((item) => item.nextMatchId === match.id && y.has(item.id));
      if (lowerFeeders.length >= 2) {
        const top = Math.min(...lowerFeeders.map((item) => y.get(item.id) ?? 0));
        const bottom = Math.max(...lowerFeeders.map((item) => (y.get(item.id) ?? 0) + MATCH_H));
        y.set(match.id, (top + bottom) / 2 - MATCH_H / 2);
        return;
      }
      if (lowerFeeders.length === 1 && round !== lowerRounds[0]) {
        y.set(match.id, y.get(lowerFeeders[0].id) ?? lowerOrigin);
        return;
      }
      const drops = uppers.filter((item) => item.loserNextMatchId === match.id && y.has(item.id));
      if (drops.length > 0 && round === lowerRounds[0]) {
        const top = Math.min(...drops.map((item) => y.get(item.id) ?? 0));
        const bottom = Math.max(...drops.map((item) => (y.get(item.id) ?? 0) + MATCH_H));
        const relative = (top + bottom) / 2 - MATCH_H / 2 - PAD;
        y.set(match.id, lowerOrigin + Math.max(0, relative));
        return;
      }
      y.set(match.id, lowerOrigin + index * (MATCH_H + ROW_GAP) * 2);
    });
  }

  const maxUpper = upperRounds[upperRounds.length - 1] ?? 1;
  const maxLower = lowerRounds[lowerRounds.length - 1] ?? 0;
  const gfColumn = Math.max(maxUpper, maxLower);

  if (grand) {
    const upperFinal = uppers.find((match) => match.roundNumber === maxUpper);
    const lowerFinal = lowers.find((match) => match.roundNumber === maxLower);
    const centers = [upperFinal, lowerFinal]
      .filter((match): match is GraphMatch => Boolean(match && y.has(match.id)))
      .map((match) => (y.get(match.id) ?? 0) + MATCH_H / 2);
    const mid = centers.length
      ? (Math.min(...centers) + Math.max(...centers)) / 2
      : PAD + MATCH_H / 2;
    y.set(grand.id, mid - MATCH_H / 2);
  }

  const xOf = (match: GraphMatch) => {
    if (match.bracket === "grand_final") return PAD + gfColumn * (MATCH_W + COL_GAP);
    return PAD + (match.roundNumber - 1) * (MATCH_W + COL_GAP);
  };

  const boxes = matches.map((match) => ({
    id: match.id,
    x: xOf(match),
    y: y.get(match.id) ?? PAD,
    width: MATCH_W,
    height: MATCH_H,
  }));
  const championSource = grand ?? uppers.find((match) => match.roundNumber === maxUpper);
  const sourceBox = boxes.find((box) => box.id === championSource?.id);
  const champion = sourceBox
    ? { x: sourceBox.x + MATCH_W + COL_GAP, y: sourceBox.y }
    : { x: PAD, y: PAD };
  const width = Math.max(champion.x + MATCH_W, ...boxes.map((box) => box.x + box.width)) + PAD;
  const height = Math.max(champion.y + MATCH_H, ...boxes.map((box) => box.y + box.height)) + PAD;
  return { boxes, width, height, champion, matchWidth: MATCH_W, matchHeight: MATCH_H };
}

export type DbMatchRow = {
  id: string;
  round: string;
  slot: number;
  bracket?: string | null;
  round_number?: number | null;
  team_a_id: string | null;
  team_b_id: string | null;
  winner_id: string | null;
  next_match_id: string | null;
  next_slot: string | null;
  loser_next_match_id?: string | null;
  loser_next_slot?: string | null;
  series_format?: string | null;
  score_a?: number | null;
  score_b?: number | null;
  status?: string | null;
  scheduled_at?: string | null;
  points?: number | null;
  manual_participants?: boolean | null;
};

export function fromDbMatch(row: DbMatchRow): GraphMatch {
  const bracket = row.bracket === "lower" || row.bracket === "grand_final" ? row.bracket : "upper";
  const seriesFormat =
    row.series_format === "bo1" || row.series_format === "bo5" || row.series_format === "bo3"
      ? row.series_format
      : "bo3";
  const status =
    row.status === "ready" || row.status === "completed" || row.status === "pending"
      ? row.status
      : row.winner_id
        ? "completed"
        : row.team_a_id && row.team_b_id
          ? "ready"
          : "pending";
  return {
    id: row.id,
    bracket,
    round: row.round,
    roundNumber: row.round_number ?? fallbackRound(row.round),
    slot: row.slot,
    teamAId: row.team_a_id,
    teamBId: row.team_b_id,
    seedA: null,
    seedB: null,
    winnerId: row.winner_id,
    nextMatchId: row.next_match_id,
    nextSlot: row.next_slot === "a" || row.next_slot === "b" ? row.next_slot : null,
    loserNextMatchId: row.loser_next_match_id ?? null,
    loserNextSlot:
      row.loser_next_slot === "a" || row.loser_next_slot === "b" ? row.loser_next_slot : null,
    seriesFormat,
    points: row.points ?? null,
    manualParticipants: Boolean(row.manual_participants),
    scoreA: row.score_a ?? null,
    scoreB: row.score_b ?? null,
    status,
    scheduledAt: row.scheduled_at ?? null,
  };
}

export function toDbPayload(matches: GraphMatch[]) {
  return matches.map((match) => ({
    id: match.id,
    round: match.round,
    slot: match.slot,
    bracket: match.bracket,
    round_number: match.roundNumber,
    team_a_id: match.teamAId,
    team_b_id: match.teamBId,
    winner_id: match.winnerId,
    next_match_id: match.nextMatchId,
    next_slot: match.nextSlot,
    loser_next_match_id: match.loserNextMatchId,
    loser_next_slot: match.loserNextSlot,
    series_format: match.seriesFormat,
    score_a: match.scoreA,
    score_b: match.scoreB,
    status: match.status,
    scheduled_at: match.scheduledAt,
    points: match.points,
    manual_participants: match.manualParticipants,
  }));
}

function makeMatch(input: MakeInput): GraphMatch {
  return {
    id: input.id,
    bracket: input.bracket,
    round: input.round,
    roundNumber: input.roundNumber,
    slot: input.slot,
    teamAId: null,
    teamBId: null,
    seedA: input.seedA ?? null,
    seedB: input.seedB ?? null,
    winnerId: null,
    nextMatchId: input.nextMatchId ?? null,
    nextSlot: input.nextSlot ?? null,
    loserNextMatchId: input.loserNextMatchId ?? null,
    loserNextSlot: input.loserNextSlot ?? null,
    seriesFormat: input.seriesFormat,
    points: null,
    manualParticipants: false,
    scoreA: null,
    scoreB: null,
    status: "pending",
    scheduledAt: null,
  };
}

function generateLegacyEight(seriesFormat: SeriesFormat): GraphMatch[] {
  const matches = [
    makeMatch({
      id: "F-1",
      bracket: "upper",
      round: "final",
      roundNumber: 3,
      slot: 1,
      seriesFormat,
    }),
    makeMatch({
      id: "SF-1",
      bracket: "upper",
      round: "semifinal",
      roundNumber: 2,
      slot: 1,
      seriesFormat,
      nextMatchId: "F-1",
      nextSlot: "a",
    }),
    makeMatch({
      id: "SF-2",
      bracket: "upper",
      round: "semifinal",
      roundNumber: 2,
      slot: 2,
      seriesFormat,
      nextMatchId: "F-1",
      nextSlot: "b",
    }),
  ];
  const pairings = [
    { slot: 1, seedA: 1, seedB: 8, next: "SF-1", side: "a" as const },
    { slot: 2, seedA: 2, seedB: 7, next: "SF-2", side: "a" as const },
    { slot: 3, seedA: 3, seedB: 6, next: "SF-2", side: "b" as const },
    { slot: 4, seedA: 4, seedB: 5, next: "SF-1", side: "b" as const },
  ];
  for (const pairing of pairings) {
    matches.push(
      makeMatch({
        id: `QF-${pairing.slot}`,
        bracket: "upper",
        round: "quarterfinal",
        roundNumber: 1,
        slot: pairing.slot,
        seriesFormat,
        nextMatchId: pairing.next,
        nextSlot: pairing.side,
        seedA: pairing.seedA,
        seedB: pairing.seedB,
      }),
    );
  }
  return matches;
}

function generateSingle(teamCount: number, seriesFormat: SeriesFormat): GraphMatch[] {
  const rounds = Math.round(Math.log2(teamCount));
  const seeds = seedOrder(teamCount);
  const matches: GraphMatch[] = [];
  for (let round = 1; round <= rounds; round += 1) {
    const count = teamCount / 2 ** round;
    for (let index = 0; index < count; index += 1) {
      const last = round === rounds;
      matches.push(
        makeMatch({
          id: `SE-R${round}-${index + 1}`,
          bracket: "upper",
          round: singleRoundKey(round, rounds),
          roundNumber: round,
          slot: index + 1,
          seriesFormat,
          nextMatchId: last ? null : `SE-R${round + 1}-${Math.floor(index / 2) + 1}`,
          nextSlot: last ? null : index % 2 === 0 ? "a" : "b",
          seedA: round === 1 ? seeds[index * 2] : null,
          seedB: round === 1 ? seeds[index * 2 + 1] : null,
        }),
      );
    }
  }
  return matches;
}

function generateDouble(teamCount: number, seriesFormat: SeriesFormat): GraphMatch[] {
  const upperRounds = Math.round(Math.log2(teamCount));
  const counts = lowerRoundCounts(teamCount);
  const seeds = seedOrder(teamCount);
  const matches: GraphMatch[] = [
    makeMatch({
      id: "GF-1",
      bracket: "grand_final",
      round: "grand_final",
      roundNumber: 1,
      slot: 1,
      seriesFormat,
    }),
  ];

  for (let round = 1; round <= upperRounds; round += 1) {
    const count = teamCount / 2 ** round;
    for (let index = 0; index < count; index += 1) {
      const winner = upperWinnerTarget(round, index, upperRounds);
      const loser = upperLoserTarget(round, index, count);
      matches.push(
        makeMatch({
          id: `UB-R${round}-${index + 1}`,
          bracket: "upper",
          round: `r${round}`,
          roundNumber: round,
          slot: index + 1,
          seriesFormat,
          nextMatchId: winner.id,
          nextSlot: winner.slot,
          loserNextMatchId: loser.id,
          loserNextSlot: loser.slot,
          seedA: round === 1 ? seeds[index * 2] : null,
          seedB: round === 1 ? seeds[index * 2 + 1] : null,
        }),
      );
    }
  }

  counts.forEach((count, roundIndex) => {
    const round = roundIndex + 1;
    for (let index = 0; index < count; index += 1) {
      const winner = lowerWinnerTarget(round, index, counts);
      matches.push(
        makeMatch({
          id: `LB-R${round}-${index + 1}`,
          bracket: "lower",
          round: `r${round}`,
          roundNumber: round,
          slot: index + 1,
          seriesFormat,
          nextMatchId: winner.id,
          nextSlot: winner.slot,
        }),
      );
    }
  });
  return matches;
}

function lowerRoundCounts(teamCount: number): number[] {
  const upperRounds = Math.round(Math.log2(teamCount));
  const rounds = 2 * (upperRounds - 1);
  const counts: number[] = [];
  let count = teamCount / 4;
  for (let round = 1; round <= rounds; round += 1) {
    counts.push(count);
    if (round % 2 === 0) count /= 2;
  }
  return counts;
}

function upperWinnerTarget(round: number, index: number, upperRounds: number) {
  if (round === upperRounds) return { id: "GF-1", slot: "a" as const };
  return {
    id: `UB-R${round + 1}-${Math.floor(index / 2) + 1}`,
    slot: (index % 2 === 0 ? "a" : "b") as SlotSide,
  };
}

// Upper round 1 losers meet in Lower Round 1. Later upper losers cross into the
// other match of the pair so they do not immediately replay the team that beat them.
function upperLoserTarget(round: number, index: number, matchCount: number) {
  if (round === 1) {
    return {
      id: `LB-R1-${Math.floor(index / 2) + 1}`,
      slot: (index % 2 === 0 ? "a" : "b") as SlotSide,
    };
  }
  const lowerRound = 2 * (round - 1);
  const destIndex = matchCount === 1 ? 0 : index ^ 1;
  return { id: `LB-R${lowerRound}-${destIndex + 1}`, slot: "b" as const };
}

function lowerWinnerTarget(round: number, index: number, counts: number[]) {
  if (round === counts.length) return { id: "GF-1", slot: "b" as const };
  const current = counts[round - 1];
  const next = counts[round];
  if (next === current) return { id: `LB-R${round + 1}-${index + 1}`, slot: "a" as const };
  return {
    id: `LB-R${round + 1}-${Math.floor(index / 2) + 1}`,
    slot: (index % 2 === 0 ? "a" : "b") as SlotSide,
  };
}

function singleRoundKey(round: number, rounds: number): string {
  if (round === rounds) return "final";
  if (round === rounds - 1) return "semifinal";
  if (round === rounds - 2) return "quarterfinal";
  return `r${round}`;
}

function assignPoints(matches: GraphMatch[], points: PointScale) {
  const champion = matches.find((match) => !match.nextMatchId);
  if (!champion) return;
  const distance = new Map<string, number>();
  const walk = (id: string, steps: number) => {
    if (distance.has(id)) return;
    distance.set(id, steps);
    for (const match of matches) {
      if (match.nextMatchId === id) walk(match.id, steps + 1);
    }
  };
  walk(champion.id, 0);
  for (const match of matches) {
    const steps = distance.get(match.id) ?? 2;
    match.points = steps === 0 ? points.final : steps === 1 ? points.semifinal : points.quarterfinal;
  }
}

function sortMatches(matches: GraphMatch[]): GraphMatch[] {
  const rank = (match: GraphMatch) =>
    match.bracket === "upper" ? 0 : match.bracket === "lower" ? 1 : 2;
  return [...matches].sort(
    (a, b) => rank(a) - rank(b) || a.roundNumber - b.roundNumber || a.slot - b.slot,
  );
}

function opponent(match: GraphMatch, teamId: string | null): string | null {
  if (!teamId) return null;
  if (teamId === match.teamAId) return match.teamBId;
  if (teamId === match.teamBId) return match.teamAId;
  return null;
}

function hasCycle(matches: GraphMatch[]): boolean {
  const byId = new Map(matches.map((match) => [match.id, match]));
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string): boolean => {
    if (visiting.has(id)) return true;
    if (visited.has(id)) return false;
    visiting.add(id);
    const match = byId.get(id);
    const nextIds = [match?.nextMatchId, match?.loserNextMatchId].filter(
      (value): value is string => Boolean(value),
    );
    for (const nextId of nextIds) {
      if (visit(nextId)) return true;
    }
    visiting.delete(id);
    visited.add(id);
    return false;
  };
  return matches.some((match) => visit(match.id));
}

function fallbackRound(round: string): number {
  if (round === "quarterfinal") return 1;
  if (round === "semifinal") return 2;
  if (round === "final") return 3;
  const digits = round.match(/(\d+)/);
  return digits ? Number(digits[1]) : 1;
}
