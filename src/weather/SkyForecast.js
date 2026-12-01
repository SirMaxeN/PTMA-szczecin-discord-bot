import { HOURLY, MODELS, buildNight } from './nightForecast.js';

const OPEN_METEO = 'https://api.open-meteo.com/v1/forecast';
const SEVEN_TIMER = 'https://www.7timer.info/bin/astro.php';

/**
 * Fetches the multi-model forecast and seeing for one place and caches the raw
 * responses in SQLite, so the HTTP process and cron share one copy. One refresh
 * costs about five weighted Open-Meteo calls; with the default 60-minute cache
 * that is ~120 calls a day, far below the free 10,000 per day.
 */
export class SkyForecast {
  constructor(
    database,
    { latitude, longitude, place, cacheMinutes = 60, fetch: fetchImpl = fetch },
  ) {
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude))
      throw new Error('Configure SKY_LATITUDE and SKY_LONGITUDE.');
    Object.assign(this, { database, latitude, longitude, place, fetchImpl });
    this.cacheMinutes = Math.max(15, cacheMinutes || 60);
  }

  async json(key, url) {
    const cached = this.database.weatherCache(key);
    if (cached && Date.now() - cached.fetched < this.cacheMinutes * 60000)
      return JSON.parse(cached.body);
    try {
      const response = await this.fetchImpl(url, {
        headers: { 'User-Agent': 'PTMA-Discord-Sky-Forecast' },
        signal: AbortSignal.timeout(20000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body = await response.text();
      JSON.parse(body);
      this.database.saveWeatherCache(key, body);
      return JSON.parse(body);
    } catch (error) {
      // A stale copy younger than 6 hours is better than no forecast.
      if (cached && Date.now() - cached.fetched < 6 * 3600000) return JSON.parse(cached.body);
      throw error;
    }
  }

  async night(now = new Date()) {
    const point = `${this.latitude.toFixed(2)},${this.longitude.toFixed(2)}`;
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
    const forecast = await this.json(`open-meteo:${point}`, forecastUrl);
    let astro = null;
    try {
      astro = await this.json(`7timer:${point}`, astroUrl);
    } catch {
      // Seeing is optional; clouds and rain still give a useful answer.
    }
    // Multi-model daily values arrive per model; any model's sunrise/sunset will do.
    const pick = (name) =>
      forecast.daily?.[name] ||
      Object.entries(forecast.daily || {}).find(([key]) => key.startsWith(`${name}_`))?.[1];
    const daily = { sunrise: pick('sunrise'), sunset: pick('sunset') };
    return {
      place: this.place,
      seeing: !!astro,
      ...buildNight({ ...forecast, daily }, astro, now),
    };
  }
}
