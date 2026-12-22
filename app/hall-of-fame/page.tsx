import Link from "next/link";
import { getHallOfFame } from "@/lib/data";
import type { HallOfFameEntry, HallOfFameTournamentResult } from "@/lib/hall-of-fame";

function formatAccuracy(value: number | null) {
  return value == null ? "—" : `${value.toFixed(1)}%`;
}

export default async function HallOfFamePage() {
  const rows = await getHallOfFame();
  const mostWins = rows.reduce((highest, row) => Math.max(highest, row.tournamentWins), 0);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <p className="font-display text-[11px] font-semibold uppercase tracking-[0.28em] text-primary">
          Pick&apos;Ems
        </p>
        <h1 className="font-display mt-1 text-4xl font-semibold uppercase">Hall of Fame</h1>
        <p className="mt-2 max-w-2xl text-sm text-muted">
          Champions who finished first in an archived tournament. Ranked by wins, then prediction
          accuracy, then total points.
        </p>
      </div>

      {rows.length === 0 ? (
        <p className="rounded-2xl border border-border bg-surface p-6 text-sm text-muted">
          No archived tournament champions yet.
        </p>
      ) : (
        <section className="overflow-x-auto rounded-2xl border border-border bg-surface">
          <div className="grid min-w-[58rem] grid-cols-[minmax(0,1.4fr)_6rem_7rem_7rem_minmax(0,1.8fr)] gap-3 border-b border-border bg-background/40 px-4 py-2 text-[10px] font-semibold uppercase tracking-wider text-muted">
            <span>Champion</span>
            <span className="text-right">Wins</span>
            <span className="text-right">Accuracy</span>
            <span className="text-right">Total points</span>
            <span>Tournaments won</span>
          </div>
          <ol>
            {rows.map((row) => (
              <ChampionRow key={row.userId} row={row} decorated={row.tournamentWins === mostWins} />
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}

function ChampionRow({ row, decorated }: { row: HallOfFameEntry; decorated: boolean }) {
  const wins = row.history.filter((result) => result.won);
  return (
    <li
      className={`grid min-w-[58rem] grid-cols-[minmax(0,1.4fr)_6rem_7rem_7rem_minmax(0,1.8fr)] items-center gap-3 border-t border-border/80 px-4 py-3 ${
        decorated ? "bg-medal-gold/10" : ""
      }`}
    >
      <span className="flex min-w-0 items-center gap-3">
        {row.avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={row.avatarUrl}
            alt=""
            className={`h-10 w-10 rounded-full object-cover ${
              decorated ? "ring-2 ring-medal-gold" : "border border-primary/40"
            }`}
          />
        ) : (
          <span
            className={`flex h-10 w-10 items-center justify-center rounded-full bg-primary/20 text-sm ${
              decorated ? "ring-2 ring-medal-gold" : ""
            }`}
          >
            {row.username.slice(0, 1).toUpperCase()}
          </span>
        )}
        <span className="truncate font-medium">{row.username}</span>
      </span>
      <span className={`text-right font-display text-xl font-semibold tabular-nums ${decorated ? "text-medal-gold" : ""}`}>
        {row.tournamentWins}
      </span>
      <span className="text-right tabular-nums">{formatAccuracy(row.accuracy)}</span>
      <span className="text-right font-display text-xl font-semibold tabular-nums">{row.lifetimePoints}</span>
      <WonTournaments wins={wins} />
    </li>
  );
}

function WonTournaments({ wins }: { wins: HallOfFameTournamentResult[] }) {
  return (
    <ul className="space-y-1">
      {wins.map((result) => (
        <li key={result.leagueId} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <Link href={`/tournaments/${result.slug}`} className="text-primary hover:underline">
            {result.name}
          </Link>
          <Link
            href={`/tournaments/${result.slug}/leaderboard`}
            className="text-xs uppercase tracking-wider text-muted hover:text-primary"
          >
            Leaderboard
          </Link>
        </li>
      ))}
    </ul>
  );
}
