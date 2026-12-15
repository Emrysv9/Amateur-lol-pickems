import {
  countCorrectGraph,
  decidedGraphCount,
  scoreGraph,
  type ScoreMatch,
} from "@/lib/bracket/engine";
import type { League, Match, PickRow } from "@/lib/types";

function toScoreMatch(match: Match): ScoreMatch {
  return {
    id: match.id,
    round: match.round,
    bracket: match.bracket,
    points: match.points,
    winnerId: match.winner_id,
    nextMatchId: match.next_match_id,
  };
}

export function scorePick(pick: PickRow, matches: Match[], league: League): number {
  return scoreGraph(
    { selections: pick.selections, championTeamId: pick.champion_team_id },
    matches.map(toScoreMatch),
    league,
  );
}

export function decidedPredictionCount(matches: Match[]): number {
  return decidedGraphCount(matches.map(toScoreMatch));
}

export function countCorrectPicks(pick: PickRow, matches: Match[]): number {
  return countCorrectGraph(
    { selections: pick.selections, championTeamId: pick.champion_team_id },
    matches.map(toScoreMatch),
    {
      points_quarterfinal: 0,
      points_semifinal: 0,
      points_final: 0,
      points_champion: 0,
    },
  );
}
