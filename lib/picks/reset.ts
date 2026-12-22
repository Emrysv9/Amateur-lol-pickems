import { predictBracket, type GraphMatch } from "../bracket/engine.ts";
import { isLeagueLocked, type League } from "../types.ts";

export function initialPickSelections(): Record<string, string> {
  return {};
}

export function predictedBracketAfterReset(matches: GraphMatch[]) {
  return predictBracket(matches, initialPickSelections());
}

export function resetBlockedReason(
  league: Pick<League, "status" | "submissions_locked" | "lock_at">,
  now = new Date(),
): string | null {
  if (league.status !== "active") {
    return "This tournament is not open for predictions.";
  }
  if (isLeagueLocked(league as League, now)) {
    return "Predictions are locked.";
  }
  return null;
}
