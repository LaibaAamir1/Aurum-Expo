import { router } from 'expo-router';
import { View } from 'react-native';

import { AppText, Button, ErrorView, LoadingView, MoodFace, Screen, SectionTitle, TintCard } from '@/components';
import { moodById } from '@/config/mood.config';
import { useActiveSession, useSessionContext } from '@/core/session/SessionProvider';
import { DASHBOARD_TABLES, loadDashboard } from '@/features/dashboard/data';
import { weatherLabel } from '@/features/weather/codes';
import { useNow } from '@/hooks/useNow';
import { useSessionQuery } from '@/hooks/useSessionQuery';
import { useTheme } from '@/theme/ThemeProvider';

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dayName = (key: string) => WEEKDAY[new Date(`${key}T00:00:00Z`).getUTCDay()] ?? '';

export default function Dashboard() {
  const { auth, db } = useSessionContext();
  const session = useActiveSession();
  const { colors, spacing } = useTheme();
  const q = useSessionQuery((repos) => loadDashboard(repos, db, auth, session.profileId), DASHBOARD_TABLES);
  const now = useNow(60_000);

  if (q.loading && !q.data) return <LoadingView />;
  if (q.error && !q.data) return <ErrorView message="Your dashboard couldn't be loaded." />;
  const d = q.data!;
  const hour = new Date(now).getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';

  return (
    <Screen edges={['top', 'left', 'right']}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
        <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: colors.sageSoft, alignItems: 'center', justifyContent: 'center' }}>
          <AppText variant="subtitle" color={colors.primary}>
            {[...d.displayName][0]?.toUpperCase()}
          </AppText>
        </View>
        <View style={{ flex: 1 }}>
          <AppText muted>{greeting},</AppText>
          <AppText variant="subtitle">{d.displayName}</AppText>
        </View>
      </View>

      <AppText variant="title" accessibilityRole="header">
        How is your inner weather today?
      </AppText>

      <TintCard tint={colors.pastel.butter}>
        {d.today && d.today.count > 0 ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
            <MoodFace moodId={d.today.dominantMoodId} size={56} />
            <View style={{ flex: 1 }}>
              <AppText variant="subtitle">Today: {moodById(d.today.dominantMoodId ?? '')?.label ?? '—'}</AppText>
              <AppText muted>
                {d.today.count} check-in{d.today.count === 1 ? '' : 's'} today
              </AppText>
            </View>
          </View>
        ) : (
          <AppText>You haven&apos;t checked in today.</AppText>
        )}
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <View style={{ flex: 1 }}>
            <Button label="Check in" onPress={() => router.push('/check-in')} />
          </View>
          <View style={{ flex: 1 }}>
            <Button label="Use camera" variant="secondary" onPress={() => router.push('/camera')} />
          </View>
        </View>
      </TintCard>

      <SectionTitle action={<Button label="Insights" variant="secondary" onPress={() => router.push('/mood')} />}>This week</SectionTitle>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        {d.week.buckets.map((b) => (
          <View key={b.key} style={{ alignItems: 'center', gap: spacing.xs }}>
            <MoodFace moodId={b.dominantMoodId} size={38} />
            <AppText variant="caption" muted>
              {dayName(b.key)}
            </AppText>
          </View>
        ))}
      </View>

      <View style={{ flexDirection: 'row', gap: spacing.md }}>
        <View style={{ flex: 1 }}>
          <TintCard tint={colors.pastel.mint}>
            <AppText variant="label">Mood stability</AppText>
            {d.stability ? (
              <>
                <AppText variant="subtitle" style={{ textTransform: 'capitalize' }}>
                  {d.stability.label}
                </AppText>
                <AppText variant="caption" muted>
                  From {d.stability.n} check-ins this week
                </AppText>
              </>
            ) : (
              <AppText variant="caption" muted>
                Needs 3 check-ins this week
              </AppText>
            )}
          </TintCard>
        </View>
        <View style={{ flex: 1 }}>
          <TintCard tint={colors.pastel.lavender}>
            <AppText variant="label">Stress</AppText>
            {d.stress ? (
              <>
                <AppText variant="subtitle">
                  {d.stress.tagged} of {d.stress.total}
                </AppText>
                <AppText variant="caption" muted>
                  check-ins tagged “Stressed” this week
                </AppText>
              </>
            ) : (
              <AppText variant="caption" muted>
                No check-ins this week
              </AppText>
            )}
          </TintCard>
        </View>
      </View>

      <SectionTitle>Recent logs</SectionTitle>
      {d.recent.length === 0 ? (
        <AppText muted>Your check-ins will appear here.</AppText>
      ) : (
        d.recent.map((r) => (
          <TintCard key={r.id} onPress={() => router.push({ pathname: '/mood-entry/[id]', params: { id: r.id } })} accessibilityLabel="Open check-in">
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
              <MoodFace moodId={r.payload.moodId} size={40} />
              <View style={{ flex: 1 }}>
                <AppText variant="label">{moodById(r.payload.moodId)?.label ?? 'Mood'}</AppText>
                <AppText variant="caption" muted numberOfLines={1}>
                  {new Date(r.recordedAt).toLocaleString()}
                  {r.payload.note ? ` · ${r.payload.note}` : ''}
                </AppText>
              </View>
            </View>
          </TintCard>
        ))
      )}

      <View style={{ flexDirection: 'row', gap: spacing.md }}>
        <View style={{ flex: 1 }}>
          <TintCard tint={colors.pastel.peach}>
            <AppText variant="label">Streak</AppText>
            <AppText variant="title">{d.streak}</AppText>
            <AppText variant="caption" muted>
              day{d.streak === 1 ? '' : 's'} in a row
            </AppText>
          </TintCard>
        </View>
        <View style={{ flex: 1 }}>
          <TintCard tint={colors.pastel.sky} onPress={() => router.push('/weather')} accessibilityLabel="Open weather">
            <AppText variant="label">Weather</AppText>
            {d.weather ? (
              <>
                <AppText variant="title">
                  {weatherLabel(d.weather.snapshot.current.weatherCode).icon} {Math.round(d.weather.snapshot.current.temperatureC)}°
                </AppText>
                <AppText variant="caption" muted numberOfLines={1}>
                  {d.weather.snapshot.location.label ?? weatherLabel(d.weather.snapshot.current.weatherCode).label}
                </AppText>
              </>
            ) : (
              <AppText variant="caption" muted>
                Tap to load local weather
              </AppText>
            )}
          </TintCard>
        </View>
      </View>

      <SectionTitle action={<Button label="All wins" variant="secondary" onPress={() => router.push('/wins')} />}>Recent wins</SectionTitle>
      {d.wins.length === 0 ? (
        <AppText muted>Add a win — big or small.</AppText>
      ) : (
        d.wins.map((w) => (
          <AppText key={w.id}>
            🏅 {w.payload.title}
          </AppText>
        ))
      )}

      <TintCard onPress={() => router.push('/challenges')} accessibilityLabel="Open challenges">
        <AppText variant="label">Current challenge</AppText>
        {d.currentChallenge ? (
          <AppText>{d.currentChallenge.title}</AppText>
        ) : (
          <AppText variant="caption" muted>
            {d.catalogEmpty ? 'Challenges haven’t been added yet.' : 'All challenges completed — well done.'}
          </AppText>
        )}
      </TintCard>

      <TintCard onPress={() => router.push('/capsules')} accessibilityLabel="Open time capsules">
        <AppText variant="label">Next time capsule</AppText>
        {d.nextCapsule ? (
          <AppText>
            {d.nextCapsule.payload.title} ·{' '}
            {d.nextCapsule.unlockAt <= now ? 'ready to open' : `opens ${new Date(d.nextCapsule.unlockAt).toLocaleDateString()}`}
          </AppText>
        ) : (
          <AppText variant="caption" muted>
            No sealed capsules. Write a note to your future self.
          </AppText>
        )}
      </TintCard>
    </Screen>
  );
}
