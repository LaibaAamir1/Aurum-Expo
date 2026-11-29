import { useState } from 'react';
import { Alert, View } from 'react-native';

import { AppText, Button, EmptyState, Header, LoadingView, Screen, SectionTitle, TextField, TintCard } from '@/components';
import { useActiveSession } from '@/core/session/SessionProvider';
import { deviceOffsetMin, loadMoodRecords, toPoint } from '@/features/mood/data';
import { currentStreak } from '@/features/mood/insights';
import { achievements } from '@/features/wins/achievements';
import { useSessionQuery } from '@/hooks/useSessionQuery';
import { useTheme } from '@/theme/ThemeProvider';

export default function Wins() {
  const session = useActiveSession();
  const { colors, spacing } = useTheme();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const q = useSessionQuery(
    async (repos) => {
      const now = Date.now();
      const [wins, mood, journal, capsules, completions] = await Promise.all([
        repos.wins.list({ limit: 500 }),
        loadMoodRecords(repos, 0, now + 6 * 60_000),
        repos.journal.count(),
        repos.timeCapsules.count(),
        repos.challengeCompletions.list(),
      ]);
      const points = mood.records.map(toPoint);
      return {
        wins: wins.items,
        achievements: achievements({
          checkIns: points.length,
          streak: currentStreak(points, now, deviceOffsetMin(now)),
          journalEntries: journal,
          capsules,
          wins: wins.items.length,
          challengesCompleted: completions.length,
        }),
      };
    },
    ['win', 'mood_entry', 'journal_entry', 'time_capsule', 'challenge_completion'],
  );

  const add = async () => {
    setBusy(true);
    try {
      await session.repos.wins.insert({ occurredAt: Date.now(), payload: { title: title.trim(), ...(description.trim() ? { description: description.trim() } : {}) } });
      setTitle('');
      setDescription('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Header title="Wins & achievements" />
      <TintCard tint={colors.pastel.butter}>
        <TextField label="Add a win" value={title} onChangeText={setTitle} placeholder="Something you're proud of" maxLength={200} />
        <TextField label="Details (optional)" value={description} onChangeText={setDescription} maxLength={5000} />
        <Button label="Save win" loading={busy} disabled={!title.trim()} onPress={() => void add()} />
      </TintCard>
      {q.loading && !q.data ? <LoadingView /> : null}
      <SectionTitle>Your wins</SectionTitle>
      {q.data && q.data.wins.length === 0 ? <EmptyState title="No wins yet" message="Small things count." /> : null}
      {q.data?.wins.map((w) => (
        <TintCard key={w.id}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
            <AppText style={{ fontSize: 26 }}>🏅</AppText>
            <View style={{ flex: 1 }}>
              <AppText variant="label">{w.payload.title}</AppText>
              {w.payload.description ? <AppText variant="caption" muted>{w.payload.description}</AppText> : null}
              <AppText variant="caption" muted>
                {new Date(w.occurredAt).toLocaleDateString()}
              </AppText>
            </View>
            <Button
              label="Delete"
              variant="secondary"
              onPress={() =>
                Alert.alert('Delete this win?', undefined, [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Delete', style: 'destructive', onPress: () => void session.repos.wins.delete(w.id) },
                ])
              }
            />
          </View>
        </TintCard>
      ))}
      <SectionTitle>Achievements</SectionTitle>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
        {q.data?.achievements.map((a) => (
          <View key={a.id} style={{ width: '48%' }}>
            <TintCard tint={a.earned ? colors.pastel.mint : colors.surfaceAlt}>
              <AppText variant="label">
                {a.earned ? '⭐ ' : ''}
                {a.title}
              </AppText>
              <AppText variant="caption" muted>
                {a.detail} · {a.progress}
              </AppText>
            </TintCard>
          </View>
        ))}
      </View>
    </Screen>
  );
}
