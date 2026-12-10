import { access, mkdir } from 'node:fs/promises';
import { ForecastActivity } from './ForecastActivity.js';
import { SkyForecast } from '../weather/SkyForecast.js';
import { HOURLY, MODELS } from '../weather/nightForecast.js';
import { renderObservingMapCard } from '../discord/messages/observingMapCard.js';
import { mapSample, readObservingCatalog } from '../../tools/observing-map-data.js';
import { readLightOverlay } from '../../tools/observing-map-light.js';
import { readStreetMap } from '../../tools/observing-map-streets.js';

const refreshInterval = 3 * 3600000;
const hour = 3600000;
const horizon = 14;

class RegionalSource extends SkyForecast {
  constructor(database, region, row, fetched) {
    super(database, { latitude: region.lat, longitude: region.lon, place: region.name });
    const hourly = { time: row.hourly.time };
    for (const field of HOURLY) hourly[`${field}_${MODELS[0]}`] = row.hourly[field];
    this.data = { forecast: { daily: row.daily, hourly }, fetched };
  }
  async load() {
    return this.data;
  }
  cachedAt() {
    return this.data.fetched;
  }
  build(...args) {
    return { ...super.build(...args), regionalPreview: true };
  }
}

export class ObservingMapService {
  constructor(database, forecast, directory, sqm = null) {
    Object.assign(this, { database, forecast, directory, sqm });
  }

  refreshBrightness() {
    return this.sqm?.refresh(async () => {
      await access(new URL('ptma-sites.kml', this.directory));
      const { sites, detail } = await readObservingCatalog(this.directory);
      return [...sites, ...detail];
    });
  }

  async regionalSources(regions, notBefore = null, cacheOnly = false) {
    const url = new URL('https://api.open-meteo.com/v1/forecast');
    url.search = new URLSearchParams({
      latitude: regions.map(({ lat }) => lat.toFixed(4)).join(','),
      longitude: regions.map(({ lon }) => lon.toFixed(4)).join(','),
      hourly: HOURLY.join(','),
      daily: 'sunrise,sunset',
      forecast_days: String(horizon),
      past_days: '1',
      timeformat: 'unixtime',
      timezone: 'Europe/Warsaw',
    });
    // Never older than the Szczecin card's forecast, so both cards come from the same refresh.
    const cacheMinutes = Number.isFinite(notBefore)
      ? Math.min(this.forecast.cacheMinutes, Math.max(1, (Date.now() - notBefore) / 60000))
      : this.forecast.cacheMinutes;
    const rows = cacheOnly
      ? this.forecast.cachedJson(url.href, this.forecast.cacheMinutes)
      : await this.forecast.json(url.href, url.href, cacheMinutes);
    const fetched = this.database.weatherCache(url.href)?.fetched;
    if (
      !Number.isFinite(fetched) ||
      !Array.isArray(rows) ||
      rows.length !== regions.length ||
      rows.some((row) => !row?.hourly?.time?.length || !row?.daily?.sunset?.length)
    )
      throw new Error('Regional forecast is incomplete.');
    return new Map(
      regions.map((region, index) => {
        return [region.id, new RegionalSource(this.database, region, rows[index], fetched)];
      }),
    );
  }

  async overview(now = new Date(), notBefore = null, cacheOnly = false) {
    const behind = Number.isFinite(notBefore) && !(this.current?.data.updated >= notBefore);
    const current = this.current;
    const sameHour = Math.floor(current?.data.clock / hour) === Math.floor(+now / hour);
    const crossedSunrise =
      current?.data.clock < current?.data.nightEnd * 1000 && +now >= current?.data.nightEnd * 1000;
    const waiting = current?.retryAt > Date.now() && !behind;
    if (waiting && sameHour && !crossedSunrise) return current;
    this.pending ??= this.create(now, notBefore, cacheOnly || waiting)
      .catch((error) => {
        if (!this.current) throw error;
        this.current.retryAt = Date.now() + 15 * 60000;
        if (sameHour && !crossedSunrise) return this.current;
        throw error;
      })
      .finally(() => {
        this.pending = null;
      });
    return this.pending;
  }

  async create(now, notBefore = null, cacheOnly = false) {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    // Missing catalog is a configuration error. Do not query providers without approved sites.
    await access(new URL('ptma-sites.kml', this.directory));
    const { data, sources } = await mapSample(this.directory, now, horizon, (regions) =>
      this.regionalSources(regions, notBefore, cacheOnly),
    );
    this.light ??= await readLightOverlay(this.directory).catch(() => null);
    const streets = await readStreetMap(this.directory, data.sites, data.center).catch(() => null);
    const png = await renderObservingMapCard(data, this.light, streets);
    this.current = {
      retryAt: cacheOnly
        ? (this.current?.retryAt ?? data.updated + refreshInterval)
        : Math.max(Date.now() + 15 * 60000, data.updated + refreshInterval),
      data: {
        ...data,
        sqm: Boolean(this.sqm),
        light: this.light && {
          bounds: this.light.bounds,
          credit: this.light.credit,
          legend: this.light.legend,
        },
      },
      png,
      forecasts: new Map([...sources].map(([id, source]) => [id, new ForecastActivity(source)])),
    };
    return this.current;
  }
}
