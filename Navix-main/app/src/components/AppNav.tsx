// Moving around the app: a tab bar along the bottom on phones, a side menu on the web and tablets.
// Which entries show depends on the role; counts sit beside the entries that need attention.
import { useEffect, useState, type ReactNode } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { router, usePathname } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { NaviumLogo } from "./Brand";
import { Icon, type IconName } from "./icons";
import { Tap } from "./motion";
import { useWide } from "./ui";
import { useAuth } from "@/lib/auth";
import { unreadCount } from "@/lib/notifications";
import { supabase } from "@/lib/supabase";
import { colors, mono, radius, space } from "@/lib/theme";
import { useThemeMode } from "@/lib/theme-mode";
import type { ProviderListItem, Role } from "@/lib/types";

type Entry = { href: string; label: string; icon: IconName; count?: "unread" | "vetting" };

const PHONE_TABS: Record<Role, Entry[]> = {
  client: [
    { href: "/", label: "Requests", icon: "requests" },
    { href: "/requests/new", label: "New", icon: "plus" },
    { href: "/notifications", label: "Alerts", icon: "bell", count: "unread" },
    { href: "/benchmark", label: "Benchmark", icon: "benchmark" },
    { href: "/profile", label: "Account", icon: "user" },
  ],
  provider: [
    { href: "/", label: "Jobs", icon: "jobs" },
    { href: "/provider/documents", label: "Documents", icon: "docs" },
    { href: "/notifications", label: "Alerts", icon: "bell", count: "unread" },
    { href: "/benchmark", label: "Benchmark", icon: "benchmark" },
    { href: "/profile", label: "Account", icon: "user" },
  ],
  admin: [
    { href: "/", label: "Requests", icon: "requests" },
    { href: "/admin/vetting", label: "Vetting", icon: "vetting", count: "vetting" },
    { href: "/notifications", label: "Alerts", icon: "bell", count: "unread" },
    { href: "/benchmark", label: "Benchmark", icon: "benchmark" },
    { href: "/profile", label: "Account", icon: "user" },
  ],
};

const SIDE_MENU: Record<Role, Entry[]> = {
  client: [
    { href: "/", label: "Requests", icon: "requests" },
    { href: "/requests/new", label: "New request", icon: "plus" },
    { href: "/search", label: "Search", icon: "search" },
    { href: "/notifications", label: "Alerts", icon: "bell", count: "unread" },
    { href: "/benchmark", label: "Benchmark", icon: "benchmark" },
    { href: "/profile", label: "My account", icon: "user" },
  ],
  provider: [
    { href: "/", label: "Jobs", icon: "jobs" },
    { href: "/provider/profile", label: "My profile", icon: "user" },
    { href: "/provider/documents", label: "Documents", icon: "docs" },
    { href: "/search", label: "Search", icon: "search" },
    { href: "/notifications", label: "Alerts", icon: "bell", count: "unread" },
    { href: "/benchmark", label: "Benchmark", icon: "benchmark" },
    { href: "/profile", label: "My account", icon: "user" },
  ],
  admin: [
    { href: "/", label: "Requests", icon: "requests" },
    { href: "/search", label: "Search", icon: "search" },
    { href: "/admin/vetting", label: "Provider vetting", icon: "vetting", count: "vetting" },
    { href: "/admin/clients", label: "Clients", icon: "clients" },
    { href: "/admin/services", label: "Services", icon: "services" },
    { href: "/admin/ports", label: "Major ports", icon: "anchor" },
    { href: "/admin/billing", label: "Billing", icon: "billing" },
    { href: "/admin/notifications", label: "Notification settings", icon: "send" },
    { href: "/admin/bin", label: "Bin", icon: "bin" },
    { href: "/notifications", label: "Alerts", icon: "bell", count: "unread" },
    { href: "/benchmark", label: "Benchmark", icon: "benchmark" },
    { href: "/profile", label: "My account", icon: "user" },
  ],
};

/** Unread notices and, for admin, providers waiting for vetting. Refreshed whenever the screen changes. */
function useCounts(role: Role | undefined, pathname: string) {
  const [counts, setCounts] = useState<{ unread: number; vetting: number }>({ unread: 0, vetting: 0 });
  useEffect(() => {
    if (!role) return;
    let live = true;
    Promise.all([
      unreadCount(),
      role === "admin" ? supabase.rpc("admin_list_providers").then(({ data }) => ((data as ProviderListItem[]) ?? []).filter(p => p.vetting_status === "pending").length) : Promise.resolve(0),
    ]).then(([unread, vetting]) => { if (live) setCounts({ unread, vetting }); });
    return () => { live = false; };
  }, [role, pathname]);
  return counts;
}

function isActive(href: string, pathname: string) {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

/** Lays out the signed-in app: side menu beside the screens on wide screens, tab bar under them on phones. */
export function AppFrame({ children }: { children: ReactNode }) {
  const { profile } = useAuth();
  const pathname = usePathname();
  const wide = useWide();
  const counts = useCounts(profile?.role, pathname);
  useSearchShortcut();
  if (!profile) return <>{children}</>;
  if (wide) {
    return (
      <View style={{ flex: 1, flexDirection: "row", backgroundColor: colors.bg }}>
        <SideMenu entries={SIDE_MENU[profile.role]} pathname={pathname} counts={counts} name={profile.full_name} />
        <View style={{ flex: 1 }}>{children}</View>
      </View>
    );
  }
  const tabs = PHONE_TABS[profile.role];
  const onTab = tabs.some(t => isActive(t.href, pathname) && (t.href !== "/" || pathname === "/"));
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={{ flex: 1 }}>{children}</View>
      {onTab ? <TabBar entries={tabs} pathname={pathname} counts={counts} /> : null}
    </View>
  );
}

function go(href: string, pathname: string) {
  if (isActive(href, pathname) && href === pathname) return;
  if (href === "/") router.dismissTo("/");
  else router.navigate(href as never);
}

function TabBar({ entries, pathname, counts }: { entries: Entry[]; pathname: string; counts: { unread: number; vetting: number } }) {
  const insets = useSafeAreaInsets();
  return (
    <View accessibilityRole="tablist" style={{ flexDirection: "row", backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.line,
      paddingBottom: Math.max(insets.bottom, 8), paddingTop: 6, paddingLeft: insets.left, paddingRight: insets.right }}>
      {entries.map(e => {
        const on = isActive(e.href, pathname);
        const n = e.count ? counts[e.count] : 0;
        return (
          <View key={e.href} style={{ flex: 1 }}>
          <Tap onPress={() => go(e.href, pathname)} depth={0.92} accessibilityRole="tab" accessibilityState={{ selected: on }}
            accessibilityLabel={n ? `${e.label}, ${n}` : e.label} style={{ alignItems: "center", gap: 3, paddingVertical: 4 }}>
            <View style={{ paddingHorizontal: 14, paddingVertical: 3, borderRadius: radius.pill, backgroundColor: on ? colors.infoBg : "transparent" }}>
              <Icon name={e.icon} size={22} color={on ? colors.navy : colors.muted} strokeWidth={on ? 2.2 : 1.8} />
              {n ? <CountBadge n={n} style={{ position: "absolute", top: -4, right: 6 }} /> : null}
            </View>
            <Text style={{ fontSize: 11, fontWeight: on ? "800" : "600", color: on ? colors.navy : colors.muted }}>{e.label}</Text>
          </Tap>
          </View>
        );
      })}
    </View>
  );
}

function CountBadge({ n, style }: { n: number; style?: object }) {
  return (
    <View style={[{ minWidth: 18, height: 18, paddingHorizontal: 5, borderRadius: 9, backgroundColor: colors.brass, alignItems: "center", justifyContent: "center" }, style]}>
      <Text style={{ color: colors.navyDeep, fontSize: 10.5, fontWeight: "800", fontFamily: mono.bold }}>{n > 99 ? "99+" : n}</Text>
    </View>
  );
}

function SideMenu({ entries, pathname, counts, name }: { entries: Entry[]; pathname: string; counts: { unread: number; vetting: number }; name: string | null }) {
  const { choice, setChoice } = useThemeMode();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ width: 232, backgroundColor: colors.navyDeep, paddingTop: insets.top + space.lg, paddingBottom: space.lg, paddingHorizontal: space.md, gap: 2,
      borderRightWidth: 1, borderRightColor: "rgba(56, 214, 245, 0.18)" }}>
      <Pressable onPress={() => go("/", pathname)} accessibilityRole="link" accessibilityLabel="NavInspect home"
        style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: space.sm, marginBottom: space.lg }}>
        <NaviumLogo size={34} onDark />
        <Text style={{ color: "#fff", fontSize: 16, fontWeight: "900", letterSpacing: 2 }}>NAVINSPECT</Text>
      </Pressable>
      {entries.map(e => {
        const on = isActive(e.href, pathname);
        const n = e.count ? counts[e.count] : 0;
        return (
          <Pressable key={e.href} onPress={() => go(e.href, pathname)} accessibilityRole="link" accessibilityState={{ selected: on }}
            style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
              flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10, paddingHorizontal: space.md, borderRadius: radius.sm,
              backgroundColor: on ? "rgba(56, 214, 245, 0.12)" : hovered ? "rgba(255,255,255,0.05)" : "transparent", opacity: pressed ? 0.8 : 1,
              boxShadow: on ? `inset 3px 0px 0px ${colors.cyan}` : undefined,
            })}>
            <Icon name={e.icon} size={19} color={on ? colors.cyan : colors.onDarkMuted} />
            <Text style={{ flex: 1, color: on ? "#fff" : colors.onDarkMuted, fontWeight: on ? "700" : "500", fontSize: 14 }}>{e.label}</Text>
            {n ? <CountBadge n={n} /> : null}
          </Pressable>
        );
      })}
      <View style={{ flex: 1 }} />
      {Platform.OS === "web" ? <Text style={{ color: colors.onDarkMuted, fontSize: 11, paddingHorizontal: space.md, marginBottom: space.sm, opacity: 0.8 }}>Search: Ctrl + K</Text> : null}
      <Pressable onPress={() => setChoice(choice === "dark" ? "light" : "dark")} accessibilityRole="switch" accessibilityState={{ checked: choice === "dark" }}
        accessibilityLabel="Bridge mode (dark)"
        style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10, paddingHorizontal: space.md, borderRadius: radius.sm,
          borderWidth: 1, borderColor: "rgba(255,255,255,0.12)", opacity: pressed ? 0.8 : 1 })}>
        <Icon name={choice === "dark" ? "sun" : "moon"} size={18} color={colors.brass} />
        <Text style={{ color: colors.onDarkMuted, fontSize: 13, fontWeight: "600" }}>{choice === "dark" ? "Day mode" : "Bridge mode"}</Text>
      </Pressable>
      {name ? <Text numberOfLines={1} style={{ color: colors.onDarkMuted, fontSize: 12, paddingHorizontal: space.md, marginTop: space.sm }}>Signed in as {name}</Text> : null}
    </View>
  );
}

/** Ctrl + K (or Cmd + K) opens search on the web. */
function useSearchShortcut() {
  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined") return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); router.push("/search"); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

/** The round search button in the header. */
export function SearchButton() {
  return (
    <Tap onPress={() => router.push("/search")} accessibilityRole="button" accessibilityLabel="Search" depth={0.9}
      style={({ pressed }) => ({ width: 36, height: 36, borderRadius: radius.pill, alignItems: "center", justifyContent: "center",
        backgroundColor: "rgba(255,255,255,0.1)", opacity: pressed ? 0.8 : 1, marginRight: 8 })}>
      <Icon name="search" size={19} color="#fff" />
    </Tap>
  );
}
