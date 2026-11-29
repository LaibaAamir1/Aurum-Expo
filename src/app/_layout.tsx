import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useEffect } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Provider } from 'react-redux';

import { DatabaseGate } from '@/core/db/react/DatabaseGate';
import { SessionProvider } from '@/core/session/SessionProvider';
import { store } from '@/store';
import { useAppSelector } from '@/store/hooks';
import { ThemeProvider, useTheme } from '@/theme/ThemeProvider';

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <Provider store={store}>
          <ThemeProvider>
            <DatabaseGate>
              <SessionProvider>
                <RootNavigator />
              </SessionProvider>
            </DatabaseGate>
          </ThemeProvider>
        </Provider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

/**
 * Route guard: the (unlocked) group exists only while a profile session is active.
 * Lock / switch / auto-lock flips the guard and Expo Router returns to (locked).
 */
function RootNavigator() {
  const isUnlocked = useAppSelector((s) => s.auth.status === 'unlocked');
  const { colors, scheme } = useTheme();

  useEffect(() => {
    SystemUI.setBackgroundColorAsync(colors.background).catch(() => undefined);
  }, [colors.background]);

  return (
    <>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
        <Stack.Protected guard={!isUnlocked}>
          <Stack.Screen name="(locked)" />
        </Stack.Protected>
        <Stack.Protected guard={isUnlocked}>
          <Stack.Screen name="(unlocked)" />
        </Stack.Protected>
        {/* Development-only database self-test (D9). Its implementation is not bundled in release builds. */}
        <Stack.Protected guard={__DEV__}>
          <Stack.Screen name="dev-db-self-test" options={{ headerShown: true, title: 'Database self-test' }} />
        </Stack.Protected>
      </Stack>
    </>
  );
}
