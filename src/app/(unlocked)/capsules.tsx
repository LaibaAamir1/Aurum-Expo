import { router } from 'expo-router';
import { View } from 'react-native';

import { AppText, Button, EmptyState, ErrorView, Header, LoadingView, Screen, TintCard } from '@/components';
import { countdown } from '@/features/capsules/countdown';
import { useNow } from '@/hooks/useNow';
import { useSessionQuery } from '@/hooks/useSessionQuery';
import { useTheme } from '@/theme/ThemeProvider';

export default function Capsules() {
  const { colors, spacing } = useTheme();
  const now = useNow(30_000);
  const q = useSessionQuery((repos) => repos.timeCapsules.list({ limit: 500 }), ['time_capsule']);

  return (
    <Screen>
      <Header title="Time capsules" right={<Button label="+ New" onPress={() => router.push({ pathname: '/capsule/[id]', params: { id: 'new' } })} />} />
      <AppText variant="caption" muted>
        Write to your future self. A capsule stays sealed until its date — it can’t be read or edited early.
      </AppText>
      {q.loading && !q.data ? <LoadingView /> : null}
      {q.error && !q.data ? <ErrorView message="Capsules couldn't be loaded." /> : null}
      {q.data && q.data.items.length === 0 ? <EmptyState title="No capsules yet" message="Seal a note to open later." /> : null}
      <View style={{ gap: spacing.md }}>
        {q.data?.items.map((c) => {
          const sealed = c.unlockAt > now;
          return (
            <TintCard
              key={c.id}
              tint={c.openedAt ? colors.surface : sealed ? colors.pastel.lavender : colors.pastel.butter}
              onPress={() => router.push({ pathname: '/capsule/[id]', params: { id: c.id } })}
              accessibilityLabel={`${c.payload.title}, ${sealed ? countdown(c.unlockAt - now) : c.openedAt ? 'opened' : 'ready to open'}`}
            >
              <AppText variant="subtitle">
                {sealed ? '🔒' : c.openedAt ? '📬' : '✨'} {c.payload.title}
              </AppText>
              <AppText variant="caption" muted>
                {c.openedAt ? `Opened ${new Date(c.openedAt).toLocaleDateString()}` : sealed ? `${countdown(c.unlockAt - now)} · ${new Date(c.unlockAt).toLocaleDateString()}` : 'Ready to open'}
              </AppText>
            </TintCard>
          );
        })}
      </View>
    </Screen>
  );
}
