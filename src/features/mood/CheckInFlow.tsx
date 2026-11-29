import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { AppText, Button, Chip, Header, MoodFace, Scale, Screen, TextField } from '@/components';
import { ACTIVE_MOODS, ACTIVE_TAGS, moodById, tagById } from '@/config/mood.config';
import { useActiveSession } from '@/core/session/SessionProvider';
import { deviceTimeZone, offsetMinutesAt } from '@/core/time/zonedTime';
import { useTheme } from '@/theme/ThemeProvider';

type Draft = { moodId: string; intensity?: number; tagIds: string[]; note: string };

/**
 * Mood check-in: pick a mood (large face + name) → optional intensity, tags, note → review → save.
 * `source: 'camera'` when it follows the camera capture. The camera never detects emotions:
 * the user always chooses and confirms the mood here.
 */
export function CheckInFlow({ source }: { source: 'manual' | 'camera' }) {
  const session = useActiveSession();
  const { colors, spacing, radii } = useTheme();
  const [step, setStep] = useState<'mood' | 'details' | 'review'>('mood');
  const [draft, setDraft] = useState<Draft>({ moodId: ACTIVE_MOODS[1]?.id ?? ACTIVE_MOODS[0]!.id, tagIds: [], note: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mood = moodById(draft.moodId)!;

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const now = Date.now();
      const tz = deviceTimeZone() ?? 'UTC';
      await session.repos.mood.insert({
        recordedAt: now,
        recordedTzOffsetMin: offsetMinutesAt(now, tz),
        source,
        payload: {
          moodId: draft.moodId,
          ...(draft.intensity !== undefined ? { intensity: draft.intensity } : {}),
          tagIds: draft.tagIds,
          ...(draft.note.trim() ? { note: draft.note.trim() } : {}),
          recordedTzName: tz,
        },
      });
      router.dismissTo('/');
    } catch {
      setError('Your check-in could not be saved. Please try again.');
      setSaving(false);
    }
  };

  return (
    <Screen>
      <Header title={step === 'review' ? 'Review your check-in' : 'How are you feeling?'} />
      {source === 'camera' ? (
        <View style={{ backgroundColor: colors.pastel.sky, borderRadius: radii.md, padding: spacing.md }}>
          <AppText variant="caption">
            Photo taken. Aurum does not detect emotions from your face — please choose and confirm your mood yourself.
          </AppText>
        </View>
      ) : null}

      {step === 'mood' ? (
        <View style={{ gap: spacing.xl }}>
          <View style={{ alignItems: 'center', gap: spacing.md, backgroundColor: colors.pastel[mood.pastel], borderRadius: radii.xl, paddingVertical: spacing.xxl }}>
            <MoodFace moodId={mood.id} size={140} />
            <AppText variant="display" accessibilityLiveRegion="polite">
              {mood.label}
            </AppText>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.md, paddingHorizontal: spacing.xs }}>
            {ACTIVE_MOODS.map((m) => (
              <Pressable
                key={m.id}
                accessibilityRole="radio"
                accessibilityState={{ selected: m.id === draft.moodId }}
                accessibilityLabel={m.label}
                onPress={() => setDraft({ ...draft, moodId: m.id })}
                style={{ alignItems: 'center', gap: spacing.xs, padding: spacing.xs, borderRadius: radii.lg, borderWidth: 2, borderColor: m.id === draft.moodId ? colors.primary : 'transparent' }}
              >
                <MoodFace moodId={m.id} size={56} />
                <AppText variant="caption">{m.label}</AppText>
              </Pressable>
            ))}
          </ScrollView>
          <Button label="Continue" onPress={() => setStep('details')} />
        </View>
      ) : null}

      {step === 'details' ? (
        <View style={{ gap: spacing.lg }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
            <MoodFace moodId={mood.id} size={48} />
            <AppText variant="subtitle">{mood.label}</AppText>
          </View>
          <View style={{ gap: spacing.sm }}>
            <AppText variant="label">How strong is it? (optional)</AppText>
            <Scale label="Intensity" value={draft.intensity} onChange={(intensity) => setDraft({ ...draft, intensity })} />
          </View>
          <View style={{ gap: spacing.sm }}>
            <AppText variant="label">What&apos;s influencing it? (optional)</AppText>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
              {ACTIVE_TAGS.map((t) => (
                <Chip
                  key={t.id}
                  label={t.label}
                  selected={draft.tagIds.includes(t.id)}
                  onPress={() =>
                    setDraft({ ...draft, tagIds: draft.tagIds.includes(t.id) ? draft.tagIds.filter((x) => x !== t.id) : [...draft.tagIds, t.id] })
                  }
                />
              ))}
            </View>
          </View>
          <TextField label="Note (optional)" multiline value={draft.note} onChangeText={(note) => setDraft({ ...draft, note })} maxLength={5000} />
          <Button label="Review" onPress={() => setStep('review')} />
          <Button label="Back" variant="secondary" onPress={() => setStep('mood')} />
        </View>
      ) : null}

      {step === 'review' ? (
        <View style={{ gap: spacing.lg }}>
          <View style={{ backgroundColor: colors.pastel[mood.pastel], borderRadius: radii.xl, padding: spacing.xl, alignItems: 'center', gap: spacing.sm }}>
            <MoodFace moodId={mood.id} size={88} />
            <AppText variant="title">{mood.label}</AppText>
            {draft.intensity ? <AppText muted>Intensity {draft.intensity} of 5</AppText> : null}
            {draft.tagIds.length ? <AppText muted>{draft.tagIds.map((t) => tagById(t)?.label ?? t).join(' · ')}</AppText> : null}
            {draft.note.trim() ? <AppText style={{ textAlign: 'center' }}>“{draft.note.trim()}”</AppText> : null}
          </View>
          {error ? (
            <AppText color={colors.danger} accessibilityRole="alert">
              {error}
            </AppText>
          ) : null}
          <Button label="Save check-in" loading={saving} onPress={() => void save()} />
          <Button label="Edit" variant="secondary" disabled={saving} onPress={() => setStep('details')} />
        </View>
      ) : null}
    </Screen>
  );
}
