import { router } from 'expo-router';
import { View } from 'react-native';

import { AppText, Button, Card, LogoPlaceholder, Screen } from '@/components';
import { useAppDispatch } from '@/store/hooks';
import { devShellPreviewEntered } from '@/store/slices/authSlice';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * Locked entry point. In Phase 5 this becomes the profile picker / first-profile
 * setup with PIN and fingerprint unlock.
 */
export default function WelcomeScreen() {
  const dispatch = useAppDispatch();
  const { spacing } = useTheme();

  return (
    <Screen>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.lg }}>
        <LogoPlaceholder />
        <AppText variant="display" accessibilityRole="header">
          Aurum
        </AppText>
        <AppText muted style={{ textAlign: 'center' }}>
          Foundation build. Profiles, PIN and fingerprint unlock arrive in Phase 5.
        </AppText>
      </View>

      {__DEV__ ? (
        <Card>
          <AppText variant="label">Developer preview</AppText>
          <AppText variant="caption" muted>
            Opens the app shell without a profile so navigation and theming can be reviewed.
            Available only in development builds; removed when real unlock lands in Phase 5.
          </AppText>
          <Button
            label="Open app shell (dev only)"
            variant="secondary"
            onPress={() => dispatch(devShellPreviewEntered())}
          />
          <AppText variant="caption" muted>
            The database self-test checks SQLite, file operations, Zod and time zones on this phone using throwaway test
            files only.
          </AppText>
          <Button label="Run database self-test (dev only)" variant="secondary" onPress={() => router.push('/dev-db-self-test')} />
        </Card>
      ) : null}
    </Screen>
  );
}
