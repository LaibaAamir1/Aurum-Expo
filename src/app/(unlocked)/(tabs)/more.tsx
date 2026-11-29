import Ionicons from '@expo/vector-icons/Ionicons';
import { router, type Href } from 'expo-router';
import { Pressable, View } from 'react-native';

import { AppText, Button, Screen } from '@/components';
import { useSessionContext } from '@/core/session/SessionProvider';
import { useTheme } from '@/theme/ThemeProvider';

const ITEMS: { label: string; icon: React.ComponentProps<typeof Ionicons>['name']; href: Href; tint: 'butter' | 'mint' | 'lavender' | 'peach' | 'sky' | 'rose' }[] = [
  { label: 'Time capsules', icon: 'hourglass-outline', href: '/capsules', tint: 'lavender' },
  { label: 'Wins & achievements', icon: 'trophy-outline', href: '/wins', tint: 'butter' },
  { label: 'Challenges', icon: 'flag-outline', href: '/challenges', tint: 'mint' },
  { label: 'Trusted Circle', icon: 'people-outline', href: '/trusted-circle', tint: 'peach' },
  { label: 'Profile & security', icon: 'shield-checkmark-outline', href: '/settings', tint: 'sky' },
];

export default function More() {
  const { end } = useSessionContext();
  const { colors, spacing, radii } = useTheme();
  return (
    <Screen edges={['top', 'left', 'right']}>
      <AppText variant="title" accessibilityRole="header">
        More
      </AppText>
      <View style={{ gap: spacing.md }}>
        {ITEMS.map((i) => (
          <Pressable
            key={i.label}
            accessibilityRole="button"
            accessibilityLabel={i.label}
            onPress={() => router.push(i.href)}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: spacing.md,
              padding: spacing.lg,
              borderRadius: radii.lg,
              backgroundColor: colors.pastel[i.tint],
              opacity: pressed ? 0.85 : 1,
            })}
          >
            <Ionicons name={i.icon} size={24} color={colors.primary} />
            <AppText variant="subtitle" style={{ flex: 1 }}>
              {i.label}
            </AppText>
            <Ionicons name="chevron-forward" size={20} color={colors.textMuted} />
          </Pressable>
        ))}
      </View>
      <Button label="Lock / switch profile" variant="secondary" onPress={end} />
    </Screen>
  );
}
