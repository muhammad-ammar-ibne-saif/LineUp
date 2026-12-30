import type { ReactNode } from "react";

/** Sign-in pages: the work on the left, five quiet level bars as the only decoration. */
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <main className="mx-auto grid w-full max-w-sm content-center gap-6 px-4 py-12">{children}</main>
      <div aria-hidden className="hidden items-end justify-between gap-6 bg-ink p-16 lg:flex">
        <span className="h-1/4 flex-1 bg-canvas/90" />
        <span className="h-2/4 flex-1 bg-canvas/90" />
        <span className="h-4/5 flex-1 bg-canvas/90" />
        <span className="h-2/5 flex-1 bg-canvas/90" />
        <span className="h-3/5 flex-1 bg-canvas/90" />
      </div>
    </div>
  );
}
