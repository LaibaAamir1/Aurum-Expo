import { View } from 'react-native';

import { AppText, Button, EmptyState, ErrorView, Header, LoadingView, Screen, TintCard } from '@/components';
import { useActiveSession, useSessionContext } from '@/core/session/SessionProvider';
import { loadCatalog } from '@/features/challenges/catalog';
import { levelProgress } from '@/features/challenges/progress';
import { useSessionQuery } from '@/hooks/useSessionQuery';
import { useTheme } from '@/theme/ThemeProvider';

/** Challenges: shared catalog (content supplied by the owner) + this profile's completions. */
export default function Challenges() {
  const { db } = useSessionContext();
  const session = useActiveSession();
  const { colors, spacing } = useTheme();
  const q = useSessionQuery(
    async (repos) => {
      const [catalog, completions] = await Promise.all([loadCatalog(db), repos.challengeCompletions.list()]);
      return levelProgress(catalog.levels, catalog.challenges, new Set(completions.map((c) => c.challengeId)));
    },
    ['challenge_completion', 'challenge', 'challenge_level'],
  );

  return (
    <Screen>
      <Header title="Challenges" />
      <AppText variant="caption" muted>
        Small steps, real wins. Compare yourself only with you.
      </AppText>
      {q.loading && !q.data ? <LoadingView /> : null}
      {q.error && !q.data ? <ErrorView message="Challenges couldn't be loaded." /> : null}
      {q.data && q.data.length === 0 ? (
        <EmptyState title="No challenges yet" message="Challenge content hasn’t been added to Aurum yet. Your progress will be tracked here once it is." />
      ) : null}
      {q.data?.map((lp) => (
        <TintCard key={lp.level.id} tint={lp.unlocked ? colors.pastel.mint : colors.surfaceAlt}>
          <AppText variant="subtitle">
            {lp.unlocked ? '' : '🔒 '}Level {lp.level.levelNumber}: {lp.level.title}
          </AppText>
          <AppText variant="caption" muted>
            {lp.level.description} · {lp.completed}/{lp.total} done
          </AppText>
          {lp.unlocked
            ? lp.challenges.map((c) => (
                <View key={c.id} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
                  <View style={{ flex: 1 }}>
                    <AppText variant="label">
                      {c.done ? '✅ ' : ''}
                      {c.title}
                    </AppText>
                    <AppText variant="caption" muted>
                      {c.description}
                    </AppText>
                  </View>
                  <Button
                    label={c.done ? 'Undo' : 'Done'}
                    variant={c.done ? 'secondary' : 'primary'}
                    onPress={() => void (c.done ? session.repos.challengeCompletions.remove(c.id) : session.repos.challengeCompletions.complete(c.id, Date.now()))}
                  />
                </View>
              ))
            : <AppText variant="caption" muted>Complete the previous level to unlock.</AppText>}
        </TintCard>
      ))}
    </Screen>
  );
}
