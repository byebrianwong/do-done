import React, { createContext, useContext, useMemo, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { useAccount } from "./account-store";
// Connects the account store to storage and to auth-js.
import "./supabase";

interface AuthContextValue {
  /**
   * The signed-in person's session, or null when signed out. Its access token
   * can have expired: see `live`. Ask `supabase.auth.getSession()` for a token
   * to send.
   */
  session: Session | null;
  /** True until the stored session has been read. A moment, with no network. */
  loading: boolean;
  /**
   * The token is good, so a request can be answered. False while signed out,
   * and on a start with an expired token until it has been refreshed. With no
   * network that can be the whole time the app is open.
   */
  live: boolean;
}

const AuthContext = createContext<AuthContextValue>({
  session: null,
  loading: true,
  live: false,
});

export function AuthProvider({ children }: { children: ReactNode }) {
  const { status, session } = useAccount();
  const value = useMemo(
    () => ({ session, loading: status === "loading", live: status === "live" }),
    [session, status]
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
