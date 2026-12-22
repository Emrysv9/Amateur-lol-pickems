import Link from "next/link";
import { notFound } from "next/navigation";
import { getHallOfFamePlayer } from "@/lib/data";

function formatAccuracy(value: number | null) {
  return value == null ? "—" : `${value.toFixed(1)}%`;
}

export default async function HallOfFamePlayerPage({
  params,
}: {
  params: Promise<{ userId: string }>;
}) {
  const { userId } = await params;
  const player = await getHallOfFamePlayer(userId);
  if (!player) notFound();

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex items-center gap-4">
          {player.avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={player.avatarUrl}
              alt=""
              className="h-16 w-16 rounded-full border border-primary/40 object-cover"
            />
          ) : (
            <span className="flex h-16 w-16 items-center justify-center rounded-full bg-primary/20 text-xl">
              {player.username.slice(0, 1).toUpperCase()}
            </span>
          )}
          <div>
            <p className="font-display text-[11px] font-semibold uppercase tracking-[0.28em] text-primary">
              Hall of Fame
            </p>
            <h1 className="font-display text-4xl font-semibold uppercase">{player.username}</h1>
          </div>
        </div>
        <Link href="/hall-of-fame" className="text-sm text-muted hover:text-primary">
          Back to Hall of Fame
        </Link>
      </div>

      <dl className="grid gap-3 sm:grid-cols-4">
        <Stat label="Tournament wins" value={String(player.tournamentWins)} />
        <Stat label="Accuracy" value={formatAccuracy(player.accuracy)} />
        <Stat label="Lifetime points" value={String(player.lifetimePoints)} />
        <Stat label="Tournaments won" value={String(player.tournamentWins)} />
      </dl>

      <section className="overflow-x-auto rounded-2xl border border-border bg-surface">
        <div className="grid min-w-[44rem] grid-cols-[minmax(0,1.6fr)_6rem_6rem_7rem_6rem] gap-2 border-b border-border bg-background/40 px-4 py-2 text-[10px] font-semibold uppercase tracking-wider text-muted">
          <span>Tournament</span>
          <span className="text-right">Place</span>
          <span className="text-right">Points</span>
          <span className="text-right">Accuracy</span>
          <span className="text-right">Winner</span>
        </div>
        <ul>
          {player.history.filter((result) => result.won).map((result) => (
            <li
              key={result.leagueId}
              className="grid min-w-[44rem] grid-cols-[minmax(0,1.6fr)_6rem_6rem_7rem_6rem] items-center gap-2 border-t border-border/80 px-4 py-3"
            >
              <div className="min-w-0">
                <p className="truncate font-medium">{result.name}</p>
                <p className="mt-1 flex flex-wrap gap-3 text-xs text-muted">
                  <Link href={`/tournaments/${result.slug}`} className="hover:text-primary">
                    Archived bracket
                  </Link>
                  <Link href={`/tournaments/${result.slug}/leaderboard`} className="hover:text-primary">
                    Leaderboard
                  </Link>
                </p>
              </div>
              <span className="text-right tabular-nums">{result.placement}</span>
              <span className="text-right tabular-nums">{result.points}</span>
              <span className="text-right tabular-nums">{formatAccuracy(result.accuracy)}</span>
              <span className="text-right text-sm">{result.won ? "Yes" : "No"}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border bg-surface px-4 py-3">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-muted">{label}</p>
      <p className="font-display mt-1 text-2xl font-semibold">{value}</p>
    </div>
  );
}
