import { PhasePlaceholder } from '@/components/PhasePlaceholder';

export default function MoodScreen() {
  return (
    <PhasePlaceholder
      title="Mood"
      phase={6}
      summary="Manual mood check-in, camera capture (no emotion detection), history, weekly overview and insights."
    />
  );
}
