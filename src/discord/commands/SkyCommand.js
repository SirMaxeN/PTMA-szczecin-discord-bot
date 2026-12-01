import { defer, reply } from '../interactions/responses.js';
import { skyForecastMessage } from '../messages/skyForecast.js';

/** /niebo: a private observing forecast, available to every member of the server. */
export class SkyCommand {
  constructor(forecast, allowedGuild) {
    Object.assign(this, { forecast, allowedGuild });
  }

  execute(interaction) {
    if (!interaction.guild_id || (this.allowedGuild && interaction.guild_id !== this.allowedGuild))
      return reply('Użyj polecenia na skonfigurowanym serwerze.');
    if (!this.forecast) return reply('Prognoza nieba nie jest jeszcze skonfigurowana.');
    return defer(async () => {
      try {
        return skyForecastMessage(await this.forecast.night());
      } catch {
        return {
          content: 'Nie udało się pobrać prognozy. Spróbuj za kilka minut.',
          allowed_mentions: { parse: [] },
        };
      }
    });
  }
}
