"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { apiFetch } from "@/lib/client";
import type { User } from "@/lib/types";

export type SignedInSession = { user: User; capacity: { used: number; limit: number } };

type AuthValue = {
  user: User | null;
  capacity: { used: number; limit: number } | null;
  loading: boolean;
  error: boolean;
  acceptSession: (session: SignedInSession | null) => void;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthValue | null>(null);
const authChangeKey = "meloday:auth-change";

export function notifyAuthChange() {
  try { localStorage.setItem(authChangeKey, crypto.randomUUID()); }
  catch { /* A tab also refreshes its session when it becomes visible. */ }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [capacity, setCapacity] = useState<AuthValue["capacity"]>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const version = useRef(0);

  const applySession = useCallback((session: SignedInSession | null) => {
    version.current++;
    setUser(session?.user ?? null);
    setCapacity(session?.capacity ?? null);
    setError(false);
    setLoading(false);
  }, []);

  const refresh = useCallback(async () => {
    const current = ++version.current;
    try {
      const result = await apiFetch<SignedInSession | null>("/api/me");
      if (version.current === current) applySession(result);
    } catch {
      if (version.current === current) {
        setError(true);
        setLoading(false);
      }
    }
  }, [applySession]);

  useEffect(() => {
    const authChanged = (event: StorageEvent) => {
      if (event.key !== authChangeKey) return;
      setUser(null); setCapacity(null); setLoading(true);
      void refresh();
    };
    const becameVisible = () => { if (document.visibilityState === "visible") void refresh(); };
    window.addEventListener("storage", authChanged);
    document.addEventListener("visibilitychange", becameVisible);
    void refresh();
    return () => {
      window.removeEventListener("storage", authChanged);
      document.removeEventListener("visibilitychange", becameVisible);
    };
  }, [refresh]);

  const value = useMemo<AuthValue>(() => ({
    user,
    capacity,
    loading,
    error,
    acceptSession: (session) => { applySession(session); notifyAuthChange(); },
    refresh,
    logout: async () => {
      await apiFetch("/api/auth/logout", { method: "POST" });
      applySession(null); notifyAuthChange();
    },
  }), [user, capacity, loading, error, refresh, applySession]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}
