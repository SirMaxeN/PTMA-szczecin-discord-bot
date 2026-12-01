// Scores each hour of the coming night from a multi-model Open-Meteo forecast
// and 7Timer! seeing. Scale: 5 excellent, 4 acceptable, 3 possible difficulties,
// 2 at your own risk, 1 hopeless. Rules, not a trained model, so every score
// can be explained and tuned.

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
export const HOURLY = ['cloud_cover', 'precipitation', 'relative_humidity_2m'];

const SYNODIC_MONTH = 29.530588853;
const KNOWN_NEW_MOON = Date.UTC(2000, 0, 6, 18, 14) / 1000;

/** Fraction of the Moon's disc that is lit, 0..1. */
export function moonIllumination(unixSeconds) {
  const age =
    ((((unixSeconds - KNOWN_NEW_MOON) / 86400) % SYNODIC_MONTH) + SYNODIC_MONTH) % SYNODIC_MONTH;
  return (1 - Math.cos((2 * Math.PI * age) / SYNODIC_MONTH)) / 2;
}

function cloudScore(cloud) {
  if (cloud <= 10) return 5;
  if (cloud <= 25) return 4;
  if (cloud <= 50) return 3;
  if (cloud <= 75) return 2;
  return 1;
}

/** 7Timer! seeing class 1 (<0.5") .. 8 (>2.5") to the 1..5 scale. */
export function seeingScore(seeing) {
  return [null, 5, 5, 4, 3, 3, 2, 1, 1][seeing] ?? null;
}

/** Weighted mean and spread of one variable across the models that have a value. */
function ensemble(hourly, variable, index) {
  const values = [];
  for (const model of MODELS) {
    const value = hourly[`${variable}_${model}`]?.[index];
    if (typeof value === 'number') values.push([value, WEIGHTS[model] || 1]);
  }
  if (!values.length) return null;
  const total = values.reduce((sum, [, weight]) => sum + weight, 0);
  const mean = values.reduce((sum, [value, weight]) => sum + value * weight, 0) / total;
  const spread = Math.sqrt(
    values.reduce((sum, [value, weight]) => sum + weight * (value - mean) ** 2, 0) / total,
  );
  return { mean, spread, values: values.map(([value]) => value) };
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

/** 24 hours from the current or next sunset; daylight hours carry no astro score. */
export function buildNight(forecast, astro, now = new Date()) {
  const night = selectNight(forecast, now);
  if (!night) throw new Error('Prognoza nie obejmuje najbliższej nocy.');
  const until = night.start + 86400;
  const times = forecast.hourly?.time || [];
  const hours = [];
  times.forEach((time, index) => {
    if (time + 3600 <= night.start || time >= until) return;
    const daylight = time >= night.end && (!night.nextSunset || time + 3600 <= night.nextSunset);
    const cloud = ensemble(forecast.hourly, 'cloud_cover', index);
    if (!cloud) return;
    const rain = ensemble(forecast.hourly, 'precipitation', index);
    const humidity = ensemble(forecast.hourly, 'relative_humidity_2m', index);
    const rainShare = rain
      ? rain.values.filter((value) => value >= 0.1).length / rain.values.length
      : 0;
    const seeing = seeingScore(seeingAt(astro, time));
    let score = cloudScore(cloud.mean);
    if (seeing !== null && seeing <= 2) score -= 1;
    if (humidity && humidity.mean >= 95) score -= 1;
    if (rainShare >= 0.25) score = Math.min(score, 2);
    if (rainShare >= 0.5) score = 1;
    score = Math.max(1, Math.min(5, score));
    hours.push({
      time,
      cloud: Math.round(cloud.mean),
      rainShare,
      rain: rain ? rain.mean : 0,
      seeing,
      score: daylight ? null : score,
      daylight,
      uncertain: cloud.spread >= 30,
      models: cloud.values.length,
    });
  });
  return { ...night, until, hours, moon: moonIllumination((night.start + night.end) / 2) };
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
