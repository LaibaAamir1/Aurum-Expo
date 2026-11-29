import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, ScrollView, View } from 'react-native';

import { AppText, Button, Chip, ErrorView, Header, LoadingView, MoodFace, Scale, Screen, TextField } from '@/components';
import { ACTIVE_MOODS, ACTIVE_TAGS, moodById } from '@/config/mood.config';
import { useActiveSession, type ActiveSession } from '@/core/session/SessionProvider';
import { instantToWallClock, instantToWallClockFixed, isValidTimeZone, offsetMinutesAt } from '@/core/time/zonedTime';
import { useSessionQuery } from '@/hooks/useSessionQuery';
import { useTheme } from '@/theme/ThemeProvider';

const pad = (n: number) => String(n).padStart(2, '0');
const fmtOffset = (m: number) => `UTC${m >= 0 ? '+' : '-'}${pad(Math.floor(Math.abs(m) / 60))}:${pad(Math.abs(m) % 60)}`;

/**
 * Edit a mood check-in. Date/time is edited as wall-clock time in the entry's ORIGINAL zone
 * (rule: recorded_at ≤ now + 5 min; DST gap rejected; overlap → earlier instant).
 */
export default function EditMoodEntry() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useSessionQuery((repos) => repos.mood.getById(id ?? ''), ['mood_entry'], [id]);
  if (q.loading && !q.data) return <LoadingView />;
  if (!q.data) return <ErrorView message="This check-in no longer exists." onRetry={() => router.back()} />;
  // Keyed by id: form state initializes once from the stored entry.
  return <MoodEditor key={q.data.id} entry={q.data} />;
}

type Entry = NonNullable<Awaited<ReturnType<ActiveSession['repos']['mood']['getById']>>>;

function MoodEditor({ entry }: { entry: Entry }) {
  const session = useActiveSession();
  const { colors, spacing } = useTheme();
  const initialWall = (() => {
    const tz = entry.payload.recordedTzName;
    return isValidTimeZone(tz) ? instantToWallClock(entry.recordedAt, tz) : instantToWallClockFixed(entry.recordedAt, entry.recordedTzOffsetMin);
  })();
  const [moodId, setMoodId] = useState<string>(entry.payload.moodId);
  const [intensity, setIntensity] = useState<number | undefined>(entry.payload.intensity);
  const [tags, setTags] = useState<string[]>(entry.payload.tagIds);
  const [note, setNote] = useState(entry.payload.note ?? '');
  const [date, setDate] = useState(`${initialWall.year}-${pad(initialWall.month)}-${pad(initialWall.day)}`);
  const [time, setTime] = useState(`${pad(initialWall.hour)}:${pad(initialWall.minute)}`);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    const tm = /^(\d{2}):(\d{2})$/.exec(time);
    if (!dm || !tm) return setError('Use the date format YYYY-MM-DD and time HH:MM.');
    setBusy(true);
    setError(null);
    try {
      await session.db.write(async (tx) => {
        const r = session.repos.with(tx);
        await r.mood.update(entry.id, {
          payload: {
            moodId: moodId ?? entry.payload.moodId,
            ...(intensity !== undefined ? { intensity } : {}),
            tagIds: tags,
            ...(note.trim() ? { note: note.trim() } : {}),
            recordedTzName: entry.payload.recordedTzName, // the original zone is never changed
          },
        });
        await r.mood.editRecordedTime(entry.id, {
          year: Number(dm[1]),
          month: Number(dm[2]),
          day: Number(dm[3]),
          hour: Number(tm[1]),
          minute: Number(tm[2]),
        });
      });
      router.back();
    } catch (e) {
      const code = (e as { issues?: { code: string }[] }).issues?.[0]?.code;
      setError(
        code === 'too_far_in_future'
          ? 'That time is in the future. You can choose any past time (up to 5 minutes ahead).'
          : code === 'nonexistent_local_time'
            ? 'That time doesn’t exist on that day in this time zone (clocks moved forward).'
            : code === 'invalid_date'
              ? 'That date doesn’t exist.'
              : 'The check-in could not be saved.',
      );
    } finally {
      setBusy(false);
    }
  };

  const remove = () =>
    Alert.alert('Delete this check-in?', 'It will be permanently deleted.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => void session.repos.mood.delete(entry.id).then(() => router.back()),
      },
    ]);

  const tz = entry.payload.recordedTzName;
  const zoneNote = isValidTimeZone(tz) ? `${tz} (${fmtOffset(offsetMinutesAt(entry.recordedAt, tz))})` : `fixed offset ${fmtOffset(entry.recordedTzOffsetMin)}`;

  return (
    <Screen>
      <Header title="Edit check-in" />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.md }}>
        {[...ACTIVE_MOODS, ...(moodById(entry.payload.moodId)?.retired ? [moodById(entry.payload.moodId)!] : [])].map((m) => (
          <Pressable key={m.id} accessibilityRole="radio" accessibilityState={{ selected: m.id === moodId }} accessibilityLabel={m.label} onPress={() => setMoodId(m.id)} style={{ alignItems: 'center', gap: spacing.xs, padding: spacing.xs, borderRadius: 16, borderWidth: 2, borderColor: m.id === moodId ? colors.primary : 'transparent' }}>
            <MoodFace moodId={m.id} size={52} />
            <AppText variant="caption">{m.label}</AppText>
          </Pressable>
        ))}
      </ScrollView>
      <Scale label="Intensity" value={intensity} onChange={setIntensity} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
        {ACTIVE_TAGS.map((t) => (
          <Chip key={t.id} label={t.label} selected={tags.includes(t.id)} onPress={() => setTags(tags.includes(t.id) ? tags.filter((x) => x !== t.id) : [...tags, t.id])} />
        ))}
      </View>
      <TextField label="Note" multiline value={note} onChangeText={setNote} maxLength={5000} />
      <View style={{ flexDirection: 'row', gap: spacing.md }}>
        <View style={{ flex: 1 }}>
          <TextField label="Date" value={date} onChangeText={setDate} placeholder="YYYY-MM-DD" keyboardType="numbers-and-punctuation" />
        </View>
        <View style={{ flex: 1 }}>
          <TextField label="Time" value={time} onChangeText={setTime} placeholder="HH:MM" keyboardType="numbers-and-punctuation" />
        </View>
      </View>
      <AppText variant="caption" muted>
        Time is shown in the zone where you recorded it: {zoneNote}.
      </AppText>
      {error ? (
        <AppText color={colors.danger} accessibilityRole="alert">
          {error}
        </AppText>
      ) : null}
      <Button label="Save changes" loading={busy} onPress={() => void save()} />
      <Button label="Delete check-in" variant="danger" disabled={busy} onPress={remove} />
    </Screen>
  );
}
