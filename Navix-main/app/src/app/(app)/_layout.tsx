import { useEffect } from "react";
import { router, Stack } from "expo-router";
import { listenForTaps, registerForPush } from "@/lib/push";
import { colors } from "@/lib/theme";
import { screenAnimation } from "@/components/motion";
import { AppFrame } from "@/components/AppNav";

export default function AppLayout() {
  useEffect(() => {
    registerForPush();

    return listenForTaps((link) =>
      router.push(link as never)
    );
  }, []);

  return (
    <AppFrame>
      <Stack
        screenOptions={{
          headerStyle: {
            backgroundColor: colors.navyDeep,
          },
          headerTintColor: "#fff",
          headerTitleStyle: {
            fontWeight: "700",
          },
          headerShadowVisible: false,
          animation: screenAnimation,
          contentStyle: {
            backgroundColor: colors.bg,
          },
        }}
      >
        <Stack.Screen
          name="index"
          options={{ title: "NAVINSPECT" }}
        />

        <Stack.Screen
          name="requests/new"
          options={{ title: "New request" }}
        />

        <Stack.Screen
          name="requests/[id]"
          options={{ title: "Request" }}
        />

        <Stack.Screen
          name="benchmark"
          options={{ title: "Benchmark" }}
        />

        <Stack.Screen
          name="benchmark/[track]"
          options={{ title: "Benchmark" }}
        />

        <Stack.Screen
          name="benchmark/[track]/[kind]"
          options={{ title: "Benchmark Analytics" }}
        />

        <Stack.Screen
          name="profile"
          options={{ title: "My account" }}
        />

        <Stack.Screen
          name="admin/services"
          options={{ title: "Services" }}
        />

        <Stack.Screen
          name="admin/service/[id]"
          options={{ title: "Service settings" }}
        />

        <Stack.Screen
          name="admin/ports"
          options={{ title: "Major ports" }}
        />

        <Stack.Screen
          name="admin/vetting"
          options={{ title: "Provider vetting" }}
        />

        <Stack.Screen
          name="admin/provider/[id]"
          options={{ title: "Provider review" }}
        />

        <Stack.Screen
          name="admin/clients"
          options={{ title: "Clients" }}
        />

        <Stack.Screen
          name="admin/client/[id]"
          options={{ title: "Client" }}
        />

        <Stack.Screen
          name="provider/profile"
          options={{ title: "My profile" }}
        />

        <Stack.Screen
          name="provider/documents"
          options={{ title: "Documents" }}
        />

        <Stack.Screen
          name="jobs/[id]"
          options={{ title: "Job" }}
        />

        <Stack.Screen
          name="admin/billing"
          options={{ title: "Billing" }}
        />

        <Stack.Screen
          name="admin/bin"
          options={{ title: "Bin" }}
        />

        <Stack.Screen
          name="notifications"
          options={{ title: "Notifications" }}
        />

        <Stack.Screen
          name="admin/notifications"
          options={{ title: "Notification settings" }}
        />

        <Stack.Screen
          name="search"
          options={{ title: "Search" }}
        />

        <Stack.Screen
          name="report"
          options={{ title: "Report" }}
        />
      </Stack>
    </AppFrame>
  );
}