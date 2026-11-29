/**
 * Open-Meteo client (free, no API key). Only rounded coordinates (≈1 km) or a typed city
 * name are sent. No personal data, no profile information.
 */
export type WeatherSnapshot = {
  provider: 'open-meteo';
  location: { label?: string; latitude: number; longitude: number };
  current: { temperatureC: number; apparentTemperatureC: number; weatherCode: number; humidityPct: number; windSpeedKmh: number };
  hourly: { time: number; temperatureC: number; weatherCode: number; precipitationProbabilityPct?: number }[];
  daily: { date: string; minC: number; maxC: number; weatherCode: number }[];
};

export type CityResult = { label: string; latitude: number; longitude: number };

export class WeatherFetchError extends Error {
  constructor(readonly reason: 'offline' | 'http' | 'format') {
    super(`Weather request failed: ${reason}`);
    this.name = 'WeatherFetchError';
  }
}

type Fetch = (url: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; json(): Promise<unknown> }>;

export const roundCoord = (v: number) => Math.round(v * 100) / 100;

async function getJson(fetchImpl: Fetch, url: string): Promise<unknown> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 12_000);
  try {
    const res = await fetchImpl(url, { signal: ctrl.signal });
    if (!res.ok) throw new WeatherFetchError('http');
    return await res.json();
  } catch (e) {
    if (e instanceof WeatherFetchError) throw e;
    throw new WeatherFetchError('offline');
  } finally {
    clearTimeout(t);
  }
}

const num = (v: unknown): number => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new WeatherFetchError('format');
  return v;
};
const arr = (v: unknown): unknown[] => {
  if (!Array.isArray(v)) throw new WeatherFetchError('format');
  return v;
};

/** Pure parser (tested with a fixture). `now` selects the next 24 hours. */
export function parseForecast(json: unknown, location: WeatherSnapshot['location'], now: number): WeatherSnapshot {
  const j = json as Record<string, Record<string, unknown> & { time?: unknown }> & { utc_offset_seconds?: unknown };
  const c = j.current ?? {};
  const h = j.hourly ?? {};
  const d = j.daily ?? {};
  const offset = num(j.utc_offset_seconds ?? 0);
  const hTime = arr(h.time);
  const hourly = hTime
    .map((t, i) => ({
      time: num(t) * 1000,
      temperatureC: num(arr(h.temperature_2m)[i]),
      weatherCode: num(arr(h.weather_code)[i]),
      ...(typeof arr(h.precipitation_probability ?? [])[i] === 'number' ? { precipitationProbabilityPct: num(arr(h.precipitation_probability)[i]) } : {}),
    }))
    .filter((x) => x.time >= now - 3_600_000)
    .slice(0, 24);
  const daily = arr(d.time)
    .map((t, i) => ({
      date: new Date((num(t) + offset) * 1000).toISOString().slice(0, 10),
      minC: num(arr(d.temperature_2m_min)[i]),
      maxC: num(arr(d.temperature_2m_max)[i]),
      weatherCode: num(arr(d.weather_code)[i]),
    }))
    .slice(0, 7);
  return {
    provider: 'open-meteo',
    location,
    current: {
      temperatureC: num(c.temperature_2m),
      apparentTemperatureC: num(c.apparent_temperature),
      weatherCode: num(c.weather_code),
      humidityPct: num(c.relative_humidity_2m),
      windSpeedKmh: num(c.wind_speed_10m),
    },
    hourly,
    daily,
  };
}

export async function fetchForecast(latitude: number, longitude: number, label: string | undefined, fetchImpl: Fetch = fetch as unknown as Fetch): Promise<WeatherSnapshot> {
  const lat = roundCoord(latitude);
  const lon = roundCoord(longitude);
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    '&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m' +
    '&hourly=temperature_2m,weather_code,precipitation_probability' +
    '&daily=weather_code,temperature_2m_max,temperature_2m_min' +
    '&timezone=auto&forecast_days=7&timeformat=unixtime&wind_speed_unit=kmh';
  const json = await getJson(fetchImpl, url);
  return parseForecast(json, { ...(label ? { label: label.slice(0, 120) } : {}), latitude: lat, longitude: lon }, Date.now());
}

export async function searchCity(name: string, fetchImpl: Fetch = fetch as unknown as Fetch): Promise<CityResult[]> {
  const q = name.trim();
  if (q.length < 2) return [];
  const json = (await getJson(fetchImpl, `https://geocoding-api.open-meteo.com/v1/search?count=6&language=en&format=json&name=${encodeURIComponent(q)}`)) as {
    results?: { name?: unknown; admin1?: unknown; country?: unknown; latitude?: unknown; longitude?: unknown }[];
  };
  return (json.results ?? [])
    .filter((r) => typeof r.name === 'string' && typeof r.latitude === 'number' && typeof r.longitude === 'number')
    .map((r) => ({
      label: [r.name, r.admin1, r.country].filter((x): x is string => typeof x === 'string' && x.length > 0).join(', '),
      latitude: r.latitude as number,
      longitude: r.longitude as number,
    }));
}
