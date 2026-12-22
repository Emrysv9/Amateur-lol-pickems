import Link from "next/link";
import { notFound } from "next/navigation";
import { LeaderboardTable } from "@/components/leaderboard-table";
import { getLeaderboard, getLeagueBySlug, getLeagueMatches } from "@/lib/data";
import { decidedPredictionCount } from "@/lib/scoring";
import { isLeagueLocked } from "@/lib/types";

export default async function TournamentLeaderboardPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const league = await getLeagueBySlug(slug);
  if (!league || league.status === "draft") notFound();
  const [rows, matches] = await Promise.all([
    getLeaderboard(league),
    getLeagueMatches(league.id),
  ]);

  return (
    <div className="space-y-5">
      <nav className="flex flex-wrap gap-4 text-sm text-muted">
        <Link href={`/tournaments/${league.slug}`} className="hover:text-primary">
          Bracket
        </Link>
        <Link href={`/tournaments/${league.slug}/leaderboard`} className="text-primary">
          Leaderboard
        </Link>
      </nav>
      {league.status === "archived" ? (
        <p className="rounded-xl border border-primary/40 bg-primary/10 px-4 py-3 text-sm text-primary">
          Final standings for this archived tournament. Scores are not being changed.
        </p>
      ) : null}
      <LeaderboardTable
        league={league}
        rows={rows}
        decidedCount={decidedPredictionCount(matches, league)}
        locked={isLeagueLocked(league)}
      />
    </div>
  );
}
