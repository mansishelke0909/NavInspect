// PSC benchmark dashboard: headline cards, risk and status donuts, category and vessel bars,
// and the deficiency list. Tap a slice, legend row, bar or category code to filter.
import React, { useMemo, useState } from 'react';
import { Text, View, TextInput, Pressable, ScrollView, Platform } from 'react-native';
import Svg, { Circle, Text as SvgText } from 'react-native-svg';
import { Icon, type IconName } from '@/components/icons';
import { colors, mono } from '@/lib/theme';
import { pscRows } from '@/lib/psc-summary';

// Field indexes in pscRows[].fields
const VESSEL = 0, CATEGORY = 1, RISK = 2, STATUS = 3, TYPE = 4, DATE = 5;
const labels = ['Vessel', 'PSC category', 'Risk rating', 'Status', 'Inspection type', 'Inspection date'];
const mainFilters = [VESSEL, CATEGORY, RISK, STATUS];
const moreFilters = [TYPE];
const PAGE = 20;
const SANS = 'system-ui, -apple-system, Segoe UI, sans-serif';

const RISK_ORDER = ['Detainable', 'High', 'Medium', 'Low'];
const STATUS_ORDER = ['Completed', 'In Progress', 'Not Started', 'Waiting Spares', 'Need Office Support', 'Dry Dock Job', 'Not specified'];
const OPEN = (status: string) => status !== 'Completed';

// Colours are read at render time so they follow the light / Bridge mode switch.
const riskColor = (v: string) => ({ Detainable: colors.crit, High: colors.orange, Medium: colors.brass, Low: colors.teal } as Record<string, string>)[v] ?? colors.faint;
const statusColor = (v: string) => ({ Completed: colors.good, 'In Progress': colors.navy, 'Not Started': colors.faint, 'Waiting Spares': colors.brass, 'Need Office Support': colors.violet, 'Dry Dock Job': colors.orange } as Record<string, string>)[v] ?? colors.line;
const catCode = (c: string) => c.split(' ')[0];
const catName = (c: string) => c.split(' ').slice(1).join(' ');
const byOrder = (order: string[]) => (a: [string, number], b: [string, number]) => {
  const ia = order.indexOf(a[0]), ib = order.indexOf(b[0]);
  return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
};
const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : 0);
const fmtDate = (d: string) => {
  const t = new Date(d);
  return isNaN(t.getTime()) ? d : t.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};
const filterOptions = (i: number) => {
  const a = [...new Set(pscRows.map(r => r.fields[i]))];
  if (i === RISK) return a.sort((x, y) => RISK_ORDER.indexOf(x) - RISK_ORDER.indexOf(y));
  if (i === STATUS) return a.sort((x, y) => STATUS_ORDER.indexOf(x) - STATUS_ORDER.indexOf(y));
  return a.sort();
};
// Most serious first, then by vessel and category.
const ordered = [...pscRows].sort((a, b) =>
  RISK_ORDER.indexOf(a.fields[RISK]) - RISK_ORDER.indexOf(b.fields[RISK]) ||
  a.fields[VESSEL].localeCompare(b.fields[VESSEL]) ||
  a.fields[CATEGORY].localeCompare(b.fields[CATEGORY]));

const card = () => ({ backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: 12, padding: 18 });

function Stat({ icon, tint, label, value, note }: { icon: IconName; tint: string; label: string; value: string; note: string }) {
  return <View style={[card(), { flexGrow: 1, flexBasis: 220, flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14, paddingHorizontal: 16 }]}>
    <View style={{ width: 40, height: 40, borderRadius: 10, backgroundColor: colors.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}><Icon name={icon} size={19} color={tint} /></View>
    <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
      <Text style={{ color: colors.muted, fontSize: 12, fontWeight: '600' }}>{label}</Text>
      <Text numberOfLines={1} style={{ color: colors.ink, fontSize: 22, fontWeight: '800', letterSpacing: -0.4 }}>{value}</Text>
      <Text numberOfLines={1} style={{ color: colors.faint, fontSize: 12 }}>{note}</Text>
    </View>
  </View>;
}

function Donut({ title, note, data, colorOf, selected, onSelect }: { title: string; note: string; data: [string, number][]; colorOf: (v: string) => string; selected?: string; onSelect: (v: string) => void }) {
  const sum = data.reduce((s, x) => s + x[1], 0);
  const S = 116, R = 46, W = 14, c = 2 * Math.PI * R;
  let offset = 0;
  // One press target over the ring; the slice is found from the angle of the press.
  const pick = (e: any) => {
    const x = (e.nativeEvent.locationX ?? e.nativeEvent.offsetX) - S / 2, y = (e.nativeEvent.locationY ?? e.nativeEvent.offsetY) - S / 2;
    const d = Math.hypot(x, y);
    if (!sum || d < R - W / 2 - 4 || d > R + W / 2 + 4) return;
    let a = Math.atan2(x, -y); if (a < 0) a += 2 * Math.PI;
    let acc = 0;
    for (const [v, n] of data) { acc += (n / sum) * 2 * Math.PI; if (a <= acc) { onSelect(v); return; } }
  };
  return <View style={[card(), { flexGrow: 1, flexBasis: 320, gap: 16 }]}>
    <View style={{ gap: 2 }}>
      <Text style={{ color: colors.ink, fontSize: 16, fontWeight: '700' }}>{title}</Text>
      <Text style={{ color: colors.muted, fontSize: 12.5 }}>{note}</Text>
    </View>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 16 }}>
      <Pressable accessible={false} onPress={pick} style={{ width: S, height: S, alignSelf: 'center' }}>
        <Svg width={S} height={S} viewBox={`0 0 ${S} ${S}`} pointerEvents="none">
          <Circle cx={S / 2} cy={S / 2} r={R} stroke={colors.surfaceAlt} strokeWidth={W} fill="none" />
          {data.map(([v, n]) => {
            const len = sum ? (n / sum) * c : 0, gap = data.length > 1 ? 2.5 : 0, start = offset; offset += len;
            return <Circle key={v} cx={S / 2} cy={S / 2} r={R} fill="none" stroke={colorOf(v)} strokeOpacity={selected && selected !== v ? 0.25 : 1} strokeWidth={selected === v ? W + 4 : W} strokeDasharray={[Math.max(0, len - gap), c - Math.max(0, len - gap)]} strokeDashoffset={-start} transform={`rotate(-90 ${S / 2} ${S / 2})`} />;
          })}
          <SvgText x={S / 2} y={S / 2 + 3} fill={colors.ink} fontSize={20} fontWeight="800" fontFamily={SANS} textAnchor="middle">{sum.toLocaleString()}</SvgText>
          <SvgText x={S / 2} y={S / 2 + 18} fill={colors.muted} fontSize={10} fontFamily={SANS} textAnchor="middle">deficiencies</SvgText>
        </Svg>
      </Pressable>
      <View style={{ flex: 1, minWidth: 160, gap: 2 }}>
        {data.map(([v, n]) => {
          const on = selected === v;
          return <Pressable key={v} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`${title}: ${v}, ${n}`} onPress={() => onSelect(v)} style={({ hovered }: any) => ({ gap: 5, paddingVertical: 6, paddingHorizontal: 6, borderRadius: 8, backgroundColor: on ? colors.infoBg : hovered ? colors.surfaceAlt : 'transparent', opacity: selected && !on ? 0.55 : 1 })}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
              <View style={{ width: 8, height: 8, borderRadius: 3, backgroundColor: colorOf(v) }} />
              <Text style={{ flex: 1, color: colors.ink, fontWeight: on ? '700' : '500', fontSize: 13 }}>{v}</Text>
              <Text style={{ color: colors.ink, fontSize: 13, fontWeight: '700' }}>{n}<Text style={{ color: colors.muted, fontSize: 11.5, fontWeight: '400' }}>  {pct(n, sum)}%</Text></Text>
            </View>
            <View style={{ height: 3, borderRadius: 2, backgroundColor: colors.surfaceAlt, marginLeft: 15 }}><View style={{ width: `${sum ? (n / sum) * 100 : 0}%`, height: 3, borderRadius: 2, backgroundColor: colorOf(v) }} /></View>
          </Pressable>;
        })}
      </View>
    </View>
  </View>;
}

/** Horizontal bars, one per value; each bar is split by risk rating. */
function RiskBars({ title, note, data, split, selected, onSelect, code, limit }: { title: string; note: string; data: [string, number][]; split: (v: string) => Record<string, number>; selected?: string; onSelect: (v: string) => void; code?: boolean; limit?: number }) {
  const [all, setAll] = useState(false);
  const max = Math.max(1, ...data.map(x => x[1]));
  // Long lists show the top `limit` rows (plus the selected one) until expanded.
  const cut = !!limit && !all && data.length > limit;
  const visible = cut ? data.filter(([v], i) => i < limit! || v === selected) : data;
  return <View style={[card(), { flexGrow: 1, flexBasis: 420, gap: 14 }]}>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-end', gap: 8 }}>
      <View style={{ gap: 2 }}>
        <Text style={{ color: colors.ink, fontSize: 16, fontWeight: '700' }}>{title}</Text>
        <Text style={{ color: colors.muted, fontSize: 12.5 }}>{note}</Text>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        {RISK_ORDER.map(r => <View key={r} style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <View style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: riskColor(r) }} />
          <Text style={{ color: colors.muted, fontSize: 11.5 }}>{r}</Text>
        </View>)}
      </View>
    </View>
    <View style={{ gap: 4 }}>
      {visible.map(([v, n]) => {
        const on = selected === v, parts = split(v);
        return <Pressable key={v} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`${v}, ${n} deficiencies`} onPress={() => onSelect(v)} style={({ hovered }: any) => ({ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 5, paddingHorizontal: 6, borderRadius: 8, backgroundColor: on ? colors.infoBg : hovered ? colors.surfaceAlt : 'transparent', opacity: selected && !on ? 0.5 : 1 })}>
          <View style={{ width: code ? 200 : 150, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {code ? <Text style={{ fontFamily: mono.regular, fontSize: 12, color: colors.navy, width: 20 }}>{catCode(v)}</Text> : null}
            <Text numberOfLines={1} style={{ flex: 1, color: colors.ink, fontSize: 13, fontWeight: on ? '700' : '500' }}>{code ? catName(v) : v}</Text>
          </View>
          <View style={{ flex: 1, height: 14, borderRadius: 4, backgroundColor: colors.surfaceAlt, overflow: 'hidden', flexDirection: 'row' }}>
            {RISK_ORDER.map(r => parts[r] ? <View key={r} style={{ width: `${(parts[r] / max) * 100}%`, height: '100%', backgroundColor: riskColor(r) }} /> : null)}
          </View>
          <Text style={{ width: 30, textAlign: 'right', color: colors.ink, fontSize: 13, fontWeight: '700' }}>{n}</Text>
        </Pressable>;
      })}
      {!data.length && <Text style={{ color: colors.muted }}>Nothing matches.</Text>}
    </View>
    {limit && data.length > limit ? <Pressable accessibilityRole="button" onPress={() => setAll(a => !a)} style={{ alignSelf: 'flex-start', paddingHorizontal: 6 }}>
      <Text style={{ color: colors.navy, fontSize: 13, fontWeight: '600' }}>{all ? 'Show top ' + limit : `Show all ${data.length}`}</Text>
    </Pressable> : null}
  </View>;
}

function Chip({ text, tint }: { text: string; tint?: string }) {
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, backgroundColor: colors.surfaceAlt }}>
    {tint ? <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: tint }} /> : null}
    <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 12, fontWeight: '500', maxWidth: 260 }}>{text}</Text>
  </View>;
}

export function PscBenchmark() {
  const [filters, setFilters] = useState<Record<number, string>>({});
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [openField, setOpenField] = useState<number | null>(null);
  const [showMore, setShowMore] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [barW, setBarW] = useState(1200);
  const wide = barW >= 980, phone = barW < 520;

  // Rows matching the search and every filter except the one at index `skip` (charts ignore their own filter).
  const match = (skip: number) => {
    const q = query.toLowerCase();
    return ordered.filter(r =>
      Object.entries(filters).every(([i, v]) => Number(i) === skip || r.fields[Number(i)] === v) &&
      (!q || [...r.fields, r.deficiency, r.action].join(' ').toLowerCase().includes(q)));
  };
  const rows = useMemo(() => match(-1), [filters, query]);
  const total = rows.length;
  const count = (list: typeof rows, i: number) => {
    const m = new Map<string, number>();
    list.forEach(r => m.set(r.fields[i], (m.get(r.fields[i]) || 0) + 1));
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  };
  const chartData = (i: number) => count(match(i), i);
  const riskSplit = (i: number) => {
    const base = match(i);
    return (v: string) => {
      const out: Record<string, number> = {};
      base.forEach(r => { if (r.fields[i] === v) out[r.fields[RISK]] = (out[r.fields[RISK]] || 0) + 1; });
      return out;
    };
  };
  const choose = (i: number, v: string) => {
    setFilters(old => { const next = { ...old }; if (next[i] === v) delete next[i]; else next[i] = v; return next; });
    setPage(0);
  };

  const risks = chartData(RISK).sort(byOrder(RISK_ORDER));
  const statuses = chartData(STATUS).sort(byOrder(STATUS_ORDER));
  const categories = chartData(CATEGORY);
  const vessels = chartData(VESSEL);
  const vesselCount = count(rows, VESSEL).length;
  const inspections = new Set(rows.map(r => `${r.fields[VESSEL]}|${r.fields[DATE]}`)).size;
  const detainable = rows.filter(r => r.fields[RISK] === 'Detainable').length;
  const open = rows.filter(r => OPEN(r.fields[STATUS])).length;
  const topCat = count(rows, CATEGORY)[0];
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
  const optionLabel = (i: number, o: string) => i === CATEGORY ? `${catCode(o)} · ${catName(o)}` : o;

  return <View style={{ gap: 16 }}>
    {/* Search and filters */}
    <View onLayout={(e: any) => setBarW(e.nativeEvent.layout.width)} style={{ gap: 10, zIndex: 30 }}>
      {openField !== null && <Pressable accessible={false} onPress={() => setOpenField(null)} style={{ position: Platform.OS === 'web' ? 'fixed' : 'absolute', top: -2000, left: -2000, right: -2000, bottom: -2000, zIndex: 40, cursor: 'default' } as any} />}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, zIndex: 50 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexGrow: 1, flexBasis: wide ? 200 : 0, height: 40, paddingHorizontal: 12, borderWidth: 1, borderColor: colors.line, borderRadius: 8, backgroundColor: colors.surface }}>
          <Icon name="search" size={16} color={colors.muted} />
          <TextInput accessibilityLabel="Search deficiencies" placeholder="Search deficiencies, vessel, action..." placeholderTextColor={colors.muted} value={query} onChangeText={(v: string) => { setQuery(v); setPage(0); }} style={{ flex: 1, height: '100%', color: colors.ink, fontSize: 14, outlineStyle: 'none' } as any} />
          {query !== '' && <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => { setQuery(''); setPage(0); }}><Icon name="close" size={16} color={colors.muted} /></Pressable>}
        </View>
        {wide ? null : resetBtn}
        {wide ? null : <View style={{ flexBasis: '100%', height: 0 }} />}
        {(showMore ? [...mainFilters, ...moreFilters] : mainFilters).map(i => {
          const v = filters[i], isOpen = openField === i;
          return <View key={i} style={wide ? { width: i === CATEGORY ? 190 : 156, zIndex: isOpen ? 60 : 1 } : { flexGrow: 1, flexBasis: phone ? '40%' : 0, minWidth: 0, zIndex: isOpen ? 60 : 1 }}>
            <View style={{ height: 40, flexDirection: 'row', alignItems: 'center', borderRadius: 8, borderWidth: 1, borderColor: v || isOpen ? colors.navy : colors.line, backgroundColor: v ? colors.infoBg : colors.surface }}>
              <Pressable accessibilityRole="button" accessibilityLabel={`${labels[i]} filter${v ? `: ${v}` : ''}`} accessibilityState={{ expanded: isOpen }} onPress={() => setOpenField(isOpen ? null : i)} style={{ flex: 1, height: '100%', flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 12, paddingRight: v ? 4 : 12 }}>
                <Text numberOfLines={1} style={{ flex: 1, color: v ? colors.navy : colors.ink, fontSize: 14, fontWeight: v ? '700' : '500' }}>{v ? (i === CATEGORY ? catName(v) : v) : labels[i]}</Text>
                {v ? null : <View style={{ transform: [{ rotate: isOpen ? '-90deg' : '90deg' }] }}><Icon name="chevron" size={14} color={colors.muted} /></View>}
              </Pressable>
              {v ? <Pressable accessibilityRole="button" accessibilityLabel={`Clear ${labels[i]}`} onPress={() => { choose(i, v); setOpenField(null); }} style={{ height: '100%', paddingHorizontal: 10, justifyContent: 'center' }}><Icon name="close" size={13} color={colors.navy} /></Pressable> : null}
            </View>
            {isOpen && <View style={{ position: 'absolute', top: 46, left: 0, width: i === CATEGORY ? 320 : wide ? 260 : 240, zIndex: 60, borderWidth: 1, borderColor: colors.line, borderRadius: 10, backgroundColor: colors.surface, overflow: 'hidden', boxShadow: '0 12px 32px rgba(0,0,0,0.35)' } as any}>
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
        {(() => {
          const n = moreFilters.filter(i => filters[i] !== undefined).length;
          return <Pressable accessibilityRole="button" accessibilityState={{ expanded: showMore }} onPress={() => { setShowMore(s => !s); if (showMore && openField !== null && moreFilters.includes(openField)) setOpenField(null); }} accessibilityLabel={showMore ? 'Fewer filters' : 'More filters'} style={{ height: 40, width: wide ? 140 : 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 12, borderRadius: 8, borderWidth: 1, borderColor: showMore || n ? colors.navy : colors.line, backgroundColor: colors.surface }}>
            <Icon name="services" size={16} color={colors.ink} />
            {wide ? <Text style={{ color: colors.ink, fontSize: 14, fontWeight: '500' }}>{showMore ? 'Fewer filters' : 'More filters'}{n ? ` (${n})` : ''}</Text> : n ? <View style={{ position: 'absolute', top: 4, right: 4, minWidth: 16, height: 16, borderRadius: 8, backgroundColor: colors.navy, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: colors.surface, fontSize: 10, fontWeight: '800' }}>{n}</Text></View> : null}
          </Pressable>;
        })()}
        {wide ? resetBtn : null}
      </View>
    </View>

    {/* Headline numbers */}
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
      <Stat icon="docs" tint={colors.navy} label="Deficiencies" value={total.toLocaleString()} note={`${vesselCount} vessel${vesselCount === 1 ? '' : 's'} · ${inspections} inspection${inspections === 1 ? '' : 's'}`} />
      <Stat icon="vetting" tint={colors.crit} label="Detainable" value={String(detainable)} note={`${pct(detainable, total)}% of deficiencies`} />
      <Stat icon="jobs" tint={colors.brass} label="Still open" value={String(open)} note={`${pct(open, total)}% not yet completed`} />
      <Stat icon="search" tint={colors.violet} label="Top PSC category" value={topCat ? catName(topCat[0]) : '—'} note={topCat ? `${topCat[1]} deficiencies · ${pct(topCat[1], total)}%` : '—'} />
    </View>

    {/* Distributions */}
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
      <Donut title="Risk rating" note="How serious each deficiency was rated" data={risks} colorOf={riskColor} selected={filters[RISK]} onSelect={v => choose(RISK, v)} />
      <Donut title="Close-out status" note="Where each deficiency stands" data={statuses} colorOf={statusColor} selected={filters[STATUS]} onSelect={v => choose(STATUS, v)} />
    </View>

    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
      <RiskBars title="Deficiencies by PSC category" note="Paris MoU deficiency codes · tap a bar to filter" data={categories} split={riskSplit(CATEGORY)} selected={filters[CATEGORY]} onSelect={v => choose(CATEGORY, v)} code />
      <RiskBars title="Deficiencies by vessel" note="Most deficiencies first · tap a vessel to filter" data={vessels} split={riskSplit(VESSEL)} selected={filters[VESSEL]} onSelect={v => choose(VESSEL, v)} limit={12} />
    </View>

    {/* Deficiency list */}
    <View style={[card(), { padding: 0, overflow: 'hidden' }]}>
      <View style={{ gap: 2, paddingHorizontal: 20, paddingTop: 18, paddingBottom: 14, borderBottomWidth: 1, borderColor: colors.line }}>
        <Text style={{ color: colors.ink, fontSize: 16, fontWeight: '700' }}>Deficiencies</Text>
        <Text style={{ color: colors.muted, fontSize: 12.5 }}>{total.toLocaleString()} matching · most serious first · tap a code to filter</Text>
      </View>
      {shown.map((r, i) => {
        const id = `${page}-${i}`;
        const isOpen = !!expanded[id];
        const risk = r.fields[RISK], cat = r.fields[CATEGORY];
        return <View key={page * PAGE + i} style={{ flexDirection: 'row', gap: 16, paddingHorizontal: 20, paddingVertical: 16, borderBottomWidth: 1, borderColor: colors.line, backgroundColor: i % 2 ? colors.surfaceAlt : 'transparent' }}>
          <Pressable accessibilityRole="button" accessibilityLabel={`Filter by ${cat}`} onPress={() => choose(CATEGORY, cat)} style={({ hovered }: any) => ({ alignSelf: 'flex-start', minWidth: 44, alignItems: 'center', paddingHorizontal: 8, paddingVertical: 5, borderRadius: 7, borderWidth: 1, borderColor: filters[CATEGORY] === cat ? colors.navy : colors.line, backgroundColor: hovered ? colors.infoBg : colors.surface })}>
            <Text style={{ fontFamily: mono.regular, fontSize: 12.5, color: colors.navy }}>{catCode(cat)}</Text>
          </Pressable>
          <View style={{ flex: 1, gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
              <Text selectable style={{ flex: 1, color: colors.ink, fontSize: 14.5, lineHeight: 22 }}>{r.deficiency || '—'}</Text>
              <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, borderWidth: 1, borderColor: riskColor(risk) }}>
                <Text style={{ color: riskColor(risk), fontSize: 11.5, fontWeight: '800' }}>{risk}</Text>
              </View>
            </View>
            {r.action ? <View style={{ gap: 4 }}>
              <Pressable accessibilityRole="button" onPress={() => setExpanded(e => ({ ...e, [id]: !isOpen }))} style={{ alignSelf: 'flex-start' }}>
                <Text style={{ color: colors.navy, fontSize: 13, fontWeight: '600' }}>{isOpen ? 'Hide action taken' : 'Show action taken'}</Text>
              </Pressable>
              {isOpen ? <Text selectable style={{ color: colors.muted, fontSize: 13.5, lineHeight: 20, paddingLeft: 10, borderLeftWidth: 2, borderColor: colors.line }}>{r.action}</Text> : null}
            </View> : null}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              <Chip text={r.fields[VESSEL]} />
              <Chip text={r.fields[STATUS]} tint={statusColor(r.fields[STATUS])} />
              <Chip text={catName(cat)} />
              <Chip text={`${r.fields[TYPE]} · ${fmtDate(r.fields[DATE])}`} />
            </View>
          </View>
        </View>;
      })}
      {!total && <Text style={{ color: colors.muted, padding: 20 }}>No deficiencies match the current search and filters.</Text>}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, paddingHorizontal: 20, paddingVertical: 14 }}>
        <Text style={{ color: colors.muted, fontSize: 13 }}>{total ? `Showing ${page * PAGE + 1}–${Math.min(total, (page + 1) * PAGE)} of ${total.toLocaleString()}` : 'Nothing to show'}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {pagerBtn('Previous', !page, () => setPage(p => p - 1))}
          <Text style={{ color: colors.muted, fontSize: 13, paddingHorizontal: 6 }}>{page + 1} / {pages}</Text>
          {pagerBtn('Next', page + 1 >= pages, () => setPage(p => p + 1))}
        </View>
      </View>
    </View>

    <Text style={{ color: colors.faint, fontSize: 12.5 }}>Source: Navium pre-PSC, condition and audit deficiency lists, coded to PSC deficiency categories. Counts are deficiencies raised, not PSC detention rates.</Text>
  </View>;
}
