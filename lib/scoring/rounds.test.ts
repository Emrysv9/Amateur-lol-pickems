import assert from "node:assert/strict";
import test from "node:test";
import { generateBracket, scoreGraph, withTeams, type GraphMatch } from "../bracket/engine.ts";
import {
  activeScoringLabel,
  applyDefaultDoubleSeries,
  applyScoringPreset,
  defaultDoubleSeries,
  defaultScoringMode,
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
      ["Lower Final", 1, 6],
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

test("saved double-elimination scoring ignores single-elimination point columns", () => {
  const league = {
    points_quarterfinal: 1,
    points_semifinal: 2,
    points_final: 4,
    points_champion: 8,
    scoring_mode: "double_elimination" as const,
    format: "double_elimination",
  };
  const matches = applyScoringPreset(bracket("double_elimination", 16), "double_elimination", league);
  assert.equal(maximumScore(matches, league), 75);
  const changedSingle = {
    ...league,
    points_quarterfinal: 50,
    points_semifinal: 60,
    points_final: 70,
    points_champion: 80,
  };
  assert.equal(maximumScore(matches, changedSingle), 75);
  const decidedMatches = decided(matches);
  const grand = decidedMatches.find((match) => match.bracket === "grand_final")!;
  assert.equal(
    scoreGraph(
      { selections: { [grand.id]: grand.winnerId! }, championTeamId: grand.winnerId },
      decidedMatches,
      changedSingle,
    ),
    10,
  );
});

test("legacy double-elimination tournaments keep original scoring until saved", () => {
  const matches = bracket("double_elimination", 16);
  const league = {
    points_quarterfinal: 1,
    points_semifinal: 2,
    points_final: 4,
    points_champion: 8,
    scoring_mode: null,
    format: "double_elimination",
  };
  const original = maximumScore(matches, league);
  assert.equal(maximumScore(matches, league), original);
  assert.equal(scoringRounds(matches, league).some((round) => round.key === "champion"), true);
  assert.equal(activeScoringLabel({ ...league, team_count: 16 }), "Original");
  const activated = applyScoringPreset(matches, "double_elimination", {
    ...league,
    scoring_mode: "double_elimination",
    points_champion: 0,
  });
  assert.equal(
    maximumScore(activated, { ...league, scoring_mode: "double_elimination", points_champion: 0 }),
    75,
  );
});

test("new tournaments select one scoring format from structure", () => {
  assert.equal(defaultScoringMode(8, "single_elimination"), "classic");
  assert.equal(defaultScoringMode(16, "double_elimination"), "double_elimination");
  assert.equal(defaultScoringMode(4, "single_elimination"), "custom");
  assert.equal(defaultScoringMode(4, "double_elimination"), "custom");
  assert.equal(defaultScoringMode(16, "single_elimination"), "custom");
  assert.equal(
    activeScoringLabel({ scoring_mode: "classic", format: "single_elimination", team_count: 8 }),
    "Classic 8-Team",
  );
  assert.equal(
    activeScoringLabel({
      scoring_mode: "double_elimination",
      format: "double_elimination",
      team_count: 16,
    }),
    "16-Team Double Elimination",
  );
  assert.equal(
    activeScoringLabel({ scoring_mode: null, format: "single_elimination", team_count: 8 }),
    "Classic 8-Team",
  );
});

test("scoring presets leave series format unchanged", () => {
  const matches = bracket("double_elimination", 16).map((match) => ({
    ...match,
    seriesFormat: "bo1" as const,
  }));
  const scored = applyScoringPreset(matches, "double_elimination", {
    ...LEGACY,
    scoring_mode: "double_elimination",
    format: "double_elimination",
  });
  assert.equal(scored.every((match) => match.seriesFormat === "bo1"), true);
  const withDefaults = applyDefaultDoubleSeries(scored);
  assert.equal(withDefaults.find((match) => match.bracket === "grand_final")?.seriesFormat, "bo5");
  assert.equal(withDefaults.find((match) => match.id === "UB-R1-1")?.seriesFormat, "bo3");
});

test("single-elimination scoring stays on quarters, semis, finals, and champion", () => {
  const league = {
    points_quarterfinal: 1,
    points_semifinal: 2,
    points_final: 4,
    points_champion: 8,
    scoring_mode: null,
    format: "single_elimination",
  };
  const matches = bracket("single_elimination", 8);
  assert.equal(maximumScore(matches, league), 20);
  const rounds = scoringRounds(matches, league);
  assert.deepEqual(
    rounds.map((round) => [round.round, round.points]),
    [
      ["Quarterfinals", 1],
      ["Semifinals", 2],
      ["Final", 4],
      ["Champion", 8],
    ],
  );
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

test("double-elimination scoring rounds expose a series format for each round", () => {
  const matches = applyDefaultDoubleSeries(bracket("double_elimination", 16));
  const rounds = scoringRounds(matches, {
    ...LEGACY,
    scoring_mode: "double_elimination",
    format: "double_elimination",
  });
  const upperOpen = rounds.find((round) => round.key === "upper:1");
  const grand = rounds.find((round) => round.key === "grand_final:1");
  assert.equal(upperOpen?.seriesFormat, "bo3");
  assert.equal(grand?.seriesFormat, "bo5");
  const mixed = scoringRounds(
    matches.map((match, index) =>
      match.bracket === "upper" && match.roundNumber === 1 && index === 0
        ? { ...match, seriesFormat: "bo5" as const }
        : match,
    ),
    { ...LEGACY, scoring_mode: "double_elimination", format: "double_elimination" },
  );
  assert.equal(mixed.find((round) => round.key === "upper:1")?.seriesFormat, "mixed");
});
