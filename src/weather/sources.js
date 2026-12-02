// Turns keyed forecast providers into one shape the night scorer can average
// with the Open-Meteo models: a named, weighted source with time series.

/** meteoblue is a learning multimodel with station corrections, so it counts most. */
export const SOURCE_WEIGHTS = { meteoblue: 12, tomorrow: 2 };

const METEOBLUE_FIELDS = {
  lowclouds: 'low',
  midclouds: 'mid',
  highclouds: 'high',
  totalcloudcover: 'total',
  precipitation_probability: 'rainProbability',
  relativehumidity: 'humidity',
  temperature: 'temperature',
  moonlight_clearsky: 'moonlight',
  seeing_arcsec: 'seeingArcsec',
};

/**
 * One section per time step (data_1h, data_3h, ...), finest first, so a
 * variable present in several packages is read from the most detailed one.
 */
export function parseMeteoblue(body) {
  const sections = [];
  for (const [name, data] of Object.entries(body || {})) {
    const match = /^data_(\d+)(min|h)$/.exec(name);
    if (!match || !Array.isArray(data?.time)) continue;
    const step = +match[1] * (match[2] === 'h' ? 3600 : 60);
    const series = {};
    for (const [field, key] of Object.entries(METEOBLUE_FIELDS))
      if (Array.isArray(data[field])) series[key] = data[field];
    sections.push({ step, time: data.time.map(toUnix), series });
  }
  sections.sort((a, b) => a.step - b.step);
  return sections.length ? { name: 'meteoblue', weight: SOURCE_WEIGHTS.meteoblue, sections } : null;
}

/** Tomorrow.io reports total cloud only; a cloud base above 6 km is treated as thin cirrus. */
export function parseTomorrow(body) {
  const hourly = body?.timelines?.hourly;
  if (!Array.isArray(hourly) || !hourly.length) return null;
  const pick = (key) => hourly.map((item) => item.values?.[key] ?? null);
  return {
    name: 'tomorrow',
    weight: SOURCE_WEIGHTS.tomorrow,
    sections: [
      {
        step: 3600,
        time: hourly.map((item) => toUnix(item.time)),
        series: {
          total: pick('cloudCover'),
          cloudBase: pick('cloudBase'),
          rainProbability: pick('precipitationProbability'),
          humidity: pick('humidity'),
          temperature: pick('temperature'),
        },
      },
    ],
  };
}

function toUnix(value) {
  if (typeof value === 'number') return value > 1e11 ? Math.round(value / 1000) : value;
  return Math.round(Date.parse(value) / 1000);
}

/** Value of one variable at the hour, from the point closest to it within half a step. */
export function valueAt(source, variable, time) {
  for (const section of source?.sections || []) {
    const values = section.series[variable];
    if (!values) continue;
    let best = null;
    section.time.forEach((point, index) => {
      const distance = Math.abs(point - time);
      if (
        distance <= section.step / 2 &&
        typeof values[index] === 'number' &&
        (!best || distance < best.distance)
      )
        best = { distance, value: values[index] };
    });
    if (best) return best.value;
  }
  return null;
}
