export type TournamentStatus = "draft" | "active" | "completed" | "archived";

export type LeagueRow = {
  id: string;
  name: string;
  status: TournamentStatus;
  is_active: boolean;
  submissions_locked: boolean;
  archived_at: string | null;
  published_at: string | null;
  predictions: Record<string, Record<string, string>>;
  results: Record<string, string | null>;
  leaderboard: Array<{ userId: string; score: number }>;
};

export function publishFields(publishedAt: string | null, now: string) {
  return {
    status: "active" as const,
    is_active: true,
    published_at: publishedAt ?? now,
    archived_at: null,
  };
}

export function archiveFields(now: string) {
  return {
    status: "archived" as const,
    is_active: false,
    archived_at: now,
  };
}

export function restoreFields() {
  return {
    status: "active" as const,
    is_active: true,
    archived_at: null,
    submissions_locked: true,
  };
}

export function archivedWriteError(status: string): string | null {
  if (status === "archived") {
    return "This tournament is archived. Restore it before making changes. Restoring does not unlock predictions.";
  }
  return null;
}

export function applyLeaguePatch<T extends { id: string }>(
  rows: T[],
  id: string,
  patch: Partial<T>,
): T[] {
  return rows.map((row) => (row.id === id ? { ...row, ...patch } : row));
}

export function legacyPath(
  active: Array<{ slug: string }>,
  kind: "home" | "leaderboard" | "player",
  userId?: string,
): string | null {
  if (active.length !== 1) return null;
  const slug = active[0].slug;
  if (kind === "home") return `/tournaments/${slug}`;
  if (kind === "leaderboard") return `/tournaments/${slug}/leaderboard`;
  return `/tournaments/${slug}/leaderboard/${userId ?? ""}`;
}
