import Link from "next/link";
import { buttonClass } from "@/components/ui";

export default function NotFound() {
  return (
    <main className="mx-auto grid min-h-[70dvh] max-w-md content-center gap-3 px-4">
      <h1 className="text-xl font-semibold">Not found</h1>
      <p className="text-muted">It may have been removed, or you may not have access to it.</p>
      <div className="mt-3"><Link href="/" className={buttonClass()}>Go to your workspaces</Link></div>
    </main>
  );
}
