export type Track = "industry" | "navium";

export interface BenchmarkKind {
  code: string;
  name: string;
}

export const TRACKS: Record<
  Track,
  {
    title: string;
    detail: string;
    kinds: BenchmarkKind[];
  }
> = {
  industry: {
    title: "Industry",
    detail: "Official scheme results",
    kinds: [
      { code: "PSC", name: "PSC" },
      { code: "SI", name: "SIRE" },
      { code: "RS", name: "RightShip" },
      { code: "CDI", name: "CDI" },
    ],
  },

  navium: {
    title: "Navium",
    detail: "Navium's own assessments",
    kinds: [
      { code: "PSC", name: "PSC" },
      { code: "SI", name: "SIRE" },
      { code: "RS", name: "RightShip" },
      { code: "CDI", name: "CDI" },
      { code: "CI", name: "Condition inspection" },
      { code: "NA", name: "Navigation audit" },
    ],
  },
};

export function isTrack(value: unknown): value is Track {
  return value === "industry" || value === "navium";
}