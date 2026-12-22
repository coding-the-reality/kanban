"use client";

import { ErrorState, Button } from "@/components/kb";

/** Any project screen that throws lands here; the shell (sidebar, topbar) stays usable. */
export default function ProjectError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="px-6 pt-5">
      <ErrorState
        message={`This screen failed to load. ${error.digest ? `The server logged it as ${error.digest}.` : error.message}`}
        action={
          <Button variant="secondary" onClick={reset}>
            Try again
          </Button>
        }
      />
    </div>
  );
}
