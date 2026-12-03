// Scores each hour of the coming night from a multi-model Open-Meteo forecast,
// optional meteoblue forecasts and 7Timer! seeing.
// Scale: 5 excellent, 4 acceptable, 3 possible difficulties, 2 at your own risk,
// 1 hopeless. Rules, not a trained model, so every score can be explained and tuned.
import { valueAt } from './sources.js';

export const MODELS = [
  'ecmwf_ifs025',
  'ecmwf_aifs025_single',
  'icon_eu',
  'icon_d2',
  'gfs_seamless',
  'meteofrance_arpege_europe',
  'ukmo_global_deterministic_10km',
  'gem_global',
  'knmi_harmonie_arome_europe',
  'dmi_harmonie_arome_europe',
  'metno_seamless',
  'jma_seamless',
];
// High-resolution regional models describe local cloud better for the first night.
const WEIGHTS = {
  icon_d2: 2,
  knmi_harmonie_arome_europe: 2,
  dmi_harmonie_arome_europe: 2,
  metno_seamless: 1.5,
};
export const HOURLY = [
  'cloud_cover_low',
  'cloud_cover_mid',
  'cloud_cover_high',
  'precipitation',
  'relative_humidity_2m',
  'temperature_2m',
  'wind_speed_250hPa',
];

/**
 * Share of the sky lost for observing in one model. Low and mid clouds block the
 * view; high cirrus is usually thin, so it counts at half weight.
 */
export function effectiveCloud(low, mid, high) {
  return 100 * (1 - (1 - low / 100) * (1 - mid / 100) * (1 - (0.5 * high) / 100));
}

const SYNODIC_MONTH = 29.530588853;
const KNOWN_NEW_MOON = Date.UTC(2000, 0, 6, 18, 14) / 1000;
const RAD = Math.PI / 180;

/** Fraction of the Moon's disc that is lit, 0..1. */
export function moonIllumination(unixSeconds) {
  const age =
    ((((unixSeconds - KNOWN_NEW_MOON) / 86400) % SYNODIC_MONTH) + SYNODIC_MONTH) % SYNODIC_MONTH;
  return (1 - Math.cos((2 * Math.PI * age) / SYNODIC_MONTH)) / 2;
}

/** Moon altitude in degrees, low-precision series (about 1 degree), enough for "is it up". */
export function moonAltitude(unixSeconds, latitude, longitude) {
  const d = unixSeconds / 86400 - 10957.5; // days since J2000.0
  const meanLongitude = RAD * (218.316 + 13.176396 * d);
  const anomaly = RAD * (134.963 + 13.064993 * d);
  const node = RAD * (93.272 + 13.22935 * d);
  const lon = meanLongitude + RAD * 6.289 * Math.sin(anomaly);
  const lat = RAD * 5.128 * Math.sin(node);
  const tilt = RAD * 23.4397;
  const ra = Math.atan2(
    Math.sin(lon) * Math.cos(tilt) - Math.tan(lat) * Math.sin(tilt),
    Math.cos(lon),
  );
  const dec = Math.asin(
    Math.sin(lat) * Math.cos(tilt) + Math.cos(lat) * Math.sin(tilt) * Math.sin(lon),
  );
  const hourAngle = RAD * (280.16 + 360.9856235 * d + longitude) - ra;
  const phi = RAD * latitude;
  return (
    Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(hourAngle)) /
    RAD
  );
}

function cloudScore(cloud) {
  if (cloud <= 10) return 5;
  if (cloud <= 25) return 4;
  if (cloud <= 50) return 3;
  if (cloud <= 75) return 2;
  return 1;
}

/**
 * 7Timer! seeing class 1 (<0.5") .. 8 (>2.5") to the 1..5 scale:
 * under 1" excellent, 1-1.5" good, 1.5-2" fair, 2-2.5" poor, over 2.5" bad.
 */
export function seeingScore(seeing) {
  return [null, 5, 5, 5, 4, 4, 3, 2, 1][seeing] ?? null;
}

/** Seeing in arcseconds (meteoblue) to the same 1..5 scale. */
export function arcsecScore(arcsec) {
  if (arcsec <= 1) return 5;
  if (arcsec <= 1.5) return 4;
  if (arcsec <= 2) return 3;
  if (arcsec <= 2.5) return 2;
  return 1;
}

/** Jet stream speed (km/h at 250 hPa) to the 1..4 scale; a calm jet alone is not proof of excellent seeing. */
export function jetScore(speed) {
  if (speed <= 72) return 4;
  if (speed <= 108) return 3;
  if (speed <= 144) return 2;
  return 1;
}

/** Weighted mean and spread of [value, weight] pairs that hold a number. */
function combine(pairs) {
  const values = pairs.filter(
    ([value, weight]) => typeof value === 'number' && Number.isFinite(value) && weight > 0,
  );
  if (!values.length) return null;
  const total = values.reduce((sum, [, weight]) => sum + weight, 0);
  const mean = values.reduce((sum, [value, weight]) => sum + value * weight, 0) / total;
  const spread = Math.sqrt(
    values.reduce((sum, [value, weight]) => sum + weight * (value - mean) ** 2, 0) / total,
  );
  return { mean, spread, count: values.length, values: values.map(([value]) => value) };
}

/** Seeing from the 7Timer! point closest to the hour, if within 90 minutes. */
function seeingAt(astro, time) {
  if (!astro?.init || !Array.isArray(astro.dataseries)) return null;
  const init = astro.init;
  const base =
    Date.UTC(+init.slice(0, 4), +init.slice(4, 6) - 1, +init.slice(6, 8), +init.slice(8, 10)) /
    1000;
  let best = null;
  for (const point of astro.dataseries) {
    const distance = Math.abs(base + point.timepoint * 3600 - time);
    if (distance <= 5400 && (!best || distance < best.distance)) best = { distance, point };
  }
  return best ? best.point.seeing : null;
}

/** The night in progress (before sunrise) or the one starting at today's sunset. */
export function selectNight(forecast, now) {
  const sunrise = forecast.daily?.sunrise || [];
  const sunset = forecast.daily?.sunset || [];
  const nights = [];
  for (let day = 0; day + 1 < sunset.length; day++)
    if (sunset[day] && sunrise[day + 1])
      nights.push({ start: sunset[day], end: sunrise[day + 1], nextSunset: sunset[day + 1] });
  const current = Math.floor(now.getTime() / 1000);
  return nights.find((night) => current < night.end) || null;
}

/** Effective cloud of one keyed source, from layers when it has them. */
function sourceCloud(source, time) {
  const [low, mid, high] = ['low', 'mid', 'high'].map((name) => valueAt(source, name, time));
  if ([low, mid, high].every((value) => typeof value === 'number'))
    return effectiveCloud(low, mid, high);
  return valueAt(source, 'total', time);
}

/**
 * 24 hours from the current or next sunset; daylight hours carry no astro score.
 * Available weather models are combined by weight, with meteoblue carrying the largest individual weight.
 */
export function buildNight(forecast, astro, now = new Date(), options = {}) {
  const { sources = [], latitude, longitude, chartStart } = options;
  const night = selectNight(forecast, now);
  if (!night) throw new Error('Prognoza nie obejmuje najbliższej nocy.');
  const start = chartStart ?? night.start;
  const until = start + 86400;
  const times = forecast.hourly?.time || [];
  const hourly = forecast.hourly || {};
  const at = (variable, model, index) => hourly[`${variable}_${model}`]?.[index];
  const models = (valueOf) => MODELS.map((model) => [valueOf(model), WEIGHTS[model] || 1]);
  const keyed = (valueOf) => sources.map((source) => [valueOf(source), source.weight]);
  const hasMoonPosition = Number.isFinite(latitude) && Number.isFinite(longitude);
  const sunrises = forecast.daily?.sunrise ?? [];
  const sunsets = forecast.daily?.sunset ?? [];
  const hours = [];
  times.forEach((time, index) => {
    if (time + 3600 <= start || time >= until) return;
    const midpoint = time + 1800;
    const daylight =
      chartStart == null
        ? time >= night.end && (!night.nextSunset || time + 3600 <= night.nextSunset)
        : sunrises.some((sunrise, index) => midpoint >= sunrise && midpoint < sunsets[index]);
    const cloud = combine([
      ...models((model) => {
        const layers = ['low', 'mid', 'high'].map((name) =>
          at(`cloud_cover_${name}`, model, index),
        );
        return layers.every((value) => typeof value === 'number')
          ? effectiveCloud(...layers)
          : undefined;
      }),
      ...keyed((source) => sourceCloud(source, time)),
    ]);
    if (!cloud) return;
    const layerMeans = ['low', 'mid', 'high'].map(
      (name) =>
        combine([
          ...models((model) => at(`cloud_cover_${name}`, model, index)),
          ...keyed((source) => valueAt(source, name, time)),
        ])?.mean ?? null,
    );
    const layers = layerMeans.map((mean) => Math.round(mean ?? 0));
    // Rain: models vote 1 when they expect 0.1 mm or more; providers vote their probability.
    const precipitation = combine([
      ...models((model) => {
        const value = at('precipitation', model, index);
        return typeof value === 'number' ? (value >= 0.1 ? 1 : 0) : undefined;
      }),
      ...keyed((source) => {
        const probability = valueAt(source, 'rainProbability', time);
        return typeof probability === 'number' ? probability / 100 : undefined;
      }),
    ]);
    const rainShare = precipitation?.mean ?? 0;
    const rain = combine(models((model) => at('precipitation', model, index)));
    const humidity = combine([
      ...models((model) => at('relative_humidity_2m', model, index)),
      ...keyed((source) => valueAt(source, 'humidity', time)),
    ]);
    const temperature = combine([
      ...models((model) => at('temperature_2m', model, index)),
      ...keyed((source) => valueAt(source, 'temperature', time)),
    ]);
    const jet = combine(models((model) => at('wind_speed_250hPa', model, index)));
    // meteoblue seeing, when its package is enabled, replaces the 7Timer!/jet estimate.
    const arcsec = sources
      .map((source) => valueAt(source, 'seeingArcsec', time))
      .find((value) => typeof value === 'number');
    const timer = seeingScore(seeingAt(astro, time));
    const jetSeeing = jet ? jetScore(jet.mean) : null;
    const seeing =
      typeof arcsec === 'number'
        ? arcsecScore(arcsec)
        : timer !== null && jetSeeing !== null
          ? Math.round((timer + jetSeeing) / 2)
          : (timer ?? jetSeeing);
    // Moonlight: meteoblue's value when available, else lit fraction while the Moon is up.
    const keyedMoon = sources
      .map((source) => valueAt(source, 'moonlight', time))
      .find((value) => typeof value === 'number');
    const moonlight =
      typeof keyedMoon === 'number'
        ? Math.round(keyedMoon)
        : hasMoonPosition
          ? moonAltitude(time + 1800, latitude, longitude) > 0
            ? Math.round(moonIllumination(time + 1800) * 100)
            : 0
          : null;
    let score = cloudScore(cloud.mean);
    if (seeing !== null && seeing <= 2) score -= 1;
    if (humidity && humidity.mean >= 95) score -= 1;
    if (rainShare >= 0.25) score = Math.min(score, 2);
    if (rainShare >= 0.5) score = 1;
    score = Math.max(1, Math.min(5, score));
    hours.push({
      time,
      cloud: Math.round(cloud.mean),
      layers,
      hasCloudLayers: layerMeans.every(Number.isFinite),
      rainShare,
      hasPrecipitation: precipitation !== null,
      humidity: humidity?.mean ?? null,
      rain: rain ? rain.mean : 0,
      temperature: temperature ? Math.round(temperature.mean) : null,
      moonlight,
      seeing,
      score: daylight ? null : score,
      daylight,
      uncertain: cloud.spread >= 30,
      models: cloud.count,
    });
  });
  return {
    ...night,
    ...(chartStart == null ? {} : { chartStart }),
    until,
    hours,
    moon: moonIllumination((night.start + night.end) / 2),
    sources: sources.map((source) => source.name),
  };
}

/** Longest run of the best score of 3 or more. */
export function bestWindow(hours) {
  const top = Math.max(0, ...hours.map((hour) => hour.score ?? 0));
  if (top < 3) return null;
  let best = null;
  let start = null;
  hours.forEach((hour, index) => {
    if (hour.score === top) {
      start ??= index;
      const length = index - start + 1;
      if (!best || length > best.length)
        best = { start: hours[start].time, end: hour.time + 3600, length, score: top };
    } else start = null;
  });
  return best;
}
