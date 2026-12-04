import { defer, reply } from '../interactions/responses.js';
import { renderSkyChartPng } from '../messages/skyChart.js';
import { skyForecastChartMessage, skyForecastMessage } from '../messages/skyForecast.js';
import { forecastGuideRow } from '../messages/forecastGuide.js';

/** /niebo: a private observing forecast, available to every member of the server. */
export class SkyCommand {
  constructor(forecast, allowedGuild, weatherPosts) {
    Object.assign(this, { forecast, allowedGuild, weatherPosts });
  }

  execute(interaction) {
    if (!interaction.guild_id || (this.allowedGuild && interaction.guild_id !== this.allowedGuild))
      return reply('Użyj polecenia na skonfigurowanym serwerze.');
    if (!this.forecast) return reply('Prognoza nieba nie jest jeszcze skonfigurowana.');
    return defer(async () => {
      try {
        const now = new Date();
        const { rolling, refreshedNight } = await this.forecast.views(now);
        const sync =
          refreshedNight &&
          this.weatherPosts?.syncCard(interaction.guild_id, refreshedNight).catch(() => {
            console.error('Public weather card could not be refreshed.');
          });
        const components = [forecastGuideRow];
        const fallback = { ...skyForecastMessage(rolling), components };
        try {
          return {
            ...skyForecastChartMessage(rolling, await renderSkyChartPng(rolling, now), fallback),
            components,
          };
        } catch {
          console.error('Sky forecast chart could not be rendered.');
          return fallback;
        } finally {
          await sync;
        }
      } catch {
        return {
          content: 'Nie udało się pobrać prognozy. Spróbuj za kilka minut.',
          allowed_mentions: { parse: [] },
        };
      }
    });
  }
}
