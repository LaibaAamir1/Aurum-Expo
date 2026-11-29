import { router } from 'expo-router';
import { View } from 'react-native';

import { AppText, Button, EmptyState, ErrorView, LoadingView, Screen, TintCard } from '@/components';
import { useSessionQuery } from '@/hooks/useSessionQuery';
import { useTheme } from '@/theme/ThemeProvider';

/** Private encrypted journal (AES-128-GCM with this profile's key). */
export default function JournalTab() {
  const { colors, spacing } = useTheme();
  const q = useSessionQuery((repos) => repos.journal.list({ limit: 500 }), ['journal_entry']);
  const tints = [colors.pastel.mint, colors.pastel.lavender, colors.pastel.peach, colors.pastel.sky, colors.pastel.butter];

  return (
    <Screen edges={['top', 'left', 'right']}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <AppText variant="title" accessibilityRole="header">
          Journal
        </AppText>
        <Button label="+ New entry" onPress={() => router.push({ pathname: '/journal-entry/[id]', params: { id: 'new' } })} />
      </View>
      <AppText variant="caption" muted>
        🔒 Encrypted on this phone. Never shared.
      </AppText>
      {q.loading && !q.data ? <LoadingView /> : null}
      {q.error && !q.data ? <ErrorView message="Your journal couldn't be loaded." /> : null}
      {q.data && q.data.items.length === 0 ? <EmptyState title="Your journal is empty" message="Write your first entry — only you can read it." /> : null}
      <View style={{ gap: spacing.md }}>
        {q.data?.items.map((e, i) => (
          <TintCard key={e.id} tint={tints[i % tints.length]} onPress={() => router.push({ pathname: '/journal-entry/[id]', params: { id: e.id } })} accessibilityLabel={`Open entry ${e.payload.title || 'untitled'}`}>
            <AppText variant="subtitle" numberOfLines={1}>
              {e.payload.title || 'Untitled'}
            </AppText>
            <AppText numberOfLines={2} muted>
              {e.payload.body}
            </AppText>
            <AppText variant="caption" muted>
              {new Date(e.createdAt).toLocaleDateString()}
              {e.updatedAt !== e.createdAt ? ' · edited' : ''}
            </AppText>
          </TintCard>
        ))}
      </View>
      {q.data && q.data.unreadable.length > 0 ? (
        <AppText variant="caption" muted>
          {q.data.unreadable.length} entr{q.data.unreadable.length === 1 ? 'y' : 'ies'} couldn&apos;t be read.
        </AppText>
      ) : null}
    </Screen>
  );
}
