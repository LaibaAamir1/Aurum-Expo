import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { AppText, Bars, Button, EmptyState, ErrorView, LoadingView, MoodFace, Screen, SectionTitle, Segmented, TintCard } from '@/components';
import { moodById } from '@/config/mood.config';
import { deviceOffsetMin, loadMoodRecords, toPoint } from '@/features/mood/data';
import {
  averageValence,
  bestAndHardest,
  distribution,
  localDayKey,
  periodView,
  stability,
  stressShare,
  trend,
  type Period,
} from '@/features/mood/insights';
import { useSessionQuery } from '@/hooks/useSessionQuery';
import { useTheme } from '@/theme/ThemeProvider';

const PERIOD_DAYS: Record<Period, number | null> = { week: 7, month: 30, year: 365, all: null };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAY = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

export default function MoodTab() {
  const [tab, setTab] = useState<'history' | 'insights'>('insights');
  const { spacing } = useTheme();
  return (
    <Screen edges={['top', 'left', 'right']}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <AppText variant="title" accessibilityRole="header">
          Mood
        </AppText>
        <Button label="+ Check in" onPress={() => router.push('/check-in')} />
      </View>
      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { value: 'insights', label: 'Insights' },
          { value: 'history', label: 'History' },
        ]}
      />
      <View style={{ gap: spacing.lg }}>{tab === 'insights' ? <Insights /> : <History />}</View>
    </Screen>
  );
}

function Insights() {
  const [period, setPeriod] = useState<Period>('week');
  const { colors, spacing } = useTheme();
  const q = useSessionQuery(
    async (repos) => {
      const now = Date.now();
      const days = PERIOD_DAYS[period];
      const from = days === null ? 0 : now - 2 * days * 86_400_000; // current + previous period
      const { records, unreadable } = await loadMoodRecords(repos, from, now + 6 * 60_000);
      const all = records.map(toPoint);
      const offset = deviceOffsetMin(now);
      const view = periodView(all, period, now, offset);
      const previous = days === null ? [] : all.filter((p) => p.recordedAt < view.fromMs);
      return { view, previous, unreadable };
    },
    ['mood_entry'],
    [period],
  );

  const filters = (
    <Segmented
      value={period}
      onChange={setPeriod}
      options={[
        { value: 'week', label: 'Week' },
        { value: 'month', label: 'Month' },
        { value: 'year', label: 'Year' },
        { value: 'all', label: 'All time' },
      ]}
    />
  );
  if (q.loading && !q.data) return <>{filters}<LoadingView /></>;
  if (q.error && !q.data) return <>{filters}<ErrorView message="Insights couldn't be loaded." /></>;
  const { view, previous, unreadable } = q.data!;
  const points = view.points;

  if (points.length === 0) {
    return (
      <>
        {filters}
        <EmptyState title="No check-ins in this period yet" message="Insights appear once you have check-ins. Nothing is estimated." />
      </>
    );
  }

  const avg = averageValence(points);
  const delta = trend(points, previous);
  const stab = stability(points);
  const stress = stressShare(points);
  const extremes = bestAndHardest(view.buckets);
  const dist = distribution(points);
  const label = (key: string) =>
    view.unit === 'month' ? MONTHS[Number(key.slice(5, 7)) - 1] ?? key : view.buckets.length <= 7 ? WEEKDAY[new Date(`${key}T00:00:00Z`).getUTCDay()] ?? '' : key.slice(8);
  const fullLabel = (key: string) => (view.unit === 'month' ? `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}` : new Date(`${key}T12:00:00Z`).toDateString());

  return (
    <>
      {filters}
      <TintCard tint={colors.pastel.mint}>
        <AppText variant="label">Average mood</AppText>
        <AppText variant="title">{avg?.toFixed(1)} / 5</AppText>
        <AppText variant="caption" muted>
          {points.length} check-in{points.length === 1 ? '' : 's'}
          {delta !== null ? ` · ${delta >= 0 ? '+' : ''}${delta.toFixed(1)} vs the previous ${view.period}` : ''}
        </AppText>
      </TintCard>

      <TintCard>
        <SectionTitle>{view.unit === 'day' ? 'Day by day' : 'Month by month'}</SectionTitle>
        <Bars max={5} data={view.buckets.map((b) => ({ key: b.key, label: label(b.key), value: b.average, moodId: b.dominantMoodId }))} />
        <AppText variant="caption" muted>
          Bar height = average mood (1–5). Grey = no check-ins.
        </AppText>
      </TintCard>

      <TintCard>
        <SectionTitle>Mood distribution</SectionTitle>
        {dist.map((d) => (
          <View key={d.moodId} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
            <MoodFace moodId={d.moodId} size={32} />
            <AppText style={{ flex: 1 }}>{moodById(d.moodId)?.label ?? d.moodId}</AppText>
            <AppText variant="label">{d.count}</AppText>
          </View>
        ))}
      </TintCard>

      <View style={{ flexDirection: 'row', gap: spacing.md }}>
        <View style={{ flex: 1 }}>
          <TintCard tint={colors.pastel.sky}>
            <AppText variant="label">Stability</AppText>
            <AppText variant="subtitle" style={{ textTransform: 'capitalize' }}>
              {stab ? stab.label : '—'}
            </AppText>
            <AppText variant="caption" muted>
              {stab ? `spread ${stab.stdDev.toFixed(2)}` : 'needs 3 check-ins'}
            </AppText>
          </TintCard>
        </View>
        <View style={{ flex: 1 }}>
          <TintCard tint={colors.pastel.lavender}>
            <AppText variant="label">Stress</AppText>
            <AppText variant="subtitle">{stress ? `${Math.round(stress.share * 100)}%` : '—'}</AppText>
            <AppText variant="caption" muted>
              {stress ? `${stress.tagged} of ${stress.total} tagged “Stressed”` : ''}
            </AppText>
          </TintCard>
        </View>
      </View>

      <TintCard tint={colors.pastel.peach}>
        <AppText variant="label">Best and hardest {view.unit === 'day' ? 'days' : 'months'}</AppText>
        {extremes ? (
          <>
            <AppText>
              Best: {fullLabel(extremes.best.key)} ({extremes.best.average?.toFixed(1)})
            </AppText>
            <AppText>
              Hardest: {fullLabel(extremes.hardest.key)} ({extremes.hardest.average?.toFixed(1)})
            </AppText>
          </>
        ) : (
          <AppText variant="caption" muted>
            Needs check-ins on at least two {view.unit === 'day' ? 'days' : 'months'} with different moods.
          </AppText>
        )}
      </TintCard>
      {unreadable > 0 ? <AppText variant="caption" muted>{unreadable} entr{unreadable === 1 ? 'y' : 'ies'} couldn&apos;t be read and are not included.</AppText> : null}
    </>
  );
}

function History() {
  const { spacing } = useTheme();
  const q = useSessionQuery(async (repos) => loadMoodRecords(repos, 0, Date.now() + 6 * 60_000), ['mood_entry']);
  if (q.loading && !q.data) return <LoadingView />;
  if (q.error && !q.data) return <ErrorView message="History couldn't be loaded." />;
  const { records, unreadable } = q.data!;
  if (records.length === 0) return <EmptyState title="No check-ins yet" message="Your mood history will appear here." />;
  const groups = new Map<string, typeof records>();
  for (const r of records) {
    const k = localDayKey(r.recordedAt, r.recordedTzOffsetMin);
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  return (
    <>
      {[...groups.entries()].map(([day, list]) => (
        <View key={day} style={{ gap: spacing.sm }}>
          <AppText variant="label" muted>
            {new Date(`${day}T12:00:00Z`).toDateString()}
          </AppText>
          {list.map((r) => (
            <TintCard key={r.id} onPress={() => router.push({ pathname: '/mood-entry/[id]', params: { id: r.id } })} accessibilityLabel="Edit check-in">
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
                <MoodFace moodId={r.payload.moodId} size={40} />
                <View style={{ flex: 1 }}>
                  <AppText variant="label">
                    {moodById(r.payload.moodId)?.label ?? 'Mood'}
                    {r.source === 'camera' ? ' · 📷' : ''}
                  </AppText>
                  <AppText variant="caption" muted numberOfLines={1}>
                    {new Date(r.recordedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    {r.payload.note ? ` · ${r.payload.note}` : ''}
                  </AppText>
                </View>
              </View>
            </TintCard>
          ))}
        </View>
      ))}
      {unreadable > 0 ? <AppText variant="caption" muted>{unreadable} entr{unreadable === 1 ? 'y' : 'ies'} couldn&apos;t be read.</AppText> : null}
    </>
  );
}
