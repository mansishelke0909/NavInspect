// RightShip benchmark dashboard: headline cards, findings by RISQ section and the findings list.
// Tap a bar or a RISQ number to filter.
import React, { useMemo, useState } from 'react';
import { Text, View, TextInput, Pressable, ScrollView, Platform } from 'react-native';
import { Icon, type IconName } from '@/components/icons';
import { colors, mono } from '@/lib/theme';
import { toRightShip, useBenchmarkData, type RightShipRow } from '@/lib/benchmark-data';
import { BenchmarkState } from '@/components/BenchmarkState';

// Field indexes in rightShipRows[].fields
const VESSEL = 0, SECTION = 1, QUESTION = 2, RISK = 3, STATUS = 4, TYPE = 5, DATE = 6, PLACE = 7;
const labels = ['Vessel', 'RISQ section', 'RISQ question', 'Risk rating', 'Status', 'Inspection type', 'Inspection date', 'Place'];
const mainFilters = [SECTION];
const PAGE = 20;
const RISK_ORDER = ['Detainable', 'High', 'Medium', 'Low', 'Not rated'];

// Colours are read at render time so they follow the Day / Bridge mode switch.
const riskColor = (v: string) => ({ Detainable: colors.crit, High: colors.orange, Medium: colors.brass, Low: colors.teal } as Record<string, string>)[v] ?? colors.faint;
const statusColor = (v: string) => ({ Completed: colors.good, 'In Progress': colors.navy, 'Not Started': colors.faint, 'Need Office Support': colors.violet } as Record<string, string>)[v] ?? colors.line;
const secName = (s: string) => s.split(' ').slice(1).join(' ');
const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : 0);
const fmtDate = (d: string) => {
  const t = new Date(d);
  return isNaN(t.getTime()) ? d : t.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};
const qNum = (q: string) => q.split('.').map(Number);
const byQuestion = (a: string, b: string) => { const x = qNum(a), y = qNum(b); return x[0] - y[0] || (x[1] || 0) - (y[1] || 0); };
const optionsFor = (rightShipRows: RightShipRow[], i: number) => [...new Set(rightShipRows.map(r => r.fields[i]))].sort();
// Rated items first (most serious first), then by RISQ question.
const orderRows = (rightShipRows: RightShipRow[]) => [...rightShipRows].sort((a, b) =>
  RISK_ORDER.indexOf(a.fields[RISK]) - RISK_ORDER.indexOf(b.fields[RISK]) ||
  a.fields[SECTION].localeCompare(b.fields[SECTION]) ||
  byQuestion(a.fields[QUESTION] || a.fields[SECTION], b.fields[QUESTION] || b.fields[SECTION]));

const card = () => ({ backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: 12, padding: 18 });

function Stat({ icon, tint, label, value, note }: { icon: IconName; tint: string; label: string; value: string; note?: string }) {
  return <View style={[card(), { flexGrow: 1, flexBasis: 220, flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14, paddingHorizontal: 16 }]}>
    <View style={{ width: 40, height: 40, borderRadius: 10, backgroundColor: colors.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}><Icon name={icon} size={19} color={tint} /></View>
    <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
      <Text style={{ color: colors.muted, fontSize: 12, fontWeight: '600' }}>{label}</Text>
      <Text numberOfLines={1} style={{ color: colors.ink, fontSize: 22, fontWeight: '800', letterSpacing: -0.4 }}>{value}</Text>
      {note ? <Text numberOfLines={1} style={{ color: colors.faint, fontSize: 12 }}>{note}</Text> : null}
    </View>
  </View>;
}

function CardHead({ title, note }: { title: string; note: string }) {
  return <View style={{ gap: 2 }}>
    <Text style={{ color: colors.ink, fontSize: 16, fontWeight: '700' }}>{title}</Text>
    <Text style={{ color: colors.muted, fontSize: 12.5 }}>{note}</Text>
  </View>;
}

/** Findings per RISQ section, one bar each. */
function SectionBars({ data, selected, onSelect }: { data: [string, number][]; selected?: string; onSelect: (v: string) => void }) {
  const max = Math.max(1, ...data.map(x => x[1]));
  const sum = data.reduce((s, x) => s + x[1], 0);
  return <View style={[card(), { flexBasis: '100%', gap: 14 }]}>
    <CardHead title="Findings by RISQ section" note="RightShip Inspection Ship Questionnaire 3.2 · tap a bar to filter" />
    <View style={{ gap: 4 }}>
      {data.map(([v, n]) => {
        const on = selected === v;
        return <Pressable key={v} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`${v}, ${n} findings`} onPress={() => onSelect(v)} style={({ hovered }: any) => ({ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 7, paddingHorizontal: 6, borderRadius: 8, backgroundColor: on ? colors.infoBg : hovered ? colors.surfaceAlt : 'transparent', opacity: selected && !on ? 0.5 : 1 })}>
          <View style={{ width: 330, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Text numberOfLines={1} style={{ flex: 1, color: colors.ink, fontSize: 13, fontWeight: on ? '700' : '500' }}>{secName(v)}</Text>
          </View>
          <View style={{ flex: 1, height: 14, borderRadius: 4, backgroundColor: colors.surfaceAlt, overflow: 'hidden' }}>
            <View style={{ width: `${(n / max) * 100}%`, height: '100%', borderRadius: 4, backgroundColor: colors.teal }} />
          </View>
          <Text style={{ width: 30, textAlign: 'right', color: colors.ink, fontSize: 13, fontWeight: '700' }}>{n}</Text>
          <Text style={{ width: 36, textAlign: 'right', color: colors.muted, fontSize: 11.5 }}>{pct(n, sum)}%</Text>
        </Pressable>;
      })}
      {!data.length && <Text style={{ color: colors.muted }}>Nothing matches.</Text>}
    </View>
  </View>;
}

function Chip({ text, tint }: { text: string; tint?: string }) {
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, backgroundColor: colors.surfaceAlt }}>
    {tint ? <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: tint }} /> : null}
    <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 12, fontWeight: '500', maxWidth: 300 }}>{text}</Text>
  </View>;
}

/** Loads the RightShip data from the report folder (benchmark-reports/RightShip), then draws the dashboard. */
export function RightShipBenchmark() {
  const { data, error, loading, reload } = useBenchmarkData('RightShip', toRightShip);
  if (!data) return <BenchmarkState loading={loading} error={error} onRetry={reload} />;
  return <RightShipDashboard rightShipRows={data.rows} />;
}

function RightShipDashboard({ rightShipRows }: { rightShipRows: RightShipRow[] }) {
  const ordered = useMemo(() => orderRows(rightShipRows), [rightShipRows]);
  const filterOptions = (i: number) => optionsFor(rightShipRows, i);
  const [filters, setFilters] = useState<Record<number, string>>({});
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [openField, setOpenField] = useState<number | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [barW, setBarW] = useState(1200);
  const wide = barW >= 980, phone = barW < 520;

  // Rows matching the search and every filter except the one at index `skip` (charts ignore their own filter).
  const match = (skip: number) => {
    const q = query.toLowerCase();
    return ordered.filter(r =>
      Object.entries(filters).every(([i, v]) => Number(i) === skip || r.fields[Number(i)] === v) &&
      (!q || [...r.fields, r.finding, r.recommendation].join(' ').toLowerCase().includes(q)));
  };
  const rows = useMemo(() => match(-1), [filters, query, ordered]);
  const total = rows.length;
  const count = (list: typeof rows, i: number) => {
    const m = new Map<string, number>();
    list.forEach(r => { if (r.fields[i]) m.set(r.fields[i], (m.get(r.fields[i]) || 0) + 1); });
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  };
  const choose = (i: number, v: string) => {
    setFilters(old => { const next = { ...old }; if (next[i] === v) delete next[i]; else next[i] = v; return next; });
    setPage(0);
  };

  const inspectionKey = (r: typeof rows[number]) => `${r.fields[VESSEL]}|${r.fields[DATE]}`;
  const sections = count(match(SECTION), SECTION);
  const topSection = count(rows, SECTION)[0];
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const shown = rows.slice(page * PAGE, page * PAGE + PAGE);

  const pagerBtn = (label: string, disabled: boolean, onPress: () => void) =>
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={({ hovered }: any) => ({ height: 38, paddingHorizontal: 14, justifyContent: 'center', borderRadius: 8, borderWidth: 1, borderColor: colors.line, backgroundColor: hovered && !disabled ? colors.surfaceAlt : 'transparent' })}>
      <Text style={{ color: disabled ? colors.faint : colors.ink, fontSize: 13.5, fontWeight: '600' }}>{label}</Text>
    </Pressable>;
  const active = Object.keys(filters).length > 0 || query !== '';
  const resetBtn = <Pressable accessibilityRole="button" accessibilityElementsHidden={!active} importantForAccessibility={active ? 'auto' : 'no-hide-descendants'} disabled={!active} onPress={() => { setFilters({}); setQuery(''); setPage(0); setOpenField(null); }} style={{ width: wide ? 72 : 52, paddingVertical: 10, alignItems: 'center', opacity: active ? 1 : 0 }}>
    <Text style={{ color: colors.navy, fontSize: 14 }}>{wide ? 'Reset all' : 'Reset'}</Text>
  </Pressable>;
  const optionLabel = (i: number, o: string) => i === SECTION ? secName(o) : o;
  const filterLabel = (i: number, v: string) => i === SECTION ? secName(v) : i === QUESTION ? `RISQ ${v}` : v;

  return <View style={{ gap: 16 }}>
    {/* Search and filters */}
    <View onLayout={(e: any) => setBarW(e.nativeEvent.layout.width)} style={{ gap: 10, zIndex: 30 }}>
      {openField !== null && <Pressable accessible={false} onPress={() => setOpenField(null)} style={{ position: Platform.OS === 'web' ? 'fixed' : 'absolute', top: -2000, left: -2000, right: -2000, bottom: -2000, zIndex: 40, cursor: 'default' } as any} />}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, zIndex: 50 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexGrow: 1, flexBasis: wide ? 200 : 0, height: 40, paddingHorizontal: 12, borderWidth: 1, borderColor: colors.line, borderRadius: 8, backgroundColor: colors.surface }}>
          <Icon name="search" size={16} color={colors.muted} />
          <TextInput accessibilityLabel="Search findings" placeholder="Search findings, recommendation..." placeholderTextColor={colors.muted} value={query} onChangeText={(v: string) => { setQuery(v); setPage(0); }} style={{ flex: 1, height: '100%', color: colors.ink, fontSize: 14, outlineStyle: 'none' } as any} />
          {query !== '' && <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => { setQuery(''); setPage(0); }}><Icon name="close" size={16} color={colors.muted} /></Pressable>}
        </View>
        {wide ? null : resetBtn}
        {wide ? null : <View style={{ flexBasis: '100%', height: 0 }} />}
        {[...mainFilters, ...(filters[QUESTION] ? [QUESTION] : [])].map(i => {
          const v = filters[i], isOpen = openField === i, canOpen = i !== QUESTION;
          return <View key={i} style={wide ? { width: i === SECTION ? 240 : 200, zIndex: isOpen ? 60 : 1 } : { flexGrow: 1, flexBasis: phone ? '40%' : 0, minWidth: 0, zIndex: isOpen ? 60 : 1 }}>
            <View style={{ height: 40, flexDirection: 'row', alignItems: 'center', borderRadius: 8, borderWidth: 1, borderColor: v || isOpen ? colors.navy : colors.line, backgroundColor: v ? colors.infoBg : colors.surface }}>
              <Pressable accessibilityRole="button" disabled={!canOpen} accessibilityLabel={`${labels[i]} filter${v ? `: ${v}` : ''}`} accessibilityState={{ expanded: isOpen }} onPress={() => setOpenField(isOpen ? null : i)} style={{ flex: 1, height: '100%', flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 12, paddingRight: v ? 4 : 12 }}>
                <Text numberOfLines={1} style={{ flex: 1, color: v ? colors.navy : colors.ink, fontSize: 14, fontWeight: v ? '700' : '500' }}>{v ? filterLabel(i, v) : labels[i]}</Text>
                {v ? null : <View style={{ transform: [{ rotate: isOpen ? '-90deg' : '90deg' }] }}><Icon name="chevron" size={14} color={colors.muted} /></View>}
              </Pressable>
              {v ? <Pressable accessibilityRole="button" accessibilityLabel={`Clear ${labels[i]}`} onPress={() => { choose(i, v); setOpenField(null); }} style={{ height: '100%', paddingHorizontal: 10, justifyContent: 'center' }}><Icon name="close" size={13} color={colors.navy} /></Pressable> : null}
            </View>
            {isOpen && <View style={{ position: 'absolute', top: 46, left: 0, width: i === SECTION ? 340 : 260, zIndex: 60, borderWidth: 1, borderColor: colors.line, borderRadius: 10, backgroundColor: colors.surface, overflow: 'hidden', boxShadow: '0 12px 32px rgba(0,0,0,0.35)' } as any}>
              <Text style={{ color: colors.muted, fontSize: 12, fontWeight: '700', paddingHorizontal: 12, paddingTop: 10, paddingBottom: 4 }}>{labels[i]}</Text>
              <ScrollView style={{ maxHeight: 300 }} nestedScrollEnabled>
                {['All', ...filterOptions(i)].map(o => {
                  const sel = o === 'All' ? filters[i] === undefined : filters[i] === o;
                  return <Pressable key={o} accessibilityRole="button" accessibilityState={{ selected: sel }} onPress={() => { setFilters(old => { const next = { ...old }; if (o === 'All') delete next[i]; else next[i] = o; return next; }); setPage(0); setOpenField(null); }} style={({ hovered }: any) => ({ paddingVertical: 9, paddingHorizontal: 12, backgroundColor: sel ? colors.infoBg : hovered ? colors.surfaceAlt : 'transparent' })}>
                    <Text style={{ color: sel ? colors.navy : colors.ink, fontWeight: sel ? '700' : '400', fontSize: 14 }}>{o === 'All' ? o : optionLabel(i, o)}</Text>
                  </Pressable>;
                })}
              </ScrollView>
            </View>}
          </View>;
        })}
        {wide ? resetBtn : null}
      </View>
    </View>

    {/* Headline numbers */}
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'stretch', gap: 12 }}>
      <Stat icon="docs" tint={colors.navy} label="Findings" value={total.toLocaleString()} />
      <Stat icon="search" tint={colors.violet} label="Top RISQ section" value={topSection ? secName(topSection[0]) : '—'} note={topSection ? `${topSection[1]} findings · ${pct(topSection[1], total)}%` : undefined} />
    </View>

    {/* Distributions */}
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
      <SectionBars data={sections} selected={filters[SECTION]} onSelect={v => choose(SECTION, v)} />
    </View>

    {/* Findings list */}
    <View style={[card(), { padding: 0, overflow: 'hidden' }]}>
      <View style={{ gap: 2, paddingHorizontal: 20, paddingTop: 18, paddingBottom: 14, borderBottomWidth: 1, borderColor: colors.line }}>
        <Text style={{ color: colors.ink, fontSize: 16, fontWeight: '700' }}>Findings</Text>
        <Text style={{ color: colors.muted, fontSize: 12.5 }}>{total.toLocaleString()} matching · RISQ question no. : deficiency · tap a number to filter</Text>
      </View>
      {shown.map((r, i) => {
        const id = `${page}-${i}`;
        const isOpen = !!expanded[id];
        const sec = r.fields[SECTION], q = r.fields[QUESTION], risk = r.fields[RISK], status = r.fields[STATUS];
        return <View key={page * PAGE + i} style={{ flexDirection: 'row', gap: 16, paddingHorizontal: 20, paddingVertical: 16, borderBottomWidth: 1, borderColor: colors.line, backgroundColor: i % 2 ? colors.surfaceAlt : 'transparent' }}>
          <View style={{ flex: 1, gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
              <Text selectable style={{ flex: 1, color: colors.ink, fontSize: 14.5, lineHeight: 22 }}>
                {q ? <Text accessibilityRole="link" accessibilityLabel={`Filter by RISQ ${q}`} onPress={() => choose(QUESTION, q)} style={{ fontFamily: mono.bold, fontWeight: '700', color: colors.navy }}>{q} : </Text> : null}
                {r.finding || '—'}
              </Text>
              {risk !== 'Not rated' ? <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, borderWidth: 1, borderColor: riskColor(risk) }}>
                <Text style={{ color: riskColor(risk), fontSize: 11.5, fontWeight: '800' }}>{risk}</Text>
              </View> : null}
            </View>
            {r.recommendation ? <View style={{ gap: 4 }}>
              <Pressable accessibilityRole="button" onPress={() => setExpanded(e => ({ ...e, [id]: !isOpen }))} style={{ alignSelf: 'flex-start' }}>
                <Text style={{ color: colors.navy, fontSize: 13, fontWeight: '600' }}>{isOpen ? 'Hide recommendation' : 'Show recommendation'}</Text>
              </Pressable>
              {isOpen ? <Text selectable style={{ color: colors.muted, fontSize: 13.5, lineHeight: 20, paddingLeft: 10, borderLeftWidth: 2, borderColor: colors.line }}>{r.recommendation}</Text> : null}
            </View> : null}
          </View>
        </View>;
      })}
      {!total && <Text style={{ color: colors.muted, padding: 20 }}>No findings match the current search and filters.</Text>}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, paddingHorizontal: 20, paddingVertical: 14 }}>
        <Text style={{ color: colors.muted, fontSize: 13 }}>{total ? `Showing ${page * PAGE + 1}–${Math.min(total, (page + 1) * PAGE)} of ${total.toLocaleString()}` : 'Nothing to show'}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {pagerBtn('Previous', !page, () => setPage(p => p - 1))}
          <Text style={{ color: colors.muted, fontSize: 13, paddingHorizontal: 6 }}>{page + 1} / {pages}</Text>
          {pagerBtn('Next', page + 1 >= pages, () => setPage(p => p + 1))}
        </View>
      </View>
    </View>

    <Text style={{ color: colors.faint, fontSize: 12.5 }}>Source: pre-RightShip inspection reports and Vessel Deficiency Lists, coded to RISQ 3.2. Deficiency-list items without a stated RISQ question are grouped by the closest RISQ section; risk and status are only recorded on those lists.</Text>
  </View>;
}
