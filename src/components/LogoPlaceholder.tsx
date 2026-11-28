import { View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';

import { AppText } from './AppText';

/**
 * BRANDING PENDING — a labeled empty box, intentionally NOT a logo design.
 * Replaced by the original Aurum logo when the owner supplies it.
 */
export function LogoPlaceholder({ size = 96 }: { size?: number }) {
  const { colors, radii } = useTheme();
  return (
    <View
      accessibilityLabel="Logo placeholder, branding pending"
      style={{
        width: size,
        height: size,
        borderRadius: radii.lg,
        borderWidth: 2,
        borderStyle: 'dashed',
        borderColor: colors.placeholderMark,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <AppText variant="caption" muted style={{ textAlign: 'center' }}>
        logo{'\n'}pending
      </AppText>
    </View>
  );
}
