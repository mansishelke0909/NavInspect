// Line icons for navigation and buttons, drawn with react-native-svg on a 24-point grid.
import Svg, { Circle, Path, Rect } from "react-native-svg";
import { colors } from "@/lib/theme";
import { decorative } from "@/lib/a11y";

export type IconName =
  | "home" | "requests" | "plus" | "bell" | "user" | "vetting" | "services" | "anchor" | "billing" | "bin" | "send"
  | "search" | "cards" | "table" | "docs" | "jobs" | "moon" | "sun" | "chevron" | "close" | "map" | "check" | "clients" | "benchmark";

export function Icon({ name, size = 22, color = colors.ink, strokeWidth = 1.8 }: { name: IconName; size?: number; color?: string; strokeWidth?: number }) {
  const p = { stroke: color, strokeWidth, fill: "none" as const, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" {...decorative}>
      {SHAPES[name](p)}
    </Svg>
  );
}

type P = { stroke: string; strokeWidth: number; fill: "none"; strokeLinecap: "round"; strokeLinejoin: "round" };

const SHAPES: Record<IconName, (p: P) => React.ReactNode> = {
  home: p => <Path {...p} d="M3 11 12 4l9 7M5.5 9.5V20h13V9.5M10 20v-5h4v5" />,
  requests: p => <><Rect {...p} x="4" y="3.5" width="16" height="17" rx="2.5" /><Path {...p} d="M8 8.5h8M8 12h8M8 15.5h5" /></>,
  jobs: p => <><Rect {...p} x="3" y="7" width="18" height="13" rx="2.5" /><Path {...p} d="M8.5 7V5.5A1.5 1.5 0 0 1 10 4h4a1.5 1.5 0 0 1 1.5 1.5V7M3 12.5h18" /></>,
  plus: p => <><Circle {...p} cx="12" cy="12" r="9" /><Path {...p} d="M12 8v8M8 12h8" /></>,
  bell: p => <Path {...p} d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0" />,
  user: p => <><Circle {...p} cx="12" cy="8.5" r="3.8" /><Path {...p} d="M4.5 20c1.2-3.6 4-5.3 7.5-5.3s6.3 1.7 7.5 5.3" /></>,
  vetting: p => <><Path {...p} d="M12 3.5 19 6v5.5c0 4.3-2.9 7.6-7 9-4.1-1.4-7-4.7-7-9V6z" /><Path {...p} d="m8.8 12 2.2 2.2 4.2-4.4" /></>,
  services: p => <Path {...p} d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4" />,
  anchor: p => <><Circle {...p} cx="12" cy="5.5" r="2" /><Path {...p} d="M12 7.5V21M8 11h8M4.5 14c.5 4 3.6 7 7.5 7s7-3 7.5-7" /></>,
  billing: p => <><Rect {...p} x="3" y="5.5" width="18" height="13" rx="2.5" /><Path {...p} d="M3 10h18M7 15h4" /></>,
  bin: p => <Path {...p} d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10.5 11v5.5M13.5 11v5.5" />,
  send: p => <Path {...p} d="M4 12 20 4l-4 16-4.5-6.5zM11.5 13.5 20 4" />,
  search: p => <><Circle {...p} cx="10.5" cy="10.5" r="6" /><Path {...p} d="m15 15 5 5" /></>,
  cards: p => <><Rect {...p} x="3.5" y="3.5" width="7" height="7" rx="1.5" /><Rect {...p} x="13.5" y="3.5" width="7" height="7" rx="1.5" /><Rect {...p} x="3.5" y="13.5" width="7" height="7" rx="1.5" /><Rect {...p} x="13.5" y="13.5" width="7" height="7" rx="1.5" /></>,
  table: p => <Path {...p} d="M4 5.5h16M4 10.5h16M4 15.5h16M4 20h16" />,
  docs: p => <><Path {...p} d="M6 3.5h8l4 4V20.5H6z" /><Path {...p} d="M14 3.5v4h4M9 12h6M9 15.5h6" /></>,
  moon: p => <Path {...p} d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z" />,
  sun: p => <><Circle {...p} cx="12" cy="12" r="4" /><Path {...p} d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" /></>,
  chevron: p => <Path {...p} d="m9 5 7 7-7 7" />,
  close: p => <Path {...p} d="M6 6l12 12M18 6 6 18" />,
  clients: p => <><Circle {...p} cx="9" cy="8.5" r="3.3" /><Path {...p} d="M2.5 19.5c1-3.2 3.4-4.8 6.5-4.8s5.5 1.6 6.5 4.8M15.5 5.6a3.3 3.3 0 0 1 0 6M17.5 14.9c2 .6 3.3 2.1 4 4.6" /></>,
  check: p => <Path {...p} d="m5 12.5 4.5 4.5L19 7.5" />,
  benchmark: p => <><Path {...p} d="M3.5 20.5h17" /><Rect {...p} x="5" y="12" width="3.5" height="8.5" rx="1" /><Rect {...p} x="10.25" y="7.5" width="3.5" height="13" rx="1" /><Rect {...p} x="15.5" y="3.5" width="3.5" height="17" rx="1" /></>,
  map: p => <><Path {...p} d="M3.5 6.5 9 4l6 2.5L20.5 4v13.5L15 20l-6-2.5L3.5 20z" /><Path {...p} d="M9 4v13.5M15 6.5V20" /></>,
};
