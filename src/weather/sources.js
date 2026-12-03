// Normalizes meteoblue packages into named hourly or sub-hourly time series.

const METEOBLUE_WEIGHT = 12;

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
  return sections.length ? { name: 'meteoblue', weight: METEOBLUE_WEIGHT, sections } : null;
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
