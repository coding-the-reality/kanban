"use client";

import * as React from "react";
import { absTime } from "@/components/kb";

/** An absolute time in the viewer's zone: filled in after mount, since the server formats in its own zone (UTC in Docker). */
export function LocalTime({ ms, className }: { ms: number; className?: string }) {
  const [text, setText] = React.useState("");
  React.useEffect(() => {
    setText(absTime(ms));
  }, [ms]);
  return (
    <time dateTime={new Date(ms).toISOString()} className={className}>
      {text}
    </time>
  );
}
