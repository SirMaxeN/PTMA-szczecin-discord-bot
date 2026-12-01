import { SkycamCommand } from './SkycamCommand.js';
import { SkyCommand } from './SkyCommand.js';
import activityEn from '../../locales/activity.en.json' with { type: 'json' };
import activityPl from '../../locales/activity.pl.json' with { type: 'json' };
import { CommandAccess } from '../interactions/CommandAccess.js';
import { SetupViews } from '../views/SetupViews.js';
import { SetupCommand } from './SetupCommand.js';
import { ForumFetchCommand } from './ForumFetchCommand.js';

export const commandDefinitions = [
  {
    name: 'niebo',
    description: 'Sky forecast for observing: 24 hours from sunset',
    description_localizations: { pl: 'Prognoza do obserwacji: 24 godziny od zachodu słońca' },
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
) {
  const sky = new SkyCommand(skyForecast, allowedGuild);
  const skycam = new SkycamCommand(discord);
  const access = new CommandAccess(database, allowedGuild);
  const views = new SetupViews(database, access);
  const fetchCommand = new ForumFetchCommand(database, monitor);
  const setup = new SetupCommand(
    database,
    monitor,
    discord,
    access,
    views,
    fetchCommand,
    cameraMonitor,
  );
  return {
    access,
    publicCommands: new Map([['niebo', (interaction) => sky.execute(interaction)]]),
    publicComponents: new Map([
      ['allsky:open', (interaction) => skycam.open(interaction, allowedGuild)],
    ]),
    commands: new Map([
      ['skycam', (interaction) => skycam.execute(interaction)],
      ['setup', (interaction) => setup.execute(interaction)],
      ['forum fetch', (interaction) => fetchCommand.execute(interaction)],
    ]),
    components: new Map([['setup', (interaction) => setup.component(interaction)]]),
  };
}
