import { openForecast, reportForecastError } from './timeline.js';

async function loadForecast() {
  const response = await fetch('./data.json');
  if (!response.ok) throw new Error('Forecast unavailable');
  await openForecast(await response.json());
}

loadForecast().catch(reportForecastError);
