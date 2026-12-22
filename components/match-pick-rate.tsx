import type { DisplayedPairingRate } from "@/lib/community-picks";

export function MatchPickRate({
  rate,
  side,
}: {
  rate: DisplayedPairingRate | null;
  side: "a" | "b";
}) {
  if (!rate || rate.sampleSize === 0) return null;
  const percent = side === "a" ? rate.teamAPercent : rate.teamBPercent;
  return (
    <span className="shrink-0 font-display text-xs font-semibold tabular-nums text-primary">
      {percent}%
    </span>
  );
}

export function MatchPickRateEmpty({ rate }: { rate: DisplayedPairingRate | null }) {
  if (!rate || rate.sampleSize > 0) return null;
  return (
    <span className="shrink-0 text-[10px] uppercase tracking-wider text-muted">No predictions yet</span>
  );
}
