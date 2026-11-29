import { levelProgress } from '../progress';

const levels = [
  { id: 'l2', levelNumber: 2, title: 'L2', description: '' },
  { id: 'l1', levelNumber: 1, title: 'L1', description: '' },
];
const challenges = [
  { id: 'a', levelId: 'l1', title: 'A', description: '', sortOrder: 1 },
  { id: 'b', levelId: 'l1', title: 'B', description: '', sortOrder: 0 },
  { id: 'c', levelId: 'l2', title: 'C', description: '', sortOrder: 0 },
];

it('level 1 is always unlocked; level 2 unlocks only when level 1 is complete', () => {
  const none = levelProgress(levels, challenges, new Set());
  expect(none.map((l) => [l.level.id, l.unlocked, l.completed, l.total])).toEqual([
    ['l1', true, 0, 2],
    ['l2', false, 0, 1],
  ]);
  expect(none[0]?.challenges.map((c) => c.id)).toEqual(['b', 'a']);
  expect(levelProgress(levels, challenges, new Set(['a']))[1]?.unlocked).toBe(false);
  expect(levelProgress(levels, challenges, new Set(['a', 'b']))[1]?.unlocked).toBe(true);
});

it('empty catalog → no levels (nothing invented)', () => {
  expect(levelProgress([], [], new Set())).toEqual([]);
});
