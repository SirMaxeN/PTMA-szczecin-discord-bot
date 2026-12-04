import { SkycamCommand } from './SkycamCommand.js';
import { SkyCommand } from './SkyCommand.js';
import activityEn from '../../locales/activity.en.json' with { type: 'json' };
import activityPl from '../../locales/activity.pl.json' with { type: 'json' };
import { CommandAccess } from '../interactions/CommandAccess.js';
import { SetupViews } from '../views/SetupViews.js';
import { SetupCommand } from './SetupCommand.js';
import { ForumFetchCommand } from './ForumFetchCommand.js';
import { forecastGuideAction, openForecastGuide } from '../messages/forecastGuide.js';
import { openObservingMap } from '../ObservingMapPosts.js';
import { reply } from '../interactions/responses.js';

export const commandDefinitions = [
  {
    name: 'niebo',
    description: 'Observing weather for the next 24 hours',
    description_localizations: { pl: 'Pogoda do obserwacji na najbliższe 24 godziny' },
    type: 1,
    contexts: [0],
    integration_types: [0],
    default_member_permissions: null,
  },
  {
    name: 'skycam',
    description: activityEn.launchDescription,
    description_localizations: { pl: activityPl.launchDescription },
    type: 1,
    contexts: [0],
    integration_types: [0],
    default_member_permissions: null,
    options: [
      {
        type: 7,
        name: 'channel',
        description: activityEn.channelDescription,
        description_localizations: { pl: activityPl.channelDescription },
        channel_types: [0, 5],
        required: false,
      },
    ],
  },
  {
    name: 'setup',
    description: 'Konfiguracja powiadomień forum',
    type: 1,
    contexts: [0],
    integration_types: [0],
    default_member_permissions: null,
  },
  {
    name: 'forum',
    description: 'Sprawdzanie forum',
    type: 1,
    contexts: [0],
    integration_types: [0],
    default_member_permissions: null,
    options: [
      { type: 1, name: 'fetch', description: 'Sprawdź teraz i wyślij nowe posty na wybrany kanał' },
    ],
  },
];

// Keep registration and dispatch together when adding a slash command.
export function createCommandRegistry(
  database,
  monitor,
  discord,
  allowedGuild,
  cameraMonitor,
  skyForecast,
  weatherPosts,
  mapPosts,
) {
  const sky = new SkyCommand(skyForecast, allowedGuild, weatherPosts);
  const skycam = new SkycamCommand(discord);
  const access = new CommandAccess(database, allowedGuild);
  const views = new SetupViews(database, access, Boolean(mapPosts?.map));
  const fetchCommand = new ForumFetchCommand(database, monitor);
  const setup = new SetupCommand(
    database,
    monitor,
    discord,
    access,
    views,
    fetchCommand,
    cameraMonitor,
    weatherPosts,
    mapPosts,
  );
  const launch = (view, interaction) => {
    if (mapPosts?.map && /^\d+$/.test(interaction.channel_id ?? ''))
      database.recordActivityView(interaction.channel_id, view);
    return { type: 12 };
  };
  const openTimeline = (interaction) => {
    if (
      process.env.ACTIVITY_ENABLED !== 'true' ||
      !skyForecast ||
      !allowedGuild ||
      interaction.guild_id !== allowedGuild ||
      !interaction.member?.user ||
      interaction.message?.author?.id !== interaction.application_id ||
      !interaction.message?.author?.bot ||
      !interaction.channel_id ||
      interaction.channel_id !== database.weatherPost(allowedGuild).channel
    )
      return {
        type: 4,
        data: { content: 'Prognoza 14-dniowa jest dostępna na kanale prognozy.', flags: 64 },
      };
    return launch('forecast', interaction);
  };
  const openMap = (interaction) => {
    if (
      process.env.ACTIVITY_ENABLED !== 'true' ||
      !mapPosts?.map ||
      !allowedGuild ||
      interaction.guild_id !== allowedGuild ||
      !interaction.member?.user ||
      interaction.message?.author?.id !== interaction.application_id ||
      !interaction.message?.author?.bot
    )
      return reply('Mapa obserwacyjna jest dostępna z karty nocy na serwerze PTMA.');
    const state = JSON.parse(database.mapPost(allowedGuild).state);
    if (
      !state.id ||
      state.id !== interaction.message?.id ||
      state.channel !== interaction.channel_id
    )
      return reply('Otwórz mapę z aktualnej karty nocy.');
    return launch('map', interaction);
  };
  return {
    access,
    publicCommands: new Map([['niebo', (interaction) => sky.execute(interaction)]]),
    publicComponents: new Map([
      [
        'allsky:open',
        (interaction) => {
          const result = skycam.open(interaction, allowedGuild);
          return result.type === 12 ? launch('allsky', interaction) : result;
        },
      ],
      ['sky:open', (interaction) => sky.execute(interaction)],
      ['sky:timeline', openTimeline],
      [openObservingMap, openMap],
      [forecastGuideAction, (interaction) => openForecastGuide(interaction, allowedGuild)],
    ]),
    commands: new Map([
      ['skycam', (interaction) => skycam.execute(interaction)],
      ['setup', (interaction) => setup.execute(interaction)],
      ['forum fetch', (interaction) => fetchCommand.execute(interaction)],
    ]),
    components: new Map([['setup', (interaction) => setup.component(interaction)]]),
  };
}
