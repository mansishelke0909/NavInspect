
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  View,
  Text,
  TextInput,
  Pressable,
  ActivityIndicator,
  Platform,
  StyleSheet,
} from "react-native";
import { useAuth } from "@/lib/auth";

const API = "http://localhost:4001";

type Category = "PSC" | "SIRE" | "RightShip";

type Report = {
  name: string;
  category: Category;
  type: string;
  size: number;
  updated_at: string;
};

type Props = {
  category: Category;
};

const FILTERS = ["All", "PDF", "Excel", "Word"];

function fileGroup(type: string) {
  if (type === "PDF") return "PDF";
  if (["XLS", "XLSX"].includes(type)) return "Excel";
  if (["DOC", "DOCX"].includes(type)) return "Word";
  return "Other";
}

function formatSize(bytes: number) {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export function BenchmarkReportLibrary({ category }: Props) {
  const { session, profile } = useAuth();

  const token = session?.access_token;
  const isAdmin = profile?.role === "admin";

  const [reports, setReports] = useState<Report[]>([]);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("All");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const loadReports = useCallback(async (silent = false) => {
    if (!token || !isAdmin) {
      setReports([]);
      setLoading(false);
      return;
    }

    if (!silent) setLoading(true);

    try {
      const response = await fetch(
        `${API}/api/benchmark/reports?category=${encodeURIComponent(category)}`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Unable to load reports");
      }

      setReports(data.reports || []);
      setError("");
    } catch (err) {
      setReports([]);
      setError(
        err instanceof Error
          ? err.message
          : "Unable to connect to Benchmark API"
      );
    } finally {
      setLoading(false);
    }
  }, [token, isAdmin, category]);

  useEffect(() => {
    setReports([]);
    setSearch("");
    setFilter("All");
    void loadReports();

    if (!token || !isAdmin) return;

    const interval = setInterval(() => {
      void loadReports(true);
    }, 10000);

    return () => clearInterval(interval);
  }, [loadReports, token, isAdmin]);

  const filteredReports = useMemo(() => {
    return reports.filter(report => {
      const matchesSearch = report.name
        .toLowerCase()
        .includes(search.toLowerCase().trim());

      const matchesFilter =
        filter === "All" ||
        fileGroup(report.type) === filter;

      return matchesSearch && matchesFilter;
    });
  }, [reports, search, filter]);

  const pdfCount = reports.filter(
    r => fileGroup(r.type) === "PDF"
  ).length;

  const excelCount = reports.filter(
    r => fileGroup(r.type) === "Excel"
  ).length;

  const wordCount = reports.filter(
    r => fileGroup(r.type) === "Word"
  ).length;

  const totalSize = reports.reduce(
    (sum, report) => sum + report.size,
    0
  );

  async function openReport(report: Report, download: boolean) {
    if (!token || !isAdmin || busy) return;

    if (Platform.OS !== "web") {
      setError("Report viewing is currently supported on web.");
      return;
    }

    const preview = download
      ? null
      : window.open("about:blank", "_blank");

    if (!download && !preview) {
      setError("Please allow browser pop-ups.");
      return;
    }

    if (preview) preview.opener = null;

    setBusy(true);
    setError("");

    try {
      const params = new URLSearchParams({
        category,
        name: report.name,
        download: String(download),
      });

      const response = await fetch(
        `${API}/api/benchmark/file?${params.toString()}`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );

      if (!response.ok) {
        throw new Error("Unable to access this report.");
      }

      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);

      if (download) {
        const link = document.createElement("a");
        link.href = objectUrl;
        link.download = report.name;
        document.body.appendChild(link);
        link.click();
        link.remove();

        setTimeout(() => {
          URL.revokeObjectURL(objectUrl);
        }, 60000);
      } else if (preview) {
        preview.location.href = objectUrl;

        const timer = setInterval(() => {
          if (preview.closed) {
            URL.revokeObjectURL(objectUrl);
            clearInterval(timer);
          }
        }, 1000);
      }
    } catch (err) {
      preview?.close();

      setError(
        err instanceof Error
          ? err.message
          : "Unable to open report"
      );
    } finally {
      setBusy(false);
    }
  }

  if (!isAdmin) {
    return (
      <View style={styles.container}>
        <Text style={styles.heading}>Restricted Access</Text>
        <Text style={styles.muted}>
          Only authorized administrators can access original reports.
        </Text>
      </View>
    );
  }

  const stats = [
    { label: "Total Reports", value: reports.length, color: "#38BDF8" },
    { label: "PDF Reports", value: pdfCount, color: "#F87171" },
    { label: "Excel Files", value: excelCount, color: "#4ADE80" },
    { label: "Word Files", value: wordCount, color: "#818CF8" },
  ];

  return (
    <View style={styles.container}>

      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={styles.heading}>
            {category} Benchmark
          </Text>
          <Text style={styles.muted}>
            Original Inspection Report Library
          </Text>
        </View>

        <Pressable
          style={styles.refreshButton}
          onPress={() => void loadReports()}
        >
          <Text style={styles.buttonText}>Refresh</Text>
        </Pressable>
      </View>

      <View style={styles.statsRow}>
        {stats.map(stat => (
          <View
            key={stat.label}
            style={[
              styles.statCard,
              { borderTopColor: stat.color },
            ]}
          >
            <Text style={[styles.statValue, { color: stat.color }]}>
              {stat.value}
            </Text>
            <Text style={styles.muted}>{stat.label}</Text>
          </View>
        ))}
      </View>

      <View style={styles.infoRow}>
        <Text style={styles.muted}>
          Total storage: {formatSize(totalSize)}
        </Text>
        <Text style={styles.liveText}>
          Auto-refresh: 10 seconds
        </Text>
      </View>

      <View style={styles.library}>

        <Text style={styles.sectionTitle}>Report Library</Text>

        <TextInput
          style={styles.search}
          placeholder="Search reports by filename..."
          placeholderTextColor="#64748B"
          value={search}
          onChangeText={setSearch}
        />

        <View style={styles.filterRow}>
          {FILTERS.map(item => (
            <Pressable
              key={item}
              onPress={() => setFilter(item)}
              style={[
                styles.filter,
                filter === item && styles.activeFilter,
              ]}
            >
              <Text style={styles.buttonText}>{item}</Text>
            </Pressable>
          ))}
        </View>

        {error ? (
          <Text style={styles.error}>{error}</Text>
        ) : null}

        {loading ? (
          <ActivityIndicator
            size="large"
            color="#38BDF8"
            style={{ margin: 30 }}
          />
        ) : filteredReports.length === 0 ? (
          <View style={styles.empty}>
            <Text style={styles.sectionTitle}>
              No reports found
            </Text>
            <Text style={styles.muted}>
              Add reports to benchmark-reports/{category}
              {" "}or change your search filter.
            </Text>
          </View>
        ) : (
          filteredReports.map(report => (
            <View key={report.name} style={styles.reportRow}>

              <View style={styles.fileBadge}>
                <Text style={styles.fileType}>
                  {report.type}
                </Text>
              </View>

              <View style={{ flex: 1, minWidth: 150 }}>
                <Text style={styles.fileName}>
                  {report.name}
                </Text>
                <Text style={styles.muted}>
                  {formatSize(report.size)} ·{" "}
                  {new Date(report.updated_at).toLocaleDateString()}
                </Text>
              </View>

              <View style={styles.actions}>

                {report.type === "PDF" && (
                  <Pressable
                    disabled={busy}
                    style={styles.viewButton}
                    onPress={() => void openReport(report, false)}
                  >
                    <Text style={styles.buttonText}>View</Text>
                  </Pressable>
                )}

                <Pressable
                  disabled={busy}
                  style={styles.downloadButton}
                  onPress={() => void openReport(report, true)}
                >
                  <Text style={styles.buttonText}>Download</Text>
                </Pressable>

              </View>
            </View>
          ))
        )}

        <Text style={styles.footer}>
          Showing {filteredReports.length} of {reports.length} reports
        </Text>

      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: 20,
    gap: 18,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  heading: {
    color: "#F1F5F9",
    fontSize: 25,
    fontWeight: "700",
    marginBottom: 5,
  },
  muted: {
    color: "#94A3B8",
    fontSize: 12,
    lineHeight: 20,
  },
  statsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 12,
  },
  statCard: {
    flex: 1,
    minWidth: 130,
    backgroundColor: "#111C2E",
    borderWidth: 1,
    borderColor: "#26364D",
    borderTopWidth: 3,
    borderRadius: 10,
    padding: 18,
  },
  statValue: {
    fontSize: 30,
    fontWeight: "700",
    marginBottom: 6,
  },
  infoRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 8,
  },
  liveText: {
    color: "#4ADE80",
    fontSize: 12,
  },
  library: {
    backgroundColor: "#111C2E",
    borderWidth: 1,
    borderColor: "#26364D",
    borderRadius: 12,
    padding: 18,
    gap: 15,
  },
  sectionTitle: {
    color: "#F1F5F9",
    fontSize: 17,
    fontWeight: "600",
  },
  search: {
    color: "#F1F5F9",
    backgroundColor: "#0B1424",
    borderColor: "#334155",
    borderWidth: 1,
    borderRadius: 8,
    padding: 12,
    fontSize: 14,
  },
  filterRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  filter: {
    backgroundColor: "#1E293B",
    borderRadius: 6,
    paddingVertical: 9,
    paddingHorizontal: 16,
  },
  activeFilter: {
    backgroundColor: "#0369A1",
  },
  reportRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    borderBottomWidth: 1,
    borderBottomColor: "#26364D",
    paddingVertical: 15,
    gap: 12,
  },
  fileBadge: {
    backgroundColor: "#25354D",
    width: 50,
    height: 50,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  fileType: {
    color: "#38BDF8",
    fontSize: 11,
    fontWeight: "700",
  },
  fileName: {
    color: "#F1F5F9",
    fontSize: 14,
    fontWeight: "500",
    marginBottom: 4,
  },
  actions: {
    flexDirection: "row",
    gap: 8,
  },
  refreshButton: {
    backgroundColor: "#0369A1",
    borderRadius: 7,
    padding: 11,
  },
  viewButton: {
    backgroundColor: "#334155",
    padding: 10,
    borderRadius: 6,
  },
  downloadButton: {
    backgroundColor: "#0369A1",
    padding: 10,
    borderRadius: 6,
  },
  buttonText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "600",
  },
  empty: {
    padding: 30,
    alignItems: "center",
    gap: 10,
  },
  error: {
    color: "#F87171",
    backgroundColor: "#351C25",
    padding: 12,
    borderRadius: 7,
  },
  footer: {
    color: "#94A3B8",
    fontSize: 12,
    marginTop: 8,
  },
});

export default BenchmarkReportLibrary;
