import { PhasePlaceholder } from '@/components/PhasePlaceholder';

export default function HomeScreen() {
  return (
    <PhasePlaceholder
      title="Home"
      phase={6}
      summary="Dashboard: today's mood, weather summary, streak, weekly chart, current challenge, recent wins and next capsule."
    />
  );
}
