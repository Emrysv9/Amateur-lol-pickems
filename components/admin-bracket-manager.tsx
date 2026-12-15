"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setMatchWinner } from "@/lib/actions/admin";
import {
  addTeam,
  createTournamentDraft,
  regenerateBracket,
  removeTeam,
  saveProgression,
  setManualParticipants,
  updateMatchSettings,
  updateOpeningMatchups,
} from "@/lib/actions/tournament";
import {
  fromDbMatch,
  isLegacyEightTeamBracket,
  matchLabel,
  openingMatchIds,
  type SeriesFormat,
  type TournamentFormat,
} from "@/lib/bracket/engine";
import { BracketBoard } from "@/components/bracket-board";
import type { League, Match, Team } from "@/lib/types";

const fieldClass =
  "mt-1 w-full rounded-md border border-border bg-background/40 px-2 py-1.5 text-sm text-foreground";

export function CreateTournamentForm() {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <section className="rounded-2xl border border-border bg-surface p-6">
      <h2 className="font-display text-xl font-semibold uppercase">New draft tournament</h2>
      <p className="mt-1 text-sm text-muted">
        Creates a draft only. The public tournament, its lock time, and its leaderboard stay as they are.
      </p>
      <form
        className="mt-4 grid gap-3 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          startTransition(async () => {
            const result = await createTournamentDraft({
              name: String(form.get("name") ?? ""),
              description: String(form.get("description") ?? ""),
              teamCount: Number(form.get("teamCount")),
              format: String(form.get("format")) as TournamentFormat,
              seriesFormat: String(form.get("seriesFormat")) as SeriesFormat,
              startsAtLocal: String(form.get("starts") ?? ""),
              endsAtLocal: String(form.get("ends") ?? ""),
              lockAtLocal: String(form.get("lock") ?? ""),
            });
            setMessage(result.ok ? "Draft created. It is not public." : result.error);
            if (result.ok && result.leagueId) {
              router.push(`/admin?league=${result.leagueId}`);
              router.refresh();
            }
          });
        }}
      >
        <label className="text-xs uppercase text-muted sm:col-span-2">
          Name
          <input name="name" required className={fieldClass} />
        </label>
        <label className="text-xs uppercase text-muted sm:col-span-2">
          Description
          <input name="description" className={fieldClass} />
        </label>
        <label className="text-xs uppercase text-muted">
          Teams
          <select name="teamCount" defaultValue="16" className={fieldClass}>
            <option value="4">4</option>
            <option value="8">8</option>
            <option value="16">16</option>
          </select>
        </label>
        <label className="text-xs uppercase text-muted">
          Format
          <select name="format" defaultValue="double_elimination" className={fieldClass}>
            <option value="single_elimination">Single elimination</option>
            <option value="double_elimination">Double elimination</option>
          </select>
        </label>
        <label className="text-xs uppercase text-muted">
          Default series
          <select name="seriesFormat" defaultValue="bo3" className={fieldClass}>
            <option value="bo1">BO1</option>
            <option value="bo3">BO3</option>
            <option value="bo5">BO5</option>
          </select>
        </label>
        <label className="text-xs uppercase text-muted">
          Start (Eastern)
          <input name="starts" type="datetime-local" className={fieldClass} />
        </label>
        <label className="text-xs uppercase text-muted">
          End (Eastern)
          <input name="ends" type="datetime-local" className={fieldClass} />
        </label>
        <label className="text-xs uppercase text-muted">
          Predictions lock (Eastern)
          <input name="lock" type="datetime-local" className={fieldClass} />
        </label>
        <button
          type="submit"
          disabled={pending}
          className="w-fit rounded-md bg-primary px-4 py-2 text-sm font-semibold text-on-primary sm:col-span-2"
        >
          Create draft
        </button>
      </form>
      {message ? <p className="mt-3 text-sm text-primary">{message}</p> : null}
    </section>
  );
}

export function AdminBracketManager({
  league,
  matches,
  teams,
  section,
}: {
  league: League;
  matches: Match[];
  teams: Team[];
  section: "seeding" | "preview" | "results" | "advanced";
}) {
  const [message, setMessage] = useState<string | null>(null);
  const [pendingResult, setPendingResult] = useState<{
    matchId: string;
    winnerId: string | null;
    scoreA: number | null;
    scoreB: number | null;
    message: string;
  } | null>(null);
  const [pending, startTransition] = useTransition();
  const graph = useMemo(() => matches.map((match) => fromDbMatch(match)), [matches]);
  const openings = useMemo(() => openingMatchIds(graph), [graph]);
  const legacy = isLegacyEightTeamBracket(matches);
  const ordered = [...graph].sort((a, b) => {
    const rank = (side: string) => (side === "upper" ? 0 : side === "lower" ? 1 : 2);
    return rank(a.bracket) - rank(b.bracket) || a.roundNumber - b.roundNumber || a.slot - b.slot;
  });

  function name(id: string | null) {
    if (!id) return "TBD";
    return teams.find((team) => team.id === id)?.name ?? "TBD";
  }

  if (section === "preview") {
    return (
      <BracketBoard
        league={league}
        matches={matches}
        teams={teams}
        existing={null}
        locked
        signedIn
        mode="official"
      />
    );
  }

  if (section === "seeding") {
    return (
      <div className="space-y-6 rounded-2xl border border-border bg-surface p-6">
        {message ? <p className="text-sm text-primary">{message}</p> : null}
        {league.status === "draft" ? (
          <div>
            <p className="text-sm text-muted">
              Add or remove teams while this tournament is a draft, then rebuild the bracket from Advanced Settings.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={pending}
                onClick={() =>
                  startTransition(async () => {
                    const result = await addTeam(league.id, "");
                    setMessage(result.ok ? "Team added. Rebuild the bracket to place them." : result.error);
                  })
                }
                className="rounded-md border border-primary/50 px-3 py-1.5 text-sm text-primary"
              >
                Add team
              </button>
              {teams.map((team) => (
                <button
                  key={team.id}
                  type="button"
                  disabled={pending}
                  onClick={() =>
                    startTransition(async () => {
                      const result = await removeTeam(league.id, team.id);
                      setMessage(result.ok ? `${team.name} removed from the draft.` : result.error);
                    })
                  }
                  className="rounded-md border border-border px-3 py-1.5 text-xs text-muted hover:text-error"
                >
                  Remove {team.name}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        <div>
          <h3 className="font-display text-lg font-semibold uppercase">Opening matchups</h3>
          <p className="mt-1 text-sm text-muted">
            These are the first matches. Later rounds fill in from results.
          </p>
        </div>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const pairings = graph
              .filter((match) => openings.has(match.id))
              .map((match) => ({
                matchId: match.id,
                teamAId: String(form.get(`a-${match.id}`) ?? ""),
                teamBId: String(form.get(`b-${match.id}`) ?? ""),
              }));
            startTransition(async () => {
              const result = await updateOpeningMatchups({
                leagueId: league.id,
                confirm: String(form.get("confirm") ?? "") || null,
                pairings,
              });
              setMessage(result.ok ? "Opening matchups saved. Predictions were kept." : result.error);
            });
          }}
        >
          {graph
            .filter((match) => openings.has(match.id))
            .map((match) => (
              <div key={match.id} className="grid gap-2 sm:grid-cols-[8rem_1fr_1fr] sm:items-center">
                <p className="text-xs uppercase text-muted">{matchLabel(match, graph)}</p>
                <TeamSelect name={`a-${match.id}`} teams={teams} defaultValue={match.teamAId} />
                <TeamSelect name={`b-${match.id}`} teams={teams} defaultValue={match.teamBId} />
              </div>
            ))}
          <label className="block text-xs uppercase text-muted">
            Type APPLY if this tournament is published
            <input name="confirm" className={fieldClass + " max-w-xs"} autoComplete="off" />
          </label>
          <button type="submit" disabled={pending} className="rounded-md border border-primary/50 px-4 py-2 text-sm text-primary">
            Save opening matchups
          </button>
        </form>
      </div>
    );
  }

  if (section === "results") {
    return (
      <div className="space-y-3">
        {message ? <p className="text-sm text-primary">{message}</p> : null}
        {pendingResult ? (
          <div className="rounded-xl border border-error/50 bg-error/10 p-4 text-sm">
            <p>{pendingResult.message}</p>
            <button
              type="button"
              className="mt-3 rounded-md bg-error px-3 py-1.5 text-sm font-semibold"
              onClick={() =>
                startTransition(async () => {
                  const result = await setMatchWinner(
                    league.id,
                    pendingResult.matchId,
                    pendingResult.winnerId,
                    true,
                    { scoreA: pendingResult.scoreA, scoreB: pendingResult.scoreB },
                  );
                  setMessage(result.ok ? "Result corrected. Predictions were not changed." : result.error);
                  if (result.ok) setPendingResult(null);
                })
              }
            >
              Clear downstream results and save
            </button>
          </div>
        ) : null}
        {ordered.map((match) => {
          const ready = Boolean(match.teamAId && match.teamBId);
          return (
            <form
              key={match.id}
              className="space-y-3 rounded-xl border border-border bg-surface p-4"
              onSubmit={(event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                const winnerId = String(form.get("winner") ?? "") || null;
                const scoreA = numberOrNull(form.get("scoreA"));
                const scoreB = numberOrNull(form.get("scoreB"));
                startTransition(async () => {
                  const result = await setMatchWinner(league.id, match.id, winnerId, false, {
                    scoreA,
                    scoreB,
                  });
                  if (!result.ok && "needsConfirmation" in result && result.needsConfirmation) {
                    setPendingResult({ matchId: match.id, winnerId, scoreA, scoreB, message: result.error });
                    return;
                  }
                  setPendingResult(null);
                  setMessage(result.ok ? "Result saved. The bracket advanced. Predictions were not changed." : result.error);
                });
              }}
            >
              <div>
                <p className="text-xs uppercase tracking-wide text-muted">{matchLabel(match, graph)}</p>
                <p className="mt-1 text-sm">
                  {name(match.teamAId)} vs {name(match.teamBId)}
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="text-xs uppercase text-muted">
                  Team 1 score
                  <input
                    name="scoreA"
                    type="number"
                    min={0}
                    defaultValue={match.scoreA ?? ""}
                    disabled={!ready}
                    className={fieldClass}
                  />
                </label>
                <label className="text-xs uppercase text-muted">
                  Team 2 score
                  <input
                    name="scoreB"
                    type="number"
                    min={0}
                    defaultValue={match.scoreB ?? ""}
                    disabled={!ready}
                    className={fieldClass}
                  />
                </label>
                <label className="text-xs uppercase text-muted">
                  Winner
                  <select name="winner" defaultValue={match.winnerId ?? ""} disabled={!ready || pending} className={fieldClass}>
                    <option value="">No winner yet</option>
                    {match.teamAId ? <option value={match.teamAId}>{name(match.teamAId)}</option> : null}
                    {match.teamBId ? <option value={match.teamBId}>{name(match.teamBId)}</option> : null}
                  </select>
                </label>
              </div>
              <button
                type="submit"
                disabled={pending || !ready}
                className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-on-primary disabled:opacity-50"
              >
                Save Result
              </button>
            </form>
          );
        })}
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {message ? <p className="text-sm text-primary">{message}</p> : null}
      <section>
        <h2 className="font-display text-lg font-semibold uppercase">Regenerate bracket</h2>
        <p className="mt-1 text-sm text-muted">
          Builds a new bracket and its winner and loser links from the current seeds. Saved predictions are kept.
          {league.status !== "draft" ? " Type REGENERATE to confirm a published bracket." : ""}
        </p>
        <form
          className="mt-4 grid gap-3 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            startTransition(async () => {
              const result = await regenerateBracket({
                leagueId: league.id,
                format: String(form.get("format")) as TournamentFormat,
                teamCount: Number(form.get("teamCount")),
                seriesFormat: String(form.get("series")) as SeriesFormat,
                confirm: String(form.get("confirm") ?? "") || null,
              });
              setMessage(result.ok ? "Bracket regenerated. Existing predictions were kept." : result.error);
            });
          }}
        >
          <label className="text-xs uppercase text-muted">
            Format
            <select name="format" defaultValue={league.format} className={fieldClass}>
              <option value="single_elimination">Single elimination</option>
              <option value="double_elimination">Double elimination</option>
            </select>
          </label>
          <label className="text-xs uppercase text-muted">
            Teams
            <select name="teamCount" defaultValue={String(league.team_count)} className={fieldClass}>
              <option value="4">4</option>
              <option value="8">8</option>
              <option value="16">16</option>
            </select>
          </label>
          <label className="text-xs uppercase text-muted">
            Default series
            <select name="series" defaultValue={league.default_series_format} className={fieldClass}>
              <option value="bo1">BO1</option>
              <option value="bo3">BO3</option>
              <option value="bo5">BO5</option>
            </select>
          </label>
          <label className="text-xs uppercase text-muted">
            Confirmation
            <input name="confirm" className={fieldClass} placeholder="REGENERATE" autoComplete="off" />
          </label>
          <button type="submit" disabled={pending} className="w-fit rounded-md bg-primary px-4 py-2 text-sm font-semibold text-on-primary">
            Regenerate
          </button>
        </form>
      </section>

      <details className="rounded-xl border border-border p-4">
        <summary className="cursor-pointer font-display text-lg font-semibold uppercase">
          Advanced Bracket Settings
        </summary>
        <div className="mt-4 space-y-8">
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              startTransition(async () => {
                const result = await updateMatchSettings({
                  leagueId: league.id,
                  rows: graph.map((match) => ({
                    matchId: match.id,
                    seriesFormat: String(form.get(`series-${match.id}`) ?? "bo3") as SeriesFormat,
                    points: Number(form.get(`points-${match.id}`) ?? match.points ?? 0),
                  })),
                });
                setMessage(result.ok ? "Series formats and point values saved." : result.error);
              });
            }}
          >
            <div>
              <h3 className="font-display text-base font-semibold uppercase">Series format and points</h3>
              <p className="mt-1 text-sm text-muted">
                Series length is the BO1, BO3, or BO5 setting. Points are the scoring weight for a correct pick,
                filled in when the bracket is created. Match dates are not used for progression.
              </p>
            </div>
            {ordered.map((match) => (
              <div key={match.id} className="grid gap-2 sm:grid-cols-[1fr_8rem_6rem] sm:items-center">
                <p className="text-sm text-muted">{matchLabel(match, graph)}</p>
                <select name={`series-${match.id}`} defaultValue={match.seriesFormat} className={fieldClass}>
                  <option value="bo1">BO1</option>
                  <option value="bo3">BO3</option>
                  <option value="bo5">BO5</option>
                </select>
                <input
                  name={`points-${match.id}`}
                  type="number"
                  defaultValue={match.points ?? 0}
                  aria-label={`${matchLabel(match, graph)} points`}
                  className={fieldClass}
                />
              </div>
            ))}
            <button type="submit" disabled={pending} className="rounded-md border border-primary/50 px-4 py-2 text-sm text-primary">
              Save series and points
            </button>
          </form>

          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              startTransition(async () => {
                const result = await saveProgression({
                  leagueId: league.id,
                  confirm: String(form.get("confirm") ?? "") || null,
                  links: graph.map((match) => ({
                    matchId: match.id,
                    nextMatchId: String(form.get(`next-${match.id}`) ?? "") || null,
                    nextSlot: slotValue(form.get(`next-slot-${match.id}`)),
                    loserNextMatchId: String(form.get(`loser-${match.id}`) ?? "") || null,
                    loserNextSlot: slotValue(form.get(`loser-slot-${match.id}`)),
                  })),
                });
                setMessage(result.ok ? "Progression saved." : result.error);
              });
            }}
          >
            <div>
              <h3 className="font-display text-base font-semibold uppercase">Progression links</h3>
              <p className="mt-1 text-sm text-muted">
                Created automatically with the bracket. Change them only for a nonstandard structure.
                Cycles, duplicate slots, and broken elimination paths are rejected.
                {legacy ? " This 8-team bracket has no loser links." : ""}
              </p>
            </div>
            {ordered.map((match) => (
              <div key={match.id} className="grid gap-2 rounded-xl border border-border p-3 lg:grid-cols-[10rem_1fr_4rem_1fr_4rem]">
                <p className="text-xs uppercase text-muted">{matchLabel(match, graph)}</p>
                <MatchSelect name={`next-${match.id}`} matches={graph} current={match.nextMatchId} />
                <SlotSelect name={`next-slot-${match.id}`} value={match.nextSlot} />
                <MatchSelect name={`loser-${match.id}`} matches={graph} current={match.loserNextMatchId} />
                <SlotSelect name={`loser-slot-${match.id}`} value={match.loserNextSlot} />
              </div>
            ))}
            <label className="block text-xs uppercase text-muted">
              Type APPLY if this tournament is published
              <input name="confirm" className={fieldClass + " max-w-xs"} autoComplete="off" />
            </label>
            <button type="submit" disabled={pending} className="rounded-md border border-primary/50 px-4 py-2 text-sm text-primary">
              Save progression
            </button>
          </form>

          <form
            className="grid gap-3 sm:grid-cols-2"
            onSubmit={(event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              startTransition(async () => {
                const result = await setManualParticipants({
                  leagueId: league.id,
                  matchId: String(form.get("matchId") ?? ""),
                  teamAId: String(form.get("teamA") ?? "") || null,
                  teamBId: String(form.get("teamB") ?? "") || null,
                  confirm: String(form.get("confirm") ?? "") || null,
                });
                setMessage(result.ok ? "Participants overridden." : result.error);
              });
            }}
          >
            <div className="sm:col-span-2">
              <h3 className="font-display text-base font-semibold uppercase">Manual participants</h3>
              <p className="mt-1 text-sm text-muted">
                Overrides who is in one match and stops automatic advancement from replacing them.
              </p>
            </div>
            <label className="text-xs uppercase text-muted sm:col-span-2">
              Match
              <select name="matchId" className={fieldClass}>
                {ordered.map((match) => (
                  <option key={match.id} value={match.id}>
                    {matchLabel(match, graph)}
                  </option>
                ))}
              </select>
            </label>
            <TeamSelect name="teamA" teams={teams} defaultValue={null} />
            <TeamSelect name="teamB" teams={teams} defaultValue={null} />
            <label className="text-xs uppercase text-muted sm:col-span-2">
              Type APPLY if this tournament is published
              <input name="confirm" className={fieldClass + " max-w-xs"} autoComplete="off" />
            </label>
            <button type="submit" disabled={pending} className="w-fit rounded-md border border-primary/50 px-4 py-2 text-sm text-primary">
              Override participants
            </button>
          </form>
        </div>
      </details>
    </div>
  );
}
function TeamSelect({
  name,
  teams,
  defaultValue,
}: {
  name: string;
  teams: Team[];
  defaultValue: string | null;
}) {
  return (
    <select name={name} defaultValue={defaultValue ?? ""} className={fieldClass}>
      <option value="">TBD</option>
      {teams
        .slice()
        .sort((a, b) => (a.seed ?? 99) - (b.seed ?? 99))
        .map((team) => (
          <option key={team.id} value={team.id}>
            #{team.seed} {team.name}
          </option>
        ))}
    </select>
  );
}

function MatchSelect({
  name,
  matches,
  current,
}: {
  name: string;
  matches: ReturnType<typeof fromDbMatch>[];
  current: string | null;
}) {
  return (
    <select name={name} defaultValue={current ?? ""} className={fieldClass}>
      <option value="">None</option>
      {matches.map((match) => (
        <option key={match.id} value={match.id}>
          {matchLabel(match, matches)}
        </option>
      ))}
    </select>
  );
}

function SlotSelect({ name, value }: { name: string; value: "a" | "b" | null }) {
  return (
    <select name={name} defaultValue={value ?? ""} className={fieldClass}>
      <option value="">Slot</option>
      <option value="a">A</option>
      <option value="b">B</option>
    </select>
  );
}

function slotValue(value: FormDataEntryValue | null): "a" | "b" | null {
  return value === "a" || value === "b" ? value : null;
}

function numberOrNull(value: FormDataEntryValue | null | undefined) {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}
