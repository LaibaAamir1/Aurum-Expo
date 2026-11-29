import { useLocalSearchParams } from 'expo-router';

import { CheckInFlow } from '@/features/mood/CheckInFlow';

export default function CheckInRoute() {
  const { source } = useLocalSearchParams<{ source?: string }>();
  return <CheckInFlow source={source === 'camera' ? 'camera' : 'manual'} />;
}
