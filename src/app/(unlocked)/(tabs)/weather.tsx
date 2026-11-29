import * as Location from 'expo-location';
import { useState } from 'react';
import { Linking, Pressable, ScrollView, View } from 'react-native';

import { AppText, Button, EmptyState, LoadingView, Screen, SectionTitle, TextField, TintCard } from '@/components';
import { useActiveSession } from '@/core/session/SessionProvider';
import { weatherLabel } from '@/features/weather/codes';
import { fetchForecast, searchCity, WeatherFetchError, type CityResult } from '@/features/weather/openMeteo';
import { useSessionQuery } from '@/hooks/useSessionQuery';
import { useTheme } from '@/theme/ThemeProvider';

const ago = (ms: number) => {
  const m = Math.round((Date.now() - ms) / 60_000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

export default function WeatherTab() {
  const session = useActiveSession();
  const { colors, spacing, radii } = useTheme();
  const cache = useSessionQuery((repos) => repos.weatherCache.get(), ['weather_cache']);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<CityResult[] | null>(null);

  const load = async (lat: number, lon: number, label?: string) => {
    setBusy(true);
    setError(null);
    try {
      const snap = await fetchForecast(lat, lon, label);
      await session.repos.weatherCache.upsert(snap, Date.now());
      setResults(null);
    } catch (e) {
      setError(e instanceof WeatherFetchError && e.reason === 'offline' ? 'You seem to be offline. Showing the last saved forecast.' : 'Weather couldn’t be loaded right now.');
    } finally {
      setBusy(false);
    }
  };

  const locateMe = async () => {
    setError(null);
    const perm = await Location.requestForegroundPermissionsAsync();
    if (!perm.granted) return setPermissionDenied(true);
    setPermissionDenied(false);
    setBusy(true);
    try {
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Low });
      await load(pos.coords.latitude, pos.coords.longitude, 'Current location');
    } catch {
      setBusy(false);
      setError('Your location couldn’t be determined. Try searching for a city.');
    }
  };

  const search = async () => {
    setError(null);
    try {
      setResults(await searchCity(query));
    } catch {
      setError('City search needs an internet connection.');
    }
  };

  const snap = cache.data?.snapshot;

  return (
    <Screen edges={['top', 'left', 'right']}>
      <AppText variant="title" accessibilityRole="header">
        Weather
      </AppText>
      {cache.loading && !cache.data ? <LoadingView /> : null}

      {snap ? (
        <TintCard tint={colors.pastel.sky}>
          <AppText variant="caption" muted>
            {snap.location.label ?? 'Saved location'} · updated {ago(cache.data!.fetchedAt)}
          </AppText>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
            <AppText style={{ fontSize: 56, lineHeight: 64 }}>{weatherLabel(snap.current.weatherCode).icon}</AppText>
            <View>
              <AppText variant="display">{Math.round(snap.current.temperatureC)}°C</AppText>
              <AppText>{weatherLabel(snap.current.weatherCode).label}</AppText>
            </View>
          </View>
          <AppText variant="caption" muted>
            Feels like {Math.round(snap.current.apparentTemperatureC)}° · Humidity {Math.round(snap.current.humidityPct)}% · Wind {Math.round(snap.current.windSpeedKmh)} km/h
          </AppText>
          <Button
            label="Refresh"
            variant="secondary"
            loading={busy}
            onPress={() => void load(snap.location.latitude, snap.location.longitude, snap.location.label)}
          />
        </TintCard>
      ) : !cache.loading ? (
        <EmptyState title="No forecast yet" message="Use your approximate location or search for a city." />
      ) : null}

      {error ? <AppText color={colors.danger} accessibilityRole="alert">{error}</AppText> : null}

      {snap && snap.hourly.length > 0 ? (
        <>
          <SectionTitle>Next 24 hours</SectionTitle>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }}>
            {snap.hourly.map((h) => (
              <View key={h.time} style={{ alignItems: 'center', gap: spacing.xs, padding: spacing.sm, borderRadius: radii.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, minWidth: 60 }}>
                <AppText variant="caption" muted>
                  {new Date(h.time).toLocaleTimeString([], { hour: '2-digit' })}
                </AppText>
                <AppText>{weatherLabel(h.weatherCode).icon}</AppText>
                <AppText variant="label">{Math.round(h.temperatureC)}°</AppText>
                {h.precipitationProbabilityPct !== undefined ? <AppText variant="caption" muted>{h.precipitationProbabilityPct}%</AppText> : null}
              </View>
            ))}
          </ScrollView>
        </>
      ) : null}

      {snap && snap.daily.length > 0 ? (
        <>
          <SectionTitle>7 days</SectionTitle>
          {snap.daily.map((d) => (
            <View key={d.date} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 40 }}>
              <AppText style={{ width: 110 }}>{new Date(`${d.date}T12:00:00Z`).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}</AppText>
              <AppText>{weatherLabel(d.weatherCode).icon}</AppText>
              <AppText style={{ flex: 1 }} muted>
                {weatherLabel(d.weatherCode).label}
              </AppText>
              <AppText variant="label">
                {Math.round(d.maxC)}° / {Math.round(d.minC)}°
              </AppText>
            </View>
          ))}
        </>
      ) : null}

      <SectionTitle>Location</SectionTitle>
      <Button label="Use my approximate location" variant="secondary" loading={busy} onPress={() => void locateMe()} />
      {permissionDenied ? (
        <TintCard tint={colors.pastel.butter}>
          <AppText variant="caption">Location permission is off. You can search for a city instead, or allow approximate location in Settings.</AppText>
          <Button label="Open Settings" variant="secondary" onPress={() => void Linking.openSettings()} />
        </TintCard>
      ) : null}
      <TextField label="Search a city" value={query} onChangeText={setQuery} onSubmitEditing={() => void search()} returnKeyType="search" />
      <Button label="Search" variant="secondary" disabled={query.trim().length < 2} onPress={() => void search()} />
      {results?.length === 0 ? <AppText muted>No matching places.</AppText> : null}
      {results?.map((r) => (
        <Pressable key={`${r.latitude},${r.longitude}`} accessibilityRole="button" onPress={() => void load(r.latitude, r.longitude, r.label)} style={{ minHeight: 48, justifyContent: 'center' }}>
          <AppText>📍 {r.label}</AppText>
        </Pressable>
      ))}
      <AppText variant="caption" muted>
        Forecasts by Open-Meteo. Only a rounded location (about 1 km) or the city you type is sent.
      </AppText>
    </Screen>
  );
}
