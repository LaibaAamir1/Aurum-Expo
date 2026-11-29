/**
 * Achievements derived only from the profile's real records (no invented content).
 */
export type AchievementInput = { checkIns: number; streak: number; journalEntries: number; capsules: number; wins: number; challengesCompleted: number };

export type Achievement = { id: string; title: string; detail: string; earned: boolean; progress: string };

export function achievements(i: AchievementInput): Achievement[] {
  const a = (id: string, title: string, detail: string, value: number, target: number): Achievement => ({
    id,
    title,
    detail,
    earned: value >= target,
    progress: `${Math.min(value, target)} / ${target}`,
  });
  return [
    a('first-check-in', 'First check-in', 'Record your first mood', i.checkIns, 1),
    a('streak-3', 'Three days in a row', 'Check in three days running', i.streak, 3),
    a('streak-7', 'A whole week', 'Check in seven days running', i.streak, 7),
    a('check-ins-30', 'Thirty check-ins', 'Thirty moods recorded', i.checkIns, 30),
    a('first-journal', 'First page', 'Write your first journal entry', i.journalEntries, 1),
    a('first-capsule', 'Note to the future', 'Seal your first time capsule', i.capsules, 1),
    a('first-win', 'Celebrate', 'Add your first win', i.wins, 1),
    a('first-challenge', 'Step taken', 'Complete your first challenge', i.challengesCompleted, 1),
  ];
}
