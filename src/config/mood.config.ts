import type { MoodPastel } from '@/theme/tokens';

/**
 * Central mood configuration (Phase 1 §5). Saved entries store the stable `id` only, so
 * labels, faces, colors and order can change without touching history. Never delete an id
 * that was used — mark it `retired` instead (hidden from the picker, still renders history).
 */
export type MoodDefinition = {
  id: string;
  label: string;
  /** Large friendly face used as the mood illustration (until custom artwork is supplied). */
  face: string;
  pastel: MoodPastel;
  /** 1 (hardest) … 5 (best). Insights use this, never list position. */
  valence: 1 | 2 | 3 | 4 | 5;
  order: number;
  retired?: boolean;
};

export type MoodTag = { id: string; label: string; order: number; retired?: boolean };

export const MOODS: readonly MoodDefinition[] = [
  { id: 'radiant', label: 'Radiant', face: '😄', pastel: 'butter', valence: 5, order: 1 },
  { id: 'good', label: 'Good', face: '🙂', pastel: 'mint', valence: 4, order: 2 },
  { id: 'okay', label: 'Okay', face: '😐', pastel: 'sky', valence: 3, order: 3 },
  { id: 'low', label: 'Low', face: '😔', pastel: 'lavender', valence: 2, order: 4 },
  { id: 'rough', label: 'Rough', face: '😣', pastel: 'rose', valence: 1, order: 5 },
];

/** Tag used by the dashboard's stress card (counts real check-ins tagged with it). */
export const STRESS_TAG_ID = 'stressed';

export const MOOD_TAGS: readonly MoodTag[] = [
  { id: 'sleep', label: 'Sleep', order: 1 },
  { id: 'work', label: 'Work', order: 2 },
  { id: 'family', label: 'Family', order: 3 },
  { id: 'health', label: 'Health', order: 4 },
  { id: 'social', label: 'Social', order: 5 },
  { id: 'weather', label: 'Weather', order: 6 },
  { id: STRESS_TAG_ID, label: 'Stressed', order: 7 },
  { id: 'calm', label: 'Calm', order: 8 },
];

export const ACTIVE_MOODS = MOODS.filter((m) => !m.retired).sort((a, b) => a.order - b.order);
export const ACTIVE_TAGS = MOOD_TAGS.filter((t) => !t.retired).sort((a, b) => a.order - b.order);

export function moodById(id: string): MoodDefinition | undefined {
  return MOODS.find((m) => m.id === id);
}

export function tagById(id: string): MoodTag | undefined {
  return MOOD_TAGS.find((t) => t.id === id);
}

/** Startup validation: unique ids, valid valence, at least one active mood. Throws on misconfiguration. */
export function validateMoodConfig(moods: readonly MoodDefinition[] = MOODS, tags: readonly MoodTag[] = MOOD_TAGS): void {
  const ids = new Set<string>();
  for (const m of moods) {
    if (ids.has(m.id)) throw new Error(`Duplicate mood id: ${m.id}`);
    ids.add(m.id);
    if (![1, 2, 3, 4, 5].includes(m.valence)) throw new Error(`Invalid valence for ${m.id}`);
  }
  if (!moods.some((m) => !m.retired)) throw new Error('No active moods');
  const tagIds = new Set<string>();
  for (const t of tags) {
    if (tagIds.has(t.id)) throw new Error(`Duplicate tag id: ${t.id}`);
    tagIds.add(t.id);
  }
}
