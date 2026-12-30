"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * Puts the lead being worked on in the address. The page refreshes itself, and without this a callback that
 * falls due would swap the lead while someone is typing. Phones show the list first, so they are left alone.
 */
export function KeepLead({ id }: { id: string }) {
  const router = useRouter();
  useEffect(() => {
    if (window.matchMedia("(min-width: 64rem)").matches) router.replace(`?lead=${id}`, { scroll: false });
  }, [id, router]);
  return null;
}
