import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { AppText, Button, Header, PinPad, Screen, TextField } from '@/components';
import { checkPin, PIN_MESSAGES } from '@/core/auth/pinPolicy';
import { useSessionContext } from '@/core/session/SessionProvider';
import { authErrorMessage, formatWait } from '@/features/auth/messages';
import { useTheme } from '@/theme/ThemeProvider';

/** Forgotten PIN: one-time recovery code → set a new PIN immediately. Same phone only. */
export default function Recover() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { auth, start } = useSessionContext();
  const { colors, spacing } = useTheme();
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'code' | 'pin' | 'confirm'>('code');
  const [pin, setPin] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (confirmPin: string) => {
    if (!id || confirmPin !== pin) {
      setPin(null);
      setStep('pin');
      return setError("The PINs didn't match.");
    }
    setBusy(true);
    try {
      const r = await auth.recoverWithCode(id, code, confirmPin);
      setPin(null);
      if (r.ok) return start(r.key);
      setStep('code');
      if (r.reason === 'locked') setError(`Too many attempts. Try again in ${formatWait(r.lockedUntil)}.`);
      else setError('That recovery code is not correct.');
    } catch (e) {
      setError(authErrorMessage(e));
      setStep('code');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Header title="Recover access" />
      {error ? (
        <AppText color={colors.danger} accessibilityRole="alert">
          {error}
        </AppText>
      ) : null}
      {step === 'code' ? (
        <View style={{ gap: spacing.lg }}>
          <AppText muted>Enter the recovery code you saved when you created this profile. It works once, on this phone only.</AppText>
          <TextField label="Recovery code" value={code} onChangeText={setCode} autoCapitalize="characters" autoCorrect={false} placeholder="XXXXX-XXXXX-XXXXX-XXXXX-XXXXXX" />
          <Button label="Continue" disabled={code.replace(/[\s-]/g, '').length !== 26} onPress={() => (setError(null), setStep('pin'))} />
        </View>
      ) : (
        <View style={{ gap: spacing.lg }}>
          <AppText variant="subtitle">{step === 'pin' ? 'Choose a new PIN' : 'Enter the new PIN again'}</AppText>
          <PinPad
            disabled={busy}
            submitLabel={step === 'pin' ? 'Continue' : 'Set PIN and unlock'}
            onSubmit={(v) => {
              if (step === 'pin') {
                const c = checkPin(v);
                if (!c.ok) return setError(PIN_MESSAGES[c.reason]);
                setError(null);
                setPin(v);
                setStep('confirm');
              } else void submit(v);
            }}
          />
        </View>
      )}
    </Screen>
  );
}
