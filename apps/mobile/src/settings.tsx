import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { applyMotion, defaultMotion, type MotionSettings } from "@viola/ui";

type State = { devMode: boolean; motion: MotionSettings };

type Ctx = State & {
  setDevMode: (v: boolean) => void;
  setMotion: (patch: Partial<MotionSettings>) => void;
  resetMotion: () => void;
};

const KEY = "viola.settings.v1";
const initial: State = { devMode: false, motion: defaultMotion };

// localStorage erişimi bazı ortamlarda hata verebilir; uygulama yine de çalışmalı.
function load(): State {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return initial;
    const parsed = JSON.parse(raw) as Partial<State>;
    return {
      devMode: parsed.devMode === true,
      motion: { ...defaultMotion, ...parsed.motion },
    };
  } catch {
    return initial;
  }
}

const SettingsContext = createContext<Ctx | null>(null);

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>(load);

  useEffect(() => {
    applyMotion(state.motion);
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      /* yoksay */
    }
  }, [state]);

  const setDevMode = useCallback((devMode: boolean) => setState((s) => ({ ...s, devMode })), []);
  const setMotion = useCallback(
    (patch: Partial<MotionSettings>) => setState((s) => ({ ...s, motion: { ...s.motion, ...patch } })),
    [],
  );
  const resetMotion = useCallback(() => setState((s) => ({ ...s, motion: defaultMotion })), []);

  const value = useMemo(
    () => ({ ...state, setDevMode, setMotion, resetMotion }),
    [state, setDevMode, setMotion, resetMotion],
  );
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings(): Ctx {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error("useSettings, SettingsProvider içinde kullanılmalı");
  return ctx;
}
