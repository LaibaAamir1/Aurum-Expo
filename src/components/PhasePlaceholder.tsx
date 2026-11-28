import { AppText } from './AppText';
import { EmptyState } from './EmptyState';
import { Screen } from './Screen';

/**
 * Honest placeholder for a tab whose feature is scheduled for a later phase.
 * It states that the feature is not built yet; it never shows mock data.
 */
export function PhasePlaceholder({ title, phase, summary }: { title: string; phase: number; summary: string }) {
  return (
    <Screen edges={['top', 'left', 'right']}>
      <AppText variant="title" accessibilityRole="header">
        {title}
      </AppText>
      <EmptyState title={`Not built yet — Phase ${phase}`} message={summary} />
    </Screen>
  );
}
