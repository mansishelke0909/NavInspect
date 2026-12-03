// The NavInspect name at the top of the sign-in and sign-up screens.
import { Image, Text, View } from "react-native";
import { Radar, ScanLine } from "@/components/motion";
import { colors, radius, shadow, space } from "@/lib/theme";

export function BrandPanel({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <View style={{ backgroundColor: colors.navyDeep, borderRadius: radius.lg, padding: space.xl, paddingVertical: space.xxl, gap: space.md, overflow: "hidden", boxShadow: shadow.raised, borderWidth: 1, borderColor: "rgba(56, 214, 245, 0.25)" }}>
      <View style={{ position: "absolute", right: -70, top: -80, width: 260, height: 260, borderRadius: 130, backgroundColor: "#2E5C7A", opacity: 0.3 }} />
      <Radar size={320} style={{ position: "absolute", right: -160, top: -160, opacity: 0.6 }} />
      <View style={{ position: "absolute", left: -40, bottom: -110, width: 200, height: 200, borderRadius: 100, borderWidth: 1, borderColor: colors.brass, opacity: 0.35 }} />
      <ScanLine />
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
        <NaviumLogo size={80} onDark />
        <Text style={{ color: "#fff", fontSize: 22, fontWeight: "900", letterSpacing: 2, flexShrink: 1 }}>NAVINSPECT</Text>
      </View>
      <Text style={{ color: "#fff", fontSize: 26, fontWeight: "800", letterSpacing: -0.4, marginTop: space.md }} accessibilityRole="header">{title}</Text>
      <Text style={{ color: colors.onDarkMuted, fontSize: 15, lineHeight: 22 }}>{subtitle}</Text>
    </View>
  );
}

/** The Navium logo. Use onDark on navy backgrounds, where the light version reads better. */
export function NaviumLogo({ size, onDark }: { size: number; onDark?: boolean }) {
  return (
    <Image
      source={onDark ? require("../../assets/brand/navium-logo-light.png") : require("../../assets/brand/navium-logo.png")}
      style={{ width: size, height: size }}
      resizeMode="contain"
      accessibilityLabel="Navium logo"
    />
  );
}

/** The logo and app name in the header of the home screen. */
export function HeaderBrand() {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
      <NaviumLogo size={34} onDark />
      <Text style={{ color: "#fff", fontSize: 18, fontWeight: "900", letterSpacing: 2 }}>NAVINSPECT</Text>
    </View>
  );
}
