/**
 * @jest-environment node
 */
import { weatherSnapshotV1 } from '@/core/db/schemas/payloads';

import { fetchForecast, parseForecast, roundCoord, searchCity, WeatherFetchError } from '../openMeteo';

const T0 = 1_796_000_400; // unix seconds (on the hour)
const fixture = {
  utc_offset_seconds: 18_000,
  current: { temperature_2m: 24.3, apparent_temperature: 25.1, relative_humidity_2m: 61, weather_code: 2, wind_speed_10m: 11.2 },
  hourly: {
    time: Array.from({ length: 30 }, (_, i) => T0 + i * 3600),
    temperature_2m: Array.from({ length: 30 }, (_, i) => 20 + i / 10),
    weather_code: Array.from({ length: 30 }, () => 1),
    precipitation_probability: Array.from({ length: 30 }, () => 10),
  },
  daily: {
    time: Array.from({ length: 7 }, (_, i) => T0 - 18_000 + i * 86_400),
    temperature_2m_max: [30, 31, 29, 28, 27, 26, 25],
    temperature_2m_min: [18, 19, 17, 16, 15, 14, 13],
    weather_code: [0, 1, 2, 3, 61, 80, 95],
  },
};

it('parses current, next 24 hours and 7 days, and the result passes the stored schema', () => {
  const s = parseForecast(fixture, { label: 'Karachi', latitude: 24.86, longitude: 67.01 }, T0 * 1000);
  expect(s.current).toEqual({ temperatureC: 24.3, apparentTemperatureC: 25.1, weatherCode: 2, humidityPct: 61, windSpeedKmh: 11.2 });
  expect(s.hourly).toHaveLength(24);
  expect(s.daily).toHaveLength(7);
  expect(s.daily[0]?.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(weatherSnapshotV1.safeParse(s).success).toBe(true);
});

it('rejects malformed responses instead of inventing values', () => {
  expect(() => parseForecast({ ...fixture, current: { ...fixture.current, temperature_2m: 'hot' } }, { latitude: 0, longitude: 0 }, 0)).toThrow(WeatherFetchError);
});

it('rounds coordinates to ~1 km before sending', async () => {
  expect(roundCoord(24.861234)).toBe(24.86);
  const urls: string[] = [];
  const fake = async (url: string) => (urls.push(url), { ok: true, json: async () => fixture });
  await fetchForecast(24.861234, 67.009876, undefined, fake);
  expect(urls[0]).toContain('latitude=24.86&longitude=67.01');
});

it('network failure → offline error; HTTP error → http error', async () => {
  await expect(fetchForecast(1, 1, undefined, async () => Promise.reject(new Error('net')))).rejects.toMatchObject({ reason: 'offline' });
  await expect(fetchForecast(1, 1, undefined, async () => ({ ok: false, json: async () => ({}) }))).rejects.toMatchObject({ reason: 'http' });
});

it('city search maps results and ignores incomplete ones', async () => {
  const r = await searchCity('kar', async () => ({
    ok: true,
    json: async () => ({ results: [{ name: 'Karachi', admin1: 'Sindh', country: 'Pakistan', latitude: 24.86, longitude: 67.01 }, { name: 'Broken' }] }),
  }));
  expect(r).toEqual([{ label: 'Karachi, Sindh, Pakistan', latitude: 24.86, longitude: 67.01 }]);
  expect(await searchCity('k', async () => ({ ok: true, json: async () => ({}) }))).toEqual([]);
});
