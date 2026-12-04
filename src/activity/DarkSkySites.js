import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';

const dayMs = 86400000;
const freshFor = 30 * dayMs;
const usableFor = 90 * dayMs;
const spacing = 1100;
const refreshInterval = 3600000;
const backoffKey = 'darkskysites:retry-after';

function pointUrl({ lat, lon }) {
  const url = new URL('https://darkskysites.com/api/sqm');
  url.search = new URLSearchParams({ lat: lat.toFixed(5), lng: lon.toFixed(5) });
  return url.href;
}

export class DarkSkySites {
  constructor(database, key, fetchImpl = fetch) {
    Object.assign(this, { database, key: key?.trim(), fetchImpl });
  }

  cached(target) {
    const row = this.database.weatherCache(pointUrl(target));
    if (!row || Date.now() - row.fetched >= usableFor) return null;
    const value = JSON.parse(row.body);
    if (!Number.isFinite(value.sqm)) return null;
    return { ...value, fetchedAt: row.fetched, stale: Date.now() - row.fetched >= freshFor };
  }

  async refresh(loadTargets) {
    if (!this.key || Number(this.database.weatherCache(backoffKey)?.body) > Date.now()) return;
    // Both the HTTP worker and cron may run maintenance. Keep the shared lease until it expires.
    if (!this.database.acquire('darkskysites:refresh', randomUUID(), refreshInterval)) return;
    const urls = new Set((await loadTargets()).map(pointUrl));
    for (const url of urls) {
      const existing = this.database.weatherCache(url);
      if (existing && Date.now() - existing.fetched < freshFor) continue;
      const missing = this.database.weatherCache(`darkskysites:missing:${url}`);
      if (missing && Date.now() - missing.fetched < dayMs) continue;
      const response = await this.fetchImpl(new URL(url), {
        headers: { Accept: 'application/json', 'x-api-key': this.key },
        signal: AbortSignal.timeout(12000),
      });
      if (response.status === 429) {
        const error = await response.json().catch(() => ({}));
        const header = response.headers.get('Retry-After');
        const retryAt = Math.max(
          Date.now() + refreshInterval,
          Date.now() + (Number(error?.retryAfterSeconds) || 0) * 1000,
          Date.now() + (Number(header) || 0) * 1000,
          header && Number.isNaN(Number(header)) ? Date.parse(header) || 0 : 0,
        );
        this.database.saveWeatherCache(backoffKey, String(retryAt));
        return;
      }
      if (!response.ok && response.status !== 404 && response.status !== 422)
        throw new Error(`DarkSkySites returned ${response.status}.`);
      const data = response.ok ? await response.json() : {};
      const result = {
        sqm: Number.isFinite(data.sqm) ? data.sqm : null,
        year: Number.isInteger(data.dataset?.year) ? data.dataset.year : null,
        month: Number.isInteger(data.dataset?.month) ? data.dataset.month : null,
        dataset: data.dataset ?? null,
        quality: data.quality ?? null,
      };
      if (result.sqm === null)
        this.database.saveWeatherCache(`darkskysites:missing:${url}`, 'null');
      else this.database.saveWeatherCache(url, JSON.stringify(result));
      await wait(spacing);
    }
  }

  readings(targets) {
    const readings = {};
    for (const target of targets) {
      const value = this.cached(target);
      if (!value) continue;
      const { sqm, year, month, stale } = value;
      readings[target.id] = { sqm, year, month, stale };
    }
    return readings;
  }
}
