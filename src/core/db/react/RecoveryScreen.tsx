import { useEffect, useMemo, useState } from 'react';
import { TextInput, View } from 'react-native';

import { AppText, Button, Card, Screen } from '@/components';
import { useTheme } from '@/theme/ThemeProvider';
import { MIN_TOUCH_TARGET } from '@/theme/tokens';

import { BackupService, type BackupEntry } from '../backup/backupService';
import type { BootResult } from '../bootstrap';
import { RecoveryService, type RestorePlan } from '../recovery/recoveryService';
import { productionDeps } from './productionDeps';

type Props = { result: Extract<BootResult, { status: 'recovery' }> };

type Step =
  | { kind: 'menu' }
  | { kind: 'busy'; label: string }
  | { kind: 'done'; message: string }
  | { kind: 'restoreReview'; plan: RestorePlan }
  | { kind: 'resetType' }
  | { kind: 'resetFinal' };

/**
 * Corruption recovery (plan rev. 3 §9.5). The original data and its preserved copy are
 * never modified or deleted. Restore and reset take effect after Aurum restarts.
 */
export function RecoveryScreen({ result }: Props) {
  const { colors, spacing, radii } = useTheme();
  const deps = useMemo(() => productionDeps(() => undefined), []);
  const recovery = useMemo(() => new RecoveryService(deps), [deps]);
  const backupsService = useMemo(() => new BackupService(deps), [deps]);
  const [backups, setBackups] = useState<BackupEntry[]>([]);
  const [step, setStep] = useState<Step>({ kind: 'menu' });
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    backupsService.listVerified().then(setBackups).catch(() => setBackups([]));
  }, [backupsService]);

  const run = async (label: string, fn: () => Promise<Step>) => {
    setError(null);
    setStep({ kind: 'busy', label });
    try {
      setStep(await fn());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong');
      setStep({ kind: 'menu' });
    }
  };

  const preserved = result.quarantine !== null;

  return (
    <Screen>
      <AppText variant="title" accessibilityRole="header">
        Aurum&apos;s data needs attention
      </AppText>
      <AppText muted>
        Aurum found a problem with its data file and stopped to protect it. Nothing has been deleted or changed.
      </AppText>
      <Card>
        <AppText variant="label">{preserved ? 'A protected copy was saved' : 'A protected copy could not be saved'}</AppText>
        <AppText variant="caption" muted>
          {preserved
            ? 'An exact, verified copy of the damaged data is kept on this phone. It is never deleted automatically.'
            : `${result.reason}. Free up storage and reopen Aurum. Nothing was changed.`}
        </AppText>
      </Card>

      {error ? (
        <AppText color={colors.danger} accessibilityRole="alert">
          {error}
        </AppText>
      ) : null}

      {step.kind === 'busy' ? <AppText muted>{step.label}…</AppText> : null}

      {step.kind === 'done' ? (
        <Card>
          <AppText variant="label">{step.message}</AppText>
          <AppText variant="caption" muted>
            Close Aurum completely and open it again to continue.
          </AppText>
        </Card>
      ) : null}

      {step.kind === 'menu' && preserved && result.quarantine ? (
        <View style={{ gap: spacing.md }}>
          <Card>
            <AppText variant="label">Check again</AppText>
            <AppText variant="caption" muted>
              Re-checks a copy of the data. Use this if the problem may have been temporary.
            </AppText>
            <Button
              label="Check again"
              variant="secondary"
              onPress={() =>
                run('Checking', async () => {
                  const check = await recovery.checkOriginalViaQuarantine(result.quarantine!.dir, result.quarantine!.manifest);
                  return {
                    kind: 'done',
                    message: check.ok
                      ? 'The data file checks out. Restart Aurum to continue.'
                      : 'The data file is still damaged. You can restore a backup or start over.',
                  };
                })
              }
            />
          </Card>

          {backups.length > 0 ? (
            <Card>
              <AppText variant="label">Restore a backup</AppText>
              <AppText variant="caption" muted>
                Backups are checked before anything is restored. Changes made after the backup will be missing.
              </AppText>
              {backups
                .slice()
                .reverse()
                .map((b) => (
                  <Button
                    key={b.file}
                    label={`Check backup from ${new Date(b.createdAt).toLocaleString()}`}
                    variant="secondary"
                    onPress={() => run('Checking backup', async () => ({ kind: 'restoreReview', plan: await recovery.prepareRestore(b) }))}
                  />
                ))}
            </Card>
          ) : null}

          <Card>
            <AppText variant="label">Start over</AppText>
            <AppText variant="caption" muted>
              Starts Aurum with empty data. The protected copy stays on this phone.
            </AppText>
            <Button label="Start over with empty data…" variant="danger" onPress={() => setStep({ kind: 'resetType' })} />
          </Card>
        </View>
      ) : null}

      {step.kind === 'restoreReview' ? (
        <Card>
          <AppText variant="label">
            {step.plan.check.ok ? 'This backup passed all checks' : 'This backup did not pass the checks'}
          </AppText>
          <AppText variant="caption" muted>
            {step.plan.check.ok
              ? `Created ${new Date(step.plan.summary.createdAt).toLocaleString()} · ${step.plan.summary.profiles} profile(s). Anything saved after this time will be missing.`
              : `Problems: ${step.plan.check.problems.join(', ')}`}
          </AppText>
          {step.plan.check.ok ? (
            <Button
              label="Restore this backup"
              onPress={() =>
                run('Restoring', async () => {
                  await recovery.confirmRestore(step.plan, true);
                  return { kind: 'done', message: 'The backup is ready. Restart Aurum to finish restoring.' };
                })
              }
            />
          ) : null}
          <Button label="Back" variant="secondary" onPress={() => setStep({ kind: 'menu' })} />
        </Card>
      ) : null}

      {step.kind === 'resetType' ? (
        <Card>
          <AppText variant="label">This removes all profiles and data from Aurum&apos;s active storage</AppText>
          <AppText variant="caption" muted>
            It cannot be undone from inside Aurum. To continue, type RESET.
          </AppText>
          <TextInput
            value={typed}
            onChangeText={setTyped}
            autoCapitalize="characters"
            autoCorrect={false}
            accessibilityLabel="Type RESET to continue"
            placeholder="RESET"
            placeholderTextColor={colors.textMuted}
            style={{
              minHeight: MIN_TOUCH_TARGET,
              borderWidth: 1,
              borderColor: colors.border,
              borderRadius: radii.md,
              paddingHorizontal: spacing.md,
              color: colors.text,
            }}
          />
          <Button label="Continue" variant="danger" disabled={typed !== 'RESET'} onPress={() => setStep({ kind: 'resetFinal' })} />
          <Button
            label="Cancel"
            variant="secondary"
            onPress={() => {
              setTyped('');
              setStep({ kind: 'menu' });
            }}
          />
        </Card>
      ) : null}

      {step.kind === 'resetFinal' ? (
        <Card>
          <AppText variant="label">Final confirmation</AppText>
          <AppText variant="caption" muted>
            Aurum will start with empty data after you restart it.
          </AppText>
          <Button
            label="Reset Aurum data"
            variant="danger"
            onPress={() =>
              run('Preparing reset', async () => {
                await recovery.confirmReset(typed, true);
                return { kind: 'done', message: 'Reset is ready. Restart Aurum to finish.' };
              })
            }
          />
          <Button
            label="Cancel"
            variant="secondary"
            onPress={() => {
              setTyped('');
              setStep({ kind: 'menu' });
            }}
          />
        </Card>
      ) : null}
    </Screen>
  );
}
