import { TournamentList } from "@/components/tournament-list";
import { getLeaguesByStatus } from "@/lib/data";

export default async function TournamentsPage() {
  const active = await getLeaguesByStatus("active");
  return (
    <TournamentList
      leagues={active}
      title="Active Tournaments"
      empty="No tournaments are active right now."
    />
  );
}
