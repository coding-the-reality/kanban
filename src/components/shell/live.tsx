"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import type { BoardEvent } from "@/server/events";
import { useMe } from "./me";
import { deliver } from "./notifications";

/**
 * Subscribes to /api/events and refreshes server components when anything changes. Bursts are
 * coalesced into one refresh (100ms), well inside the 1s budget. The tab title count comes from
 * the project layout's generateMetadata, which the refresh re-runs. `notices` events also feed
 * the founder's notifications.
 */
export function Live() {
  const router = useRouter();
  const me = useMe().name;
  React.useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const es = new EventSource("/api/events");
    es.onmessage = (m) => {
      let e: BoardEvent | undefined;
      try {
        e = JSON.parse(m.data) as BoardEvent;
      } catch {
        // not JSON: still a change, refresh below
      }
      if (e?.type === "notices") return deliver(e.items, (href) => router.push(href), me);
      clearTimeout(timer);
      timer = setTimeout(() => router.refresh(), 100);
    };
    return () => {
      clearTimeout(timer);
      es.close();
    };
  }, [router, me]);
  return null;
}
