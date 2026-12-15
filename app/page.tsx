import { redirect } from "next/navigation";
import { TournamentList } from "@/components/tournament-list";
import { getLeaguesByStatus } from "@/lib/data";

export default async function HomePage() {
  const active = await getLeaguesByStatus("active");
  if (active.length === 1) redirect(`/tournaments/${active[0].slug}`);

  return (
    <TournamentList
      leagues={active}
      title="Active Tournaments"
      empty="No tournaments are active right now."
    />
  );
}
