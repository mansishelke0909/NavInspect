// Motion for the whole app, built on React Native's own Animated API (no extra package).
// Every effect is skipped when the phone or browser asks for reduced motion.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Animated, Easing, Platform, Pressable, Text, View, type PressableProps, type StyleProp, type TextStyle, type ViewStyle } from "react-native";
import { colors } from "@/lib/theme";
import { decorative } from "@/lib/a11y";

const native = Platform.OS !== "web";

let reduceMotion = false;
AccessibilityInfo.isReduceMotionEnabled?.().then(v => { reduceMotion = v; }).catch(() => {});
AccessibilityInfo.addEventListener?.("reduceMotionChanged", v => { reduceMotion = v; });

/** Screen-to-screen transition. iOS keeps its own slide so the swipe-back gesture feels native. */
export const screenAnimation = Platform.OS === "ios" ? "default" : "fade_from_bottom";

/** Fades and lifts its content into place when it first appears. */
export function FadeIn({ children, delay = 0, style }: { children: ReactNode; delay?: number; style?: StyleProp<ViewStyle> }) {
  const t = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;
  useEffect(() => {
    if (reduceMotion) return;
    Animated.timing(t, { toValue: 1, duration: 460, delay, easing: Easing.out(Easing.cubic), useNativeDriver: native }).start();
  }, [t, delay]);
  const translateY = t.interpolate({ inputRange: [0, 1], outputRange: [14, 0] });
  return <Animated.View style={[style, { opacity: t, transform: [{ translateY }] }]}>{children}</Animated.View>;
}

type TapProps = Omit<PressableProps, "style" | "children"> & {
  style?: StyleProp<ViewStyle> | ((s: { pressed: boolean }) => StyleProp<ViewStyle>);
  children: ReactNode;
  /** How far the card shrinks while pressed. */
  depth?: number;
};

/** A Pressable that springs down slightly under the finger and back on release. */
export function Tap({ style, children, depth = 0.975, onPressIn, onPressOut, ...rest }: TapProps) {
  const scale = useRef(new Animated.Value(1)).current;
  const [pressed, setPressed] = useState(false);
  const to = (v: number) => {
    if (reduceMotion) return;
    Animated.spring(scale, { toValue: v, speed: 40, bounciness: v === 1 ? 8 : 0, useNativeDriver: native }).start();
  };
  return (
    <Pressable {...rest}
      onPressIn={e => { setPressed(true); to(depth); onPressIn?.(e); }}
      onPressOut={e => { setPressed(false); to(1); onPressOut?.(e); }}>
      <Animated.View style={[typeof style === "function" ? style({ pressed }) : style, { transform: [{ scale }] }]}>{children}</Animated.View>
    </Pressable>
  );
}

/** A number that counts up from zero when it first shows, and glides to new values. */
export function CountUp({ value, style }: { value: number; style?: StyleProp<TextStyle> }) {
  const anim = useRef(new Animated.Value(reduceMotion ? value : 0)).current;
  const [shown, setShown] = useState(reduceMotion ? value : 0);
  useEffect(() => {
    if (reduceMotion) { setShown(value); return; }
    const id = anim.addListener(({ value: v }) => setShown(Math.round(v)));
    Animated.timing(anim, { toValue: value, duration: 900, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
    return () => anim.removeListener(id);
  }, [anim, value]);
  return <Text style={style}>{shown}</Text>;
}

/** A looping 0→1 value, for pulses and sweeps. */
function useLoop(duration: number, linear = false) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduceMotion) return;
    const loop = Animated.loop(Animated.timing(v, { toValue: 1, duration, easing: linear ? Easing.linear : Easing.inOut(Easing.quad), useNativeDriver: native }));
    loop.start();
    return () => loop.stop();
  }, [v, duration, linear]);
  return v;
}

/** A small dot that breathes, for "live" and "needs action" markers. */
export function PulseDot({ color = colors.cyan, size = 8 }: { color?: string; size?: number }) {
  const v = useLoop(1600);
  const scale = v.interpolate({ inputRange: [0, 1], outputRange: [1, 2.6] });
  const opacity = v.interpolate({ inputRange: [0, 1], outputRange: [0.55, 0] });
  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <Animated.View style={{ position: "absolute", width: size, height: size, borderRadius: size / 2, backgroundColor: color, opacity, transform: [{ scale }] }} />
      <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }} />
    </View>
  );
}

/** A radar display: range rings, a rotating sweep and an outgoing ping. Decorative only. */
export function Radar({ size = 280, style }: { size?: number; style?: StyleProp<ViewStyle> }) {
  const sweep = useLoop(5200, true);
  const ping = useLoop(2600, true);
  const rotate = sweep.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });
  const pingScale = ping.interpolate({ inputRange: [0, 1], outputRange: [0.15, 1] });
  const pingOpacity = ping.interpolate({ inputRange: [0, 0.7, 1], outputRange: [0.6, 0.15, 0] });
  const ring = (f: number) => ({ position: "absolute" as const, width: size * f, height: size * f, borderRadius: (size * f) / 2, borderWidth: 1, borderColor: "rgba(56, 214, 245, 0.22)" });
  return (
    <View pointerEvents="none" style={[{ width: size, height: size, alignItems: "center", justifyContent: "center" }, style]} {...decorative}>
      <View style={ring(1)} /><View style={ring(0.7)} /><View style={ring(0.4)} />
      <View style={{ position: "absolute", width: size, height: 1, backgroundColor: "rgba(56, 214, 245, 0.12)" }} />
      <View style={{ position: "absolute", width: 1, height: size, backgroundColor: "rgba(56, 214, 245, 0.12)" }} />
      <Animated.View style={{ position: "absolute", width: size, height: size, borderRadius: size / 2, borderWidth: 2, borderColor: colors.cyan, opacity: pingOpacity, transform: [{ scale: pingScale }] }} />
      <Animated.View style={{ position: "absolute", width: size, height: size, transform: [{ rotate }] }}>
        {/* The sweep arm, with a fading trail of thinner arms behind it. */}
        {[0, 6, 12, 18, 24].map((deg, i) => (
          <View key={deg} style={{ position: "absolute", left: size / 2, top: size / 2 - 1, width: size / 2, height: i ? 1 : 2, backgroundColor: colors.cyan, opacity: 0.55 - i * 0.1, transformOrigin: "left center", transform: [{ rotate: `-${deg}deg` }] }} />
        ))}
      </Animated.View>
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: colors.cyan }} />
    </View>
  );
}

/** A thin bright line that sweeps across the top edge of a panel. */
export function ScanLine() {
  const v = useLoop(3800, true);
  const [w, setW] = useState(0);
  const translateX = v.interpolate({ inputRange: [0, 1], outputRange: [-0.3 * w, w] });
  return (
    <View pointerEvents="none" onLayout={e => setW(e.nativeEvent.layout.width)} style={{ position: "absolute", left: 0, right: 0, top: 0, height: 2, overflow: "hidden" }}>
      {w ? <Animated.View style={{ position: "absolute", top: 0, bottom: 0, left: 0, width: 0.3 * w, backgroundColor: colors.cyan, opacity: 0.8, transform: [{ translateX }] }} /> : null}
    </View>
  );
}

/** Full-screen loading state: a radar ping in place of a spinner. */
export function RadarLoader() {
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.bg, gap: 16 }} accessibilityLabel="Loading" accessibilityRole="progressbar">
      <View style={{ backgroundColor: colors.navyDeep, borderRadius: 999, padding: 6 }}>
        <Radar size={96} />
      </View>
      <Text style={{ color: colors.muted, fontSize: 12, fontWeight: "700", letterSpacing: 2 }}>LOADING</Text>
    </View>
  );
}

/** True when the phone or browser asks for reduced motion. */
export function useReducedMotion(): boolean {
  const [v, setV] = useState(reduceMotion);
  useEffect(() => {
    const sub = AccessibilityInfo.addEventListener?.("reduceMotionChanged", setV);
    return () => sub?.remove();
  }, []);
  return v;
}

/** A grey placeholder block with a soft shimmer, shown while a list loads. */
export function Shimmer({ width = "100%", height = 14, radius = 6, style }: { width?: number | `${number}%`; height?: number; radius?: number; style?: StyleProp<ViewStyle> }) {
  const v = useLoop(1300);
  const opacity = reduceMotion ? 0.7 : v.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0.45, 0.9, 0.45] });
  return <Animated.View style={[{ width, height, borderRadius: radius, backgroundColor: colors.line, opacity }, style]} />;
}
