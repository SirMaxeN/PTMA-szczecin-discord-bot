import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { observingWindows } from './observingWindows.js';
import { HOURLY, MODELS, buildNight } from './nightForecast.js';
import { parseMeteoblue } from './sources.js';

const OPEN_METEO = 'https://api.open-meteo.com/v1/forecast';
const SEVEN_TIMER = 'https://www.7timer.info/bin/astro.php';
const METEOBLUE = 'https://my.meteoblue.com/packages/';
const minute = 60000;
const forecastMinutes = 180;
const seeingMinutes = 360;
const meteoblueMinutes = 480;
const hour = 3600;
const forecastDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' });

/**
 * Fetches the multi-model forecast, the keyed providers and seeing for one place
 * and caches the raw responses in SQLite, so the HTTP process and cron share one
 * copy. Normal traffic is capped at eight Open-Meteo refreshes, four 7Timer!
 * refreshes, and three meteoblue refreshes per day for the configured location.
 */
export class SkyForecast {
  constructor(
    database,
    {
      latitude,
      longitude,
      place,
      cacheMinutes = forecastMinutes,
      meteoblue = {},
      fetch: fetchImpl = fetch,
    },
  ) {
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude))
      throw new Error('Configure SKY_LATITUDE and SKY_LONGITUDE.');
    Object.assign(this, { database, latitude, longitude, place, fetchImpl });
    this.cacheMinutes = Math.max(forecastMinutes, cacheMinutes || forecastMinutes);
    this.meteoblue = meteoblue.key
      ? {
          key: meteoblue.key,
          packages: meteoblue.packages || 'clouds-3h',
          attributionUrl: meteoblue.attributionUrl,
          cacheMinutes: Math.max(meteoblueMinutes, meteoblue.cacheMinutes || meteoblueMinutes),
        }
      : null;
  }

  /**
   * `key` never holds an API key: it is the request URL without credentials.
   * Reuse the last available copy on failure for at least 12 hours from fetch.
   */
  async json(key, url, cacheMinutes = this.cacheMinutes, onRefresh) {
    const age = (entry) => (entry ? Date.now() - entry.fetched : Infinity);
    const fresh = (entry) => age(entry) < cacheMinutes * minute;
    const usable = (entry) => age(entry) < Math.max(720, 2 * cacheMinutes) * minute;
    const cooldown = () => age(this.database.weatherCache(`${key}#retry`)) < 60 * minute;
    const unavailable = () => new Error('Weather provider temporarily unavailable.');
    const lock = `weather-source:${key}`;
    const owner = randomUUID();
    const deadline = Date.now() + 21000;
    let cached = this.database.weatherCache(key);
    if (fresh(cached)) return JSON.parse(cached.body);
    if (cooldown()) {
      if (usable(cached)) return JSON.parse(cached.body);
      throw unavailable();
    }
    while (!this.database.acquire(lock, owner, 30000)) {
      if (usable(cached)) return JSON.parse(cached.body);
      if (Date.now() >= deadline || cooldown()) throw unavailable();
      await delay(250);
      cached = this.database.weatherCache(key);
      if (fresh(cached)) return JSON.parse(cached.body);
    }
    try {
      cached = this.database.weatherCache(key);
      if (fresh(cached)) return JSON.parse(cached.body);
      if (cooldown()) {
        if (usable(cached)) return JSON.parse(cached.body);
        throw unavailable();
      }
      let payload;
      try {
        const response = await this.fetchImpl(url, {
          headers: { 'User-Agent': 'PTMA-Discord-Sky-Forecast', Accept: 'application/json' },
          signal: AbortSignal.timeout(20000),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const body = await response.text();
        payload = JSON.parse(body);
        this.database.saveWeatherCache(key, body);
      } catch (error) {
        this.database.saveWeatherCache(`${key}#retry`, '{}');
        if (usable(cached)) return JSON.parse(cached.body);
        throw error;
      }
      onRefresh?.();
      return payload;
    } finally {
      this.database.release(lock, owner);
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

  cachedJson(key, cacheMinutes = this.cacheMinutes) {
    const row = this.database.weatherCache(key);
    if (!row || Date.now() - row.fetched >= Math.max(720, 2 * cacheMinutes) * minute)
      throw new Error('Cached weather data unavailable.');
    return JSON.parse(row.body);
  }

  async meteoblueSource(cacheOnly = false) {
    const { key, packages, cacheMinutes } = this.meteoblue;
    const query = new URLSearchParams({
      lat: this.latitude.toFixed(4),
      lon: this.longitude.toFixed(4),
      format: 'json',
      timeformat: 'timestamp_utc',
      tz: 'UTC',
    });
    const base = `${METEOBLUE}${packages}?${query}`;
    return parseMeteoblue(
      cacheOnly
        ? this.cachedJson(base, cacheMinutes)
        : await this.json(base, `${base}&apikey=${encodeURIComponent(key)}`, cacheMinutes),
    );
  }

  forecastUrl() {
    return `${OPEN_METEO}?${new URLSearchParams({
      latitude: this.latitude.toFixed(4),
      longitude: this.longitude.toFixed(4),
      hourly: HOURLY.join(','),
      daily: 'sunrise,sunset',
      models: MODELS.join(','),
      past_days: '1',
      forecast_days: '14',
      timeformat: 'unixtime',
      timezone: 'Europe/Warsaw',
    })}`;
  }

  cachedAt() {
    return this.database.weatherCache(this.forecastUrl())?.fetched;
  }

  async load(cacheOnly = false) {
    const forecastUrl = this.forecastUrl();
    const astroUrl = `${SEVEN_TIMER}?${new URLSearchParams({
      lon: this.longitude.toFixed(2),
      lat: this.latitude.toFixed(2),
      ac: '0',
      unit: 'metric',
      output: 'json',
      tzshift: '0',
    })}`;
    // The full URL is the cache key, so a changed query never reuses old data.
    let refreshed = false;
    const read = async (url, minutes, onRefresh) =>
      cacheOnly ? this.cachedJson(url, minutes) : this.json(url, url, minutes, onRefresh);
    const [forecast, astro, meteoblue] = await Promise.all([
      read(forecastUrl, this.cacheMinutes, () => {
        refreshed = true;
      }),
      this.optional(() => read(astroUrl, Math.max(seeingMinutes, this.cacheMinutes))),
      this.meteoblue ? this.optional(() => this.meteoblueSource(cacheOnly)) : null,
    ]);
    // Multi-model daily values arrive per model; any model's sunrise/sunset will do.
    const pick = (name) =>
      forecast.daily?.[name] ||
      Object.entries(forecast.daily || {}).find(([key]) => key.startsWith(`${name}_`))?.[1];
    const daily = { sunrise: pick('sunrise'), sunset: pick('sunset') };
    const fetched = this.database.weatherCache(forecastUrl)?.fetched;
    return { forecast: { ...forecast, daily }, astro, meteoblue, fetched, refreshed };
  }

  build({ forecast, astro, meteoblue, fetched }, now, chartStart, chartHours) {
    const night = buildNight(forecast, astro, now, {
      sources: meteoblue ? [meteoblue] : [],
      latitude: this.latitude,
      longitude: this.longitude,
      chartStart,
      chartHours,
    });
    return {
      place: this.place,
      forecastFetchedAt: fetched,
      forecastStale: Date.now() - (fetched ?? 0) >= this.cacheMinutes * 60000,
      seeing: !!astro,
      meteoblueAttributionUrl: meteoblue ? this.meteoblue.attributionUrl : undefined,
      ...night,
      observingWindows: observingWindows(night, this.latitude, this.longitude, {
        hours: (night.until - (night.chartStart ?? night.start)) / hour,
      }),
    };
  }

  async night(now = new Date()) {
    return this.build(await this.load(), now);
  }

  async cachedNight(now) {
    return this.build(await this.load(true), now);
  }

  async views(now = new Date()) {
    const data = await this.load();
    const chartStart = Math.floor(now.getTime() / 3600000) * 3600;
    return {
      rolling: this.build(data, now, chartStart),
      refreshedNight: data.refreshed ? this.build(data, now) : null,
    };
  }

  async series(now = new Date()) {
    const data = await this.load();
    const times = data.forecast.hourly?.time ?? [];
    const today = forecastDate.format(now);
    const sunset = data.forecast.daily?.sunset?.findLast(
      (time) =>
        Number.isFinite(time) &&
        time < now.getTime() / 1000 &&
        forecastDate.format(time * 1000) !== today,
    );
    const start = Math.max(times[0], Math.floor((sunset ?? times[0]) / hour) * hour);
    const end = times.at(-1) + hour;
    if (!Number.isFinite(start) || !(end > start))
      throw new Error('Forecast timeline unavailable.');
    const sunrise = data.forecast.daily?.sunrise?.find((time) => time > start);
    return {
      ...this.build(data, now, start, (end - start) / hour),
      previousSunset: sunset ?? start,
      previousSunrise: sunrise ?? start,
    };
  }
}
