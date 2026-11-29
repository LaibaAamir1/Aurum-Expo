import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { View } from 'react-native';

import { AppText, Button, Header, LoadingView, PinPad, Screen } from '@/components';
import { useSessionContext } from '@/core/session/SessionProvider';
import { FINGERPRINT_PROMPT } from '@/features/auth/FingerprintOffer';
import { authErrorMessage, formatWait } from '@/features/auth/messages';
import { useLiveQuery } from '@/hooks/useLiveQuery';
import { useNow } from '@/hooks/useNow';
import { useTheme } from '@/theme/ThemeProvider';

export default function Unlock() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { auth, db, start } = useSessionContext();
  const { colors, spacing } = useTheme();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [lockedUntil, setLockedUntil] = useState<number | null>(null);
  const now = useNow(1000);
  const profile = useLiveQuery(
    async () => (await auth.listProfiles()).find((p) => p.id === id) ?? null,
    { bus: db.bus, tables: ['profiles'], profileId: null },
    [auth, id],
  );

  const withPin = async (pin: string) => {
    if (!id) return;
    setBusy(true);
    setMessage(null);
    try {
      const r = await auth.unlockWithPin(id, pin);
      if (r.ok) return start(r.key);
      if (r.reason === 'locked') setLockedUntil(r.lockedUntil);
      else if (r.reason === 'not_found') router.replace('/');
      else {
        if (r.lockedUntil) setLockedUntil(r.lockedUntil);
        setMessage(
          r.attemptsBeforeLockout > 0
            ? `That PIN is not correct. ${r.attemptsBeforeLockout} more ${r.attemptsBeforeLockout === 1 ? 'try' : 'tries'} before a short wait.`
            : 'That PIN is not correct.',
        );
      }
    } catch (e) {
      setMessage(authErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const withFingerprint = useCallback(async () => {
    if (!id) return;
    setMessage(null);
    try {
      start(await auth.unlockWithBiometric(id, FINGERPRINT_PROMPT));
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code !== 'CANCELED') setMessage(authErrorMessage(e));
    }
  }, [auth, id, start]);

  if (profile.loading) return <LoadingView />;
  if (!profile.data) return <LoadingView label="Profile not found" />;
  const p = profile.data;
  const locked = lockedUntil !== null && lockedUntil > now;

  return (
    <Screen>
      <Header title={`Hi, ${p.displayName}`} />
      <View style={{ gap: spacing.lg, flex: 1, justifyContent: 'center' }}>
        <AppText muted style={{ textAlign: 'center' }}>
          {locked ? `Too many attempts. Try again in ${formatWait(lockedUntil!, now)}.` : 'Enter your PIN'}
        </AppText>
        {message ? (
          <AppText color={colors.danger} accessibilityRole="alert" style={{ textAlign: 'center' }}>
            {message}
          </AppText>
        ) : null}
        <PinPad
          submitLabel="Unlock"
          disabled={busy || locked}
          onSubmit={(v) => void withPin(v)}
          leftKey={p.biometricEnabled && !locked ? { icon: 'finger-print', label: 'Unlock with fingerprint', onPress: () => void withFingerprint() } : null}
        />
        {p.recoveryEnabled ? (
          <Button label="Forgot PIN? Use recovery code" variant="secondary" onPress={() => router.push({ pathname: '/recover/[id]', params: { id: p.id } })} />
        ) : null}
      </View>
    </Screen>
  );
}
