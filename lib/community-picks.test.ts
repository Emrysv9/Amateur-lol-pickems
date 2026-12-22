import assert from "node:assert/strict";
import test from "node:test";
import { generateBracket, withTeams, type GraphMatch } from "./bracket/engine.ts";
import {
  computeMatchCommunityRates,
  lookupDisplayedPairingRate,
} from "./community-picks.ts";
import type { Match } from "./types.ts";

function toDb(match: GraphMatch, leagueId: string): Match {
  return {
    id: match.id,
    league_id: leagueId,
    round: match.round,
    slot: match.slot,
    team_a_id: match.teamAId,
    team_b_id: match.teamBId,
    winner_id: match.winnerId,
    next_match_id: match.nextMatchId,
    next_slot: match.nextSlot,
    bracket: match.bracket,
    round_number: match.roundNumber,
    loser_next_match_id: match.loserNextMatchId,
    loser_next_slot: match.loserNextSlot,
    series_format: match.seriesFormat,
    score_a: match.scoreA,
    score_b: match.scoreB,
    status: match.status,
    scheduled_at: match.scheduledAt,
    points: match.points,
    manual_participants: match.manualParticipants,
  };
}

function seeded(format: "single_elimination" | "double_elimination", count: number, leagueId: string) {
  return withTeams(
    generateBracket({
      format,
      teamCount: count,
      seriesFormat: "bo3",
      points: { quarterfinal: 1, semifinal: 2, final: 4 },
    }),
    Array.from({ length: count }, (_, index) => ({ id: `${leagueId}-s${index + 1}`, seed: index + 1 })),
  ).map((match) => toDb(match, leagueId));
}

function pickAll(matches: Match[], winner: "a" | "b") {
  const selections: Record<string, string> = {};
  for (const match of matches) {
    const teamId = winner === "a" ? match.team_a_id : match.team_b_id;
    if (teamId) selections[match.id] = teamId;
  }
  return { selections };
}

test("opening match percentages use submitted predictions only", () => {
  const matches = seeded("single_elimination", 8, "avl");
  const opening = matches.find((match) => match.round === "quarterfinal" && match.slot === 1)!;
  const rates = computeMatchCommunityRates(matches, [
    { selections: { [opening.id]: opening.team_a_id! } },
    { selections: { [opening.id]: opening.team_a_id! } },
    { selections: { [opening.id]: opening.team_b_id! } },
  ]);
  const displayed = lookupDisplayedPairingRate(rates, opening.id, opening.team_a_id, opening.team_b_id);
  assert.deepEqual(displayed, { teamAPercent: 67, teamBPercent: 33, sampleSize: 3 });
});

test("double-elimination later rounds only compare the same predicted pairing", () => {
  const matches = seeded("double_elimination", 4, "acl");
  const upper = matches.filter((match) => match.bracket === "upper" && match.round_number === 1);
  const upperFinal = matches.find((match) => match.bracket === "upper" && match.round_number === 2)!;
  const first = {
    selections: {
      [upper[0].id]: upper[0].team_a_id!,
      [upper[1].id]: upper[1].team_a_id!,
      [upperFinal.id]: upper[0].team_a_id!,
    },
  };
  const second = {
    selections: {
      [upper[0].id]: upper[0].team_b_id!,
      [upper[1].id]: upper[1].team_a_id!,
      [upperFinal.id]: upper[1].team_a_id!,
    },
  };
  const rates = computeMatchCommunityRates(matches, [first, second]);
  const samePair = lookupDisplayedPairingRate(
    rates,
    upperFinal.id,
    upper[0].team_a_id,
    upper[1].team_a_id,
  );
  const otherPair = lookupDisplayedPairingRate(
    rates,
    upperFinal.id,
    upper[0].team_b_id,
    upper[1].team_a_id,
  );
  assert.equal(samePair?.sampleSize, 1);
  assert.equal(samePair?.teamAPercent, 100);
  assert.equal(otherPair?.sampleSize, 1);
  assert.equal(otherPair?.teamBPercent, 100);
});

test("a matchup with no eligible predictions reports an empty sample", () => {
  const matches = seeded("single_elimination", 8, "empty");
  const opening = matches.find((match) => match.round === "quarterfinal")!;
  const rates = computeMatchCommunityRates(matches, []);
  assert.deepEqual(
    lookupDisplayedPairingRate(rates, opening.id, opening.team_a_id, opening.team_b_id),
    { teamAPercent: 0, teamBPercent: 0, sampleSize: 0 },
  );
});

test("community rates stay isolated to the matches they were computed from", () => {
  const avl = seeded("single_elimination", 8, "avl");
  const avlOpening = avl.find((match) => match.round === "quarterfinal" && match.slot === 1)!;
  const rates = computeMatchCommunityRates(avl, [pickAll(avl, "a")]);
  assert.equal(
    lookupDisplayedPairingRate(rates, avlOpening.id, avlOpening.team_a_id, avlOpening.team_b_id)?.sampleSize,
    1,
  );
  assert.equal(rates.every((rate) => avl.some((match) => match.id === rate.matchId)), true);
});
