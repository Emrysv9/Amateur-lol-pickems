import assert from "node:assert/strict";
import test from "node:test";
import { buildHallOfFame, countCorrectMatchPredictions } from "./hall-of-fame.ts";

const archived = {
  leagueId: "titan",
  slug: "acl-playoffs",
  name: "Titan Immortal Fall 2026 Playoffs",
  status: "archived",
  matches: [
    { id: "qf1", winnerId: "a" },
    { id: "sf1", winnerId: "a" },
    { id: "f", winnerId: "b" },
    { id: "open", winnerId: null },
  ],
  picks: [
    {
      userId: "u1",
      discordId: "d1",
      username: "Nickel",
      avatarUrl: null,
      selections: { qf1: "a", sf1: "a", f: "b" },
      score: 230,
      rank: 1,
    },
    {
      userId: "u2",
      discordId: "d2",
      username: "Zero",
      avatarUrl: null,
      selections: { qf1: "a", sf1: "c", f: "b" },
      score: 205,
      rank: 2,
    },
  ],
};

test("hall of fame ignores active tournaments", () => {
  const rows = buildHallOfFame([
    archived,
    {
      ...archived,
      leagueId: "avl",
      slug: "avl",
      name: "AVL",
      status: "active",
      picks: [
        {
          userId: "u3",
          username: "Active",
          avatarUrl: null,
          selections: { qf1: "a" },
          score: 10,
          rank: 1,
        },
      ],
    },
  ]);
  assert.deepEqual(
    rows.map((row) => row.userId),
    ["u1"],
  );
});

test("players who never finished first stay off the hall of fame", () => {
  const rows = buildHallOfFame([archived]);
  assert.equal(rows.some((row) => row.userId === "u2"), false);
  assert.deepEqual(
    rows[0].history.filter((result) => result.won).map((result) => result.name),
    ["Titan Immortal Fall 2026 Playoffs"],
  );
});

test("accuracy uses total eligible match predictions across archived tournaments", () => {
  const second = {
    leagueId: "winter",
    slug: "winter",
    name: "Winter",
    status: "archived",
    matches: [
      { id: "m1", winnerId: "x" },
      { id: "m2", winnerId: "y" },
    ],
    picks: [
      {
        userId: "u1",
        username: "Nickel",
        avatarUrl: null,
        selections: { m1: "x", m2: "z" },
        score: 10,
        rank: 2,
      },
    ],
  };
  const nickel = buildHallOfFame([archived, second]).find((row) => row.userId === "u1")!;
  assert.equal(nickel.correct, 4);
  assert.equal(nickel.eligible, 5);
  assert.equal(nickel.accuracy, 80);
  assert.equal(nickel.lifetimePoints, 240);
  assert.equal(nickel.tournamentWins, 1);
  assert.equal(nickel.tournamentsParticipated, 2);
});

test("tied first-place ranks both receive a tournament win", () => {
  const rows = buildHallOfFame([
    {
      ...archived,
      picks: archived.picks.map((pick) => ({ ...pick, rank: 1, score: 100 })),
    },
  ]);
  assert.equal(rows[0].tournamentWins, 1);
  assert.equal(rows[1].tournamentWins, 1);
});

test("restoring a tournament removes it from hall of fame totals", () => {
  const restored = buildHallOfFame([{ ...archived, status: "active" }]);
  assert.equal(restored.length, 0);
});

test("unfinished matches are excluded from accuracy", () => {
  assert.deepEqual(
    countCorrectMatchPredictions({ qf1: "a", open: "a" }, archived.matches),
    { correct: 1, eligible: 3 },
  );
});

test("ranking prefers wins, then accuracy, then lifetime points", () => {
  const matches = [
    { id: "m1", winnerId: "a" },
    { id: "m2", winnerId: "a" },
  ];
  const rows = buildHallOfFame([
    {
      leagueId: "one",
      slug: "one",
      name: "One",
      status: "archived",
      matches,
      picks: [
        {
          userId: "two-wins",
          username: "Two",
          avatarUrl: null,
          selections: { m1: "a", m2: "b" },
          score: 10,
          rank: 1,
        },
        {
          userId: "accurate",
          username: "Accurate",
          avatarUrl: null,
          selections: { m1: "a", m2: "a" },
          score: 40,
          rank: 2,
        },
      ],
    },
    {
      leagueId: "two",
      slug: "two",
      name: "Two",
      status: "archived",
      matches,
      picks: [
        {
          userId: "two-wins",
          username: "Two",
          avatarUrl: null,
          selections: { m1: "a", m2: "a" },
          score: 20,
          rank: 1,
        },
        {
          userId: "points",
          username: "Points",
          avatarUrl: null,
          selections: { m1: "b", m2: "b" },
          score: 80,
          rank: 2,
        },
      ],
    },
    {
      leagueId: "three",
      slug: "three",
      name: "Three",
      status: "archived",
      matches,
      picks: [
        {
          userId: "accurate",
          username: "Accurate",
          avatarUrl: null,
          selections: { m1: "a", m2: "a" },
          score: 30,
          rank: 1,
        },
        {
          userId: "points",
          username: "Points",
          avatarUrl: null,
          selections: { m1: "a", m2: "a" },
          score: 90,
          rank: 2,
        },
      ],
    },
  ]);
  assert.deepEqual(
    rows.map((row) => row.userId),
    ["two-wins", "accurate"],
  );
  assert.equal(rows.some((row) => row.userId === "points"), false);
});

test("archiving the same tournament twice does not add a second win", () => {
  const rows = buildHallOfFame([archived, { ...archived }]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].tournamentWins, 1);
  assert.equal(rows[0].lifetimePoints, 230);
});
