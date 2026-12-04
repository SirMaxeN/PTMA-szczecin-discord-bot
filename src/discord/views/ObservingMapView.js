import { reply } from '../interactions/responses.js';

export function observingMapSetup(interaction, settings, feedback = '') {
  const id = (action) => `setup:${interaction.member.user.id}:${action}`;
  const channel = settings.channel ?? settings.forecastChannel;
  return reply(
    [
      '**Mapa obserwacyjna**',
      channel
        ? `Kanał: <#${channel}>${settings.channel ? '' : ' · wspólny z prognozą'}`
        : 'Wybierz kanał karty nocy lub skonfiguruj kanał prognozy.',
      settings.enabled
        ? 'Publikacja automatyczna jest włączona · co 3 godziny.'
        : 'Publikacja automatyczna jest wyłączona.',
      ...(feedback ? ['', feedback] : []),
    ].join('\n'),
    [
      {
        type: 1,
        components: [
          {
            type: 8,
            custom_id: id('map-channel'),
            channel_types: [0, 5],
            placeholder: 'Wybierz kanał karty nocy',
            ...(settings.channel
              ? { default_values: [{ id: settings.channel, type: 'channel' }] }
              : {}),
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
            custom_id: id('map-channel-default'),
            label: 'Użyj kanału prognozy',
            disabled: !settings.channel,
          },
          {
            type: 2,
            style: settings.enabled ? 4 : 3,
            custom_id: id(settings.enabled ? 'map-off' : 'map-on'),
            label: settings.enabled ? 'Wyłącz publikację' : 'Włącz publikację',
            disabled: !channel && !settings.enabled,
          },
          {
            type: 2,
            style: 1,
            custom_id: id('map-refresh'),
            label: 'Odśwież teraz',
            disabled: !channel,
          },
        ],
      },
    ],
  );
}
