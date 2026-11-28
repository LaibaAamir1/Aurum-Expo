import { View } from 'react-native';

import { AppText, Button, Card, Screen } from '@/components';
import { sessionEnded } from '@/store/actions';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { colorSchemePreferenceChanged, type ColorSchemePreference } from '@/store/slices/uiSlice';
import { useTheme } from '@/theme/ThemeProvider';

const SCHEMES: { value: ColorSchemePreference; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

export default function MoreScreen() {
  const dispatch = useAppDispatch();
  const devPreview = useAppSelector((s) => s.auth.devPreview);
  const preference = useAppSelector((s) => s.ui.colorSchemePreference);
  const { spacing } = useTheme();

  return (
    <Screen edges={['top', 'left', 'right']}>
      <AppText variant="title" accessibilityRole="header">
        More
      </AppText>

      <Card>
        <AppText variant="label">Coming in later phases</AppText>
        <AppText muted>
          Time capsules, trusted contacts, challenges, wins and profile settings (Phases 5–7).
        </AppText>
      </Card>

      <Card>
        <AppText variant="label">Appearance</AppText>
        <View style={{ flexDirection: 'row', gap: spacing.sm }} accessibilityRole="radiogroup">
          {SCHEMES.map((s) => (
            <View key={s.value} style={{ flex: 1 }}>
              <Button
                label={s.label}
                variant={preference === s.value ? 'primary' : 'secondary'}
                accessibilityRole="radio"
                accessibilityState={{ checked: preference === s.value }}
                onPress={() => dispatch(colorSchemePreferenceChanged(s.value))}
              />
            </View>
          ))}
        </View>
      </Card>

      <Button
        label={devPreview ? 'End developer preview' : 'Lock'}
        variant="secondary"
        onPress={() => dispatch(sessionEnded())}
      />
    </Screen>
  );
}
