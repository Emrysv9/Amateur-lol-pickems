import assert from "node:assert/strict";
import test from "node:test";
import {
  generateBracket,
  predictionProgress,
  withTeams,
  type GraphMatch,
  type TournamentFormat,
} from "../bracket/engine.ts";
import {
  initialPickSelections,
  predictedBracketAfterReset,
  resetBlockedReason,
} from "./reset.ts";

const POINTS = { quarterfinal: 1, semifinal: 2, final: 4, champion: 8 };

function seeded(format: TournamentFormat, count: number) {
  return withTeams(
    generateBracket({
      format,
      teamCount: count,
      seriesFormat: "bo3",
      points: POINTS,
    }),
    Array.from({ length: count }, (_, index) => ({
      id: `s${index + 1}`,
      seed: index + 1,
    })),
  );
}

function fill(matches: GraphMatch[]) {
  let selections: Record<string, string> = {};
  for (let step = 0; step < matches.length + 2; step += 1) {
    const progress = predictionProgress(matches, selections);
    const ready = matches.find((match) => {
      const slot = progress.predicted.slots.get(match.id);
      return slot?.teamAId && slot.teamBId && !slot.winnerId;
    });
    if (!ready) return progress;
    const slot = progress.predicted.slots.get(ready.id);
    if (!slot?.teamAId) break;
    selections = predictionProgress(matches, {
      ...selections,
      [ready.id]: slot.teamAId,
    }).predicted.cleanedSelections;
  }
  return predictionProgress(matches, selections);
}

function openingTeams(matches: GraphMatch[]) {
  return matches
    .filter((match) => match.teamAId && match.teamBId)
    .map((match) => [match.id, match.teamAId, match.teamBId] as const);
}

test("resetting a completed 16-team double-elimination bracket restores the opening state", () => {
  const matches = seeded("double_elimination", 16);
  const filled = fill(matches);
  assert.equal(filled.complete, true);
  assert.ok(Object.keys(filled.predicted.cleanedSelections).length === matches.length);

  const reset = predictedBracketAfterReset(matches);
  assert.deepEqual(initialPickSelections(), {});
  assert.equal(Object.keys(reset.cleanedSelections).length, 0);
  for (const [id, teamAId, teamBId] of openingTeams(matches)) {
    assert.equal(reset.slots.get(id)?.teamAId, teamAId);
    assert.equal(reset.slots.get(id)?.teamBId, teamBId);
    assert.equal(reset.slots.get(id)?.winnerId, null);
  }
  for (const match of matches.filter((item) => !item.teamAId || !item.teamBId)) {
    const slot = reset.slots.get(match.id);
    assert.equal(slot?.winnerId, null);
    if (match.bracket === "lower" || match.bracket === "grand_final" || match.roundNumber > 1) {
      assert.equal(slot?.teamAId, null);
      assert.equal(slot?.teamBId, null);
    }
  }
});

test("resetting an 8-team single-elimination bracket clears later rounds and keeps opening teams", () => {
  const matches = seeded("single_elimination", 8);
  const filled = fill(matches);
  assert.equal(filled.complete, true);

  const reset = predictedBracketAfterReset(matches);
  assert.equal(Object.keys(reset.cleanedSelections).length, 0);
  for (const match of matches.filter((item) => item.roundNumber === 1)) {
    assert.equal(reset.slots.get(match.id)?.teamAId, match.teamAId);
    assert.equal(reset.slots.get(match.id)?.teamBId, match.teamBId);
  }
  for (const match of matches.filter((item) => item.roundNumber > 1)) {
    assert.equal(reset.slots.get(match.id)?.teamAId, null);
    assert.equal(reset.slots.get(match.id)?.teamBId, null);
    assert.equal(reset.slots.get(match.id)?.winnerId, null);
  }
});

test("resetting an incomplete bracket also returns to the opening matchups", () => {
  const matches = seeded("double_elimination", 16);
  const opening = matches.find((match) => match.teamAId && match.teamBId)!;
  const partial = predictionProgress(matches, { [opening.id]: opening.teamAId! });
  assert.equal(partial.complete, false);
  assert.ok(partial.filled > 0);

  const reset = predictedBracketAfterReset(matches);
  assert.equal(reset.cleanedSelections[opening.id], undefined);
  assert.equal(reset.slots.get(opening.id)?.teamAId, opening.teamAId);
  assert.equal(reset.slots.get(opening.id)?.teamBId, opening.teamBId);
});

test("published tournaments can reset while predictions are open, and locked tournaments cannot", () => {
  const open = {
    status: "active" as const,
    submissions_locked: false,
    lock_at: "2027-01-09T00:59:00.000Z",
  };
  assert.equal(resetBlockedReason(open, new Date("2026-12-22T08:00:00.000Z")), null);
  assert.equal(
    resetBlockedReason({ ...open, submissions_locked: true }, new Date("2026-12-22T08:00:00.000Z")),
    "Predictions are locked.",
  );
  assert.equal(
    resetBlockedReason(open, new Date("2027-01-09T01:00:00.000Z")),
    "Predictions are locked.",
  );
  assert.equal(
    resetBlockedReason({ ...open, status: "archived" }, new Date("2026-12-22T08:00:00.000Z")),
    "This tournament is not open for predictions.",
  );
});
