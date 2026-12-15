"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  applySeededQuarterfinals,
  removeTeamLogo,
  resetLeague,
  setMatchWinner,
  setSubmissionsLocked,
  updateLeagueDetails,
  updateQuarterfinals,
  updateScoring,
  updateTeams,
  uploadTeamLogo,
} from "@/lib/actions/admin";
import { setLeagueStatus } from "@/lib/actions/tournament";
import { isLegacyEightTeamBracket } from "@/lib/bracket/engine";
import { AdminBracketManager, CreateTournamentForm } from "@/components/admin-bracket-manager";
import { TeamLogo } from "@/components/team-logo";
import { isoToEasternLocal } from "@/lib/eastern-time";
import type { League, Match, Team } from "@/lib/types";

const fieldClass =
  "mt-1 w-full rounded-md border border-border bg-background/40 px-2 py-1.5 text-sm text-foreground";

export function AdminPanel({
  league,
  leagues,
  matches,
  teams,
}: {
  league: League;
  leagues: League[];
  matches: Match[];
  teams: Team[];
}) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [confirmPairings, setConfirmPairings] = useState("");
  const [pendingResult, setPendingResult] = useState<{
    matchId: string;
    winnerId: string | null;
    message: string;
  } | null>(null);
  const [pending, startTransition] = useTransition();
  const legacy = isLegacyEightTeamBracket(matches);

  const rounds: Array<{ key: Match["round"]; label: string }> = [
    { key: "quarterfinal", label: "Enter winners" },
    { key: "semifinal", label: "Semifinals" },
    { key: "final", label: "Final" },
  ];

  const qf = matches
    .filter((m) => m.round === "quarterfinal")
    .sort((a, b) => a.slot - b.slot);

  function name(id: string | null) {
    if (!id) return "TBD";
    return teams.find((t) => t.id === id)?.name ?? "TBD";
  }

  return (
    <div className="space-y-10">
      {league.status === "archived" ? (
        <p className="rounded-xl border border-primary/40 bg-primary/10 px-4 py-3 text-sm text-primary">
          This tournament is archived and read-only. Restore it to manage it again.
          Restoring keeps predictions locked.
        </p>
      ) : null}
      {message ? <p className="text-sm text-primary">{message}</p> : null}
      <CreateTournamentForm />

      <section className="rounded-2xl border border-border bg-surface p-6">
        <h2 className="font-display text-xl font-semibold uppercase">
          Tournament Settings
        </h2>
        <p className="mt-1 text-sm text-muted">
          Editing this tournament does not change any other tournament. Publishing
          leaves the other active tournaments public.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <select
            className={fieldClass + " max-w-md"}
            value={league.id}
            onChange={(event) => router.push(`/admin?league=${event.target.value}`)}
          >
            {leagues.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} · {item.status}
              </option>
            ))}
          </select>
          {league.status === "archived" ? (
            <button
              type="button"
              disabled={pending}
              onClick={() =>
                startTransition(async () => {
                  const result = await setLeagueStatus(league.id, "active", false);
                  if (!result.ok && result.needsConfirmation) {
                    if (!window.confirm(result.error)) return;
                    const restored = await setLeagueStatus(league.id, "active", true);
                    setMessage(
                      restored.ok
                        ? "Tournament restored. Predictions stay locked until you unlock them."
                        : restored.error,
                    );
                    return;
                  }
                  setMessage(result.ok ? "Tournament restored." : result.error);
                })
              }
              className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-on-primary disabled:opacity-50"
            >
              Restore tournament
            </button>
          ) : (
            <button
              type="button"
              disabled={pending || league.status === "active"}
              onClick={() =>
                startTransition(async () => {
                  const result = await setLeagueStatus(league.id, "active", false);
                  if (!result.ok && result.needsConfirmation) {
                    if (!window.confirm(result.error)) return;
                    const published = await setLeagueStatus(league.id, "active", true);
                    setMessage(published.ok ? "This tournament is now public." : published.error);
                    return;
                  }
                  setMessage(result.ok ? "This tournament is now public." : result.error);
                })
              }
              className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-on-primary disabled:opacity-50"
            >
              Make public
            </button>
          )}
          {league.status === "active" ? (
            <button
              type="button"
              disabled={pending}
              onClick={() =>
                startTransition(async () => {
                  const result = await setLeagueStatus(league.id, "archived", false);
                  if (!result.ok && result.needsConfirmation) {
                    if (!window.confirm(result.error)) return;
                    const archived = await setLeagueStatus(league.id, "archived", true);
                    setMessage(archived.ok ? "Tournament archived. Its data was kept." : archived.error);
                    return;
                  }
                  setMessage(result.ok ? "Tournament archived." : result.error);
                })
              }
              className="rounded-md border border-error/50 px-4 py-2 text-sm font-semibold text-error disabled:opacity-50"
            >
              Archive tournament
            </button>
          ) : null}
        </div>

        <form
          className="mt-4 grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            startTransition(async () => {
              const result = await updateLeagueDetails({
                leagueId: league.id,
                name: String(form.get("name") ?? ""),
                description: String(form.get("description") ?? ""),
                lockAtLocal: String(form.get("lockAt") ?? ""),
                startsAtLocal: String(form.get("startsAt") ?? ""),
                endsAtLocal: String(form.get("endsAt") ?? ""),
              });
              setMessage(result.ok ? "League details saved." : result.error);
            });
          }}
        >
          <label className="text-xs uppercase text-muted">
            Name
            <input name="name" required defaultValue={league.name} className={fieldClass} />
          </label>
          <label className="text-xs uppercase text-muted">
            Description
            <textarea
              name="description"
              rows={3}
              defaultValue={league.description ?? ""}
              className={fieldClass}
            />
          </label>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-xs uppercase text-muted">
              Start (Eastern)
              <input
                name="startsAt"
                type="datetime-local"
                defaultValue={isoToEasternLocal(league.starts_at)}
                className={fieldClass}
              />
            </label>
            <label className="text-xs uppercase text-muted">
              End (Eastern)
              <input
                name="endsAt"
                type="datetime-local"
                defaultValue={isoToEasternLocal(league.ends_at)}
                className={fieldClass}
              />
            </label>
            <label className="text-xs uppercase text-muted">
              Predictions lock (Eastern)
              <input
                name="lockAt"
                type="datetime-local"
                defaultValue={isoToEasternLocal(league.lock_at)}
                className={fieldClass}
              />
            </label>
          </div>
          <button
            type="submit"
            disabled={pending}
            className="w-fit rounded-md bg-primary px-4 py-2 text-sm font-semibold text-on-primary"
          >
            Save league details
          </button>
        </form>
        <div className="mt-6 border-t border-border pt-4">
          <p className="text-sm text-muted">
            Locking makes every bracket read-only. Players keep the picks they already saved.
          </p>
          <button
            type="button"
            disabled={pending}
            onClick={() =>
              startTransition(async () => {
                const result = await setSubmissionsLocked(league.id, !league.submissions_locked);
                setMessage(
                  result.ok
                    ? league.submissions_locked
                      ? "Predictions unlocked."
                      : "Predictions are locked."
                    : result.error,
                );
              })
            }
            className="mt-3 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-on-primary"
          >
            {league.submissions_locked ? "Unlock predictions" : "Lock predictions"}
          </button>
        </div>
      </section>

      <section className="rounded-2xl border border-border bg-surface p-6">
        <h2 className="font-display text-xl font-semibold uppercase">
          Teams & Seeding
        </h2>
        <p className="mt-1 text-sm text-muted">
          {legacy
            ? "Seed 1 plays seed 8, 2 vs 7, 3 vs 6, and 4 vs 5 after you apply pairings."
            : "Seeds fill the opening matches when the bracket is generated. Opening matchups can be rearranged below."}
        </p>
        <form
          className="mt-4 space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            const rows = teams.map((team) => ({
              id: team.id,
              name: String(form.get(`name-${team.id}`) ?? ""),
              seed: Number(form.get(`seed-${team.id}`)),
            }));
            startTransition(async () => {
              const result = await updateTeams(league.id, rows);
              setMessage(result.ok ? "Teams saved." : result.error);
            });
          }}
        >
          {teams
            .slice()
            .sort((a, b) => (a.seed ?? 99) - (b.seed ?? 99))
            .map((team) => (
              <div
                key={team.id}
                className="grid grid-cols-[2rem_4rem_1fr] items-center gap-2 sm:grid-cols-[2rem_4rem_1fr_auto]"
              >
                <TeamLogo team={team} size="md" />
                <input
                  name={`seed-${team.id}`}
                  type="number"
                  min={1}
                  max={Math.max(league.team_count, teams.length, 8)}
                  defaultValue={team.seed ?? undefined}
                  className={fieldClass}
                  aria-label="Seed"
                />
                <input
                  name={`name-${team.id}`}
                  defaultValue={team.name}
                  className={fieldClass}
                  aria-label="Team name"
                />
                <div className="col-span-3 flex flex-wrap items-center gap-2 sm:col-span-1">
                  <label className="cursor-pointer rounded-md border border-border px-2 py-1.5 text-xs text-muted hover:border-primary/50 hover:text-primary">
                    Upload logo
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/svg+xml,.png,.jpg,.jpeg,.webp,.svg"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (!file) return;
                        const body = new FormData();
                        body.set("leagueId", league.id);
                        body.set("teamId", team.id);
                        body.set("file", file);
                        startTransition(async () => {
                          const result = await uploadTeamLogo(body);
                          setMessage(result.ok ? `Logo saved for ${team.name}.` : result.error);
                        });
                      }}
                    />
                  </label>
                  {team.logo_url ? (
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() =>
                        startTransition(async () => {
                          const result = await removeTeamLogo(league.id, team.id);
                          setMessage(result.ok ? "Logo removed." : result.error);
                        })
                      }
                      className="text-xs text-muted hover:text-error"
                    >
                      Remove
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          <button
            type="submit"
            disabled={pending}
            className="mt-3 w-fit rounded-md border border-primary/50 px-4 py-2 text-sm text-primary"
          >
            Save teams
          </button>
        </form>
      </section>

      {legacy ? (
      <section className="rounded-2xl border border-border bg-surface p-6">
        <h2 className="font-display text-xl font-semibold uppercase">
          Quarterfinal pairings
        </h2>
        <p className="mt-1 text-sm text-muted">
          Changing pairings clears later-round results. Use seeds for the
          standard 1v8 / 2v7 / 3v6 / 4v5 bracket.
        </p>
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              const result = await applySeededQuarterfinals(league.id, confirmPairings || null);
              setMessage(
                result.ok ? "Applied 1v8, 2v7, 3v6, 4v5 from seeds." : result.error,
              );
            })
          }
          className="mt-4 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-on-primary"
        >
          Apply 1v8 / 2v7 / 3v6 / 4v5 from seeds
        </button>
        <form
          className="mt-6 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            const pairings = qf.map((match) => ({
              matchId: match.id,
              teamAId: String(form.get(`a-${match.id}`) ?? ""),
              teamBId: String(form.get(`b-${match.id}`) ?? ""),
            }));
            startTransition(async () => {
              const result = await updateQuarterfinals(league.id, pairings, confirmPairings || null);
              setMessage(result.ok ? "Pairings saved." : result.error);
            });
          }}
        >
          {qf.map((match) => (
              <div
                key={match.id}
                className="grid gap-2 rounded-xl border border-border p-3 sm:grid-cols-[auto_1fr_auto_1fr] sm:items-center"
              >
                <p className="self-center text-xs uppercase tracking-wider text-muted">
                  QF {match.slot}
                </p>
                <label className="flex items-center gap-2">
                  <TeamLogo
                    team={teams.find((t) => t.id === match.team_a_id) ?? null}
                    size="sm"
                  />
                  <select
                    name={`a-${match.id}`}
                    defaultValue={match.team_a_id ?? ""}
                    className={fieldClass}
                  >
                    <option value="">Team A</option>
                    {teams.map((team) => (
                      <option key={team.id} value={team.id}>
                        #{team.seed} {team.name}
                      </option>
                    ))}
                  </select>
                </label>
                <p className="self-center text-center text-xs text-muted">vs</p>
                <label className="flex items-center gap-2">
                  <TeamLogo
                    team={teams.find((t) => t.id === match.team_b_id) ?? null}
                    size="sm"
                  />
                  <select
                    name={`b-${match.id}`}
                    defaultValue={match.team_b_id ?? ""}
                    className={fieldClass}
                  >
                    <option value="">Team B</option>
                    {teams.map((team) => (
                      <option key={team.id} value={team.id}>
                        #{team.seed} {team.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
          ))}
          <label className="block text-xs uppercase text-muted">
            Type APPLY if predictions have been saved
            <input
              value={confirmPairings}
              onChange={(event) => setConfirmPairings(event.target.value)}
              className={fieldClass + " max-w-xs"}
              autoComplete="off"
            />
          </label>
          <button
            type="submit"
            disabled={pending}
            className="rounded-md border border-primary/50 px-4 py-2 text-sm text-primary"
          >
            Save pairings
          </button>
        </form>
      </section>
      ) : (
        <AdminBracketManager league={league} matches={matches} teams={teams} section="seeding" />
      )}

      {legacy ? null : (
        <section className="rounded-2xl border border-border bg-surface p-6">
          <h2 className="font-display text-xl font-semibold uppercase">Bracket Preview</h2>
          <p className="mt-1 text-sm text-muted">
            Official bracket. Player predictions are edited on the public page, not here.
          </p>
          <div className="mt-4">
            <AdminBracketManager league={league} matches={matches} teams={teams} section="preview" />
          </div>
        </section>
      )}

      <section className="space-y-3">
        <h2 className="font-display text-xl font-semibold uppercase">Match Results</h2>
        <p className="text-sm text-muted">
          Enter both scores and the winner, then save. The winner advances and the loser follows
          the bracket. Saved predictions are not changed.
        </p>
        {legacy && pendingResult ? (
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
        {legacy ? (
          rounds.map((round) => (
            <div key={round.key} className="space-y-3">
              <h3 className="font-display text-lg font-semibold uppercase">{round.label}</h3>
              {matches
                .filter((match) => match.round === round.key)
                .sort((a, b) => a.slot - b.slot)
                .map((match) => (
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
                          setPendingResult({ matchId: match.id, winnerId, message: result.error });
                          return;
                        }
                        setPendingResult(null);
                        setMessage(result.ok ? "Result saved. Predictions were not changed." : result.error);
                      });
                    }}
                  >
                    <p className="text-sm">
                      <span className="text-muted">{round.label}</span>
                      <span className="mx-2 text-muted">·</span>
                      {name(match.team_a_id)} vs {name(match.team_b_id)}
                    </p>
                    <div className="grid gap-3 sm:grid-cols-3">
                      <label className="text-xs uppercase text-muted">
                        Team 1 score
                        <input
                          name="scoreA"
                          type="number"
                          min={0}
                          defaultValue={match.score_a ?? ""}
                          className={fieldClass}
                        />
                      </label>
                      <label className="text-xs uppercase text-muted">
                        Team 2 score
                        <input
                          name="scoreB"
                          type="number"
                          min={0}
                          defaultValue={match.score_b ?? ""}
                          className={fieldClass}
                        />
                      </label>
                      <label className="text-xs uppercase text-muted">
                        Winner
                        <select
                          name="winner"
                          defaultValue={match.winner_id ?? ""}
                          disabled={!match.team_a_id || !match.team_b_id || pending}
                          className={fieldClass}
                        >
                          <option value="">No winner yet</option>
                          {match.team_a_id ? (
                            <option value={match.team_a_id}>{name(match.team_a_id)}</option>
                          ) : null}
                          {match.team_b_id ? (
                            <option value={match.team_b_id}>{name(match.team_b_id)}</option>
                          ) : null}
                        </select>
                      </label>
                    </div>
                    <button
                      type="submit"
                      disabled={pending || !match.team_a_id || !match.team_b_id}
                      className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-on-primary disabled:opacity-50"
                    >
                      Save Result
                    </button>
                  </form>
                ))}
            </div>
          ))
        ) : (
          <AdminBracketManager league={league} matches={matches} teams={teams} section="results" />
        )}
      </section>

      <details className="rounded-2xl border border-border bg-surface p-6">
        <summary className="cursor-pointer font-display text-xl font-semibold uppercase">
          Advanced Settings
        </summary>
        <div className="mt-6 space-y-8">
          <section>
            <h2 className="font-display text-lg font-semibold uppercase">Scoring</h2>
            <p className="mt-1 text-sm text-muted">
              These are the default point values. Individual series points are assigned when a
              bracket is built and can be overridden for a nonstandard bracket.
            </p>
            <form
              className="mt-4 grid gap-3 sm:grid-cols-4"
              onSubmit={(e) => {
                e.preventDefault();
                const form = new FormData(e.currentTarget);
                startTransition(async () => {
                  const result = await updateScoring(league.id, {
                    points_quarterfinal: Number(form.get("qf")),
                    points_semifinal: Number(form.get("sf")),
                    points_final: Number(form.get("final")),
                    points_champion: Number(form.get("champ")),
                  });
                  setMessage(result.ok ? "Scoring saved." : result.error);
                });
              }}
            >
              <label className="text-xs uppercase text-muted">
                Quarterfinal
                <input name="qf" type="number" defaultValue={league.points_quarterfinal} className={fieldClass} />
              </label>
              <label className="text-xs uppercase text-muted">
                Semifinal
                <input name="sf" type="number" defaultValue={league.points_semifinal} className={fieldClass} />
              </label>
              <label className="text-xs uppercase text-muted">
                Final
                <input name="final" type="number" defaultValue={league.points_final} className={fieldClass} />
              </label>
              <label className="text-xs uppercase text-muted">
                Champion
                <input name="champ" type="number" defaultValue={league.points_champion} className={fieldClass} />
              </label>
              <button
                type="submit"
                className="sm:col-span-4 mt-2 w-fit rounded-md border border-primary/50 px-4 py-2 text-sm text-primary"
              >
                Save scoring
              </button>
            </form>
          </section>
          {legacy ? null : (
            <AdminBracketManager league={league} matches={matches} teams={teams} section="advanced" />
          )}
      <section className="rounded-2xl border border-error/50 bg-error/10 p-6">
        <h2 className="font-display text-xl font-semibold uppercase text-error">
          Reset league
        </h2>
        <p className="mt-1 text-sm text-muted">
          Clears every submitted bracket and the leaderboard for{" "}
          <span className="text-primary">{league.name}</span>, unlocks
          predictions, and wipes match results. Then enter new teams below — or
          create a new tournament in the next section. This cannot be undone.
        </p>
        <form
          className="mt-4 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            startTransition(async () => {
              const result = await resetLeague({
                leagueId: league.id,
                confirm: String(form.get("confirm") ?? ""),
                resetTeamNames: form.get("resetTeams") === "on",
              });
              setMessage(
                result.ok
                  ? "League reset. Enter new team names, save teams, then apply pairings."
                  : result.error,
              );
              if (result.ok) e.currentTarget.reset();
            });
          }}
        >
          <label className="flex items-start gap-2 text-sm text-muted">
            <input
              type="checkbox"
              name="resetTeams"
              defaultChecked
              className="mt-1"
            />
            Replace team names with numbered placeholders so you can type the next roster
          </label>
          <label className="block text-xs uppercase text-muted">
            Type RESET to confirm
            <input
              name="confirm"
              autoComplete="off"
              className={fieldClass + " max-w-xs"}
              placeholder="RESET"
            />
          </label>
          <button
            type="submit"
            disabled={pending}
            className="rounded-md bg-error px-4 py-2 text-sm font-semibold text-foreground hover:bg-error/90 disabled:opacity-60"
          >
            Reset League
          </button>
        </form>
      </section>
        </div>
      </details>
    </div>
  );
}

function numberOrNull(value: FormDataEntryValue | null) {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}
