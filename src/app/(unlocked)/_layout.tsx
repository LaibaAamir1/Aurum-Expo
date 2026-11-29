import { Stack } from 'expo-router';

import { useTheme } from '@/theme/ThemeProvider';

export default function UnlockedLayout() {
  const { colors } = useTheme();
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }} />;
}
