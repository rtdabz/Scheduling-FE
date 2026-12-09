import type { ReactNode } from "react";

export default function SchedulingStatusPanel({ busy, children }: { busy?: boolean; children: ReactNode }) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy={busy}
      className="flex min-h-0 flex-1 items-center justify-center px-4 py-5 sm:px-6"
    >
      <div className="flex w-full max-w-md flex-col items-center text-center">
        {children}
      </div>
    </div>
  );
}
