import * as Clipboard from 'expo-clipboard';
import { useEffect, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';

import { AppText, Button, Header, PinPad, Screen, TextField } from '@/components';
import type { UnlockedKey } from '@/core/auth/authService';
import { checkPin, PIN_MESSAGES } from '@/core/auth/pinPolicy';
import { useSessionContext } from '@/core/session/SessionProvider';
import { ENABLE_FINGERPRINT_PROMPT, FingerprintOffer } from '@/features/auth/FingerprintOffer';
import { authErrorMessage } from '@/features/auth/messages';
import { useTheme } from '@/theme/ThemeProvider';

type Step = 'name' | 'pin' | 'confirm' | 'recovery' | 'creating' | 'code' | 'fingerprint';

export default function CreateProfile() {
  const { auth, start } = useSessionContext();
  const { colors, spacing, radii } = useTheme();
  const [step, setStep] = useState<Step>('name');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const pinRef = useRef<string | null>(null);
  const createdRef = useRef<{ profileId: string; key: UnlockedKey } | null>(null);

  // Never keep the PIN around after leaving this screen.
  useEffect(
    () => () => {
      pinRef.current = null;
    },
    [],
  );

  const create = async (withRecoveryCode: boolean) => {
    setStep('creating');
    setError(null);
    try {
      const r = await auth.createProfile({ displayName: name.trim(), pin: pinRef.current ?? '', withRecoveryCode });
      createdRef.current = { profileId: r.profile.id, key: r.key };
      if (r.recoveryCode) {
        setCode(r.recoveryCode);
        setStep('code');
      } else await afterCode();
    } catch (e) {
      setError(authErrorMessage(e));
      setStep(((e as { code?: string }).code === 'CONSTRAINT' ? 'name' : 'recovery') as Step);
    }
  };

  const afterCode = async () => {
    setCode(null); // the code is never shown again
    const status = await auth.biometricStatus().catch(() => null);
    if (status?.status === 'available' && status.hasFingerprintHardware) setStep('fingerprint');
    else finish();
  };

  const finish = () => {
    const created = createdRef.current;
    pinRef.current = null;
    if (created) start(created.key); // session takes ownership and wipes the key copy
  };

  const enableFingerprint = async () => {
    const created = createdRef.current;
    if (!created || !pinRef.current) return finish();
    setBusy(true);
    setError(null);
    try {
      await auth.enableBiometric(created.profileId, pinRef.current, ENABLE_FINGERPRINT_PROMPT);
      finish();
    } catch (e) {
      setError(authErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      {step !== 'fingerprint' && step !== 'code' ? <Header title="Create your profile" /> : null}

      {step === 'name' ? (
        <View style={{ gap: spacing.lg }}>
          <AppText muted>Profiles are local to this phone. Each one has its own PIN and its own encryption key.</AppText>
          <TextField label="Your name" value={name} onChangeText={setName} maxLength={60} autoFocus error={error} />
          <Button
            label="Continue"
            disabled={[...name.trim()].length < 1 || [...name.trim()].length > 40}
            onPress={() => {
              setError(null);
              setStep('pin');
            }}
          />
        </View>
      ) : null}

      {step === 'pin' ? (
        <View style={{ gap: spacing.lg }}>
          <AppText variant="subtitle">Choose a PIN</AppText>
          <AppText muted>At least 6 digits, or use a longer passcode. Your PIN is the key to this profile.</AppText>
          {error ? <AppText color={colors.danger}>{error}</AppText> : null}
          <PinPad
            onSubmit={(v) => {
              const c = checkPin(v);
              if (!c.ok) return setError(PIN_MESSAGES[c.reason]);
              pinRef.current = v;
              setError(null);
              setStep('confirm');
            }}
          />
        </View>
      ) : null}

      {step === 'confirm' ? (
        <View style={{ gap: spacing.lg }}>
          <AppText variant="subtitle">Enter it again</AppText>
          {error ? <AppText color={colors.danger}>{error}</AppText> : null}
          <PinPad
            onSubmit={(v) => {
              if (v !== pinRef.current) {
                setError("The PINs didn't match. Choose your PIN again.");
                pinRef.current = null;
                return setStep('pin');
              }
              setError(null);
              setStep('recovery');
            }}
          />
        </View>
      ) : null}

      {step === 'recovery' || step === 'creating' ? (
        <View style={{ gap: spacing.lg }}>
          <AppText variant="subtitle">Add a recovery code?</AppText>
          <AppText muted>
            If you ever forget your PIN, a one-time recovery code lets you set a new one on this phone. It is shown only once.
          </AppText>
          <View style={{ backgroundColor: colors.pastel.butter, borderRadius: radii.md, padding: spacing.md }}>
            <AppText variant="caption">
              It cannot recover your data if Aurum is uninstalled or if you change phones. Without your PIN or this code,
              your entries can never be opened again.
            </AppText>
          </View>
          {error ? <AppText color={colors.danger}>{error}</AppText> : null}
          <Button label="Create a recovery code" loading={step === 'creating'} onPress={() => void create(true)} />
          <Button label="Skip" variant="secondary" disabled={step === 'creating'} onPress={() => void create(false)} />
        </View>
      ) : null}

      {step === 'code' && code ? (
        <View style={{ gap: spacing.lg }}>
          <Header title="Your recovery code" back={false} />
          <AppText muted>Write it down or save it somewhere safe outside Aurum. You won’t see it again.</AppText>
          <View style={{ backgroundColor: colors.surfaceAlt, borderRadius: radii.lg, padding: spacing.lg, alignItems: 'center' }}>
            <AppText variant="subtitle" selectable style={{ letterSpacing: 1, textAlign: 'center' }}>
              {code}
            </AppText>
          </View>
          <Button
            label={copied ? 'Copied' : 'Copy code'}
            variant="secondary"
            onPress={() => {
              void Clipboard.setStringAsync(code).then(() => setCopied(true));
            }}
          />
          <View style={{ backgroundColor: colors.pastel.rose, borderRadius: radii.md, padding: spacing.md }}>
            <AppText variant="caption">
              Works only on this phone, only once. It cannot recover data after uninstalling Aurum or changing devices.
              Anyone with this code and this phone can open your profile.
            </AppText>
          </View>
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: saved }}
            onPress={() => setSaved(!saved)}
            style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 48 }}
          >
            <View style={{ width: 24, height: 24, borderRadius: 6, borderWidth: 2, borderColor: colors.primary, backgroundColor: saved ? colors.primary : 'transparent' }} />
            <AppText style={{ flex: 1 }}>I saved my recovery code somewhere safe</AppText>
          </Pressable>
          <Button label="Continue" disabled={!saved} onPress={() => void afterCode()} />
        </View>
      ) : null}

      {step === 'fingerprint' ? <FingerprintOffer busy={busy} error={error} onEnable={() => void enableFingerprint()} onSkip={finish} /> : null}
    </Screen>
  );
}
