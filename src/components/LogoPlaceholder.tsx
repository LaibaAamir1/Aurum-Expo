import { View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';

import { AppText } from './AppText';

/**
 * BRANDING PENDING — labeled placeholder for the original AurumMark / illustrations.
 * Intentionally NOT a logo design. Replaced by the owner's assets from branding/.
 */
export function LogoPlaceholder({ size = 96, label = 'AurumMark\npending' }: { size?: number; label?: string }) {
  const { colors, radii } = useTheme();
  return (
    <View
      accessibilityLabel={`${label.replace('\n', ' ')} (branding placeholder)`}
      style={{
        width: size,
        height: size,
        borderRadius: radii.lg,
        borderWidth: 2,
        borderStyle: 'dashed',
        borderColor: colors.accent,
        backgroundColor: colors.sageSoft,
        alignItems: 'center',
        justifyContent: 'center',
        padding: 6,
      }}
    >
      <AppText variant="caption" muted style={{ textAlign: 'center' }}>
        {label}
      </AppText>
    </View>
  );
}
