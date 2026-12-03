
import { useState } from "react";
import {
  Platform,
  Text,
  View,
  type LayoutChangeEvent,
} from "react-native";
import Svg, {
  Circle,
  G,
  Line,
  Path,
  Text as SvgText,
} from "react-native-svg";
import { colors, mono, radius } from "@/lib/theme";
import { mapPoint } from "@/lib/stages";
import { WORLD_LAND } from "@/lib/world-land";

export type MapPin = {
  id: string;
  lat: number | null | undefined;
  lon: number | null | undefined;
  label: string;
  tone: "warn" | "info" | "good";
  count?: number;
};

const TONE = {
  warn: "#E0B060",
  info: "#38D6F5",
  good: "#5BC98F",
} as const;

const isWeb = Platform.OS === "web";

export function PortMap({
  pins,
  height = 200,
  focus,
  onPin,
  children,
}: {
  pins: MapPin[];
  height?: number;
  focus?: {
    lat?: number | null;
    lon?: number | null;
  };
  onPin?: (id: string) => void;
  children?: React.ReactNode;
}) {
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<string | null>(null);

  const onLayout = (e: LayoutChangeEvent) =>
    setWidth(e.nativeEvent.layout.width);

  const placed = pins
    .map((p) => ({
      ...p,
      at: mapPoint(p.lat, p.lon),
    }))
    .filter((p) => p.at);

  const f = focus
    ? mapPoint(focus.lat, focus.lon)
    : null;

  const aspect = width ? width / height : 2.4;

  let box: {
    x: number;
    y: number;
    w: number;
    h: number;
  };

  if (f) {
    const h = 34;
    const w = h * aspect;

    box = {
      x: f.x - w / 2,
      y: Math.max(
        0,
        Math.min(152 - h, f.y - h / 2)
      ),
      w,
      h,
    };
  } else if (aspect >= 360 / 137) {
    const h = 360 / aspect;

    box = {
      x: 0,
      y: Math.max(
        0,
        Math.min(152 - h, 15 + (137 - h) / 2)
      ),
      w: 360,
      h,
    };
  } else {
    const h = 137;
    const w = h * aspect;
    const xs = placed.map((p) => p.at!.x);

    const mid = xs.length
      ? (Math.min(...xs) + Math.max(...xs)) / 2
      : 200;

    box = {
      x: Math.max(
        0,
        Math.min(360 - w, mid - w / 2)
      ),
      y: 15,
      w,
      h,
    };
  }

  const k = box.w / Math.max(width, 1);
  const labels = width >= 560 || Boolean(f);

  const viewBox =
    `${box.x} ${box.y} ${box.w} ${box.h}`;

  return (
    <View
      onLayout={onLayout}
      style={{
        height,
        borderRadius: radius.md,
        overflow: "hidden",
        backgroundColor: "#04121F",
        borderWidth: 1,
        borderColor: "rgba(56, 214, 245, 0.25)",
      }}
    >
      {width > 0 &&
        (isWeb ? (
          <svg
            width={width}
            height={height}
            viewBox={viewBox}
            preserveAspectRatio="xMidYMid slice"
            style={{ display: "block" }}
          >
            {Array.from({ length: 13 }, (_, i) => (
              <line
                key={`v${i}`}
                x1={i * 30}
                y1={0}
                x2={i * 30}
                y2={152}
                stroke="rgba(56, 214, 245, 0.10)"
                strokeWidth={k}
              />
            ))}

            {Array.from({ length: 6 }, (_, i) => (
              <line
                key={`h${i}`}
                x1={0}
                y1={i * 30}
                x2={360}
                y2={i * 30}
                stroke="rgba(56, 214, 245, 0.10)"
                strokeWidth={k}
              />
            ))}

            <line
              x1={0}
              y1={90}
              x2={360}
              y2={90}
              stroke="rgba(194, 154, 82, 0.35)"
              strokeWidth={k}
              strokeDasharray={`${4 * k} ${4 * k}`}
            />

            <path
              d={WORLD_LAND}
              fill="rgba(56, 214, 245, 0.10)"
              stroke="rgba(56, 214, 245, 0.40)"
              strokeWidth={0.8 * k}
            />

            {placed.map((p) => {
              const c = TONE[p.tone];
              const r = 4.5 * k;
              const active = hover === p.id;

              return (
                <g
                  key={p.id}
                  role={onPin ? "button" : undefined}
                  tabIndex={onPin ? 0 : undefined}
                  aria-label={p.label}
                  style={{
                    cursor: onPin ? "pointer" : "default",
                  }}
                  onClick={
                    onPin
                      ? () => onPin(p.id)
                      : undefined
                  }
                  onMouseEnter={
                    onPin
                      ? () => setHover(p.id)
                      : undefined
                  }
                  onMouseLeave={
                    onPin
                      ? () => setHover(null)
                      : undefined
                  }
                  onFocus={
                    onPin
                      ? () => setHover(p.id)
                      : undefined
                  }
                  onBlur={() => setHover(null)}
                  onKeyDown={(e) => {
                    if (
                      onPin &&
                      (e.key === "Enter" || e.key === " ")
                    ) {
                      e.preventDefault();
                      onPin(p.id);
                    }
                  }}
                >
                  <circle
                    cx={p.at!.x}
                    cy={p.at!.y}
                    r={r * (active ? 3.4 : 2.6)}
                    fill={c}
                    opacity={0.18}
                  />

                  <circle
                    cx={p.at!.x}
                    cy={p.at!.y}
                    r={r}
                    fill={c}
                    stroke="#04121F"
                    strokeWidth={1.2 * k}
                  />

                  {(labels || active) && (
                    <text
                      x={p.at!.x + 8 * k}
                      y={p.at!.y + 3.5 * k}
                      fontSize={10 * k}
                      fill="#CFE3F2"
                      fontFamily={mono.regular}
                    >
                      {p.label}
                      {p.count && p.count > 1
                        ? ` ×${p.count}`
                        : ""}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        ) : (
          <Svg
            width={width}
            height={height}
            viewBox={viewBox}
            preserveAspectRatio="xMidYMid slice"
          >
            {Array.from({ length: 13 }, (_, i) => (
              <Line
                key={`v${i}`}
                x1={i * 30}
                y1={0}
                x2={i * 30}
                y2={152}
                stroke="rgba(56, 214, 245, 0.10)"
                strokeWidth={k}
              />
            ))}

            {Array.from({ length: 6 }, (_, i) => (
              <Line
                key={`h${i}`}
                x1={0}
                y1={i * 30}
                x2={360}
                y2={i * 30}
                stroke="rgba(56, 214, 245, 0.10)"
                strokeWidth={k}
              />
            ))}

            <Line
              x1={0}
              y1={90}
              x2={360}
              y2={90}
              stroke="rgba(194, 154, 82, 0.35)"
              strokeWidth={k}
              strokeDasharray={`${4 * k} ${4 * k}`}
            />

            <Path
              d={WORLD_LAND}
              fill="rgba(56, 214, 245, 0.10)"
              stroke="rgba(56, 214, 245, 0.40)"
              strokeWidth={0.8 * k}
            />

            {placed.map((p) => {
              const c = TONE[p.tone];
              const r = 4.5 * k;
              const active = hover === p.id;

              return (
                <G
                  key={p.id}
                  onPress={
                    onPin
                      ? () => onPin(p.id)
                      : undefined
                  }
                >
                  <Circle
                    cx={p.at!.x}
                    cy={p.at!.y}
                    r={r * (active ? 3.4 : 2.6)}
                    fill={c}
                    opacity={0.18}
                  />

                  <Circle
                    cx={p.at!.x}
                    cy={p.at!.y}
                    r={r}
                    fill={c}
                    stroke="#04121F"
                    strokeWidth={1.2 * k}
                    {...(onPin
                      ? {
                          onPressIn: () =>
                            setHover(p.id),
                          onPressOut: () =>
                            setHover(null),
                        }
                      : {})}
                  />

                  {(labels || active) && (
                    <SvgText
                      x={p.at!.x + 8 * k}
                      y={p.at!.y + 3.5 * k}
                      fontSize={10 * k}
                      fill="#CFE3F2"
                      fontFamily={mono.regular}
                    >
                      {p.label}
                      {p.count && p.count > 1
                        ? ` ×${p.count}`
                        : ""}
                    </SvgText>
                  )}
                </G>
              );
            })}
          </Svg>
        ))}

      {children ? (
        <View
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
          }}
          pointerEvents="box-none"
        >
          {children}
        </View>
      ) : null}
    </View>
  );
}

export function MapLegend({
  items,
}: {
  items: {
    tone: MapPin["tone"];
    label: string;
  }[];
}) {
  return (
    <View
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        gap: 12,
      }}
    >
      {items.map((i) => (
        <View
          key={i.label}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
          }}
        >
          <View
            style={{
              width: 8,
              height: 8,
              borderRadius: 4,
              backgroundColor: TONE[i.tone],
            }}
          />

          <Text
            style={{
              color: colors.onDarkMuted,
              fontSize: 11.5,
            }}
          >
            {i.label}
          </Text>
        </View>
      ))}
    </View>
  );
}

export function pinsFor<
  T extends {
    id: string;
    port_code: string;
    ports?: {
      lat?: number | null;
      lon?: number | null;
    } | null;
  }
>(
  rows: T[],
  tone: (r: T) => MapPin["tone"]
): MapPin[] {
  const byPort = new Map<string, MapPin>();

  const rank = {
    warn: 0,
    info: 1,
    good: 2,
  } as const;

  for (const r of rows) {
    const t = tone(r);
    const had = byPort.get(r.port_code);

    if (had) {
      had.count = (had.count ?? 1) + 1;

      if (rank[t] < rank[had.tone]) {
        had.tone = t;
        had.id = r.id;
      }

      continue;
    }

    byPort.set(r.port_code, {
      id: r.id,
      lat: r.ports?.lat,
      lon: r.ports?.lon,
      label: r.port_code,
      tone: t,
      count: 1,
    });
  }

  return [...byPort.values()];
}

export function MapTitle({
  title,
  subtitle,
}: {
  title: string;
  subtitle?: string;
}) {
  return (
    <View
      pointerEvents="none"
      style={{
        position: "absolute",
        left: 14,
        top: 12,
      }}
    >
      <Text
        style={{
          color: "#fff",
          fontWeight: "800",
          fontSize: 15,
        }}
      >
        {title}
      </Text>

      {subtitle ? (
        <Text
          style={{
            color: colors.onDarkMuted,
            fontSize: 12,
            marginTop: 2,
          }}
        >
          {subtitle}
        </Text>
      ) : null}
    </View>
  );
}
