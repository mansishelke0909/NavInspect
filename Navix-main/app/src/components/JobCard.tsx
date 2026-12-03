import { Text, View } from "react-native";
import { Tap } from "@/components/motion";
import { router } from "expo-router";
import { Chip, styles, TONE_COLORS } from "@/components/ui";
import { feeText, JOB_LABEL, timeLeft, type JobClock, type JobStatus, type ProviderJob } from "@/lib/jobs";
import { formatLocal } from "@/lib/requests";
import { colors, font, space, themed } from "@/lib/theme";
import { DeadlineRing, StageTrack } from "./progress";
import { clockText, JOB_STAGES, jobStageOf, jobTone } from "@/lib/stages";

export const JOB_TONE: Record<JobStatus, [string, string]> = themed(() => ({
  awaiting: [colors.warn, colors.warnBg],
  accepted: [colors.info, colors.infoBg],
  nominated: [colors.info, colors.infoBg],
  confirmed: [colors.good, colors.goodBg],
  declined: [colors.muted, colors.bg],
  expired: [colors.muted, colors.bg],
  not_selected: [colors.muted, colors.bg],
  cancelled: [colors.crit, colors.critBg],
}));

/** The provider's status pill; with the job (and its report clock) it follows the job once confirmed. */
export function JobChip({ status, job, clock }: { status: JobStatus; job?: ProviderJob; clock?: JobClock | null }) {
  if (job && status === "confirmed") {
    const [fg, bg] = TONE_COLORS[jobTone(status, job.request_status, clock)];
    return <Chip label={confirmedLabel(job, clock)} fg={fg} bg={bg} />;
  }
  const [fg, bg] = JOB_TONE[status];
  return <Chip label={JOB_LABEL[status]} fg={fg} bg={bg} />;
}

function confirmedLabel(job: ProviderJob, clock?: JobClock | null): string {
  switch (job.request_status) {
    case "approved": return "Confirmed";
    case "attending": return clock?.disembarked_at ? (clockText(clock.report_due_at)?.late ? "Report overdue" : "Report due") : "On board";
    case "report_under_review": return "Report with Navium";
    case "report_released": return "Report released";
    case "completed": return "Completed";
    default: return "Confirmed";
  }
}

export function JobCard({ job, clock }: { job: ProviderJob; clock?: JobClock | null }) {
  const left = job.my_status === "awaiting" ? timeLeft(job.reply_by) : null;
  const stage = jobStageOf(job.my_status, job.request_status, !!clock?.disembarked_at);
  const tone = jobTone(job.my_status, job.request_status, clock);
  const due = job.my_status === "confirmed" && job.request_status === "attending" && clock?.disembarked_at ? clockText(clock.report_due_at) : null;
  return (
    <Tap onPress={() => router.push({ pathname: "/jobs/[id]", params: { id: job.offer_id } })} accessibilityRole="button"
      accessibilityLabel={`${job.service} at ${job.port_name}`}
      style={({ pressed }) => [styles.card, { overflow: "hidden", paddingLeft: space.lg + 4 }, pressed && styles.pressed]}>
      <View style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 4, backgroundColor: TONE_COLORS[tone][0] }} />
      <View style={[styles.row, { alignItems: "flex-start" }]}>
        <View style={{ flexShrink: 1, gap: 2 }}>
          <Text style={{ fontSize: font.title, fontWeight: "700", color: colors.ink }}>{job.service}</Text>
          <Text style={{ color: colors.steel, fontWeight: "600" }}>{job.port_name}, {job.port_country} ({job.port_code})</Text>
        </View>
        <JobChip status={job.my_status} job={job} clock={clock} />
      </View>
      <Text style={{ color: colors.muted, fontSize: 13 }}>ETA {formatLocal(job.eta_local)} · ETD {formatLocal(job.etd_local)} local</Text>
      <StageTrack steps={JOB_STAGES} current={stage.current} stopped={stage.stopped} labels={false} compact tone={tone} />
      <View style={styles.row}>
        <Text style={{ fontWeight: "800", fontSize: font.title, color: colors.navy, fontVariant: ["tabular-nums"] }}>{job.amount == null && job.my_status === "awaiting" ? "Send your fee" : feeText(job.currency, job.amount)}</Text>
        {left ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text style={{ color: colors.warn, fontWeight: "700" }}>{left}</Text>
            <DeadlineRing deadline={job.reply_by} size={34} />
          </View>
        ) : due ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text style={{ color: due.late ? colors.crit : colors.orange, fontWeight: "700" }}>{due.late ? due.text : `Report: ${due.text}`}</Text>
            <DeadlineRing deadline={clock!.report_due_at} size={34} windowHours={clock!.report_hours ?? 24} />
          </View>
        ) : <Text style={styles.mono}>{job.ref}</Text>}
      </View>
    </Tap>
  );
}
