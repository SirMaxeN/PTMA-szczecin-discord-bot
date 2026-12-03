# PTMA Szczecin Discord Bot project map

See [README.md](README.md) for running and deploying the bot. See [docs/ACTIVITY.md](docs/ACTIVITY.md) for camera configuration, Discord URL mappings, and playback behavior.

See [docs/OBSERVING-PLAN.md](docs/OBSERVING-PLAN.md) for the planned observing map, forecast charts, daily post, and alerts.

## Where to make changes

| Area                                  | Where to start                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Forum login and parsing               | [ForumClient.js](src/forum/ForumClient.js) signs in and fetches pages. [forum/parsing/](src/forum/parsing/) extracts posts, dates, and topic URLs from HTML.                                                                                                                                                                          |
| Forum schedule and new posts          | [ForumSchedule.js](src/forum/ForumSchedule.js) calculates when checks are due. [ForumMonitor.js](src/forum/ForumMonitor.js) checks for new posts and tracks deliveries.                                                                                                                                                               |
| Notifications and reply threads       | [forumNotification.js](src/discord/messages/forumNotification.js) formats messages. [ThreadedForumDelivery.js](src/discord/ThreadedForumDelivery.js) routes topics to the channel and replies to their threads.                                                                                                                       |
| Commands, permissions, and `/setup`   | [registry.js](src/discord/commands/registry.js) defines commands and maps them to handlers. [SetupCommand.js](src/discord/commands/SetupCommand.js) handles menu actions, [views/](src/discord/views/) renders menus, and [CommandAccess.js](src/discord/interactions/CommandAccess.js) checks permissions.                           |
| `/skycam` and the AllSky panel        | [SkycamCommand.js](src/discord/commands/SkycamCommand.js) handles the command and launch button. [cameraPanel.js](src/discord/messages/cameraPanel.js) assembles the Discord message.                                                                                                                                                 |
| AllSky playback and camera list       | [activity/](activity/) contains the frontend and HLS player. [ActivityHttp.js](src/activity/ActivityHttp.js) serves the Activity, and [CameraCatalog.js](src/activity/CameraCatalog.js) loads and validates the camera list.                                                                                                          |
| Camera checks and outage notices      | [CameraMonitor.js](src/cameras/CameraMonitor.js) runs checks and manages notices. [CameraProbe.js](src/cameras/CameraProbe.js) checks the HLS playlist and a media segment.                                                                                                                                                           |
| `/niebo` forecast and observing score | [sources.js](src/weather/sources.js) fetches weather data, [SkyForecast.js](src/weather/SkyForecast.js) combines and caches forecasts, and [nightForecast.js](src/weather/nightForecast.js) calculates the forecast window and scores conditions. [skyForecast.js](src/discord/messages/skyForecast.js) formats the Discord response. |
| Startup, HTTP, and storage            | [app.js](app.js) starts the server. [startup.cjs](startup.cjs) is the hosting entry point. [runtime.js](src/runtime.js) wires up the services, [InteractionServer.js](src/http/InteractionServer.js) handles Discord interactions, and [Database.js](src/storage/Database.js) stores state in SQLite.                                 |

## Configuration and local files

| Path                                                              | Purpose                                                                                                                                             |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`.env.example`](.env.example) and `.env`                         | The template and local configuration for the forum, Discord, cameras, and forecast providers.                                                       |
| [`.deploy.example.psd1`](.deploy.example.psd1) and `.deploy.psd1` | The template and private settings for [scripts/deploy.ps1](scripts/deploy.ps1).                                                                     |
| `data/`                                                           | The default location for the SQLite database, forum session, and optional `secrets.json` created by [configure-secrets.cmd](configure-secrets.cmd). |
| `assets/` and `local-artifacts/`                                  | Local banner artwork and working files. The Activity development log, when present, is in `local-artifacts/activity-work/STATE.md`.                 |
| `public/activity/`                                                | Build output from `npm run build:activity`. Edit the source in [activity/](activity/).                                                              |

Git ignores `.env`, `.deploy.psd1`, `data/`, `assets/`, `local-artifacts/`, and `public/activity/`.

## Common commands

| Command                   | What it does                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------ |
| `npm ci --ignore-scripts` | Installs dependencies from `package-lock.json`. The project requires Node.js 24 or later.        |
| `npm run build:activity`  | Builds the AllSky frontend. Run before tests on a fresh checkout or after editing `activity/`.   |
| `npm test`                | Runs the [tests/](tests/) suite for the forum, threads, AllSky, camera monitoring, and `/niebo`. |
| `npm run forum:check`     | Checks forum login and reads the index without posting to Discord.                               |
| `npm start`               | Starts the HTTP server and scheduled checks using the local configuration.                       |
| `npm run register`        | Replaces the application's command list on the configured Discord server.                        |
| `npm run maintenance`     | Runs checks that are due. On the host, cron calls it every minute.                               |
