import { PhasePlaceholder } from '@/components/PhasePlaceholder';

export default function JournalScreen() {
  return (
    <PhasePlaceholder
      title="Journal"
      phase={7}
      summary="Encrypted journal entries: create, edit, delete and history."
    />
  );
}
