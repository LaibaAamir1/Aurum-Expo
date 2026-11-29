import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, View } from 'react-native';

import { AppText, Button, Chip, ErrorView, Header, LoadingView, Screen, TextField, TintCard } from '@/components';
import { useActiveSession } from '@/core/session/SessionProvider';
import { useSessionQuery } from '@/hooks/useSessionQuery';
import { countdown } from '@/features/capsules/countdown';
import { useNow } from '@/hooks/useNow';
import { useTheme } from '@/theme/ThemeProvider';

const DAY = 86_400_000;
const PRESETS = [
  { label: '1 week', days: 7 },
  { label: '1 month', days: 30 },
  { label: '3 months', days: 91 },
  { label: '6 months', days: 182 },
  { label: '1 year', days: 365 },
];

export default function Capsule() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return id === 'new' ? <NewCapsule /> : <ViewCapsule id={id ?? ''} />;
}

function NewCapsule() {
  const session = useActiveSession();
  const { colors, spacing } = useTheme();
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [days, setDays] = useState(30);
  const [custom, setCustom] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const now = useNow(60_000);
  const effectiveDays = custom ? Number(custom) : days;

  const seal = async () => {
    if (!Number.isInteger(effectiveDays) || effectiveDays < 1 || effectiveDays > 3650) return setError('Choose between 1 and 3650 days.');
    setBusy(true);
    try {
      await session.repos.timeCapsules.insert({ unlockAt: Date.now() + effectiveDays * DAY, openedAt: null, payload: { title: title.trim(), message } });
      router.back();
    } catch {
      setError('The capsule could not be sealed.');
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Header title="New time capsule" />
      <TextField label="Title" value={title} onChangeText={setTitle} maxLength={200} />
      <TextField label="Message to your future self" value={message} onChangeText={setMessage} multiline maxLength={20_000} />
      <AppText variant="label">Open after</AppText>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
        {PRESETS.map((p) => (
          <Chip key={p.days} label={p.label} selected={!custom && days === p.days} onPress={() => (setCustom(''), setDays(p.days))} />
        ))}
      </View>
      <TextField label="Or number of days" value={custom} onChangeText={(t) => setCustom(t.replace(/\D/g, ''))} keyboardType="number-pad" placeholder="e.g. 100" />
      <AppText variant="caption" muted>
        Opens on {Number.isFinite(effectiveDays) && effectiveDays > 0 ? new Date(now + effectiveDays * DAY).toDateString() : '—'}. Once sealed it can’t be edited or opened early.
      </AppText>
      {error ? <AppText color={colors.danger}>{error}</AppText> : null}
      <Button label="Seal capsule" loading={busy} disabled={!title.trim() || !message.trim()} onPress={() => void seal()} />
    </Screen>
  );
}

function ViewCapsule({ id }: { id: string }) {
  const session = useActiveSession();
  const { colors } = useTheme();
  const q = useSessionQuery((repos) => repos.timeCapsules.getById(id), ['time_capsule'], [id]);
  const now = useNow(30_000);
  if (q.loading && !q.data) return <LoadingView />;
  const c = q.data;
  if (!c) return <ErrorView message="This capsule no longer exists." onRetry={() => router.back()} />;
  const sealed = c.unlockAt > now;

  const remove = () =>
    Alert.alert('Delete this capsule?', 'It will be permanently deleted.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void session.repos.timeCapsules.delete(c.id).then(() => router.back()) },
    ]);

  return (
    <Screen>
      <Header title={c.payload.title} />
      {sealed ? (
        <TintCard tint={colors.pastel.lavender}>
          <AppText variant="title">🔒 Sealed</AppText>
          <AppText>{countdown(c.unlockAt - now)}</AppText>
          <AppText variant="caption" muted>
            Opens {new Date(c.unlockAt).toLocaleString()}. Sealed {new Date(c.createdAt).toLocaleDateString()}.
          </AppText>
        </TintCard>
      ) : c.openedAt ? (
        <TintCard tint={colors.pastel.butter}>
          <AppText variant="caption" muted>
            Written {new Date(c.createdAt).toLocaleDateString()} · opened {new Date(c.openedAt).toLocaleDateString()}
          </AppText>
          <AppText>{c.payload.message}</AppText>
        </TintCard>
      ) : (
        <TintCard tint={colors.pastel.butter}>
          <AppText variant="title">✨ Ready to open</AppText>
          <Button label="Open capsule" onPress={() => void session.repos.timeCapsules.update(c.id, { openedAt: Math.max(Date.now(), c.unlockAt) })} />
        </TintCard>
      )}
      <Button label="Delete capsule" variant="danger" onPress={remove} />
    </Screen>
  );
}
