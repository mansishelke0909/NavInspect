import { useState } from "react";
import { Text, View } from "react-native";
import {
  Redirect,
  Stack,
  router,
  useLocalSearchParams,
} from "expo-router";

import {
  Badge,
  EmptyState,
  Screen,
  styles,
} from "@/components/ui";

import { isTrack, TRACKS } from "@/lib/benchmark-kinds";
import { Tap } from "@/components/motion";
import { Icon } from "@/components/icons";
import { useAuth } from "@/lib/auth";
import { colors, font } from "@/lib/theme";

export default function BenchmarkTrackScreen() {
  const { track } = useLocalSearchParams<{
    track: string;
  }>();

  const { profile } = useAuth();
  const [width, setWidth] = useState(0);
  // Even grid: 3 columns on wide screens, 2 on tablets, 1 on phones.
  const GAP = 16;
  const cols = width >= 900 ? 3 : width >= 560 ? 2 : 1;
  const cardWidth = width ? (width - GAP * (cols - 1)) / cols : "100%";

  if (!isTrack(track)) {
    return (
      <Screen>
        <EmptyState
          title="Benchmark not found"
          text="Go back and open Navium Benchmark."
        />
      </Screen>
    );
  }

  const t = TRACKS[track];

  if (track === "industry") {
    return (
      <Redirect
        href={{
          pathname: "/benchmark/[track]",
          params: { track: "navium" },
        }}
      />
    );
  }

  if (
    profile?.role !== "admin" &&
    profile?.role !== "client"
  ) {
    return (
      <Screen>
        <EmptyState
          title="Benchmark unavailable"
          text="This section is available to administrators and clients."
        />
      </Screen>
    );
  }

  return (
    <>
      <Stack.Screen
        options={{
          title: `${t.title} Benchmark`,
        }}
      />

      <Screen wide>
        <View
          onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            gap: GAP,
          }}
        >
          {t.kinds.map((k) => (
            <Tap
              key={k.code}
              accessibilityRole="button"
              accessibilityLabel={`${k.name} Benchmark`}
              onPress={() =>
                router.push({
                  pathname: "/benchmark/[track]/[kind]",
                  params: {
                    track: "navium",
                    kind: k.code,
                  },
                })
              }
              style={({ pressed }) => [
                styles.card,
                {
                  width: cardWidth,
                  minHeight: 88,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 12,
                },
                pressed && styles.pressed,
              ]}
            >
              <Badge text={k.code} />

              <View style={{ flex: 1 }}>
                <Text
                  style={{
                    fontSize: font.body,
                    fontWeight: "700",
                    color: colors.ink,
                  }}
                >
                  {k.name}
                </Text>
              </View>

              <Icon
                name="chevron"
                size={18}
                color={colors.faint}
              />
            </Tap>
          ))}
        </View>
      </Screen>
    </>
  );
}