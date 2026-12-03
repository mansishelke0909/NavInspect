import { Redirect } from "expo-router";

// The Industry Benchmark has been removed; Benchmark opens Navium Benchmark directly.
export default function BenchmarkScreen() {
  return <Redirect href={{ pathname: "/benchmark/[track]", params: { track: "navium" } }} />;
}
