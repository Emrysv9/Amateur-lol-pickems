import assert from "node:assert/strict";
import test from "node:test";
import { generateBracket, scoreGraph, withTeams, type GraphMatch } from "../bracket/engine.ts";
import {
  applyScoringPreset,
  defaultDoubleSeries,
  maximumScore,
  scoringLocked,
  scoringRounds,
  scoringWriteError,
} from "./rounds.ts";

const LEGACY = {
  points_quarterfinal: 10,
  points_semifinal: 25,
  points_final: 50,
  points_champion: 100,
  scoring_mode: null,
  format: "single_elimination",
};

function bracket(format: "single_elimination" | "double_elimination", count: number) {
  return withTeams(
    generateBracket({
      format,
      teamCount: count,
      seriesFormat: "bo3",
      points: { quarterfinal: 1, semifinal: 2, final: 4 },
    }),
    Array.from({ length: count }, (_, index) => ({ id: `s${index + 1}`, seed: index + 1 })),
  );
}

function decided(matches: GraphMatch[]) {
  return matches.map((match) => ({
    ...match,
    winnerId: match.teamAId ?? match.teamBId ?? "s1",
  }));
}

test("double-elimination defaults total 75 and label each 16-team round", () => {
  const matches = applyScoringPreset(bracket("double_elimination", 16), "double_elimination", {
    ...LEGACY,
    scoring_mode: "double_elimination",
    format: "double_elimination",
    points_champion: 0,
  });
  const league = {
    ...LEGACY,
    scoring_mode: "double_elimination" as const,
    format: "double_elimination",
    points_champion: 0,
  };
  const rounds = scoringRounds(matches, league);
  assert.deepEqual(
    rounds.map((round) => [round.round, round.matchCount, round.points]),
    [
      ["Upper Round 1", 8, 1],
      ["Upper Quarterfinals", 4, 2],
      ["Upper Semifinals", 2, 3],
      ["Upper Final", 1, 6],
      ["Lower Round 1", 4, 1],
      ["Lower Round 2", 4, 2],
      ["Lower Round 3", 2, 3],
      ["Lower Quarterfinals", 2, 4],
      ["Lower Semifinals", 1, 5],
      ["Lower Finals", 1, 6],
      ["Grand Final", 1, 10],
    ],
  );
  assert.equal(maximumScore(matches, league), 75);
  assert.equal(rounds.some((round) => round.key === "champion"), false);
});

test("custom upper-bracket scoring awards only the configured upper points", () => {
  const league = {
    ...LEGACY,
    scoring_mode: "custom" as const,
    format: "double_elimination",
    points_champion: 0,
  };
  const matches = decided(
    applyScoringPreset(bracket("double_elimination", 16), "double_elimination", league).map((match) =>
      match.bracket === "upper" && match.roundNumber === 1 ? { ...match, points: 7 } : match,
    ),
  );
  const upper = matches.find((match) => match.bracket === "upper" && match.roundNumber === 1)!;
  const score = scoreGraph(
    { selections: { [upper.id]: upper.winnerId! }, championTeamId: upper.winnerId },
    matches,
    league,
  );
  assert.equal(score, 7);
});

test("custom lower-bracket scoring awards only the configured lower points", () => {
  const league = {
    ...LEGACY,
    scoring_mode: "custom" as const,
    format: "double_elimination",
    points_champion: 0,
  };
  const matches = decided(
    applyScoringPreset(bracket("double_elimination", 16), "double_elimination", league).map((match) =>
      match.bracket === "lower" && match.roundNumber === 4 ? { ...match, points: 9 } : match,
    ),
  );
  const lower = matches.find((match) => match.bracket === "lower" && match.roundNumber === 4)!;
  const score = scoreGraph(
    { selections: { [lower.id]: lower.winnerId! }, championTeamId: null },
    matches,
    league,
  );
  assert.equal(score, 9);
});

test("grand final scoring uses the match value and does not add a second champion bonus", () => {
  const league = {
    ...LEGACY,
    scoring_mode: "double_elimination" as const,
    format: "double_elimination",
    points_champion: 100,
  };
  const matches = decided(applyScoringPreset(bracket("double_elimination", 16), "double_elimination", league));
  const grand = matches.find((match) => match.bracket === "grand_final")!;
  assert.equal(grand.points, 10);
  assert.equal(
    scoreGraph({ selections: { [grand.id]: grand.winnerId! }, championTeamId: grand.winnerId }, matches, league),
    10,
  );
  assert.equal(
    scoreGraph({ selections: { [grand.id]: "someone-else" }, championTeamId: grand.winnerId }, matches, league),
    0,
  );
});

test("a correct winner still scores when the predicted opponent is different", () => {
  const league = {
    ...LEGACY,
    scoring_mode: "custom" as const,
    format: "double_elimination",
    points_champion: 0,
  };
  const matches = applyScoringPreset(bracket("double_elimination", 4), "double_elimination", league);
  const opening = matches.find((match) => match.bracket === "upper" && match.roundNumber === 1)!;
  const played = matches.map((match) =>
    match.id === opening.id
      ? { ...match, teamAId: "other-a", teamBId: "other-b", winnerId: opening.teamAId }
      : match,
  );
  const score = scoreGraph(
    { selections: { [opening.id]: opening.teamAId! }, championTeamId: null },
    played,
    league,
  );
  assert.equal(score, opening.points);
});

test("scoring one tournament does not change another tournament's maximum", () => {
  const league = {
    ...LEGACY,
    scoring_mode: "double_elimination" as const,
    format: "double_elimination",
    points_champion: 0,
  };
  const winter = applyScoringPreset(bracket("double_elimination", 16), "double_elimination", league);
  const academy = applyScoringPreset(bracket("single_elimination", 4), "classic", {
    ...LEGACY,
    scoring_mode: "classic",
  });
  const changed = winter.map((match) =>
    match.bracket === "grand_final" ? { ...match, points: 15 } : match,
  );
  assert.equal(maximumScore(winter, league), 75);
  assert.equal(maximumScore(changed, league), 80);
  assert.equal(
    maximumScore(academy, { ...LEGACY, scoring_mode: "classic" }),
    maximumScore(academy, { ...LEGACY, scoring_mode: "classic" }),
  );
  assert.equal(academy.every((match, index) => match.points === academy[index].points), true);
});

test("legacy scoring stays on the original formula when scoring_mode is empty", () => {
  const matches = [
    { id: "qf1", round: "quarterfinal", bracket: "upper", points: null, winnerId: "a", nextMatchId: "sf1" },
    { id: "sf1", round: "semifinal", bracket: "upper", points: null, winnerId: "a", nextMatchId: "f" },
    { id: "f", round: "final", bracket: "upper", points: null, winnerId: "a", nextMatchId: null },
  ];
  assert.equal(
    scoreGraph({ selections: { qf1: "a", sf1: "a", f: "a" }, championTeamId: "a" }, matches, LEGACY),
    185,
  );
});

test("archived and closed tournaments keep scoring locked", () => {
  assert.equal(scoringLocked({ status: "archived", submissions_locked: false, lock_at: null }), true);
  assert.equal(
    scoringLocked({ status: "active", submissions_locked: true, lock_at: null }),
    true,
  );
  assert.equal(scoringLocked({ status: "draft", submissions_locked: false, lock_at: null }), false);
  assert.match(scoringWriteError({ status: "archived" }) ?? "", /archived/);
  const archivedScore = scoreGraph(
    { selections: { f: "a" }, championTeamId: "a" },
    [{ id: "f", round: "final", bracket: "upper", points: 50, winnerId: "a", nextMatchId: null }],
    LEGACY,
  );
  assert.equal(archivedScore, 150);
});

test("double-elimination series defaults keep early rounds on BO3", () => {
  const matches = bracket("double_elimination", 16);
  const upperOpen = matches.find((match) => match.id === "UB-R1-1")!;
  const upperFinal = matches.find((match) => match.bracket === "upper" && match.roundNumber === 4)!;
  const lowerQuarter = matches.find((match) => match.bracket === "lower" && match.roundNumber === 4)!;
  const grand = matches.find((match) => match.bracket === "grand_final")!;
  assert.equal(defaultDoubleSeries(upperOpen, matches), "bo3");
  assert.equal(defaultDoubleSeries(upperFinal, matches), "bo5");
  assert.equal(defaultDoubleSeries(lowerQuarter, matches), "bo5");
  assert.equal(defaultDoubleSeries(grand, matches), "bo5");
  const before = upperFinal.points;
  const changed = { ...upperFinal, seriesFormat: "bo5" as const };
  assert.equal(changed.points, before);
});
