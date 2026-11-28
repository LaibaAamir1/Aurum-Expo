import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';

import { useTheme } from '@/theme/ThemeProvider';

type Props = {
  children: ReactNode;
  /** Scrollable content (default). Set false for screens that manage their own lists. */
  scroll?: boolean;
  /** Safe-area edges to pad. Tab screens omit 'bottom' because the tab bar handles it. */
  edges?: Edge[];
};

/** Base screen: safe areas, theme background, keyboard avoidance, responsive padding. */
export function Screen({ children, scroll = true, edges = ['top', 'left', 'right', 'bottom'] }: Props) {
  const { colors, spacing } = useTheme();
  const contentStyle = { padding: spacing.lg, gap: spacing.lg };

  return (
    <SafeAreaView edges={edges} style={[styles.flex, { backgroundColor: colors.background }]}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {scroll ? (
          <ScrollView
            contentContainerStyle={[styles.grow, contentStyle]}
            keyboardShouldPersistTaps="handled"
          >
            {children}
          </ScrollView>
        ) : (
          <View style={[styles.flex, contentStyle]}>{children}</View>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  grow: { flexGrow: 1 },
});
