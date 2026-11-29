import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert } from 'react-native';

import { AppText, Button, ErrorView, Header, LoadingView, Screen, TextField } from '@/components';
import { useActiveSession } from '@/core/session/SessionProvider';
import { useSessionQuery } from '@/hooks/useSessionQuery';
import { useTheme } from '@/theme/ThemeProvider';

export default function JournalEntry() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const isNew = id === 'new';
  const q = useSessionQuery((repos) => (isNew ? Promise.resolve(null) : repos.journal.getById(id ?? '')), ['journal_entry'], [id]);
  if (isNew) return <Editor id={null} initialTitle="" initialBody="" />;
  if (q.loading && !q.data) return <LoadingView />;
  if (!q.data) return <ErrorView message="This entry no longer exists." onRetry={() => router.back()} />;
  // Keyed by id: form state initializes once from the loaded entry.
  return <Editor key={q.data.id} id={q.data.id} initialTitle={q.data.payload.title} initialBody={q.data.payload.body} />;
}

function Editor({ id, initialTitle, initialBody }: { id: string | null; initialTitle: string; initialBody: string }) {
  const session = useActiveSession();
  const { colors } = useTheme();
  const [title, setTitle] = useState(initialTitle);
  const [body, setBody] = useState(initialBody);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const payload = { title: title.trim(), body };
      if (id === null) await session.repos.journal.insert({ payload });
      else await session.repos.journal.update(id, { payload });
      router.back();
    } catch (e) {
      setError((e as { code?: string }).code === 'VALIDATION' ? 'Write something first (title up to 200 characters).' : 'The entry could not be saved.');
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Header title={id === null ? 'New entry' : 'Edit entry'} />
      <TextField label="Title (optional)" value={title} onChangeText={setTitle} maxLength={200} />
      <TextField label="Entry" value={body} onChangeText={setBody} multiline maxLength={100_000} style={{ minHeight: 260 }} />
      {error ? (
        <AppText color={colors.danger} accessibilityRole="alert">
          {error}
        </AppText>
      ) : null}
      <Button label="Save" loading={busy} disabled={body.trim().length === 0} onPress={() => void save()} />
      {id !== null ? (
        <Button
          label="Delete entry"
          variant="danger"
          disabled={busy}
          onPress={() =>
            Alert.alert('Delete this entry?', 'It will be permanently deleted.', [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Delete', style: 'destructive', onPress: () => void session.repos.journal.delete(id).then(() => router.back()) },
            ])
          }
        />
      ) : null}
    </Screen>
  );
}
