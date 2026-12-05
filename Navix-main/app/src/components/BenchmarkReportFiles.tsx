// The report files behind a benchmark, folded away under its charts. The files live in
// benchmark-reports/<category>; app/scripts/build_benchmarks.py turns them into the chart data.
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Icon } from '@/components/icons';
import { BenchmarkReportLibrary } from '@/components/BenchmarkReportLibrary';
import { colors } from '@/lib/theme';

export function BenchmarkReportFiles({ category }: { category: 'PSC' | 'SIRE' | 'RightShip' }) {
  const [open, setOpen] = useState(false);
  return <View style={{ backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: 12, overflow: 'hidden' }}>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(o => !o)}
      style={({ hovered }: any) => ({ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, paddingVertical: 16, backgroundColor: hovered ? colors.surfaceAlt : 'transparent' })}>
      <View style={{ width: 40, height: 40, borderRadius: 10, backgroundColor: colors.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}><Icon name="docs" size={19} color={colors.navy} /></View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: colors.ink, fontSize: 16, fontWeight: '700' }}>Report files</Text>
        <Text style={{ color: colors.muted, fontSize: 12.5 }}>The {category} reports these charts are built from, kept in benchmark-reports/{category}.</Text>
      </View>
      <View style={{ transform: [{ rotate: open ? '-90deg' : '90deg' }] }}><Icon name="chevron" size={16} color={colors.muted} /></View>
    </Pressable>
    {open ? <View style={{ borderTopWidth: 1, borderColor: colors.line, padding: 16 }}><BenchmarkReportLibrary category={category} /></View> : null}
  </View>;
}
