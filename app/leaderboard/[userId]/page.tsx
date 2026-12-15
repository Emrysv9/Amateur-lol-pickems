import { redirect } from "next/navigation";
import { getLeaguesByStatus } from "@/lib/data";
import { legacyPath } from "@/lib/tournaments/lifecycle";

export default async function PlayerRedirectPage({
  params,
}: {
  params: Promise<{ userId: string }>;
}) {
  const { userId } = await params;
  const active = await getLeaguesByStatus("active");
  const target = legacyPath(active, "player", userId);
  redirect(target ?? "/tournaments");
}
