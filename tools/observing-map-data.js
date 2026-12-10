import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { Body, Observer, SearchRiseSet } from 'astronomy-engine';
import { load } from 'cheerio';
import polygonClipping from 'polygon-clipping';
import { boundary, center, nearestRegion, radiusKm } from '../src/activity/observingMap.js';
import { bestWindow, HOURLY, MODELS, selectNight } from '../src/weather/nightForecast.js';
import { SkyForecast } from '../src/weather/SkyForecast.js';
import { addSiteAreas, observingRegions } from './observing-map-regions.js';

const hour = 3600;
const day = 24 * hour;
const timezone = 'Europe/Warsaw';
const calendar = new Intl.DateTimeFormat('en-CA', { timeZone: timezone });
const displayDate = new Intl.DateTimeFormat('pl-PL', {
  timeZone: timezone,
  day: 'numeric',
  month: 'long',
});
export const displayTime = new Intl.DateTimeFormat('pl-PL', {
  timeZone: timezone,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const sourceUrl =
  'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_50m_admin_0_countries.geojson';
const countryCodes = new Set(['POL', 'DEU', 'DNK', 'SWE', 'CZE']);
const { union } = polygonClipping;

export async function readBaseMap(directory) {
  const file = new URL('natural-earth-countries.geojson', directory);
  let bytes;
  try {
    bytes = await readFile(file);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const response = await fetch(sourceUrl, { signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error('Natural Earth download failed.');
    bytes = Buffer.from(await response.arrayBuffer());
    await writeFile(file, bytes);
  }
  const inRange = (rings) => {
    const lons = rings[0].map(([lon]) => lon);
    const lats = rings[0].map(([, lat]) => lat);
    return (
      Math.max(...lons) > 8 &&
      Math.min(...lons) < 21 &&
      Math.max(...lats) > 49 &&
      Math.min(...lats) < 58
    );
  };
  return {
    type: 'FeatureCollection',
    features: JSON.parse(bytes)
      .features.filter(({ properties }) => countryCodes.has(properties.ADM0_A3))
      .map(({ properties, geometry }) => ({
        type: 'Feature',
        properties: { country: properties.ADM0_A3 },
        geometry: {
          type: 'MultiPolygon',
          coordinates: (geometry.type === 'Polygon'
            ? [geometry.coordinates]
            : geometry.coordinates
          ).filter(inRange),
        },
      })),
  };
}

export function readSites(kml, regions) {
  const xml = load(kml, { xml: true });
  const sites = new Map();
  for (const mark of xml('Placemark')) {
    const name = xml(mark).children('name').text().trim();
    const coordinates = xml(mark).find('Point > coordinates').first().text().trim();
    if (!name || !coordinates) continue;
    const [lon, lat] = coordinates.split(',').map(Number);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180)
      continue;
    const region = nearestRegion({ lat, lon }, regions);
    if (!region) continue;
    const key = createHash('sha256')
      .update(JSON.stringify([name, lat, lon]))
      .digest('hex')
      .slice(0, 12);
    sites.set(key, { id: 'site-' + key, name, lat, lon, regionId: region.id });
  }
  return [...sites.values()];
}

function row(index, x, y) {
  const air = (1 + Math.sin(index / 12 + x / 75 - y / 90)) / 2;
  const humidity = (1 + Math.cos(index / 21 + y / 120)) / 2;
  const land = (1 + Math.sin(x / 88 + y / 140 + 0.6)) / 2;
  const front = 46 * Math.exp(-((x - 25) ** 2 + (y + 10) ** 2) / 4200);
  return [
    Math.min(100, Math.round(2 + land * air * 83 + front)),
    Math.round(2 + air ** 2 * humidity * 52),
    Math.round(5 + (1 - air) * humidity * 55),
    air * land > 0.68 ? 0.35 : 0,
    Math.round(71 + humidity * 22),
    Math.round(2 + 4 * Math.cos(((index % 24) - 13) / 4) + land * 2),
    46 + humidity * 76,
    Math.round(6 + air * humidity * 21),
    Math.round(11 + air * humidity * 29),
    230 + land * 65,
  ];
}

class SampleForecast extends SkyForecast {
  constructor(region, clock, days) {
    super(null, { latitude: region.lat, longitude: region.lon, place: region.name });
    const first = Date.parse(calendar.format(clock) + 'T00:00:00Z') / 1000 - day;
    const time = Array.from({ length: (days + 1) * 24 }, (_, index) => first + index * hour);
    const daily = { sunrise: [], sunset: [] };
    const observer = new Observer(region.lat, region.lon, 0);
    for (let index = 0; index <= days; index++) {
      const start = new Date((first + index * day) * 1000);
      daily.sunrise.push(
        Math.round(SearchRiseSet(Body.Sun, observer, 1, start, 1).date.getTime() / 1000),
      );
      daily.sunset.push(
        Math.round(SearchRiseSet(Body.Sun, observer, -1, start, 1).date.getTime() / 1000),
      );
    }
    const hourly = { time };
    for (const [model, dx, dy, shift] of [
      [MODELS[0], 0, 0, 0],
      [MODELS[2], 9, -6, -1],
      [MODELS[4], -14, 8, 1],
    ]) {
      const [x, y] = region.xy;
      const observations = time.map((_, index) => row(index + shift, x + dx, y + dy));
      for (const [index, field] of HOURLY.entries()) {
        hourly[`${field}_${model}`] = observations.map((values) => values[index]);
      }
    }
    this.sample = { forecast: { daily, hourly }, fetched: clock.getTime() };
  }

  async load() {
    return this.sample;
  }

  cachedAt() {
    return this.sample.fetched;
  }
}

/** The same night as the Szczecin forecast card: the one in progress until sunrise, then the next one. */
export async function upcomingNight(source, clock) {
  const data = await source.load();
  const start =
    selectNight(data.forecast, clock)?.start ??
    data.forecast.daily.sunset.find((time) => time >= clock.getTime() / 1000);
  if (!Number.isFinite(start))
    throw new Error('Regional forecast does not cover the coming night.');
  const night = source.build(data, new Date((start + 1) * 1000));
  const previousSunrise = data.forecast.daily.sunrise?.findLast((time) => time <= start);
  return { ...night, previousSunrise };
}

export const towns = [
  ['Szczecin', 53.4285, 14.5528],
  ['Berlin', 52.52, 13.405],
  ['Rostock', 54.093, 12.101],
  ['Kopenhaga', 55.676, 12.568],
  ['Malmö', 55.605, 13.004],
  ['Koszalin', 54.194, 16.172],
  ['Poznań', 52.407, 16.93],
  ['Gorzów Wlkp.', 52.735, 15.229],
  ['Słupsk', 54.464, 17.028],
  ['Schwerin', 53.629, 11.415],
  ['Piła', 53.151, 16.738],
  ['Bydgoszcz', 53.124, 18.008],
].map(([name, lat, lon]) => ({ name, lat, lon }));

export const scoreColors = ['#43536a', '#b74958', '#d97565', '#edbf69', '#85cf83', '#b6ee9b'];

export function nightSummary(night, clock) {
  const now = +clock / 1000;
  if (now >= night.end) return { type: 'daylight', score: null, label: 'Po wschodzie' };
  const hours = night.hours.filter(
    ({ time }) => time >= night.start && time < night.end && time + hour > now,
  );
  const best = bestWindow(hours.filter(({ time }) => time + hour <= night.end));
  if (best)
    return {
      type: 'window',
      score: best.score,
      label: `${displayTime.format(best.start * 1000)}–${displayTime.format(best.end * 1000)}`,
    };
  const rated = hours.filter(({ score }) => Number.isFinite(score));
  const score = rated.length
    ? Math.round(rated.reduce((sum, item) => sum + item.score, 0) / rated.length)
    : null;
  if (score === null && now < night.start && now >= night.previousSunrise)
    return { type: 'daylight', score: null, label: 'Dzień · brak prognozy na noc' };
  return { type: 'score', score, label: score !== null ? `${score}/5` : 'Brak danych' };
}

export async function readObservingCatalog(directory) {
  const base = await readBaseMap(directory);
  const coverage = union(
    ...base.features
      .filter(({ properties }) => ['POL', 'DEU'].includes(properties.country))
      .map(({ geometry }) => geometry.coordinates),
  );
  const regionalAreas = observingRegions(coverage);
  const catalog = await readFile(new URL('ptma-sites.kml', directory), 'utf8');
  const sites = readSites(catalog, regionalAreas);
  if (!sites.length) throw new Error('No PTMA point was found inside the 300 km radius.');
  const detail = addSiteAreas(regionalAreas, sites);
  return { base, sites, detail };
}

export async function mapSample(directory, clock, days = 16, loadSources = null) {
  const { base, sites, detail } = await readObservingCatalog(directory);
  const sources = loadSources
    ? await loadSources(detail, days)
    : new Map(detail.map((region) => [region.id, new SampleForecast(region, clock, days)]));
  const defaultRegionId = detail.find((region) => region.name === 'Szczecin').id;
  const central = await upcomingNight(sources.get(defaultRegionId), clock);
  // Use one observing date for the whole map, even when local sunrises differ.
  const reference = new Date((central.start + 1) * 1000);
  const nights = new Map(
    await Promise.all(
      [...sources].map(async ([id, source]) => [
        id,
        id === defaultRegionId ? central : await upcomingNight(source, reference),
      ]),
    ),
  );
  const start = Math.ceil(central.start / hour) * hour;
  const length = Math.floor((central.end - start) / hour);
  const times = Array.from({ length }, (_, index) => (start + index * hour) * 1000);
  const summaries = new Map([...nights].map(([id, night]) => [id, nightSummary(night, clock)]));
  const regions = detail.map((region) => {
    const byTime = new Map(nights.get(region.id).hours.map((slot) => [slot.time * 1000, slot]));
    return {
      ...region,
      summary: summaries.get(region.id),
      cloudLayers: times.map((time) => {
        const slot = byTime.get(time);
        if (!slot?.hasCloudLayers) return null;
        const total =
          100 * (1 - slot.layers.reduce((clear, cover) => clear * (1 - cover / 100), 1));
        return [...slot.layers, Math.round(total)];
      }),
      rain: times.map((time) => {
        const slot = byTime.get(time);
        return slot?.hasPrecipitation ? Math.round(slot.rainShare * 100) : null;
      }),
    };
  });
  return {
    sources,
    data: {
      center,
      boundary,
      radiusKm,
      towns,
      base,
      times,
      days,
      defaultRegionId,
      updated: loadSources
        ? Math.min(...[...nights.values()].map((night) => night.forecastFetchedAt))
        : clock.getTime(),
      sample: !loadSources,
      night: `${displayDate.format(central.start * 1000)} – ${displayDate.format(central.end * 1000)}`,
      nightStart: central.start,
      nightEnd: central.end,
      clock: clock.getTime(),
      sites: sites.map((site, index) => ({
        ...site,
        number: index + 1,
        summary: summaries.get(site.regionId),
      })),
      regions,
      scoreColors,
    },
  };
}
