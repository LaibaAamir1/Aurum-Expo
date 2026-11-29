import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { AppText, Button, LogoPlaceholder, Screen } from '@/components';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * Onboarding — the three original Aurum slides (copy preserved as specified by the owner).
 * BRANDING PENDING: illustrations and the AurumMark are placeholders until the original
 * assets are placed in branding/. Composition: mark, title, message, dots, action.
 */
const SLIDES = [
  { title: 'A private place to land.', body: 'No account. No sign-up.', art: 'Slide 1\nillustration\npending' },
  {
    title: 'Small steps, real wins.',
    body: 'Private-to-public challenges. Compare yourself only with you.',
    art: 'Slide 2\nillustration\npending',
  },
  {
    title: 'It stays on this phone.',
    body: 'Your journal and mood history stay encrypted and private on this phone. Only what you choose to share with your Trusted Circle is sent.',
    art: 'Slide 3\nillustration\npending',
  },
];

export default function Onboarding() {
  const [index, setIndex] = useState(0);
  const { colors, spacing } = useTheme();
  const slide = SLIDES[index]!;
  const last = index === SLIDES.length - 1;

  return (
    <Screen>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.xl }}>
        <LogoPlaceholder size={56} />
        <LogoPlaceholder size={200} label={slide.art} />
        <View style={{ gap: spacing.sm, alignItems: 'center' }}>
          <AppText variant="display" accessibilityRole="header" color={colors.text} style={{ textAlign: 'center' }}>
            {slide.title}
          </AppText>
          <AppText muted style={{ textAlign: 'center' }}>
            {slide.body}
          </AppText>
        </View>
        <View style={{ flexDirection: 'row', gap: spacing.sm }} accessibilityLabel={`Slide ${index + 1} of ${SLIDES.length}`}>
          {SLIDES.map((_, i) => (
            <View key={i} style={{ width: i === index ? 22 : 8, height: 8, borderRadius: 4, backgroundColor: i === index ? colors.accent : colors.sage }} />
          ))}
        </View>
      </View>
      <View style={{ gap: spacing.sm }}>
        <Button label={last ? 'Create my profile' : 'Next'} onPress={() => (last ? router.replace('/create-profile') : setIndex(index + 1))} />
        {index > 0 ? <Button label="Back" variant="secondary" onPress={() => setIndex(index - 1)} /> : null}
      </View>
    </Screen>
  );
}
