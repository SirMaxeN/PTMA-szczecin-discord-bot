import { ContentView } from '../views/ContentView.js';
import { HelpView } from '../views/HelpView.js';
import { CameraMonitorView } from '../views/CameraMonitorView.js';
import { alertMinutes, WeatherView, weatherDurations } from '../views/WeatherView.js';
import { observingMapSetup } from '../views/ObservingMapView.js';
import { update, reply, defer, deferUpdate } from '../interactions/responses.js';

export class SetupCommand {
  constructor(
    database,
    monitor,
    discord,
    access,
    views,
    fetchCommand,
    cameraMonitor = null,
    weatherPosts = null,
    mapPosts = null,
  ) {
    Object.assign(this, {
      database,
      monitor,
      discord,
      access,
      views,
      fetchCommand,
      cameraMonitor,
      weatherPosts,
      mapPosts,
    });
  }

  camera(interaction, action) {
    const render = () => CameraMonitorView.render(interaction, this.database, this.cameraMonitor);
    const guild = interaction.guild_id;
    if (action === 'allsky') return render();
    if (action === 'allsky-interval') {
      const value = interaction.data.values?.[0];
      if (!/^\d+$/.test(value || '')) throw new Error('Nieprawidłowa częstotliwość.');
      this.database.setCameraInterval(guild, Number(value));
      return update(render());
    }
    if (action === 'allsky-outage-minutes') {
      const value = interaction.data.values?.[0];
      if (!/^\d+$/.test(value || '')) throw new Error('Nieprawidłowy próg alertu AllSky.');
      this.database.setCameraOutageMinutes(guild, Number(value));
      return update(render());
    }
    if (!this.cameraMonitor) throw new Error('Kontrola kamery nie jest dostępna.');
    if (action === 'allsky-channel')
      return defer(async () => {
        const channel = interaction.data.values?.[0];
        if (!/^\d+$/.test(channel || '')) throw new Error('Nieprawidłowy kanał.');
        await this.discord.validateChannel(guild, channel);
        this.database.setCameraChannel(guild, channel);
        return render().data;
      });
    if (action === 'allsky-check')
      return defer(async () => {
        await this.cameraMonitor.checkNow(guild);
        return render().data;
      });
    if (action === 'allsky-off')
      return defer(async () => {
        await this.cameraMonitor.disable(guild);
        return render().data;
      });
    return reply('Nieznane polecenie. Użyj /setup.');
  }

  weather(interaction, action) {
    const guild = interaction.guild_id;
    const render = () => WeatherView.render(interaction, this.database.weatherPost(guild));
    if (!this.weatherPosts?.forecast)
      return reply('Prognoza nieba nie jest jeszcze skonfigurowana.');
    if (action === 'weather') return render();
    if (['weather-test-update', 'weather-test-alert', 'weather-test-remove'].includes(action)) {
      return deferUpdate(async () => {
        let feedback;
        try {
          feedback = await this.weatherPosts.test(guild, action, interaction.id);
        } catch (error) {
          console.error('Weather test failed.', error.name, error.status ?? '');
          feedback = 'Test nie powiódł się. Sprawdź dostęp do kanału lub spróbuj ponownie.';
        }
        const { flags, ...data } = render().data;
        return { ...data, content: `${data.content}\n\n${feedback}` };
      });
    }
    if (action === 'weather-channel') {
      return defer(async () => {
        const channel = interaction.data.values?.[0];
        if (!/^\d+$/.test(channel || '')) throw new Error('Nieprawidłowy kanał.');
        await this.discord.validateChannel(guild, channel);
        this.database.configureWeatherPost(guild, { channel });
        return render().data;
      });
    }
    if (action === 'weather-duration') {
      const duration = Number(interaction.data.values?.[0]);
      if (!weatherDurations.includes(duration)) throw new Error('Nieprawidłowa długość okna.');
      this.database.configureWeatherPost(guild, { duration });
    } else if (action === 'weather-alert-time') {
      const minutes = Number(interaction.data.values?.[0]);
      if (!alertMinutes.includes(minutes)) throw new Error('Nieprawidłowa godzina alertu.');
      this.database.configureWeatherPost(guild, { alert_minute: minutes });
    } else if (action === 'weather-sites-on' || action === 'weather-sites-off') {
      this.database.configureWeatherPost(guild, {
        alert_sites: action === 'weather-sites-on' ? 1 : 0,
      });
    } else if (action === 'weather-alerts-on' || action === 'weather-alerts-off') {
      this.database.configureWeatherPost(guild, { alerts: action === 'weather-alerts-on' ? 1 : 0 });
    } else if (action === 'weather-off') {
      this.database.configureWeatherPost(guild, { channel: null });
    } else {
      return reply('Nieznane polecenie. Użyj /setup.');
    }
    return update(render());
  }

  execute(interaction) {
    return this.views.menu(interaction);
  }

  observingMap(interaction, action) {
    if (!this.mapPosts?.map) return reply('Mapa obserwacyjna nie jest jeszcze skonfigurowana.');
    const guild = interaction.guild_id;
    const render = (feedback) =>
      observingMapSetup(interaction, this.database.mapPost(guild), feedback);
    if (action === 'map') return render();
    if (action === 'map-channel')
      return deferUpdate(async () => {
        const channel = interaction.data.values?.[0];
        if (!/^\d+$/.test(channel ?? '')) throw new Error('Nieprawidłowy kanał.');
        await this.discord.validateChannel(guild, channel);
        this.database.configureMapPost(guild, { channel });
        return update(render()).data;
      });
    if (action === 'map-refresh')
      return deferUpdate(async () => {
        try {
          return update(render(await this.mapPosts.publish(guild, new Date(), true))).data;
        } catch (error) {
          console.error('Observing map manual update failed.', error.name, error.status ?? '');
          return update(
            render('Aktualizacja nie powiodła się. Sprawdź dostęp do kanału i spróbuj ponownie.'),
          ).data;
        }
      });
    if (action === 'map-channel-default') this.database.configureMapPost(guild, { channel: null });
    else if (action === 'map-on' || action === 'map-off')
      this.database.configureMapPost(guild, { enabled: Number(action === 'map-on') });
    else return reply('Nieznane polecenie. Użyj /setup.');
    return update(render());
  }

  component(interaction) {
    const [kind, owner, action] = interaction.data.custom_id.split(':');
    if (kind !== 'setup' || owner !== interaction.member.user.id)
      throw new Error('Otwórz własny panel przez /setup.');
    if (action === 'forum') return this.views.panel(interaction);
    if (action?.startsWith('weather')) return this.weather(interaction, action);
    if (action === 'map' || action?.startsWith('map-'))
      return this.observingMap(interaction, action);
    if (action?.startsWith('allsky')) return this.camera(interaction, action);
    if (action === 'help') return HelpView.render(interaction);
    if (action === 'menu') return this.views.menu(interaction);
    if (action === 'content') return ContentView.render(interaction, this.database);
    if (action === 'content-limit') {
      const value = interaction.data.values?.[0];
      if (!/^\d+$/.test(value || '')) throw new Error('Nieprawidłowy limit znaków.');
      this.database.setContentLimit(interaction.guild_id, Number(value));
      return update(ContentView.render(interaction, this.database));
    }
    if (['content-on', 'content-off'].includes(action)) {
      this.database.setShowContent(interaction.guild_id, action === 'content-on');
      return update(ContentView.render(interaction, this.database));
    }
    if (action === 'schedule') return this.views.schedulePanel(interaction);
    if (['start', 'end', 'interval'].includes(action)) {
      const value = interaction.data.values?.[0];
      if (!/^\d+$/.test(value || '')) throw new Error('Nieprawidłowy harmonogram.');
      this.database.setSchedule(interaction.guild_id, action, Number(value));
      return update(this.views.schedulePanel(interaction));
    }
    if (action === 'access') return this.views.accessPanel(interaction);
    if (action === 'roles') {
      this.access.admin(interaction);
      const roles = interaction.data.values || [];
      if (
        roles.length > 25 ||
        roles.some((role) => !/^\d+$/.test(role) || role === interaction.guild_id)
      )
        throw new Error('Wybierz konkretne role, bez @everyone.');
      this.database.setCommandRoles(interaction.guild_id, roles);
      return update(this.views.accessPanel(interaction));
    }
    if (['pause', 'resume', 'clear'].includes(action)) {
      if (action === 'resume' && !this.database.settings(interaction.guild_id)?.channel)
        throw new Error('Najpierw wybierz kanał powiadomień.');
      if (action === 'clear') this.database.clearChannel(interaction.guild_id);
      else this.database.pause(interaction.guild_id, action === 'pause');
      return update(this.views.panel(interaction));
    }
    if (action === 'channel')
      return defer(async () => {
        const channel = interaction.data.values?.[0];
        if (!/^\d+$/.test(channel || '')) throw new Error('Nieprawidłowy kanał.');
        await this.discord.validateChannel(interaction.guild_id, channel);
        this.database.configure(interaction.guild_id, channel);
        if (this.database.settings(interaction.guild_id).baseline === null)
          await this.monitor.check(interaction.guild_id);
        return this.views.panel(interaction).data;
      });
    if (['fetch', 'preview'].includes(action))
      return this.fetchCommand.execute(interaction, action === 'preview');
    return reply('Nieznane polecenie. Użyj /setup.');
  }
}
