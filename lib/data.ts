import {
  computeCommunityPickRates,
  type CommunityPickInput,
  type CommunityPickRates,
} from "@/lib/community-picks";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { buildHallOfFame, type HallOfFameEntry } from "@/lib/hall-of-fame";
import { countCorrectPicks, scorePick } from "@/lib/scoring";
import type { League, Match, PickRow, StandingRow, Team } from "@/lib/types";
import { ACTIVE_LEAGUE_SELECT } from "@/lib/types";

const WITHOUT_SCORING_MODE = ACTIVE_LEAGUE_SELECT.replace(", scoring_mode", "");
const LEGACY_LEAGUE_SELECT = WITHOUT_SCORING_MODE.replace(", archived_at", "");

async function supabaseOrNull() {
  try {
    return await createClient();
  } catch {
    return null;
  }
}

async function readLeagues(
  label: string,
  query: (columns: string) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
): Promise<League[]> {
  const first = await query(ACTIVE_LEAGUE_SELECT);
  if (!first.error) return normalizeLeagues(first.data);
  const missingScoring = first.error.message.includes("scoring_mode");
  const missingArchive = first.error.message.includes("archived_at");
  if (!missingScoring && !missingArchive) {
    console.error(label, first.error.message);
    return [];
  }
  const second = await query(missingScoring && !missingArchive ? WITHOUT_SCORING_MODE : LEGACY_LEAGUE_SELECT);
  if (!second.error) return normalizeLeagues(second.data, { scoring: missingScoring, archive: !missingScoring || missingArchive });
  if (!second.error.message.includes("archived_at") && !second.error.message.includes("scoring_mode")) {
    console.error(label, second.error.message);
    return [];
  }
  const third = await query(LEGACY_LEAGUE_SELECT);
  if (third.error) {
    console.error(label, third.error.message);
    return [];
  }
  return normalizeLeagues(third.data, { scoring: true, archive: true });
}

function normalizeLeagues(
  data: unknown,
  missing: { scoring?: boolean; archive?: boolean } = {},
): League[] {
  const rows = Array.isArray(data) ? data : data ? [data] : [];
  return rows.map((row) => {
    const league = { ...(row as object) } as League;
    if (missing.archive || league.archived_at === undefined) league.archived_at = null;
    if (missing.scoring || league.scoring_mode === undefined) league.scoring_mode = null;
    return league;
  });
}

export async function getLeaguesByStatus(status: League["status"]): Promise<League[]> {
  const supabase = await supabaseOrNull();
  if (!supabase) return [];
  return readLeagues("getLeaguesByStatus", (columns) =>
    supabase.from("leagues").select(columns).eq("status", status).order("created_at", { ascending: false }),
  );
}

export async function getLeagueBySlug(slug: string): Promise<League | null> {
  const supabase = await supabaseOrNull();
  if (!supabase) return null;
  const rows = await readLeagues("getLeagueBySlug", (columns) =>
    supabase.from("leagues").select(columns).eq("slug", slug).limit(1),
  );
  return rows[0] ?? null;
}

export async function getLeagueById(id: string): Promise<League | null> {
  const supabase = await supabaseOrNull();
  if (!supabase) return null;
  const rows = await readLeagues("getLeagueById", (columns) =>
    supabase.from("leagues").select(columns).eq("id", id).limit(1),
  );
  return rows[0] ?? null;
}

export async function getLeagues(): Promise<League[]> {
  const supabase = await supabaseOrNull();
  if (!supabase) return [];
  return readLeagues("getLeagues", (columns) =>
    supabase.from("leagues").select(columns).order("created_at", { ascending: false }),
  );
}

export async function getLeagueTeams(leagueId: string): Promise<Team[]> {
  const supabase = await supabaseOrNull();
  if (!supabase) return [];
  const { data } = await supabase
    .from("teams")
    .select("id, league_id, name, seed, logo_url")
    .eq("league_id", leagueId)
    .order("seed", { ascending: true });
  return data ?? [];
}

export async function getLeagueMatches(leagueId: string): Promise<Match[]> {
  const supabase = await supabaseOrNull();
  if (!supabase) return [];
  const { data } = await supabase
    .from("matches")
    .select(
      "id, league_id, round, slot, team_a_id, team_b_id, winner_id, next_match_id, next_slot, bracket, round_number, loser_next_match_id, loser_next_slot, series_format, score_a, score_b, status, scheduled_at, points, manual_participants",
    )
    .eq("league_id", leagueId)
    .order("slot", { ascending: true });
  return (data ?? []) as Match[];
}

export async function getUserPick(
  leagueId: string,
  userId: string,
): Promise<PickRow | null> {
  const supabase = await supabaseOrNull();
  if (!supabase) return null;
  const { data } = await supabase
    .from("picks")
    .select("id, league_id, user_id, champion_team_id, selections, submitted_at")
    .eq("league_id", leagueId)
    .eq("user_id", userId)
    .maybeSingle();

  if (!data) return null;
  return {
    ...data,
    selections: (data.selections ?? {}) as Record<string, string>,
  };
}

export async function getCommunityPickRates(
  leagueId: string,
  matches: Match[],
  teams: Team[],
): Promise<CommunityPickRates> {
  const picks = await getLeaguePickSelections(leagueId);
  return computeCommunityPickRates(matches, teams, picks);
}

async function getLeaguePickSelections(
  leagueId: string,
): Promise<CommunityPickInput[]> {
  const supabase = await supabaseOrNull();
  if (supabase) {
    const { data, error } = await supabase.rpc("list_pick_selections", {
      p_league_id: leagueId,
    });
    if (!error && data) {
      return (data as { selections: unknown; champion_team_id?: string | null }[]).map(
        (row) => ({
          selections: (row.selections ?? {}) as Record<string, string>,
          championTeamId: row.champion_team_id ?? null,
        }),
      );
    }
  }

  try {
    const admin = createAdminClient();
    const { data } = await admin
      .from("picks")
      .select("selections, champion_team_id")
      .eq("league_id", leagueId);
    return (data ?? []).map((row) => ({
      selections: (row.selections ?? {}) as Record<string, string>,
      championTeamId: row.champion_team_id ?? null,
    }));
  } catch {
    return [];
  }
}

export async function getLeaderboard(league: League): Promise<StandingRow[]> {
  const matches = await getLeagueMatches(league.id);
  const picks = await getLeaguePicksWithProfiles(league.id);

  const scored = picks.map((pick) => ({
    league_id: league.id,
    user_id: pick.user_id,
    score: scorePick(pick, matches, league),
    username: pick.username,
    avatar_url: pick.avatar_url,
    correctPicks: countCorrectPicks(pick, matches, league),
    submittedAt: pick.submitted_at,
  }));

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      b.correctPicks - a.correctPicks ||
      a.submittedAt.localeCompare(b.submittedAt) ||
      a.username.localeCompare(b.username),
  );

  return scored.map((row, index) => ({
    league_id: row.league_id,
    user_id: row.user_id,
    score: row.score,
    rank: index + 1,
    username: row.username,
    avatar_url: row.avatar_url,
    correctPicks: row.correctPicks,
  }));
}

export async function getHallOfFame(): Promise<HallOfFameEntry[]> {
  const leagues = await getLeaguesByStatus("archived");
  const tournaments = await Promise.all(
    leagues.map(async (league) => {
      const [matches, picks, board] = await Promise.all([
        getLeagueMatches(league.id),
        getLeaguePicksWithProfiles(league.id),
        getLeaderboard(league),
      ]);
      const rankByUser = new Map(board.map((row) => [row.user_id, row]));
      return {
        leagueId: league.id,
        slug: league.slug,
        name: league.name,
        status: league.status,
        matches: matches.map((match) => ({ id: match.id, winnerId: match.winner_id })),
        picks: picks.map((pick) => {
          const standing = rankByUser.get(pick.user_id);
          return {
            userId: pick.user_id,
            discordId: pick.discord_id,
            username: pick.username,
            avatarUrl: pick.avatar_url,
            selections: pick.selections,
            score: standing?.score ?? 0,
            rank: standing?.rank ?? board.length + 1,
          };
        }),
      };
    }),
  );
  return buildHallOfFame(tournaments);
}

export async function getHallOfFamePlayer(userId: string): Promise<HallOfFameEntry | null> {
  const rows = await getHallOfFame();
  return rows.find((row) => row.userId === userId) ?? null;
}

export async function getLockedUserPick(
  leagueId: string,
  userId: string,
): Promise<(PickRow & { username: string; avatar_url: string | null }) | null> {
  const picks = await getLeaguePicksWithProfiles(leagueId);
  return picks.find((pick) => pick.user_id === userId) ?? null;
}

type PickWithProfile = PickRow & {
  username: string;
  avatar_url: string | null;
  discord_id: string | null;
};

async function getLeaguePicksWithProfiles(leagueId: string): Promise<PickWithProfile[]> {
  try {
    const admin = createAdminClient();
    const { data } = await admin
      .from("picks")
      .select(
        "id, league_id, user_id, champion_team_id, selections, submitted_at, users (username, avatar_url, discord_id)",
      )
      .eq("league_id", leagueId);

    type Row = Omit<PickRow, "selections"> & {
      selections: unknown;
      users:
        | { username: string; avatar_url: string | null; discord_id?: string | null }
        | { username: string; avatar_url: string | null; discord_id?: string | null }[]
        | null;
    };

    return ((data ?? []) as Row[]).map((row) => {
      const profile = Array.isArray(row.users) ? row.users[0] : row.users;
      return {
        id: row.id,
        league_id: row.league_id,
        user_id: row.user_id,
        champion_team_id: row.champion_team_id,
        selections: (row.selections ?? {}) as Record<string, string>,
        submitted_at: row.submitted_at,
        username: profile?.username ?? "Summoner",
        avatar_url: profile?.avatar_url ?? null,
        discord_id: profile?.discord_id ?? null,
      };
    });
  } catch {
    return [];
  }
}
