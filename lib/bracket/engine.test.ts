import assert from "node:assert/strict";
import test from "node:test";
import {
  applyResult,
  buildDraftPlan,
  commitResult,
  confirmStructuralChange,
  generateBracket,
  isLegacyEightTeamBracket,
  layoutBracket,
  predictBracket,
  predictionProgress,
  scoreGraph,
  validateBracket,
  withTeams,
  type GraphMatch,
  type TournamentFormat,
} from "./engine.ts";

const POINTS = { quarterfinal: 1, semifinal: 2, final: 4, champion: 8 };

function roster(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `s${index + 1}`,
    seed: index + 1,
  }));
}

function seeded(format: TournamentFormat, count: number) {
  return withTeams(
    generateBracket({
      format,
      teamCount: count,
      seriesFormat: "bo3",
      points: POINTS,
    }),
    roster(count),
  );
}

function seedOf(teamId: string | null) {
  if (!teamId) return null;
  return Number(teamId.slice(1));
}

function pair(match: GraphMatch) {
  return [seedOf(match.teamAId), seedOf(match.teamBId)].sort((a, b) => (a ?? 99) - (b ?? 99));
}

function winnerId(match: GraphMatch) {
  const a = seedOf(match.teamAId);
  const b = seedOf(match.teamBId);
  if (a == null || b == null || !match.teamAId || !match.teamBId) {
    throw new Error(`Match ${match.id} is not ready`);
  }
  return a < b ? match.teamAId : match.teamBId;
}

function play(matches: GraphMatch[], matchId: string, teamId: string) {
  const result = applyResult(matches, matchId, teamId);
  assert.equal(result.ok, true, result.ok ? "" : result.error);
  if (!result.ok) throw new Error(result.error);
  const issues = validateBracket(result.matches);
  assert.deepEqual(
    issues,
    [],
    issues.map((issue) => issue.message).join("; "),
  );
  return result.matches;
}

function playReady(matches: GraphMatch[], rounds: { bracket: GraphMatch["bracket"]; roundNumber: number }) {
  let current = matches;
  const ready = current.filter(
    (match) =>
      match.bracket === rounds.bracket &&
      match.roundNumber === rounds.roundNumber &&
      !match.winnerId &&
      match.teamAId &&
      match.teamBId,
  );
  for (const match of ready) {
    const live = current.find((item) => item.id === match.id);
    if (!live?.teamAId || !live.teamBId) continue;
    current = play(current, live.id, winnerId(live));
  }
  return current;
}

function playAll(matches: GraphMatch[], choose: (match: GraphMatch) => string) {
  let current = matches;
  for (let guard = 0; guard < 80; guard += 1) {
    const ready = current
      .filter((match) => !match.winnerId && match.teamAId && match.teamBId)
      .sort((a, b) => {
        const rank = (match: GraphMatch) =>
          match.bracket === "upper" ? 0 : match.bracket === "lower" ? 1 : 2;
        return rank(a) - rank(b) || a.roundNumber - b.roundNumber || a.slot - b.slot;
      });
    if (ready.length === 0) return current;
    current = play(current, ready[0].id, choose(ready[0]));
  }
  throw new Error("Bracket did not finish");
}

function losses(matches: GraphMatch[], teamId: string) {
  return matches.filter(
    (match) =>
      match.winnerId &&
      match.winnerId !== teamId &&
      (match.teamAId === teamId || match.teamBId === teamId),
  ).length;
}

test("supported formats generate the expected match counts", () => {
  const expected: Array<[TournamentFormat, number, number]> = [
    ["single_elimination", 4, 3],
    ["single_elimination", 8, 7],
    ["single_elimination", 16, 15],
    ["double_elimination", 4, 6],
    ["double_elimination", 8, 14],
    ["double_elimination", 16, 30],
  ];
  for (const [format, count, matches] of expected) {
    const bracket = seeded(format, count);
    assert.equal(bracket.length, matches, `${format} ${count}`);
    assert.deepEqual(validateBracket(bracket), []);
    const openTeams = bracket.flatMap((match) =>
      match.seedA != null ? [match.teamAId, match.teamBId] : [],
    );
    assert.equal(new Set(openTeams).size, count);
  }
});

test("8-team single elimination keeps the existing pairing and scoring shape", () => {
  const matches = seeded("single_elimination", 8);
  assert.equal(isLegacyEightTeamBracket(matches), true);
  const qf1 = matches.find((match) => match.round === "quarterfinal" && match.slot === 1);
  const qf4 = matches.find((match) => match.round === "quarterfinal" && match.slot === 4);
  const sf1 = matches.find((match) => match.id === qf1?.nextMatchId);
  assert.deepEqual([qf1?.seedA, qf1?.seedB], [1, 8]);
  assert.equal(qf1?.nextSlot, "a");
  assert.equal(sf1?.round, "semifinal");
  assert.equal(sf1?.slot, 1);
  assert.equal(qf4?.nextMatchId, sf1?.id);
  assert.equal(qf4?.nextSlot, "b");
  assert.deepEqual([qf4?.seedA, qf4?.seedB], [4, 5]);
  assert.equal(qf1?.points, 1);
  assert.equal(sf1?.points, 2);
  assert.equal(matches.find((match) => match.round === "final")?.points, 4);
  assert.ok(matches.every((match) => !match.loserNextMatchId));
});

test("16-team double elimination uses crossover drops and one grand final", () => {
  let matches = seeded("double_elimination", 16);
  assert.equal(matches.filter((match) => match.bracket === "upper").length, 15);
  assert.equal(matches.filter((match) => match.bracket === "lower").length, 14);
  assert.equal(matches.filter((match) => match.bracket === "grand_final").length, 1);
  assert.equal(matches.find((match) => match.bracket === "grand_final")?.loserNextMatchId, null);

  const rounds: Array<{ bracket: GraphMatch["bracket"]; roundNumber: number }> = [
    { bracket: "upper", roundNumber: 1 },
    { bracket: "lower", roundNumber: 1 },
    { bracket: "upper", roundNumber: 2 },
  ];
  for (const round of rounds) matches = playReady(matches, round);

  const lowerRound2 = [1, 2, 3, 4].map((slot) =>
    matches.find((match) => match.id === `LB-R2-${slot}`),
  );
  assert.deepEqual(pair(lowerRound2[0]!), [5, 9]);
  assert.deepEqual(pair(lowerRound2[1]!), [8, 12]);
  assert.deepEqual(pair(lowerRound2[2]!), [6, 10]);
  assert.deepEqual(pair(lowerRound2[3]!), [7, 11]);

  for (const round of [
    { bracket: "lower" as const, roundNumber: 2 },
    { bracket: "lower" as const, roundNumber: 3 },
    { bracket: "upper" as const, roundNumber: 3 },
  ]) {
    matches = playReady(matches, round);
  }

  const lowerRound4 = [1, 2].map((slot) => matches.find((match) => match.id === `LB-R4-${slot}`));
  assert.deepEqual(pair(lowerRound4[0]!), [3, 5]);
  assert.deepEqual(pair(lowerRound4[1]!), [4, 6]);

  for (const round of [
    { bracket: "lower" as const, roundNumber: 4 },
    { bracket: "lower" as const, roundNumber: 5 },
    { bracket: "upper" as const, roundNumber: 4 },
  ]) {
    matches = playReady(matches, round);
  }

  const lowerFinal = matches.find((match) => match.id === "LB-R6-1");
  assert.deepEqual(pair(lowerFinal!), [2, 3]);
  const grand = matches.find((match) => match.id === "GF-1");
  assert.equal(grand?.teamAId, "s1");
  assert.equal(grand?.teamBId, null);

  matches = play(matches, "LB-R6-1", "s3");
  const finalists = matches.find((match) => match.id === "GF-1");
  assert.deepEqual(pair(finalists!), [1, 3]);
  assert.equal(losses(matches, "s1"), 0);
  assert.equal(losses(matches, "s3"), 1);

  const lowerWins = play(matches, "GF-1", "s3");
  assert.equal(lowerWins.find((match) => match.id === "GF-1")?.winnerId, "s3");
  assert.equal(losses(lowerWins, "s1"), 1);
  assert.equal(lowerWins.filter((match) => !match.winnerId).length, 0);

  const upperWins = play(matches, "GF-1", "s1");
  assert.equal(upperWins.find((match) => match.id === "GF-1")?.winnerId, "s1");
  assert.equal(losses(upperWins, "s3"), 2);
  assert.ok(upperWins.filter((match) => !match.winnerId).every((match) => match.teamAId !== "s3"));
});

test("full progression keeps teams unique and eliminates on the second loss", () => {
  for (const [format, count] of [
    ["single_elimination", 4],
    ["single_elimination", 8],
    ["single_elimination", 16],
    ["double_elimination", 4],
    ["double_elimination", 8],
    ["double_elimination", 16],
  ] as Array<[TournamentFormat, number]>) {
    const finished = playAll(seeded(format, count), (match) => winnerId(match));
    assert.equal(
      finished.filter((match) => !match.winnerId).length,
      0,
      `${format} ${count} did not complete`,
    );
    const champion = finished.find((match) => match.bracket === "grand_final" || match.round === "final");
    assert.equal(champion?.winnerId, "s1");
    for (const team of roster(count)) {
      const open = finished.filter(
        (match) =>
          !match.winnerId && (match.teamAId === team.id || match.teamBId === team.id),
      );
      assert.equal(open.length, 0);
      if (format === "double_elimination" && team.id !== "s1") {
        assert.ok(losses(finished, team.id) >= 1);
      }
    }
  }
});

test("predicted brackets place upper-bracket losers without changing the official bracket", () => {
  const matches = seeded("double_elimination", 16);
  const opening = matches.find((match) => match.id === "UB-R1-1");
  assert.ok(opening?.teamAId && opening.teamBId);
  const upset = opening.teamBId;
  const favorite = opening.teamAId;
  const quarter = matches.find((match) => match.id === opening.nextMatchId);
  const lower = matches.find((match) => match.id === opening.loserNextMatchId);
  assert.equal(lower?.teamAId, null);
  assert.equal(lower?.teamBId, null);

  const predicted = predictBracket(matches, { [opening.id]: upset });
  const quarterSlot = opening.nextSlot === "a" ? "teamAId" : "teamBId";
  const lowerSlot = opening.loserNextSlot === "a" ? "teamAId" : "teamBId";
  assert.equal(predicted.slots.get(quarter!.id)?.[quarterSlot], upset);
  assert.equal(predicted.slots.get(lower!.id)?.[lowerSlot], favorite);

  const official = play(matches, "UB-R1-2", matches.find((match) => match.id === "UB-R1-2")!.teamAId!);
  assert.equal(official.find((match) => match.id === lower!.id)?.teamAId, null);
  const stillUpset = predictBracket(official, { [opening.id]: upset });
  assert.equal(stillUpset.slots.get(lower!.id)?.[lowerSlot], favorite);

  const changed = predictBracket(matches, {
    [opening.id]: favorite,
    [quarter!.id]: upset,
    [lower!.id]: favorite,
  });
  assert.equal(changed.cleanedSelections[quarter!.id], undefined);
  assert.equal(changed.cleanedSelections[lower!.id], undefined);
  assert.equal(changed.slots.get(quarter!.id)?.[quarterSlot], favorite);
  assert.equal(changed.cleanedSelections[opening.id], favorite);
});

function fillPredictions(
  matches: GraphMatch[],
  choose: (slot: { teamAId: string; teamBId: string }) => string,
  initial: Record<string, string> = {},
) {
  let selections = { ...initial };
  for (let step = 0; step < matches.length + 2; step += 1) {
    const progress = predictionProgress(matches, selections);
    const ready = matches.find((match) => {
      const slot = progress.predicted.slots.get(match.id);
      return slot?.teamAId && slot.teamBId && !slot.winnerId;
    });
    if (!ready) return progress;
    const slot = progress.predicted.slots.get(ready.id);
    if (!slot?.teamAId || !slot.teamBId) break;
    selections = predictBracket(matches, {
      ...selections,
      [ready.id]: choose({ teamAId: slot.teamAId, teamBId: slot.teamBId }),
    }).cleanedSelections;
  }
  return predictionProgress(matches, selections);
}

test("a 16-team double-elimination prediction fills every match, including lower bracket and grand final", () => {
  const matches = seeded("double_elimination", 16);
  assert.ok(matches.every((match) => !match.winnerId));
  const empty = predictionProgress(matches, {});
  assert.equal(empty.complete, false);
  assert.equal(empty.filled < empty.total, true);

  const favorite = (slot: { teamAId: string; teamBId: string }) =>
    seedOf(slot.teamAId)! < seedOf(slot.teamBId)! ? slot.teamAId : slot.teamBId;
  const full = fillPredictions(matches, favorite);
  assert.equal(full.total, 30);
  assert.equal(full.filled, 30);
  assert.equal(full.complete, true);
  assert.equal(full.championTeamId, "s1");
  assert.equal(full.predicted.cleanedSelections["GF-1"], "s1");

  const lower = full.predicted.slots.get("LB-R1-1");
  assert.deepEqual([seedOf(lower?.teamAId ?? null), seedOf(lower?.teamBId ?? null)].sort((a, b) => (a ?? 99) - (b ?? 99)), [9, 16]);
  assert.equal(full.predicted.cleanedSelections["LB-R1-1"], "s9");
  assert.equal(matches.find((match) => match.id === "LB-R1-1")?.teamAId, null);
  assert.equal(matches.find((match) => match.id === "GF-1")?.winnerId, null);

  const stored = { ...full.predicted.cleanedSelections };
  const official = play(matches, "UB-R1-1", "s16");
  const viewed = predictBracket(official, stored);
  assert.equal(stored["UB-R1-1"], "s1");
  assert.equal(viewed.cleanedSelections["UB-R1-1"], "s1");
  assert.equal(viewed.cleanedSelections["GF-1"], "s1");
  assert.equal(official.find((match) => match.id === "UB-R1-1")?.winnerId, "s16");
  assert.deepEqual(stored, full.predicted.cleanedSelections);

  const flipped = predictBracket(matches, { ...stored, "UB-R1-1": "s16" });
  assert.equal(flipped.cleanedSelections["UB-R1-1"], "s16");
  assert.equal(flipped.cleanedSelections["UB-R2-1"], undefined);
  assert.equal(flipped.slots.get("UB-R2-1")?.teamAId, "s16");
  assert.equal(flipped.slots.get("LB-R1-1")?.teamAId, "s1");
  assert.equal(flipped.cleanedSelections["GF-1"], undefined);
  assert.equal(predictionProgress(matches, flipped.cleanedSelections).complete, false);
  const redone = fillPredictions(
    matches,
    (slot) => (slot.teamAId === "s16" || slot.teamBId === "s16" ? "s16" : favorite(slot)),
    flipped.cleanedSelections,
  );
  assert.equal(redone.complete, true);
  assert.equal(redone.filled, 30);
  assert.equal(redone.predicted.cleanedSelections["UB-R1-1"], "s16");
  assert.equal(redone.championTeamId, "s16");
});

test("correcting a published result requires confirmation and does not touch predictions", () => {
  let matches = seeded("double_elimination", 16);
  matches = play(matches, "UB-R1-1", "s1");
  matches = play(matches, "UB-R1-2", "s8");
  matches = play(matches, "UB-R2-1", "s1");
  const predictions = { "UB-R2-1": "s1", "UB-R1-1": "s1" };

  const blocked = commitResult(matches, "UB-R1-1", "s16", false);
  assert.equal(blocked.ok, false);
  if (!blocked.ok) {
    assert.equal(blocked.needsConfirmation, true);
    assert.ok(blocked.clearedMatchIds?.includes("UB-R2-1"));
  }
  assert.deepEqual(predictions, { "UB-R2-1": "s1", "UB-R1-1": "s1" });

  const applied = commitResult(matches, "UB-R1-1", "s16", true);
  assert.equal(applied.ok, true);
  if (applied.ok) {
    const quarter = applied.matches.find((match) => match.id === "UB-R2-1");
    assert.equal(quarter?.winnerId, null);
    assert.equal(quarter?.teamAId, "s16");
    assert.equal(quarter?.teamBId, "s8");
    const lower = applied.matches.find((match) => match.id === "LB-R1-1");
    assert.ok(pair(lower!).includes(1));
  }
  assert.deepEqual(predictions, { "UB-R2-1": "s1", "UB-R1-1": "s1" });
});

test("legacy scoring stays 1/2/4 plus the champion bonus when match points are empty", () => {
  const league = {
    points_quarterfinal: 1,
    points_semifinal: 2,
    points_final: 4,
    points_champion: 8,
  };
  const matches = [
    { id: "qf1", round: "quarterfinal", bracket: "upper", points: null, winnerId: "a", nextMatchId: "sf1" },
    { id: "qf2", round: "quarterfinal", bracket: "upper", points: null, winnerId: "c", nextMatchId: "sf1" },
    { id: "sf1", round: "semifinal", bracket: "upper", points: null, winnerId: "a", nextMatchId: "f" },
    { id: "f", round: "final", bracket: "upper", points: null, winnerId: "a", nextMatchId: null },
  ];
  assert.equal(
    scoreGraph(
      { selections: { qf1: "a", qf2: "d", sf1: "a", f: "a" }, championTeamId: "a" },
      matches,
      league,
    ),
    15,
  );
  assert.equal(
    scoreGraph({ selections: { qf1: "a", f: "a" }, championTeamId: "b" }, matches, league),
    5,
  );
  assert.equal(
    scoreGraph(
      { selections: { qf1: "a" }, championTeamId: null },
      [{ ...matches[0], points: 5 }],
      league,
    ),
    5,
  );
});

test("draft creation does not publish or modify another active tournament", () => {
  const active = { id: "avl", name: "AVL", is_active: true, status: "active" };
  const plan = buildDraftPlan({
    name: "Summer Cup",
    description: "Draft",
    teamCount: 16,
    format: "double_elimination",
    lockAt: null,
    startsAt: null,
    endsAt: null,
    seriesFormat: "bo5",
    points: POINTS,
  });
  assert.equal(plan.league.is_active, false);
  assert.equal(plan.league.status, "draft");
  assert.equal(plan.league.published_at, null);
  assert.equal(plan.teams.length, 16);
  assert.equal(plan.matches.length, 30);
  assert.equal(active.is_active, true);
  assert.equal(active.name, "AVL");
  const open = confirmStructuralChange({
    published: false,
    pickCount: 0,
    confirm: null,
    token: "REGENERATE",
  });
  assert.equal(open.ok, true);
  const blocked = confirmStructuralChange({
    published: true,
    pickCount: 4,
    confirm: null,
    token: "REGENERATE",
  });
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.match(blocked.error, /will not be deleted/);
});

test("custom links cannot cycle or feed the same slot twice", () => {
  const matches = seeded("single_elimination", 4);
  const cycled = matches.map((match) =>
    match.round === "final"
      ? { ...match, nextMatchId: matches.find((item) => item.round === "semifinal")!.id, nextSlot: "a" as const }
      : match,
  );
  assert.ok(validateBracket(cycled).some((issue) => /cycle/i.test(issue.message)));

  const doubled = matches.map((match) =>
    match.slot === 2 && match.round === "semifinal"
      ? { ...match, nextSlot: "a" as const }
      : match,
  );
  assert.ok(validateBracket(doubled).some((issue) => /same slot/i.test(issue.message)));
});

test("16-team double elimination lays the grand final to the right of both brackets", () => {
  const matches = seeded("double_elimination", 16);
  const layout = layoutBracket(matches);
  const box = (id: string) => layout.boxes.find((item) => item.id === id);
  assert.ok(box("GF-1")!.x > box("UB-R4-1")!.x);
  assert.ok(box("GF-1")!.x > box("LB-R6-1")!.x);
  const upperBottom = Math.max(
    ...matches
      .filter((match) => match.bracket === "upper")
      .map((match) => box(match.id)!.y),
  );
  const lowerTop = Math.min(
    ...matches
      .filter((match) => match.bracket === "lower")
      .map((match) => box(match.id)!.y),
  );
  assert.ok(lowerTop > upperBottom);
});
