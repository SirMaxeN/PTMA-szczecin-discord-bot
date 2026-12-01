import en from '../../locales/activity.en.json' with { type: 'json' };
import pl from '../../locales/activity.pl.json' with { type: 'json' };
import { reply, defer } from '../interactions/responses.js';
import { cameraPanel } from '../messages/cameraPanel.js';

export class SkycamCommand {
  constructor(discord) {
    this.discord = discord;
  }

  execute(interaction) {
    const text = interaction.locale === 'pl' ? pl : en;
    if (process.env.ACTIVITY_ENABLED !== 'true') return reply(text.disabled);
    return defer(async () => {
      const channel =
        interaction.data.options?.find((option) => option.name === 'channel')?.value ||
        interaction.channel_id;
      await this.discord.validateChannel(interaction.guild_id, channel);
      const panel = cameraPanel(text);
      await this.discord.request(
        `channels/${channel}/messages`,
        'POST',
        {
          ...panel.body,
          nonce: this.discord.nonce(interaction.guild_id, `allsky:${interaction.id}`),
          enforce_nonce: true,
        },
        panel.files,
      );
      return reply(text.published.replace('{channel}', channel)).data;
    });
  }

  open(interaction, allowedGuild) {
    const text = interaction.locale === 'pl' ? pl : en;
    if (
      !allowedGuild ||
      interaction.guild_id !== allowedGuild ||
      !interaction.member?.user ||
      interaction.message?.author?.id !== interaction.application_id ||
      !interaction.message?.author?.bot
    )
      return reply(text.invalid);
    if (process.env.ACTIVITY_ENABLED !== 'true') return reply(text.disabled);
    return { type: 12 };
  }
}
