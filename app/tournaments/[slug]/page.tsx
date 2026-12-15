import { notFound } from "next/navigation";
import { TournamentView } from "@/components/tournament-view";
import { getLeagueBySlug } from "@/lib/data";

export default async function TournamentPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const league = await getLeagueBySlug(slug);
  if (!league || league.status === "draft") notFound();
  return <TournamentView league={league} />;
}
