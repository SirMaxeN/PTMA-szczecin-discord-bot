import { HOURLY, MODELS, buildNight } from './nightForecast.js';
import { parseMeteoblue, parseTomorrow } from './sources.js';

const OPEN_METEO = 'https://api.open-meteo.com/v1/forecast';
const SEVEN_TIMER = 'https://www.7timer.info/bin/astro.php';
const METEOBLUE = 'https://my.meteoblue.com/packages/';
const TOMORROW = 'https://api.tomorrow.io/v4/weather/forecast';

/**
 * Fetches the multi-model forecast, the keyed providers and seeing for one place
 * and caches the raw responses in SQLite, so the HTTP process and cron share one
 * copy. Budgets with the defaults: Open-Meteo about eleven weighted calls per
 * hourly refresh (~264/day of the free 10,000), meteoblue one call every 8 hours
 * (~1,100/year), Tomorrow.io one call an hour (24/day of the free 500).
 */
export class SkyForecast {
  constructor(
    database,
    {
      latitude,
      longitude,
      place,
      cacheMinutes = 60,
      meteoblue = {},
      tomorrow = {},
      fetch: fetchImpl = fetch,
    },
  ) {
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude))
      throw new Error('Configure SKY_LATITUDE and SKY_LONGITUDE.');
    Object.assign(this, { database, latitude, longitude, place, fetchImpl });
    this.cacheMinutes = Math.max(15, cacheMinutes || 60);
    this.meteoblue = meteoblue.key
      ? {
          key: meteoblue.key,
          packages: meteoblue.packages || 'clouds-3h',
          cacheMinutes: Math.max(60, meteoblue.cacheMinutes || 480),
        }
      : null;
    this.tomorrow = tomorrow.key
      ? { key: tomorrow.key, cacheMinutes: Math.max(30, tomorrow.cacheMinutes || 60) }
      : null;
  }

  /**
   * `key` never holds an API key: it is the request URL without credentials.
   * A stale copy is kept for up to twice the cache time (at least 6 hours).
   */
  async json(key, url, cacheMinutes = this.cacheMinutes) {
    const cached = this.database.weatherCache(key);
    const age = cached ? Date.now() - cached.fetched : Infinity;
    if (age < cacheMinutes * 60000) return JSON.parse(cached.body);
    try {
      const response = await this.fetchImpl(url, {
        headers: { 'User-Agent': 'PTMA-Discord-Sky-Forecast', Accept: 'application/json' },
        signal: AbortSignal.timeout(20000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body = await response.text();
      JSON.parse(body);
      this.database.saveWeatherCache(key, body);
      return JSON.parse(body);
    } catch (error) {
      if (age < Math.max(6 * 60, 2 * cacheMinutes) * 60000) return JSON.parse(cached.body);
      throw error;
    }
  }

  /** Optional source: a failure only drops it from the average. */
  async optional(load) {
    try {
      return await load();
    } catch {
      return null;
    }
  }

  meteoblueSource() {
    const { key, packages, cacheMinutes } = this.meteoblue;
    const query = new URLSearchParams({
      lat: this.latitude.toFixed(4),
      lon: this.longitude.toFixed(4),
      format: 'json',
      timeformat: 'timestamp_utc',
      tz: 'UTC',
    });
    const base = `${METEOBLUE}${packages}?${query}`;
    return this.json(base, `${base}&apikey=${encodeURIComponent(key)}`, cacheMinutes).then(
      parseMeteoblue,
    );
  }

  tomorrowSource() {
    const { key, cacheMinutes } = this.tomorrow;
    const base = `${TOMORROW}?${new URLSearchParams({
      location: `${this.latitude.toFixed(4)},${this.longitude.toFixed(4)}`,
      timesteps: '1h',
      units: 'metric',
    })}`;
    return this.json(base, `${base}&apikey=${encodeURIComponent(key)}`, cacheMinutes).then(
      parseTomorrow,
    );
  }

  async night(now = new Date()) {
    const forecastUrl = `${OPEN_METEO}?${new URLSearchParams({
      latitude: this.latitude.toFixed(4),
      longitude: this.longitude.toFixed(4),
      hourly: HOURLY.join(','),
      daily: 'sunrise,sunset',
      models: MODELS.join(','),
      past_days: '1',
      forecast_days: '2',
      timeformat: 'unixtime',
      timezone: 'Europe/Warsaw',
    })}`;
    const astroUrl = `${SEVEN_TIMER}?${new URLSearchParams({
      lon: this.longitude.toFixed(2),
      lat: this.latitude.toFixed(2),
      ac: '0',
      unit: 'metric',
      output: 'json',
      tzshift: '0',
    })}`;
    // The full URL is the cache key, so a changed query never reuses old data.
    const [forecast, astro, meteoblue, tomorrow] = await Promise.all([
      this.json(forecastUrl, forecastUrl),
      this.optional(() => this.json(astroUrl, astroUrl)),
      this.meteoblue ? this.optional(() => this.meteoblueSource()) : null,
      this.tomorrow ? this.optional(() => this.tomorrowSource()) : null,
    ]);
    // Multi-model daily values arrive per model; any model's sunrise/sunset will do.
    const pick = (name) =>
      forecast.daily?.[name] ||
      Object.entries(forecast.daily || {}).find(([key]) => key.startsWith(`${name}_`))?.[1];
    const daily = { sunrise: pick('sunrise'), sunset: pick('sunset') };
    return {
      place: this.place,
      seeing: !!astro,
      ...buildNight({ ...forecast, daily }, astro, now, {
        sources: [meteoblue, tomorrow].filter(Boolean),
        latitude: this.latitude,
        longitude: this.longitude,
      }),
    };
  }
}
