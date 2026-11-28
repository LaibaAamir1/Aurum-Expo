import type { ReactNode } from 'react';
import { View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';

import { AppText } from './AppText';

type Props = {
  title: string;
  message?: string;
  action?: ReactNode;
};

export function EmptyState({ title, message, action }: Props) {
  const { spacing } = useTheme();
  return (
    <View
      accessibilityRole="summary"
      style={{ alignItems: 'center', justifyContent: 'center', padding: spacing.xl, gap: spacing.sm }}
    >
      <AppText variant="subtitle" style={{ textAlign: 'center' }}>
        {title}
      </AppText>
      {message ? (
        <AppText muted style={{ textAlign: 'center' }}>
          {message}
        </AppText>
      ) : null}
      {action}
    </View>
  );
}
