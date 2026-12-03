// Where a request stands and what happens next: the progress track, the next-step bar and the deadline ring.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Easing, Text, View } from "react-native";
import Svg, { Circle } from "react-native-svg";
import { colors, mono, radius, space } from "@/lib/theme";
import { clockText, deadlineState, WHO_LABEL, type NextStep, type Tone } from "@/lib/stages";
import { formatStamp } from "@/lib/requests";
import { useReducedMotion } from "./motion";
import { TONE_COLORS } from "./ui";

/**
 * A thin track of steps. With `tone` (the request's colour, see `requestTone`), done steps and the current one take
 * that colour, so the track changes colour with the assignment; without it, done steps are green and the current
 * one cyan. With `labels`, the names sit underneath; `compact` (phones) names only the current step.
 */
export function StageTrack({ steps, current, stopped, labels = true, compact, tone }: { steps: readonly string[]; current: number; stopped?: boolean; labels?: boolean; compact?: boolean; tone?: Tone }) {
  const fg = tone ? TONE_COLORS[tone][0] : undefined;
  const done = current >= steps.length;
  const said = stopped ? "Stopped" : done ? "All steps done" : `Step ${current + 1} of ${steps.length}: ${steps[current]}`;
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={said} style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", gap: 3 }}>
        {steps.map((s, i) => <Segment key={s} state={stopped ? "stopped" : i < current ? "done" : i === current ? "now" : "todo"} height={compact ? 3 : 4} color={fg} />)}
      </View>
      {labels && compact ? (
        <Text style={{ fontSize: 11.5, color: colors.muted }}>
          {stopped ? "Stopped" : done ? "All steps done" : <><Text style={{ color: fg ?? colors.ink, fontWeight: "800" }}>{steps[current]}</Text>{`  ·  step ${current + 1} of ${steps.length}`}</>}
        </Text>
      ) : labels ? (
        <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 4 }}>
          {steps.map((s, i) => (
            <Text key={s} numberOfLines={1} style={{ flex: 1, fontSize: 10.5, letterSpacing: 0.3, textAlign: i === 0 ? "left" : i === steps.length - 1 ? "right" : "center",
              color: i === current && !stopped ? fg ?? colors.ink : i < current && fg && !stopped ? colors.muted : colors.faint, fontWeight: i === current && !stopped ? "800" : "600" }}>{s}</Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function Segment({ state, height, color }: { state: "done" | "now" | "todo" | "stopped"; height: number; color?: string }) {
  const reduce = useReducedMotion();
  const glow = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (state !== "now" || reduce) return;
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(glow, { toValue: 0.45, duration: 800, easing: Easing.inOut(Easing.quad), useNativeDriver: false }),
      Animated.timing(glow, { toValue: 1, duration: 800, easing: Easing.inOut(Easing.quad), useNativeDriver: false }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [state, glow, reduce]);
  const now = color ?? colors.cyan;
  const bg = state === "done" ? color ?? colors.good : state === "now" ? now : state === "stopped" ? (color ? colors.line : colors.critBg) : colors.line;
  return (
    <Animated.View style={{ flex: 1, height, borderRadius: height, backgroundColor: bg, opacity: state === "now" ? glow : state === "done" && color ? 0.55 : 1,
      boxShadow: state === "now" ? `0px 0px 8px ${now}` : undefined }} />
  );
}

/** A ring that empties as a deadline nears: cyan, then amber under 6 hours, red once passed. */
export function DeadlineRing({ deadline, size = 40, windowHours, onDark }: { deadline: string | null | undefined; size?: number; windowHours?: number; onDark?: boolean }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 60000); return () => clearInterval(t); }, []);
  const d = deadlineState(deadline, now, windowHours);
  if (!d) return null;
  const stroke = d.level === "late" ? colors.crit : d.level === "soon" ? colors.warn : colors.cyan;
  const track = onDark ? "rgba(255,255,255,0.15)" : colors.line;
  const w = Math.max(3, size / 11);
  const r = (size - w) / 2;
  const c = 2 * Math.PI * r;
  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}
      accessible accessibilityLabel={d.level === "late" ? "Deadline passed" : `${d.label} left`}>
      <Svg width={size} height={size} style={{ position: "absolute" }}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={track} strokeWidth={w} fill="none" />
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={stroke} strokeWidth={w} fill="none" strokeLinecap="round"
          strokeDasharray={`${c} ${c}`} strokeDashoffset={c * (1 - (d.level === "late" ? 1 : Math.max(0.04, d.fraction)))}
          transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      </Svg>
      <Text style={{ fontFamily: mono.bold, fontSize: size * 0.26, color: onDark ? "#fff" : d.level === "ok" ? colors.ink : stroke }}>{d.label}</Text>
    </View>
  );
}

/**
 * The dark "next step" bar at the top of a request or job: who acts, what they do, the deadline ring, and any
 * buttons that act straight away.
 */
export function NextStepBar({ step, children }: { step: NextStep; children?: ReactNode }) {
  const mine = step.who === "you";
  return (
    <View accessibilityRole="summary" style={{ backgroundColor: colors.navyDeep, borderRadius: radius.md, padding: space.lg, gap: space.md, overflow: "hidden",
      borderWidth: 1, borderColor: mine ? "rgba(194, 154, 82, 0.6)" : "rgba(56, 214, 245, 0.3)" }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={{ fontFamily: mono.bold, fontSize: 10.5, letterSpacing: 1.6, color: mine ? colors.brass : colors.cyan, textTransform: "uppercase" }}>{WHO_LABEL[step.who]}</Text>
          <Text style={{ color: "#fff", fontWeight: "800", fontSize: 17, lineHeight: 22 }}>{step.title}</Text>
          {step.detail ? <Text style={{ color: colors.onDarkMuted, fontSize: 13, lineHeight: 18 }}>{step.detail}</Text> : null}
        </View>
        {step.deadline ? <DeadlineRing deadline={step.deadline} size={46} windowHours={step.windowHours} onDark /> : null}
      </View>
      {children ? <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>{children}</View> : null}
    </View>
  );
}

/**
 * The report clock after disembarkation: time left (or overdue) in large figures, the ring emptying over the
 * service's report window, and the deadline. `children` holds any buttons (admin's "Change deadline").
 */
export function ReportClock({ disembarkedAt, dueAt, windowHours, who, children }: { disembarkedAt: string; dueAt: string | null | undefined; windowHours?: number | null; who: "provider" | "admin"; children?: ReactNode }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 30000); return () => clearInterval(t); }, []);
  const c = clockText(dueAt, now);
  const d = deadlineState(dueAt, now, windowHours ?? 24);
  const [fg, bg] = !c ? [colors.muted, colors.surfaceAlt] : c.late ? [colors.crit, colors.critBg] : d?.level === "soon" ? [colors.warn, colors.warnBg] : [colors.orange, colors.orangeBg];
  return (
    <View accessibilityRole="timer" accessibilityLabel={c ? `Report ${c.text}` : "No report deadline"}
      style={{ backgroundColor: bg, borderRadius: radius.md, padding: space.lg, gap: space.sm, borderLeftWidth: 4, borderLeftColor: fg }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontFamily: mono.bold, fontSize: 10.5, letterSpacing: 1.6, color: fg, textTransform: "uppercase" }}>
            {c?.late ? "Report overdue" : "Report clock"}
          </Text>
          <Text style={{ fontFamily: mono.bold, fontSize: 24, color: fg }}>{c ? c.text : "No deadline set"}</Text>
          <Text style={{ color: colors.ink, fontSize: 13 }}>
            {who === "provider" ? "You disembarked" : "Disembarked"} <Text style={{ fontFamily: mono.regular }}>{formatStamp(disembarkedAt)}</Text>
            {dueAt ? <>{"  ·  due by "}<Text style={{ fontFamily: mono.regular }}>{formatStamp(dueAt)}</Text></> : null}
          </Text>
        </View>
        {dueAt ? <DeadlineRing deadline={dueAt} size={54} windowHours={windowHours ?? 24} /> : null}
      </View>
      {children ? <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>{children}</View> : null}
    </View>
  );
}
