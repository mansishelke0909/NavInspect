// Navium brand colours and the app's shared spacing, type sizes and shadows.
// Two palettes: light (day) and Bridge mode (dark, after night bridge displays). `colors` holds the palette in use;
// screens read it while they draw, so switching the theme and redrawing the app is all that is needed.
// Styles made once at load time go through `themed`, which makes them again after a switch.

const light = {
  navy: "#0A2A4A",       // brand navy, used for headings and links
  navyDeep: "#061B31",   // header bar and dark banners (dark in both themes)
  primary: "#0A2A4A",    // filled buttons and selected pills; white text sits on it
  steel: "#2E5C7A",
  brass: "#C29A52",
  brassSoft: "#F3EAD8",
  cyan: "#38D6F5",
  bg: "#F2F5F8",
  surface: "#FFFFFF",
  surfaceAlt: "#F7F9FB",
  ink: "#0E1E2E",
  muted: "#5F7083",
  faint: "#8A99A8",
  line: "#E1E7EE",
  grid: "rgba(10, 42, 74, 0.05)",
  onDark: "#FFFFFF",
  onDarkMuted: "#A9BCCF",
  good: "#17734A",
  goodBg: "#E2F3EA",
  warn: "#8A5A00",
  warnBg: "#FBF0D9",
  crit: "#A3262A",
  critBg: "#FBE6E6",
  info: "#1F5C8A",
  infoBg: "#E2EEF7",
  // Extra status colours for the job tracker (tone in stages.ts)
  teal: "#0E7277",
  tealBg: "#DCF1F1",
  violet: "#6B3FA0",
  violetBg: "#EEE6F8",
  orange: "#B0520C",
  orangeBg: "#FCE8D8",
};

export type Palette = typeof light;

const dark: Palette = {
  navy: "#8EC5F0",
  navyDeep: "#020B14",
  primary: "#1D5C93",
  steel: "#6FB3DD",
  brass: "#D6AE68",
  brassSoft: "#3A2F1C",
  cyan: "#4FDDF8",
  bg: "#06121D",
  surface: "#0C1D2E",
  surfaceAlt: "#11263A",
  ink: "#E3EDF6",
  muted: "#9AB0C4",
  faint: "#6E879D",
  line: "#1C3550",
  grid: "rgba(79, 221, 248, 0.06)",
  onDark: "#FFFFFF",
  onDarkMuted: "#A9BCCF",
  good: "#5BC98F",
  goodBg: "#123527",
  warn: "#E6B65A",
  warnBg: "#3A2C10",
  crit: "#F08A86",
  critBg: "#3D1719",
  info: "#79B8E8",
  infoBg: "#132F4A",
  teal: "#5CCFD2",
  tealBg: "#0E3133",
  violet: "#B79AF0",
  violetBg: "#291D40",
  orange: "#F2A167",
  orangeBg: "#3D2412",
};

export type ThemeName = "light" | "dark";

/** The palette in use. Read it while drawing, not once at load time. */
export const colors: Palette = { ...light };

let current: ThemeName = "light";
let version = 0;

export function themeName(): ThemeName {
  return current;
}

/** Bumped on every switch; the app redraws itself under a key made from it. */
export function themeVersion(): number {
  return version;
}

export function applyTheme(name: ThemeName) {
  if (name === current) return;
  current = name;
  Object.assign(colors, name === "dark" ? dark : light);
  Object.assign(shadow, makeShadows());
  version++;
}

/** A style sheet or table that uses colours and is made once: made again on first use after a theme switch. */
export function themed<T extends object>(make: () => T): T {
  let made = make();
  let at = version;
  return new Proxy({} as T, {
    get(_, key) {
      if (at !== version) { made = make(); at = version; }
      return (made as Record<string | symbol, unknown>)[key];
    },
    ownKeys() { return Reflect.ownKeys(made); },
    getOwnPropertyDescriptor(_, key) { return { configurable: true, enumerable: true, value: (made as Record<string | symbol, unknown>)[key] }; },
  });
}

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const radius = { sm: 10, md: 14, lg: 20, pill: 999 } as const;
export const font = { tiny: 11, small: 13, body: 15, title: 18, heading: 24, display: 30 } as const;

/**
 * Fixed-width face for references, IMO numbers, times and amounts, so digits line up like an instrument readout.
 * Loaded in the root layout; until it arrives the platform's own monospace face stands in.
 */
export const mono = { regular: "IBMPlexMono_500Medium", bold: "IBMPlexMono_600SemiBold" } as const;

function makeShadows() {
  const tint = current === "dark" ? "0, 0, 0" : "10, 42, 74";
  const strength = current === "dark" ? 3 : 1;
  return {
    card: `0px 1px 2px rgba(${tint}, ${0.06 * strength}), 0px 4px 14px rgba(${tint}, ${0.06 * strength})`,
    raised: `0px 2px 4px rgba(${tint}, ${0.08 * strength}), 0px 10px 28px rgba(${tint}, ${0.12 * strength})`,
    glow: "0px 0px 0px 1px rgba(56, 214, 245, 0.35), 0px 8px 30px rgba(56, 214, 245, 0.18)",
  };
}

// boxShadow works on iOS, Android and web in React Native 0.76 and later.
export const shadow = makeShadows();

/** Widest content column on tablets and the web dashboard. */
export const maxWidth = { form: 760, dashboard: 1180 } as const;
