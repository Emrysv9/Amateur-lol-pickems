import Link from "next/link";
import { formatLabel } from "@/components/tournament-list";
import { championshipMatch, fromDbMatch } from "@/lib/bracket/engine";
import { getLeaderboard, getLeagueMatches, getLeagueTeams, getLeaguesByStatus } from "@/lib/data";

export default async function ArchivesPage() {
  const leagues = await getLeaguesByStatus("archived");
  const cards = await Promise.all(
    leagues.map(async (league) => {
      const [matches, teams, board] = await Promise.all([
        getLeagueMatches(league.id),
        getLeagueTeams(league.id),
        getLeaderboard(league),
      ]);
      const final = championshipMatch(matches.map((match) => fromDbMatch(match)));
      const champion = teams.find((team) => team.id === final?.winnerId)?.name ?? null;
      return {
        league,
        champion,
        leader: board[0]?.username ?? null,
      };
    }),
  );

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <p className="font-display text-[11px] font-semibold uppercase tracking-[0.28em] text-primary">
          Pick&apos;Ems
        </p>
        <h1 className="font-display mt-1 text-4xl font-semibold uppercase">Archives</h1>
      </div>
      {cards.length === 0 ? (
        <p className="rounded-2xl border border-border bg-surface p-6 text-sm text-muted">
          No tournaments have been archived.
        </p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {cards.map(({ league, champion, leader }) => (
            <article key={league.id} className="rounded-2xl border border-border bg-surface p-6">
              <p className="text-xs uppercase tracking-[0.18em] text-primary">{formatLabel(league.format)}</p>
              <h2 className="font-display mt-2 text-2xl font-semibold uppercase">{league.name}</h2>
              <dl className="mt-4 space-y-1 text-sm text-muted">
                <div>{league.team_count} teams</div>
                <div>Champion {champion ?? "Not decided"}</div>
                <div>Pick&apos;Em winner {leader ?? "No entries"}</div>
                <div>
                  Archived{" "}
                  {league.archived_at
                    ? new Date(league.archived_at).toLocaleDateString("en-US", {
                        timeZone: "America/New_York",
                        dateStyle: "medium",
                      })
                    : "date unavailable"}
                </div>
              </dl>
              <Link
                href={`/tournaments/${league.slug}`}
                className="mt-5 inline-flex rounded-md border border-primary/50 px-4 py-2 text-sm font-semibold text-primary"
              >
                View archive
              </Link>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
