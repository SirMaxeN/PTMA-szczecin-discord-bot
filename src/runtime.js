import { ThreadedForumDelivery } from './discord/ThreadedForumDelivery.js';
import { Database } from './storage/Database.js';
import { DiscordApi } from './discord/DiscordApi.js';
import { ForumClient } from './forum/ForumClient.js';
import { ForumMonitor } from './forum/ForumMonitor.js';
import { Commands } from './discord/Commands.js';
import { loadPrivateConfig } from './config.js';
import { CameraCatalog } from './activity/CameraCatalog.js';
import { CameraMonitor } from './cameras/CameraMonitor.js';
import { WeatherPosts } from './weather/WeatherPosts.js';
import { SkyForecast } from './weather/SkyForecast.js';
import { ObservingMapService } from './activity/ObservingMapService.js';
import { DarkSkySites } from './activity/DarkSkySites.js';
import { ObservingMapPosts } from './discord/ObservingMapPosts.js';
import { resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { existsSync } from 'node:fs';

export function runtime() {
  loadPrivateConfig();
  process.umask(0o077);
  if (!process.env.DISCORD_API_BASE_URL)
    throw new Error('Configure DISCORD_API_BASE_URL in the private environment.');
  if (!process.env.FORUM_URL) throw new Error('Configure FORUM_URL in the private environment.');
  const database = new Database(process.env.DATABASE_PATH || './data/forum.sqlite');
  const discord = new DiscordApi(process.env.DISCORD_BOT_TOKEN);
  const forum = new ForumClient({
    url: process.env.FORUM_URL,
    name: process.env.FORUM_NAME || 'Forum',
    breadcrumbPrefix: process.env.FORUM_BREADCRUMB_PREFIX || '',
    username: process.env.FORUM_USERNAME,
    password: process.env.FORUM_PASSWORD,
    sessionPath: process.env.FORUM_SESSION_PATH || './data/forum-session.json',
  });
  const threadedDelivery = new ThreadedForumDelivery(database, discord, forum);
  const monitor = new ForumMonitor(database, forum, discord, threadedDelivery);
  const cameraMonitor = new CameraMonitor(
    database,
    discord,
    new CameraCatalog({
      camerasFile: process.env.ACTIVITY_CAMERAS_FILE,
      streamPath: process.env.ACTIVITY_STREAM_PATH,
      checkUrl: process.env.ACTIVITY_CAMERA_CHECK_URL,
    }),
  );
  const skyForecast = process.env.SKY_LATITUDE
    ? new SkyForecast(database, {
        latitude: Number(process.env.SKY_LATITUDE),
        longitude: Number(process.env.SKY_LONGITUDE),
        place: process.env.SKY_PLACE_NAME || 'wybrane miejsce',
        cacheMinutes: Number(process.env.SKY_CACHE_MINUTES || 180),
        meteoblue: {
          key: process.env.METEOBLUE_API_ENABLED === 'false' ? '' : process.env.METEOBLUE_API_KEY,
          attributionUrl: process.env.METEOBLUE_ATTRIBUTION_URL,
          packages: process.env.METEOBLUE_PACKAGES,
          cacheMinutes: Number(process.env.METEOBLUE_CACHE_MINUTES || 480),
        },
      })
    : null;
  const weatherPosts = new WeatherPosts(database, discord, skyForecast);
  const mapDirectory = pathToFileURL(
    resolve(process.env.OBSERVING_MAP_DIRECTORY || './data/observing-map') + sep,
  );
  const observingMap =
    skyForecast &&
    process.env.ACTIVITY_ENABLED === 'true' &&
    existsSync(new URL('ptma-sites.kml', mapDirectory))
      ? new ObservingMapService(
          database,
          skyForecast,
          mapDirectory,
          process.env.DARKSKYSITES_API_KEY
            ? new DarkSkySites(database, process.env.DARKSKYSITES_API_KEY)
            : null,
        )
      : null;
  const mapPosts = new ObservingMapPosts(database, discord, observingMap);
  // Alerts list the map's PTMA sites with a good window in the same night.
  weatherPosts.map = observingMap;
  return {
    database,
    discord,
    forum,
    monitor,
    threadedDelivery,
    cameraMonitor,
    weatherPosts,
    skyForecast,
    observingMap,
    mapPosts,
    commands: new Commands(
      database,
      monitor,
      discord,
      process.env.DISCORD_GUILD_ID,
      cameraMonitor,
      skyForecast,
      weatherPosts,
      mapPosts,
    ),
  };
}
