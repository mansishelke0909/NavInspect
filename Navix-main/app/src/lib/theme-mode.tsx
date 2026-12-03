// Day or Bridge mode: follows the phone or browser setting unless the user picks one in My account.
// The choice is kept on the device (localStorage, which expo-sqlite provides on phones).
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Appearance, Platform } from "react-native";
import { sessionStorage } from "./session-storage";
import { applyTheme, themeVersion, type ThemeName } from "./theme";

export type ThemeChoice = "system" | "light" | "dark";
const KEY = "navinspect.theme";

function savedChoice(): ThemeChoice {
  try {
    const v = sessionStorage?.getItem(KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

function resolve(choice: ThemeChoice): ThemeName {
  if (choice !== "system") return choice;
  return Appearance.getColorScheme() === "dark" ? "dark" : "light";
}

// Pick the palette before the first screen draws, so there is no flash of the wrong theme.
applyTheme(resolve(savedChoice()));

const Ctx = createContext<{ choice: ThemeChoice; setChoice: (c: ThemeChoice) => void; version: number }>({
  choice: "system", setChoice: () => {}, version: 0,
});

export function ThemeModeProvider({ children }: { children: ReactNode }) {
  const [choice, setChoiceState] = useState<ThemeChoice>(savedChoice);
  const [version, setVersion] = useState(themeVersion());

  useEffect(() => {
    applyTheme(resolve(choice));
    setVersion(themeVersion());
    if (choice !== "system") return;
    const sub = Appearance.addChangeListener(() => { applyTheme(resolve("system")); setVersion(themeVersion()); });
    return () => sub.remove();
  }, [choice]);

  useEffect(() => {
    // The browser page itself (behind the app, and its scroll bars) follows the theme too.
    if (Platform.OS === "web" && typeof document !== "undefined") document.documentElement.style.colorScheme = resolve(choice);
  }, [choice, version]);

  function setChoice(c: ThemeChoice) {
    try { if (c === "system") sessionStorage?.removeItem(KEY); else sessionStorage?.setItem(KEY, c); } catch { /* kept for this visit only */ }
    setChoiceState(c);
  }

  return <Ctx.Provider value={{ choice, setChoice, version }}>{children}</Ctx.Provider>;
}

export function useThemeMode() {
  return useContext(Ctx);
}
