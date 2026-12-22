"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import type { Result } from "@/app/actions";
import { toast } from "./toast";

/**
 * Runs a server action, shows its error as a toast, and refreshes server data on success
 * (SSE refreshes other tabs; this one refreshes immediately).
 */
export function useAction() {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const run = React.useCallback(
    async <T,>(call: () => Promise<Result<T>>, success?: string): Promise<T | undefined> => {
      let r: Result<T>;
      try {
        r = await call();
      } catch {
        toast("The board didn't answer. Is it still running?", "error");
        return undefined;
      }
      if (!r.ok) {
        toast(r.error, "error");
        return undefined;
      }
      if (success) toast(success);
      startTransition(() => router.refresh());
      return r.data;
    },
    [router],
  );
  return { run, pending };
}
