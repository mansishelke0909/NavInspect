// What a benchmark page shows while its data loads from the report folder, or when it cannot.
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { Icon } from '@/components/icons';
import { colors } from '@/lib/theme';

export function BenchmarkState({ loading, error, onRetry }: { loading: boolean; error: string | null; onRetry: () => void }) {
  return <View style={{ backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: 12, padding: 28, alignItems: 'center', gap: 12 }}>
    {loading ? <>
      <ActivityIndicator color={colors.navy} />
      <Text style={{ color: colors.ink, fontSize: 15, fontWeight: '700' }}>Reading the report files…</Text>
      <Text style={{ color: colors.muted, fontSize: 13, textAlign: 'center' }}>After reports are added or changed the first load can take up to a minute; after that the page opens straight away.</Text>
    </> : <>
      <View style={{ width: 44, height: 44, borderRadius: 12, backgroundColor: colors.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}><Icon name="docs" size={20} color={colors.crit} /></View>
      <Text style={{ color: colors.ink, fontSize: 15, fontWeight: '700' }}>Benchmark data could not be loaded</Text>
      <Text selectable style={{ color: colors.muted, fontSize: 13, textAlign: 'center', maxWidth: 560 }}>{error}</Text>
      <Pressable accessibilityRole="button" onPress={onRetry} style={({ hovered }: any) => ({ marginTop: 4, height: 38, paddingHorizontal: 18, justifyContent: 'center', borderRadius: 8, borderWidth: 1, borderColor: colors.navy, backgroundColor: hovered ? colors.infoBg : 'transparent' })}>
        <Text style={{ color: colors.navy, fontSize: 14, fontWeight: '700' }}>Try again</Text>
      </Pressable>
    </>}
  </View>;
}
