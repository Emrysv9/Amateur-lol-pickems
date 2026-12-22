import { redirect } from "next/navigation";
import { AdminPanel } from "@/components/admin-panel";
import { CreateTournamentForm } from "@/components/admin-bracket-manager";
import { getCurrentProfile, isAdmin } from "@/lib/auth";
import { getLeagueMatches, getLeagues, getLeagueTeams } from "@/lib/data";
import type { League } from "@/lib/types";
import Link from "next/link";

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
  const league =
    leagues.find((item) => item.id === requestedLeague) ??
    leagues.find((item) => item.status === "active") ??
    leagues[0] ??
    null;
  if (!league) {
    return (
      <div className="mx-auto max-w-6xl space-y-6">
        <h1 className="font-display text-4xl font-semibold uppercase">Admin</h1>
        <AdminTournamentLists leagues={leagues} currentId={null} />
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
          Editing {league.name} ({league.status}). Each tournament keeps its own
          bracket, predictions, and leaderboard.
        </p>
      </div>
      <AdminTournamentLists leagues={leagues} currentId={league.id} />
      <AdminPanel
        key={league.id}
        league={league}
        leagues={leagues}
        matches={matches}
        teams={teams}
      />
    </div>
  );
}

function AdminTournamentLists({
  leagues,
  currentId,
}: {
  leagues: League[];
  currentId: string | null;
}) {
  const groups: Array<{ title: string; status: League["status"]; empty: string }> = [
    { title: "Active Tournaments", status: "active", empty: "No active tournaments." },
    { title: "Draft Tournaments", status: "draft", empty: "No drafts." },
    { title: "Archived Tournaments", status: "archived", empty: "No archived tournaments." },
  ];
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      {groups.map((group) => {
        const items = leagues.filter((league) => league.status === group.status);
        return (
          <section key={group.status} className="rounded-2xl border border-border bg-surface p-4">
            <h2 className="font-display text-lg font-semibold uppercase">{group.title}</h2>
            {items.length === 0 ? (
              <p className="mt-3 text-sm text-muted">{group.empty}</p>
            ) : (
              <ul className="mt-3 space-y-2">
                {items.map((league) => (
                  <li key={league.id}>
                    <Link
                      href={`/admin?league=${league.id}`}
                      className={`block rounded-md border px-3 py-2 text-sm ${
                        league.id === currentId
                          ? "border-primary text-primary"
                          : "border-border text-foreground hover:border-primary/50"
                      }`}
                    >
                      {league.name}
                      <span className="mt-1 block text-xs text-muted">
                        {league.team_count} teams · {league.format === "double_elimination" ? "Double elimination" : "Single elimination"}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
