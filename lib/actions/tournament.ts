"use server";

import { revalidatePath } from "next/cache";
import { recalculateStandings } from "@/lib/actions/admin";
import { getCurrentProfile, isAdmin } from "@/lib/auth";
import {
  assignMatchIds,
  buildDraftPlan,
  confirmStructuralChange,
  fromDbMatch,
  generateBracket,
  openingMatchIds,
  toDbPayload,
  validateBracket,
  withTeams,
  type GraphMatch,
  type SeriesFormat,
  type TournamentFormat,
} from "@/lib/bracket/engine";
import { getLeagueById, getLeagueMatches, getLeagueTeams } from "@/lib/data";
import { easternLocalToIso, slugify } from "@/lib/eastern-time";
import {
  applyDefaultDoubleSeries,
  applyScoringPreset,
  defaultScoringMode,
  preserveRoundPoints,
} from "@/lib/scoring/rounds";
import { archiveFields, archivedWriteError, publishFields, restoreFields } from "@/lib/tournaments/lifecycle";
import { createAdminClient } from "@/lib/supabase/admin";
import type { League, Match } from "@/lib/types";

export type ActionResult =
  | { ok: true; leagueId?: string }
  | { ok: false; error: string; needsConfirmation?: boolean };

async function requireLeague(leagueId: string) {
  const profile = await getCurrentProfile();
  if (!isAdmin(profile)) return { ok: false as const, error: "Admin access required." };
  const league = await getLeagueById(leagueId);
  if (!league) return { ok: false as const, error: "Tournament not found." };
  return { ok: true as const, league };
}

function touch(league: League) {
  revalidatePath("/admin");
  revalidatePath("/tournaments");
  revalidatePath("/archives");
  revalidatePath("/hall-of-fame");
  revalidatePath("/");
  revalidatePath(`/tournaments/${league.slug}`);
  revalidatePath(`/tournaments/${league.slug}/leaderboard`);
}

async function requireWritableLeague(leagueId: string) {
  const gate = await requireLeague(leagueId);
  if (!gate.ok) return gate;
  const blocked = archivedWriteError(gate.league.status);
  if (blocked) return { ok: false as const, error: blocked };
  return gate;
}

async function pickCount(leagueId: string) {
  const admin = createAdminClient();
  const { count } = await admin
    .from("picks")
    .select("id", { count: "exact", head: true })
    .eq("league_id", leagueId);
  return count ?? 0;
}

async function persist(leagueId: string, matches: GraphMatch[], replace: boolean) {
  const admin = createAdminClient();
  const { error } = await admin.rpc("save_bracket_matches", {
    p_league_id: leagueId,
    p_matches: toDbPayload(matches),
    p_replace: replace,
  });
  return error?.message ?? null;
}

function asGraph(matches: Match[]) {
  return matches.map((match) => fromDbMatch(match));
}

export async function createTournamentDraft(input: {
  name: string;
  description: string;
  teamCount: number;
  format: TournamentFormat;
  lockAtLocal: string;
  startsAtLocal: string;
  endsAtLocal: string;
  seriesFormat: SeriesFormat;
}): Promise<ActionResult> {
  const profile = await getCurrentProfile();
  if (!isAdmin(profile)) return { ok: false, error: "Admin access required." };

  const name = input.name.trim();
  if (!name) return { ok: false, error: "Tournament name is required." };
  if (![4, 8, 16].includes(input.teamCount)) {
    return { ok: false, error: "Team count must be 4, 8, or 16." };
  }
  const lockAt = input.lockAtLocal ? easternLocalToIso(input.lockAtLocal) : null;
  const startsAt = input.startsAtLocal ? easternLocalToIso(input.startsAtLocal) : null;
  const endsAt = input.endsAtLocal ? easternLocalToIso(input.endsAtLocal) : null;
  if ((input.lockAtLocal && !lockAt) || (input.startsAtLocal && !startsAt) || (input.endsAtLocal && !endsAt)) {
    return { ok: false, error: "Dates must be YYYY-MM-DDTHH:MM Eastern." };
  }

  const plan = buildDraftPlan({
    name,
    description: input.description.trim() || null,
    teamCount: input.teamCount,
    format: input.format,
    lockAt,
    startsAt,
    endsAt,
    seriesFormat: input.seriesFormat,
    points: {
      quarterfinal: 1,
      semifinal: 2,
      final: 4,
      champion: input.format === "double_elimination" ? 0 : 8,
    },
  });
  const scoringMode = defaultScoringMode(input.teamCount, input.format);
  const scoredMatches = applyScoringPreset(plan.matches, scoringMode, {
    ...plan.league,
    scoring_mode: scoringMode,
    format: input.format,
  });
  const preparedMatches =
    input.format === "double_elimination" ? applyDefaultDoubleSeries(scoredMatches) : scoredMatches;

  const admin = createAdminClient();
  const { data: league, error: leagueError } = await admin
    .from("leagues")
    .insert({
      slug: `${slugify(name)}-${Date.now().toString(36)}`,
      ...plan.league,
      scoring_mode: scoringMode,
    })
    .select("id")
    .single();
  if (leagueError || !league) {
    const message = leagueError?.message ?? "Could not create the draft.";
    return {
      ok: false,
      error: message.includes("scoring_mode")
        ? "Run migration 006 before creating a tournament with round scoring."
        : message,
    };
  }

  const { data: teams, error: teamError } = await admin
    .from("teams")
    .insert(plan.teams.map((team) => ({ ...team, league_id: league.id })))
    .select("id, seed");
  if (teamError || !teams) {
    return { ok: false, error: teamError?.message ?? "Could not create teams." };
  }

  const matches = assignMatchIds(
    withTeams(preparedMatches, teams),
    () => crypto.randomUUID(),
  );
  const saveError = await persist(league.id, matches, true);
  if (saveError) return { ok: false, error: saveError };

  revalidatePath("/admin");
  return { ok: true, leagueId: league.id };
}

export async function regenerateBracket(input: {
  leagueId: string;
  format: TournamentFormat;
  teamCount: number;
  seriesFormat: SeriesFormat;
  confirm: string | null;
}): Promise<ActionResult> {
  const gate = await requireWritableLeague(input.leagueId);
  if (!gate.ok) return gate;
  if (![4, 8, 16].includes(input.teamCount)) {
    return { ok: false, error: "Team count must be 4, 8, or 16." };
  }

  const teams = await getLeagueTeams(gate.league.id);
  const seeds = new Set(teams.map((team) => team.seed));
  const seedsOk =
    teams.length === input.teamCount &&
    [...Array(input.teamCount)].every((_, index) => seeds.has(index + 1));
  if (!seedsOk) {
    return {
      ok: false,
      error: `The roster needs ${input.teamCount} teams with seeds 1 through ${input.teamCount} before the bracket can be rebuilt.`,
    };
  }

  const savedPicks = await pickCount(gate.league.id);
  const guard = confirmStructuralChange({
    published: gate.league.status !== "draft" || Boolean(gate.league.published_at),
    pickCount: savedPicks,
    confirm: input.confirm,
    token: "REGENERATE",
  });
  if (!guard.ok) return guard;

  let generated: GraphMatch[];
  try {
    generated = generateBracket({
      format: input.format,
      teamCount: input.teamCount,
      seriesFormat: input.seriesFormat,
      points: {
        quarterfinal: gate.league.points_quarterfinal,
        semifinal: gate.league.points_semifinal,
        final: gate.league.points_final,
      },
    });
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not build that bracket." };
  }

  const previous = asGraph(await getLeagueMatches(gate.league.id));
  let prepared = generated;
  if (gate.league.scoring_mode === "custom") {
    prepared = preserveRoundPoints(previous, generated);
  } else if (gate.league.scoring_mode === "classic" || gate.league.scoring_mode === "double_elimination") {
    prepared = applyScoringPreset(generated, gate.league.scoring_mode, gate.league);
  } else if (gate.league.scoring_mode == null) {
    prepared = generated;
  }
  const matches = assignMatchIds(withTeams(prepared, teams), () => crypto.randomUUID());
  const issues = validateBracket(matches);
  if (issues.length) return { ok: false, error: issues[0].message };

  const admin = createAdminClient();
  const { error: leagueError } = await admin
    .from("leagues")
    .update({
      format: input.format,
      team_count: input.teamCount,
      default_series_format: input.seriesFormat,
    })
    .eq("id", gate.league.id);
  if (leagueError) return { ok: false, error: leagueError.message };

  const saveError = await persist(gate.league.id, matches, true);
  if (saveError) return { ok: false, error: saveError };
  touch(gate.league);
  return { ok: true };
}

export async function updateOpeningMatchups(input: {
  leagueId: string;
  confirm: string | null;
  pairings: Array<{ matchId: string; teamAId: string; teamBId: string }>;
}): Promise<ActionResult> {
  const gate = await requireWritableLeague(input.leagueId);
  if (!gate.ok) return gate;
  const graph = asGraph(await getLeagueMatches(gate.league.id));
  const openings = openingMatchIds(graph);
  const teams = new Set((await getLeagueTeams(gate.league.id)).map((team) => team.id));
  const used = new Set<string>();

  for (const pairing of input.pairings) {
    if (!openings.has(pairing.matchId)) {
      return { ok: false, error: "Only opening matches can be rearranged here." };
    }
    if (!pairing.teamAId || !pairing.teamBId || pairing.teamAId === pairing.teamBId) {
      return { ok: false, error: "Each opening match needs two different teams." };
    }
    if (!teams.has(pairing.teamAId) || !teams.has(pairing.teamBId)) {
      return { ok: false, error: "Choose teams from this tournament." };
    }
    if (used.has(pairing.teamAId) || used.has(pairing.teamBId)) {
      return { ok: false, error: "Each team can only start in one opening match." };
    }
    used.add(pairing.teamAId);
    used.add(pairing.teamBId);
  }

  const guard = confirmStructuralChange({
    published: gate.league.status !== "draft" || Boolean(gate.league.published_at),
    pickCount: await pickCount(gate.league.id),
    confirm: input.confirm,
    token: "APPLY",
  });
  if (!guard.ok) return guard;

  const byId = new Map(input.pairings.map((pairing) => [pairing.matchId, pairing]));
  const next = graph.map((match) => {
    const pairing = byId.get(match.id);
    if (pairing) {
      return {
        ...match,
        teamAId: pairing.teamAId,
        teamBId: pairing.teamBId,
        winnerId: null,
        scoreA: null,
        scoreB: null,
        status: "ready" as const,
      };
    }
    if (!match.manualParticipants && !openings.has(match.id)) {
      return {
        ...match,
        teamAId: null,
        teamBId: null,
        winnerId: null,
        scoreA: null,
        scoreB: null,
        status: "pending" as const,
      };
    }
    return match;
  });
  const issues = validateBracket(next);
  if (issues.length) return { ok: false, error: issues[0].message };
  const saveError = await persist(gate.league.id, next, false);
  if (saveError) return { ok: false, error: saveError };
  if (gate.league.is_active) await recalculateStandings(gate.league.id);
  touch(gate.league);
  return { ok: true };
}

export async function updateMatchSettings(input: {
  leagueId: string;
  rows: Array<{
    matchId: string;
    seriesFormat: SeriesFormat;
    points?: number;
    scheduledAtLocal?: string;
  }>;
}): Promise<ActionResult> {
  const gate = await requireWritableLeague(input.leagueId);
  if (!gate.ok) return gate;
  const graph = asGraph(await getLeagueMatches(gate.league.id));
  const byId = new Map(input.rows.map((row) => [row.matchId, row]));
  const changesPoints = input.rows.some((row) => row.points !== undefined);
  if (changesPoints) {
    const { scoringWriteError } = await import("@/lib/scoring/rounds");
    const locked = scoringWriteError(gate.league);
    if (locked) return { ok: false, error: locked };
  }
  const next = graph.map((match) => {
    const row = byId.get(match.id);
    if (!row) return match;
    if (!["bo1", "bo3", "bo5"].includes(row.seriesFormat)) {
      return match;
    }
    const scheduledAt =
      row.scheduledAtLocal === undefined
        ? match.scheduledAt
        : row.scheduledAtLocal
          ? easternLocalToIso(row.scheduledAtLocal)
          : null;
    return {
      ...match,
      seriesFormat: row.seriesFormat,
      points: row.points !== undefined && Number.isFinite(row.points) ? row.points : match.points,
      scheduledAt,
    };
  });
  const saveError = await persist(gate.league.id, next, false);
  if (saveError) return { ok: false, error: saveError };
  if (gate.league.is_active) await recalculateStandings(gate.league.id);
  touch(gate.league);
  return { ok: true };
}

export async function saveProgression(input: {
  leagueId: string;
  confirm: string | null;
  links: Array<{
    matchId: string;
    nextMatchId: string | null;
    nextSlot: "a" | "b" | null;
    loserNextMatchId: string | null;
    loserNextSlot: "a" | "b" | null;
  }>;
}): Promise<ActionResult> {
  const gate = await requireWritableLeague(input.leagueId);
  if (!gate.ok) return gate;
  const graph = asGraph(await getLeagueMatches(gate.league.id));
  const known = new Set(graph.map((match) => match.id));
  const byId = new Map(input.links.map((link) => [link.matchId, link]));
  const next = graph.map((match) => {
    const link = byId.get(match.id);
    if (!link) return match;
    const nextMatchId = link.nextMatchId && known.has(link.nextMatchId) ? link.nextMatchId : null;
    const loserNextMatchId =
      link.loserNextMatchId && known.has(link.loserNextMatchId) ? link.loserNextMatchId : null;
    return {
      ...match,
      nextMatchId,
      nextSlot: nextMatchId ? link.nextSlot : null,
      loserNextMatchId,
      loserNextSlot: loserNextMatchId ? link.loserNextSlot : null,
    };
  });
  const issues = validateBracket(next);
  if (issues.length) return { ok: false, error: issues.map((issue) => issue.message).join(" ") };

  const guard = confirmStructuralChange({
    published: gate.league.status !== "draft" || Boolean(gate.league.published_at),
    pickCount: await pickCount(gate.league.id),
    confirm: input.confirm,
    token: "APPLY",
  });
  if (!guard.ok) return guard;

  const saveError = await persist(gate.league.id, next, false);
  if (saveError) return { ok: false, error: saveError };
  touch(gate.league);
  return { ok: true };
}

export async function setManualParticipants(input: {
  leagueId: string;
  matchId: string;
  teamAId: string | null;
  teamBId: string | null;
  confirm: string | null;
}): Promise<ActionResult> {
  const gate = await requireWritableLeague(input.leagueId);
  if (!gate.ok) return gate;
  const teams = new Set((await getLeagueTeams(gate.league.id)).map((team) => team.id));
  for (const teamId of [input.teamAId, input.teamBId]) {
    if (teamId && !teams.has(teamId)) return { ok: false, error: "Choose teams from this tournament." };
  }
  if (input.teamAId && input.teamAId === input.teamBId) {
    return { ok: false, error: "A team cannot play itself." };
  }

  const guard = confirmStructuralChange({
    published: gate.league.status !== "draft" || Boolean(gate.league.published_at),
    pickCount: await pickCount(gate.league.id),
    confirm: input.confirm,
    token: "APPLY",
  });
  if (!guard.ok) return guard;

  const graph = asGraph(await getLeagueMatches(gate.league.id));
  const next = graph.map((match) => {
    if (match.id !== input.matchId) return match;
    const winnerStillThere =
      match.winnerId === input.teamAId || match.winnerId === input.teamBId;
    return {
      ...match,
      teamAId: input.teamAId,
      teamBId: input.teamBId,
      manualParticipants: true,
      winnerId: winnerStillThere ? match.winnerId : null,
      scoreA: winnerStillThere ? match.scoreA : null,
      scoreB: winnerStillThere ? match.scoreB : null,
      status: winnerStillThere
        ? "completed"
        : input.teamAId && input.teamBId
          ? "ready"
          : "pending",
    } satisfies GraphMatch;
  });
  const issues = validateBracket(next);
  if (issues.length) return { ok: false, error: issues[0].message };
  const saveError = await persist(gate.league.id, next, false);
  if (saveError) return { ok: false, error: saveError };
  if (gate.league.is_active) await recalculateStandings(gate.league.id);
  touch(gate.league);
  return { ok: true };
}

export async function addTeam(leagueId: string, name: string): Promise<ActionResult> {
  const gate = await requireWritableLeague(leagueId);
  if (!gate.ok) return gate;
  if (gate.league.status !== "draft") {
    return { ok: false, error: "Add teams before the tournament is published." };
  }
  const teams = await getLeagueTeams(gate.league.id);
  const seed = teams.reduce((max, team) => Math.max(max, team.seed ?? 0), 0) + 1;
  const admin = createAdminClient();
  const { error } = await admin.from("teams").insert({
    league_id: gate.league.id,
    name: name.trim() || `Team ${seed}`,
    seed,
  });
  if (error) return { ok: false, error: error.message };
  await admin.from("leagues").update({ team_count: teams.length + 1 }).eq("id", gate.league.id);
  touch(gate.league);
  return { ok: true };
}

export async function removeTeam(leagueId: string, teamId: string): Promise<ActionResult> {
  const gate = await requireWritableLeague(leagueId);
  if (!gate.ok) return gate;
  if (gate.league.status !== "draft") {
    return { ok: false, error: "Remove teams before the tournament is published." };
  }
  const admin = createAdminClient();
  const { error } = await admin
    .from("teams")
    .delete()
    .eq("id", teamId)
    .eq("league_id", gate.league.id);
  if (error) return { ok: false, error: error.message };
  const teams = await getLeagueTeams(gate.league.id);
  await admin.from("leagues").update({ team_count: teams.length }).eq("id", gate.league.id);
  touch(gate.league);
  return { ok: true };
}

export async function setLeagueStatus(
  leagueId: string,
  status: League["status"],
  confirm: boolean,
): Promise<ActionResult> {
  const gate = await requireLeague(leagueId);
  if (!gate.ok) return gate;
  if (!confirm) {
    return {
      ok: false,
      needsConfirmation: true,
      error:
        status === "archived"
          ? `Archive ${gate.league.name}? It leaves the active list and becomes read-only. Teams, results, predictions, and scores stay.`
          : gate.league.status === "archived"
            ? `Restore ${gate.league.name}? It becomes active again. Predictions stay locked and scores are not changed.`
            : `Publish ${gate.league.name}? Other active tournaments stay active. Predictions already saved stay.`,
    };
  }

  const admin = createAdminClient();
  const now = new Date().toISOString();
  const fields =
    status === "archived"
      ? archiveFields(now)
      : gate.league.status === "archived"
        ? restoreFields()
        : status === "active"
          ? publishFields(gate.league.published_at, now)
          : { status, is_active: false };
  const { error } = await admin.from("leagues").update(fields).eq("id", leagueId);
  if (error) return { ok: false, error: error.message };
  touch(gate.league);
  return { ok: true };
}
