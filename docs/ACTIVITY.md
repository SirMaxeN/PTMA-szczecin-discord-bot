# AllSky Activity

The Activity displays one or more live HLS cameras in independent players. It runs in a Discord Activity panel while the channel chat remains available. It does not embed an automatically playing video in a message.

## Publishing the panel

An administrator or a role authorized in `/setup` runs `/skycam`, optionally selecting a text channel. The bot publishes a permanent message with a viewer button. The message can be pinned manually. Repeating the command intentionally publishes another panel; use it once per desired location.

The viewer button is available to members who can see that channel. It verifies the configured guild and the bot's message author. It grants no access to setup, forum commands, forum sessions or credentials. Discord's own Activity access restrictions still apply.

## Hosting and Discord configuration

1. Install development dependencies with `npm ci --ignore-scripts` and build with `npm run build:activity`.
2. Deploy the generated `public/activity` folder together with the Node application. Generated files remain ignored by Git. The deployment script builds and packages these assets automatically.
3. Set the Activity root URL mapping in Discord Developer Portal to the deployed `/activity` route, including any private hosting base path. Configure a separate proxy mapping for every external camera origin/path.
4. Store the camera list in a private JSON file outside the public web root. Set `ACTIVITY_CAMERAS_FILE` to that file's absolute path. Example structure:

```json
{
  "cameras": [
    { "id": "allsky", "name": "AllSky", "streamPath": "/camera/index.m3u8" },
    { "id": "second", "name": "Second camera", "streamPath": "/camera-second/index.m3u8" }
  ]
}
```

Only Discord proxy paths belong in `streamPath`. Origin addresses belong in the private Developer Portal URL mappings. The example contains no real installation addresses. A catalog supports 1 to 16 unique camera IDs. Its validated public fields are served to viewers; do not put credentials in any of them. A malformed configured catalog fails closed instead of silently falling back.

For an existing single-camera deployment, `ACTIVITY_STREAM_PATH` is supported when no camera file is configured. The catalog is reread on each Activity configuration request, so new sessions see camera list changes without a Node restart. Existing sessions keep their current list until reopened. A new origin still needs a corresponding Discord URL mapping.

5. Enable Activities in the Developer Portal, enable the intended platforms, leave the Max Participants setting empty (Discord treats it only as a suggestion shown to users; the real limit is voice call capacity), and set `ACTIVITY_ENABLED=true` in the private server environment. Restart this application's worker and run `npm run register` on the host. No OAuth client secret or forum login is needed for public camera playback.
6. Launch the panel on Discord and verify actual playback before advertising availability to all members. Unverified Activities may be limited to developers/testers and eligible test servers. Verification and distribution are controlled by Discord.

## Multiple streams and recovery

Every camera fills the whole Activity viewport, scaled proportionally without cropping, and the player shows no controls. Several cameras are stacked vertically and snap one per screen. A camera plays only while at least half of it is visible and the Activity is in the foreground; it stops when scrolled away or when the Activity is hidden, so there is no manual stop control and background viewers use no bandwidth. Camera names are shown as a small label only when several cameras are configured. A message with a retry button appears only while connecting or after an error; a failed camera keeps its error until the viewer retries, and an unavailable camera does not stop the others. Stopping a player destroys its HLS instance, cancels its retry timer and releases its media source. Closing the Activity stops all players.

HLS playlists must use compatible codecs and paths that remain inside the configured Discord mappings. WebRTC streams are not supported by this viewer. Video is fetched through Discord's proxy rather than relayed through the bot host.

## Camera health monitoring

The bot can check that each camera is publishing and announce outages. Add a private `checkUrl` to a camera in the catalog file: the HTTPS address of its origin HLS playlist, reachable from the bot host. It is never served to viewers; `config.json` contains only `id`, `name` and `streamPath`. Without a catalog file, `ACTIVITY_CAMERA_CHECK_URL` sets it for the single camera.

```json
{
  "cameras": [
    {
      "id": "allsky",
      "name": "AllSky",
      "streamPath": "/camera/index.m3u8",
      "checkUrl": "https://camera.example/hls/allsky/index.m3u8"
    }
  ]
}
```

A check fetches the playlist, its first variant and the first chunk of the newest segment, so a playlist without a publisher (404) or without segments counts as down. A failed check is retried after 30 seconds and only two failures in a row mark an outage.

Configure it in `/setup` → **AllSky**. The notice channel, regular check interval (15 minutes to 12 hours, default 6 hours), and outage alert threshold (10–60 minutes in 5-minute steps, default 30 minutes) are independent. Regular checks are aligned to local Europe/Warsaw times. The alert threshold starts at the first check that fails twice, and the bot checks every 5 minutes while waiting. After the threshold has elapsed, another failed check posts one notice. The bot then refreshes the notice every 15 minutes. A successful check clears the pending timer and deletes an active notice. A notice deleted by hand is not reposted during the same outage. Changing the channel moves an active notice. **Wyłącz kontrolę** stops monitoring and clears the notice and timer. The application timer and the per-minute cron job both run due checks under a database lock.

## Forecast scoring guide

The 14-day forecast opens its scoring guide next to the legend in a local dialog. The forecast card and the private forecast reply offer the same guide as a private Discord attachment. Both versions use `src/locales/forecastGuide.pl.json`. Update the guide whenever scoring or observing-window criteria change. The Activity build generates the PNG alongside the frontend assets.

## Validation and dependency status

Run `npm run build:activity` before `npm test`. Tests cover publishing authorization, the narrowly public viewer action, guild isolation, signed interactions, HTTP asset allowlisting and camera catalog validation. An actual Discord playback check is still required; an HTTP 200 response alone is not evidence that video plays.

The browser-only Embedded App SDK currently pulls Zod 3 with an upstream oversized-collection validation advisory. Bridge messages are size-bounded before SDK parsing, but this is a mitigation, not an upstream fix. These packages are development dependencies used to build the browser bundle and are not installed into the production Node runtime. Reassess the advisory when upgrading the SDK.

## Direct camera session compatibility

Some HLS servers bind a playback session to the source IP address. A distributed proxy can request a playlist and its media segments from different egress addresses, causing HTTP 401 even when all individual URLs work from a single client. The camera operator must provide an HLS endpoint suitable for CDN/proxy access, or configure the media server accordingly. Do not remove authentication globally. If a CDN-specific credential is needed, it belongs on a trusted intermediary, never in the browser bundle or public camera catalog.

This implementation does not relay video through the bot hosting account. No streaming capacity claim follows from a successful page load or from an unlimited-transfer hosting plan. Test real playback inside Discord and verify deployment-specific source restrictions before enabling the panel for general use.

## Optional panel artwork

After approving the artwork, store its PNG file outside the public web root and set `ACTIVITY_BANNER_FILE` to its absolute path. The bot uploads this file as a normal Discord attachment, replacing panel text while keeping the launch button underneath. It uses no image embed, so the embed border and padding are absent. Discord controls the attachment dimensions and rounded corners. The file is not tracked in the repository. Changing environment settings requires an application restart; existing channel messages must be updated separately. The optional public `/panel-banner.png` route remains available for compatibility, but panel publishing does not require `ACTIVITY_PANEL_BANNER_URL`.
