import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';

import { moodById } from '@/config/mood.config';
import { useTheme } from '@/theme/ThemeProvider';
import { MIN_TOUCH_TARGET } from '@/theme/tokens';

import { AppText } from './AppText';
import { Button } from './Button';

/** Segmented control (e.g. Week / Month / Year / All time). */
export function Segmented<T extends string>({ options, value, onChange }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  const { colors, radii, spacing } = useTheme();
  return (
    <View accessibilityRole="tablist" style={{ flexDirection: 'row', backgroundColor: colors.surfaceAlt, borderRadius: radii.pill, padding: spacing.xxs }}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(o.value)}
            style={{
              flex: 1,
              minHeight: 40,
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: radii.pill,
              backgroundColor: active ? colors.surface : 'transparent',
            }}
          >
            <AppText variant="label" color={active ? colors.text : colors.textMuted}>
              {o.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  const { colors, radii, spacing } = useTheme();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={label}
      onPress={onPress}
      style={{
        minHeight: 40,
        paddingHorizontal: spacing.md,
        justifyContent: 'center',
        borderRadius: radii.pill,
        borderWidth: 1,
        borderColor: selected ? colors.primary : colors.border,
        backgroundColor: selected ? colors.sageSoft : colors.surface,
      }}
    >
      <AppText variant="label" color={selected ? colors.primary : colors.text}>
        {label}
      </AppText>
    </Pressable>
  );
}

/** Mood face in a pastel circle. Unknown ids (retired/removed) render a neutral marker. */
export function MoodFace({ moodId, size = 44 }: { moodId: string | null; size?: number }) {
  const { colors } = useTheme();
  const mood = moodId ? moodById(moodId) : undefined;
  return (
    <View
      accessibilityLabel={mood ? mood.label : 'No check-in'}
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: mood ? colors.pastel[mood.pastel] : colors.surfaceAlt,
        borderWidth: mood ? 0 : 1,
        borderColor: colors.border,
        borderStyle: 'dashed',
      }}
    >
      {mood ? <AppText style={{ fontSize: size * 0.55, lineHeight: size * 0.7 }}>{mood.face}</AppText> : null}
    </View>
  );
}

/** 1–5 scale used for mood intensity (tap the same value again to clear it). */
export function Scale({ value, onChange, label }: { value: number | undefined; onChange: (v: number | undefined) => void; label: string }) {
  const { colors, radii, spacing } = useTheme();
  return (
    <View accessibilityRole="adjustable" accessibilityLabel={label} accessibilityValue={{ now: value ?? 0, min: 0, max: 5 }} style={{ flexDirection: 'row', gap: spacing.sm }}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Pressable
          key={n}
          accessibilityRole="button"
          accessibilityLabel={`${label} ${n}`}
          onPress={() => onChange(value === n ? undefined : n)}
          style={{
            flex: 1,
            height: MIN_TOUCH_TARGET,
            borderRadius: radii.md,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: value !== undefined && n <= value ? colors.primary : colors.surfaceAlt,
          }}
        >
          <AppText variant="label" color={value !== undefined && n <= value ? colors.onPrimary : colors.textMuted}>
            {n}
          </AppText>
        </Pressable>
      ))}
    </View>
  );
}

/** Simple bar chart (no chart library). Null values render as an empty slot — never interpolated. */
export function Bars({ data, max, height = 120 }: { data: { key: string; label: string; value: number | null; moodId?: string | null }[]; max: number; height?: number }) {
  const { colors, radii, spacing } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: data.length > 14 ? 2 : spacing.sm, height: height + 22 }}>
      {data.map((d) => {
        const mood = d.moodId ? moodById(d.moodId) : undefined;
        return (
          <View key={d.key} style={{ flex: 1, alignItems: 'center', gap: spacing.xxs }}>
            <View
              accessibilityLabel={`${d.label}: ${d.value === null ? 'no data' : d.value.toFixed(1)}`}
              style={{
                width: '100%',
                maxWidth: 28,
                height: d.value === null ? 4 : Math.max(6, (d.value / max) * height),
                borderRadius: radii.sm,
                backgroundColor: d.value === null ? colors.border : mood ? colors.pastel[mood.pastel] : colors.sage,
                borderWidth: d.value === null ? 0 : 1,
                borderColor: colors.sage,
              }}
            />
            {data.length <= 14 ? (
              <AppText variant="caption" muted numberOfLines={1}>
                {d.label}
              </AppText>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
      <AppText variant="subtitle" accessibilityRole="header">
        {children}
      </AppText>
      {action}
    </View>
  );
}

export function LoadingView({ label = 'Loading…' }: { label?: string }) {
  const { spacing } = useTheme();
  return (
    <View style={{ padding: spacing.xl, alignItems: 'center', gap: spacing.sm }}>
      <ActivityIndicator accessibilityLabel={label} />
      <AppText muted>{label}</AppText>
    </View>
  );
}

export function ErrorView({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { colors, spacing } = useTheme();
  return (
    <View style={{ padding: spacing.lg, gap: spacing.sm }} accessibilityRole="alert">
      <AppText color={colors.danger}>{message}</AppText>
      {onRetry ? <Button label="Try again" variant="secondary" onPress={onRetry} /> : null}
    </View>
  );
}

/** Soft tinted card used across the playful screens. */
export function TintCard({ tint, children, onPress, accessibilityLabel }: { tint?: string; children: ReactNode; onPress?: () => void; accessibilityLabel?: string }) {
  const { colors, radii, spacing } = useTheme();
  const style = { backgroundColor: tint ?? colors.surface, borderRadius: radii.lg, padding: spacing.lg, gap: spacing.sm, borderWidth: tint ? 0 : 1, borderColor: colors.border };
  return onPress ? (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} onPress={onPress} style={({ pressed }) => [style, { opacity: pressed ? 0.85 : 1 }]}>
      {children}
    </Pressable>
  ) : (
    <View style={style}>{children}</View>
  );
}
