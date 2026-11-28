import { router } from 'expo-router';

import { Button, EmptyState, Screen } from '@/components';

export default function NotFoundScreen() {
  return (
    <Screen>
      <EmptyState
        title="Screen not found"
        message="This link doesn't match any screen in Aurum."
        action={<Button label="Go back" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} />}
      />
    </Screen>
  );
}
