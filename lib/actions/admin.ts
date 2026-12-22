"use server";

import { revalidatePath } from "next/cache";
import { getCurrentProfile, isAdmin } from "@/lib/auth";
import {
  assignMatchIds,
  commitResult,
  confirmStructuralChange,
  fromDbMatch,
  generateBracket,
  toDbPayload,
  validateBracket,
  withTeams,
} from "@/lib/bracket/engine";
import { getLeagueById, getLeagueMatches, getLeagueTeams } from "@/lib/data";
import { easternLocalToIso, slugify } from "@/lib/eastern-time";
import { scoringWriteError } from "@/lib/scoring/rounds";
import { archivedWriteError, publishFields } from "@/lib/tournaments/lifecycle";
import { scorePick } from "@/lib/scoring";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Match, PickRow, Team } from "@/lib/types";

type ActionResult = { ok: true } | { ok: false; error: string; needsConfirmation?: boolean };

async function requireAdmin() {
  const profile = await getCurrentProfile();
  if (!isAdmin(profile)) {
    return { ok: false as const, error: "Admin access required." };
  }
  return { ok: true as const, profile };
}

function revalidateLeague() {
  revalidatePath("/");
  revalidatePath("/admin");
  revalidatePath("/tournaments");
  revalidatePath("/archives");
  revalidatePath("/hall-of-fame");
  revalidatePath("/leaderboard");
}

function blockArchived(league: { status: string }): ActionResult | null {
  const message = archivedWriteError(league.status);
  return message ? { ok: false, error: message } : null;
}

async function clearLaterRounds(admin: ReturnType<typeof createAdminClient>, leagueId: string) {
  const matches = await getLeagueMatches(leagueId);
  for (const match of matches.filter((m) => m.round !== "quarterfinal")) {
    await admin
      .from("matches")
      .update({
        team_a_id: null,
        team_b_id: null,
        winner_id: null,
        score_a: null,
        score_b: null,
        status: "pending",
      })
      .eq("id", match.id);
  }
  for (const match of matches.filter((m) => m.round === "quarterfinal")) {
    await admin
      .from("matches")
      .update({ winner_id: null, score_a: null, score_b: null, status: "ready" })
      .eq("id", match.id);
  }
}

export async function setMatchWinner(
  leagueId: string,
  matchId: string,
  winnerId: string | null,
  confirmDownstream = false,
  scores?: { scoreA: number | null; scoreB: number | null },
) {
  const gate = await requireAdmin();
  if (!gate.ok) return gate;

  const league = await getLeagueById(leagueId);
  if (!league) return { ok: false as const, error: "League not found." };
  const archived = blockArchived(league);
  if (archived) return archived;

  const matches = (await getLeagueMatches(league.id)).map((match) => fromDbMatch(match));
  const result = commitResult(matches, matchId, winnerId, confirmDownstream);
  if (!result.ok) {
    return {
      ok: false as const,
      error: result.error,
      needsConfirmation: Boolean(result.needsConfirmation),
    };
  }
  const next = scores
    ? result.matches.map((match) =>
        match.id === matchId
          ? { ...match, scoreA: scores.scoreA, scoreB: scores.scoreB }
          : match,
      )
    : result.matches;
  const issues = validateBracket(next);
  if (issues.length) return { ok: false as const, error: issues[0].message };

  const admin = createAdminClient();
  const { error } = await admin.rpc("save_bracket_matches", {
    p_league_id: league.id,
    p_matches: toDbPayload(next),
    p_replace: false,
  });
  if (error) return { ok: false as const, error: error.message };

  if (league.status === "active") await recalculateStandings(league.id);
  revalidatePath("/admin");
  revalidatePath(`/tournaments/${league.slug}`);
  revalidatePath(`/tournaments/${league.slug}/leaderboard`);
  return { ok: true as const };
}

export async function setSubmissionsLocked(leagueId: string, locked: boolean) {
  const gate = await requireAdmin();
  if (!gate.ok) return gate;
  const league = await getLeagueById(leagueId);
  if (!league) return { ok: false as const, error: "League not found." };
  const archived = blockArchived(league);
  if (archived) return archived;

  const admin = createAdminClient();
  const { error } = await admin
    .from("leagues")
    .update({ submissions_locked: locked })
    .eq("id", league.id);
  if (error) return { ok: false as const, error: error.message };

  revalidatePath("/");
  revalidatePath("/admin");
  return { ok: true as const };
}

export async function updateScoring(
  leagueId: string,
  values: {
    points_quarterfinal: number;
    points_semifinal: number;
    points_final: number;
    points_champion: number;
  },
  confirm = false,
) {
  const gate = await requireAdmin();
  if (!gate.ok) return gate;
  const league = await getLeagueById(leagueId);
  if (!league) return { ok: false as const, error: "League not found." };
  if (league.format === "double_elimination" && league.scoring_mode != null) {
    return { ok: false as const, error: "This tournament uses double-elimination scoring." };
  }
  if (league.scoring_mode === "custom" || league.scoring_mode === "double_elimination") {
    return { ok: false as const, error: "This tournament uses round-based scoring." };
  }
  const archived = blockArchived(league);
  if (archived) return archived;
  const locked = scoringWriteError(league);
  if (locked) return { ok: false as const, error: locked };

  const admin = createAdminClient();
  const { count } = await admin
    .from("picks")
    .select("id", { count: "exact", head: true })
    .eq("league_id", league.id);
  if ((count ?? 0) > 0 && !confirm) {
    return {
      ok: false as const,
      needsConfirmation: true,
      error: `Change scoring for ${league.name}? Saved predictions will be scored with the new values.`,
    };
  }
  const { error } = await admin.from("leagues").update(values).eq("id", league.id);
  if (error) return { ok: false as const, error: error.message };

  const matches = await getLeagueMatches(league.id);
  for (const match of matches) {
    const points =
      match.round === "quarterfinal"
        ? values.points_quarterfinal
        : match.round === "semifinal"
          ? values.points_semifinal
          : match.round === "final"
            ? values.points_final
            : match.points;
    const { error: matchError } = await admin
      .from("matches")
      .update({ points })
      .eq("id", match.id)
      .eq("league_id", league.id);
    if (matchError) return { ok: false as const, error: matchError.message };
  }

  if (league.status === "active") await recalculateStandings(league.id);
  revalidateLeague();
  revalidatePath(`/tournaments/${league.slug}`);
  revalidatePath(`/tournaments/${league.slug}/leaderboard`);
  return { ok: true as const };
}

export async function saveTournamentScoring(input: {
  leagueId: string;
  mode: "classic" | "double_elimination" | "custom";
  rounds: Array<{ key: string; points: number; seriesFormat?: "bo3" | "bo5" }>;
  championPoints?: number;
  confirm: boolean;
}): Promise<ActionResult> {
  const gate = await requireAdmin();
  if (!gate.ok) return gate;
  const league = await getLeagueById(input.leagueId);
  if (!league) return { ok: false, error: "League not found." };
  if (input.mode === "classic") {
    return { ok: false, error: "Classic scoring is saved from the classic scoring fields." };
  }
  if (league.format === "single_elimination" && league.team_count === 8 && league.scoring_mode !== "custom") {
    return { ok: false, error: "This tournament uses classic 8-team scoring." };
  }
  const locked = scoringWriteError(league);
  if (locked) return { ok: false, error: locked };

  const admin = createAdminClient();
  const { count } = await admin
    .from("picks")
    .select("id", { count: "exact", head: true })
    .eq("league_id", league.id);
  if ((count ?? 0) > 0 && !input.confirm) {
    return {
      ok: false,
      needsConfirmation: true,
      error: `Change scoring for ${league.name}? ${count} saved prediction${count === 1 ? "" : "s"} will be scored with the new values. Other tournaments stay as they are.`,
    };
  }

  const matches = (await getLeagueMatches(league.id)).map((match) => fromDbMatch(match));
  const pointsByKey = new Map(input.rounds.map((round) => [round.key, round.points]));
  const seriesByKey = new Map<string, "bo3" | "bo5">();
  for (const round of input.rounds) {
    if (round.seriesFormat === "bo3" || round.seriesFormat === "bo5") {
      seriesByKey.set(round.key, round.seriesFormat);
    }
  }
  const next = matches.map((match) => {
    const key = `${match.bracket}:${match.roundNumber}`;
    const points = pointsByKey.get(key);
    const seriesFormat = league.format === "double_elimination" ? seriesByKey.get(key) : undefined;
    if ((points == null || !Number.isFinite(points) || points < 0) && !seriesFormat) return match;
    return {
      ...match,
      points: points != null && Number.isFinite(points) && points >= 0 ? points : match.points,
      seriesFormat: seriesFormat ?? match.seriesFormat,
    };
  });

  const keepLegacy = league.scoring_mode == null;
  const championPoints =
    !keepLegacy && league.format === "double_elimination"
      ? 0
      : input.championPoints != null && Number.isFinite(input.championPoints)
        ? input.championPoints
        : league.points_champion;

  const { error: leagueError } = await admin
    .from("leagues")
    .update({
      ...(keepLegacy ? {} : { scoring_mode: input.mode }),
      points_champion: championPoints,
    })
    .eq("id", league.id);
  if (leagueError) {
    return {
      ok: false,
      error: leagueError.message.includes("scoring_mode")
        ? "Run migration 006 before saving tournament scoring."
        : leagueError.message,
    };
  }

  for (const match of next) {
    const { error } = await admin
      .from("matches")
      .update({ points: match.points, series_format: match.seriesFormat })
      .eq("id", match.id)
      .eq("league_id", league.id);
    if (error) return { ok: false, error: error.message };
  }

  if (league.status === "active") await recalculateStandings(league.id);
  revalidateLeague();
  revalidatePath(`/tournaments/${league.slug}`);
  revalidatePath(`/tournaments/${league.slug}/leaderboard`);
  return { ok: true };
}

export async function updateLeagueDetails(input: {
  leagueId: string;
  name: string;
  description: string;
  lockAtLocal: string;
  startsAtLocal?: string;
  endsAtLocal?: string;
}): Promise<ActionResult> {
  const gate = await requireAdmin();
  if (!gate.ok) return gate;
  const league = await getLeagueById(input.leagueId);
  if (!league) return { ok: false, error: "League not found." };
  const archived = blockArchived(league);
  if (archived) return archived;

  const name = input.name.trim();
  if (!name) return { ok: false, error: "League name is required." };
  const lock_at = input.lockAtLocal ? easternLocalToIso(input.lockAtLocal) : null;
  const starts_at = input.startsAtLocal ? easternLocalToIso(input.startsAtLocal) : null;
  const ends_at = input.endsAtLocal ? easternLocalToIso(input.endsAtLocal) : null;
  if (
    (input.lockAtLocal && !lock_at) ||
    (input.startsAtLocal && !starts_at) ||
    (input.endsAtLocal && !ends_at)
  ) {
    return { ok: false, error: "Dates must be YYYY-MM-DDTHH:MM Eastern." };
  }

  const admin = createAdminClient();
  const { error } = await admin
    .from("leagues")
    .update({
      name,
      description: input.description.trim() || null,
      lock_at,
      starts_at,
      ends_at,
    })
    .eq("id", league.id);
  if (error) return { ok: false, error: error.message };

  revalidateLeague();
  return { ok: true };
}

export async function updateTeams(
  leagueId: string,
  rows: Array<{ id: string; name: string; seed: number }>,
): Promise<ActionResult> {
  const gate = await requireAdmin();
  if (!gate.ok) return gate;
  const league = await getLeagueById(leagueId);
  if (!league) return { ok: false, error: "League not found." };
  const archived = blockArchived(league);
  if (archived) return archived;

  const expected = rows.length;
  const seeds = new Set(rows.map((row) => row.seed));
  if (seeds.size !== expected || [...seeds].some((seed) => seed < 1 || seed > expected)) {
    return { ok: false, error: `Seeds must be unique numbers 1 through ${expected}.` };
  }
  if (rows.some((row) => !row.name.trim())) {
    return { ok: false, error: "Every team needs a name." };
  }

  const admin = createAdminClient();
  for (const row of rows) {
    const { error } = await admin
      .from("teams")
      .update({ name: row.name.trim(), seed: row.seed })
      .eq("id", row.id)
      .eq("league_id", league.id);
    if (error) return { ok: false, error: error.message };
  }

  revalidateLeague();
  return { ok: true };
}

const LOGO_TYPES: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/svg+xml": "svg",
};

async function removeStoredLogos(
  admin: ReturnType<typeof createAdminClient>,
  leagueId: string,
  teamId: string,
) {
  const { data: files } = await admin.storage.from("team-logos").list(leagueId);
  const stale = (files ?? [])
    .filter((file) => file.name.startsWith(teamId))
    .map((file) => `${leagueId}/${file.name}`);
  if (stale.length > 0) {
    await admin.storage.from("team-logos").remove(stale);
  }
}

export async function uploadTeamLogo(formData: FormData): Promise<ActionResult> {
  const gate = await requireAdmin();
  if (!gate.ok) return gate;
  const league = await getLeagueById(String(formData.get("leagueId") ?? ""));
  if (!league) return { ok: false, error: "League not found." };
  const archived = blockArchived(league);
  if (archived) return archived;

  const teamId = String(formData.get("teamId") ?? "");
  const file = formData.get("file");
  if (!teamId || !(file instanceof File) || file.size === 0) {
    return { ok: false, error: "Choose a logo file." };
  }
  if (file.size > 2 * 1024 * 1024) {
    return { ok: false, error: "Logo must be 2MB or smaller." };
  }
  const ext = LOGO_TYPES[file.type];
  if (!ext) {
    return { ok: false, error: "Use PNG, JPG, SVG, or WebP." };
  }

  const belongs = (await getLeagueTeams(league.id)).some((team) => team.id === teamId);
  if (!belongs) return { ok: false, error: "Team not found in this league." };

  const admin = createAdminClient();
  await removeStoredLogos(admin, league.id, teamId);
  const path = `${league.id}/${teamId}.${ext}`;
  const buffer = Buffer.from(await file.arrayBuffer());
  const { error: uploadError } = await admin.storage.from("team-logos").upload(path, buffer, {
    contentType: file.type,
    upsert: true,
    cacheControl: "3600",
  });
  if (uploadError) return { ok: false, error: uploadError.message };

  const { data } = admin.storage.from("team-logos").getPublicUrl(path);
  const { error } = await admin
    .from("teams")
    .update({ logo_url: `${data.publicUrl}?v=${Date.now()}` })
    .eq("id", teamId)
    .eq("league_id", league.id);
  if (error) return { ok: false, error: error.message };

  revalidateLeague();
  return { ok: true };
}

export async function removeTeamLogo(leagueId: string, teamId: string): Promise<ActionResult> {
  const gate = await requireAdmin();
  if (!gate.ok) return gate;
  const league = await getLeagueById(leagueId);
  if (!league) return { ok: false, error: "League not found." };
  const archived = blockArchived(league);
  if (archived) return archived;

  const admin = createAdminClient();
  await removeStoredLogos(admin, league.id, teamId);
  const { error } = await admin
    .from("teams")
    .update({ logo_url: null })
    .eq("id", teamId)
    .eq("league_id", league.id);
  if (error) return { ok: false, error: error.message };

  revalidateLeague();
  return { ok: true };
}

export async function applySeededQuarterfinals(
  leagueId: string,
  confirm: string | null = null,
): Promise<ActionResult> {
  const gate = await requireAdmin();
  if (!gate.ok) return gate;
  const league = await getLeagueById(leagueId);
  if (!league) return { ok: false, error: "League not found." };
  const archived = blockArchived(league);
  if (archived) return archived;
  const adminCount = createAdminClient();
  const { count } = await adminCount
    .from("picks")
    .select("id", { count: "exact", head: true })
    .eq("league_id", league.id);
  const guard = confirmStructuralChange({
    published: league.status !== "draft" || Boolean(league.published_at),
    pickCount: count ?? 0,
    confirm,
    token: "APPLY",
  });
  if (!guard.ok) return guard;

  const [teams, matches] = await Promise.all([
    getLeagueTeams(league.id),
    getLeagueMatches(league.id),
  ]);
  const bySeed = new Map(teams.map((team) => [team.seed, team]));
  const need = [1, 2, 3, 4, 5, 6, 7, 8];
  if (need.some((seed) => !bySeed.get(seed))) {
    return { ok: false, error: "Set seeds 1–8 on all teams first." };
  }

  const qf = matches
    .filter((m) => m.round === "quarterfinal")
    .sort((a, b) => a.slot - b.slot);
  const sf = matches.filter((m) => m.round === "semifinal");
  const sf1 = sf.find((m) => m.slot === 1);
  const sf2 = sf.find((m) => m.slot === 2);
  if (qf.length !== 4 || !sf1 || !sf2) {
    return { ok: false, error: "Bracket tree is incomplete." };
  }

  const pairings: Array<{
    match: Match;
    a: Team;
    b: Team;
    next: Match;
    slot: "a" | "b";
  }> = [
    { match: qf[0], a: bySeed.get(1)!, b: bySeed.get(8)!, next: sf1, slot: "a" },
    { match: qf[1], a: bySeed.get(2)!, b: bySeed.get(7)!, next: sf2, slot: "a" },
    { match: qf[2], a: bySeed.get(3)!, b: bySeed.get(6)!, next: sf2, slot: "b" },
    { match: qf[3], a: bySeed.get(4)!, b: bySeed.get(5)!, next: sf1, slot: "b" },
  ];

  const admin = createAdminClient();
  for (const pairing of pairings) {
    const { error } = await admin
      .from("matches")
      .update({
        team_a_id: pairing.a.id,
        team_b_id: pairing.b.id,
        winner_id: null,
        next_match_id: pairing.next.id,
        next_slot: pairing.slot,
      })
      .eq("id", pairing.match.id);
    if (error) return { ok: false, error: error.message };
  }
  await clearLaterRounds(admin, league.id);

  revalidateLeague();
  return { ok: true };
}

export async function updateQuarterfinals(
  leagueId: string,
  pairings: Array<{ matchId: string; teamAId: string; teamBId: string }>,
  confirm: string | null = null,
): Promise<ActionResult> {
  const gate = await requireAdmin();
  if (!gate.ok) return gate;
  const league = await getLeagueById(leagueId);
  if (!league) return { ok: false, error: "League not found." };
  const archived = blockArchived(league);
  if (archived) return archived;
  const counted = createAdminClient();
  const { count } = await counted
    .from("picks")
    .select("id", { count: "exact", head: true })
    .eq("league_id", league.id);
  const guard = confirmStructuralChange({
    published: league.status !== "draft" || Boolean(league.published_at),
    pickCount: count ?? 0,
    confirm,
    token: "APPLY",
  });
  if (!guard.ok) return guard;

  const used = new Set<string>();
  for (const pairing of pairings) {
    if (!pairing.teamAId || !pairing.teamBId) {
      return { ok: false, error: "Each quarterfinal needs two teams." };
    }
    if (pairing.teamAId === pairing.teamBId) {
      return { ok: false, error: "A team cannot play itself." };
    }
    if (used.has(pairing.teamAId) || used.has(pairing.teamBId)) {
      return { ok: false, error: "Each team can only appear in one quarterfinal." };
    }
    used.add(pairing.teamAId);
    used.add(pairing.teamBId);
  }

  const admin = createAdminClient();
  for (const pairing of pairings) {
    const { error } = await admin
      .from("matches")
      .update({
        team_a_id: pairing.teamAId,
        team_b_id: pairing.teamBId,
        winner_id: null,
      })
      .eq("id", pairing.matchId)
      .eq("league_id", league.id);
    if (error) return { ok: false, error: error.message };
  }
  await clearLaterRounds(admin, league.id);

  revalidateLeague();
  return { ok: true };
}

export async function setActiveLeague(leagueId: string): Promise<ActionResult> {
  const gate = await requireAdmin();
  if (!gate.ok) return gate;
  const league = await getLeagueById(leagueId);
  if (!league) return { ok: false, error: "League not found." };
  const admin = createAdminClient();
  const { error } = await admin
    .from("leagues")
    .update(publishFields(league.published_at, new Date().toISOString()))
    .eq("id", leagueId);
  if (error) return { ok: false, error: error.message };
  revalidateLeague();
  return { ok: true };
}

export async function createEightTeamLeague(input: {
  name: string;
  description: string;
  lockAtLocal: string;
}): Promise<ActionResult> {
  const gate = await requireAdmin();
  if (!gate.ok) return gate;

  const name = input.name.trim();
  if (!name) return { ok: false, error: "League name is required." };
  const lock_at = input.lockAtLocal ? easternLocalToIso(input.lockAtLocal) : null;

  const admin = createAdminClient();

  const { data: league, error: leagueError } = await admin
    .from("leagues")
    .insert({
      slug: `${slugify(name)}-${Date.now().toString(36)}`,
      name,
      description: input.description.trim() || null,
      is_active: false,
      status: "draft",
      format: "single_elimination",
      team_count: 8,
      lock_at,
      submissions_locked: false,
      published_at: null,
    })
    .select("id")
    .single();
  if (leagueError || !league) {
    return { ok: false, error: leagueError?.message ?? "Could not create league." };
  }

  const teamRows = Array.from({ length: 8 }, (_, index) => ({
    league_id: league.id,
    name: `Team ${index + 1}`,
    seed: index + 1,
  }));
  const { data: teams, error: teamError } = await admin
    .from("teams")
    .insert(teamRows)
    .select("id, seed");
  if (teamError || !teams) return { ok: false, error: teamError?.message ?? "Could not create teams." };

  const matches = assignMatchIds(
    withTeams(
      generateBracket({
        format: "single_elimination",
        teamCount: 8,
        seriesFormat: "bo3",
        points: { quarterfinal: 1, semifinal: 2, final: 4 },
      }),
      teams,
    ),
    () => crypto.randomUUID(),
  );
  const { error: saveError } = await admin.rpc("save_bracket_matches", {
    p_league_id: league.id,
    p_matches: toDbPayload(matches),
    p_replace: true,
  });
  if (saveError) return { ok: false, error: saveError.message };

  revalidatePath("/admin");
  return { ok: true };
}

export async function resetLeague(input: {
  leagueId: string;
  confirm: string;
  resetTeamNames: boolean;
}): Promise<ActionResult> {
  const gate = await requireAdmin();
  if (!gate.ok) return gate;
  if (input.confirm.trim().toUpperCase() !== "RESET") {
    return { ok: false, error: "Type RESET to confirm." };
  }

  const league = await getLeagueById(input.leagueId);
  if (!league) return { ok: false, error: "League not found." };
  const archived = blockArchived(league);
  if (archived) return archived;

  const admin = createAdminClient();

  const { error: picksError } = await admin.from("picks").delete().eq("league_id", league.id);
  if (picksError) return { ok: false, error: picksError.message };

  const { error: standingsError } = await admin
    .from("standings")
    .delete()
    .eq("league_id", league.id);
  if (standingsError) return { ok: false, error: standingsError.message };

  const { error: lockError } = await admin
    .from("leagues")
    .update({ submissions_locked: false })
    .eq("id", league.id);
  if (lockError) return { ok: false, error: lockError.message };

  if (input.resetTeamNames) {
    const teams = await getLeagueTeams(league.id);
    const ordered = teams
      .slice()
      .sort((a, b) => (a.seed ?? 99) - (b.seed ?? 99));
    for (let i = 0; i < ordered.length; i += 1) {
      const { error } = await admin
        .from("teams")
        .update({ name: `Team ${i + 1}`, seed: i + 1 })
        .eq("id", ordered[i].id);
      if (error) return { ok: false, error: error.message };
    }

    const refreshed = await getLeagueTeams(league.id);
    const matches = await getLeagueMatches(league.id);
    const bySeed = new Map(refreshed.map((team) => [team.seed, team]));
    const qf = matches
      .filter((m) => m.round === "quarterfinal")
      .sort((a, b) => a.slot - b.slot);
    const sf = matches.filter((m) => m.round === "semifinal");
    const sf1 = sf.find((m) => m.slot === 1);
    const sf2 = sf.find((m) => m.slot === 2);

    if (qf.length === 4 && sf1 && sf2 && [1, 2, 3, 4, 5, 6, 7, 8].every((s) => bySeed.get(s))) {
      const pairings = [
        { match: qf[0], a: bySeed.get(1)!, b: bySeed.get(8)!, next: sf1, slot: "a" as const },
        { match: qf[1], a: bySeed.get(2)!, b: bySeed.get(7)!, next: sf2, slot: "a" as const },
        { match: qf[2], a: bySeed.get(3)!, b: bySeed.get(6)!, next: sf2, slot: "b" as const },
        { match: qf[3], a: bySeed.get(4)!, b: bySeed.get(5)!, next: sf1, slot: "b" as const },
      ];
      for (const pairing of pairings) {
        const { error } = await admin
          .from("matches")
          .update({
            team_a_id: pairing.a.id,
            team_b_id: pairing.b.id,
            winner_id: null,
            next_match_id: pairing.next.id,
            next_slot: pairing.slot,
          })
          .eq("id", pairing.match.id);
        if (error) return { ok: false, error: error.message };
      }
    }
  }

  await clearLaterRounds(admin, league.id);

  revalidateLeague();
  return { ok: true };
}

export async function recalculateStandings(leagueId: string) {
  const league = await getLeagueById(leagueId);
  if (!league) return { ok: false as const, error: "League not found." };
  if (league.status === "archived") return { ok: true as const };

  const matches = await getLeagueMatches(league.id);
  const admin = createAdminClient();
  const { data: picks, error } = await admin
    .from("picks")
    .select("id, league_id, user_id, champion_team_id, selections, submitted_at")
    .eq("league_id", league.id);
  if (error) return { ok: false as const, error: error.message };

  const scored = ((picks ?? []) as Array<Omit<PickRow, "selections"> & { selections: Record<string, string> }>).map(
    (pick) => ({
      user_id: pick.user_id,
      score: scorePick(
        {
          ...pick,
          selections: pick.selections ?? {},
        },
        matches,
        league,
      ),
    }),
  );

  scored.sort((a, b) => b.score - a.score);
  const rows = scored.map((row, index) => ({
    league_id: league.id,
    user_id: row.user_id,
    score: row.score,
    rank: index + 1,
    updated_at: new Date().toISOString(),
  }));

  await admin.from("standings").delete().eq("league_id", league.id);
  if (rows.length > 0) {
    const { error: insertError } = await admin.from("standings").insert(rows);
    if (insertError) return { ok: false as const, error: insertError.message };
  }

  return { ok: true as const };
}
