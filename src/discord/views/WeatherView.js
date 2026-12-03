import { reply } from '../interactions/responses.js';

export const weatherDurations = Array.from({ length: 12 }, (_, index) => index + 1);

export class WeatherView {
  static render(interaction, { channel, alerts, duration }) {
    const id = (action) => `setup:${interaction.member.user.id}:${action}`;
    return reply(
      [
        '**Prognoza obserwacyjna**',
        channel ? `Kanał: <#${channel}>` : 'Automatyczna prognoza jest wyłączona.',
        'Bot aktualizuje jeden post co 3 godziny.',
        alerts
          ? `Alert: włączony · minimum ${duration} kolejnych godz. z oceną 4–5/5.`
          : 'Alert: wyłączony.',
      ].join('\n'),
      [
        {
          type: 1,
          components: [
            {
              type: 8,
              channel_types: [0, 5],
              custom_id: id('weather-channel'),
              placeholder: 'Wybierz kanał prognozy i alertów',
              ...(channel ? { default_values: [{ id: channel, type: 'channel' }] } : {}),
            },
          ],
        },
        {
          type: 1,
          components: [
            {
              type: 3,
              custom_id: id('weather-duration'),
              placeholder: 'Minimum godzin dobrej pogody',
              options: weatherDurations.map((hours) => ({
                value: String(hours),
                label: `${hours} godz.`,
                default: hours === duration,
              })),
            },
          ],
        },
        {
          type: 1,
          components: [
            { type: 2, style: 2, custom_id: id('menu'), label: 'Wstecz' },
            {
              type: 2,
              style: 2,
              custom_id: id(alerts ? 'weather-alerts-off' : 'weather-alerts-on'),
              label: alerts ? 'Wyłącz alerty' : 'Włącz alerty',
            },
            {
              type: 2,
              style: 4,
              custom_id: id('weather-off'),
              label: 'Wyłącz prognozę',
              disabled: !channel,
            },
          ],
        },
        {
          type: 1,
          components: [
            {
              type: 2,
              style: 2,
              custom_id: id('weather-test-update'),
              label: 'Testowa aktualizacja pogody',
              disabled: !channel,
            },
            {
              type: 2,
              style: 2,
              custom_id: id('weather-test-alert'),
              label: 'Testowy alert',
              disabled: !channel,
            },
            {
              type: 2,
              style: 4,
              custom_id: id('weather-test-remove'),
              label: 'Usuń testowy alert',
            },
          ],
        },
      ],
    );
  }
}
