import { Redirect } from "expo-router";
import { useAuth } from "@/lib/auth";

// The Industry Benchmark has been removed; Benchmark opens Navium Benchmark directly.
// Providers have no Benchmark, so a direct link sends them back to their dashboard.
export default function BenchmarkScreen() {
  const { profile } = useAuth();
  if (profile?.role === "provider") return <Redirect href="/" />;
  return <Redirect href={{ pathname: "/benchmark/[track]", params: { track: "navium" } }} />;
}
