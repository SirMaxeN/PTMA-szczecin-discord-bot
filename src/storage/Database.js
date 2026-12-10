import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';

export class Database {
  constructor(path) {
    const existing = existsSync(path);
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS settings(guild TEXT PRIMARY KEY, channel TEXT, baseline INTEGER, checked TEXT, error TEXT);
      CREATE TABLE IF NOT EXISTS deliveries(guild TEXT, post TEXT, nonce TEXT, sent TEXT, PRIMARY KEY(guild,post));
      CREATE TABLE IF NOT EXISTS locks(name TEXT PRIMARY KEY, owner TEXT, expires INTEGER);
      CREATE TABLE IF NOT EXISTS jobs(slot TEXT PRIMARY KEY, completed TEXT);`);
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS command_roles(guild TEXT,role TEXT,PRIMARY KEY(guild,role))',
    );
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS schedules(guild TEXT PRIMARY KEY,start INTEGER NOT NULL DEFAULT 10,end INTEGER NOT NULL DEFAULT 22,interval INTEGER NOT NULL DEFAULT 60)',
    );
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS notification_options(guild TEXT PRIMARY KEY,show_content INTEGER NOT NULL DEFAULT 0,content_limit INTEGER NOT NULL DEFAULT 500)',
    );
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS forum_topics(guild TEXT,channel TEXT,topic_url TEXT,starter_post TEXT,message TEXT,thread TEXT,PRIMARY KEY(guild,channel,topic_url));
      CREATE TABLE IF NOT EXISTS message_locations(guild TEXT,post TEXT,channel TEXT,message TEXT,PRIMARY KEY(guild,post));
    `);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS camera_settings(guild TEXT PRIMARY KEY,channel TEXT,interval INTEGER NOT NULL DEFAULT 360,outage_minutes INTEGER NOT NULL DEFAULT 30);
      CREATE TABLE IF NOT EXISTS weather_posts(
        guild TEXT PRIMARY KEY, channel TEXT, alerts INTEGER NOT NULL DEFAULT 1,
        duration INTEGER NOT NULL DEFAULT 4,
        state TEXT NOT NULL DEFAULT '{}',
        alert_minute INTEGER NOT NULL DEFAULT 630,
        alert_sites INTEGER NOT NULL DEFAULT 1
      );
      CREATE TABLE IF NOT EXISTS weather_cache(key TEXT PRIMARY KEY,fetched INTEGER NOT NULL,body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS observing_map_posts(
        guild TEXT PRIMARY KEY, channel TEXT, enabled INTEGER NOT NULL DEFAULT 0,
        state TEXT NOT NULL DEFAULT '{}'
      );
      CREATE TABLE IF NOT EXISTS activity_views(
        channel TEXT PRIMARY KEY, view TEXT NOT NULL, expires INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS camera_status(guild TEXT,camera TEXT,state TEXT,since TEXT,checked TEXT,next_check INTEGER,reason TEXT,channel TEXT,message TEXT,dismissed INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(guild,camera));
    `);
    const hasCameraOutageMinutes = () =>
      this.db
        .prepare('PRAGMA table_info(camera_settings)')
        .all()
        .some(({ name }) => name === 'outage_minutes');
    if (!hasCameraOutageMinutes()) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        if (!hasCameraOutageMinutes())
          this.db.exec(
            'ALTER TABLE camera_settings ADD COLUMN outage_minutes INTEGER NOT NULL DEFAULT 30',
          );
        this.db.exec('COMMIT');
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
    }
    if (
      !this.db
        .prepare('PRAGMA table_info(settings)')
        .all()
        .some((column) => column.name === 'paused')
    ) {
      if (existing)
        this.db.exec(
          `VACUUM INTO '${(path + '.before-pause-' + Date.now() + '.sqlite').replaceAll("'", "''")}'`,
        );
      this.db.exec('ALTER TABLE settings ADD COLUMN paused INTEGER NOT NULL DEFAULT 0');
    }
    if (
      !this.db
        .prepare('PRAGMA table_info(notification_options)')
        .all()
        .some((column) => column.name === 'content_limit')
    ) {
      if (existing)
        this.db.exec(
          `VACUUM INTO '${(path + '.before-content-limit-' + Date.now() + '.sqlite').replaceAll("'", "''")}'`,
        );
      this.db.exec(
        'ALTER TABLE notification_options ADD COLUMN content_limit INTEGER NOT NULL DEFAULT 500',
      );
    }
    const weatherColumns = this.db.prepare('PRAGMA table_info(weather_posts)').all();
    if (!weatherColumns.some((column) => column.name === 'alert_minute'))
      this.db.exec(
        'ALTER TABLE weather_posts ADD COLUMN alert_minute INTEGER NOT NULL DEFAULT 630',
      );
    if (!weatherColumns.some((column) => column.name === 'alert_sites'))
      this.db.exec('ALTER TABLE weather_posts ADD COLUMN alert_sites INTEGER NOT NULL DEFAULT 1');
  }
  topic(guild, channel, topicUrl) {
    return this.db
      .prepare('SELECT * FROM forum_topics WHERE guild=? AND channel=? AND topic_url=?')
      .get(guild, channel, topicUrl);
  }
  saveTopic(guild, channel, topicUrl, starter, message, thread = null) {
    this.db
      .prepare(
        'INSERT INTO forum_topics VALUES(?,?,?,?,?,?) ON CONFLICT(guild,channel,topic_url) DO UPDATE SET starter_post=excluded.starter_post,message=excluded.message,thread=excluded.thread',
      )
      .run(guild, channel, topicUrl, String(starter), message, thread);
  }
  recordMessage(guild, post, channel, message) {
    this.db
      .prepare(
        'INSERT INTO message_locations VALUES(?,?,?,?) ON CONFLICT(guild,post) DO UPDATE SET channel=excluded.channel,message=excluded.message',
      )
      .run(guild, String(post), channel, message);
  }
  messageLocation(guild, post) {
    return this.db
      .prepare('SELECT * FROM message_locations WHERE guild=? AND post=?')
      .get(guild, String(post));
  }
  settings(guild) {
    return this.db.prepare('SELECT * FROM settings WHERE guild=?').get(guild);
  }
  showContent(guild) {
    return !!this.db
      .prepare('SELECT show_content FROM notification_options WHERE guild=?')
      .get(guild)?.show_content;
  }
  setShowContent(guild, enabled) {
    this.db
      .prepare(
        'INSERT INTO notification_options(guild,show_content) VALUES(?,?) ON CONFLICT(guild) DO UPDATE SET show_content=excluded.show_content',
      )
      .run(guild, enabled ? 1 : 0);
  }
  contentLimit(guild) {
    return (
      this.db.prepare('SELECT content_limit FROM notification_options WHERE guild=?').get(guild)
        ?.content_limit ?? 500
    );
  }
  setContentLimit(guild, limit) {
    if (!Number.isInteger(limit) || limit < 100 || limit > 1500 || limit % 100 !== 0)
      throw new Error('Wybierz limit od 100 do 1500 znaków, co 100.');
    this.db
      .prepare(
        'INSERT INTO notification_options(guild,content_limit) VALUES(?,?) ON CONFLICT(guild) DO UPDATE SET content_limit=excluded.content_limit',
      )
      .run(guild, limit);
  }
  schedule(guild) {
    return (
      this.db.prepare('SELECT start,end,interval FROM schedules WHERE guild=?').get(guild) || {
        start: 10,
        end: 22,
        interval: 60,
      }
    );
  }
  setSchedule(guild, key, value) {
    if (
      !['start', 'end', 'interval'].includes(key) ||
      !Number.isInteger(value) ||
      (key === 'interval' ? ![30, 60, 120, 240].includes(value) : value < 0 || value > 23)
    )
      throw new Error('Nieprawidłowy harmonogram.');
    const schedule = { ...this.schedule(guild), [key]: value };
    this.db
      .prepare(
        'INSERT INTO schedules VALUES(?,?,?,?) ON CONFLICT(guild) DO UPDATE SET start=excluded.start,end=excluded.end,interval=excluded.interval',
      )
      .run(guild, schedule.start, schedule.end, schedule.interval);
  }
  commandRoles(guild) {
    return this.db
      .prepare('SELECT role FROM command_roles WHERE guild=?')
      .all(guild)
      .map((row) => row.role);
  }
  setCommandRoles(guild, roles) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('DELETE FROM command_roles WHERE guild=?').run(guild);
      for (const role of new Set(roles))
        this.db.prepare('INSERT INTO command_roles VALUES(?,?)').run(guild, role);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  configure(guild, channel) {
    this.db
      .prepare(
        'INSERT INTO settings(guild,channel) VALUES(?,?) ON CONFLICT(guild) DO UPDATE SET channel=excluded.channel',
      )
      .run(guild, channel);
  }
  guilds() {
    return this.db.prepare('SELECT * FROM settings WHERE channel IS NOT NULL AND paused=0').all();
  }
  pause(guild, paused) {
    this.db.prepare('UPDATE settings SET paused=? WHERE guild=?').run(paused ? 1 : 0, guild);
  }
  clearChannel(guild) {
    this.db.prepare('UPDATE settings SET channel=NULL,paused=1 WHERE guild=?').run(guild);
  }
  baseline(guild, id) {
    this.db
      .prepare('UPDATE settings SET baseline=?,checked=?,error=NULL WHERE guild=?')
      .run(id, new Date().toISOString(), guild);
  }
  checked(guild, error = null) {
    this.db
      .prepare('UPDATE settings SET checked=?,error=? WHERE guild=?')
      .run(new Date().toISOString(), error, guild);
  }
  sent(guild, post) {
    return !!this.db
      .prepare('SELECT sent FROM deliveries WHERE guild=? AND post=? AND sent IS NOT NULL')
      .get(guild, String(post));
  }
  delivered(guild, post, nonce) {
    this.db
      .prepare(
        'INSERT INTO deliveries VALUES(?,?,?,?) ON CONFLICT(guild,post) DO UPDATE SET sent=excluded.sent',
      )
      .run(guild, String(post), nonce, new Date().toISOString());
  }
  weatherPost(guild) {
    return (
      this.db.prepare('SELECT * FROM weather_posts WHERE guild=?').get(guild) || {
        guild,
        channel: null,
        alerts: 1,
        duration: 4,
        state: '{}',
        alert_minute: 630,
        alert_sites: 1,
      }
    );
  }
  weatherPosts() {
    return this.db.prepare('SELECT * FROM weather_posts').all();
  }
  configureWeatherPost(guild, settings) {
    const row = { ...this.weatherPost(guild), ...settings };
    this.db
      .prepare(
        `
      INSERT INTO weather_posts(guild, channel, alerts, duration, alert_minute, alert_sites)
      VALUES(?,?,?,?,?,?)
      ON CONFLICT(guild) DO UPDATE SET channel=excluded.channel, alerts=excluded.alerts,
        duration=excluded.duration, alert_minute=excluded.alert_minute,
        alert_sites=excluded.alert_sites
    `,
      )
      .run(guild, row.channel, row.alerts, row.duration, row.alert_minute, row.alert_sites);
  }
  saveWeatherPostState(guild, state) {
    this.db
      .prepare('UPDATE weather_posts SET state=? WHERE guild=?')
      .run(JSON.stringify(state), guild);
  }
  weatherCache(key) {
    return this.db.prepare('SELECT fetched,body FROM weather_cache WHERE key=?').get(key);
  }
  mapPost(guild) {
    const row = this.db.prepare('SELECT * FROM observing_map_posts WHERE guild=?').get(guild);
    return {
      guild,
      channel: null,
      enabled: 0,
      state: '{}',
      ...row,
      forecastChannel: this.weatherPost(guild).channel,
    };
  }
  mapPosts() {
    return this.db.prepare('SELECT guild FROM observing_map_posts WHERE enabled=1').all();
  }
  recordActivityView(channel, view) {
    const now = Date.now();
    this.db.prepare('DELETE FROM activity_views WHERE expires <= ?').run(now);
    this.db
      .prepare(
        `
      INSERT INTO activity_views VALUES (?, ?, ?)
      ON CONFLICT(channel) DO UPDATE SET view=excluded.view, expires=excluded.expires
    `,
      )
      .run(channel, view, now + 120000);
  }
  activityView(channel) {
    return this.db
      .prepare('SELECT view FROM activity_views WHERE channel=? AND expires>?')
      .get(channel, Date.now())?.view;
  }
  configureMapPost(guild, settings) {
    const { channel, enabled } = { ...this.mapPost(guild), ...settings };
    this.db
      .prepare(
        `
      INSERT INTO observing_map_posts (guild, channel, enabled) VALUES (?, ?, ?)
      ON CONFLICT(guild) DO UPDATE SET channel=excluded.channel, enabled=excluded.enabled
    `,
      )
      .run(guild, channel, enabled);
  }
  saveMapPostState(guild, state) {
    this.db
      .prepare('UPDATE observing_map_posts SET state=? WHERE guild=?')
      .run(JSON.stringify(state), guild);
  }
  saveWeatherCache(key, body) {
    this.db
      .prepare(
        'INSERT INTO weather_cache VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET fetched=excluded.fetched,body=excluded.body',
      )
      .run(key, Date.now(), body);
  }
  static cameraIntervals = [15, 30, 60, 120, 180, 360, 720];
  static cameraOutageMinutes = Array.from({ length: 11 }, (_, i) => 10 + i * 5);
  cameraSettings(guild) {
    return (
      this.db
        .prepare('SELECT channel,interval,outage_minutes FROM camera_settings WHERE guild=?')
        .get(guild) || {
        channel: null,
        interval: 360,
        outage_minutes: 30,
      }
    );
  }
  cameraGuilds() {
    return this.db.prepare('SELECT * FROM camera_settings WHERE channel IS NOT NULL').all();
  }
  setCameraChannel(guild, channel) {
    this.db
      .prepare(
        'INSERT INTO camera_settings(guild,channel) VALUES(?,?) ON CONFLICT(guild) DO UPDATE SET channel=excluded.channel',
      )
      .run(guild, channel);
    // A new channel or schedule applies from the next maintenance minute.
    this.db.prepare('UPDATE camera_status SET next_check=NULL WHERE guild=?').run(guild);
  }
  setCameraInterval(guild, interval) {
    if (!Database.cameraIntervals.includes(interval))
      throw new Error('Nieprawidłowa częstotliwość sprawdzania kamery.');
    this.db
      .prepare(
        'INSERT INTO camera_settings(guild,interval) VALUES(?,?) ON CONFLICT(guild) DO UPDATE SET interval=excluded.interval',
      )
      .run(guild, interval);
    this.db.prepare('UPDATE camera_status SET next_check=NULL WHERE guild=?').run(guild);
  }
  setCameraOutageMinutes(guild, minutes) {
    if (!Database.cameraOutageMinutes.includes(minutes))
      throw new Error('Nieprawidłowy próg alertu AllSky.');
    this.db
      .prepare(
        'INSERT INTO camera_settings(guild,outage_minutes) VALUES(?,?) ON CONFLICT(guild) DO UPDATE SET outage_minutes=excluded.outage_minutes',
      )
      .run(guild, minutes);
    this.db
      .prepare(
        "UPDATE camera_status SET next_check=NULL WHERE guild=? AND state='down' AND message IS NULL AND dismissed=0",
      )
      .run(guild);
  }
  cameraStatuses(guild) {
    return this.db.prepare('SELECT * FROM camera_status WHERE guild=?').all(guild);
  }
  cameraStatus(guild, camera) {
    return this.db
      .prepare('SELECT * FROM camera_status WHERE guild=? AND camera=?')
      .get(guild, camera);
  }
  saveCameraStatus(guild, camera, status) {
    const row = { ...this.cameraStatus(guild, camera), ...status };
    this.db
      .prepare(
        'INSERT INTO camera_status VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(guild,camera) DO UPDATE SET state=excluded.state,since=excluded.since,checked=excluded.checked,next_check=excluded.next_check,reason=excluded.reason,channel=excluded.channel,message=excluded.message,dismissed=excluded.dismissed',
      )
      .run(
        guild,
        camera,
        row.state ?? null,
        row.since ?? null,
        row.checked ?? null,
        row.next_check ?? null,
        row.reason ?? null,
        row.channel ?? null,
        row.message ?? null,
        row.dismissed ? 1 : 0,
      );
  }
  acquire(name, owner, ttl = 900000) {
    const result = this.db
      .prepare(
        `INSERT INTO locks VALUES(?,?,?) ON CONFLICT(name) DO UPDATE SET owner=excluded.owner,expires=excluded.expires WHERE locks.expires<?`,
      )
      .run(name, owner, Date.now() + ttl, Date.now());
    return result.changes === 1;
  }
  release(name, owner) {
    this.db.prepare('DELETE FROM locks WHERE name=? AND owner=?').run(name, owner);
  }
  jobDone(slot) {
    return !!this.db.prepare('SELECT completed FROM jobs WHERE slot=?').get(slot);
  }
  completeJob(slot) {
    this.db.prepare('INSERT OR IGNORE INTO jobs VALUES(?,?)').run(slot, new Date().toISOString());
  }
  close() {
    this.db.close();
  }
}
