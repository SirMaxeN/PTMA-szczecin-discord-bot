import { reply } from '../interactions/responses.js';
import { Database } from '../../storage/Database.js';

const intervalLabels = new Map([
  [15, 'co 15 minut'],
  [30, 'co 30 minut'],
  [60, 'co godzinę'],
  [120, 'co 2 godziny'],
  [180, 'co 3 godziny'],
  [360, 'co 6 godzin (4 razy dziennie)'],
  [720, 'co 12 godzin (2 razy dziennie)'],
]);

const unix = (iso) => Math.floor(new Date(iso).getTime() / 1000);

/** /setup section for the AllSky camera health check. */
export class CameraMonitorView {
  static render(interaction, database, cameraMonitor) {
    const user = interaction.member.user.id;
    const settings = database.cameraSettings(interaction.guild_id);
    const cameras = cameraMonitor?.cameras() || [];
    const statuses = new Map(
      database.cameraStatuses(interaction.guild_id).map((status) => [status.camera, status]),
    );
    const describe = (camera, detailed) => {
      const status = statuses.get(camera.id);
      if (!status?.state) return `• ${camera.name}: jeszcze nie sprawdzano`;
      if (!detailed) return `• ${camera.name}: ${status.state === 'up' ? '✅' : '❌'}`;
      const checked = `ostatnio <t:${unix(status.checked)}:R>`;
      if (status.state === 'up') return `• ${camera.name}: ✅ działa (${checked})`;
      if (!status.message && !status.dismissed)
        return `• ${camera.name}: ⏳ przerwa od <t:${unix(status.since)}:t>, trwa sprawdzanie (${checked})`;
      return `• ${camera.name}: ❌ nie działa od <t:${unix(status.since)}:f>, ${checked}${status.reason ? ` — ${status.reason}` : ''}`;
    };
    const compose = (list) =>
      [
        '**Forum Bot · AllSky**',
        `Kanał komunikatów: ${settings.channel ? `<#${settings.channel}>` : 'nie wybrano — kontrola wyłączona'}`,
        `Sprawdzanie: **${intervalLabels.get(settings.interval)}** (Europe/Warsaw, o pełnych godzinach).`,
        `Alert po **${settings.outage_minutes} min** od wykrycia przerwy.`,
        cameras.length
          ? list
          : 'Brak kamer z adresem kontrolnym (`checkUrl`) w konfiguracji serwera.',
        'Pierwszy błąd jest sprawdzany ponownie po 30 sekundach. Do czasu alertu bot sprawdza kamerę co 5 minut, a po wysłaniu alertu co 15 minut. Powrót obrazu zeruje licznik i usuwa istniejący alert.',
      ].join('\n');
    // Discord messages hold at most 2000 characters; shorten long camera lists.
    let content = compose(cameras.map((camera) => describe(camera, true)).join('\n'));
    if (content.length > 2000)
      content = compose(cameras.map((camera) => describe(camera, false)).join('\n'));
    for (let shown = cameras.length - 1; content.length > 2000 && shown > 0; shown--)
      content = compose(
        [
          ...cameras.slice(0, shown).map((camera) => describe(camera, false)),
          `… i ${cameras.length - shown} więcej`,
        ].join('\n'),
      );
    return reply(content, [
      {
        type: 1,
        components: [
          {
            type: 8,
            custom_id: `setup:${user}:allsky-channel`,
            channel_types: [0, 5],
            placeholder: 'Kanał komunikatów o awarii kamery',
            min_values: 1,
            max_values: 1,
            ...(settings.channel
              ? { default_values: [{ id: settings.channel, type: 'channel' }] }
              : {}),
          },
        ],
      },
      {
        type: 1,
        components: [
          {
            type: 3,
            custom_id: `setup:${user}:allsky-interval`,
            placeholder: 'Jak często sprawdzać kamerę',
            min_values: 1,
            max_values: 1,
            options: [...intervalLabels].map(([value, label]) => ({
              label: label[0].toUpperCase() + label.slice(1),
              value: String(value),
              default: value === settings.interval,
            })),
          },
        ],
      },
      {
        type: 1,
        components: [
          {
            type: 3,
            custom_id: `setup:${user}:allsky-outage-minutes`,
            placeholder: 'Po jakim czasie wysłać alert',
            options: Database.cameraOutageMinutes.map((minutes) => ({
              label: `${minutes} min`,
              value: String(minutes),
              default: minutes === settings.outage_minutes,
            })),
          },
        ],
      },
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 1,
            label: 'Sprawdź teraz',
            custom_id: `setup:${user}:allsky-check`,
            disabled: !settings.channel || !cameras.length,
          },
          {
            type: 2,
            style: 4,
            label: 'Wyłącz kontrolę',
            custom_id: `setup:${user}:allsky-off`,
            disabled: !settings.channel,
          },
          { type: 2, style: 2, label: 'Wróć', custom_id: `setup:${user}:menu` },
        ],
      },
    ]);
  }
}
