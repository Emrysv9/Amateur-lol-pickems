"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { assertResetAllowed, saveBracketPick } from "@/lib/actions/picks";
import { initialPickSelections } from "@/lib/picks/reset";
import {
  championshipMatch,
  fromDbMatch,
  layoutBracket,
  matchLabel,
  predictBracket,
  seriesLabel,
  type GraphMatch,
} from "@/lib/bracket/engine";
import { MatchPickRate, MatchPickRateEmpty } from "@/components/match-pick-rate";
import { ResetPicksButton } from "@/components/reset-picks-button";
import { TeamLogo } from "@/components/team-logo";
import {
  lookupDisplayedPairingRate,
  type CommunityPairingRate,
} from "@/lib/community-picks";
import { championshipPoints } from "@/lib/scoring/rounds";
import type { League, Match, PickRow, Team } from "@/lib/types";

type Mode = "prediction" | "official";

export function BracketBoard({
  league,
  matches,
  teams,
  existing,
  locked,
  signedIn,
  viewingName,
  mode = "prediction",
  matchRates = [],
}: {
  league: League;
  matches: Match[];
  teams: Team[];
  existing: PickRow | null;
  locked: boolean;
  signedIn: boolean;
  viewingName?: string | null;
  mode?: Mode;
  matchRates?: CommunityPairingRate[];
}) {
  const router = useRouter();
  const graph = useMemo(() => matches.map((match) => fromDbMatch(match)), [matches]);
  const [selections, setSelections] = useState<Record<string, string>>(existing?.selections ?? {});
  const [savedOnce, setSavedOnce] = useState(Boolean(existing));
  const [unsavedReset, setUnsavedReset] = useState(false);
  const holdSavedPick = useRef(false);

  useEffect(() => {
    if (holdSavedPick.current) return;
    if (existing?.selections) {
      setSelections(existing.selections);
      setSavedOnce(true);
    }
  }, [existing]);
  const [message, setMessage] = useState<string | null>(null);
  const [scale, setScale] = useState(1);
  const [pending, startTransition] = useTransition();

  const predicted = useMemo(
    () => predictBracket(graph, selections),
    [graph, selections],
  );
  const layout = useMemo(() => layoutBracket(graph), [graph]);
  const boxes = useMemo(
    () => new Map(layout.boxes.map((box) => [box.id, box])),
    [layout.boxes],
  );
  const filled = Object.keys(predicted.cleanedSelections).length;
  const champion = championshipMatch(graph);
  const championId =
    mode === "official"
      ? champion?.winnerId ?? null
      : champion
        ? predicted.cleanedSelections[champion.id] ?? null
        : null;
  const viewOnly = Boolean(viewingName) || mode === "official";
  const lowerTop = Math.min(
    ...graph
      .filter((match) => match.bracket === "lower")
      .map((match) => boxes.get(match.id)?.y ?? layout.height),
  );

  function choose(matchId: string, teamId: string) {
    if (locked || mode === "official") return;
    setSelections(predictBracket(graph, { ...selections, [matchId]: teamId }).cleanedSelections);
  }

  function submit() {
    if (!champion) return;
    setMessage(null);
    startTransition(async () => {
      const result = await saveBracketPick({
        leagueId: league.id,
        selections: predicted.cleanedSelections,
        championTeamId: predicted.cleanedSelections[champion.id] ?? null,
      });
      setMessage(result.ok ? "Changes saved." : result.error);
      if (result.ok) {
        holdSavedPick.current = false;
        setUnsavedReset(false);
        setSavedOnce(true);
        router.refresh();
      }
    });
  }

  async function resetPicks() {
    if (locked || mode === "official") return;
    const allowed = await assertResetAllowed(league.id);
    if (!allowed.ok) {
      setMessage(allowed.error);
      return;
    }
    holdSavedPick.current = true;
    setSelections(initialPickSelections());
    setUnsavedReset(true);
    setMessage(
      savedOnce
        ? "Reset is unsaved. Your previously saved bracket stays until you submit a new one."
        : "Reset is unsaved. Submit a complete bracket to save your picks.",
    );
  }

  return (
    <div className="space-y-4">
      {mode === "prediction" ? (
        <StatusLine
          viewingName={viewingName}
          locked={locked}
          signedIn={signedIn}
          savedOnce={savedOnce}
          unsavedReset={unsavedReset}
          filled={filled}
          total={graph.length}
        />
      ) : (
        <p className="text-xs uppercase tracking-[0.2em] text-muted">
          Official bracket · scroll or zoom to read every series
        </p>
      )}

      <div className="flex items-center gap-2">
        <button type="button" onClick={() => setScale((value) => Math.max(0.45, Number((value - 0.1).toFixed(2))))} className="rounded-md border border-border px-2 py-1 text-xs text-muted hover:text-primary">
          −
        </button>
        <span className="w-12 text-center font-mono text-xs text-muted">{Math.round(scale * 100)}%</span>
        <button type="button" onClick={() => setScale((value) => Math.min(1.4, Number((value + 0.1).toFixed(2))))} className="rounded-md border border-border px-2 py-1 text-xs text-muted hover:text-primary">
          +
        </button>
      </div>

      <div className="overflow-auto rounded-2xl border border-border bg-background/30">
        <div style={{ width: layout.width * scale, height: layout.height * scale }}>
          <div
            className="relative"
            style={{
              width: layout.width,
              height: layout.height,
              transform: `scale(${scale})`,
              transformOrigin: "top left",
            }}
          >
            <p className="absolute left-7 top-1 font-display text-xs font-semibold uppercase tracking-[0.18em] text-primary">
              Upper bracket
            </p>
            {graph.some((match) => match.bracket === "lower") ? (
              <p
                className="absolute left-7 font-display text-xs font-semibold uppercase tracking-[0.18em] text-secondary"
                style={{ top: Math.max(0, lowerTop - 22) }}
              >
                Lower bracket
              </p>
            ) : null}
            <svg className="absolute inset-0 h-full w-full" aria-hidden>
              {graph.flatMap((match) => {
                const from = boxes.get(match.id);
                if (!from) return [];
                const links = [
                  match.nextMatchId ? { to: match.nextMatchId, kind: "winner" as const } : null,
                  match.loserNextMatchId
                    ? { to: match.loserNextMatchId, kind: "loser" as const }
                    : null,
                ].filter((link): link is { to: string; kind: "winner" | "loser" } => Boolean(link));
                return links.map((link) => {
                  const target = boxes.get(link.to);
                  if (!target) return null;
                  const x1 = from.x + from.width;
                  const y1 = from.y + from.height / 2;
                  const x2 = target.x;
                  const y2 = target.y + target.height / 2;
                  const mid = x1 + (x2 - x1) * 0.55;
                  return (
                    <path
                      key={`${match.id}-${link.to}-${link.kind}`}
                      d={`M ${x1} ${y1} H ${mid} V ${y2} H ${x2}`}
                      fill="none"
                      stroke={link.kind === "winner" ? "var(--primary)" : "var(--muted)"}
                      strokeOpacity={link.kind === "winner" ? 0.55 : 0.35}
                      strokeWidth={2}
                    />
                  );
                });
              })}
            </svg>
            {graph.map((match) => {
              const box = boxes.get(match.id);
              if (!box) return null;
              const slot = predicted.slots.get(match.id);
              const teamA = mode === "official" ? match.teamAId : slot?.teamAId ?? null;
              const teamB = mode === "official" ? match.teamBId : slot?.teamBId ?? null;
              const selected = mode === "official" ? match.winnerId : slot?.winnerId ?? null;
              const rate = lookupDisplayedPairingRate(matchRates, match.id, teamA, teamB);
              return (
                <div key={match.id} className="absolute" style={{ left: box.x, top: box.y, width: box.width }}>
                  <SeriesCard
                    label={matchLabel(match, graph)}
                    format={seriesLabel(match.seriesFormat)}
                    points={match.points}
                    scoreA={match.scoreA}
                    scoreB={match.scoreB}
                    teamAId={teamA}
                    teamBId={teamB}
                    selectedId={selected}
                    officialWinnerId={match.winnerId}
                    teams={teams}
                    rate={rate}
                    disabled={locked || mode === "official" || !teamA || !teamB}
                    showResult={mode === "prediction" && Boolean(match.winnerId)}
                    onPick={(teamId) => choose(match.id, teamId)}
                  />
                </div>
              );
            })}
            <div
              className="absolute"
              style={{ left: layout.champion.x, top: layout.champion.y, width: layout.matchWidth }}
            >
              <ChampionCard
                team={teams.find((team) => team.id === championId) ?? null}
                points={championshipPoints(graph, league)}
              />
            </div>
          </div>
        </div>
      </div>

      {viewOnly ? null : (
        <div className="flex flex-wrap items-center gap-3">
          {!signedIn ? (
            <p className="text-sm text-muted">Sign in with Discord to save one bracket.</p>
          ) : locked ? (
            <p className="text-sm font-medium text-primary">Predictions are locked.</p>
          ) : (
            <button
              type="button"
              onClick={submit}
              disabled={pending || filled !== graph.length}
              className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-on-primary transition hover:bg-highlight disabled:opacity-60"
            >
              {pending ? "Saving…" : savedOnce ? "Save changes" : "Save bracket"}
            </button>
          )}
          {!locked ? <ResetPicksButton disabled={pending} onConfirm={resetPicks} /> : null}
          {message && !locked ? <p className="text-sm text-primary">{message}</p> : null}
        </div>
      )}
    </div>
  );
}

function StatusLine({
  viewingName,
  locked,
  signedIn,
  savedOnce,
  unsavedReset,
  filled,
  total,
}: {
  viewingName?: string | null;
  locked: boolean;
  signedIn: boolean;
  savedOnce: boolean;
  unsavedReset: boolean;
  filled: number;
  total: number;
}) {
  if (viewingName) {
    return (
      <div className="rounded-xl border border-primary/40 bg-primary/10 px-4 py-3 text-sm font-medium text-primary">
        Viewing {viewingName}&apos;s locked bracket.
      </div>
    );
  }
  if (locked) {
    return (
      <div className="rounded-xl border border-primary/40 bg-primary/10 px-4 py-3 text-sm font-medium text-primary">
        Predictions are locked. Your original picks stay, even when the official results differ.
      </div>
    );
  }
  if (unsavedReset) {
    return (
      <p className="text-sm text-muted">
        Reset is unsaved. {savedOnce
          ? "Your previously saved bracket stays until you submit a new one."
          : "Submit a complete bracket to save your picks."}{" "}
        {filled} of {total} matches selected.
      </p>
    );
  }
  if (!signedIn) return null;
  return (
    <p className="text-sm text-muted">
      {savedOnce
        ? "Your bracket is saved. Changing an earlier pick rebuilds the matches after it."
        : "Pick the whole bracket before play starts."}{" "}
      {filled} of {total} matches selected.
    </p>
  );
}

function SeriesCard({
  label,
  format,
  points,
  scoreA,
  scoreB,
  teamAId,
  teamBId,
  selectedId,
  officialWinnerId,
  teams,
  rate,
  disabled,
  showResult,
  onPick,
}: {
  label: string;
  format: string;
  points: number | null;
  scoreA: number | null;
  scoreB: number | null;
  teamAId: string | null;
  teamBId: string | null;
  selectedId: string | null;
  officialWinnerId: string | null;
  teams: Team[];
  rate: ReturnType<typeof lookupDisplayedPairingRate>;
  disabled: boolean;
  showResult: boolean;
  onPick: (teamId: string) => void;
}) {
  const score =
    scoreA != null && scoreB != null ? `${scoreA}-${scoreB}` : null;
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-background shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
      <div className="flex items-center justify-between gap-2 border-b border-border bg-surface px-3 py-1.5">
        <span className="truncate text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">
          {label}
        </span>
        <span className="flex shrink-0 items-center gap-2">
          <MatchPickRateEmpty rate={rate} />
          <span className="font-mono text-[10px] text-primary">
            {format}
            {points != null ? ` · ${points}` : ""}
            {score ? ` · ${score}` : ""}
          </span>
        </span>
      </div>
      <TeamButton
        teamId={teamAId}
        selected={selectedId === teamAId && Boolean(teamAId)}
        eliminated={Boolean(selectedId && teamAId && selectedId !== teamAId)}
        result={showResult ? resultMark(teamAId, officialWinnerId) : null}
        rate={rate}
        side="a"
        teams={teams}
        disabled={disabled || !teamAId}
        onPick={onPick}
      />
      <div className="h-px bg-border" />
      <TeamButton
        teamId={teamBId}
        selected={selectedId === teamBId && Boolean(teamBId)}
        eliminated={Boolean(selectedId && teamBId && selectedId !== teamBId)}
        result={showResult ? resultMark(teamBId, officialWinnerId) : null}
        rate={rate}
        side="b"
        teams={teams}
        disabled={disabled || !teamBId}
        onPick={onPick}
      />
    </div>
  );
}

function resultMark(teamId: string | null, winnerId: string | null) {
  if (!teamId || !winnerId) return null;
  return teamId === winnerId ? "Hit" : "Miss";
}

function TeamButton({
  teamId,
  selected,
  eliminated,
  result,
  rate,
  side,
  teams,
  disabled,
  onPick,
}: {
  teamId: string | null;
  selected: boolean;
  eliminated: boolean;
  result: string | null;
  rate: ReturnType<typeof lookupDisplayedPairingRate>;
  side: "a" | "b";
  teams: Team[];
  disabled: boolean;
  onPick: (teamId: string) => void;
}) {
  const team = teams.find((item) => item.id === teamId);
  return (
    <button
      type="button"
      disabled={disabled || !teamId}
      onClick={() => teamId && onPick(teamId)}
      className={`flex w-full items-center gap-2 px-2.5 py-2 text-left text-sm transition ${
        selected
          ? "bg-primary/15 text-foreground shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--primary)_50%,transparent)]"
          : eliminated
            ? "text-muted/70"
            : "hover:bg-primary/10"
      } disabled:cursor-not-allowed disabled:opacity-60`}
    >
      <TeamLogo team={team} size="sm" />
      <span className="min-w-0 flex-1 truncate">
        {team?.seed ? <span className="mr-1 font-mono text-[11px] text-muted">{team.seed}</span> : null}
        {team?.name ?? "TBD"}
      </span>
      <MatchPickRate rate={rate} side={side} />
      {result ? (
        <span className={`text-[10px] font-semibold uppercase ${result === "Hit" ? "text-success" : "text-error"}`}>
          {result}
        </span>
      ) : selected ? (
        <span className="text-[10px] font-bold uppercase text-primary">Adv</span>
      ) : null}
    </button>
  );
}

function ChampionCard({ team, points }: { team: Team | null; points: number }) {
  return (
    <div className={`rounded-xl border px-4 py-4 ${team ? "champion-card" : "border-border bg-surface"}`}>
      <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-highlight">
        Champion · {points} pts
      </p>
      <div className="mt-2 flex items-center gap-3">
        <TeamLogo team={team} size="lg" />
        <p className="font-display text-2xl font-semibold leading-tight">{team?.name ?? "TBD"}</p>
      </div>
    </div>
  );
}

export type { GraphMatch };
