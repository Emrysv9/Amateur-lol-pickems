"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveTournamentScoring, updateScoring } from "@/lib/actions/admin";
import { fromDbMatch, seriesLabel, type SeriesFormat } from "@/lib/bracket/engine";
import {
  activeScoringLabel,
  doubleEliminationPoints,
  maximumScore,
  scoringLocked,
  scoringRounds,
  type ScoringMode,
} from "@/lib/scoring/rounds";
import type { League, Match } from "@/lib/types";

const fieldClass =
  "mt-1 w-full rounded-md border border-border bg-background/40 px-2 py-1.5 text-sm text-foreground";

function usesClassicEditor(league: League) {
  if (league.scoring_mode === "classic") return true;
  return (
    league.scoring_mode == null &&
    league.format === "single_elimination" &&
    league.team_count === 8
  );
}

export function AdminScoring({ league, matches }: { league: League; matches: Match[] }) {
  if (usesClassicEditor(league)) {
    return <ClassicScoring league={league} matches={matches} />;
  }
  return <RoundScoring league={league} matches={matches} />;
}

function ClassicScoring({ league, matches }: { league: League; matches: Match[] }) {
  const locked = scoringLocked(league) || league.status === "archived";
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const graph = useMemo(() => matches.map((match) => fromDbMatch(match)), [matches]);
  const maxScore = maximumScore(graph, league);

  function submit(form: FormData, confirm: boolean) {
    startTransition(async () => {
      const result = await updateScoring(
        league.id,
        {
          points_quarterfinal: Number(form.get("qf")),
          points_semifinal: Number(form.get("sf")),
          points_final: Number(form.get("final")),
          points_champion: Number(form.get("champ")),
        },
        confirm,
      );
      if (!result.ok && "needsConfirmation" in result && result.needsConfirmation) {
        if (!window.confirm(result.error)) return;
        submit(form, true);
        return;
      }
      setMessage(result.ok ? "Classic scoring saved for this tournament." : result.error);
    });
  }

  return (
    <section className="rounded-2xl border border-border bg-surface p-6">
      <h2 className="font-display text-xl font-semibold uppercase">Tournament Scoring</h2>
      <p className="mt-2 text-sm text-foreground">Active Scoring: {activeScoringLabel(league)}</p>
      <p className="mt-1 text-sm text-muted">
        Quarterfinal, semifinal, final, and champion points belong to this tournament only.
      </p>
      {locked ? (
        <p className="mt-3 text-sm text-primary">Scoring is locked because predictions are closed.</p>
      ) : null}
      <form
        className="mt-4 grid gap-3 sm:grid-cols-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit(new FormData(event.currentTarget), false);
        }}
      >
        <label className="text-xs uppercase text-muted">
          Quarterfinal
          <input name="qf" type="number" min={0} disabled={locked} defaultValue={league.points_quarterfinal} className={fieldClass} />
        </label>
        <label className="text-xs uppercase text-muted">
          Semifinal
          <input name="sf" type="number" min={0} disabled={locked} defaultValue={league.points_semifinal} className={fieldClass} />
        </label>
        <label className="text-xs uppercase text-muted">
          Final
          <input name="final" type="number" min={0} disabled={locked} defaultValue={league.points_final} className={fieldClass} />
        </label>
        <label className="text-xs uppercase text-muted">
          Champion
          <input name="champ" type="number" min={0} disabled={locked} defaultValue={league.points_champion} className={fieldClass} />
        </label>
        <p className="sm:col-span-4 text-sm text-foreground">Maximum possible score: {maxScore}</p>
        <button
          type="submit"
          disabled={locked || pending}
          className="sm:col-span-4 mt-2 w-fit rounded-md bg-primary px-4 py-2 text-sm font-semibold text-on-primary disabled:opacity-50"
        >
          Save scoring
        </button>
      </form>
      {message ? <p className="mt-3 text-sm text-primary">{message}</p> : null}
    </section>
  );
}

function RoundScoring({ league, matches }: { league: League; matches: Match[] }) {
  const router = useRouter();
  const graph = useMemo(() => matches.map((match) => fromDbMatch(match)), [matches]);
  const locked = scoringLocked(league) || league.status === "archived";
  const canEditSeries = league.format === "double_elimination";
  const [rounds, setRounds] = useState(() => scoringRounds(graph, league));
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    setRounds(scoringRounds(graph, league));
    setMessage(null);
  }, [graph, league]);

  const maxScore = rounds.reduce((sum, round) => sum + round.points * round.matchCount, 0);

  function save(confirm: boolean) {
    startTransition(async () => {
      const mode: ScoringMode =
        league.format === "double_elimination" && league.team_count === 16
          ? rounds.every((round) => {
              const match = graph.find((item) => `${item.bracket}:${item.roundNumber}` === round.key);
              return !match || round.points === doubleEliminationPoints(match, graph);
            })
            ? "double_elimination"
            : "custom"
          : "custom";
      const result = await saveTournamentScoring({
        leagueId: league.id,
        mode,
        rounds: rounds
          .filter((round) => round.key !== "champion")
          .map((round) => ({
            key: round.key,
            points: round.points,
            seriesFormat:
              canEditSeries && (round.seriesFormat === "bo3" || round.seriesFormat === "bo5")
                ? round.seriesFormat
                : undefined,
          })),
        championPoints: rounds.find((round) => round.key === "champion")?.points ?? 0,
        confirm,
      });
      if (!result.ok && result.needsConfirmation) {
        if (!window.confirm(result.error)) return;
        save(true);
        return;
      }
      setMessage(
        result.ok
          ? canEditSeries
            ? "Scoring and series formats saved for this tournament."
            : "Scoring saved for this tournament."
          : result.error,
      );
      if (result.ok) router.refresh();
    });
  }

  return (
    <section className="rounded-2xl border border-border bg-surface p-6">
      <h2 className="font-display text-xl font-semibold uppercase">Tournament Scoring</h2>
      <p className="mt-2 text-sm text-foreground">Active Scoring: {activeScoringLabel(league)}</p>
      <p className="mt-1 text-sm text-muted">
        Point values belong to this tournament only. For double elimination, each round can be BO3
        or BO5. Changing series length does not change points.
      </p>
      {league.scoring_mode == null ? (
        <p className="mt-3 text-sm text-muted">
          This tournament keeps its original scoring. Saving updates these point values
          {canEditSeries ? " and series formats" : ""} only.
        </p>
      ) : null}
      {locked ? (
        <p className="mt-3 text-sm text-primary">Scoring is locked because predictions are closed.</p>
      ) : null}

      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[36rem] text-left text-sm">
          <thead className="text-xs uppercase tracking-wide text-muted">
            <tr>
              <th className="py-2 pr-3 font-medium">Bracket</th>
              <th className="py-2 pr-3 font-medium">Round</th>
              <th className="py-2 pr-3 font-medium">Matches</th>
              <th className="py-2 pr-3 font-medium">Match format</th>
              <th className="py-2 font-medium">Points per correct prediction</th>
            </tr>
          </thead>
          <tbody>
            {rounds.map((round) => (
              <tr key={round.key} className="border-t border-border/70">
                <td className="py-2 pr-3">{round.bracket}</td>
                <td className="py-2 pr-3">{round.round}</td>
                <td className="py-2 pr-3">{round.matchCount}</td>
                <td className="py-2 pr-3">
                  {round.key === "champion" ? (
                    "—"
                  ) : canEditSeries ? (
                    <select
                      value={round.seriesFormat}
                      disabled={locked || pending}
                      onChange={(event) => {
                        const seriesFormat = event.target.value as SeriesFormat | "mixed";
                        setRounds((current) =>
                          current.map((item) =>
                            item.key === round.key ? { ...item, seriesFormat } : item,
                          ),
                        );
                      }}
                      className={fieldClass}
                      aria-label={`${round.round} series format`}
                    >
                      {round.seriesFormat === "mixed" ? <option value="mixed">Mixed</option> : null}
                      {round.seriesFormat === "bo1" ? <option value="bo1">BO1</option> : null}
                      <option value="bo3">BO3</option>
                      <option value="bo5">BO5</option>
                    </select>
                  ) : round.seriesFormat === "mixed" ? (
                    "Mixed"
                  ) : (
                    seriesLabel(round.seriesFormat)
                  )}
                </td>
                <td className="py-2">
                  <input
                    type="number"
                    min={0}
                    disabled={locked || pending}
                    value={round.points}
                    onChange={(event) => {
                      const points = Number(event.target.value);
                      setRounds((current) =>
                        current.map((item) => (item.key === round.key ? { ...item, points } : item)),
                      );
                    }}
                    className={fieldClass}
                    aria-label={`${round.round} points`}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-4 text-sm text-foreground">Maximum possible score: {maxScore}</p>
      <button
        type="button"
        disabled={locked || pending}
        onClick={() => save(false)}
        className="mt-3 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-on-primary disabled:opacity-50"
      >
        Save scoring
      </button>
      {message ? <p className="mt-3 text-sm text-primary">{message}</p> : null}
    </section>
  );
}
