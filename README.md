# PTMA Szczecin Discord Bot

The bot sends notifications from an Asgaros forum to Discord. It runs on Node.js 24, provides a private settings menu, and stores delivery state in SQLite. The forum URL, Discord IDs, and deployment settings come from private configuration.

Use the [project map](PROJECT-MAP.md) to find the code, configuration, and scripts for each feature.

## Features

- Detects new topics and replies, including posts on later pages of a topic.
- Sends a separate notification for each post with a linked title, forum section, author, and publication time.
- Can include an excerpt from the post. The limit ranges from 100 to 1,500 characters in steps of 100 and defaults to 500. Images appear as `[zdjęcie]` placeholders.
- Checks the forum on a schedule or on demand. Scheduled checks send a message only when there are new posts.
- Tracks deliveries independently of the read status on the forum.

## Commands and settings

`/setup` opens a private menu. Choose **Forum fetch** to set the channel, schedule, and notification content. The **Help** button (“Pomoc”) explains each option.

`/forum fetch` checks the forum immediately and sends new posts. If there are no new posts, it replies privately. **Local preview** (“Podgląd lokalny”) shows results only to the person who requested them. Previewing leaves the posts available for delivery.

The **AllSky** section of `/setup` sets the notice channel and check interval. Intervals range from 15 minutes to 12 hours. The default is six hours, at 00:00, 06:00, 12:00, and 18:00. After two failed checks 30 seconds apart, the bot posts an outage notice in the selected channel and checks again every 15 minutes. It deletes the notice when the stream recovers. Manually deleting a notice suppresses it for the rest of that outage. See [docs/ACTIVITY.md](docs/ACTIVITY.md).

`/niebo` returns a private observing forecast for 24 hours starting at the current hour. The scheduled channel post covers 24 hours from the current or next sunset. The forecast includes temperature, cloud cover in three layers, precipitation chance, seeing, the illuminated fraction of the Moon above the horizon, and an observing score from 1 to 5. High clouds count half toward the cloud score. The forecast combines Open-Meteo models, 7Timer! seeing, and jet-stream speed, with optional meteoblue data. Available weather model values are combined with a weighted average. meteoblue has the largest individual weight. The lunar disk percentage is calculated locally. API keys are loaded from the server environment and omitted from cache keys. The command is available to members of the configured server.

In `/setup` under **Prognoza obserwacyjna**, choose a channel for a silent forecast post that is edited every three hours. Good-weather alerts are separate messages without mentions. The default threshold is four consecutive hours scored 4 or 5. Alerts expire automatically, and their threshold and availability can be changed in the same panel.

The forum schedule has a start time, end time, and an interval of 30 minutes or 1, 2, or 4 hours. The bot always checks at the start and end times. For example, a two-hour interval from 11:00 to 16:00 gives checks at 11:00, 13:00, 15:00, and 16:00. The 30-minute schedule runs on the hour and half-hour. Times use `Europe/Warsaw`. A schedule can cross midnight, and matching start and end times cover the full day.

**Pause checks** (“Wstrzymaj sprawdzanie”) pauses scheduled checks while leaving manual checks available. When resumed, the bot picks up posts from the pause. **Remove notification channel** (“Usuń kanał powiadomień”) clears the destination and stops scheduled checks. The Discord channel itself remains available.

Administrators and roles selected under **Authorized roles** (“Upoważnione role”) can use the restricted commands. Only administrators can change that list. Each settings interaction checks permissions and verifies who opened the panel. Discord may still show restricted commands to users who cannot run them.

## Replies in threads

Replies always go to threads.

A new topic creates a single channel message. The first reply creates a public thread under that message, and later replies go to the same thread. If the first detected reply belongs to an older topic, the bot finds the existing opening message or posts the first forum entry to give the thread a starting point.

The database stores each association by channel and topic URL. The bot matches existing messages and active or archived threads by the forum link. It reopens archived threads and respects moderator locks. In addition to its basic permissions, the bot needs **Read Message History**, **Create Public Threads**, and **Send Messages in Threads**.

Moving previously sent messages is a separate, one-time administrative operation.

## Getting started

You need Node.js 24 or later, a Discord application configured for HTTP interactions, and an account with permission to read the target forum.

1. Copy `.env.example` to `.env`.
2. Set `FORUM_URL`, `DISCORD_API_BASE_URL`, `DISCORD_APPLICATION_ID`, and `DISCORD_PUBLIC_KEY` in your private configuration.
3. Set the forum username and password, the Discord bot token, and the guild ID. Use environment variables or run `configure-secrets.cmd` to save them in the private `data/secrets.json` file.
4. Install dependencies, build AllSky, and run tests. Use the remaining commands to check the forum connection, register the bot commands, and start the bot.

```sh
npm ci --ignore-scripts
npm run build:activity
npm test
npm run forum:check
npm run register
npm start
```

`forum:check` verifies forum login and reads the index without sending Discord messages. `register` replaces this application's command list on the configured Discord server. In the Discord Developer Portal, set the Interactions Endpoint URL to your deployment's `/interactions` route. Include the `HTTP_BASE_PATH` prefix when configured.

The bot needs **View Channels**, **Send Messages**, and **Embed Links** in the selected channel. No privileged Gateway intents are required.

## Private configuration

| Variable                                          | Purpose                                                                                                                     |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `FORUM_URL`                                       | Required forum URL.                                                                                                         |
| `FORUM_USERNAME`, `FORUM_PASSWORD`                | Forum account credentials.                                                                                                  |
| `FORUM_NAME`                                      | Forum display name in the notification footer.                                                                              |
| `FORUM_BREADCRUMB_PREFIX`                         | Optional prefix removed from section names.                                                                                 |
| `DISCORD_API_BASE_URL`                            | Required base URL for the Discord REST API.                                                                                 |
| `DISCORD_APPLICATION_ID`, `DISCORD_PUBLIC_KEY`    | Application ID and public key for verifying interactions.                                                                   |
| `DISCORD_BOT_TOKEN`, `DISCORD_GUILD_ID`           | Bot token and target server ID.                                                                                             |
| `SECRETS_FILE`                                    | Path to the private credentials file.                                                                                       |
| `DATABASE_PATH`, `FORUM_SESSION_PATH`             | Paths for the database and forum session cookies.                                                                           |
| `HTTP_BASE_PATH`, `PORT`                          | Route prefix and HTTP port.                                                                                                 |
| `ACTIVITY_CAMERA_CHECK_URL`                       | HLS playlist URL to check when no camera catalog is configured.                                                             |
| `SKY_LATITUDE`, `SKY_LONGITUDE`, `SKY_PLACE_NAME` | Location for the `/niebo` forecast.                                                                                         |
| `SKY_CACHE_MINUTES`                               | Open-Meteo refresh interval in minutes. Defaults to 180 and has a minimum of 180.                                           |
| `METEOBLUE_API_KEY`                               | Optional meteoblue API key. The account terms must cover displaying forecasts to Discord members and caching raw responses. |
| `METEOBLUE_API_ENABLED`                           | Defaults to enabled when a key is configured. Set to false to disable meteoblue.                                            |
| `METEOBLUE_ATTRIBUTION_URL`                       | HTTPS meteoblue forecast URL for the configured location. Follow the logo and link requirements of the applicable plan.     |
| `METEOBLUE_PACKAGES`                              | meteoblue packages. Defaults to `clouds-3h`.                                                                                |
| `METEOBLUE_CACHE_MINUTES`                         | meteoblue refresh interval in minutes. Defaults to 480 and has a minimum of 480.                                            |
| `ENV_FILE`                                        | Optional environment file path for `startup.cjs`.                                                                           |

Keep `.env`, `.deploy.psd1`, credentials, sessions, databases, backups, admin panel materials, and deployment artwork private. `.gitignore` excludes private files at their documented locations. The public templates contain example settings.

## How state is stored

The first check records the latest visible post as a starting point. Later checks look for higher post IDs and skip previously delivered entries. SQLite stores settings, delivery IDs, and completed schedule slots. Post text and images are fetched from the forum as needed.

Database locks keep the HTTP process and cron job from checking the forum concurrently. The bot records each delivery separately and can retry a failed delivery. Stable Discord nonces reduce duplicate messages, though a crash between sending a message and recording it can still cause a duplicate. Only new posts create notifications.

The bot sees posts according to the forum account's permissions. Reading a topic can update its read status for that account. The account must meet the forum's sign-in requirements, including any CAPTCHA.

## Deployment

On Windows, double-click `deploy.bat` and confirm with **Y**. It uses the project-local deployment configuration and keeps the window open so you can read the result.

For the local test view, run `npm run preview:forecast` and open `local-artifacts/forecast-activity/index.html`. This file uses sample data offline. Deployments build a separate Activity entry point that loads forecast data from the server. They exclude the local preview files and generator.

For the observational map prototype, save an authorised My Maps KML export as `local-artifacts/observing-map/ptma-sites.kml` and run `npm run preview:observing-map`. The prototype binds to `http://127.0.0.1:4174/`. Use `npm run preview:observing-map -- --card-only` for the PNG. The first run downloads and caches the Natural Earth basemap and the regional Light Pollution Atlas raster. Weather is synthetic. Optionally set `DARKSKYSITES_API_KEY` in the private environment for credited SQM estimates cached for the map catalog. The prototype keeps the export, raster, and point cache under the ignored `local-artifacts/` directory.

The interactive map uses OpenFreeMap as its street basemap and requires no Google Cloud account or key. The server caches basemap resources on disk for 30 days. Run `node --env-file-if-exists=.env scripts/prefetch-basemap.js` on the host to download the whole region in advance.

For the Discord map, place a reviewed site export containing site names and point coordinates in `data/observing-map/ptma-sites.kml` and enable AstroBot's Activity. The runtime exposes live Open-Meteo results and keeps the original data timestamp on fallback. In Discord, use `/setup` → **Mapa obserwacyjna** to inherit the weather channel or select a different one. Publication starts disabled. The card launches the map in the same Discord application as AllSky and the forecast. On mobile, the map requests portrait orientation while AllSky and the forecast request landscape.

Copy `.deploy.example.psd1` to `.deploy.psd1`. Set your host, SSH user and port, SSH key path, application directory, Node environment path, and health check URL. `scripts/deploy.ps1` builds the Activity and runs the tests before uploading. It packages the application files, backs up the deployed code, and requests a restart. Once the health check confirms the new release, the script keeps its upload, the two preceding uploads, and the two latest rollback backups. A failed health check leaves the archives available for recovery.

To restore a retained release, double-click `rollback.bat`, select an archive by number, and confirm with **Y**. It uses the same deployment configuration. It restores the application files and their production dependencies, preserving configuration, the database, and cache. If the restored release fails its health check, the script attempts to restore the previous running code. The read-only `scripts/rollback.ps1 -ListOnly` displays the available release IDs.

Run `scripts/maintenance.js` every minute via cron from the application directory, using Node.js 24 and the private `.env`. The stored schedule determines when a forum check is due. Managed Node hosting starts the application through `startup.cjs`. Keep hostnames and deployment paths in private configuration.

Set `DATABASE_PATH` in the same private environment file for both entry points. Managed startup uses that value when the host also injects a database path, so the HTTP process and cron share configuration, locks, and delivery state.

## Development

See [PROJECT-MAP.md](PROJECT-MAP.md) for entry points and responsibilities. Write code, comments, and repository documentation in English. Use locale files or the existing localized message builders for user-facing Discord and Activity text.

Add commands as separate classes and register them in `registry.js`, then run `npm run register`. Slow operations use a deferred Discord response. Settings updates go through `Database`, and menu rendering lives in the views. Commands and components enforce access checks through the command registry and their handlers.

```sh
npm run format
npm run format:check
npm test
```
