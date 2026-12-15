import { redirect } from "next/navigation";
import { getLeaguesByStatus } from "@/lib/data";
import { legacyPath } from "@/lib/tournaments/lifecycle";

export default async function LeaderboardRedirectPage() {
  const active = await getLeaguesByStatus("active");
  const target = legacyPath(active, "leaderboard");
  redirect(target ?? "/tournaments");
}
