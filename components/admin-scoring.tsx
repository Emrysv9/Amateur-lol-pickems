"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { saveTournamentScoring, updateScoring } from "@/lib/actions/admin";
import { fromDbMatch, seriesLabel } from "@/lib/bracket/engine";
import {
  applyScoringPreset,
  maximumScore,
  scoringLocked,
  scoringRounds,
  type ScoringMode,
} from "@/lib/scoring/rounds";
import type { League, Match } from "@/lib/types";

const fieldClass =
  "mt-1 w-full rounded-md border border-border bg-background/40 px-2 py-1.5 text-sm text-foreground";

export function AdminScoring({ league, matches }: { league: League; matches: Match[] }) {
  const graph = useMemo(() => matches.map((match) => fromDbMatch(match)), [matches]);
  const locked = scoringLocked(league) || league.status === "archived";
  const legacy = league.scoring_mode == null;
  const [mode, setMode] = useState<ScoringMode>(league.scoring_mode ?? "custom");
  const [previewMode, setPreviewMode] = useState(league.scoring_mode != null);
  const [rounds, setRounds] = useState(() => scoringRounds(graph, league));
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    setMode(league.scoring_mode ?? "custom");
    setPreviewMode(league.scoring_mode != null);
    setRounds(scoringRounds(graph, league));
    setMessage(null);
  }, [graph, league]);

  const previewLeague = {
    ...league,
    scoring_mode: previewMode ? mode : null,
    points_champion: rounds.find((round) => round.key === "champion")?.points ?? league.points_champion,
  };
  const previewMatches = graph.map((match) => {
    const round = rounds.find((item) => item.key === `${match.bracket}:${match.roundNumber}`);
    return round ? { ...match, points: round.points } : match;
  });
  const maxScore = maximumScore(previewMode ? previewMatches : graph, previewLeague);

  function applyPreset(nextMode: ScoringMode) {
    setPreviewMode(true);
    const presetMatches =
      nextMode === "custom" ? graph : applyScoringPreset(graph, nextMode, { ...league, scoring_mode: nextMode });
    const nextLeague = {
      ...league,
      scoring_mode: nextMode,
      points_champion: nextMode === "double_elimination" ? 0 : league.points_champion || 8,
    };
    setMode(nextMode);
    setRounds(scoringRounds(presetMatches, nextLeague));
  }

  function save(confirm: boolean) {
    startTransition(async () => {
      const result = await saveTournamentScoring({
        leagueId: league.id,
        mode,
        rounds: rounds
          .filter((round) => round.key !== "champion")
          .map((round) => ({ key: round.key, points: round.points })),
        championPoints: rounds.find((round) => round.key === "champion")?.points,
        confirm,
      });
      if (!result.ok && result.needsConfirmation) {
        if (!window.confirm(result.error)) return;
        save(true);
        return;
      }
      setMessage(result.ok ? "Scoring saved for this tournament." : result.error);
    });
  }

  return (
    <section className="rounded-2xl border border-border bg-surface p-6">
      <h2 className="font-display text-xl font-semibold uppercase">Tournament Scoring</h2>
      <p className="mt-1 text-sm text-muted">
        Point values belong to this tournament only. Series length is set separately and does not
        change points.
      </p>
      {legacy ? (
        <p className="mt-3 text-sm text-muted">
          This tournament still uses its original scoring rules. Those rules stay in place until an
          administrator saves a new scoring table.
        </p>
      ) : null}
      {locked ? (
        <p className="mt-3 text-sm text-primary">Scoring is locked because predictions are closed.</p>
      ) : null}

      {legacy ? <LegacyScoringForm league={league} locked={locked} onMessage={setMessage} /> : null}

      <div className="mt-4 flex flex-wrap gap-2">
        {(
          [
            ["classic", "Classic Scoring"],
            ["double_elimination", "Double-Elimination Scoring"],
            ["custom", "Custom Scoring"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            disabled={locked || pending}
            onClick={() => applyPreset(value)}
            className={`rounded-md border px-3 py-1.5 text-sm ${
              mode === value ? "border-primary text-primary" : "border-border text-muted"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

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
                  {round.key === "champion"
                    ? "—"
                    : round.seriesFormat === "mixed"
                      ? "Mixed"
                      : seriesLabel(round.seriesFormat)}
                </td>
                <td className="py-2">
                  <input
                    type="number"
                    min={0}
                    disabled={locked || pending}
                    value={round.points}
                    onChange={(event) => {
                      const points = Number(event.target.value);
                      setPreviewMode(true);
                      setMode("custom");
                      setRounds((current) =>
                        current.map((item) => (item.key === round.key ? { ...item, points } : item)),
                      );
                    }}
                    className={fieldClass}
                    aria-label={`${round.round} points`}
                  />
                  {round.mixedPoints ? (
                    <span className="mt-1 block text-xs text-muted">Matches in this round currently differ.</span>
                  ) : null}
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

function LegacyScoringForm({
  league,
  locked,
  onMessage,
}: {
  league: League;
  locked: boolean;
  onMessage: (message: string) => void;
}) {
  const [pending, startTransition] = useTransition();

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
      onMessage(result.ok ? "Original scoring saved." : result.error);
    });
  }

  return (
    <form
      className="mt-4 grid gap-3 sm:grid-cols-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit(new FormData(event.currentTarget), false);
      }}
    >
      <label className="text-xs uppercase text-muted">
        Quarterfinal
        <input name="qf" type="number" disabled={locked} defaultValue={league.points_quarterfinal} className={fieldClass} />
      </label>
      <label className="text-xs uppercase text-muted">
        Semifinal
        <input name="sf" type="number" disabled={locked} defaultValue={league.points_semifinal} className={fieldClass} />
      </label>
      <label className="text-xs uppercase text-muted">
        Final
        <input name="final" type="number" disabled={locked} defaultValue={league.points_final} className={fieldClass} />
      </label>
      <label className="text-xs uppercase text-muted">
        Champion
        <input name="champ" type="number" disabled={locked} defaultValue={league.points_champion} className={fieldClass} />
      </label>
      <button
        type="submit"
        disabled={locked || pending}
        className="sm:col-span-4 mt-2 w-fit rounded-md border border-primary/50 px-4 py-2 text-sm text-primary disabled:opacity-50"
      >
        Save original scoring
      </button>
    </form>
  );
}
