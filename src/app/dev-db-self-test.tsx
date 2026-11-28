import type { ComponentType } from 'react';

import { EmptyState, Screen } from '@/components';

/**
 * Route shell for the development-only database self-test (D9).
 * In release builds `__DEV__` is the constant `false`, so Metro removes the require()
 * and the self-test code is not included (checked by `npm run verify:bundle`).
 */
const SelfTest: ComponentType | null = __DEV__
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require('@/dev/dbSelfTest/SelfTestScreen') as { default: ComponentType }).default
  : null;

export default function DevDbSelfTestRoute() {
  if (SelfTest) return <SelfTest />;
  return (
    <Screen>
      <EmptyState title="Not available" message="The database self-test exists only in development builds." />
    </Screen>
  );
}
