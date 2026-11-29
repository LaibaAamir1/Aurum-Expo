import Ionicons from '@expo/vector-icons/Ionicons';
import { Redirect, router } from 'expo-router';
import { Pressable, View } from 'react-native';

import { AppText, Button, ErrorView, LoadingView, LogoPlaceholder, Screen } from '@/components';
import { useSessionContext } from '@/core/session/SessionProvider';
import { useLiveQuery } from '@/hooks/useLiveQuery';
import { useTheme } from '@/theme/ThemeProvider';

/** Profile picker. First launch (no profiles) → onboarding. Only non-secret fields are shown. */
export default function ProfilePicker() {
  const { auth, db } = useSessionContext();
  const { colors, spacing, radii } = useTheme();
  const profiles = useLiveQuery(() => auth.listProfiles(), { bus: db.bus, tables: ['profiles'], profileId: null }, [auth]);

  if (profiles.loading) return <LoadingView label="Opening Aurum…" />;
  if (profiles.error) return <ErrorView message="Profiles could not be loaded." />;
  if (profiles.data && profiles.data.length === 0) return <Redirect href="/onboarding" />;

  return (
    <Screen>
      <View style={{ alignItems: 'center', gap: spacing.md, paddingTop: spacing.xl }}>
        <LogoPlaceholder size={88} />
        <AppText variant="display" accessibilityRole="header">
          Aurum
        </AppText>
        <AppText muted>Who&apos;s here?</AppText>
      </View>
      <View style={{ gap: spacing.md }}>
        {profiles.data?.map((p) => (
          <Pressable
            key={p.id}
            accessibilityRole="button"
            accessibilityLabel={`Open ${p.displayName}`}
            onPress={() => router.push({ pathname: '/unlock/[id]', params: { id: p.id } })}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: spacing.md,
              padding: spacing.lg,
              borderRadius: radii.lg,
              backgroundColor: pressed ? colors.sageSoft : colors.surface,
              borderWidth: 1,
              borderColor: colors.border,
            })}
          >
            <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: colors.sageSoft, alignItems: 'center', justifyContent: 'center' }}>
              <AppText variant="subtitle" color={colors.primary}>
                {[...p.displayName][0]?.toUpperCase()}
              </AppText>
            </View>
            <View style={{ flex: 1 }}>
              <AppText variant="subtitle">{p.displayName}</AppText>
              <AppText variant="caption" muted>
                {p.biometricEnabled ? 'PIN or fingerprint' : 'PIN'}
              </AppText>
            </View>
            <Ionicons name="chevron-forward" size={22} color={colors.textMuted} />
          </Pressable>
        ))}
      </View>
      <Button label="Add a profile" variant="secondary" onPress={() => router.push('/create-profile')} />
      {__DEV__ ? (
        <Button label="Run database self-test (dev only)" variant="secondary" onPress={() => router.push('/dev-db-self-test')} />
      ) : null}
    </Screen>
  );
}
