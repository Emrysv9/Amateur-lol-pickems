import Link from "next/link";
import { BracketPicker } from "@/components/bracket-picker";
import { CommunityPickRatesSection } from "@/components/community-pick-rates";
import { TournamentHero } from "@/components/tournament-hero";
import { getCurrentProfile } from "@/lib/auth";
import { getCommunityPickRates, getLeagueMatches, getLeagueTeams, getUserPick } from "@/lib/data";
import type { League } from "@/lib/types";
import { isLeagueLocked } from "@/lib/types";

export async function TournamentView({ league }: { league: League }) {
  const profile = await getCurrentProfile();
  const [teams, matches] = await Promise.all([
    getLeagueTeams(league.id),
    getLeagueMatches(league.id),
  ]);
  const [pick, communityRates] = await Promise.all([
    profile ? getUserPick(league.id, profile.id) : Promise.resolve(null),
    getCommunityPickRates(league.id, matches, teams),
  ]);
  const locked = isLeagueLocked(league);
  const archived = league.status === "archived";

  return (
    <div className="space-y-8">
      <nav className="flex flex-wrap gap-4 text-sm text-muted">
        <Link href={`/tournaments/${league.slug}`} className="text-primary">
          Bracket
        </Link>
        <Link href={`/tournaments/${league.slug}/leaderboard`} className="hover:text-primary">
          Leaderboard
        </Link>
        <Link href={archived ? "/archives" : "/tournaments"} className="hover:text-primary">
          {archived ? "Archives" : "All tournaments"}
        </Link>
      </nav>
      {archived ? (
        <p className="rounded-xl border border-primary/40 bg-primary/10 px-4 py-3 text-sm text-primary">
          This tournament is archived. The bracket, predictions, and leaderboard are read-only.
        </p>
      ) : null}
      <TournamentHero
        league={league}
        matches={matches}
        locked={locked}
        submissionCount={communityRates.submissionCount}
        profile={profile}
        pick={pick}
      />
      <BracketPicker
        league={league}
        matches={matches}
        teams={teams}
        existing={pick}
        locked={locked}
        signedIn={Boolean(profile)}
        matchRates={communityRates.matchRates}
      />
      <div className="xl:max-w-6xl">
        <CommunityPickRatesSection rates={communityRates} />
      </div>
    </div>
  );
}
