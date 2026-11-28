import { useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Text } from 'react-native';

import { AppText, Button, Card, Screen } from '@/components';
import { useTheme } from '@/theme/ThemeProvider';

import { runSelfTest, type CheckResult, type SelfTestReport } from './checks';

/** DEVELOPMENT ONLY. Shows pass/fail per check and a selectable report with no user data. */
export default function SelfTestScreen() {
  const { colors, typography } = useTheme();
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<CheckResult[]>([]);
  const [report, setReport] = useState<SelfTestReport | null>(null);

  const start = async () => {
    setRunning(true);
    setProgress([]);
    setReport(null);
    try {
      setReport(await runSelfTest((r) => setProgress((p) => [...p, r])));
    } finally {
      setRunning(false);
    }
  };

  // `aurum://dev-db-self-test?autorun=1` starts the run immediately (USB/adb-driven verification).
  const { autorun } = useLocalSearchParams<{ autorun?: string }>();
  const autoStarted = useRef(false);
  useEffect(() => {
    if (autorun === '1' && !autoStarted.current) {
      autoStarted.current = true;
      const t = setTimeout(() => void start(), 0);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [autorun]);

  return (
    <Screen edges={['left', 'right', 'bottom']}>
      <AppText muted>
        Runs the Phase 3 checks with expo-sqlite, expo-file-system, Zod and Intl on this phone, using throwaway test
        files only. Your Aurum data is not opened.
      </AppText>
      <Button label={running ? 'Running…' : 'Run self-test'} loading={running} onPress={() => void start()} />

      {progress.map((r) => (
        <Card key={r.id}>
          <AppText variant="label" color={r.ok ? colors.text : colors.danger}>
            {r.ok ? 'PASS' : 'FAIL'} · {r.id}. {r.name}
          </AppText>
          <Text selectable style={[typography.caption, { color: colors.textMuted }]}>
            {JSON.stringify(r.details)}
          </Text>
        </Card>
      ))}

      {report ? (
        <Card>
          <AppText variant="label">
            {report.failed === 0 ? `All ${report.passed} checks passed` : `${report.failed} check(s) failed`} ·{' '}
            {report.durationMs} ms
          </AppText>
          <AppText variant="caption" muted>
            Long-press to select and copy the full report:
          </AppText>
          <Text selectable style={[typography.caption, { color: colors.text }]}>
            {JSON.stringify(report)}
          </Text>
        </Card>
      ) : null}
    </Screen>
  );
}
