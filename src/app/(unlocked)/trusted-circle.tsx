import { View } from 'react-native';

import { AppText, Header, Screen, TintCard } from '@/components';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * Trusted Circle needs the owner's Firebase project (Anonymous Auth, Firestore, Cloud
 * Messaging) before invitations and support requests can work. Until that configuration
 * exists this screen states so honestly — no buttons that pretend to work.
 */
export default function TrustedCircle() {
  const { colors, spacing } = useTheme();
  return (
    <Screen>
      <Header title="Trusted Circle" />
      <TintCard tint={colors.pastel.peach}>
        <AppText variant="subtitle">Invite people you trust</AppText>
        <AppText>
          Send an invitation link through WhatsApp. When they accept in their own Aurum app, you can ask each other for
          support with one tap.
        </AppText>
      </TintCard>
      <TintCard>
        <AppText variant="label">Not available yet</AppText>
        <AppText variant="caption" muted>
          Trusted Circle needs Aurum&apos;s online service, which hasn&apos;t been set up in this build. Everything else in
          Aurum works offline.
        </AppText>
      </TintCard>
      <View style={{ gap: spacing.xs }}>
        <AppText variant="label">What will be shared</AppText>
        <AppText variant="caption" muted>
          Only invitations, connections and support requests you send. Your journal, mood history and other entries never
          leave this phone.
        </AppText>
      </View>
    </Screen>
  );
}
