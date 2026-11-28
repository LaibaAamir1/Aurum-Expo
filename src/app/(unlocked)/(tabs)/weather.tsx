import { PhasePlaceholder } from '@/components/PhasePlaceholder';

export default function WeatherScreen() {
  return (
    <PhasePlaceholder
      title="Weather"
      phase={7}
      summary="Current conditions, next 24 hours and 7-day forecast, with an offline cache."
    />
  );
}
