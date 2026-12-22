"use server";

import { revalidatePath } from "next/cache";
import { getCurrentProfile } from "@/lib/auth";
import { fromDbMatch, predictionProgress } from "@/lib/bracket/engine";
import { getLeagueById, getLeagueMatches, getUserPick } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";
import { resetBlockedReason } from "@/lib/picks/reset";
import { isLeagueLocked } from "@/lib/types";

export async function saveBracketPick(input: {
  leagueId: string;
  selections: Record<string, string>;
  championTeamId: string | null;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const profile = await getCurrentProfile();
  if (!profile) return { ok: false, error: "Sign in with Discord to submit a bracket." };

  const league = await getLeagueById(input.leagueId);
  if (!league || league.status !== "active") {
    return { ok: false, error: "This tournament is not open for predictions." };
  }
  if (isLeagueLocked(league)) {
    return { ok: false, error: "Predictions are locked." };
  }

  const matches = (await getLeagueMatches(league.id)).map((match) => fromDbMatch(match));
  const progress = predictionProgress(matches, input.selections);
  if (!progress.complete || !progress.championTeamId) {
    return {
      ok: false,
      error: `Pick a winner for every match before saving. ${progress.filled} of ${progress.total} are filled.`,
    };
  }
  if (progress.championTeamId !== input.championTeamId) {
    return { ok: false, error: "Pick a finals winner and champion." };
  }
  const championTeamId = progress.championTeamId;

  const supabase = await createClient();
  const existing = await getUserPick(league.id, profile.id);
  const payload = {
    league_id: league.id,
    user_id: profile.id,
    champion_team_id: championTeamId,
    selections: progress.predicted.cleanedSelections,
    submitted_at: existing?.submitted_at ?? new Date().toISOString(),
  };

  const { error } = await supabase.from("picks").upsert(payload, {
    onConflict: "user_id,league_id",
  });
  if (error) return { ok: false, error: error.message };

  revalidatePath("/");
  revalidatePath("/tournaments");
  revalidatePath(`/tournaments/${league.slug}`);
  revalidatePath(`/tournaments/${league.slug}/leaderboard`);
  revalidatePath("/hall-of-fame");
  return { ok: true };
}

export async function assertResetAllowed(
  leagueId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const league = await getLeagueById(leagueId);
  if (!league) return { ok: false, error: "This tournament is not open for predictions." };
  const blocked = resetBlockedReason(league);
  if (blocked) return { ok: false, error: blocked };
  return { ok: true };
}
