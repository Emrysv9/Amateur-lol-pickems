import Link from "next/link";
import type { League } from "@/lib/types";
import { isLeagueLocked } from "@/lib/types";

export function formatLabel(format: League["format"]) {
  return format === "double_elimination" ? "Double elimination" : "Single elimination";
}

export function deadlineText(league: League) {
  if (!league.lock_at) return "No deadline";
  return (
    new Date(league.lock_at).toLocaleString("en-US", {
      timeZone: "America/New_York",
      dateStyle: "medium",
      timeStyle: "short",
    }) + " ET"
  );
}

export function TournamentList({
  leagues,
  title,
  empty,
}: {
  leagues: League[];
  title: string;
  empty: string;
}) {
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <p className="font-display text-[11px] font-semibold uppercase tracking-[0.28em] text-primary">
          Pick&apos;Ems
        </p>
        <h1 className="font-display mt-1 text-4xl font-semibold uppercase">{title}</h1>
      </div>
      {leagues.length === 0 ? (
        <p className="rounded-2xl border border-border bg-surface p-6 text-sm text-muted">{empty}</p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {leagues.map((league) => {
            const locked = isLeagueLocked(league);
            return (
              <article key={league.id} className="rounded-2xl border border-border bg-surface p-6">
                <p className="text-xs uppercase tracking-[0.18em] text-primary">{formatLabel(league.format)}</p>
                <h2 className="font-display mt-2 text-2xl font-semibold uppercase">{league.name}</h2>
                {league.description ? <p className="mt-2 text-sm text-muted">{league.description}</p> : null}
                <dl className="mt-4 space-y-1 text-sm text-muted">
                  <div>{league.team_count} teams</div>
                  <div>Predictions {locked ? "Locked" : "Open"}</div>
                  <div>Deadline {deadlineText(league)}</div>
                </dl>
                <Link
                  href={`/tournaments/${league.slug}`}
                  className="mt-5 inline-flex rounded-md bg-primary px-4 py-2 text-sm font-semibold text-on-primary"
                >
                  Enter tournament
                </Link>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
