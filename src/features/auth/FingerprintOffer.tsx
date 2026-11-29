import Ionicons from '@expo/vector-icons/Ionicons';
import { View } from 'react-native';

import { AppText, Button, LogoPlaceholder } from '@/components';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * "One touch to come back." — original Aurum fingerprint-lock concept (art pending branding).
 * Biometrics are an optional convenience unlock; the PIN always remains available.
 */
export function FingerprintOffer({ busy, error, onEnable, onSkip }: { busy: boolean; error: string | null; onEnable: () => void; onSkip: () => void }) {
  const { colors, spacing } = useTheme();
  return (
    <View style={{ flex: 1, gap: spacing.xl, justifyContent: 'center' }}>
      <View style={{ alignItems: 'center', gap: spacing.lg }}>
        <LogoPlaceholder size={56} />
        <View
          accessibilityLabel="Fingerprint illustration placeholder"
          style={{ width: 168, height: 168, borderRadius: 84, borderWidth: 14, borderColor: colors.sageSoft, alignItems: 'center', justifyContent: 'center' }}
        >
          <Ionicons name="finger-print" size={88} color={colors.primary} />
        </View>
        <AppText variant="display" accessibilityRole="header" style={{ textAlign: 'center' }}>
          One touch to come back.
        </AppText>
        <AppText muted style={{ textAlign: 'center' }}>
          Open this profile with your fingerprint instead of typing your PIN. Your PIN always works too.
        </AppText>
      </View>
      <View style={{ backgroundColor: colors.pastel.butter, borderRadius: 16, padding: spacing.md }}>
        <AppText variant="caption">
          Android can&apos;t tell whose fingerprint it is. Anyone with a fingerprint (or strong face unlock) saved on this
          phone could open this profile with it. Only turn this on if you are the only person registered on this phone.
        </AppText>
      </View>
      {error ? (
        <AppText color={colors.danger} accessibilityRole="alert">
          {error}
        </AppText>
      ) : null}
      <View style={{ gap: spacing.sm }}>
        <Button label="Turn on fingerprint lock" onPress={onEnable} loading={busy} />
        <Button label="Not now" variant="secondary" onPress={onSkip} disabled={busy} />
      </View>
    </View>
  );
}

export const FINGERPRINT_PROMPT = {
  title: 'Unlock Aurum',
  subtitle: 'Use your fingerprint',
  negative: 'Use PIN',
};

export const ENABLE_FINGERPRINT_PROMPT = {
  title: 'Turn on fingerprint lock',
  subtitle: 'Confirm with your fingerprint',
  negative: 'Cancel',
};
