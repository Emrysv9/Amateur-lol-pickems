import assert from "node:assert/strict";
import test from "node:test";
import {
  applyLeaguePatch,
  archiveFields,
  archivedWriteError,
  legacyPath,
  publishFields,
  restoreFields,
  type LeagueRow,
} from "./lifecycle.ts";

function row(partial: Partial<LeagueRow> & Pick<LeagueRow, "id" | "name">): LeagueRow {
  return {
    status: "active",
    is_active: true,
    submissions_locked: false,
    archived_at: null,
    published_at: "2026-01-01T00:00:00.000Z",
    predictions: {},
    results: {},
    leaderboard: [],
    ...partial,
  };
}

const titan = row({
  id: "titan",
  name: "Titan Immortal Fall 2026 Playoffs",
  submissions_locked: true,
  predictions: { hani: { "qf-1": "team-a" } },
  results: { "qf-1": "team-a" },
  leaderboard: [{ userId: "hani", score: 55 }],
});

const winter = row({
  id: "winter",
  name: "NLE Winter Invitational",
  predictions: { hani: { "ub-1": "seed-1" } },
  results: { "ub-1": null },
  leaderboard: [{ userId: "hani", score: 0 }],
});

const academy = row({
  id: "academy",
  name: "NLE Academy Cup",
  status: "draft",
  is_active: false,
  published_at: null,
  predictions: {},
  results: { final: null },
  leaderboard: [],
});

test("three tournaments can be active without changing each other's data", () => {
  const drafted = applyLeaguePatch([titan, winter, academy], academy.id, publishFields(null, "2026-12-15T00:00:00.000Z"));
  assert.equal(drafted[0], titan);
  assert.equal(drafted[1], winter);
  assert.equal(drafted[2].status, "active");
  assert.equal(drafted[2].is_active, true);
  assert.equal(drafted[2].submissions_locked, false);
  assert.deepEqual(drafted[0].predictions, titan.predictions);
  assert.deepEqual(drafted[0].results, titan.results);
  assert.deepEqual(drafted[0].leaderboard, titan.leaderboard);
  assert.equal(drafted.filter((item) => item.status === "active").length, 3);
});

test("archiving one tournament leaves the other active tournaments untouched", () => {
  const active = [titan, winter, { ...academy, status: "active" as const, is_active: true }];
  const archived = applyLeaguePatch(active, winter.id, archiveFields("2026-12-20T00:00:00.000Z"));
  assert.equal(archived[0], titan);
  assert.equal(archived[2], active[2]);
  assert.equal(archived[1].status, "archived");
  assert.equal(archived[1].is_active, false);
  assert.equal(archived[1].archived_at, "2026-12-20T00:00:00.000Z");
  assert.equal(archived[1].submissions_locked, winter.submissions_locked);
  assert.deepEqual(archived[1].predictions, winter.predictions);
  assert.deepEqual(archived[1].results, winter.results);
  assert.deepEqual(archived[1].leaderboard, winter.leaderboard);
  assert.equal(archived[0].status, "active");
  assert.deepEqual(archived[0].leaderboard, [{ userId: "hani", score: 55 }]);
  assert.equal(archivedWriteError("archived"), archivedWriteError(archived[1].status));
});

test("restoring an archived tournament does not unlock predictions or change scores", () => {
  const archived = applyLeaguePatch(
    [{ ...winter, submissions_locked: true }],
    winter.id,
    archiveFields("2026-12-20T00:00:00.000Z"),
  );
  const patch = restoreFields();
  assert.equal(patch.submissions_locked, true);
  const restored = applyLeaguePatch(archived, winter.id, patch);
  assert.equal(restored[0].status, "active");
  assert.equal(restored[0].is_active, true);
  assert.equal(restored[0].submissions_locked, true);
  const reopened = applyLeaguePatch(
    [row({ id: "open", name: "Open Cup", submissions_locked: false })],
    "open",
    patch,
  );
  assert.equal(reopened[0].submissions_locked, true);
  assert.deepEqual(restored[0].predictions, winter.predictions);
  assert.deepEqual(restored[0].results, winter.results);
  assert.deepEqual(restored[0].leaderboard, winter.leaderboard);
});

test("a result or prediction written to one tournament does not change another", () => {
  const withResult = applyLeaguePatch([titan, winter], winter.id, {
    results: { ...winter.results, "ub-1": "seed-16" },
    leaderboard: [{ userId: "hani", score: 4 }],
  });
  const withPick = applyLeaguePatch(withResult, winter.id, {
    predictions: { hani: { "ub-1": "seed-16" } },
  });
  assert.equal(withPick[0], titan);
  assert.equal(withPick[0].results["qf-1"], "team-a");
  assert.equal(withPick[1].results["ub-1"], "seed-16");
  assert.deepEqual(withPick[1].predictions.hani, { "ub-1": "seed-16" });
  assert.deepEqual(titan.predictions.hani, { "qf-1": "team-a" });
});

test("the current public URLs keep working while one tournament is active", () => {
  assert.equal(legacyPath([{ slug: "titan-immortal" }], "home"), "/tournaments/titan-immortal");
  assert.equal(
    legacyPath([{ slug: "titan-immortal" }], "leaderboard"),
    "/tournaments/titan-immortal/leaderboard",
  );
  assert.equal(
    legacyPath([{ slug: "titan-immortal" }], "player", "user-1"),
    "/tournaments/titan-immortal/leaderboard/user-1",
  );
  assert.equal(legacyPath([{ slug: "a" }, { slug: "b" }], "home"), null);
});
