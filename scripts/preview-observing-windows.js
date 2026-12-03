import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { renderSkyChartPng } from '../src/discord/messages/skyChart.js';
import { observingWindows } from '../src/weather/observingWindows.js';

const sample = JSON.parse(
  readFileSync(new URL('../tests/fixtures/sky-forecast-sample.json', import.meta.url)),
);
const output = new URL('../local-artifacts/observing-windows/', import.meta.url);
mkdirSync(output, { recursive: true });

const hour = 3600;
const start = sample.start;
const time = (index) => start + index * hour;
const window = (start, end, conditional = false) => ({
  start: time(start),
  end: time(end),
  conditional,
});

const scenarios = [
  {
    name: '01-full-moon-no-planets',
    phaseIcon: 'fullMoon',
    note: 'Pełnia nad horyzontem · blask ogranicza słabe galaktyki i mgławice.',
    moonWarning: true,
    moon: [window(3, 12)],
    planets: [],
    deepSky: [window(5, 10, true), window(12, 14)],
    imaging: [],
    illumination: 100,
    weather: (index) => (index < 3 || index >= 13 ? [12, 8, 29] : [8, 4, 17]),
  },
  {
    name: '02-new-moon-with-planets',
    phaseIcon: 'newMoon',
    note: 'Nów · brak blasku Księżyca. Wysokie chmury ograniczają kontrast Saturna na początku wieczoru.',
    moon: [],
    moonEmpty: 'Nów · tarcza nieoświetlona',
    planets: [
      { name: 'Saturn', icon: 'saturn', windows: [window(5, 8, true), window(8, 10)] },
      { name: 'Jowisz', icon: 'jupiter', windows: [window(8, 14)] },
    ],
    deepSky: [window(8, 14)],
    imaging: [window(9, 14)],
    illumination: 0,
    weather: (index) => (index < 8 ? [9, 6, 62] : [3, 2, 6]),
  },
  {
    name: '03-all-observing-modes',
    phaseIcon: 'moon',
    note: 'Cienki sierp zachodzi wieczorem · później ciemne tło sprzyja głębokiemu niebu i astrofoto.',
    moon: [window(1, 5)],
    planets: [
      { name: 'Saturn', icon: 'saturn', windows: [window(3, 10)] },
      { name: 'Jowisz', icon: 'jupiter', windows: [window(6, 14)] },
      { name: 'Mars', icon: 'mars', windows: [window(9, 16)] },
    ],
    deepSky: [window(5, 14)],
    imaging: [window(6, 14)],
    illumination: 14,
    weather: (index) => (index < 5 ? [5, 6, 17] : [2, 2, 4]),
  },
];

for (const { name, illumination, weather, ...observingPreview } of scenarios) {
  const hours = sample.hours.map((slot, index) => {
    const layers = weather(index);
    const moonAboveHorizon = observingPreview.moon.some(
      ({ start, end }) => slot.time >= start && slot.time < end,
    );
    return {
      ...slot,
      layers,
      rainShare: 0,
      uncertain: false,
      moonlight: moonAboveHorizon ? illumination : 0,
      seeing: index < 5 ? 3 : 4,
      score: slot.daylight
        ? null
        : layers[2] >= 50 || (illumination >= 50 && moonAboveHorizon)
          ? 3
          : 4,
    };
  });
  const forecast = {
    ...sample,
    hours,
    forecastFetchedAt: time(-1) * 1000,
    observingPreview,
  };
  writeFileSync(
    new URL(`${name}.png`, output),
    await renderSkyChartPng(forecast, new Date(time(7) * 1000)),
  );
}

const daylightScenarios = [
  { name: '06-daytime-moon-and-sun', day: 3, highCloud: 6 },
  { name: '07-daytime-moon-with-clouds', day: 3, highCloud: 50 },
  { name: '08-new-moon-sun-only', day: 9, highCloud: 6 },
];

for (const { name, day, highCloud } of daylightScenarios) {
  const firstSlot = Date.UTC(2026, 11, day, 14) / 1000;
  const start = firstSlot + 45 * 60;
  const end = firstSlot + 17 * hour;
  const hours = sample.hours.slice(0, 24).map((slot, index) => {
    const time = firstSlot + index * hour;
    const daylight = time >= end;
    return {
      ...slot,
      time,
      daylight,
      score: daylight ? null : 4,
      layers: [3, 2, daylight ? highCloud : 6],
      moonlight: 0,
      rainShare: 0,
      uncertain: false,
      seeing: 4,
      humidity: 70,
      hasCloudLayers: true,
      hasPrecipitation: true,
    };
  });
  const forecast = { ...sample, start, end, hours };
  forecast.observingWindows = observingWindows(forecast, 53.43, 14.55);
  writeFileSync(new URL(`${name}.png`, output), await renderSkyChartPng(forecast, null));
}
