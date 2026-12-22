"use client";

import * as React from "react";

/** Who is looking at the board. Without sign-in it is always the founder. */
export interface Me {
  name: string;
  admin: boolean;
  /** Sign-in is on (KANBAN_AUTH=required): show the account link. */
  auth: boolean;
  /** Everyone who signs in (founder included), so their avatars show a person, not a bot. */
  people: string[];
}

const Ctx = React.createContext<Me>({ name: "founder", admin: true, auth: false, people: ["founder"] });

export function MeProvider({ me, children }: { me: Me; children: React.ReactNode }) {
  return <Ctx.Provider value={me}>{children}</Ctx.Provider>;
}

export const useMe = (): Me => React.useContext(Ctx);

/** "You" for the viewer's own name, the name for everyone else. */
export function useWho(): (name: string) => string {
  const me = useMe().name;
  return React.useCallback((name: string) => (name === me ? "You" : name), [me]);
}
