"use client";

import { useEffect, useId, useRef, useState } from "react";

export function ResetPicksButton({
  disabled,
  onConfirm,
}: {
  disabled?: boolean;
  onConfirm: () => void | Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const titleId = useId();
  const bodyId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    cancelRef.current?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  async function confirm() {
    setPending(true);
    try {
      await onConfirm();
      setOpen(false);
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <button
        type="button"
        disabled={disabled || pending}
        onClick={() => setOpen(true)}
        className="rounded-md border border-border px-4 py-2 text-sm font-semibold text-foreground transition hover:border-primary/50 hover:text-primary disabled:opacity-60"
      >
        Reset Picks
      </button>
      {open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 px-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={bodyId}
            className="w-full max-w-md rounded-2xl border border-primary/30 bg-surface p-6 shadow-[0_0_32px_color-mix(in_srgb,var(--primary)_18%,transparent)]"
          >
            <h2 id={titleId} className="font-display text-2xl font-semibold uppercase">
              Reset all your picks?
            </h2>
            <p id={bodyId} className="mt-3 text-sm text-muted">
              This will clear every prediction you&apos;ve made for this tournament so you can start over.
            </p>
            <div className="mt-6 flex flex-wrap justify-end gap-3">
              <button
                ref={cancelRef}
                type="button"
                disabled={pending}
                onClick={() => setOpen(false)}
                className="rounded-md border border-border px-4 py-2 text-sm font-semibold text-foreground hover:border-primary/50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={() => void confirm()}
                className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-on-primary hover:bg-highlight disabled:opacity-60"
              >
                Reset Picks
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
