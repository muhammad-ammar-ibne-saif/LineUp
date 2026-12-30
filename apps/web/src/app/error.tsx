"use client";

import { Button } from "@/components/ui";

export default function ErrorPage({ retry }: { retry: () => void }) {
  return (
    <main className="mx-auto grid min-h-[70dvh] max-w-md content-center gap-3 px-4">
      <h1 className="text-xl font-semibold">This page did not load</h1>
      <p className="text-muted">The problem is on our side. Your data has not changed.</p>
      <div className="mt-3"><Button onClick={retry}>Try again</Button></div>
    </main>
  );
}
