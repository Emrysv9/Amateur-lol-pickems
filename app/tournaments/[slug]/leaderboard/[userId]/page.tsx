import Link from "next/link";
import { notFound } from "next/navigation";
import { BracketPicker } from "@/components/bracket-picker";
import { getCommunityPickRates, getLeagueBySlug, getLeagueMatches, getLeagueTeams, getLockedUserPick } from "@/lib/data";
import { isLeagueLocked } from "@/lib/types";

export default async function TournamentPlayerPage({
  params,
}: {
  params: Promise<{ slug: string; userId: string }>;
}) {
  const { slug, userId } = await params;
  const league = await getLeagueBySlug(slug);
  if (!league || league.status === "draft" || !isLeagueLocked(league)) notFound();

  const pick = await getLockedUserPick(league.id, userId);
  if (!pick) notFound();

  const [teams, matches] = await Promise.all([
    getLeagueTeams(league.id),
    getLeagueMatches(league.id),
  ]);
  const communityRates = await getCommunityPickRates(league.id, matches, teams);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-display text-[11px] font-semibold uppercase tracking-[0.28em] text-primary">
            Locked bracket
          </p>
          <h1 className="font-display text-4xl font-semibold uppercase leading-none tracking-wide">
            {pick.username}
          </h1>
        </div>
        <Link
          href={`/tournaments/${league.slug}/leaderboard`}
          className="text-sm text-muted hover:text-primary"
        >
          Back to leaderboard
        </Link>
      </div>
      <BracketPicker
        league={league}
        matches={matches}
        teams={teams}
        existing={pick}
        locked
        signedIn={false}
        viewingName={pick.username}
        matchRates={communityRates.matchRates}
      />
    </div>
  );
}
