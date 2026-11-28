/// <reference types="node" />
import { act, renderHook, waitFor } from '@testing-library/react-native';

import { createTestProfile, KARACHI, openTestDb, sessionFor, type TestEnv } from '@/core/db/testing/harness';
import { offsetMinutesAt } from '@/core/time/zonedTime';
import { useLiveQuery } from '@/hooks/useLiveQuery';

/**
 * Immediate UI updates (M7): the hook re-runs after every committed transaction touching its
 * tables for its profile, never after a rollback, and cleans up its subscription.
 */
let env: TestEnv;
let aId: string;
let bId: string;
beforeEach(async () => {
  env = await openTestDb();
  aId = (await createTestProfile(env, 'Alice')).id;
  bId = (await createTestProfile(env, 'Bob')).id;
});
afterEach(() => env.cleanup());

const moodInput = () => {
  const at = env.clock.now() - 1000;
  return { recordedAt: at, recordedTzOffsetMin: offsetMinutesAt(at, KARACHI), source: 'manual' as const, payload: { moodId: 'ok', tagIds: [], recordedTzName: KARACHI } };
};

async function renderMoodList(profileId: string, runs: { n: number }) {
  const { repos } = sessionFor(env, profileId);
  const hook = await renderHook(() =>
    useLiveQuery(
      async () => {
        runs.n++;
        return (await repos.mood.list()).items.map((m) => m.payload.moodId);
      },
      { bus: env.db.bus, tables: ['mood_entry'], profileId },
      [profileId],
    ),
  );
  return { ...hook, repos };
}

it('updates automatically after INSERT, UPDATE and DELETE — no refresh call', async () => {
  const runs = { n: 0 };
  const { result, repos } = await renderMoodList(aId, runs);
  await waitFor(() => expect(result.current.data).toEqual([]));

  let id = '';
  await act(async () => {
    id = (await repos.mood.insert(moodInput())).id;
  });
  await waitFor(() => expect(result.current.data).toEqual(['ok']));

  await act(async () => {
    await repos.mood.update(id, { payload: { moodId: 'great', tagIds: [], recordedTzName: KARACHI } });
  });
  await waitFor(() => expect(result.current.data).toEqual(['great']));

  await act(async () => {
    await repos.mood.delete(id);
  });
  await waitFor(() => expect(result.current.data).toEqual([]));
});

it('does NOT re-run after a rolled-back transaction', async () => {
  const runs = { n: 0 };
  const { result, repos } = await renderMoodList(aId, runs);
  await waitFor(() => expect(result.current.loading).toBe(false));
  const before = runs.n;
  await act(async () => {
    await env.db
      .write(async (tx) => {
        await repos.with(tx).mood.insert(moodInput());
        throw new Error('rollback');
      })
      .catch(() => undefined);
  });
  await new Promise((r) => setTimeout(r, 30));
  expect(runs.n).toBe(before);
  expect(result.current.data).toEqual([]);
});

it('ignores other profiles and other tables', async () => {
  const runs = { n: 0 };
  const { result } = await renderMoodList(aId, runs);
  await waitFor(() => expect(result.current.loading).toBe(false));
  const before = runs.n;
  const b = sessionFor(env, bId);
  await act(async () => {
    await b.repos.mood.insert(moodInput()); // other profile
    await sessionFor(env, aId).repos.wins.insert({ occurredAt: env.clock.now(), payload: { title: 'w' } }); // other table
  });
  await new Promise((r) => setTimeout(r, 30));
  expect(runs.n).toBe(before);
  expect(result.current.data).toEqual([]);
});

it('unsubscribes on unmount (listener count returns to baseline) and switching profile resets data', async () => {
  const baseline = env.db.bus.listenerCount;
  const runs = { n: 0 };
  const a = sessionFor(env, aId);
  await a.repos.mood.insert(moodInput());
  let current = aId;
  const hook = await renderHook(() =>
    useLiveQuery(
      async () => (await sessionFor(env, current).repos.mood.list()).items.length,
      { bus: env.db.bus, tables: ['mood_entry'], profileId: current },
      [current],
    ),
  );
  await waitFor(() => expect(hook.result.current.data).toBe(1));
  expect(env.db.bus.listenerCount).toBe(baseline + 1);
  current = bId;
  await hook.rerender({});
  await waitFor(() => expect(hook.result.current.data).toBe(0));
  expect(env.db.bus.listenerCount).toBe(baseline + 1); // replaced, not duplicated
  await hook.unmount();
  expect(env.db.bus.listenerCount).toBe(baseline);
  void runs;
});

it('coalesces bursts: many commits → bounded re-runs, final data correct', async () => {
  const runs = { n: 0 };
  const { result, repos } = await renderMoodList(aId, runs);
  await waitFor(() => expect(result.current.loading).toBe(false));
  const before = runs.n;
  await act(async () => {
    await Promise.all(Array.from({ length: 10 }, () => repos.mood.insert(moodInput())));
  });
  await waitFor(() => expect(result.current.data).toHaveLength(10));
  expect(runs.n - before).toBeLessThanOrEqual(10);
});
