import { redirect } from "next/navigation";
import { AdminPanel } from "@/components/admin-panel";
import { CreateTournamentForm } from "@/components/admin-bracket-manager";
import { getCurrentProfile, isAdmin } from "@/lib/auth";
import {
  getActiveLeague,
  getLeagueMatches,
  getLeagues,
  getLeagueTeams,
} from "@/lib/data";

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ league?: string }>;
}) {
  const profile = await getCurrentProfile();
  const { league: requestedLeague } = await searchParams;
  if (!profile) redirect("/login?next=/admin");
  if (!isAdmin(profile)) {
    return (
      <div className="rounded-2xl border border-border bg-surface p-8">
        <h1 className="font-display text-3xl font-semibold uppercase">
          Restricted
        </h1>
        <p className="mt-3 text-sm text-muted">
          This Discord account is not in <code>ADMIN_DISCORD_IDS</code>.
        </p>
      </div>
    );
  }

  const leagues = await getLeagues();
  const active = await getActiveLeague();
  const league =
    leagues.find((item) => item.id === requestedLeague) ?? active ?? leagues[0] ?? null;
  if (!league) {
    return (
      <div className="mx-auto max-w-6xl space-y-6">
        <h1 className="font-display text-4xl font-semibold uppercase">Admin</h1>
        <CreateTournamentForm />
      </div>
    );
  }

  const [teams, matches] = await Promise.all([
    getLeagueTeams(league.id),
    getLeagueMatches(league.id),
  ]);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <p className="text-xs uppercase tracking-[0.25em] text-primary">
          Operations
        </p>
        <h1 className="font-display mt-2 text-4xl font-semibold uppercase">
          Admin
        </h1>
        <p className="mt-2 text-sm text-muted">
          Editing {league.name} ({league.status}). Drafts stay off the public site
          until you choose Make public.
        </p>
      </div>
      <AdminPanel
        league={league}
        leagues={leagues}
        matches={matches}
        teams={teams}
      />
    </div>
  );
}
