import * as Clipboard from 'expo-clipboard';
import { useState } from 'react';
import { View } from 'react-native';

import { AppText, Button, Header, PinPad, Screen, Segmented, TextField, TintCard } from '@/components';
import { checkPin, PIN_MESSAGES } from '@/core/auth/pinPolicy';
import { useActiveSession, useSessionContext } from '@/core/session/SessionProvider';
import { ENABLE_FINGERPRINT_PROMPT } from '@/features/auth/FingerprintOffer';
import { authErrorMessage } from '@/features/auth/messages';
import { useLiveQuery } from '@/hooks/useLiveQuery';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { colorSchemePreferenceChanged, type ColorSchemePreference } from '@/store/slices/uiSlice';
import { useTheme } from '@/theme/ThemeProvider';

type Action = null | 'rename' | 'changePin' | 'enableFingerprint' | 'recovery' | 'removeRecovery' | 'delete';

/** Profile & security. Every sensitive action requires the PIN (never biometrics). */
export default function Settings() {
  const { auth, db, end } = useSessionContext();
  const session = useActiveSession();
  const dispatch = useAppDispatch();
  const scheme = useAppSelector((s) => s.ui.colorSchemePreference);
  const { colors, spacing } = useTheme();
  const [action, setAction] = useState<Action>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  const [newPin, setNewPin] = useState<string | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [deleteTyped, setDeleteTyped] = useState('');
  const profile = useLiveQuery(
    async () => (await auth.listProfiles()).find((p) => p.id === session.profileId) ?? null,
    { bus: db.bus, tables: ['profiles'], profileId: null },
    [auth, session.profileId],
  );
  const p = profile.data;

  const run = async (fn: () => Promise<string | void>) => {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const m = await fn();
      setAction(null);
      if (m) setMsg(m);
    } catch (e) {
      setErr(authErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const pinStep = (label: string, onPin: (pin: string) => void) => (
    <TintCard>
      <AppText variant="label">{label}</AppText>
      {err ? <AppText color={colors.danger}>{err}</AppText> : null}
      <PinPad disabled={busy} submitLabel="Confirm" onSubmit={onPin} />
      <Button label="Cancel" variant="secondary" onPress={() => (setAction(null), setErr(null), setNewPin(null))} />
    </TintCard>
  );

  return (
    <Screen>
      <Header title="Profile & security" />
      {msg ? <TintCard tint={colors.pastel.mint}><AppText>{msg}</AppText></TintCard> : null}

      {code ? (
        <TintCard tint={colors.pastel.butter}>
          <AppText variant="label">Your new recovery code (shown once)</AppText>
          <AppText variant="subtitle" selectable style={{ letterSpacing: 1 }}>
            {code}
          </AppText>
          <AppText variant="caption">Works once, on this phone only. It cannot recover data after uninstalling Aurum or changing phones.</AppText>
          <Button label="Copy code" variant="secondary" onPress={() => void Clipboard.setStringAsync(code)} />
          <Button label="I saved it" onPress={() => setCode(null)} />
        </TintCard>
      ) : null}

      {action === null && !code ? (
        <View style={{ gap: spacing.md }}>
          <TintCard>
            <AppText variant="label">Name</AppText>
            <AppText variant="subtitle">{p?.displayName}</AppText>
            <Button label="Rename" variant="secondary" onPress={() => (setName(p?.displayName ?? ''), setAction('rename'))} />
          </TintCard>
          <TintCard>
            <AppText variant="label">PIN</AppText>
            <Button label="Change PIN" variant="secondary" onPress={() => setAction('changePin')} />
          </TintCard>
          <TintCard>
            <AppText variant="label">Fingerprint unlock (optional)</AppText>
            <AppText variant="caption" muted>
              Convenience only — Android can&apos;t tell whose fingerprint it is. Your PIN always works.
            </AppText>
            {p?.biometricEnabled ? (
              <Button label="Turn off fingerprint unlock" variant="secondary" loading={busy} onPress={() => void run(async () => (await auth.disableBiometric(session.profileId), 'Fingerprint unlock is off.'))} />
            ) : (
              <Button label="Turn on fingerprint unlock" variant="secondary" onPress={() => setAction('enableFingerprint')} />
            )}
          </TintCard>
          <TintCard>
            <AppText variant="label">Recovery code</AppText>
            <AppText variant="caption" muted>
              {p?.recoveryEnabled ? 'A recovery code is set.' : 'No recovery code. If you forget your PIN, this profile cannot be opened.'}
            </AppText>
            <Button label={p?.recoveryEnabled ? 'Replace recovery code' : 'Create recovery code'} variant="secondary" onPress={() => setAction('recovery')} />
            {p?.recoveryEnabled ? <Button label="Remove recovery code" variant="secondary" onPress={() => setAction('removeRecovery')} /> : null}
          </TintCard>
          <TintCard>
            <AppText variant="label">Appearance</AppText>
            <Segmented<ColorSchemePreference>
              value={scheme}
              onChange={(v) => dispatch(colorSchemePreferenceChanged(v))}
              options={[
                { value: 'system', label: 'System' },
                { value: 'light', label: 'Light' },
                { value: 'dark', label: 'Dark' },
              ]}
            />
          </TintCard>
          <Button label="Lock now" variant="secondary" onPress={end} />
          <Button label="Delete this profile…" variant="danger" onPress={() => setAction('delete')} />
        </View>
      ) : null}

      {action === 'rename' ? (
        <TintCard>
          <TextField label="New name" value={name} onChangeText={setName} maxLength={60} error={err} />
          <Button label="Save" loading={busy} onPress={() => void run(async () => (await auth.renameProfile(session.profileId, name.trim()), 'Name updated.'))} />
          <Button label="Cancel" variant="secondary" onPress={() => setAction(null)} />
        </TintCard>
      ) : null}

      {action === 'changePin' && newPin === null
        ? pinStep('Choose a new PIN', (v) => {
            const c = checkPin(v);
            if (!c.ok) return setErr(PIN_MESSAGES[c.reason]);
            setErr(null);
            setNewPin(v);
          })
        : null}
      {action === 'changePin' && newPin !== null
        ? pinStep('Now enter your CURRENT PIN to confirm', (old) =>
            void run(async () => {
              await auth.changePin(session.profileId, old, newPin);
              setNewPin(null);
              return 'Your PIN was changed.';
            }),
          )
        : null}

      {action === 'enableFingerprint'
        ? pinStep('Enter your PIN to turn on fingerprint unlock', (pin) =>
            void run(async () => (await auth.enableBiometric(session.profileId, pin, ENABLE_FINGERPRINT_PROMPT), 'Fingerprint unlock is on.')),
          )
        : null}

      {action === 'recovery'
        ? pinStep('Enter your PIN to create a new recovery code', (pin) =>
            void run(async () => {
              setCode(await auth.createRecoveryCode(session.profileId, pin));
            }),
          )
        : null}

      {action === 'removeRecovery'
        ? pinStep('Enter your PIN to remove the recovery code', (pin) =>
            void run(async () => (await auth.removeRecoveryCode(session.profileId, pin), 'Recovery code removed.')),
          )
        : null}

      {action === 'delete' ? (
        <View style={{ gap: spacing.md }}>
          <TintCard tint={colors.pastel.rose}>
            <AppText variant="label">Delete “{p?.displayName}” permanently?</AppText>
            <AppText variant="caption">
              The profile&apos;s encryption keys are destroyed first, so its journal, moods and other entries can never be
              opened again — including any old copies. Other profiles are not affected. This cannot be undone.
            </AppText>
            <TextField label={`Type DELETE to continue`} value={deleteTyped} onChangeText={setDeleteTyped} autoCapitalize="characters" />
          </TintCard>
          {deleteTyped === 'DELETE'
            ? pinStep('Enter your PIN to delete this profile', (pin) =>
                void run(async () => {
                  await auth.deleteProfile(session.profileId, pin);
                  end();
                }),
              )
            : <Button label="Cancel" variant="secondary" onPress={() => (setAction(null), setDeleteTyped(''))} />}
        </View>
      ) : null}
    </Screen>
  );
}
