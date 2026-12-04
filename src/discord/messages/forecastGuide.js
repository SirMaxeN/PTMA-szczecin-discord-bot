import { readFile } from 'node:fs/promises';
import guide from '../../locales/forecastGuide.pl.json' with { type: 'json' };
import { defer, reply } from '../interactions/responses.js';

export const forecastGuideAction = 'sky:guide';
export const forecastGuideRow = {
  type: 1,
  components: [{ type: 2, style: 2, custom_id: forecastGuideAction, label: guide.button }],
};

const filename = 'jak-liczymy-ocene-obserwacji.png';
const image = new URL('../../../public/activity/forecast/guide.png', import.meta.url);

export function openForecastGuide(interaction, allowedGuild) {
  if (
    !allowedGuild ||
    interaction.guild_id !== allowedGuild ||
    !interaction.member?.user ||
    !interaction.application_id ||
    interaction.message?.author?.id !== interaction.application_id ||
    !interaction.message?.author?.bot
  ) {
    return reply(guide.unavailable);
  }
  return defer(async () => {
    const text = {
      content: `**${guide.title}**\n${guide.description}`,
      allowed_mentions: { parse: [] },
    };
    try {
      return {
        ...text,
        attachments: [{ id: 0, filename, description: guide.description }],
        files: [{ name: filename, contentType: 'image/png', data: await readFile(image) }],
        fallback: { ...text, content: `${text.content}\n${guide.unavailable}` },
      };
    } catch (error) {
      console.error('Forecast guide could not be opened.', error.code);
      return reply(guide.unavailable).data;
    }
  });
}
